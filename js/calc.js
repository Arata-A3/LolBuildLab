// 計算の土台: ゲームのデータにある式（GameCalculation）の評価、レベルでの成長、防御での軽減、ステータスの金額。

// 式の中のステータスの番号 → アプリのステータスの名前
const STAT_IDS = {
  0: 'ap', 1: 'armor', 2: 'ad', 3: 'as', 5: 'mr', 6: 'ms', 7: 'crit', 8: 'critDmg',
  10: 'ah', 11: 'hp', 12: 'hp', 29: 'lethality',
};

/**
 * ステータスの値を返す。formula: 0 = 合計, 1 = 基本, 2 = 増加分。
 * st は champion.js の finalStats() が作るもの。
 */
export function statValue(st, id, formula = 0) {
  const key = STAT_IDS[id ?? 0];
  if (!key) return 0;
  if (formula === 1) return st.base?.[key] ?? 0;
  if (formula === 2) return st.bonus?.[key] ?? 0;
  return st[key] ?? 0;
}

/**
 * データの式を評価する。
 * env: { calcs, value(name) → 数, st（ステータス）, level, ranged, buffCount }
 */
export function evalCalc(env, name) {
  const c = env.calcs?.[name];
  if (!c) return NaN;
  return evalNode(env, c);
}

function evalNode(env, c) {
  const t = c.__type;
  if (t === 'GameCalculationModified') {
    return evalCalc(env, c.mModifiedGameCalculation) * (c.mMultiplier ? evalPart(env, c.mMultiplier) : 1);
  }
  if (t === 'GameCalculationConditional') {
    const useCond = c.mConditionalCalculationRequirements?.__type === 'IsRangedCastRequirement' && env.ranged;
    return evalCalc(env, useCond ? c.mConditionalGameCalculation : c.mDefaultGameCalculation);
  }
  let sum = 0;
  for (const p of c.mFormulaParts || []) sum += evalPart(env, p);
  if (c.mMultiplier) sum *= evalPart(env, c.mMultiplier);
  if (c.mRangedMultiplier && env.ranged) sum *= evalPart(env, c.mRangedMultiplier);
  return sum;
}

function evalPart(env, p) {
  const t = (p.__type || '').replace('CalculationPart', '');
  switch (t) {
    case 'Number': return p.mNumber ?? 0;
    case 'NamedDataValue': return env.value(p.mDataValue);
    case 'StatByCoefficient': return statValue(env.st, p.mStat, p.mStatFormula) * (p.mCoefficient ?? 0);
    case 'StatByNamedDataValue': return statValue(env.st, p.mStat, p.mStatFormula) * env.value(p.mDataValue);
    case 'StatBySubPart': return statValue(env.st, p.mStat, p.mStatFormula) * evalPart(env, p.mSubpart);
    case 'ProductOfSubParts': return evalPart(env, p.mPart1) * evalPart(env, p.mPart2);
    case 'SumOfSubParts': return (p.mSubparts || []).reduce((s, x) => s + evalPart(env, x), 0);
    case 'ClampSubParts': {
      const v = (p.mSubparts || []).reduce((s, x) => s + evalPart(env, x), 0);
      return Math.min(p.mCeiling ?? Infinity, Math.max(p.mFloor ?? -Infinity, v));
    }
    case 'ByCharLevelInterpolation': {
      const a = p.mStartValue ?? 0, b = p.mEndValue ?? 0;
      return a + (b - a) * (env.level - 1) / 17;
    }
    case 'ByCharLevelBreakpoints': return byLevelBreakpoints(p, env.level);
    case 'BuffCounterByCoefficient': return (env.buffCount ?? 0) * (p.mCoefficient ?? 0);
    case 'ByItemEpicnessCount': return 0;
    case 'GameCalculation': return evalNode(env, p);
    default:
      // 名前の付いていない形（ハッシュ）
      if (p.mSpellCalculationKey) return evalCalc(env, p.mSpellCalculationKey);
      if (p['{91d404a5}']) return levelStepValue(env, p);
      return 0;
  }
}

/** レベルの区切りごとに増える値（アイテムの効果に多い形） */
function byLevelBreakpoints(p, level) {
  let v = p.mLevel1Value ?? 0;
  let perLevel = p.mInitialBonusPerLevel ?? 0;
  const bps = [...(p.mBreakpoints || [])].sort((a, b) => a.mLevel - b.mLevel);
  for (let L = 2; L <= level; L++) {
    for (const bp of bps) {
      if (bp.mLevel === L) {
        v += bp.mAdditionalBonusAtThisLevel ?? 0;
        if (bp.mBonusPerLevelAtAndAfter !== undefined) perLevel = bp.mBonusPerLevelAtAndAfter;
      }
    }
    v += perLevel;
  }
  return v;
}

/** レベル 1 の値から、区切りごとに 1 レベルあたりの増え方が変わる形（ベル＝ヴェスのパッシブなど） */
function levelStepValue(env, p) {
  let v = env.value(p['{91d404a5}']);
  let perLevel = env.value(p['{bbd778a2}']);
  const bps = p['{9823b29a}'] || [];
  for (let L = 2; L <= env.level; L++) {
    for (const bp of bps) {
      if (bp.level === L) {
        v += env.value(bp['{ae9b464d}']) || 0;
        perLevel = env.value(bp['{b0d8b2ac}']);
      }
    }
    v += perLevel;
  }
  return v;
}

/** チャンピオンの基本ステータスのレベルでの伸び（ゲームの式） */
export function growth(perLevel, level) {
  return perLevel * (level - 1) * (0.7025 + 0.0175 * (level - 1));
}

/** 防御の軽減後に通るダメージの割合 */
export function mitigation(resist) {
  return resist >= 0 ? 100 / (100 + resist) : 2 - 100 / (100 - resist);
}

/** 物理防御の実効値。順番は、低下 → 割合の貫通 → 脅威（物理防御貫通） */
export function effectiveArmor(armor, shredPct, penPct, lethality) {
  const a = armor * (1 - shredPct) * (1 - penPct);
  return a > 0 ? Math.max(0, a - lethality) : a;
}

export function effectiveMr(mr, penPct, flatPen) {
  const m = mr * (1 - penPct);
  return m > 0 ? Math.max(0, m - flatPen) : m;
}

/**
 * 基本アイテムの値段から、ステータス 1 あたりの金額を出す。
 * 1 つのステータスしか持たないアイテムから決め、2 つ持つものは残りの 1 つを解く。
 */
export function statGoldValues(items) {
  const basics = items.filter((i) => i.kind === 'basic' || (i.kind === 'component' && i.total <= 1300));
  const value = {};
  for (let round = 0; round < 4; round++) {
    for (const i of basics) {
      const keys = Object.keys(i.stats);
      const unknown = keys.filter((k) => value[k] === undefined);
      if (unknown.length !== 1) continue;
      const known = keys.filter((k) => value[k] !== undefined).reduce((s, k) => s + value[k] * i.stats[k], 0);
      if (i.total - known > 0) value[unknown[0]] = (i.total - known) / i.stats[unknown[0]];
    }
  }
  return value;
}

export function goldValueOf(stats, values) {
  let g = 0;
  for (const [k, v] of Object.entries(stats)) g += (values[k] ?? 0) * v;
  return g;
}
