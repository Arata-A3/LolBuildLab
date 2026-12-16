// アイテムの固有効果。数値はデータの値（values）と式（calcs）から読む。
// ここに無いアイテムは、ステータスだけを計算に入れる（画面で「効果は未計算」と示す）。
import { evalCalc } from './calc.js';

/** アイテムの式を評価するための環境 */
export function itemEnv(item, st, ctx) {
  return {
    calcs: item.calcs,
    value: (n) => item.values[n] ?? 0,
    st, level: ctx.level, ranged: ctx.ranged,
  };
}
const calc = (item, st, ctx, name) => evalCalc(itemEnv(item, st, ctx), name);
const val = (item, name) => item.values[name] ?? 0;
const byRange = (item, ctx, melee, ranged) => val(item, ctx.ranged ? ranged : melee);

/**
 * 効果の種類:
 * - stats(st, item, ctx): ステータスを足す・変える（増加分が決まってから呼ぶ）
 * - bonusAs(item, ctx, full): 戦闘中に増える攻撃速度。full は積み終わった状態か
 * - onHit(st, item, ctx, f): 通常攻撃・命中時効果ごとのダメージ { phys, magic, tru }
 * - onAttack(st, item, ctx, f): n 回目の通常攻撃ごとの追加ダメージ
 * - shred(item, f): 相手の物理防御の低下の割合
 * - pen(item, f): 物理防御貫通・魔法防御貫通の割合 { armor, magic }
 * - amp(st, item, ctx): 与えるダメージ全体の増加の割合
 * - abilityAmp(item, f): スキルとパッシブのダメージの増加の割合
 * - spellblade(st, item, ctx): スキルのあとの通常攻撃の追加の物理ダメージ
 * - firstCrit(item): 一定の間隔で最初の通常攻撃が必ずクリティカルになる間隔（秒）
 * - shield(st, item, ctx): 実効体力に足すシールドの量
 * note: 計算に入れていない部分の説明（画面に出す）
 */
