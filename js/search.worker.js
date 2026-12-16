// 総当たりの探索。画面を止めないよう別の処理で動かす。part / parts で組み合わせを分けて、複数同時に動かせる。
import { CHAMPION_MODELS, evaluateBuild, searchCtx, combinations, countCombinations, exclusiveKey } from './engine.js';

self.onmessage = (e) => {
  const { champ, items, pool, boots, locked, count, settings, goldValues, part = 0, parts = 1 } = e.data;
  const model = CHAMPION_MODELS[champ.alias];
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  const free = pool.filter((id) => !locked.includes(id));
  const k = Math.max(0, count - locked.length);
  const bootList = boots.length ? boots : [null];
  const total = Math.ceil(countCombinations(free.length, k) / parts) * bootList.length;

  const ctx = searchCtx(champ, model, settings, goldValues, count, boots.length > 0);
  const metrics = { dps: new Float32Array(total), burst: new Float32Array(total), ehp: new Float32Array(total), gold: new Float32Array(total) };
  const builds = new Int32Array(total * (count + 1)).fill(-1);
  let n = 0, done = 0, index = -1;
  const lockedItems = locked.map((id) => byId[id]);

  for (const combo of combinations(free.length, k)) {
    // 複数の処理で分けるとき、自分の受け持ちだけを計算する
    if (++index % parts !== part) continue;
    const chosen = [...lockedItems, ...combo.map((i) => byId[free[i]])];
    // 同じ組のアイテムを 2 つ持つビルドは飛ばす
    const seen = new Set();
    let ok = true;
    for (const it of chosen) for (const g of exclusiveKey(it)) { if (seen.has(g)) ok = false; seen.add(g); }
    for (const b of bootList) {
      done++;
      if (!ok) continue;
      const list = b ? [...chosen, byId[b]] : chosen;
      const r = evaluateBuild(champ, model, list, settings, goldValues, ctx);
      metrics.dps[n] = r.dps; metrics.burst[n] = r.burst; metrics.ehp[n] = r.ehp; metrics.gold[n] = r.gold;
      list.forEach((it, j) => { builds[n * (count + 1) + j] = it.id; });
      n++;
    }
    if (done % 2000 < bootList.length) self.postMessage({ type: 'progress', done, total });
  }
  const trim = (a) => a.slice(0, n);
  const out = { dps: trim(metrics.dps), burst: trim(metrics.burst), ehp: trim(metrics.ehp), gold: trim(metrics.gold) };
  const b = builds.slice(0, n * (count + 1));
  self.postMessage({ type: 'done', count: n, width: count + 1, metrics: out, builds: b, ctx: { level: ctx.level, minute: ctx.minute, enemy: ctx.enemy } },
    [out.dps.buffer, out.burst.buffer, out.ehp.buffer, out.gold.buffer, b.buffer]);
};
