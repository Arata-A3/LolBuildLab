// 画面の動き: 設定の入力、総当たりの実行、結果の一覧、ビルドの詳しい内容とグラフ。
import { statGoldValues } from './calc.js';
import { ENEMY_PRESETS, TIMELINE } from './model.js';
import {
  CHAMPION_MODELS, METRICS, evaluateBuild, searchCtx, scoreAll, percentile, powerCurves,
  countCombinations, exclusiveKey,
} from './engine.js';
import { effectNote } from './items.js';
import { icon, fillIcons } from './icons.js';
import { lineChart } from './chart.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (v) => Math.round(v).toLocaleString('ja-JP');
const STORE = 'lolbuildlab.settings.v1';

const D = { meta: null, items: [], byId: {}, champ: null, model: null, goldValues: null };
let S = null; // 設定
let R = null; // 探索の結果
let view = { sort: 'score', selected: null, orderIdx: 0, table: false };

/* ---------- 設定 ---------- */

const OFFENSE = ['ad', 'as', 'crit', 'lethality', 'armorPenPct', 'critDmg'];
const DEFENSE = ['hp', 'armor', 'mr'];
const has = (it, keys) => keys.some((k) => it.stats[k] > 0);

function itemGroup(it) {
  if ((it.stats.ap || 0) >= 50 || it.stats.mana || it.stats.hsp || it.stats.manaRegenPct) return 'other';
  if (has(it, OFFENSE)) return 'offense';
  if (has(it, DEFENSE)) return 'defense';
  return 'other';
}

function defaultPool() {
  const pool = {};
  for (const it of D.items) if (it.kind === 'legendary') pool[it.id] = itemGroup(it) === 'offense' ? 'on' : 'off';
  return pool;
}

function defaults() {
  const opts = {};
  for (const o of D.model.options) opts[o.key] = o.default;
  return {
    champ: D.champ.alias,
    enemyPreset: 'fighter', enemyManual: null,
    evalMode: 'auto', level: 13,
    missing: 0.5, fightTime: 6, physShare: 0.5,
    order: [...D.model.defaultOrder], opts,
    weights: { dps: 3, burst: 2, ehp: 2, gold: 1 },
    count: 3, boots: [3006, 3047, 3111, 3158],
    pool: defaultPool(),
  };
}

function loadSettings() {
  const d = defaults();
  try {
    const saved = JSON.parse(localStorage.getItem(STORE) || 'null');
    if (saved && saved.champ === d.champ) {
      const s = { ...d, ...saved, opts: { ...d.opts, ...saved.opts }, weights: { ...d.weights, ...saved.weights } };
      // データにないアイテムを消し、新しいアイテムはおすすめの状態にする
      s.pool = Object.fromEntries(Object.keys(d.pool).map((id) => [id, saved.pool?.[id] ?? d.pool[id]]));
      s.boots = (saved.boots || d.boots).filter((id) => D.byId[id]);
      return s;
    }
  } catch { /* 読めないときは初めの設定にする */ }
  return d;
}
const saveSettings = () => localStorage.setItem(STORE, JSON.stringify(S));

/** 計算に渡す設定 */
function engineSettings() {
  return {
    evalMode: S.evalMode, level: S.level,
    enemyPreset: S.enemyPreset === 'manual' ? 'fighter' : S.enemyPreset,
    enemyManual: S.enemyPreset === 'manual' ? S.enemyManual : null,
    missing: S.missing, fightTime: S.fightTime, physShare: S.physShare, order: S.order, opts: S.opts,
  };
}

const poolIds = () => Object.entries(S.pool).filter(([, v]) => v !== 'off').map(([id]) => +id);
const lockedIds = () => Object.entries(S.pool).filter(([, v]) => v === 'lock').map(([id]) => +id);
const currentCtx = () => searchCtx(D.champ, D.model, engineSettings(), D.goldValues, S.count, S.boots.length > 0);

/* ---------- 設定の画面 ---------- */

