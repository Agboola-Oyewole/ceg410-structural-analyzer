// Beam canvas: the beam with its supports and loads, a dimension chain in
// metres, and (in results mode) the reactions with the shear force, bending
// moment and deflection diagrams drawn under the beam on the same x scale.
//
// World x is along the beam (m); the beam sits on world y = 0. Everything
// across the beam is drawn at a fixed screen size.

import { toScreen } from './viewport.js';
import { plainArrow } from './symbols.js';
import { keyPoints, resultant } from '../engine/beam.js';
import { fmt, esc } from '../core/format.js';

const px = (n) => Math.round(n * 10) / 10;
const sub = (main, s) => `${main}<tspan class="sub" dy="3">${s}</tspan><tspan dy="-3"> </tspan>`;

// Layout across the beam (px from the beam line, + is down)
export const LAYOUT = {
  pointLoad: 72, // arrow length above the beam
  udlMin: 14,
  udlRange: 30,
  supportDepth: 34,
  reactionTo: 90, // V reaction arrows run from here up to the support
  diagramAmp: 56, // largest |V|, |M| drawn this far from the axis
  deflectAmp: 36,
};

/**
 * Where things go below the beam, for the current mode. `room` (px below the
 * beam line) shrinks the diagrams so they all fit on a short screen.
 */
export function beamLayout(show, settings = {}, room = Infinity) {
  const dimY = show ? 118 : 52;
  const totalY = dimY + 26;
  let y = totalY + 34;
  const diagrams = [];
  if (show) {
    const keys = [
      ['V', settings.sfd !== false],
      ['M', settings.bmd !== false],
      ['v', settings.deflected !== false],
    ].filter(([, on]) => on);
    const fit = keys.length ? ((room - y) / keys.length - 40) / 2 : Infinity;
    const scale = Math.min(1, Math.max(26 / LAYOUT.diagramAmp, fit / LAYOUT.diagramAmp));
    for (const [key] of keys) {
      const amp = Math.round((key === 'v' ? LAYOUT.deflectAmp : LAYOUT.diagramAmp) * scale);
      diagrams.push({ key, axis: y + amp + 8, amp });
      y += 2 * amp + 40;
    }
  }
  return { dimY, totalY, diagrams, bottom: y };
}

// ───────────────────────── symbols ─────────────────────────

function hatch(x0, x1, y, dx = -5, dy = 6) {
  let d = '';
  for (let x = x0; x <= x1; x += 6) d += `M${px(x)} ${px(y)}l${dx} ${dy}`;
  return `<path class="support-hatch" d="${d}"/>`;
}

/** Support glyph with its apex under the beam at (x, y). Fixed: a wall on the outside end. */
export function beamSupportMarkup(type, x, y, side, extra = '') {
  const t = `transform="translate(${px(x)} ${px(y)})"`;
  if (type === 'pin') {
    return `<g ${t}${extra}><rect class="hit" x="-18" y="2" width="36" height="28"/><path class="support-shape" d="M0 4L-11 22H11Z"/><path class="support-ground" d="M-17 22H17"/>${hatch(-13, 17, 22)}</g>`;
  }
  if (type === 'roller') {
    return `<g ${t}${extra}><rect class="hit" x="-18" y="2" width="36" height="34"/><path class="support-shape" d="M0 4L-11 19H11Z"/><circle class="support-shape" cx="-6" cy="23.5" r="3.5"/><circle class="support-shape" cx="6" cy="23.5" r="3.5"/><path class="support-ground" d="M-17 28H17"/>${hatch(-13, 17, 28)}</g>`;
  }
  // fixed: wall across the beam, hatched on the outside
  const s = side < 0 ? -1 : 1;
  let d = '';
  for (let yy = -20; yy <= 16; yy += 6) d += `M0 ${yy}l${6 * s} ${-6}`;
  return `<g ${t}${extra}><rect class="hit" x="${s < 0 ? -16 : -4}" y="-24" width="20" height="48"/><path class="support-ground" d="M0 -24V24"/><path class="support-hatch" transform="translate(0 6)" d="${d}"/></g>`;
}

