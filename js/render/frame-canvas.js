// Frames page canvas: members, joints, supports, joint and member loads,
// lengths; in results mode the bending moment (tension side) or shear force
// diagram, the deflected shape and the reactions. Pure strings.

import { toScreen } from './viewport.js';
import { jointById, bounds } from '../engine/model.js';
import { memberAxis, pieceAt } from '../engine/frame.js';
import { poly } from '../engine/beam.js';
import { plainArrow } from './symbols.js';
import { fmt, esc } from '../core/format.js';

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

export function supportMarkup(model, s, [x, y], cls = '') {
  const side = supportSide(model, s);
  let settle = Math.abs(s.settle ?? 0) > 1e-12 ? `<text class="load-label" x="${px(x + 22)}" y="${px(y + 34)}">Δ ${fmt(s.settle * 1000, 2)} mm ${s.settle > 0 ? '↓' : '↑'}</text>` : '';
  if (s.type === 'fixed' && Math.abs(s.rotate ?? 0) > 1e-12) settle += `<text class="load-label" x="${px(x + 22)}" y="${px(y + (settle ? 50 : 34))}">θ ${fmt(s.rotate, 4)} rad ${s.rotate > 0 ? '↻' : '↺'}</text>`;
  return `<g class="support${cls}" data-kind="support" data-id="${s.id}" data-joint="${s.node}"><g transform="translate(${px(x)} ${px(y)}) rotate(${ROT[side]})">${SUPPORT_BODY[s.type] ?? ''}</g>${settle}</g>`;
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
export function memberLoadMarkup(model, view, l, { wMax = 1, cls = '', ghost = false } = {}) {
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
    out += `<text class="load-label" x="${px(lp[0])}" y="${px(lp[1] + (n[0] ? 4 : 0))}" text-anchor="${side}">${fmt(Math.abs(l.P), 2)} kN</text>`;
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
  }
  if (ghost) return `<g class="ghost">${out}</g>`;
  return `<g class="load mload${cls}" data-kind="mload" data-id="${l.id}">${out}</g>`;
}

/** A joint load: Fx and Fy arrows pushing on the joint (or hanging off it when that side is busy), M as a turn. */
function jointLoadMarkup(model, pos, l, cls) {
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
    out += `<text class="load-label" x="${px((near + far) / 2)}" y="${px(y - 9)}" text-anchor="middle">${fmt(Math.abs(l.Fx), 2)} kN</text>`;
  }
  if (l.Fy) {
    let side = l.Fy < 0 ? -1 : 1;
    if ((side < 0 ? busy.up : busy.down) && !(side < 0 ? busy.down : busy.up)) side = -side;
    const pushing = (l.Fy < 0 ? 1 : -1) === -side;
    const [near, far] = [y + side * G, y + side * (G + LEN)];
    out += pushing ? arrow(x, far, x, near) : arrow(x, near, x, far);
    out += `<text class="load-label" x="${px(x + 8)}" y="${px(far + (side < 0 ? 4 : 10))}">${fmt(Math.abs(l.Fy), 2)} kN</text>`;
  }
  if (l.M) {
    out += `<circle class="hit" cx="${px(x)}" cy="${px(y)}" r="22"/>`;
    out += turn(x, y, 20, l.M > 0, 'load-turn', 'load-head');
    out += `<text class="load-label" x="${px(x + 24)}" y="${px(y - 20)}">${fmt(Math.abs(l.M), 2)} kN·m</text>`;
  }
  return `<g class="load${cls}" data-kind="load" data-id="${l.id}" data-joint="${l.node}">${out}</g>`;
}

/**
 * The frame. With `show` and a solved analysis, the diagram chosen in
 * settings (M on the tension side, or V), the deflected shape and the reactions.
 */