function seg(el, options, value, onPick) {
  el.innerHTML = options.map(([v, label]) => `<button type="button" data-v="${v}" aria-pressed="${String(v) === String(value)}">${label}</button>`).join('');
  el.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    onPick(b.dataset.v);
  };
}
function setPressed(el, value) {
  el.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === String(value))));
}

function itemTile(it, state, extra = '') {
  return `<button type="button" class="tile ${state}" data-id="${it.id}" title="${esc(it.name)}" aria-label="${esc(it.name)}" aria-pressed="${state !== 'off'}">
    <img src="${it.icon}" alt="" loading="lazy">${state === 'lock' ? `<span class="badge">${icon('lock')}</span>` : ''}${extra}</button>`;
}

function renderChamps() {
  $('champs').innerHTML = D.meta.champions.map((c) => {
    const ready = !!CHAMPION_MODELS[c.alias];
    return `<button type="button" class="champ" ${ready ? '' : 'disabled'} aria-pressed="${c.alias === D.champ.alias}">
      <img src="${c.icon}" alt="">${esc(c.name)}${ready ? '' : '<span class="tag">準備中</span>'}</button>`;
  }).join('');
  $('patch').textContent = `パッチ ${D.meta.patch}`;
}

function renderEnemy() {
  const opts = [...Object.entries(ENEMY_PRESETS).map(([k, p]) => [k, p.label]), ['manual', '手入力']];
  seg($('enemyPreset'), opts, S.enemyPreset, (v) => {
    if (v === 'manual' && !S.enemyManual) {
      const e = currentCtx().enemy;
      S.enemyManual = { hp: e.hp, armor: e.armor, mr: e.mr };
    }
    S.enemyPreset = v;
    changed();
  });
  renderEnemyStats();
}

function renderEnemyStats() {
  const el = $('enemyStats');
  const fields = [['hp', '体力'], ['armor', '物理防御'], ['mr', '魔法防御']];
  if (S.enemyPreset === 'manual') {
    el.innerHTML = fields.map(([k, l]) => `<label class="stat-in"><span>${l}</span><input type="number" min="1" step="10" data-k="${k}" value="${S.enemyManual[k]}"></label>`).join('');
    el.querySelectorAll('input').forEach((inp) => inp.addEventListener('change', () => {
      S.enemyManual[inp.dataset.k] = Math.max(0, +inp.value || 0);
      changed();
    }));
  } else {
    const e = currentCtx().enemy;
    el.innerHTML = fields.map(([k, l]) => `<div class="stat-ro"><span>${l}</span><b>${fmt(e[k])}</b></div>`).join('');
  }
}

function renderEval() {
  seg($('evalMode'), [['auto', 'アイテムの金額から'], ['level', 'レベルを決める']], S.evalMode, (v) => { S.evalMode = v; changed(); });
  $('levelRow').hidden = S.evalMode !== 'level';
  $('level').value = S.level;
  $('levelOut').textContent = S.level;
  const ctx = currentCtx();
  $('evalNote').textContent = S.evalMode === 'auto'
    ? `完成アイテム ${S.count} 個${S.boots.length ? 'とブーツ' : ''}を買い終えるころ、${ctx.minute.toFixed(1)} 分・レベル ${ctx.level} で比べます`
    : `${ctx.minute.toFixed(1)} 分ごろのレベル ${ctx.level} で比べます`;
}

function bindSlider(id, get, set, show) {
  const el = $(id), out = $(`${id}Out`);
  el.value = get();
  out.textContent = show(get());
  el.oninput = () => { set(+el.value); out.textContent = show(get()); changed(true); };
}