function loadArrow(x1, y1, x2, y2, cls = '') {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const H = 10;
  const W = 5;
  const bx = x2 - H * Math.cos(a);
  const by = y2 - H * Math.sin(a);
  const nx = -Math.sin(a) * W;
  const ny = Math.cos(a) * W;
  return (
    `<line class="hit" x1="${px(x1)}" y1="${px(y1)}" x2="${px(x2)}" y2="${px(y2)}"/>` +
    `<line class="load-line${cls}" x1="${px(x1)}" y1="${px(y1)}" x2="${px(bx)}" y2="${px(by)}"/>` +
    `<path class="load-head${cls}" d="M${px(x2)} ${px(y2)}L${px(bx + nx)} ${px(by + ny)}L${px(bx - nx)} ${px(by - ny)}Z"/>`
  );
}

/** A turning arrow (¾ circle) of radius r round (x, y); cw = clockwise on screen. */
export function turnMarkup(x, y, r, cw, lineCls, headCls) {
  const a0 = cw ? 200 : -20;
  const a1 = cw ? -60 : 260;
  const pt = (deg) => [x + r * Math.cos((deg * Math.PI) / 180), y - r * Math.sin((deg * Math.PI) / 180)];
  const [sx, sy] = pt(a0);
  const [ex, ey] = pt(a1);
  const path = `M${px(sx)} ${px(sy)}A${r} ${r} 0 1 ${cw ? 1 : 0} ${px(ex)} ${px(ey)}`;
  // head tangent to the circle at the end, pointing the way of turning
  const t = (a1 * Math.PI) / 180;
  const dir = cw ? [Math.sin(t), Math.cos(t)] : [-Math.sin(t), -Math.cos(t)];
  const [tx, ty] = [ex + dir[0] * 4, ey + dir[1] * 4];
  const [bx, by] = [tx - dir[0] * 10, ty - dir[1] * 10];
  const [nx, ny] = [-dir[1] * 5, dir[0] * 5];
  return `<path class="${lineCls}" d="${path}" fill="none"/><path class="${headCls}" d="M${px(tx)} ${px(ty)}L${px(bx + nx)} ${px(by + ny)}L${px(bx - nx)} ${px(by - ny)}Z"/>`;
}

/** Point load, distributed load or couple, drawn on the beam line y0. */
export function beamLoadMarkup(l, sx, y0, wMax, extra = '', cls = '') {
  if (l.type === 'point') {
    const x = sx(l.x);
    const down = l.P >= 0;
    const [top, bot] = [y0 - 6 - LAYOUT.pointLoad, y0 - 6];
    const body = down ? loadArrow(x, top, x, bot, cls) : loadArrow(x, bot, x, top, cls);
    return `<g${extra}>${body}<text class="load-label" x="${px(x)}" y="${px(top - 7)}" text-anchor="middle">${fmt(Math.abs(l.P), 3)} kN</text></g>`;
  }
  if (l.type === 'moment') {
    const x = sx(l.x);
    const r = 19;
    return `<g${extra}><circle class="hit" cx="${px(x)}" cy="${px(y0)}" r="${r + 4}"/>${turnMarkup(x, y0, r, l.M >= 0, `load-turn${cls}`, `load-head${cls}`)}<text class="load-label" x="${px(x)}" y="${px(y0 - r - 9)}" text-anchor="middle">${fmt(Math.abs(l.M), 3)} kN·m</text></g>`;
  }
  // distributed: band of arrows, height ∝ intensity
  const [x1, x2] = [sx(l.x1), sx(l.x2)];
  const h = (w) => LAYOUT.udlMin + (LAYOUT.udlRange * Math.abs(w)) / wMax;
  const top = (x) => y0 - 6 - h(l.w1 + ((l.w2 - l.w1) * (x - x1)) / (x2 - x1 || 1));
  let out = `<path class="hit-fill" d="M${px(x1)} ${px(y0 - 4)}L${px(x1)} ${px(top(x1))}L${px(x2)} ${px(top(x2))}L${px(x2)} ${px(y0 - 4)}Z"/>`;
  out += `<path class="udl-band${cls}" d="M${px(x1)} ${px(y0 - 6)}L${px(x1)} ${px(top(x1))}L${px(x2)} ${px(top(x2))}L${px(x2)} ${px(y0 - 6)}"/>`;
  const n = Math.max(2, Math.round((x2 - x1) / 24));
  for (let i = 0; i <= n; i++) {
    const x = x1 + ((x2 - x1) * i) / n;
    if (top(x) < y0 - 16) out += `<path class="udl-arrow${cls}" d="M${px(x)} ${px(top(x))}V${px(y0 - 10)}M${px(x - 3.5)} ${px(y0 - 13)}L${px(x)} ${px(y0 - 6)}L${px(x + 3.5)} ${px(y0 - 13)}"/>`;
  }
  const lab = Math.abs(l.w1 - l.w2) < 1e-9 ? `${fmt(Math.abs(l.w1), 3)} kN/m` : `${fmt(l.w1, 3)} → ${fmt(l.w2, 3)} kN/m`;
  out += `<text class="load-label" x="${px((x1 + x2) / 2)}" y="${px(Math.min(top(x1), top(x2)) - 7)}" text-anchor="middle">${lab}</text>`;
  return `<g${extra}>${out}</g>`;
}

