// ビルドの評価の入口: 設定から計算の条件（レベル・相手・スキルのランク）を作り、総当たりと購入順の計算をする。
import { minuteForGold, levelAtMinute, enemyStats, skillRanks, goldEfficiency, TIMELINE } from './model.js';
import belveth from './champions/belveth.js';

export const CHAMPION_MODELS = { belveth };

export const METRICS = [
  { key: 'dps', label: 'DPS', unit: '' },
  { key: 'burst', label: '瞬間火力', unit: '' },
  { key: 'ehp', label: '実効体力', unit: '' },
  { key: 'gold', label: '金銭効率', unit: '%' },
];

/** 分から、その時間のレベルの逆引き（レベルを決めて評価するとき） */
export function minuteForLevel(level) {
  const row = TIMELINE.levels.find(([, l]) => l === level);
  return row ? row[0] : 0;
}

/**
 * 評価の条件を作る。
 * s: 設定 { evalMode: 'auto'|'level', level, enemyPreset, enemyManual, missing, fightTime, physShare, order, opts }
 * gold: このビルドの金額（自動のときはここから時間とレベルを出す）
 */
export function makeCtx(champ, model, s, gold, goldValues) {
  let minute, level;
  if (s.evalMode === 'level') {
    level = s.level;
    minute = minuteForLevel(level);
  } else {
    minute = minuteForGold(gold);
    level = levelAtMinute(minute);
  }
  const enemyGold = Math.max(0, (minute - TIMELINE.goldStartMin) * TIMELINE.goldPerMin);
  let enemy = enemyStats(s.enemyPreset, level, enemyGold, goldValues);
  if (s.enemyManual) {
    const base = enemy.hp - enemy.bonusHp;
    enemy = { ...s.enemyManual, bonusHp: Math.max(0, s.enemyManual.hp - base) };
  }
  return {
    level, minute, enemy, ranged: champ.ranged,
    ranks: skillRanks(level, s.order || model.defaultOrder),
    missing: s.missing, fightTime: s.fightTime, physShare: s.physShare, opts: s.opts || {},
  };
}

export function evaluateBuild(champ, model, items, s, goldValues, ctxOverride) {
  const gold = items.reduce((sum, i) => sum + i.total, 0);
  const ctx = ctxOverride || makeCtx(champ, model, s, gold, goldValues);
  const res = model.evaluate(champ, items, ctx);
  return { ...res, gold: goldEfficiency(items, goldValues) * 100, cost: gold, ctx };
}

/** 総当たりで評価するときの共通の条件（全部のビルドを同じ時間・相手で比べる） */
export function searchCtx(champ, model, s, goldValues, coreCount, withBoots) {
  const gold = coreCount * 3000 + (withBoots ? 1100 : 0);
  return makeCtx(champ, model, s, gold, goldValues);
}

// 同時に 1 つしか持てないアイテムの組（データの区分の名前）
const SHARED_GROUPS = new Set(['Default', 'DisabledOnFIRSTBLOODMode', 'BuildsFromStopwatchGroup', 'ManaFlowItems', 'BootsWithoutActives', 'Boots']);

export function exclusiveKey(item) {
  return (item.groups || []).filter((g) => !SHARED_GROUPS.has(g));
}

/** n 個から k 個を選ぶ組み合わせを順に返す */
export function* combinations(n, k, start = 0, prefix = []) {
  if (prefix.length === k) { yield prefix; return; }
  for (let i = start; i <= n - (k - prefix.length); i++) yield* combinations(n, k, i + 1, [...prefix, i]);
}

export function countCombinations(n, k) {
  if (k > n || k < 0) return 0;
  let c = 1;
  for (let i = 0; i < k; i++) c = (c * (n - i)) / (i + 1);
  return Math.round(c);
}