function renderFight() {
  bindSlider('level', () => S.level, (v) => { S.level = v; }, (v) => v);
  bindSlider('missing', () => S.missing * 100, (v) => { S.missing = v / 100; }, (v) => `${v}%`);
  bindSlider('fightTime', () => S.fightTime, (v) => { S.fightTime = v; }, (v) => `${v} 秒`);
  bindSlider('physShare', () => S.physShare * 100, (v) => { S.physShare = v / 100; }, (v) => `${v}%`);
  const orders = [['Q', 'E', 'W'], ['Q', 'W', 'E'], ['E', 'Q', 'W'], ['E', 'W', 'Q'], ['W', 'Q', 'E'], ['W', 'E', 'Q']];
  $('order').innerHTML = orders.map((o) => `<option value="${o.join('')}" ${o.join('') === S.order.join('') ? 'selected' : ''}>${o.join(' → ')}</option>`).join('');
  $('order').onchange = () => { S.order = $('order').value.split(''); changed(); };
  $('champOpts').innerHTML = D.model.options.map((o) => o.type === 'bool'
    ? `<label class="row check"><input type="checkbox" data-k="${o.key}" ${S.opts[o.key] ? 'checked' : ''}><span>${esc(o.label)}</span></label>`
    : `<label class="row"><span>${esc(o.label)}</span><input type="number" data-k="${o.key}" step="${o.step}" min="${o.min}" value="${S.opts[o.key]}"></label>`).join('');
  $('champOpts').querySelectorAll('input').forEach((inp) => inp.addEventListener('change', () => {
    S.opts[inp.dataset.k] = inp.type === 'checkbox' ? inp.checked : +inp.value;
    changed();
  }));
}

const METRIC_ICONS = { dps: 'bolt', burst: 'sword', ehp: 'shield', gold: 'coin' };

function renderWeights() {
  $('weights').innerHTML = METRICS.map((m) => `<label class="row slider"><span>${icon(METRIC_ICONS[m.key])}${m.label}</span>
    <input type="range" min="0" max="5" step="1" data-k="${m.key}" value="${S.weights[m.key]}"><output>${S.weights[m.key]}</output></label>`).join('');
  $('weights').querySelectorAll('input').forEach((inp) => inp.addEventListener('input', () => {
    S.weights[inp.dataset.k] = +inp.value;
    inp.nextElementSibling.textContent = inp.value;
    saveSettings();
    rescore();
  }));
}

let pickMode = 'toggle';

function renderSearchSettings() {
  seg($('count'), [[2, '2'], [3, '3'], [4, '4']], S.count, (v) => { S.count = +v; changed(); });
  const boots = D.items.filter((i) => i.kind === 'boots');
  $('boots').innerHTML = boots.map((b) => itemTile(b, S.boots.includes(b.id) ? 'on' : 'off')).join('');
  $('boots').onclick = (e) => {
    const t = e.target.closest('.tile');
    if (!t) return;
    const id = +t.dataset.id;
    S.boots = S.boots.includes(id) ? S.boots.filter((x) => x !== id) : [...S.boots, id];
    changed();
  };
  setPressed($('pickMode'), pickMode);
  $('pickMode').onclick = (e) => {
    const b = e.target.closest('button');
    if (b) { pickMode = b.dataset.v; setPressed($('pickMode'), pickMode); }
  };
  const groups = [['offense', '攻撃'], ['defense', '防御'], ['other', '魔力・マナ・サポート']];
  const legend = D.items.filter((i) => i.kind === 'legendary').sort((a, b) => a.name.localeCompare(b.name, 'ja'));
  $('pool').innerHTML = groups.map(([g, label]) => `<div class="pool-group"><div class="pool-label">${label}</div>
    <div class="tiles">${legend.filter((i) => itemGroup(i) === g).map((i) => itemTile(i, S.pool[i.id])).join('')}</div></div>`).join('');
  $('pool').onclick = (e) => {
    const t = e.target.closest('.tile');
    if (!t) return;
    const id = t.dataset.id, cur = S.pool[id];
    if (pickMode === 'lock') S.pool[id] = cur === 'lock' ? 'on' : 'lock';
    else S.pool[id] = cur === 'off' ? 'on' : 'off';
    changed();
  };
  $('poolDefault').onclick = () => { S.pool = defaultPool(); changed(); };
  $('poolAll').onclick = () => { for (const id in S.pool) if (S.pool[id] === 'off') S.pool[id] = 'on'; changed(); };
  $('poolNone').onclick = () => { for (const id in S.pool) if (S.pool[id] === 'on') S.pool[id] = 'off'; changed(); };

  const locked = lockedIds();
  const free = poolIds().length - locked.length;
  const n = countCombinations(free, S.count - locked.length) * Math.max(1, S.boots.length);
  const msgs = [`候補 ${poolIds().length} 個`];
  if (locked.length) msgs.push(`必ず入れる ${locked.length} 個`);
  msgs.push(`組み合わせ ${fmt(n)} 通り`);
  if (locked.length > S.count) msgs.push('必ず入れるアイテムが、完成アイテムの数より多くなっています');
  const seen = new Set();
  for (const id of locked) for (const g of exclusiveKey(D.byId[id])) { if (seen.has(g)) msgs.push('必ず入れるアイテムに、同時に持てないものがあります'); seen.add(g); }
  $('poolSummary').textContent = msgs.join('・');
}