// ───────────────────────── dimensions ─────────────────────────

/** A dimension chain through xs (m) at screen y, optional letters under the ticks. */
export function dimChain(xs, sx, y, { letters = null, cls = 'dim', labelCls = 'dim-label' } = {}) {
  let out = '';
  const pts = xs.map((x) => sx(x));
  if (pts.length < 2) return '';
  out += `<path class="${cls}" d="M${px(pts[0])} ${px(y)}H${px(pts.at(-1))}"/>`;
  pts.forEach((x, i) => {
    out += `<path class="${cls}" d="M${px(x)} ${px(y - 5)}V${px(y + 5)}M${px(x - 3.5)} ${px(y + 3.5)}L${px(x + 3.5)} ${px(y - 3.5)}"/>`;
    if (letters) out += `<text class="dim-letter" x="${px(x)}" y="${px(y + 18)}" text-anchor="middle">${esc(letters[i])}</text>`;
  });
  for (let i = 1; i < pts.length; i++) {
    const len = xs[i] - xs[i - 1];
    const w = pts[i] - pts[i - 1];
    const text = `${fmt(len, 3)} m`;
    if (w < text.length * 6.2 + 6) continue; // no room: the total and the neighbours still tell
    out += `<text class="${labelCls}" x="${px((pts[i] + pts[i - 1]) / 2)}" y="${px(y - 5)}" text-anchor="middle">${text}</text>`;
  }
  return out;
}

// ───────────────────────── scene ─────────────────────────

/**
 * Everything that depends on the model (and the results when shown).
 * results = { analysis, show }.
 */
