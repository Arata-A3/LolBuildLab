// ビルドの評価: ステータスの合計、戦闘の流れの計算（瞬間火力・DPS）、実効体力、金銭効率、時間とレベルの想定。
import { growth, mitigation, effectiveArmor, effectiveMr, goldValueOf } from './calc.js';
import { EFFECTS } from './items.js';

const STAT_KEYS = ['ad', 'ap', 'hp', 'armor', 'mr', 'as', 'crit', 'critDmg', 'ah', 'lethality', 'armorPenPct',
  'magicPen', 'magicPenPct', 'lifesteal', 'omnivamp', 'ms', 'msPct', 'mana', 'hsp', 'tenacity'];

/** 時間の想定: 1 分あたりの所持金の増え方と、分ごとのレベル（ジャングルの目安） */
export const TIMELINE = {
  goldPerMin: 380,
  goldStartMin: 1.5,
  levels: [[0, 1], [2, 2], [3, 3], [4.5, 4], [6, 5], [7.5, 6], [9, 7], [11, 8], [13, 9], [15, 10],
    [17, 11], [19, 12], [21.5, 13], [24, 14], [27, 15], [30, 16], [33, 17], [36, 18]],
};

export function minuteForGold(gold, tl = TIMELINE) {
  return tl.goldStartMin + gold / tl.goldPerMin;
}

export function levelAtMinute(min, tl = TIMELINE) {
  let lv = 1;
  for (const [m, l] of tl.levels) if (min >= m) lv = l;
  return lv;
}

/** 相手の想定。基本ステータスはチャンピオンの平均に近い値、アイテムの金額の配分で体力・防御を足す */
export const ENEMY_PRESETS = {
  fighter: { label: 'ファイター', hp: 0.35, armor: 0.15, mr: 0.1 },
  tank: { label: 'タンク', hp: 0.4, armor: 0.25, mr: 0.2 },
  squishy: { label: 'ADC・メイジ', hp: 0.1, armor: 0.05, mr: 0.05 },
};
const ENEMY_BASE = { hp: 640, hpLv: 105, armor: 32, armorLv: 4.6, mr: 32, mrLv: 2.05 };

export function enemyStats(presetKey, level, gold, goldValues) {
  const p = ENEMY_PRESETS[presetKey];
  const bonusHp = (gold * p.hp) / goldValues.hp;
  return {
    hp: Math.round(ENEMY_BASE.hp + growth(ENEMY_BASE.hpLv, level) + bonusHp),
    bonusHp: Math.round(bonusHp),
    armor: Math.round(ENEMY_BASE.armor + growth(ENEMY_BASE.armorLv, level) + (gold * p.armor) / goldValues.armor),
    mr: Math.round(ENEMY_BASE.mr + growth(ENEMY_BASE.mrLv, level) + (gold * p.mr) / goldValues.mr),
  };
}

/** スキルの順番からレベルごとのスキルのランクを決める。R は 6・11・16 */
export function skillRanks(level, order = ['Q', 'E', 'W']) {
  const r = { Q: 0, W: 0, E: 0, R: 0 };
  for (let L = 1; L <= level; L++) {
    if (L === 6 || L === 11 || L === 16) { r.R++; continue; }
    if (L <= 3) { r[order[L - 1]]++; continue; }
    const pick = order.find((k) => r[k] < 5);
    if (pick) r[pick]++;
  }
  return r;
}

/** チャンピオンの基本ステータスとアイテムから、ステータスを作る（攻撃速度の合計はチャンピオン側で決める） */
export function finalStats(champ, items, ctx) {
  const c = champ.stats, L = ctx.level;
  const base = {
    ad: c.ad + growth(c.adLv, L), hp: c.hp + growth(c.hpLv, L), armor: c.armor + growth(c.armorLv, L),
    mr: c.mr + growth(c.mrLv, L), as: c.as,
  };
  const bonus = Object.fromEntries(STAT_KEYS.map((k) => [k, 0]));
  bonus.as += growth(c.asLv, L);
  for (const it of items) for (const [k, v] of Object.entries(it.stats)) bonus[k] = (bonus[k] ?? 0) + v;
  const st = { base, bonus, apMult: 1, basicAh: 0, level: L };
  for (const it of items) EFFECTS[it.id]?.stats?.(st, it, ctx);
  st.ad = base.ad + bonus.ad;
  st.ap = bonus.ap * st.apMult;
  bonus.ap = st.ap;
  st.hp = base.hp + bonus.hp;
  st.armor = base.armor + bonus.armor;
  st.mr = base.mr + bonus.mr;
  st.crit = Math.min(1, bonus.crit);
  st.critMult = c.critMult + bonus.critDmg;
  st.ah = bonus.ah;
  for (const k of ['lethality', 'armorPenPct', 'magicPen', 'magicPenPct', 'lifesteal', 'omnivamp', 'ms', 'msPct', 'tenacity']) st[k] = bonus[k];
  return st;
}

export const haste = (cd, ah) => cd / (1 + ah / 100);

/**
 * 戦闘の流れを順に計算する入れ物。チャンピオンの計算から attack() / ability() を順に呼ぶ。
 * 相手の体力は「平均で ctx.missing だけ減っている」として扱う。
 */