export const EFFECTS = {
  // ルインドキング ブレード: 相手の現在体力の割合の物理ダメージ
  3153: {
    onHit: (st, item, ctx, f) => ({ phys: byRange(item, ctx, 'MeleeValue', 'RangedValue') * f.targetCurrentHp() }),
  },
  // グインソー レイジブレード: 命中時の魔法ダメージ、攻撃するたびに攻撃速度、全部たまると 3 回目ごとに命中時効果が 2 回
  3124: {
    onHit: (st, item) => ({ magic: val(item, 'OnHitDamage') }),
    bonusAs: (item, ctx, full) => val(item, 'AttackSpeedPerStack') * val(item, 'MaxStacks') * (full ? 1 : 0.5),
    onHitRepeat: (item, f) => (f.attacks >= val(item, 'MaxStacks') && f.attacks % 3 === 0 ? 1 : 0),
  },
  // クラーケン スレイヤー: 3 回目ごとの通常攻撃に物理ダメージ。相手の減っている体力に応じて増える
  6672: {
    onAttack: (st, item, ctx, f) => {
      if (f.attacks % val(item, 'AttackCount') !== 0) return null;
      const base = calc(item, st, ctx, 'DamageAmount');
      return { phys: base * (1 + (val(item, 'MaxAmpNumber') - 1) * ctx.missing) };
    },
  },
  // ウィッツ エンド: 命中時の魔法ダメージ
  3091: { onHit: (st, item, ctx) => ({ magic: calc(item, st, ctx, 'OnHitDamage') }) },
  // テルミヌス: 命中時の魔法ダメージ。闇の攻撃（1 回おき）で貫通が増える
  3302: {
    onHit: (st, item, ctx) => ({ magic: calc(item, st, ctx, 'OnHitDamage') }),
    pen: (item, f) => {
      const p = Math.min(val(item, 'PenMax'), Math.floor(f.attacks / 2) * val(item, 'PenPerHit'));
      return { armor: p, magic: p };
    },
    note: '光の攻撃で増える防御は実効体力に入れていない',
  },
  // ブラック クリーバー: 物理ダメージを与えるたびに物理防御を下げる
  3071: {
    shred: (item, f) => Math.min(val(item, 'MaxStacks'), f.physHits) * val(item, 'ShredPerStack'),
    note: '移動速度の効果は計算に入れていない',
  },
  // トリニティ フォース: スキルのあとの通常攻撃に追加の物理ダメージ
  3078: { spellblade: (st, item, ctx) => calc(item, st, ctx, 'SpellbladeDamage') },
  // サンダード スカイ: 一定の間隔で最初の通常攻撃が必ずクリティカル
  6610: { firstCrit: (item) => val(item, 'Cooldown'), note: '回復は計算に入れていない' },
  // ドミニク リガード: 相手の増加体力に応じてダメージが増える
  3036: {
    amp: (st, item, ctx) => val(item, 'MaxBonusDamagePercent') * Math.min(1, ctx.enemy.bonusHp / val(item, 'MaxBonusHealth')),
  },
  // ステラックの篭手: 基本攻撃力に応じた攻撃力、体力が減ったときのシールド
  3053: {
    stats: (st, item, ctx) => { st.bonus.ad += calc(item, st, ctx, 'BonusAD'); },
    shield: (st, item, ctx) => calc(item, st, ctx, 'ShieldSize'),
  },
  // デス ダンス: 受けたダメージの一部をあとから受ける
  6333: { note: 'ダメージを遅らせる効果は実効体力に入れていない' },
  // タイタン ハイドラ: 自分の最大体力に応じた命中時の物理ダメージ
  3748: { onHit: (st, item, ctx) => ({ phys: calc(item, st, ctx, 'OnHitDamageCalc') }), note: '発動効果と周りへのダメージは計算に入れていない' },
  // 覇王のブラッドメイル: 増加体力に応じた攻撃力
  2501: {
    stats: (st, item) => { st.bonus.ad += st.bonus.hp * val(item, 'HPToADPercentage'); },
    note: '体力が減ったときの攻撃力の増加は計算に入れていない',
  },
  // ハルブレイカー: 5 回目ごとの通常攻撃に物理ダメージ
  3181: {
    onAttack: (st, item, ctx, f) => (f.attacks % 5 === 0 ? { phys: calc(item, st, ctx, 'MaxStackDamage') } : null),
  },
  // ラバドン デスキャップ: 魔力を増やす
  3089: { stats: (st, item) => { st.apMult *= 1 + val(item, 'APAmp'); } },
  // ナッシャー トゥース: 命中時の魔法ダメージ
  3115: { onHit: (st, item, ctx) => ({ magic: calc(item, st, ctx, 'TotalOnHitDamage') }) },
  // ショウジンの矛: 通常スキルのスキルヘイスト、スキルを当てるたびにスキルとパッシブのダメージが増える
  3161: {
    stats: (st, item) => { st.basicAh += val(item, 'AHBase'); },
    abilityAmp: (item, f) => Math.min(val(item, 'StackCount'), f.abilityHits) * val(item, 'SpellDamageIncrease') * (f.ranged ? val(item, 'RangedMod') : 1),
  },
  // インフィニティ エッジ: クリティカルダメージの増加はステータスとして計算に入っている
  3031: {},
  // 終わりなき飢え: 増加攻撃力に応じたスキルヘイスト
  2517: {
    stats: (st, item, ctx) => { st.bonus.ah += calc(item, st, ctx, ctx.ranged ? '{87892572}' : '{e4d9f16b}'); },
    note: '倒したあとのオムニヴァンプは計算に入れていない',
  },
};

/** 固有効果があり、そのすべてを計算に入れていないアイテムの説明 */
export function effectNote(item) {
  const e = EFFECTS[item.id];
  if (!e) return item.kind === 'legendary' ? '固有の効果は計算に入れていない' : '';
  return e.note || '';
}