export function beamSceneMarkup(state, { analysis = null, show = false, room = Infinity } = {}) {
  const { model: b, view, selection, settings } = state;
  if (!b || !(b.L > 0)) return '';
  const sx = (x) => toScreen(view, x, 0)[0];
  const y0 = view.oy;
  const L = b.L;
  const lay = beamLayout(show && analysis?.ok, settings, room);
  const a = show && analysis?.ok ? analysis : null;
  const sel = (kind, id) => selection?.kind === kind && selection.id === id;
  const wMax = Math.max(1e-9, ...b.loads.filter((l) => l.type === 'udl').flatMap((l) => [Math.abs(l.w1), Math.abs(l.w2)]));
  const points = keyPoints(b);

  let back = '';
  let mid = '';
  let front = '';

  // guides from each key point down through the diagrams
  if (a && lay.diagrams.length) {
    const yEnd = lay.diagrams.at(-1).axis + lay.diagrams.at(-1).amp + 8;
    for (const p of points) back += `<path class="beam-guide" d="M${px(sx(p.x))} ${px(y0 + 6)}V${px(yEnd)}"/>`;
  }

  // loads (behind the beam so the beam reads on top)
  for (const l of b.loads) {
    const extra = ` class="load beam-item${sel('load', l.id) ? ' is-selected' : ''}" data-kind="load" data-id="${l.id}"`;
    mid += beamLoadMarkup(l, sx, y0, wMax, extra);
  }

  // the beam, and the handle that stretches it
  mid += `<g class="beam-body" data-kind="beam"><rect class="hit" x="${px(sx(0))}" y="${px(y0 - 10)}" width="${px(L * view.scale)}" height="20"/><rect class="beam-rect" x="${px(sx(0))}" y="${px(y0 - 4)}" width="${px(L * view.scale)}" height="8" rx="2"/></g>`;

  // supports
  for (const s of b.supports) {
    const extra = ` class="support beam-item${sel('support', s.id) ? ' is-selected' : ''}" data-kind="support" data-id="${s.id}"`;
    front += beamSupportMarkup(s.type, sx(s.x), y0 + (s.type === 'fixed' ? 0 : 4), s.x < L / 2 ? -1 : 1, extra);
  }
  front += `<g class="beam-end" data-kind="end"><circle class="hit" cx="${px(sx(L))}" cy="${px(y0)}" r="12"/><circle class="beam-end-dot" cx="${px(sx(L))}" cy="${px(y0)}" r="5"/></g>`;

  // reactions
  if (a) {
    for (const r of a.reactions) {
      const x = sx(r.x);
      if (r.kind === 'V') {
        const up = r.value >= 0;
        const [far, near] = [y0 + LAYOUT.reactionTo, y0 + LAYOUT.supportDepth + 4];
        front += up ? plainArrow(x, far, x, near, 'reaction-arrow') : plainArrow(x, near, x, far, 'reaction-arrow');
        const right = r.x < L - 1e-9 || r.x === 0;
        front += `<text class="reaction-label" x="${px(x + (right ? 8 : -8))}" y="${px(far - 2)}" text-anchor="${right ? 'start' : 'end'}">${sub('V', r.label)}= ${fmt(Math.abs(r.value), 2)} kN</text>`;
      } else if (r.kind === 'M' && Math.abs(r.value) > 1e-9) {
        const left = r.x < L / 2;
        front += `<g class="reaction-turn">${turnMarkup(x, y0, 27, r.value >= 0, 'reaction-turn-line', 'reaction-turn-head')}</g>`;
        front += `<text class="reaction-label" x="${px(x + (left ? -32 : 32))}" y="${px(y0 - 26)}" text-anchor="${left ? 'end' : 'start'}">${sub('M', r.label)}= ${fmt(Math.abs(r.value), 2)} kN·m ${r.value >= 0 ? '↻' : '↺'}</text>`;
      }
    }
  }

  // dimension chain (m) with the key-point letters, and the overall span
  if (settings.dims !== false) {
    front += dimChain(
      points.map((p) => p.x),
      sx,
      y0 + lay.dimY,
      { letters: points.map((p) => p.label) },
    );
    if (points.length > 2) {
      const yT = y0 + lay.totalY + 12;
      front += `<path class="dim" d="M${px(sx(0))} ${px(yT)}H${px(sx(L))}M${px(sx(0))} ${px(yT - 5)}V${px(yT + 5)}M${px(sx(L))} ${px(yT - 5)}V${px(yT + 5)}"/>`;
      front += `<text class="dim-label is-total" x="${px((sx(0) + sx(L)) / 2)}" y="${px(yT - 5)}" text-anchor="middle">L = ${fmt(L, 3)} m</text>`;
    }
  } else {
    front += points.map((p) => `<text class="dim-letter" x="${px(sx(p.x))}" y="${px(y0 + lay.dimY + 4)}" text-anchor="middle">${esc(p.label)}</text>`).join('');
  }

  // diagrams
  if (a) for (const d of lay.diagrams) back += diagramMarkup(a, d, sx, y0, points);

  return back + mid + front;
}

// ───────────────────────── diagrams ─────────────────────────

const DIAGRAMS = {
  V: { title: 'V', unit: 'kN', full: 'Shear force', scale: 1, dp: 2 },
  M: { title: 'M', unit: 'kN·m', full: 'Bending moment, drawn on the tension side (sagging + below the line)', scale: 1, dp: 2 },
  v: { title: 'v', unit: 'mm', full: 'Deflection', scale: 1000, dp: 2 },
};

function sampled(a, key) {
  if (key === 'v') return a.deflection.map((p) => ({ x: p.x, y: p.v }));
  const out = [];
  for (const s of a.segments) {
    const p = key === 'V' ? s.V : s.M;
    const n = p.length > 2 ? 32 : 1;
    for (let k = 0; k <= n; k++) {
      const x = s.x0 + ((s.x1 - s.x0) * k) / n;
      out.push({ x, y: p.reduce((acc, c, i) => acc + c * x ** i, 0) });
    }
  }
  return out;
}