/** 重みから各ビルドの点数を出す（各項目を最大値で割って足す） */
export function scoreAll(metrics, weights, count) {
  const keys = METRICS.map((m) => m.key);
  const max = {};
  for (const k of keys) {
    let m = 0;
    for (let i = 0; i < count; i++) m = Math.max(m, metrics[k][i]);
    max[k] = m || 1;
  }
  const wsum = keys.reduce((s, k) => s + (weights[k] || 0), 0) || 1;
  const score = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    let s = 0;
    for (const k of keys) if (weights[k]) s += (weights[k] * metrics[k][i]) / max[k];
    score[i] = (s / wsum) * 100;
  }
  return score;
}

/** 上位 n 件の番号 */
export function topIndices(score, n) {
  const idx = Array.from(score.keys());
  idx.sort((a, b) => score[b] - score[a]);
  return idx.slice(0, n);
}

/** 値が全体の何 % より上か */
export function percentile(arr, count, value) {
  let below = 0;
  for (let i = 0; i < count; i++) if (arr[i] < value) below++;
  return count > 1 ? (below / (count - 1)) * 100 : 100;
}

/**
 * 購入の流れ: 完成品を順に、素材から買っていく。各段階の持ち物を返す。
 * 素材は完成品に合わさったら持ち物から消す。
 */
export function purchaseSteps(order, itemById) {
  const steps = [];
  let inv = [];
  let spent = 0;
  const buy = (id) => {
    const it = itemById[id];
    // 持っていない素材を先に買い、そろったら素材を消して合成する
    const have = [...inv];
    for (const c of it.from) {
      const at = have.indexOf(c);
      if (at >= 0) have.splice(at, 1); else buy(c);
    }
    for (const c of it.from) { const at = inv.indexOf(c); if (at >= 0) inv.splice(at, 1); }
    inv.push(id);
    spent += it.price;
    steps.push({ id, inv: [...inv], spent });
  };
  for (const id of order) buy(id);
  return steps;
}

/** 並べ方をすべて返す */
export function permutations(arr) {
  if (arr.length <= 1) return [arr];
  const out = [];
  arr.forEach((x, i) => {
    for (const p of permutations([...arr.slice(0, i), ...arr.slice(i + 1)])) out.push([x, ...p]);
  });
  return out;
}

/**
 * 購入順ごとに、買うたびの強さを計算する。点数は「金額で積分した強さ」で、早く強くなる順ほど高い。
 * 返り値: { best: {order, points}, all: [{order, area}] }
 */
export function powerCurves(champ, model, ids, s, goldValues, itemById, weights) {
  const orders = permutations(ids);
  const cache = new Map();
  const evalInv = (inv) => {
    const key = [...inv].sort().join(',');
    if (!cache.has(key)) {
      const items = inv.map((id) => itemById[id]);
      const spent = items.reduce((t, i) => t + i.total, 0);
      // 購入の途中は、持ち物の金額から時間とレベルを出す
      const ctx = makeCtx(champ, model, { ...s, evalMode: 'auto' }, spent, goldValues);
      const r = model.evaluate(champ, items, ctx);
      cache.set(key, { dps: r.dps, burst: r.burst, ehp: r.ehp, level: ctx.level, minute: ctx.minute });
    }
    return cache.get(key);
  };
  const results = orders.map((order) => {
    const steps = purchaseSteps(order, itemById);
    const points = [{ spent: 0, inv: [], id: null, ...evalInv([]) }];
    for (const st of steps) points.push({ ...st, ...evalInv(st.inv) });
    return { order, points };
  });
  // 並べ方ごとの比較: 各項目を全体の最大で割り、金額で積分して重みで足す
  const max = { dps: 0, burst: 0, ehp: 0 };
  for (const r of results) for (const p of r.points) for (const k in max) max[k] = Math.max(max[k], p[k]);
  for (const r of results) {
    let area = 0;
    for (let i = 1; i < r.points.length; i++) {
      const a = r.points[i - 1], dx = r.points[i].spent - a.spent;
      for (const k in max) area += ((weights[k] || 0) * a[k] * dx) / (max[k] || 1);
    }
    r.area = area;
  }
  results.sort((a, b) => b.area - a.area);
  return results;
}
