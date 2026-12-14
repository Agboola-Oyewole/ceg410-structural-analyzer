// Frames page canvas: members, joints, supports, joint and member loads,
// lengths; in results mode the bending moment (tension side) or shear force
// diagram, the deflected shape and the reactions. Pure strings.

import { toScreen } from './viewport.js';
import { jointById, bounds } from '../engine/model.js';
import { memberAxis, pieceAt } from '../engine/frame.js';
import { poly } from '../engine/beam.js';
import { plainArrow } from './symbols.js';
import { fmt, esc } from '../core/format.js';
import { textWidth } from '../core/wedge.js';
import { createPlacer, rect, textBox, lineBox } from './labels.js';

const px = (n) => Math.round(n * 10) / 10;
const scr = (v) => [v[0], -v[1]]; // world direction → screen direction
const sub = (main, s) => `${main}<tspan class="sub" dy="3">${esc(s)}</tspan><tspan dy="-3"> </tspan>`;

function arrow(x1, y1, x2, y2, head = 10) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const bx = x2 - head * Math.cos(a);
  const by = y2 - head * Math.sin(a);
  const [nx, ny] = [-Math.sin(a) * head * 0.5, Math.cos(a) * head * 0.5];
  return `<line class="hit" x1="${px(x1)}" y1="${px(y1)}" x2="${px(x2)}" y2="${px(y2)}"/><line class="load-line" x1="${px(x1)}" y1="${px(y1)}" x2="${px(bx)}" y2="${px(by)}"/><path class="load-head" d="M${px(x2)} ${px(y2)}L${px(bx + nx)} ${px(by + ny)}L${px(bx - nx)} ${px(by - ny)}Z"/>`;
}