function diagramMarkup(a, d, sx, y0, points) {
  const def = DIAGRAMS[d.key];
  const pts = sampled(a, d.key);
  const ext = Math.max(1e-12, ...pts.map((p) => Math.abs(p.y)));
  const axis = y0 + d.axis;
  const dir = d.key === 'M' ? -1 : 1; // M on the tension side: sagging (+) below the line, as on the frame page
  const sy = (v) => axis - dir * (v / ext) * d.amp;
  const [xa, xb] = [sx(0), sx(a.L)];
  let out = `<text class="diag-title" x="${px(xa - 12)}" y="${px(axis - 2)}" text-anchor="end"><title>${def.full}</title><tspan class="diag-symbol">${def.title}</tspan><tspan x="${px(xa - 12)}" dy="13">${def.unit}</tspan></text>`;
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${px(sx(p.x))} ${px(sy(p.y))}`).join('');
  const area = `M${px(xa)} ${px(axis)}${line.replace(/^M/, 'L')}L${px(xb)} ${px(axis)}Z`;
  const id = `clip-${d.key}`;
  out += `<clipPath id="${id}-p"><rect x="${px(xa - 2)}" y="${px(axis - d.amp - 4)}" width="${px(xb - xa + 4)}" height="${px(d.amp + 4)}"/></clipPath>`;
  out += `<clipPath id="${id}-n"><rect x="${px(xa - 2)}" y="${px(axis)}" width="${px(xb - xa + 4)}" height="${px(d.amp + 4)}"/></clipPath>`;
  if (d.key !== 'v') {
    const [up, down] = dir > 0 ? ['is-pos', 'is-neg'] : ['is-neg', 'is-pos'];
    out += `<path class="diag-fill ${up}" clip-path="url(#${id}-p)" d="${area}"/><path class="diag-fill ${down}" clip-path="url(#${id}-n)" d="${area}"/>`;
  }
  out += `<path class="diag-axis" d="M${px(xa)} ${px(axis)}H${px(xb)}"/>`;
  out += `<path class="diag-line${d.key === 'v' ? ' is-deflection' : ''}" d="${line}"/>`;

  // values: key points (both sides of a jump, one each side of it) and the peaks
  const marks = [];
  const add = (x, y, strong = false, side = 0) => {
    if (Math.abs(y) * def.scale < 10 ** -def.dp / 2 && !strong) return;
    marks.push({ x, y, strong, side });
  };
  if (d.key === 'V' || d.key === 'M') {
    const f = (x, s) => (d.key === 'V' ? a.V(x, s) : a.M(x, s));
    for (const p of points) {
      const l = p.x > 0 ? f(p.x, -1) : null;
      const r = p.x < a.L ? f(p.x, 1) : null;
      const jump = l !== null && r !== null && Math.abs(r - l) > 1e-6;
      if (l !== null) add(p.x, l, false, jump ? -1 : 0);
      if (r !== null && (l === null || jump)) add(p.x, r, false, jump ? 1 : 0);
    }
    if (d.key === 'M') for (const s of a.segments) for (const x of s.zeroV) add(x, a.M(x), true);
  } else {
    const e = a.extremes.deflection;
    add(e.x, e.v, true);
  }
  // greedy: strongest first; a label that would clash tries just inside the
  // curve, then a line or two further out, and is skipped only if all clash
  marks.sort((p, q) => Number(q.strong) - Number(p.strong) || Math.abs(q.y) - Math.abs(p.y));
  const placed = [];
  for (const m of marks) {
    const x = sx(m.x);
    const y = sy(m.y);
    const below = y > axis + 1e-6;
    const text = `${fmt(m.y * def.scale, def.dp)}${m.strong && d.key !== 'V' ? ` (x = ${fmt(m.x, 2)})` : ''}`;
    const w = text.length * 6.4;
    const anchor = m.side < 0 ? 'end' : m.side > 0 ? 'start' : 'middle';
    const tx = x + m.side * 5;
    const left = anchor === 'start' ? tx : anchor === 'end' ? tx - w : tx - w / 2;
    const free = (ty) => !placed.some((p) => left < p.r + 4 && left + w > p.l - 4 && Math.abs(p.ty - ty) < 13);
    const outRow = (k) => (below ? y + 14 + 14 * k : y - 6 - 14 * k);
    const inside = Math.abs(y - axis) >= 16 ? [below ? y - 5 : y + 13] : []; // between the curve and the axis
    const ty = [outRow(0), ...inside, outRow(1), outRow(2)].find(free);
    if (ty === undefined) continue;
    placed.push({ l: left, r: left + w, ty });
    out += `<circle class="diag-dot" cx="${px(x)}" cy="${px(y)}" r="2.6"/><text class="diag-value" x="${px(tx)}" y="${px(ty)}" text-anchor="${anchor}">${text}</text>`;
  }
  return `<g class="diagram">${out}</g>`;
}

// ───────────────────────── overlay ─────────────────────────

/**
 * Tool feedback: the ghost of what a click would add, with live distances to
 * the neighbouring key points; the band being dragged out for a UDL.
 */
export function beamOverlayMarkup(state, ui, { show = false } = {}) {
  const { model: b, view, tool, toolOptions: o, settings } = state;
  if (!b) return '';
  const sx = (x) => toScreen(view, x, 0)[0];
  const y0 = view.oy;
  const lay = beamLayout(show, settings);
  const dimY = y0 + lay.dimY;
  let out = '';

  const liveDims = (xs) => {
    const pts = keyPoints(b).map((p) => p.x);
    const lo = Math.min(...xs);
    const hi = Math.max(...xs);
    const left = pts.filter((x) => x < lo - 1e-9).at(-1);
    const right = pts.find((x) => x > hi + 1e-9);
    const chain = [left, ...xs, right].filter((x) => x !== undefined).sort((p, q) => p - q);
    return dimChain(chain, sx, dimY, { cls: 'dim is-live', labelCls: 'dim-label is-live' });
  };

  const d = ui.drag;
  if (d?.type === 'udl') {
    const [x1, x2] = [Math.min(d.x1, d.x2), Math.max(d.x1, d.x2)];
    if (x2 - x1 > 1e-9) {
      const wMax = Math.max(1e-9, Math.abs(o.w1), Math.abs(o.w2), ...b.loads.filter((l) => l.type === 'udl').flatMap((l) => [Math.abs(l.w1), Math.abs(l.w2)]));
      out += `<g class="ghost">${beamLoadMarkup({ type: 'udl', x1, x2, w1: o.w1, w2: o.w2 }, sx, y0, wMax)}</g>`;
      out += liveDims([x1, x2]);
      out += `<text class="rubber-label" x="${px((sx(x1) + sx(x2)) / 2)}" y="${px(y0 + 22)}" text-anchor="middle">${fmt(x2 - x1, 3)} m</text>`;
    }
    return out;
  }
  if (d?.type === 'end') return out; // the dimension line shows the new span
  if (d?.type === 'item' && d.moved) {
    out += liveDims(d.xs());
    return out;
  }

  const x = ui.beamX;
  if (x === null || x === undefined || !['support', 'point', 'udl', 'moment'].includes(tool)) return out;
  const X = sx(x);
  out += `<path class="beam-cursor" d="M${px(X)} ${px(y0 - 96)}V${px(y0 + lay.dimY)}"/>`;
  if (tool === 'support') out += `<g class="ghost">${beamSupportMarkup(o.supportType, X, y0 + (o.supportType === 'fixed' ? 0 : 4), x < b.L / 2 ? -1 : 1)}</g>`;
  if (tool === 'point') out += `<g class="ghost">${beamLoadMarkup({ type: 'point', x, P: o.P }, sx, y0, 1)}</g>`;
  if (tool === 'moment') out += `<g class="ghost">${beamLoadMarkup({ type: 'moment', x, M: o.M }, sx, y0, 1)}</g>`;
  out += liveDims([x]);
  out += `<text class="coord-tag" x="${px(X + 8)}" y="${px(y0 - 100)}">x = ${fmt(x, 3)} m</text>`;
  return out;
}
