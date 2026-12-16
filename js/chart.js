// 折れ線のグラフ（1 本の線）。購入のたびの強さを時間に沿って描く。
// 線は 2px、点は 8px 以上、目盛りは控えめ、マウスを乗せると縦線と吹き出しを出す。

const W = 340, H = 190, M = { l: 48, r: 14, t: 14, b: 30 };

function niceTicks(max, n = 4) {
  if (max <= 0) return [0];
  const raw = max / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((s) => s * mag).find((s) => s >= raw);
  const out = [];
  for (let v = 0; v <= max + 1e-9; v += step) out.push(v);
  if (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
  return out;
}

const fmt = (v) => Math.round(v).toLocaleString('ja-JP');

/**
 * points: [{ x, y, big, label, tip }]  big の点は大きく描き、label を点の上に出す。
 * tip は吹き出しに出す HTML。
 */
export function lineChart(el, { title, points, xLabel }) {
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const xMin = Math.floor(Math.min(...xs)), xMax = Math.ceil(Math.max(...xs));
  const yTicks = niceTicks(Math.max(...ys));
  const yMax = yTicks[yTicks.length - 1] || 1;
  const px = (x) => M.l + ((x - xMin) / (xMax - xMin || 1)) * (W - M.l - M.r);
  const py = (y) => H - M.b - (y / yMax) * (H - M.t - M.b);
  const xStep = Math.max(1, Math.ceil((xMax - xMin) / 6 / 5) * 5);
  const xTicks = [];
  for (let x = Math.ceil(xMin / xStep) * xStep; x <= xMax; x += xStep) xTicks.push(x);

  const grid = yTicks.map((t) => `<line class="grid" x1="${M.l}" x2="${W - M.r}" y1="${py(t)}" y2="${py(t)}"/>
    <text class="tick" x="${M.l - 6}" y="${py(t) + 4}" text-anchor="end">${fmt(t)}</text>`).join('');
  const xt = xTicks.map((t) => `<text class="tick" x="${px(t)}" y="${H - M.b + 16}" text-anchor="middle">${t}</text>`).join('');
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${px(p.x).toFixed(1)},${py(p.y).toFixed(1)}`).join('');
  const dots = points.map((p) => p.big
    ? `<circle class="dot big" cx="${px(p.x)}" cy="${py(p.y)}" r="5"/>`
    : `<circle class="dot" cx="${px(p.x)}" cy="${py(p.y)}" r="4"/>`).join('');
  // 直接の名前は大きい点だけ。重なりを避けるため、近すぎるものは出さない
  let lastX = -Infinity;
  const labels = points.filter((p) => p.big && p.label).map((p) => {
    const x = px(p.x);
    if (x - lastX < 46) return '';
    lastX = x;
    const anchor = x > W - 60 ? 'end' : 'middle';
    return `<text class="dlabel" x="${x}" y="${Math.max(11, py(p.y) - 10)}" text-anchor="${anchor}">${p.label}</text>`;
  }).join('');

  el.innerHTML = `<div class="chart-title">${title}</div>
    <div class="chart-wrap"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${title}">
      ${grid}${xt}
      <text class="tick" x="${W - M.r}" y="${H - 2}" text-anchor="end">${xLabel}</text>
      <line class="axis" x1="${M.l}" x2="${W - M.r}" y1="${H - M.b}" y2="${H - M.b}"/>
      <path class="line" d="${path}"/>
      ${dots}${labels}
      <line class="cross" x1="0" x2="0" y1="${M.t}" y2="${H - M.b}" visibility="hidden"/>
      <circle class="dot hover" r="6" visibility="hidden"/>
      <rect class="hit" x="${M.l}" y="0" width="${W - M.l - M.r}" height="${H}"/>
    </svg><div class="tooltip" hidden></div></div>`;

  const svg = el.querySelector('svg');
  const cross = svg.querySelector('.cross'), hov = svg.querySelector('.hover'), tip = el.querySelector('.tooltip');
  const show = (clientX) => {
    const r = svg.getBoundingClientRect();
    const sx = ((clientX - r.left) / r.width) * W;
    let best = 0;
    points.forEach((p, i) => { if (Math.abs(px(p.x) - sx) < Math.abs(px(points[best].x) - sx)) best = i; });
    const p = points[best], x = px(p.x), y = py(p.y);
    cross.setAttribute('x1', x); cross.setAttribute('x2', x); cross.setAttribute('visibility', 'visible');
    hov.setAttribute('cx', x); hov.setAttribute('cy', y); hov.setAttribute('visibility', 'visible');
    tip.innerHTML = p.tip;
    tip.hidden = false;
    const left = (x / W) * r.width;
    tip.style.left = `${Math.min(Math.max(left, 70), r.width - 70)}px`;
    tip.style.top = `${(y / H) * r.height}px`;
  };
  const hide = () => { cross.setAttribute('visibility', 'hidden'); hov.setAttribute('visibility', 'hidden'); tip.hidden = true; };
  const hit = svg.querySelector('.hit');
  hit.addEventListener('pointermove', (e) => show(e.clientX));
  hit.addEventListener('pointerdown', (e) => show(e.clientX));
  hit.addEventListener('pointerleave', hide);
}