function renderSettings() {
  renderEnemy();
  renderEval();
  renderFight();
  renderWeights();
  renderSearchSettings();
}

let timer = null;
function changed(light) {
  saveSettings();
  if (!light) renderSettings();
  else { renderEval(); renderEnemyStats(); }
  clearTimeout(timer);
  timer = setTimeout(runSearch, light ? 350 : 150);
}

/* ---------- 探索 ---------- */

let workers = [];
const MAX_BUILDS = 1500000;

function runSearch() {
  workers.forEach((w) => w.terminate());
  workers = [];
  const locked = lockedIds();
  const pool = poolIds();
  const free = pool.length - locked.length;
  const total = countCombinations(free, S.count - locked.length) * Math.max(1, S.boots.length);
  if (locked.length > S.count || total === 0) {
    R = null; renderResults(); return;
  }
  if (total > MAX_BUILDS) {
    R = null;
    renderResults('組み合わせが多すぎます。候補のアイテムを減らしてください');
    return;
  }
  const parts = Math.max(1, Math.min(navigator.hardwareConcurrency || 4, 8, Math.ceil(total / 3000)));
  const done = new Array(parts).fill(0), totals = new Array(parts).fill(1), outs = [];
  const prog = $('progress');
  prog.hidden = false;
  const update = () => {
    const d = done.reduce((a, b) => a + b, 0), t = totals.reduce((a, b) => a + b, 0);
    prog.querySelector('.bar').style.setProperty('--p', `${Math.min(100, (d / t) * 100)}%`);
    prog.querySelector('span').textContent = `${fmt(d)} / ${fmt(t)}`;
  };
  const payload = {
    champ: D.champ, items: D.items, pool, boots: S.boots, locked, count: S.count,
    settings: engineSettings(), goldValues: D.goldValues, parts,
  };
  const started = performance.now();
  for (let part = 0; part < parts; part++) {
    const w = new Worker(new URL('./search.worker.js', import.meta.url), { type: 'module' });
    workers.push(w);
    w.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'progress') { done[part] = m.done; totals[part] = m.total; update(); return; }
      outs[part] = m;
      w.terminate();
      if (outs.filter(Boolean).length === parts) finish(outs, performance.now() - started);
    };
    w.onerror = (err) => { console.error(err); prog.hidden = true; renderResults('計算の途中で問題が起きました'); };
    w.postMessage({ ...payload, part });
  }
}

function finish(outs, ms) {
  workers = [];
  $('progress').hidden = true;
  const count = outs.reduce((s, o) => s + o.count, 0);
  const width = outs[0].width;
  const metrics = {};
  for (const m of METRICS) {
    const a = new Float32Array(count);
    let at = 0;
    for (const o of outs) { a.set(o.metrics[m.key], at); at += o.count; }
    metrics[m.key] = a;
  }
  const builds = new Int32Array(count * width);
  let at = 0;
  for (const o of outs) { builds.set(o.builds, at); at += o.builds.length; }
  R = { count, width, metrics, builds, ctx: outs[0].ctx, ms };
  view.selected = null;
  rescore();
}