/** Curved arrow round (cx, cy), clockwise or not, open at the bottom. */
function turn(cx, cy, r, cw, lineCls, headCls) {
  const [a1, a2] = [Math.PI * 0.75, Math.PI * 2.25];
  const [s, e] = cw ? [a1, a2] : [a2, a1];
  const p = (a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const [x1, y1] = p(s);
  const [x2, y2] = p(e);
  const tang = cw ? e + Math.PI / 2 : e - Math.PI / 2;
  const [bx, by] = [x2 - 9 * Math.cos(tang), y2 - 9 * Math.sin(tang)];
  const [nx, ny] = [-Math.sin(tang) * 4.5, Math.cos(tang) * 4.5];
  return `<path class="${lineCls}" d="M${px(x1)} ${px(y1)}A${r} ${r} 0 1 ${cw ? 1 : 0} ${px(x2)} ${px(y2)}"/><path class="${headCls}" d="M${px(x2)} ${px(y2)}L${px(bx + nx)} ${px(by + ny)}L${px(bx - nx)} ${px(by - ny)}Z"/>`;
}

const ROT = { down: 0, up: 180, left: 90, right: -90 };

function hatch(y, x0 = -15, x1 = 17) {
  let d = '';
  for (let x = x0; x <= x1; x += 6) d += `M${x} ${y}l-5 6`;
  return `<path class="support-hatch" d="${d}"/>`;
}
const SUPPORT_BODY = {
  pin: `<rect class="hit" x="-18" y="2" width="36" height="26"/><path class="support-shape" d="M0 0L-11 18H11Z"/><path class="support-ground" d="M-17 18H17"/>${hatch(18)}`,
  roller: `<rect class="hit" x="-18" y="2" width="36" height="32"/><path class="support-shape" d="M0 0L-11 15H11Z"/><circle class="support-shape" cx="-6" cy="19.5" r="3.5"/><circle class="support-shape" cx="6" cy="19.5" r="3.5"/><path class="support-ground" d="M-17 24H17"/>${hatch(24)}`,
  fixed: `<rect class="hit" x="-20" y="-2" width="40" height="14"/><path class="support-ground is-fixed" d="M-20 0H20"/>${hatch(0, -18, 20)}`,
};

/** Which side of a support joint the ground goes: away from its members. */
export function supportSide(model, s) {
  const j = jointById(model, s.node);
  const dirs = model.members
    .filter((m) => m.i === s.node || m.j === s.node)
    .map((m) => {
      const o = jointById(model, m.i === s.node ? m.j : m.i);
      return [o.x - j.x, o.y - j.y];
    });
  if (!dirs.length || dirs.some((d) => d[1] > 1e-9)) return 'down';
  if (dirs.some((d) => d[1] < -1e-9)) return 'up';
  if (s.type !== 'fixed') return 'down';
  return dirs.some((d) => d[0] > 0) ? 'left' : 'right';
}

/** Notes beside a support: a given settlement Δ and a given rotation θ. */
function supportNotes(s) {
  const out = [];
  if (Math.abs(s.settle ?? 0) > 1e-12) out.push(`Δ ${fmt(s.settle * 1000, 2)} mm ${s.settle > 0 ? '↓' : '↑'}`);
  if (s.type === 'fixed' && Math.abs(s.rotate ?? 0) > 1e-12) out.push(`θ ${fmt(s.rotate, 4)} rad ${s.rotate > 0 ? '↻' : '↺'}`);
  return out;
}

/** Space a support's drawing takes up on screen. */
const supportBox = (side, x, y) =>
  ({ down: rect(x - 20, y + 2, x + 20, y + 30), up: rect(x - 20, y - 30, x + 20, y - 2), left: rect(x - 30, y - 20, x - 2, y + 20), right: rect(x + 2, y - 20, x + 30, y + 20) })[side];

/** Spots for a support note, best first: beside the support, away from its members. */
function noteSpots(side, x, y) {
  if (side === 'left' || side === 'right') {
    // behind the wall, under or over it, else beside the joint on the member's side
    const sx = side === 'left' ? -1 : 1;
    const anchor = sx > 0 ? 'end' : 'start';
    return [
      ...[8, 24].map((d) => ({ x: x + sx * 34, y: y + d, anchor: sx > 0 ? 'start' : 'end' })),
      ...[36, -26, 52, -42].map((d) => ({ x: x + sx * 16, y: y + d, anchor: 'middle' })),
      ...[36, 52, -26, 68].map((d) => ({ x: x - sx * 10, y: y + d, anchor })),
    ];
  }
  const rows = side === 'down' ? [34, 50, 66] : [-26, -42, -58];
  const other = side === 'down' ? -12 : 22;
  return [
    ...rows.map((d) => ({ x: x + 22, y: y + d, anchor: 'start' })),
    ...rows.map((d) => ({ x: x - 22, y: y + d, anchor: 'end' })),
    { x: x + 22, y: y + other, anchor: 'start' },
    { x: x - 22, y: y + other, anchor: 'end' },
  ];
}

/** A support; with a placer its notes take free spots, else they sit to its right. */
export function supportMarkup(model, s, [x, y], cls = '', placer = null) {
  const side = supportSide(model, s);
  let notes = '';
  supportNotes(s).forEach((str, i) => {
    const c = placer ? placer.place(str, 11.5, noteSpots(side, x, y)) : { x: x + 22, y: y + 34 + 16 * i, anchor: 'start' };
    notes += `<text class="load-label" x="${px(c.x)}" y="${px(c.y)}"${c.anchor === 'start' ? '' : ` text-anchor="${c.anchor}"`}>${str}</text>`;
  });
  return `<g class="support${cls}" data-kind="support" data-id="${s.id}" data-joint="${s.node}"><g transform="translate(${px(x)} ${px(y)}) rotate(${ROT[side]})">${SUPPORT_BODY[s.type] ?? ''}</g>${notes}</g>`;
}

/** Exaggeration for the deflected shape: the largest movement drawn as ~8% of the frame. */
export function frameDeflectionScale(model, analysis) {
  const b = bounds(model);
  if (!b || !analysis?.ok) return null;
  let max = 0;
  for (const m of analysis.members) {
    for (let i = 0; i <= 12; i++) {
      const s = (m.L * i) / 12;
      const v = pieceAt(m.deflection, s).v;
      max = Math.max(max, Math.hypot(m.axial, v));
    }
  }
  if (!(max > 1e-12)) return null;
  const span = Math.max(b.maxX - b.minX, b.maxY - b.minY, 1);
  const raw = (0.08 * span) / max;
  const p = 10 ** Math.floor(Math.log10(raw));
  return [5, 2, 1].map((k) => k * p).find((v) => v <= raw) ?? p;
}

/** Free screen direction round a joint (for its label). */
function freeDir(model, pos, id, extra = []) {
  const p = pos.get(id);
  const used = [...extra];
  for (const m of model.members) {
    if (m.i !== id && m.j !== id) continue;
    const q = pos.get(m.i === id ? m.j : m.i);
    used.push(Math.atan2(q[1] - p[1], q[0] - p[0]));
  }
  let best = -0.75 * Math.PI;
  let gap = -1;
  for (let k = 0; k < 16; k++) {
    const c = -0.75 * Math.PI + (k * Math.PI) / 8;
    const g = used.length ? Math.min(...used.map((a) => Math.abs(Math.atan2(Math.sin(a - c), Math.cos(a - c))))) : Math.PI;
    if (g > gap + 1e-6) [best, gap] = [c, g];
  }
  return [Math.cos(best), Math.sin(best)];
}

/** Member loads of one member, drawn on its + side (above beams, left of columns). */
export function memberLoadMarkup(model, view, l, { wMax = 1, cls = '', ghost = false, placer = null } = {}) {
  const m = model.members.find((q) => q.id === l.member);
  if (!m) return '';
  const ax = memberAxis(model, m);
  const n = scr(ax.yp);
  const at = (s) => toScreen(view, ax.start.x + ax.dir[0] * s, ax.start.y + ax.dir[1] * s);
  const off = (p, h) => [p[0] + n[0] * h, p[1] + n[1] * h];
  const side = n[0] < -0.5 ? 'end' : 'middle';
  let out = '';
  if (l.type === 'point') {
    const p = at(Math.min(l.a, ax.L));
    const [t, h] = [off(p, 58), off(p, 6)];
    out += l.P >= 0 ? arrow(t[0], t[1], h[0], h[1]) : arrow(h[0], h[1], t[0], t[1]);
    const lp = off(p, 66);
    const str = `${fmt(Math.abs(l.P), 2)} kN`;
    out += `<text class="load-label" x="${px(lp[0])}" y="${px(lp[1] + (n[0] ? 4 : 0))}" text-anchor="${side}">${str}</text>`;
    placer?.block(lineBox(t, h, 5), textBox(lp[0], lp[1] + (n[0] ? 4 : 0), str, 11.5, side));
  } else {
    const hgt = (w) => 12 + (26 * Math.abs(w)) / (wMax || 1);
    const x2 = Math.min(l.x2, ax.L);
    const x1 = Math.min(l.x1, x2);
    const w = (s) => l.w1 + ((l.w2 - l.w1) * (s - l.x1)) / (l.x2 - l.x1 || 1);
    const [p1, p2] = [at(x1), at(x2)];
    const [t1, t2, b1, b2] = [off(p1, 6 + hgt(l.w1)), off(p2, 6 + hgt(w(x2))), off(p1, 6), off(p2, 6)];
    out += `<path class="hit-fill" d="M${px(b1[0])} ${px(b1[1])}L${px(t1[0])} ${px(t1[1])}L${px(t2[0])} ${px(t2[1])}L${px(b2[0])} ${px(b2[1])}Z"/>`;
    out += `<path class="udl-band" d="M${px(b1[0])} ${px(b1[1])}L${px(t1[0])} ${px(t1[1])}L${px(t2[0])} ${px(t2[1])}L${px(b2[0])} ${px(b2[1])}Z"/>`;
    const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const count = Math.max(2, Math.round(len / 24));
    let d = '';
    for (let i = 0; i <= count; i++) {
      const s = x1 + ((x2 - x1) * i) / count;
      const hh = hgt(w(s));
      if (hh < 14) continue;
      const p = at(s);
      const [t, h] = w(s) >= 0 ? [off(p, 6 + hh), off(p, 7)] : [off(p, 7), off(p, 6 + hh)];
      const dir = [h[0] - t[0], h[1] - t[1]];
      const dl = Math.hypot(dir[0], dir[1]) || 1;
      const [ux, uy] = [dir[0] / dl, dir[1] / dl];
      d += `M${px(t[0])} ${px(t[1])}L${px(h[0])} ${px(h[1])}M${px(h[0] - ux * 5 - uy * 3.5)} ${px(h[1] - uy * 5 + ux * 3.5)}L${px(h[0])} ${px(h[1])}L${px(h[0] - ux * 5 + uy * 3.5)} ${px(h[1] - uy * 5 - ux * 3.5)}`;
    }
    out += `<path class="udl-arrow" d="${d}"/>`;
    const str = Math.abs(l.w1 - l.w2) < 1e-9 ? `${fmt(Math.abs(l.w1), 2)} kN/m` : `${fmt(l.w1, 2)} → ${fmt(l.w2, 2)} kN/m`;
    const mid = off([(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2], 6 + Math.max(hgt(l.w1), hgt(w(x2))) + 9);
    out += `<text class="load-label" x="${px(mid[0])}" y="${px(mid[1] + (n[0] ? 4 : 0))}" text-anchor="${side}">${str}</text>`;
    const xs = [b1[0], b2[0], t1[0], t2[0]];
    const ys = [b1[1], b2[1], t1[1], t2[1]];
    placer?.block(rect(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)), textBox(mid[0], mid[1] + (n[0] ? 4 : 0), str, 11.5, side));
  }
  if (ghost) return `<g class="ghost">${out}</g>`;
  return `<g class="load mload${cls}" data-kind="mload" data-id="${l.id}">${out}</g>`;
}

/** A joint load: Fx and Fy arrows pushing on the joint (or hanging off it when that side is busy), M as a turn. */
function jointLoadMarkup(model, pos, l, cls, placer) {
  const [x, y] = pos.get(l.node);
  const busy = { up: false, down: false, left: false, right: false };
  for (const m of model.members) {
    if (m.i !== l.node && m.j !== l.node) continue;
    const q = pos.get(m.i === l.node ? m.j : m.i);
    const [dx, dy] = [q[0] - x, q[1] - y];
    if (dy < -1) busy.up = true;
    if (dy > 1) busy.down = true;
    if (dx < -1) busy.left = true;
    if (dx > 1) busy.right = true;
  }
  const s = model.supports.find((q) => q.node === l.node);
  if (s) busy[supportSide(model, s)] = true;
  let out = '';
  const G = 8;
  const LEN = 52;
  if (l.Fx) {
    let side = l.Fx > 0 ? -1 : 1; // push from the side the force comes from
    if ((side < 0 ? busy.left : busy.right) && !(side < 0 ? busy.right : busy.left)) side = -side;
    const pushing = (l.Fx > 0 ? 1 : -1) === -side;
    const [near, far] = [x + side * G, x + side * (G + LEN)];
    out += pushing ? arrow(far, y, near, y) : arrow(near, y, far, y);
    const str = `${fmt(Math.abs(l.Fx), 2)} kN`;
    out += `<text class="load-label" x="${px((near + far) / 2)}" y="${px(y - 9)}" text-anchor="middle">${str}</text>`;
    placer?.block(lineBox([near, y], [far, y], 5), textBox((near + far) / 2, y - 9, str, 11.5, 'middle'));
  }
  if (l.Fy) {
    let side = l.Fy < 0 ? -1 : 1;
    if ((side < 0 ? busy.up : busy.down) && !(side < 0 ? busy.down : busy.up)) side = -side;
    const pushing = (l.Fy < 0 ? 1 : -1) === -side;
    const [near, far] = [y + side * G, y + side * (G + LEN)];
    out += pushing ? arrow(x, far, x, near) : arrow(x, near, x, far);
    const str = `${fmt(Math.abs(l.Fy), 2)} kN`;
    out += `<text class="load-label" x="${px(x + 8)}" y="${px(far + (side < 0 ? 4 : 10))}">${str}</text>`;
    placer?.block(lineBox([x, near], [x, far], 5), textBox(x + 8, far + (side < 0 ? 4 : 10), str, 11.5));
  }
  if (l.M) {
    out += `<circle class="hit" cx="${px(x)}" cy="${px(y)}" r="22"/>`;
    out += turn(x, y, 20, l.M > 0, 'load-turn', 'load-head');
    const str = `${fmt(Math.abs(l.M), 2)} kN·m`;
    out += `<text class="load-label" x="${px(x + 24)}" y="${px(y - 20)}">${str}</text>`;
    placer?.block(textBox(x + 24, y - 20, str, 11.5));
  }
  return `<g class="load${cls}" data-kind="load" data-id="${l.id}" data-joint="${l.node}">${out}</g>`;
}

/**
 * The frame. With `show` and a solved analysis, the diagram chosen in
 * settings (M on the tension side, or V), the deflected shape and the reactions.
 */
/** On a canvas narrower or shorter than this (px), a reaction label may cross lines but not text, or is left off. */
export const CRAMPED = 400;

export function frameSceneMarkup(state, { analysis, show, size } = {}) {
  const { model, view, selection, settings } = state;
  const solved = Boolean(show && analysis?.ok);
  const pos = new Map(model.joints.map((j) => [j.id, toScreen(view, j.x, j.y)]));
  const isSel = (kind, id) => selection?.kind === kind && selection.id === id;
  const fade = solved ? ' is-faded-soft' : '';
  const W = size?.w || Infinity;
  // labels are placed in order of importance; each keeps clear of what came before
  const placer = createPlacer({ width: W, height: size?.h || Infinity });

  let members = '';
  let labels = '';
  for (const m of model.members) {
    const a = pos.get(m.i);
    const b = pos.get(m.j);
    if (!a || !b) continue;
    const coords = `x1="${px(a[0])}" y1="${px(a[1])}" x2="${px(b[0])}" y2="${px(b[1])}"`;
    const sel = isSel('member', m.id);
    const ax = memberAxis(model, m);
    const bad = !ax.horizontal && !ax.vertical;
    members += `<g class="member frame-member${sel ? ' is-selected' : ''}${bad ? ' is-sloping' : ''}" data-kind="member" data-id="${m.id}"><line class="hit" ${coords}/>${sel ? `<line class="member-halo" ${coords}/>` : ''}<line class="member-line" ${coords}/></g>`;
    placer.block(lineBox(a, b));
    if (settings.dims !== false) {
      const [mx, my] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const n = scr(ax.yp).map((v) => -v); // − side: below beams, right of columns (loads go on the + side)
      const str = `${fmt(ax.L, 3)} m${(m.k ?? 1) !== 1 ? ` · ${fmt(m.k, 3)}I` : ''}`;
      const vertical = Math.abs(n[1]) < 0.5;
      const angle = vertical ? -90 : 0;
      const [tx, ty] = [mx + n[0] * 14, my + n[1] * 14];
      labels += `<text class="member-length${fade}" x="${px(tx)}" y="${px(ty)}" text-anchor="middle" dominant-baseline="central"${angle ? ` transform="rotate(${angle} ${px(tx)} ${px(ty)})"` : ''}>${esc(str)}</text>`;
      placer.block({ cx: tx, cy: ty, hw: (str.length * 6.4) / 2 + 2, hh: 7, ang: vertical ? Math.PI / 2 : 0 });
    }
  }

  // joints and their labels
  let joints = '';
  let jointLabels = '';
  for (const j of model.joints) {
    const [x, y] = pos.get(j.id);
    const sel = isSel('joint', j.id);
    joints +=
      `<g class="joint${sel ? ' is-selected' : ''}" data-kind="joint" data-id="${j.id}">` +
      (sel ? `<circle class="joint-halo" cx="${px(x)}" cy="${px(y)}" r="10"/>` : '') +
      `<circle class="hit" cx="${px(x)}" cy="${px(y)}" r="12"/><circle class="joint-dot" cx="${px(x)}" cy="${px(y)}" r="4.5"/></g>`;
    const extra = [];
    const s = model.supports.find((q) => q.node === j.id);
    if (s) extra.push({ down: Math.PI / 2, up: -Math.PI / 2, left: Math.PI, right: 0 }[supportSide(model, s)]);
    const l = model.loads.find((q) => q.node === j.id);
    if (l?.Fx) extra.push(Math.PI);
    if (l?.Fy) extra.push(-Math.PI / 2);
    const [dx, dy] = freeDir(model, pos, j.id, extra);
    // clear of the moment-reaction arc drawn round a fixed support
    const r = solved && s?.type === 'fixed' ? 38 : s ? 22 : 17;
    const [lx, ly] = [x + dx * r, y + dy * r];
    const hw = textWidth(j.label, 12.5) / 2 + 3;
    placer.block(rect(x - 6, y - 6, x + 6, y + 6), rect(lx - hw, ly - 8, lx + hw, ly + 8));
    jointLabels += `<text class="joint-label" x="${px(lx)}" y="${px(ly)}" text-anchor="middle" dominant-baseline="central">${esc(j.label)}</text>`;
  }
  for (const s of model.supports) {
    const p = pos.get(s.node);
    if (p) placer.block(supportBox(supportSide(model, s), ...p));
  }

  let loads = '';
  const wMax = Math.max(1e-9, ...model.memberLoads.filter((q) => q.type === 'udl').flatMap((q) => [Math.abs(q.w1), Math.abs(q.w2)]));
  for (const l of model.memberLoads) loads += memberLoadMarkup(model, view, l, { wMax, cls: isSel('mload', l.id) ? ' is-selected' : '', placer });
  for (const l of model.loads) if (pos.get(l.node)) loads += jointLoadMarkup(model, pos, l, isSel('joint', l.node) ? ' is-selected' : '', placer);

  // reaction arrows (their labels wait until every arrow is down)
  let reactions = '';
  const reactionLabels = [];
  if (solved) {
    for (const r of analysis.reactions) {
      if (Math.abs(r.value) < 1e-9) continue;
      const [x, y] = pos.get(r.joint.id);
      const side = supportSide(model, r.support);
      const below = side !== 'up';
      const wall = side === 'left' || side === 'right';
      const val = fmt(Math.abs(r.value), 2);
      if (r.kind === 'V') {
        const [near, far] = below ? [y + 40, y + 88] : [y - 40, y - 88];
        const up = r.value > 0;
        reactions += below === up ? plainArrow(x, far, x, near, 'reaction-arrow') : plainArrow(x, near, x, far, 'reaction-arrow');
        placer.block(lineBox([x, near], [x, far], 5));
        const base = below ? far - 4 : far + 12;
        const back = below ? -18 : 18; // nearer the joint
        reactionLabels.push({
          html: `${sub('V', r.joint.label)}= ${val} kN`,
          at: [
            { x: x + 9, y: base, anchor: 'start' },
            { x: x - 9, y: base, anchor: 'end' },
            { x: x + 9, y: base + back, anchor: 'start' },
            { x: x - 9, y: base + back, anchor: 'end' },
            { x, y: below ? far + 15 : far - 6, anchor: 'middle' },
          ],
        });
      } else if (r.kind === 'H') {
        const yy = side === 'up' ? y : y + 30;
        const toRight = r.value > 0;
        const [near, far] = toRight ? [x - 22, x - 74] : [x + 22, x + 74];
        let [tail, head] = [far, near]; // pushing on the support
        // no room on that side: draw it on the other side, pulling the same way
        const off = (v) => v < 3 || v > W - 3;
        if (off(far) && !off(2 * x - far)) [tail, head] = [2 * x - near, 2 * x - far];
        reactions += plainArrow(tail, yy, head, yy, 'reaction-arrow');
        placer.block(lineBox([tail, yy], [head, yy], 5));
        const [lo, hi] = [Math.min(tail, head), Math.max(tail, head)];
        const mid = (lo + hi) / 2;
        reactionLabels.push({
          html: `${sub('H', r.joint.label)}= ${val} kN`,
          at: [
            { x: mid, y: yy + 17, anchor: 'middle' },
            { x: mid, y: yy - 8, anchor: 'middle' },
            { x: mid, y: yy + 33, anchor: 'middle' },
            { x: lo - 6, y: yy + 4, anchor: 'end' },
            { x: hi + 6, y: yy + 4, anchor: 'start' },
          ],
        });
      } else {
        reactions += turn(x, y, 27, r.value > 0, 'reaction-turn-line', 'reaction-turn-head');
        placer.block(rect(x - 30, y - 30, x + 30, y + 20));
        let at;
        if (wall) {
          const sx = side === 'right' ? -1 : 1;
          const anchor = sx > 0 ? 'start' : 'end';
          at = [46, -34, 62, -50, 78, -66].map((d) => ({ x: x + sx * 30, y: y + d, anchor }));
        } else {
          at = [-26, -42, 46, 62, 78, 94].flatMap((d) => [
            { x: x + 30, y: y + d, anchor: 'start' },
            { x: x - 30, y: y + d, anchor: 'end' },
          ]);
        }
        reactionLabels.push({ html: `${sub('M', r.joint.label)}= ${val} kN·m`, at });
      }
    }
  }

  let supports = '';
  for (const s of model.supports) {
    const p = pos.get(s.node);
    if (p) supports += supportMarkup(model, s, p, isSel('joint', s.node) ? ' is-selected' : '', placer);
  }
  // diagram values take their spot right by the curve first; reaction labels
  // (which have more places to go) come next, then the values still waiting
  const what = settings.diagram ?? 'M';
  const diag = solved && (what === 'M' || what === 'V') ? diagramMarkup(analysis, view, what) : null;
  const tryValues = (pick) => {
    for (const v of diag?.values ?? []) if (!v.c) v.c = placer.place(v.str, 10.5, pick(v.at), { force: false, w: v.str.length * 6.4 });
  };
  tryValues((at) => at.slice(0, 2));
  // a small canvas (a phone) has no room for every label: one with no clear
  // spot may cross a line, but is left off rather than printed over other
  // text; its arrow stays, and the Results panel lists every value
  const cramped = Math.min(size?.w ?? Infinity, size?.h ?? Infinity) < CRAMPED;
  for (const { html, at } of reactionLabels) {
    const c = placer.place(html, 11.5, at, { crossLines: cramped });
    if (c) reactions += `<text class="reaction-label" x="${px(c.x)}" y="${px(c.y)}"${c.anchor === 'start' ? '' : ` text-anchor="${c.anchor}"`}>${html}</text>`;
  }
  tryValues((at) => at.slice(2));

  let diagram = '';
  let deflected = '';
  if (solved) {
    if (diag) {
      diagram = diag.fills + diag.lines;
      for (const v of diag.values) {
        if (!v.c) continue;
        if (v.dot) diagram += `<circle class="diag-dot" cx="${px(v.dot[0])}" cy="${px(v.dot[1])}" r="3"/>`;
        diagram += `<text class="diag-value" x="${px(v.c.x)}" y="${px(v.c.y)}" text-anchor="${v.c.anchor}">${v.str}</text>`;
      }
    }
    if (settings.deflected !== false) {
      const k = frameDeflectionScale(model, analysis);
      if (k) {
        let d = '';
        for (const m of analysis.members) {
          const pts = [];
          for (let i = 0; i <= 24; i++) {
            const s = (m.L * i) / 24;
            const v = pieceAt(m.deflection, s).v;
            const [wx, wy] = [m.i.x + m.dir[0] * s + (m.dir[0] * m.axial + m.yp[0] * v) * k, m.i.y + m.dir[1] * s + (m.dir[1] * m.axial + m.yp[1] * v) * k];
            pts.push(toScreen(view, wx, wy));
          }
          d += `M${pts.map((p) => `${px(p[0])} ${px(p[1])}`).join('L')}`;
        }
        deflected = `<path class="deflected" d="${d}"/>`;
      }
    }
  }

  return `<g class="diagram">${diagram}</g>${deflected}${members}${supports}${reactions}${loads}${joints}${labels}${jointLabels}`;
}

/** BMD (tension side) or SFD (+ above beams, left of columns) along every member; its values come with spots to try. */
function diagramMarkup(a, view, what) {
  let vmax = 1e-9;
  for (const m of a.members) for (const s of m.segments) for (let i = 0; i <= 8; i++) vmax = Math.max(vmax, Math.abs(poly.at(what === 'V' ? s.V : s.M, s.x0 + ((s.x1 - s.x0) * i) / 8)));
  const amp = 56 / vmax;
  const sign = what === 'M' ? -1 : 1;
  let fills = '';
  let lines = '';
  const values = [];
  for (const m of a.members) {
    const n = scr(m.yp).map((v) => v * sign);
    const base = (s) => toScreen(view, m.i.x + m.dir[0] * s, m.i.y + m.dir[1] * s);
    const pt = (s, v) => {
      const b = base(s);
      return [b[0] + n[0] * v * amp, b[1] + n[1] * v * amp];
    };
    const pts = [];
    for (const s of m.segments) {
      for (let i = 0; i <= 20; i++) {
        const x = s.x0 + ((s.x1 - s.x0) * i) / 20;
        pts.push([x, poly.at(what === 'V' ? s.V : s.M, x)]);
      }
    }
    // runs of one sign, split where the value crosses zero
    const runs = [];
    let run = null;
    for (let i = 0; i < pts.length; i++) {
      const [s, v] = pts[i];
      const sg = Math.abs(v) < 1e-9 ? 0 : Math.sign(v);
      if (!run) run = { sg, pts: [[s, v]] };
      else if (sg && run.sg && sg !== run.sg) {
        const [s0, v0] = pts[i - 1];
        const sz = s0 + ((s - s0) * v0) / (v0 - v);
        run.pts.push([sz, 0]);
        runs.push(run);
        run = { sg, pts: [[sz, 0], [s, v]] };
      } else {
        if (!run.sg) run.sg = sg;
        run.pts.push([s, v]);
      }
    }
    if (run) runs.push(run);
    for (const r of runs) {
      const [a0, a1] = [base(r.pts[0][0]), base(r.pts.at(-1)[0])];
      fills += `<path class="diag-fill ${r.sg >= 0 ? 'is-pos' : 'is-neg'}" d="M${px(a0[0])} ${px(a0[1])}L${r.pts.map(([s, v]) => pt(s, v).map(px).join(' ')).join('L')}L${px(a1[0])} ${px(a1[1])}Z"/>`;
    }
    lines += `<path class="diag-line" d="M${pts.map(([s, v]) => pt(s, v).map(px).join(' ')).join('L')}"/>`;
    // values at the ends and peaks: beside the curve, or further out or along if that is taken
    const first = m.segments[0];
    const last = m.segments.at(-1);
    const marks = [
      { s: 0, v: poly.at(what === 'V' ? first.V : first.M, 0), inset: 1 },
      { s: m.L, v: poly.at(what === 'V' ? last.V : last.M, m.L), inset: -1 },
    ];
    if (what === 'M') for (const p of m.extremes.peaks) marks.push({ s: p.x, v: p.M, inset: 0, peak: true });
    const along = scr(m.dir);
    for (const mk of marks) {
      if (Math.abs(mk.v) < 5e-3) continue;
      const p = pt(mk.s, mk.v);
      const out = Math.sign(mk.v);
      const str = fmt(mk.v, 2);
      const dirx = n[0] * out;
      const anchor = Math.abs(dirx) > 0.5 ? (dirx > 0 ? 'start' : 'end') : 'middle';
      const tries = mk.inset ? [[10, 10], [24, 10], [10, 28], [24, 28]] : [[10, 0], [24, 0], [10, 24], [10, -24]];
      const at = tries.map(([o, sh]) => {
        const k = mk.inset ? mk.inset * sh : sh;
        return { x: p[0] + n[0] * out * o + along[0] * k, y: p[1] + n[1] * out * o + along[1] * k + 4, anchor };
      });
      values.push({ str, at, dot: mk.peak ? p : null });
    }
  }
  return { fills, lines, values };
}

// ───────────────────────── overlay (previews) ─────────────────────────

/** The (x, y) of a point next to it: above a finger, which would hide it, else below right. */
function coordTag(x, y, p, touch) {
  const text = `(${fmt(p.x)}, ${fmt(p.y)})`;
  return touch
    ? `<text class="coord-tag is-touch" x="${px(x)}" y="${px(y - 40)}" text-anchor="middle">${text}</text>`
    : `<text class="coord-tag" x="${px(x + 12)}" y="${px(y + 20)}">${text}</text>`;
}

export function frameOverlayMarkup(state, ui) {
  const { model, view, tool, toolOptions } = state;
  if (ui.drag?.type === 'pan') return '';
  let out = '';

  if (tool === 'member' && (ui.chainStart || ui.drawFrom)) {
    const start = ui.drawFrom ?? jointById(model, ui.chainStart); // a drag starts where it was pressed
    if (start) {
      const [x1, y1] = toScreen(view, start.x, start.y);
      out += `<circle class="chain-start" cx="${px(x1)}" cy="${px(y1)}" r="10"/>`;
      if (ui.snap) {
        const [x2, y2] = toScreen(view, ui.snap.x, ui.snap.y);
        out += `<line class="rubber" x1="${px(x1)}" y1="${px(y1)}" x2="${px(x2)}" y2="${px(y2)}"/>`;
        const L = Math.hypot(ui.snap.x - start.x, ui.snap.y - start.y);
        if (L > 0) {
          const len = Math.hypot(x2 - x1, y2 - y1) || 1;
          let [nx, ny] = [-(y2 - y1) / len, (x2 - x1) / len];
          if (ny > 0) [nx, ny] = [-nx, -ny];
          const sloping = Math.abs(ui.snap.x - start.x) > 1e-9 && Math.abs(ui.snap.y - start.y) > 1e-9;
          out += `<text class="rubber-label" x="${px((x1 + x2) / 2 + nx * 13)}" y="${px((y1 + y2) / 2 + ny * 13)}" text-anchor="middle" dominant-baseline="central">${fmt(L, 3)} m${sloping ? ' · sloping' : ''}</text>`;
        }
      }
    }
  }

  if ((tool === 'joint' || tool === 'member') && ui.snap) {
    const [x, y] = toScreen(view, ui.snap.x, ui.snap.y);
    if (ui.snap.joint) out += `<circle class="snap-ring" cx="${px(x)}" cy="${px(y)}" r="10"/>`;
    else {
      out += `<circle class="ghost-joint" cx="${px(x)}" cy="${px(y)}" r="4.5"/>`;
      out += `<path class="snap-cross" d="M${px(x - 11)} ${px(y)}h5M${px(x + 6)} ${px(y)}h5M${px(x)} ${px(y - 11)}v5M${px(x)} ${px(y + 6)}v5"/>`;
    }
    out += coordTag(x, y, ui.snap, ui.touch);
  }

  // moving a joint: where it is now
  if (ui.drag?.type === 'joint' && ui.drag.moved) {
    const j = jointById(model, ui.drag.id);
    if (j) out += coordTag(...toScreen(view, j.x, j.y), j, ui.touch);
  }

  if ((tool === 'support' || tool === 'load') && ui.hoverJoint) {
    const j = jointById(model, ui.hoverJoint);
    if (j) {
      const [x, y] = toScreen(view, j.x, j.y);
      out += `<circle class="hover-ring" cx="${px(x)}" cy="${px(y)}" r="11"/>`;
    }
  }

  // member loads: highlight the member, ghost the load, and give the distance from its first end
  const ml = ui.drag?.type === 'udl' ? ui.drag : ui.memberHover;
  if ((tool === 'point' || tool === 'udl') && ml) {
    const m = model.members.find((q) => q.id === ml.member);
    if (m) {
      const ax = memberAxis(model, m);
      const [a, b] = [toScreen(view, ax.start.x, ax.start.y), toScreen(view, ax.end.x, ax.end.y)];
      out += `<line class="member-hover" x1="${px(a[0])}" y1="${px(a[1])}" x2="${px(b[0])}" y2="${px(b[1])}"/>`;
      const ghostModel = { ...model, memberLoads: [] };
      let ghost;
      if (tool === 'point') ghost = { id: 'ghost', member: m.id, type: 'point', a: ml.a, P: toolOptions.P };
      else {
        const [x1, x2] = ui.drag?.type === 'udl' && ui.drag.moved ? [Math.min(ui.drag.a0, ml.a), Math.max(ui.drag.a0, ml.a)] : [0, ax.L];
        ghost = { id: 'ghost', member: m.id, type: 'udl', x1, x2, w1: toolOptions.w1, w2: toolOptions.w2 };
      }
      out += memberLoadMarkup(ghostModel, view, ghost, { wMax: Math.max(Math.abs(toolOptions.w1), Math.abs(toolOptions.w2), 1e-9), ghost: true });
      const n = scr(ax.yp).map((v) => -v);
      const tag = (s, str) => {
        const p = toScreen(view, ax.start.x + ax.dir[0] * s, ax.start.y + ax.dir[1] * s);
        return `<text class="coord-tag" x="${px(p[0] + n[0] * 18 + 4)}" y="${px(p[1] + n[1] * 18 + 4)}">${str}</text>`;
      };
      if (tool === 'point') out += tag(ml.a, `${fmt(ml.a, 3)} m from ${esc(ax.start.label)}`);
      else if (ui.drag?.type === 'udl' && ui.drag.moved) out += tag(ml.a, `${fmt(Math.min(ui.drag.a0, ml.a), 3)} → ${fmt(Math.max(ui.drag.a0, ml.a), 3)} m`);
      else out += tag(ml.a, 'click: whole member · drag: part');
    }
  }

  if (ui.drag?.type === 'joint' && ui.drag.moved) {
    const j = jointById(model, ui.drag.id);
    if (j) {
      const [x, y] = toScreen(view, j.x, j.y);
      out += `<text class="coord-tag" x="${px(x + 12)}" y="${px(y + 22)}">(${fmt(j.x)}, ${fmt(j.y)})</text>`;
    }
  }
  return out;
}