export class Fight {
  constructor(st, items, ctx) {
    this.st = st; this.items = items; this.ctx = ctx; this.ranged = ctx.ranged;
    this.enemy = ctx.enemy;
    this.attacks = 0; this.hits = 0; this.physHits = 0; this.abilityHits = 0; this.time = 0;
    this.spellbladeReady = false; this.spellbladeAt = -99;
    this.total = { phys: 0, magic: 0, tru: 0 };
    this.byPart = {};
    this.amp = 1 + items.reduce((s, it) => s + (EFFECTS[it.id]?.amp?.(st, it, ctx) ?? 0), 0);
    this.firstCritEvery = Math.min(...items.map((it) => EFFECTS[it.id]?.firstCrit?.(it) ?? Infinity));
    this.lastFirstCrit = -Infinity;
    // 効果の種類ごとに、その効果を持つアイテムだけを並べておく（計算を速くするため）
    this.fx = {};
    for (const k of ['onHit', 'onHitRepeat', 'onAttack', 'shred', 'pen', 'abilityAmp', 'spellblade']) {
      this.fx[k] = items.filter((it) => EFFECTS[it.id]?.[k]).map((it) => [EFFECTS[it.id][k], it]);
    }
  }

  targetCurrentHp() { return this.enemy.hp * (1 - this.ctx.missing); }

  shred() {
    let s = 0;
    for (const [fn, it] of this.fx.shred) s += fn(it, this);
    return Math.min(1, s);
  }

  pens() {
    let armor = this.st.armorPenPct, magic = this.st.magicPenPct;
    for (const [fn, it] of this.fx.pen) {
      const p = fn(it, this);
      if (p) { armor = 1 - (1 - armor) * (1 - p.armor); magic = 1 - (1 - magic) * (1 - p.magic); }
    }
    return { armor, magic };
  }

  abilityAmp() {
    let s = 0;
    for (const [fn, it] of this.fx.abilityAmp) s += fn(it, this);
    return s;
  }

  /** 軽減を通して合計に足す。part は内訳の名前 */
  deal(dmg, part, opts = {}) {
    const amp = this.amp * (opts.ability ? 1 + this.abilityAmp() : 1);
    const pen = (dmg.phys || dmg.magic) ? this.pens() : null;
    const p = dmg.phys ? dmg.phys * mitigation(effectiveArmor(this.enemy.armor, this.shred(), pen.armor, this.st.lethality)) * amp : 0;
    const m = dmg.magic ? dmg.magic * mitigation(effectiveMr(this.enemy.mr, pen.magic, this.st.magicPen)) * amp : 0;
    const t = (dmg.tru || 0) * amp;
    this.total.phys += p; this.total.magic += m; this.total.tru += t;
    this.byPart[part] = (this.byPart[part] || 0) + p + m + t;
    if (dmg.phys > 0) this.physHits++;
    return p + m + t;
  }

  /** 命中時効果をまとめて返す（効果の割合 eff を掛ける） */
  onHitDamage(eff, extra) {
    const out = { phys: 0, magic: 0, tru: 0 };
    let repeat = 1;
    for (const [fn, it] of this.fx.onHitRepeat) repeat += fn(it, this);
    const add = (d) => { if (d) { out.phys += (d.phys || 0) * eff; out.magic += (d.magic || 0) * eff; out.tru += (d.tru || 0) * eff; } };
    for (let r = 0; r < repeat; r++) {
      for (const [fn, it] of this.fx.onHit) add(fn(this.st, it, this.ctx, this));
      if (extra) add(extra());
    }
    return out;
  }

  /**
   * 通常攻撃（またはそれと同じ扱いの攻撃）。
   * opts: { base: 物理ダメージ（省略で攻撃力）, canCrit, onHitEff: 命中時効果の割合, part, onHitExtra, isBasic, ability }
   */
  attack(opts = {}) {
    const isBasic = opts.isBasic !== false;
    if (isBasic) this.attacks++;
    this.hits++;
    if (opts.ability) this.abilityHits++;
    const st = this.st;
    let base = opts.base ?? st.ad;
    if (opts.canCrit !== false) {
      const forced = isBasic && this.time - this.lastFirstCrit >= this.firstCritEvery;
      if (forced) { this.lastFirstCrit = this.time; base *= st.critMult; } else base *= 1 + st.crit * (st.critMult - 1);
    }
    let sum = this.deal({ phys: base }, opts.part || '通常攻撃', { ability: opts.ability });
    const oh = this.onHitDamage(opts.onHitEff ?? 1, opts.onHitExtra);
    if (oh.phys || oh.magic || oh.tru) sum += this.deal(oh, opts.onHitPart || '命中時効果');
    if (isBasic) {
      for (const [fn, it] of this.fx.onAttack) {
        const d = fn(st, it, this.ctx, this);
        if (d) sum += this.deal(d, 'アイテムの効果');
      }
      if (this.spellbladeReady && this.time - this.spellbladeAt >= 1.5) {
        for (const [fn, it] of this.fx.spellblade) {
          const v = fn(st, it, this.ctx);
          if (v) { sum += this.deal({ phys: v }, 'アイテムの効果'); this.spellbladeAt = this.time; }
        }
        this.spellbladeReady = false;
      }
    }
    return sum;
  }

  /** スキルのダメージ（スキルの使用として数える） */
  ability(dmg, part) {
    this.abilityHits++;
    return this.deal(dmg, part, { ability: true });
  }

  /** スキルを使った（スキルのあとの効果の準備） */
  cast() { this.spellbladeReady = true; }

  get sum() { return this.total.phys + this.total.magic + this.total.tru; }
}

/** 実効体力: 受けるダメージの物理の割合 physShare で、体力を防御で割り戻す */
export function effectiveHp(hp, armor, mr, physShare) {
  return hp / (physShare * mitigation(armor) + (1 - physShare) * mitigation(mr));
}

/** ビルドのステータスの金額 ÷ 値段 */
export function goldEfficiency(items, goldValues) {
  const cost = items.reduce((s, i) => s + i.total, 0);
  if (!cost) return 0;
  return items.reduce((s, i) => s + goldValueOf(i.stats, goldValues), 0) / cost;
}