function buildAt(i) {
  const out = [];
  for (let j = 0; j < R.width; j++) {
    const id = R.builds[i * R.width + j];
    if (id >= 0) out.push(id);
  }
  return out;
}

function rescore() {
  if (!R) return;
  R.score = scoreAll(R.metrics, S.weights, R.count);
  const key = view.sort === 'score' ? R.score : R.metrics[view.sort];
  const idx = Array.from({ length: R.count }, (_, i) => i);
  // 点数（または選んだ項目）の高い順に並べ、上位を出す
  idx.sort((a, b) => key[b] - key[a]);
  R.top = idx.slice(0, 30);
  if (view.selected === null || !R.top.includes(view.selected)) view.selected = R.top[0];
  renderResults();
  renderDetail();
}

/* ---------- 結果の一覧 ---------- */

function itemsCell(ids) {
  return `<div class="build">${ids.map((id) => {
    const it = D.byId[id];
    return `<span class="bi"><img src="${it.icon}" alt="">${esc(it.name)}</span>`;
  }).join('')}</div>`;
}

function renderResults(message) {
  const table = $('rank');
  if (!R) {
    table.innerHTML = `<tbody><tr><td class="empty">${esc(message || '候補のアイテムを選ぶと、ここにビルドが出ます')}</td></tr></tbody>`;
    $('resultNote').textContent = '';
    $('detail').hidden = true;
    return;
  }
  const cols = [['score', '点数'], ...METRICS.map((m) => [m.key, m.label])];
  table.innerHTML = `<thead><tr><th>順位</th><th>アイテム</th>${cols.map(([k, l]) => `<th class="num"><button type="button" class="sort" data-k="${k}" aria-pressed="${view.sort === k}">${l}</button></th>`).join('')}</tr></thead>
    <tbody>${R.top.map((i, r) => `<tr data-i="${i}" class="${i === view.selected ? 'sel' : ''}" tabindex="0">
      <td class="num">${r + 1}</td><td>${itemsCell(buildAt(i))}</td>
      <td class="num strong">${R.score[i].toFixed(1)}</td>
      ${METRICS.map((m) => `<td class="num">${fmt(R.metrics[m.key][i])}${m.unit}</td>`).join('')}
    </tr>`).join('')}</tbody>`;
  table.querySelectorAll('.sort').forEach((b) => b.addEventListener('click', () => { view.sort = b.dataset.k; rescore(); }));
  table.querySelectorAll('tbody tr').forEach((tr) => {
    const pick = () => { view.selected = +tr.dataset.i; view.orderIdx = 0; renderResults(); renderDetail(); };
    tr.addEventListener('click', pick);
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') pick(); });
  });
  const e = R.ctx.enemy;
  $('resultNote').textContent = `${fmt(R.count)} 通りを比べました・${R.ctx.minute.toFixed(1)} 分・レベル ${R.ctx.level}・相手は体力 ${fmt(e.hp)}、物理防御 ${fmt(e.armor)}、魔法防御 ${fmt(e.mr)}`;
}

/* ---------- ビルドの詳しい内容 ---------- */

function partName(k) {
  const a = D.champ.abilities[k];
  return a ? `${k} ${a.name}` : k;
}

function bars(parts) {
  const rows = Object.entries(parts).filter(([, v]) => v > 0.5).sort((a, b) => b[1] - a[1]);
  const max = rows[0]?.[1] || 1;
  return `<div class="bars">${rows.map(([k, v]) => `<div class="bar-row"><span class="bar-label">${esc(partName(k))}</span>
    <span class="bar-track"><span class="bar-fill" style="width:${(v / max) * 100}%"></span></span><span class="bar-val">${fmt(v)}</span></div>`).join('')}</div>`;
}

