// Draws the beam figures described in js/engine/beam-working.js as SVG:
//   beam     the beam (or the part left of a cut) with supports, loads,
//            reactions, resultants, the cut's V and M, and dimension lines (m)
//   diagram  shear force, bending moment or deflection under a small beam
// Pure strings, no DOM access.

import { esc, fmt } from '../core/format.js';

const px = (n) => Math.round(n * 10) / 10;
const W = 520;

function label(s) {
  return esc(String(s)).replace(/([A-Za-zθ])_([A-Za-z0-9]+)/g, (_, a, b) => `${a}<tspan class="f-sub" dy="3">${b}</tspan><tspan dy="-3">​</tspan>`);
}
function text(x, y, str, cls, anchor = 'middle') {
  return `<text class="${cls}" x="${px(x)}" y="${px(y)}" text-anchor="${anchor}">${label(str)}</text>`;
}
function arrow(x1, y1, x2, y2, cls, head = 8) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const w = head * 0.5;
  const bx = x2 - head * Math.cos(a);
  const by = y2 - head * Math.sin(a);
  const [nx, ny] = [-Math.sin(a) * w, Math.cos(a) * w];
  return `<g class="${cls}"><line x1="${px(x1)}" y1="${px(y1)}" x2="${px(bx)}" y2="${px(by)}"/><path d="M${px(x2)} ${px(y2)}L${px(bx + nx)} ${px(by + ny)}L${px(bx - nx)} ${px(by - ny)}Z"/></g>`;
}
/** Curved arrow round (cx, cy): clockwise (cw) or anticlockwise, radius r, gap at the bottom. */
function turnArrow(cx, cy, r, cw, cls) {
  const [a1, a2] = cw ? [Math.PI * 0.75, Math.PI * 2.25] : [Math.PI * 2.25, Math.PI * 0.75];
  const p = (a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const [x1, y1] = p(a1);
  const [x2, y2] = p(a2);
  const tip = cw ? a2 : a2;
  const [tx, ty] = p(tip);
  const tang = cw ? tip + Math.PI / 2 : tip - Math.PI / 2;
  const h = 7;
  const [bx, by] = [tx - h * Math.cos(tang), ty - h * Math.sin(tang)];
  const [nx, ny] = [-Math.sin(tang) * 3.5, Math.cos(tang) * 3.5];
  return `<g class="${cls}"><path class="f-turn" d="M${px(x1)} ${px(y1)}A${r} ${r} 0 1 ${cw ? 1 : 0} ${px(x2)} ${px(y2)}"/><path d="M${px(tx)} ${px(ty)}L${px(bx + nx)} ${px(by + ny)}L${px(bx - nx)} ${px(by - ny)}Z"/></g>`;
}
function dimH(x1, x2, y, str) {
  const t = (x) => `<path class="f-dim" d="M${px(x - 3)} ${px(y + 3)}L${px(x + 3)} ${px(y - 3)}"/>`;
  return `<line class="f-dim" x1="${px(x1)}" y1="${px(y)}" x2="${px(x2)}" y2="${px(y)}"/>${t(x1)}${t(x2)}${text((x1 + x2) / 2, y - 4, str, 'f-dim-text')}`;
}
function support(type, x, y, side) {
  const hatch = (yy, x0 = -12, x1 = 12) => {
    let d = '';
    for (let k = x0; k <= x1; k += 5) d += `M${k} ${yy}l-4 5`;
    return `<path class="f-hatch" d="${d}"/>`;
  };
  let body;
  if (type === 'fixed') {
    // a wall on the side away from the beam
    const s = side;
    let d = '';
    for (let k = -16; k <= 14; k += 5) d += `M0 ${k}l${s * 5} 5`;
    body = `<path class="f-ground" d="M0 -18V18"/><path class="f-hatch" d="${d}"/>`;
  } else if (type === 'pin') body = `<path class="f-support" d="M0 3L-9 18H9Z"/><path class="f-ground" d="M-13 18H13"/>${hatch(18)}`;
  else body = `<path class="f-support" d="M0 3L-9 15H9Z"/><circle class="f-support" cx="-5" cy="19" r="3"/><circle class="f-support" cx="5" cy="19" r="3"/><path class="f-ground" d="M-13 23H13"/>${hatch(23)}`;
  return `<g transform="translate(${px(x)} ${px(y)})">${body}</g>`;
}
const kN = (v) => `${fmt(Math.abs(v), 2)} kN`;

// ───────────────────────── the beam ─────────────────────────

function beamSvg(f) {
  const L = f.L;
  const ml = 40;
  const full = W - ml - 40;
  const k = full / L;
  const end = f.upTo ?? L;
  const Wv = W; // same scale as the whole beam, so every step lines up
  const sx = (x) => ml + x * k;
  const wMax = Math.max(1e-9, ...f.loads.filter((l) => l.type === 'udl').flatMap((l) => [Math.abs(l.w1), Math.abs(l.w2)]));
  const hasUp = f.loads.length || f.resultants.length;
  const yb = hasUp ? 92 : 40; // beam line
  const vReact = f.reactions.some((r) => r.kind === 'V');
  const under = Math.max(f.supports.length ? 30 : 10, vReact ? 74 : 0, f.cut ? 40 : 0);
  let back = '';
  let mid = '';
  let front = '';

  // distributed loads (band of arrows, height ∝ intensity)
  for (const l of f.loads.filter((q) => q.type === 'udl')) {
    const [x1, x2] = [sx(l.x1), sx(l.x2)];
    const h = (w) => 14 + (30 * Math.abs(w)) / wMax;
    const top = (x) => yb - 6 - h(l.w1 + ((l.w2 - l.w1) * (x - x1)) / (x2 - x1 || 1));
    mid += `<path class="f-udl-band" d="M${px(x1)} ${px(yb - 6)}L${px(x1)} ${px(top(x1))}L${px(x2)} ${px(top(x2))}L${px(x2)} ${px(yb - 6)}Z"/>`;
    const nArrows = Math.max(2, Math.round((x2 - x1) / 22));
    for (let i = 0; i <= nArrows; i++) {
      const x = x1 + ((x2 - x1) * i) / nArrows;
      if (top(x) < yb - 14) mid += arrow(x, top(x), x, yb - 4, 'f-load f-load--thin', 6);
    }
    const lab = Math.abs(l.w1 - l.w2) < 1e-9 ? `${fmt(Math.abs(l.w1), 2)} kN/m` : `${fmt(l.w1, 2)} → ${fmt(l.w2, 2)} kN/m`;
    front += text((x1 + x2) / 2, Math.min(top(x1), top(x2)) - 6, lab, 'f-load-text');
  }
  // resultants of distributed loads (dashed), with the load faint behind
  for (const r of f.resultants) {
    back += `<rect class="f-udl-ghost" x="${px(sx(r.x1))}" y="${px(yb - 30)}" width="${px((r.x2 - r.x1) * k)}" height="24"/>`;
    front += arrow(sx(r.xbar), yb - 62, sx(r.xbar), yb - 4, 'f-load f-resultant');
    front += text(sx(r.xbar), yb - 67, `W = ${kN(r.W)}`, 'f-load-text');
  }
  // point loads and moments
  for (const l of f.loads) {
    if (l.type === 'point') {
      const down = l.P >= 0;
      const x = sx(l.x);
      front += down ? arrow(x, yb - 58, x, yb - 4, 'f-load') : arrow(x, yb - 4, x, yb - 58, 'f-load');
      front += text(x, yb - 63, kN(l.P), 'f-load-text');
    } else if (l.type === 'moment') {
      const x = sx(l.x);
      front += turnArrow(x, yb, 18, l.M >= 0, 'f-load');
      const covered = f.loads.some((q) => q.type === 'udl' && q.x1 < l.x + 1e-9 && q.x2 > l.x - 1e-9);
      front += text(x, covered ? yb + 34 : yb - 26, `${fmt(Math.abs(l.M), 2)} kN·m`, 'f-load-text');
    }
  }

  // the beam itself
  mid += `<rect class="f-beam" x="${px(sx(0))}" y="${px(yb - 3)}" width="${px(end * k)}" height="6" rx="1.5"/>`;

  // supports
  for (const s of f.supports) {
    if (s.x > end + 1e-9) continue;
    front += support(s.type, sx(s.x), yb + (s.type === 'fixed' ? 0 : 0), s.x < L / 2 ? -1 : 1);
  }
  // reactions (↑ forces, ↺ moments by assumption; real direction when known)
  for (const r of f.reactions) {
    const x = sx(r.x);
    if (r.kind === 'V') {
      const up = r.value === null || r.value >= 0;
      front += up ? arrow(x, yb + 62, x, yb + 6, 'f-reaction') : arrow(x, yb + 6, x, yb + 62, 'f-reaction');
      const s = r.sym ?? `V_${r.label}`;
      const name = r.value === null ? s : `${s} = ${kN(r.value)}`;
      front += text(x + (x > W * 0.6 ? -7 : 7), yb + 58, name, 'f-reaction-text', x > W * 0.6 ? 'end' : 'start');
    } else if (r.kind === 'M') {
      const cw = r.value !== null && r.value >= 0;
      front += turnArrow(x, yb, 24, cw, 'f-reaction');
      const name = r.value === null ? `M_${r.label}` : `M_${r.label} = ${fmt(Math.abs(r.value), 2)} kN·m`;
      front += text(x + (x > W * 0.6 ? -30 : 30), yb + 30, name, 'f-reaction-text', x > W * 0.6 ? 'end' : 'start');
    }
  }

  // key points: a letter under each
  for (const p of f.points) {
    if (p.x > end + 1e-9) continue;
    const x = sx(p.x);
    const sup = f.supports.find((s) => Math.abs(s.x - p.x) < 1e-9) || f.reactions.find((r) => Math.abs(r.x - p.x) < 1e-9);
    front += `<circle class="f-joint" cx="${px(x)}" cy="${px(yb)}" r="2.6"/>`;
    const turned = f.reactions.some((r) => r.kind === 'M' && Math.abs(r.x - p.x) < 1e-9);
    if (turned) front += text(x + (p.x < L / 2 ? -30 : 30), yb - 24, p.label, 'f-joint-label', p.x < L / 2 ? 'end' : 'start');
    else front += sup ? text(x - 13, yb + 17, p.label, 'f-joint-label', 'end') : text(x, yb + 19, p.label, 'f-joint-label');
  }

  // the cut: V down and M anticlockwise on the left part (both positive)
  if (f.cut) {
    const x = sx(f.cut.x);
    back += `<line class="f-cutline" x1="${px(x)}" y1="${px(yb - 44)}" x2="${px(x)}" y2="${px(yb + 34)}"/>`;
    front += arrow(x + 4, yb - 42, x + 4, yb - 5, 'f-cutforce');
    front += text(x + 10, yb - 32, 'V', 'f-cutforce-text', 'start');
    // M: a half turn on the cut face, anticlockwise (bottom → right → top)
    const r = 16;
    const [hx, hy] = [x - 1, yb - r];
    front += `<g class="f-cutforce"><path class="f-turn" d="M${px(x)} ${px(yb + r)}A${r} ${r} 0 0 0 ${px(x)} ${px(yb - r)}"/><path d="M${px(hx - 6)} ${px(hy)}L${px(hx + 1)} ${px(hy - 3.5)}L${px(hx + 1)} ${px(hy + 3.5)}Z"/></g>`;
    front += text(x + r + 6, yb + 16, 'M', 'f-cutforce-text', 'start');
  }

  // dimension chain (m) between the key points; the cut gets an "x" line from A
  let H = yb + under + 12;
  const keyXs = [...new Set(f.points.map((p) => p.x).filter((x) => x <= end + 1e-9))];
  if (f.dims && keyXs.length > 1) {
    const y = yb + under + 20;
    for (const x of keyXs) back += `<line class="f-ext" x1="${px(sx(x))}" y1="${px(yb + 8)}" x2="${px(sx(x))}" y2="${px(y + 4)}"/>`;
    for (let i = 1; i < keyXs.length; i++) {
      const seg = (keyXs[i] - keyXs[i - 1]) * k;
      back += dimH(sx(keyXs[i - 1]), sx(keyXs[i]), y, seg > 26 ? `${fmt(keyXs[i] - keyXs[i - 1], 3)} m` : '');
    }
    H = y + 10;
    if (keyXs.length > 2 && !f.cut) {
      back += dimH(sx(keyXs[0]), sx(keyXs.at(-1)), y + 20, `${fmt(keyXs.at(-1) - keyXs[0], 3)} m`);
      H = y + 30;
    }
  }
  if (f.cut) {
    const y = H + 14;
    back += `<line class="f-ext" x1="${px(sx(f.cut.x))}" y1="${px(yb + 36)}" x2="${px(sx(f.cut.x))}" y2="${px(y + 4)}"/>`;
    back += dimH(sx(0), sx(f.cut.x), y, 'x');
    H = y + 10;
  }
  return { svg: `<svg class="f-svg" viewBox="0 0 ${Wv} ${Math.ceil(H)}" role="img" aria-label="${esc(f.caption || 'Beam')}">${back}${mid}${front}</svg>`, caption: f.caption };
}

// ───────────────────────── V, M and deflection diagrams ─────────────────────────

function diagramSvg(f) {
  const L = f.L;
  const ml = 40;
  const k = (W - ml - 40) / L;
  const sx = (x) => ml + x * k;
  const scale = f.what === 'v' ? 1000 : 1; // deflection shown in mm
  const samples = f.segs.flatMap((s) => Array.from({ length: 41 }, (_, i) => s.x0 + ((s.x1 - s.x0) * i) / 40).map((x) => [x, polyAt(s.p, x) * scale]));
  const dir = f.what === 'M' ? -1 : 1; // M on the tension side: sagging (+) below the line
  const ys = samples.map((p) => p[1] * dir); // as drawn, up +
  const [top, bot] = [Math.max(0, ...ys), Math.min(0, ...ys)];
  const span = Math.max(top - bot, 1e-9);
  const amp = 120;
  const kk = top - bot < 1e-9 ? 0 : amp / span;
  const y0 = 46 + (top > 1e-9 ? top * kk : 0) + 18; // zero line
  const sy = (v) => y0 - dir * v * kk;
  const yLow = y0 - bot * kk; // lowest point drawn
  const beamY = 24;
  let back = '';
  let mid = '';
  let front = '';

  // a small beam on top for reference, with the key points
  back += `<rect class="f-beam is-faint" x="${px(sx(0))}" y="${beamY - 2}" width="${px(L * k)}" height="4" rx="1"/>`;
  for (const s of f.supports) {
    back += s.type === 'fixed' ? `<path class="f-support is-faint" d="M${px(sx(s.x))} ${beamY - 10}v20"/>` : `<path class="f-support is-faint" d="M${px(sx(s.x))} ${beamY + 3}l-6 9h12Z"/>`;
  }
  for (const p of f.points) {
    back += `<line class="f-ext" x1="${px(sx(p.x))}" y1="${beamY + 6}" x2="${px(sx(p.x))}" y2="${px(yLow + 6)}"/>`;
    front += text(sx(p.x), beamY - 7, p.label, 'f-joint-label');
  }
  // the shape
  const pts = samples.map(([x, v]) => `${px(sx(x))} ${px(sy(v))}`);
  const posClip = `M${px(sx(0))} ${px(y0)}L${pts.join('L')}L${px(sx(L))} ${px(y0)}Z`;
  const cls = { V: 'f-diag--v', M: 'f-diag--m', v: 'f-diag--d' }[f.what];
  if (f.what !== 'v') {
    const id = `c${Math.random().toString(36).slice(2, 8)}`;
    mid += `<clipPath id="${id}p"><rect x="0" y="0" width="${W}" height="${px(y0)}"/></clipPath><clipPath id="${id}n"><rect x="0" y="${px(y0)}" width="${W}" height="600"/></clipPath>`;
    const [up, down] = dir > 0 ? ['is-pos', 'is-neg'] : ['is-neg', 'is-pos'];
    mid += `<path class="f-diag-fill ${cls} ${up}" clip-path="url(#${id}p)" d="${posClip}"/><path class="f-diag-fill ${cls} ${down}" clip-path="url(#${id}n)" d="${posClip}"/>`;
  }
  mid += `<line class="f-diag-axis" x1="${px(sx(0))}" y1="${px(y0)}" x2="${px(sx(L))}" y2="${px(y0)}"/>`;
  mid += `<path class="f-diag-line ${cls}" d="M${pts.join('L')}"/>`;
  if (f.what !== 'v') {
    front += text(sx(0) - 8, y0 - 8, dir > 0 ? '+' : '−', 'f-diag-sign', 'end');
    front += text(sx(0) - 8, y0 + 16, dir > 0 ? '−' : '+', 'f-diag-sign', 'end');
  }

  // values: greedy, skipping any that would sit on top of one already placed
  const placed = [];
  const unit = f.what === 'V' ? '' : f.what === 'M' ? '' : ' mm';
  for (const m of f.marks) {
    const v = m.y * scale;
    if (!m.zero && !m.peak && Math.abs(v) < 1e-9 && f.what !== 'v') continue;
    const x = sx(m.x) + (m.side ? m.side * 4 : 0);
    const up = v * dir >= 0;
    const str = m.zero ? `${fmt(m.x, 2)} m` : m.peak ? `${fmt(v, 2)}${unit} (x = ${fmt(m.x, 2)} m)` : `${fmt(v, 2)}${unit}`;
    const w = str.length * 6.2;
    const anchor = m.side === 1 ? 'start' : m.side === -1 ? 'end' : 'middle';
    const left = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2;
    const free = (yy) => !placed.some((p) => left < p.r + 3 && left + w > p.l - 3 && Math.abs(p.y - yy) < 12);
    const yv = sy(v);
    const outRow = (k) => yv + (up ? -7 - 13 * k : 15 + 13 * k);
    const inside = Math.abs(yv - y0) >= 18 ? [up ? yv + 15 : yv - 7] : []; // between the curve and the axis
    const y = m.zero ? (free(y0 + 14) ? y0 + 14 : undefined) : [outRow(0), ...inside, outRow(1), outRow(2)].find(free);
    if (y === undefined) continue;
    placed.push({ l: left, r: left + w, y });
    if (m.zero) front += `<circle class="f-point" cx="${px(sx(m.x))}" cy="${px(y0)}" r="3.5"/>`;
    if (m.peak) front += `<circle class="f-diag-dot ${cls}" cx="${px(sx(m.x))}" cy="${px(sy(v))}" r="3"/>`;
    front += text(Math.min(Math.max(x, 8 + (anchor === 'end' ? w : anchor === 'middle' ? w / 2 : 0)), W - 8 - (anchor === 'start' ? w : anchor === 'middle' ? w / 2 : 0)), y, str, `f-diag-value ${cls}`, anchor);
  }
  const H = yLow + 56;
  return { svg: `<svg class="f-svg" viewBox="0 0 ${W} ${Math.ceil(H)}" role="img" aria-label="${esc(f.caption)}">${back}${mid}${front}</svg>`, caption: f.caption };
}

function polyAt(a, x) {
  return a.reduceRight((acc, c) => acc * x + c, 0);
}

export const beamFigures = { beam: beamSvg, diagram: diagramSvg };