export function frameSceneMarkup(state, { analysis, show } = {}) {
  const { model, view, selection, settings } = state;
  const solved = Boolean(show && analysis?.ok);
  const pos = new Map(model.joints.map((j) => [j.id, toScreen(view, j.x, j.y)]));
  const isSel = (kind, id) => selection?.kind === kind && selection.id === id;
  const fade = solved ? ' is-faded-soft' : '';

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
    if (settings.dims !== false) {
      const [mx, my] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const n = scr(ax.yp).map((v) => -v); // − side: below beams, right of columns (loads go on the + side)
      const str = `${fmt(ax.L, 3)} m${(m.k ?? 1) !== 1 ? ` · ${fmt(m.k, 3)}I` : ''}`;
      const vertical = Math.abs(n[1]) < 0.5;
      const angle = vertical ? -90 : 0;
      const [tx, ty] = [mx + n[0] * 14, my + n[1] * 14];
      labels += `<text class="member-length${fade}" x="${px(tx)}" y="${px(ty)}" text-anchor="middle" dominant-baseline="central"${angle ? ` transform="rotate(${angle} ${px(tx)} ${px(ty)})"` : ''}>${esc(str)}</text>`;
    }
  }

  let supports = '';
  for (const s of model.supports) {
    const p = pos.get(s.node);
    if (p) supports += supportMarkup(model, s, p, isSel('joint', s.node) ? ' is-selected' : '');
  }

  let loads = '';
  const wMax = Math.max(1e-9, ...model.memberLoads.filter((q) => q.type === 'udl').flatMap((q) => [Math.abs(q.w1), Math.abs(q.w2)]));
  for (const l of model.memberLoads) loads += memberLoadMarkup(model, view, l, { wMax, cls: isSel('mload', l.id) ? ' is-selected' : '' });
  for (const l of model.loads) if (pos.get(l.node)) loads += jointLoadMarkup(model, pos, l, isSel('joint', l.node) ? ' is-selected' : '');

  // joints and labels
  let joints = '';
  let jointLabels = '';
  const labelBoxes = [];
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
    const r = s ? 22 : 17;
    const [lx, ly] = [x + dx * r, y + dy * r];
    labelBoxes.push({ l: lx - j.label.length * 4.5 - 3, r: lx + j.label.length * 4.5 + 3, y: ly + 4 });
    jointLabels += `<text class="joint-label" x="${px(lx)}" y="${px(ly)}" text-anchor="middle" dominant-baseline="central">${esc(j.label)}</text>`;
  }

  // results
  let diagram = '';
  let deflected = '';
  let reactions = '';
  if (solved) {
    const what = settings.diagram ?? 'M';
    if (what === 'M' || what === 'V') diagram = diagramMarkup(analysis, view, what, labelBoxes);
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
    for (const r of analysis.reactions) {
      if (Math.abs(r.value) < 1e-9) continue;
      const [x, y] = pos.get(r.joint.id);
      const side = supportSide(model, r.support);
      const below = side !== 'up';
      const wall = side === 'left' || side === 'right';
      if (r.kind === 'V') {
        const [near, far] = below ? [y + 40, y + 88] : [y - 40, y - 88];
        const up = r.value > 0;
        reactions += below === up ? plainArrow(x, far, x, near, 'reaction-arrow') : plainArrow(x, near, x, far, 'reaction-arrow');
        reactions += `<text class="reaction-label" x="${px(x + 9)}" y="${px(below ? far - 4 : far + 12)}">${sub('V', r.joint.label)}= ${fmt(Math.abs(r.value), 2)} kN</text>`;
      } else if (r.kind === 'H') {
        const yy = below && !wall ? y + 30 : y;
        const toRight = r.value > 0;
        const [near, far] = toRight ? [x - 22, x - 74] : [x + 22, x + 74];
        reactions += plainArrow(far, yy, near, yy, 'reaction-arrow');
        reactions += `<text class="reaction-label" x="${px((near + far) / 2)}" y="${px(yy + 17)}" text-anchor="middle">${sub('H', r.joint.label)}= ${fmt(Math.abs(r.value), 2)} kN</text>`;
      } else {
        reactions += turn(x, y, 27, r.value > 0, 'reaction-turn-line', 'reaction-turn-head');
        reactions += `<text class="reaction-label" x="${px(x + (side === 'right' ? -30 : 30))}" y="${px(wall ? y + 46 : y - 26)}" text-anchor="${side === 'right' ? 'end' : 'start'}">${sub('M', r.joint.label)}= ${fmt(Math.abs(r.value), 2)} kN·m</text>`;
      }
    }
  }

  return `<g class="diagram">${diagram}</g>${deflected}${members}${supports}${reactions}${loads}${joints}${labels}${jointLabels}`;
}

/** BMD (tension side) or SFD (+ above beams, left of columns) along every member. */
function diagramMarkup(a, view, what, taken = []) {
  let vmax = 1e-9;
  for (const m of a.members) for (const s of m.segments) for (let i = 0; i <= 8; i++) vmax = Math.max(vmax, Math.abs(poly.at(what === 'V' ? s.V : s.M, s.x0 + ((s.x1 - s.x0) * i) / 8)));
  const amp = 56 / vmax;
  const sign = what === 'M' ? -1 : 1;
  let fills = '';
  let lines = '';
  let values = '';
  const placed = [...taken];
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
    // values at the ends and peaks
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
      const q = [p[0] + n[0] * out * 10 + along[0] * mk.inset * 10, p[1] + n[1] * out * 10 + along[1] * mk.inset * 10 + 4];
      const str = fmt(mk.v, 2);
      const w = str.length * 6.6;
      const dirx = n[0] * out;
      const anchor = Math.abs(dirx) > 0.5 ? (dirx > 0 ? 'start' : 'end') : 'middle';
      const left = anchor === 'start' ? q[0] : anchor === 'end' ? q[0] - w : q[0] - w / 2;
      if (placed.some((b) => left < b.r + 3 && left + w > b.l - 3 && Math.abs(b.y - q[1]) < 13)) continue;
      placed.push({ l: left, r: left + w, y: q[1] });
      if (mk.peak) values += `<circle class="diag-dot" cx="${px(p[0])}" cy="${px(p[1])}" r="3"/>`;
      values += `<text class="diag-value" x="${px(q[0])}" y="${px(q[1])}" text-anchor="${anchor}">${str}</text>`;
    }
  }
  return fills + lines + values;
}

// ───────────────────────── overlay (previews) ─────────────────────────

export function frameOverlayMarkup(state, ui) {
  const { model, view, tool, toolOptions } = state;
  if (ui.drag?.type === 'pan') return '';
  let out = '';

  if (tool === 'member' && ui.chainStart) {
    const start = jointById(model, ui.chainStart);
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
    out += `<text class="coord-tag" x="${px(x + 12)}" y="${px(y + 20)}">(${fmt(ui.snap.x)}, ${fmt(ui.snap.y)})</text>`;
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