function renderDetail() {
  const el = $('detail');
  if (!R || view.selected === null) { el.hidden = true; return; }
  el.hidden = false;
  const i = view.selected;
  const ids = buildAt(i);
  const items = ids.map((id) => D.byId[id]);
  const res = evaluateBuild(D.champ, D.model, items, engineSettings(), D.goldValues, currentCtx());
  const d = res.detail, st = d.st;

  const meters = METRICS.map((m) => {
    const p = percentile(R.metrics[m.key], R.count, R.metrics[m.key][i]);
    return `<div class="meter"><span class="meter-label">${icon(METRIC_ICONS[m.key])}${m.label}</span>
      <span class="meter-track"><span class="meter-fill" style="width:${Math.max(2, p)}%"></span></span>
      <span class="meter-val">上位 ${Math.max(1, Math.round(100 - p))}%</span></div>`;
  }).join('');

  const stats = [
    ['攻撃力', fmt(st.ad)], ['攻撃速度', d.attackSpeed.toFixed(2)], ['クリティカル率', `${Math.round(st.crit * 100)}%`],
    ['体力', fmt(d.hpTotal)], ['物理防御', fmt(st.armor)], ['魔法防御', fmt(st.mr)],
    ['スキルヘイスト', fmt(st.ah + st.basicAh)], ['脅威', fmt(st.lethality)], ['物理防御貫通', `${Math.round(st.armorPenPct * 100)}%`],
    ['パッシブのスタック', fmt(d.stacks)],
  ].map(([l, v]) => `<div class="stat-ro"><span>${l}</span><b>${v}</b></div>`).join('');

  const c = d.counts;
  const countText = `${S.fightTime} 秒の間に、通常攻撃 ${c.nAA} 回、Q ${c.nQ} 回、W ${c.nW} 回、E ${c.nE} 回。E は 1 回で ${c.eStrikes} 回攻撃します`;

  const notes = items.map((it) => [it, effectNote(it)]).filter(([, n]) => n);

  el.innerHTML = `
    <div class="detail-head"><h2>ビルドの詳しい内容</h2>${itemsCell(ids)}<span class="note">合計 ${fmt(res.cost)} ゴールド</span></div>
    <div class="grid2">
      <div><h3>全体のバランス</h3><p class="note">見つかったビルドの中での位置</p>${meters}</div>
      <div><h3>ステータス</h3><div class="stat-grid">${stats}</div></div>
    </div>
    <div class="grid2">
      <div><h3>瞬間火力の内訳</h3><p class="note">合計 ${fmt(res.burst)}</p>${bars(d.burstParts)}</div>
      <div><h3>DPS の内訳</h3><p class="note">${countText}</p>${bars(d.dpsParts)}</div>
    </div>
    <div class="spike">
      <div class="spike-head"><h3>パワースパイク</h3>
        <button type="button" class="ghost" id="toggleTable"><span data-icon="${view.table ? 'chart' : 'table'}"></span>${view.table ? 'グラフで見る' : '表で見る'}</button></div>
      <p class="note">素材から順に買ったときの、買うたびの強さ。相手も時間とともに強くなります</p>
      <div class="orders" id="orders"></div>
      <div id="spikeBody"></div>
    </div>
    ${notes.length ? `<div class="notes"><h3>${icon('alert')}計算に入っていない効果</h3><ul>${notes.map(([it, n]) => `<li><b>${esc(it.name)}</b>: ${esc(n)}</li>`).join('')}</ul></div>` : ''}`;
  fillIcons(el);
  $('toggleTable').onclick = () => { view.table = !view.table; renderDetail(); };
  renderSpikes(ids);
}

