// ベル＝ヴェスの計算。スキルの数値はすべてデータ（data/champions/belveth.json）の値と式から読む。
import { evalCalc } from '../calc.js';
import { Fight, finalStats, haste, effectiveHp } from '../model.js';
import { EFFECTS } from '../items.js';

const S = { P: 'BelvethPassive', Q: 'BelvethQ', W: 'BelvethW', E: 'BelvethE', R: 'BelvethR' };

function spellEnv(champ, key, rank, st, ctx) {
  const sp = champ.spells[S[key]];
  return { calcs: sp.calcs, value: (n) => sp.values[n]?.[rank] ?? 0, st, level: ctx.level, ranged: ctx.ranged };
}
const v = (champ, key, name, rank) => champ.spells[S[key]].values[name]?.[rank] ?? 0;

export default {
  alias: 'belveth',
  defaultOrder: ['Q', 'E', 'W'],
  options: [
    { key: 'stacksPerMin', label: '1 分あたりにたまるパッシブのスタック', type: 'number', default: 1.5, step: 0.1, min: 0 },
    { key: 'trueForm', label: '真の姿で戦う', type: 'bool', default: true },
  ],
  // 計算の前提（画面の「計算のしかた」に出す）
  assumptions: [
    'パッシブのスタックは「1 分あたりの数 × 経過時間」とする',
    'スキルのあとの攻撃速度の増加は、DPS では使ったスキルの数から効いている時間の割合を出す',
    'Q は命中時効果が乗り、クリティカルする。方向ごとのクールダウンは増加攻撃速度 1% ごとにスキルヘイスト 0.2 として短くなる',
    'W を当てると Q の 1 方向が使えるようになる',
    'E の回数は 6 + 増加攻撃速度 40% ごとに 1 回で、端数は切り捨てる。1 回ごとのダメージと命中時効果の割合は相手の減っている体力で増える',
    'R の自動効果の確定ダメージは、命中するたびにスタックが 1 増え、スタックの数だけ掛ける。E の 1 回も 1 命中として数える',
    '真の姿の攻撃速度の増加は、攻撃速度の合計に掛ける',
    '瞬間火力は Q → 通常攻撃 → W → Q → 通常攻撃 → E を全回数 → 通常攻撃 の合計',
  ],

  evaluate(champ, items, ctx) {
    const r = ctx.ranks;
    const st = finalStats(champ, items, ctx);
    const ah = st.ah + st.basicAh;

    // 攻撃速度: パッシブのスタック、アイテムの戦闘中の増加、真の姿
    const pEnv = spellEnv(champ, 'P', 1, st, ctx);
    const perStack = evalCalc(pEnv, 'AttackSpeedPerStack') / 100;
    const stacks = Math.round((ctx.opts.stacksPerMin ?? 1.5) * ctx.minute);
    const postCastAs = evalCalc(pEnv, 'SheenSpeedPerStack');
    const postCastDur = v(champ, 'P', 'SheenDuration', 1);
    const trueForm = ctx.opts.trueForm !== false && r.R > 0;
    const asMult = trueForm ? 1 + v(champ, 'R', 'TotalASMod', r.R) : 1;
    const itemAs = (full) => items.reduce((s, it) => s + (EFFECTS[it.id]?.bonusAs?.(it, ctx, full) ?? 0), 0);
    const bonusAsOut = st.bonus.as + stacks * perStack;
    const attackSpeed = (extra) => (st.base.as + champ.stats.asRatio * (bonusAsOut + extra)) * asMult;

    // 体力: 真の姿の最大体力
    const rEnv = spellEnv(champ, 'R', r.R, st, ctx);
    const trueFormHp = trueForm ? evalCalc(rEnv, 'MaxHealthOnDevour') : 0;

    // スキルの値
    const qEnv = spellEnv(champ, 'Q', r.Q, st, ctx);
    const qDmg = r.Q ? evalCalc(qEnv, 'BaseDamage') : 0;
    const qCd = haste(champ.spells[S.Q].cooldown[r.Q] || 99, ah);
    const qSideCd = (bonusAs) => v(champ, 'Q', 'PerSideCooldown', r.Q) /
      (1 + (ah + v(champ, 'Q', 'PerSideCDAttackSpeedMultiplier', r.Q) * 100 * bonusAs) / 100);
    const wDmg = r.W ? evalCalc(spellEnv(champ, 'W', r.W, st, ctx), 'Damage') : 0;
    const wCd = haste(champ.spells[S.W].cooldown[r.W] || 99, ah);
    const eEnv = spellEnv(champ, 'E', r.E, st, ctx);
    const eStrikes = (bonusAs) => Math.floor(v(champ, 'E', 'NumberOfStrikes', r.E) + bonusAs / 0.4);
    const eMissing = 1 + v(champ, 'E', 'MissingHealthMult', r.E) * ctx.missing;
    const ePerStrike = r.E ? evalCalc(eEnv, 'DamagePerStrike') * eMissing : 0;
    const eOnHitEff = v(champ, 'E', 'OnHitRatio', r.E) * eMissing;
    const eDuration = v(champ, 'E', 'TotalDuration', r.E);
    const eCd = haste(champ.spells[S.E].cooldown[r.E] || 99, ah);
    const rOnHit = r.R ? evalCalc(rEnv, 'FinalOnHitDamage') : 0;

    // 命中ごとの R の確定ダメージ（スタックが 1 ずつ増える）
    const makeFight = () => {
      const f = new Fight(st, items, ctx);
      f.rStacks = 0;
      f.rExtra = () => (rOnHit ? { tru: rOnHit * ++f.rStacks * (1 + f.abilityAmp()) } : null);
      return f;
    };
    const doQ = (f) => { if (!r.Q) return; f.cast(); f.attack({ base: qDmg, isBasic: false, ability: true, part: 'Q', onHitExtra: f.rExtra }); };
    const doW = (f) => { if (!r.W) return; f.cast(); f.ability({ magic: wDmg }, 'W'); };
    const doE = (f, bonusAs) => {
      if (!r.E) return;
      f.cast();
      const n = eStrikes(bonusAs);
      for (let i = 0; i < n; i++) {
        f.attack({ base: ePerStrike, canCrit: false, isBasic: false, ability: true, onHitEff: eOnHitEff, part: 'E', onHitExtra: f.rExtra });
      }
    };
    const doAA = (f) => f.attack({ onHitExtra: f.rExtra });

    // 瞬間火力
    const burstBonusAs = bonusAsOut + postCastAs + itemAs(false);
    const b = makeFight();
    const seq = [[0, doQ], [0.1, doAA], [0.4, doW], [0.9, doQ], [1.0, doAA], [1.3, (f) => doE(f, burstBonusAs)], [2.9, doAA]];
    for (const [t, fn] of seq) { b.time = t; fn(b); }

    // DPS（ctx.fightTime 秒の戦闘）
    const T = ctx.fightTime;
    const nW = r.W ? 1 + Math.floor(T / wCd) : 0;
    const nE = r.E ? 1 + Math.floor(Math.max(0, T - eDuration) / eCd) : 0;
    const bonusAsNoCast = bonusAsOut + itemAs(true);
    const sideCd = qSideCd(bonusAsNoCast);
    const nQ = r.Q ? Math.min(1 + Math.floor(T / qCd), 4 * (1 + Math.floor(T / sideCd))) + nW : 0;
    const uptime = Math.min(1, ((nQ + nW + nE) * postCastDur) / T);
    const dpsBonusAs = bonusAsNoCast + postCastAs * uptime;
    const as = attackSpeed(itemAs(true) + postCastAs * uptime);
    const aaTime = Math.max(0, T - nE * eDuration - nW * 0.5);
    const nAA = Math.floor(as * aaTime) + 1;

    const events = [];
    for (let i = 0; i < nAA; i++) events.push([((i + 0.5) / nAA) * T, doAA]);
    for (let i = 0; i < nQ; i++) events.push([(i / nQ) * T, doQ]);
    for (let i = 0; i < nW; i++) events.push([0.4 + i * wCd, doW]);
    for (let i = 0; i < nE; i++) events.push([1.3 + i * eCd, (f) => doE(f, dpsBonusAs)]);
    events.sort((x, y) => x[0] - y[0]);
    const d = makeFight();
    for (const [t, fn] of events) { d.time = t; fn(d); }

    const shields = items.reduce((s, it) => s + (EFFECTS[it.id]?.shield?.(st, it, ctx) ?? 0), 0);
    const hpTotal = st.hp + trueFormHp + shields;

    return {
      burst: b.sum,
      dps: d.sum / T,
      ehp: effectiveHp(hpTotal, st.armor, st.mr, ctx.physShare),
      detail: {
        st, stacks, attackSpeed: as, trueFormHp, shields, hpTotal,
        burstParts: b.byPart, dpsParts: Object.fromEntries(Object.entries(d.byPart).map(([k, x]) => [k, x / T])),
        counts: { nAA, nQ, nW, nE, eStrikes: r.E ? eStrikes(dpsBonusAs) : 0 },
        cds: { Q: qCd, side: sideCd, W: wCd, E: eCd },
      },
    };
  },
};