function renderSpikes(ids) {
  const curves = powerCurves(D.champ, D.model, ids, engineSettings(), D.goldValues, D.byId, S.weights);
  const shown = curves.slice(0, 4);
  if (view.orderIdx >= shown.length) view.orderIdx = 0;
  $('orders').innerHTML = `<span class="orders-label">買う順</span>${shown.map((c, k) => `<button type="button" class="order" aria-pressed="${k === view.orderIdx}" data-k="${k}">
    ${k === 0 ? '<span class="tag good">早く強くなる順</span>' : ''}${c.order.map((id) => `<img src="${D.byId[id].icon}" alt="${esc(D.byId[id].name)}" title="${esc(D.byId[id].name)}">`).join('<span class="arrow">→</span>')}</button>`).join('')}`;
  $('orders').onclick = (e) => {
    const b = e.target.closest('.order');
    if (b) { view.orderIdx = +b.dataset.k; renderSpikes(ids); }
  };
  const pts = shown[view.orderIdx].points;
  const body = $('spikeBody');
  if (view.table) {
    body.innerHTML = `<div class="table-wrap"><table class="plain"><thead><tr><th class="num">分</th><th class="num">レベル</th><th>買ったもの</th>
      ${METRICS.slice(0, 3).map((m) => `<th class="num">${m.label}</th>`).join('')}</tr></thead><tbody>
      ${pts.map((p) => `<tr><td class="num">${p.minute.toFixed(1)}</td><td class="num">${p.level}</td><td>${p.id ? esc(D.byId[p.id].name) : 'なし'}</td>
        ${METRICS.slice(0, 3).map((m) => `<td class="num">${fmt(p[m.key])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    return;
  }
  body.innerHTML = '<div class="charts">' + METRICS.slice(0, 3).map((m) => `<div class="chart" id="chart-${m.key}"></div>`).join('') + '</div>';
  for (const m of METRICS.slice(0, 3)) {
    lineChart($(`chart-${m.key}`), {
      title: m.label,
      xLabel: '分',
      points: pts.map((p) => {
        const it = p.id ? D.byId[p.id] : null;
        const big = !!it && (it.kind === 'legendary' || it.kind === 'boots');
        return {
          x: p.minute, y: p[m.key], big,
          label: big ? esc(it.name.split(/\s/)[0].slice(0, 7)) : '',
          tip: `<b>${p.minute.toFixed(1)} 分・レベル ${p.level}</b><br>${it ? `${esc(it.name)} を買ったとき` : 'アイテムなし'}<br>${m.label} ${fmt(p[m.key])}`,
        };
      }),
    });
  }
}

/* ---------- 計算のしかた ---------- */

function renderHowto() {
  const general = [
    `時間とレベルは、1 分あたり ${TIMELINE.goldPerMin} ゴールドを ${TIMELINE.goldStartMin} 分から得るものとし、ジャングルのレベルの目安から決める`,
    '総当たりでは、すべてのビルドを同じ時点で比べる。時点は完成アイテム 1 個を 3000 ゴールド、ブーツを 1100 ゴールドとして決める',
    '相手の体力と防御は、平均的な基本ステータスに、その時点の所持金の一部を体力と防御にあてた分を足したもの',
    '物理防御の低下、割合の貫通、脅威の順に計算する。脅威はそのまま物理防御から引く',
    'クリティカルは期待値で計算する',
    '実効体力は、体力とシールドを、受けるダメージの物理と魔法の割合に合わせて防御で割り戻したもの',
    '金銭効率は、ステータスを基本アイテムの値段で金額に直した合計をビルドの値段で割ったもの。固有の効果は入らない',
    '点数は、各項目を見つかったビルドの中の最大値で割り、重視することの重みで平均したもの',
    '買う順は、強さを使った金額で積み上げた量が大きいものほど早く強くなる順とする',
    '計算に入っていないアイテムの効果は、ビルドの詳しい内容に出す',
  ];
  $('howto').innerHTML = `<h3>全体</h3><ul>${general.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
    <h3>${esc(D.champ.name)}</h3><ul>${D.model.assumptions.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`;
}

/* ---------- 起動 ---------- */

async function main() {
  fillIcons();
  window.VersionHistory?.attach($('version'), 'version.json');
  const get = (p) => fetch(p).then((r) => r.json());
  D.meta = await get('data/meta.json');
  D.items = await get('data/items.json');
  D.byId = Object.fromEntries(D.items.map((i) => [i.id, i]));
  D.goldValues = statGoldValues(D.items);
  D.champ = await get('data/champions/belveth.json');
  D.model = CHAMPION_MODELS.belveth;
  S = loadSettings();
  renderChamps();
  renderSettings();
  renderHowto();
  renderResults('計算しています');
  runSearch();
}

main();
