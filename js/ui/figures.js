// Draws the calculation-sheet diagrams described in js/engine/figures.js as
// SVG: the truss with dimension lines (m) and angles (°), joint free-body
// diagrams, a single bar's geometry. Pure strings, no DOM access.

import { esc, fmt } from '../core/format.js';
import { beamFigures } from './beam-figures.js';
import { frameFigures } from './frame-figures.js';
import { sectionsSvg, blockSvg } from '../render/rc-section.js';

const rcFigures = {
  'rc-sections': (f) => ({ svg: sectionsSvg(f.sections), caption: f.caption }),
  'rc-block': (f) => ({ svg: blockSvg(f), caption: f.caption }),
};

const px = (n) => Math.round(n * 10) / 10;
const W = 520;

/** Plain text where "X_ab" becomes X with subscript ab. */
function svgLabel(text) {
  return esc(String(text)).replace(/([A-Za-zΔθ])_([A-Za-z0-9′']+)/g, (_, a, b) => `${a}<tspan class="f-sub" dy="3">${b}</tspan><tspan dy="-3">​</tspan>`);
}
const htmlLabel = (text) => esc(String(text)).replace(/([A-Za-zΔθ])_([A-Za-z0-9′']+)/g, '$1<sub>$2</sub>');

function text(x, y, str, cls, anchor = 'middle', rotate = 0) {
  const r = rotate ? ` transform="rotate(${px(rotate)} ${px(x)} ${px(y)})"` : '';
  return `<text class="${cls}" x="${px(x)}" y="${px(y)}" text-anchor="${anchor}"${r}>${svgLabel(str)}</text>`;
}

function arrow(x1, y1, x2, y2, cls, head = 8) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const w = head * 0.5;
  const bx = x2 - head * Math.cos(a);
  const by = y2 - head * Math.sin(a);
  const nx = -Math.sin(a) * w;
  const ny = Math.cos(a) * w;
  return `<g class="${cls}"><line x1="${px(x1)}" y1="${px(y1)}" x2="${px(bx)}" y2="${px(by)}"/><path d="M${px(x2)} ${px(y2)}L${px(bx + nx)} ${px(by + ny)}L${px(bx - nx)} ${px(by - ny)}Z"/></g>`;
}

/** Arc of radius r round (cx, cy) from screen angle a1 to a2 (radians), the short way. */
function arc(cx, cy, r, a1, a2, cls) {
  let d = a2 - a1;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d <= -Math.PI) d += 2 * Math.PI;
  const [x1, y1] = [cx + r * Math.cos(a1), cy + r * Math.sin(a1)];
  const [x2, y2] = [cx + r * Math.cos(a1 + d), cy + r * Math.sin(a1 + d)];
  return { path: `<path class="${cls}" d="M${px(x1)} ${px(y1)}A${r} ${r} 0 0 ${d > 0 ? 1 : 0} ${px(x2)} ${px(y2)}"/>`, mid: a1 + d / 2 };
}

/**
 * Centre point for an angle label inside the wedge at (cx, cy) between the
 * horizontal (toward = ±1) and the unit direction (dx, dy): the first point out
 * along the bisector `mid` where the text clears both lines and the arc.
 */
function wedgeLabel(cx, cy, toward, dx, dy, mid, label, arcR, size = 10.5, maxR = 110) {
  const w = String(label).length * size * 0.58;
  const h = size;
  const [s1, s2] = [Math.sign(toward * dy), Math.sign(-dy * toward)];
  const fits = (x, y) =>
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].every(([kx, ky]) => {
      const [qx, qy] = [x + (kx * w) / 2, y + (ky * h) / 2];
      return toward * qy * s1 >= 3 && (dx * qy - dy * qx) * s2 >= 3 && Math.hypot(qx, qy) >= arcR + 2;
    });
  let r = arcR + 6;
  while (r <= maxR && !fits(r * Math.cos(mid), r * Math.sin(mid))) r += 2;
  if (r > maxR) r = arcR + 14; // too narrow to fit inside: sit just past the arc
  return [cx + r * Math.cos(mid), cy + r * Math.sin(mid) + h * 0.36];
}

/** Dimension line with end ticks and the measurement written on it. */
function dimH(x1, x2, y, label) {
  const t = (x) => `<path class="f-dim" d="M${px(x - 3)} ${px(y + 3)}L${px(x + 3)} ${px(y - 3)}"/>`;
  return `<line class="f-dim" x1="${px(x1)}" y1="${px(y)}" x2="${px(x2)}" y2="${px(y)}"/>${t(x1)}${t(x2)}${text((x1 + x2) / 2, y - 4, label, 'f-dim-text')}`;
}
function dimV(y1, y2, x, label) {
  const t = (y) => `<path class="f-dim" d="M${px(x - 3)} ${px(y + 3)}L${px(x + 3)} ${px(y - 3)}"/>`;
  return `<line class="f-dim" x1="${px(x)}" y1="${px(y1)}" x2="${px(x)}" y2="${px(y2)}"/>${t(y1)}${t(y2)}${text(x - 5, (y1 + y2) / 2, label, 'f-dim-text', 'middle', -90)}`;
}

const kN = (v) => `${fmt(Math.abs(v), 2)} kN`;
const m = (v) => `${fmt(v, 3)} m`;
const degText = (d) => `${fmt(d, 2)}°`;

function supportGlyph(type, x, y, faint) {
  const hatch = (yy) => {
    let d = '';
    for (let k = -10; k <= 12; k += 5) d += `M${k} ${yy}l-4 5`;
    return `<path class="f-hatch" d="${d}"/>`;
  };
  const body =
    type === 'pin'
      ? `<path class="f-support" d="M0 0L-9 15H9Z"/><path class="f-ground" d="M-13 15H13"/>${hatch(15)}`
      : `<path class="f-support" d="M0 0L-9 12H9Z"/><circle class="f-support" cx="-5" cy="16" r="3"/><circle class="f-support" cx="5" cy="16" r="3"/><path class="f-ground" d="M-13 20H13"/>${hatch(20)}`;
  const rot = type === 'rollerX' ? ' rotate(90)' : '';
  return `<g class="f-support-g${faint ? ' is-faint' : ''}" transform="translate(${px(x)} ${px(y)})${rot}">${body}</g>`;
}

// ───────────────────────── the whole truss ─────────────────────────

function structureSvg(f) {
  const J = f.joints;
  const xs = J.map((j) => j.x);
  const ys = J.map((j) => j.y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const spanX = maxX - minX;
  const spanY = maxY - minY;

  // Which side each load arrow goes on. Screen y points down, so a bar going
  // up in the drawing has world dy > 0.
  const worldDirs = (i) =>
    f.members.flatMap((mb_) => {
      const other = mb_.a === i ? mb_.b : mb_.b === i ? mb_.a : -1;
      if (other < 0) return [];
      const [dx, dy] = [J[other].x - J[i].x, -(J[other].y - J[i].y)];
      const len = Math.hypot(dx, dy) || 1;
      return [[dx / len, dy / len]];
    });
  const crowded = (i, ux, uy) => worldDirs(i).some(([dx, dy]) => dx * ux + dy * uy > 0.5);
  const loadLayout = (l) => {
    let ySide = l.Fy < 0 ? -1 : 1; // drawn above (−1) or below (+1), pushing in
    const yPush = !(crowded(l.j, 0, ySide) && !crowded(l.j, 0, -ySide) && !f.supports.some((q) => q.j === l.j));
    if (!yPush) ySide = -ySide;
    let xSide = l.Fx > 0 ? -1 : 1;
    const xPush = !(crowded(l.j, xSide, 0) && !crowded(l.j, -xSide, 0));
    if (!xPush) xSide = -xSide;
    return { ySide, yPush, xSide, xPush };
  };
  const above = f.loads.some((l) => l.Fy && loadLayout(l).ySide < 0);
  const below = f.loads.some((l) => l.Fy && loadLayout(l).ySide > 0);

  const vReact = f.reactions.some((r) => r.dir === 'y');
  const hArrows = f.reactions.some((r) => r.dir === 'x') || f.loads.some((l) => l.Fx);
  const ml = (f.dims ? 64 : 28) + (hArrows ? 50 : 0) + (f.dofs ? 46 : 0) + (f.displaced ? 20 : 0);
  const mr = (hArrows ? 70 : 34) + (f.dofs ? 46 : 0) + (f.displaced ? 20 : 0);
  const mt = 26 + (above ? 58 : 0) + (f.dofs ? 30 : 0);
  const xChain = distinct(xs);
  const yChain = distinct(ys);
  const underneath = Math.max(f.supports.length ? 26 : 8, vReact ? 84 : 0, below ? 70 : 0, f.dofs ? 50 : 0); // supports, reactions, hanging loads, u/v arrows
  const mb = 14 + underneath + (f.dims && xChain.length > 1 ? (xChain.length > 2 ? 52 : 32) : 0);

  const dw = W - ml - mr;
  const maxH = 230;
  let k = spanX > 1e-9 ? dw / spanX : Infinity;
  if (spanY > 1e-9) k = Math.min(k, maxH / spanY);
  if (!Number.isFinite(k)) k = 40;
  const ox = ml + (dw - spanX * k) / 2;
  const sx = (x) => ox + (x - minX) * k;
  const sy = (y) => mt + (maxY - y) * k;
  const H = Math.ceil(mt + spanY * k + mb);

  const P = J.map((j) => [sx(j.x), sy(j.y)]);
  let back = '';
  let mid = '';
  let front = '';

  // dimension chains
  if (f.dims) {
    const bottom = Math.max(...P.map((p) => p[1]));
    if (xChain.length > 1) {
      const y0 = bottom + underneath + 22;
      for (const x of xChain) {
        const low = Math.max(...J.filter((j) => Math.abs(j.x - x) < 1e-9).map((j) => sy(j.y)));
        back += `<line class="f-ext" x1="${px(sx(x))}" y1="${px(low + 6)}" x2="${px(sx(x))}" y2="${px(y0 + (xChain.length > 2 ? 24 : 4))}"/>`;
      }
      for (let i = 1; i < xChain.length; i++) back += dimH(sx(xChain[i - 1]), sx(xChain[i]), y0, m(xChain[i] - xChain[i - 1]));
      if (xChain.length > 2) back += dimH(sx(xChain[0]), sx(xChain.at(-1)), y0 + 20, m(xChain.at(-1) - xChain[0]));
    }
    if (yChain.length > 1) {
      const x0 = sx(minX) - (hArrows ? 72 : 22);
      for (const y of yChain) {
        const left = Math.min(...J.filter((j) => Math.abs(j.y - y) < 1e-9).map((j) => sx(j.x)));
        back += `<line class="f-ext" x1="${px(left - 6)}" y1="${px(sy(y))}" x2="${px(x0 - 4)}" y2="${px(sy(y))}"/>`;
      }
      for (let i = 1; i < yChain.length; i++) back += dimV(sy(yChain[i - 1]), sy(yChain[i]), x0, m(yChain[i] - yChain[i - 1]));
    }
  }

  // members
  for (const mb_ of f.members) {
    const [a, b] = [P[mb_.a], P[mb_.b]];
    const cls = `f-member${mb_.style ? ` f-${mb_.style}` : ''}`;
    mid += `<line class="${cls}" x1="${px(a[0])}" y1="${px(a[1])}" x2="${px(b[0])}" y2="${px(b[1])}"/>`;
    if (mb_.value !== undefined && mb_.style !== 'ghost') {
      const [mx, my] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      let [nx, ny] = [-(b[1] - a[1]), b[0] - a[0]];
      const len = Math.hypot(nx, ny) || 1;
      [nx, ny] = [nx / len, ny / len];
      if (ny > 0) [nx, ny] = [-nx, -ny];
      const v = mb_.value;
      const tag = Math.abs(v) < 1e-9 ? '0' : `${fmt(Math.abs(v), 2)} ${v > 0 ? 'T' : 'C'}`;
      // push the label off the bar far enough for its own width and height
      const off = (tag.length * 6.4) / 2 * Math.abs(nx) + 6 * Math.abs(ny) + 4;
      front += text(mx + nx * off, my + ny * off + 4, tag, `f-value f-v-${Math.abs(v) < 1e-9 ? 'zero' : v > 0 ? 'tension' : 'compression'}`);
    }
  }

  // displaced shape
  let caption = f.caption;
  if (f.displaced) {
    const maxd = Math.max(...f.displaced.map((d) => Math.hypot(d.u, d.v)));
    if (maxd > 0) {
      const S = (0.1 * Math.max(spanX, spanY)) / maxd;
      const Q = f.displaced.map((d) => [sx(J[d.j].x + d.u * S), sy(J[d.j].y + d.v * S)]);
      for (const mb_ of f.members) mid += `<line class="f-displaced" x1="${px(Q[mb_.a][0])}" y1="${px(Q[mb_.a][1])}" x2="${px(Q[mb_.b][0])}" y2="${px(Q[mb_.b][1])}"/>`;
      for (const q of Q) mid += `<circle class="f-displaced-joint" cx="${px(q[0])}" cy="${px(q[1])}" r="2.5"/>`;
      caption += ` (dashed: the movements drawn ${fmt(Math.round(S), 0)} times bigger)`;
    }
  }

  // angles: each distinct slope once, at the lower end of a bar that has it
  if (f.angles) {
    const seen = new Set();
    for (const mb_ of f.members) {
      if (mb_.style === 'ghost') continue;
      const [ja, jb] = [J[mb_.a], J[mb_.b]];
      const dx = jb.x - ja.x;
      const dy = jb.y - ja.y;
      if (Math.abs(dx) < 1e-9 || Math.abs(dy) < 1e-9) continue;
      const d = (Math.atan2(Math.abs(dy), Math.abs(dx)) * 180) / Math.PI;
      const key = d.toFixed(2);
      if (seen.has(key)) continue;
      seen.add(key);
      const [lo, hi] = dy > 0 ? [mb_.a, mb_.b] : [mb_.b, mb_.a];
      const [cx, cy] = P[lo];
      const toward = P[hi][0] > cx ? 1 : -1;
      const a2 = Math.atan2(P[hi][1] - cy, P[hi][0] - cx);
      const a1 = toward > 0 ? 0 : Math.PI;
      back += `<line class="f-ref" x1="${px(cx)}" y1="${px(cy)}" x2="${px(cx + toward * 34)}" y2="${px(cy)}"/>`;
      const g = arc(cx, cy, 24, a1, a2, 'f-arc');
      mid += g.path;
      const ul = Math.hypot(P[hi][0] - cx, P[hi][1] - cy) || 1;
      const [tx, ty] = wedgeLabel(cx, cy, toward, (P[hi][0] - cx) / ul, (P[hi][1] - cy) / ul, g.mid, degText(d), 24);
      front += text(tx, ty, degText(d), 'f-angle-text');
    }
  }

  // supports
  for (const s of f.supports) front += supportGlyph(s.type, P[s.j][0], P[s.j][1], s.faint);

  // joints, each label in the direction furthest from bars, loads, supports and arrows
  const CANDIDATES = [[-0.71, -0.71], [0.71, -0.71], [-0.71, 0.71], [0.71, 0.71], [0, -1], [-1, 0], [1, 0], [0, 1], [-0.38, -0.92], [0.38, -0.92], [-0.92, -0.38], [0.92, -0.38], [-0.92, 0.38], [0.92, 0.38]];
  const dofOrigin = [];
  J.forEach((j, i) => {
    const [x, y] = P[i];
    const busy = worldDirs(i);
    for (const l of f.loads.filter((q) => q.j === i)) {
      const lay = loadLayout(l);
      if (l.Fy) busy.push([0, lay.ySide]);
      if (l.Fx) busy.push([lay.xSide, 0]);
    }
    if (f.supports.some((s) => s.j === i)) busy.push([0, 1], [-0.5, 0.87], [0.5, 0.87]);
    for (const r of f.reactions.filter((q) => q.j === i)) busy.push(r.dir === 'y' ? [0, 1] : [-1, 0]);
    if (f.dofs) {
      // the u → / v ↑ pair goes in the clearest corner around the joint
      const corners = [[0.6, -0.8], [-0.6, -0.8], [0.6, 0.8], [-0.6, 0.8]];
      let c = corners[0];
      let cBest = -Infinity;
      corners.forEach((q, n) => {
        const sc = (busy.length ? Math.min(...busy.map(([bx, by]) => 1 - (q[0] * bx + q[1] * by))) : 2) - n * 0.05;
        if (sc > cBest) [c, cBest] = [q, sc];
      });
      const [hx, vy] = [c[0] > 0 ? 1 : -1, c[1] < 0 ? -1 : 1];
      dofOrigin[i] = { x: hx > 0 ? x + 10 : x - 32, y: vy < 0 ? y - 12 : y + 34, hx, vy };
      busy.push(c, [hx * 0.95, vy * 0.3], [hx * 0.3, vy * 0.95]);
    }
    let best = CANDIDATES[0];
    let bestScore = -Infinity;
    CANDIDATES.forEach((c, n) => {
      const score = (busy.length ? Math.min(...busy.map(([bx, by]) => 1 - (c[0] * bx + c[1] * by))) : 2) - n * 0.002;
      if (score > bestScore) [best, bestScore] = [c, score];
    });
    front += `<circle class="f-joint${j.faint ? ' is-faint' : ''}" cx="${px(x)}" cy="${px(y)}" r="3.6"/>`;
    front += text(x + best[0] * 14, y + best[1] * 14 + 4, j.label, `f-joint-label${j.faint ? ' is-faint' : ''}`);
  });

  // loads: pushing on the joint, or hanging off it when bars are in the way
  for (const l of f.loads) {
    const [x, y] = P[l.j];
    const lay = loadLayout(l);
    if (l.Fy) {
      const s = lay.ySide;
      const [near, far] = [y + s * 7, y + s * 52];
      front += lay.yPush ? arrow(x, far, x, near, 'f-load') : arrow(x, near, x, far, 'f-load');
      front += text(x, far + (s < 0 ? -5 : 13), kN(l.Fy), 'f-load-text');
    }
    if (l.Fx) {
      const s = lay.xSide;
      const [near, far] = [x + s * 7, x + s * 52];
      front += lay.xPush ? arrow(far, y, near, y, 'f-load') : arrow(near, y, far, y, 'f-load');
      front += text((near + far) / 2, y - 6, kN(l.Fx), 'f-load-text');
    }
  }

  // reactions (assumed → and ↑ when unknown)
  for (const r of f.reactions) {
    const [x, y] = P[r.j];
    const pos = r.value === null || r.value >= 0;
    const name = r.value === null ? r.label : `${r.label} = ${kN(r.value)}`;
    if (r.dir === 'y') {
      const [near, far] = [y + 30, y + 74];
      front += pos ? arrow(x, far, x, near, 'f-reaction') : arrow(x, near, x, far, 'f-reaction');
      front += x > W / 2 ? text(x - 7, far - 4, name, 'f-reaction-text', 'end') : text(x + 7, far - 4, name, 'f-reaction-text', 'start');
    } else {
      const yy = y + 9;
      const [near, far] = [x - 16, x - 62];
      front += pos ? arrow(far, yy, near, yy, 'f-reaction') : arrow(near, yy, far, yy, 'f-reaction');
      front += text((near + far) / 2, yy + 15, name, 'f-reaction-text');
    }
  }

  // degrees of freedom: u → and v ↑ at every joint
  if (f.dofs) {
    for (const d of f.dofs) {
      const { x: ox_, y: oy_, hx, vy } = dofOrigin[d.j]; // where the little u → / v ↑ pair starts
      const lab = J[d.j].label;
      const [fu, fv] = d.fixed;
      const uText = fu ? `u_${lab}=0` : `u_${lab}`;
      const vText = fv ? `v_${lab}=0` : `v_${lab}`;
      // labels go on the outer side of each arrow, away from the joint
      front += arrow(ox_, oy_, ox_ + 22, oy_, `f-dof${fu ? ' is-fixed' : ''}`, 6);
      front += hx > 0
        ? text(ox_ + 25, oy_ + 4, uText, `f-dof-text${fu ? ' is-fixed' : ''}`, 'start')
        : text(ox_ - 4, oy_ + 4, uText, `f-dof-text${fu ? ' is-fixed' : ''}`, 'end');
      front += arrow(ox_, oy_, ox_, oy_ - 22, `f-dof${fv ? ' is-fixed' : ''}`, 6);
      front += vy < 0
        ? text(ox_, oy_ - 26, vText, `f-dof-text${fv ? ' is-fixed' : ''}`)
        : text(ox_, oy_ + 14, vText, `f-dof-text${fv ? ' is-fixed' : ''}`);
    }
  }

  // section cut: the cut line, the cut-bar forces, the moment points
  if (f.cut) {
    const { line, forces = [], points = [] } = f.cut;
    // the cut as drawn can run far past the truss: keep the part near it
    const seg = clip([sx(line.x1), sy(line.y1), sx(line.x2), sy(line.y2)], [sx(minX) - 28, sy(maxY) - 22, sx(maxX) + 28, sy(minY) + 22]);
    if (seg) front += `<line class="f-cutline" x1="${px(seg[0])}" y1="${px(seg[1])}" x2="${px(seg[2])}" y2="${px(seg[3])}"/>`;
    for (const c of forces) {
      const [x, y] = [sx(c.x), sy(c.y)];
      const [ux, uy] = [c.ux, -c.uy];
      front += arrow(x, y, x + ux * 40, y + uy * 40, 'f-cutforce');
      front += text(x + ux * 52, y + uy * 52 + 4, c.label, 'f-cutforce-text');
    }
    for (const p of points) {
      const [x, y] = [sx(p.x), sy(p.y)];
      front += `<circle class="f-point" cx="${px(x)}" cy="${px(y)}" r="5"/>`;
      if (p.label) front += text(x + 9, y - 8, p.label, 'f-point-text', 'start');
    }
  }

  const svg = `<svg class="f-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(f.caption || 'Truss diagram')}">${back}${mid}${front}</svg>`;
  return { svg, caption };
}

/** The part of segment [x1, y1, x2, y2] inside the box [left, top, right, bottom] (Liang–Barsky), or null. */
function clip([x1, y1, x2, y2], [l, t, r, b]) {
  const [dx, dy] = [x2 - x1, y2 - y1];
  let [u0, u1] = [0, 1];
  for (const [p, q] of [[-dx, x1 - l], [dx, r - x1], [-dy, y1 - t], [dy, b - y1]]) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return null;
    } else {
      const u = q / p;
      if (p < 0) u0 = Math.max(u0, u);
      else u1 = Math.min(u1, u);
    }
  }
  return u0 > u1 ? null : [x1 + u0 * dx, y1 + u0 * dy, x1 + u1 * dx, y1 + u1 * dy];
}

function distinct(values) {
  const out = [];
  for (const v of [...values].sort((a, b) => a - b)) if (!out.length || Math.abs(v - out.at(-1)) > 1e-9) out.push(v);
  return out;
}

// ───────────────────────── one joint ─────────────────────────

function jointSvg(f) {
  const Wj = 380;
  const Hj = 290;
  const cx = Wj / 2;
  const cy = Hj / 2;
  const R0 = 7;
  const R1 = 78;
  let back = '';
  let front = '';
  const dirs = f.rays.map((r) => [r.ux, -r.uy]); // screen directions (y down)
  const busy = (dx, dy) => dirs.some(([x, y]) => x * dx + y * dy > 0.9);
  const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

  // loads and reactions push on the joint (or hang off it if a bar is in the way)
  const ext = [];
  for (const l of f.loads) {
    if (l.Fx) ext.push({ dx: Math.sign(l.Fx), dy: 0, name: kN(l.Fx), cls: 'f-load' });
    if (l.Fy) ext.push({ dx: 0, dy: -Math.sign(l.Fy), name: kN(l.Fy), cls: 'f-load' });
  }
  for (const r of f.reactions) {
    if (r.value === 0) continue;
    const pos = r.value === null || r.value > 0;
    const name = r.value === null ? r.label : `${r.label} = ${kN(r.value)}`;
    ext.push(r.dir === 'x' ? { dx: pos ? 1 : -1, dy: 0, name, cls: 'f-reaction' } : { dx: 0, dy: pos ? -1 : 1, name, cls: 'f-reaction' });
  }
  for (const e of ext) e.s = busy(-e.dx, -e.dy) && !busy(e.dx, e.dy) ? 1 : -1; // +1: hangs off the joint

  // angle arcs of inclined bars, worked out first so the joint label can keep clear of them
  const arcs = f.rays.map((r, i) => {
    if (!(r.deg > 0.01 && r.deg < 89.99)) return null;
    const [dx, dy] = dirs[i];
    const toward = dx > 0 ? 1 : -1;
    const rad = 26 + 7 * (i % 3);
    return { toward, rad, g: arc(cx, cy, rad, toward > 0 ? 0 : Math.PI, Math.atan2(dy, dx), 'f-arc') };
  });
  // screen angles already in use round the joint
  const taken = [...dirs.map(([x, y]) => Math.atan2(y, x)), ...ext.map((e) => Math.atan2(e.s * e.dy, e.s * e.dx)), ...arcs.filter(Boolean).map((a) => a.g.mid)];

  // bars, drawn as tension (pulling away from the joint)
  f.rays.forEach((r, i) => {
    const [dx, dy] = dirs[i];
    const [x1, y1, x2, y2] = [cx + dx * R0, cy + dy * R0, cx + dx * R1, cy + dy * R1];
    back += `<line class="f-stub" x1="${px(cx)}" y1="${px(cy)}" x2="${px(cx + dx * (R1 + 10))}" y2="${px(cy + dy * (R1 + 10))}"/>`;
    const cls = r.zero ? 'f-force is-zero' : r.value === null ? 'f-force is-unknown' : 'f-force';
    front += arrow(x1, y1, x2, y2, cls);
    const value = r.zero ? '= 0' : r.value === null ? '= ?' : `= ${fmt(r.value, 2)} kN`;
    // at the arrow's end: the force, its value and the bar's length
    const lx = cx + dx * (R1 + 22);
    const ly = cy + dy * (R1 + 22);
    const anchor = dx > 0.35 ? 'start' : dx < -0.35 ? 'end' : 'middle';
    const top = ly + (dy < -0.35 ? -26 : dy > 0.35 ? -2 : -14); // first baseline; the block grows away from the joint
    front += text(lx, top, r.label, `f-force-text${r.value === null && !r.zero ? ' is-unknown' : ''}`, anchor);
    front += text(lx, top + 13, value, 'f-force-value', anchor);
    front += text(lx, top + 25, `L = ${m(r.L)}`, 'f-len-text', anchor);

    // the angle to the horizontal
    const a = arcs[i];
    if (a) {
      back += `<line class="f-ref" x1="${px(cx)}" y1="${px(cy)}" x2="${px(cx + a.toward * 46)}" y2="${px(cy)}"/>`;
      back += a.g.path;
      const [tx, ty] = wedgeLabel(cx, cy, a.toward, dx, dy, a.g.mid, degText(r.deg), a.rad, 10.5, R1);
      front += text(tx, ty, degText(r.deg), 'f-angle-text');
    }
  });

  for (const { dx, dy, name, cls, s } of ext) {
    const L = 56;
    const [x1, y1, x2, y2] = s > 0 ? [cx + dx * R0, cy + dy * R0, cx + dx * L, cy + dy * L] : [cx - dx * L, cy - dy * L, cx - dx * (R0 + 1), cy - dy * (R0 + 1)];
    front += arrow(x1, y1, x2, y2, cls);
    const tx = cx + s * dx * (L + 12);
    const ty = cy + s * dy * (L + 12);
    const anchor = Math.abs(dx) > 0.5 ? (s * dx > 0 ? 'start' : 'end') : 'middle';
    front += text(tx, ty + (s * dy > 0 ? 10 : s * dy < 0 ? -2 : 4), name, `${cls}-text`, anchor);
  }

  // joint label in the widest free gap
  let best = -Math.PI * 0.75;
  let bestGap = -1;
  for (let k = 0; k < 24; k++) {
    const a = -Math.PI * 0.75 + (k * Math.PI) / 12; // starts up-left
    const gap = taken.length ? Math.min(...taken.map((t) => Math.abs(wrap(t - a)))) : Math.PI;
    if (gap > bestGap + 1e-6) [best, bestGap] = [a, gap];
  }
  front += `<circle class="f-joint" cx="${cx}" cy="${cy}" r="4.5"/>`;
  front += text(cx + Math.cos(best) * 21, cy + Math.sin(best) * 21 + 5, f.label, 'f-joint-label is-big');

  const svg = `<svg class="f-svg" viewBox="0 0 ${Wj} ${Hj}" role="img" aria-label="${esc(f.caption)}">${back}${front}</svg>`;
  return { svg, caption: f.caption };
}

// ───────────────────────── one bar ─────────────────────────

function barSvg(f) {
  const dx = f.b.x - f.a.x;
  const dy = f.b.y - f.a.y;
  const L = Math.hypot(dx, dy);
  const Wb = 380;
  const maxW = 200;
  const maxH = 130;
  let k = Math.min(Math.abs(dx) > 1e-9 ? maxW / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-9 ? maxH / Math.abs(dy) : Infinity);
  if (!Number.isFinite(k)) k = 40;
  const w = Math.abs(dx) * k;
  const h = Math.abs(dy) * k;
  const Hb = Math.ceil(h + 80);
  const x0 = (Wb - w) / 2;
  const yBase = 40 + h;
  // draw so that the bar always rises left to right or is flat; keep the real start/end labels
  const A = [dx >= 0 ? x0 : x0 + w, dy >= 0 ? yBase : yBase - h];
  const B = [dx >= 0 ? x0 + w : x0, dy >= 0 ? yBase - h : yBase];
  let s = '';
  if (Math.abs(dx) > 1e-9 && Math.abs(dy) > 1e-9) {
    const C = [B[0], A[1]]; // right-angle corner
    s += `<line class="f-ref" x1="${px(A[0])}" y1="${px(A[1])}" x2="${px(C[0])}" y2="${px(C[1])}"/><line class="f-ref" x1="${px(C[0])}" y1="${px(C[1])}" x2="${px(B[0])}" y2="${px(B[1])}"/>`;
    const q = 8;
    const sxq = C[0] > A[0] ? -q : q;
    const syq = B[1] < C[1] ? -q : q;
    s += `<path class="f-ref" d="M${px(C[0] + sxq)} ${px(C[1])}V${px(C[1] + syq)}H${px(C[0])}"/>`;
    s += text((A[0] + C[0]) / 2, C[1] + 16, `Δx = ${m(Math.abs(dx))}`, 'f-dim-text is-big');
    s += text(C[0] + (C[0] > A[0] ? 8 : -8), (C[1] + B[1]) / 2 + 4, `Δy = ${m(Math.abs(dy))}`, 'f-dim-text is-big', C[0] > A[0] ? 'start' : 'end');
    const a2 = Math.atan2(B[1] - A[1], B[0] - A[0]);
    const g = arc(A[0], A[1], 30, B[0] > A[0] ? 0 : Math.PI, a2, 'f-arc');
    const theta = `θ = ${degText((Math.atan2(Math.abs(dy), Math.abs(dx)) * 180) / Math.PI)}`;
    const bl0 = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1;
    const [tx, ty] = wedgeLabel(A[0], A[1], B[0] > A[0] ? 1 : -1, (B[0] - A[0]) / bl0, (B[1] - A[1]) / bl0, g.mid, theta, 30, 12.5, bl0 * 0.8);
    s += g.path + text(tx, ty, theta, 'f-angle-text is-big');
  }
  s += `<line class="f-member" x1="${px(A[0])}" y1="${px(A[1])}" x2="${px(B[0])}" y2="${px(B[1])}"/>`;
  const [mx, my] = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2];
  let [nx, ny] = [-(B[1] - A[1]), B[0] - A[0]];
  const nl = Math.hypot(nx, ny) || 1;
  [nx, ny] = [nx / nl, ny / nl];
  if (ny > 0) [nx, ny] = [-nx, -ny];
  const ang = (Math.atan2(B[1] - A[1], B[0] - A[0]) * 180) / Math.PI;
  s += text(mx + nx * 12, my + ny * 12, `L = ${m(L)}`, 'f-len-text is-big', 'middle', ang);
  // A is where the start joint is drawn, B the end joint; labels go outside the bar
  const bl = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1;
  const [ex, ey] = [(B[0] - A[0]) / bl, (B[1] - A[1]) / bl];
  for (const [p, lab, s0] of [
    [A, f.a.label, -1],
    [B, f.b.label, 1],
  ]) {
    s += `<circle class="f-joint" cx="${px(p[0])}" cy="${px(p[1])}" r="4"/>`;
    s += text(p[0] + s0 * ex * 16, p[1] + s0 * ey * 16 + 5, lab, 'f-joint-label is-big');
  }
  return { svg: `<svg class="f-svg f-svg--small" viewBox="0 0 ${Wb} ${Hb}" role="img" aria-label="${esc(f.caption || `Bar ${f.label}`)}">${s}</svg>`, caption: f.caption };
}

/** A diagram block → HTML. */
export function figureHtml(f) {
  const draw = { structure: structureSvg, joint: jointSvg, bar: barSvg, ...beamFigures, ...frameFigures, ...rcFigures }[f.kind];
  if (!draw) return '';
  const { svg, caption } = draw(f);
  return `<figure class="w-fig">${svg}${caption ? `<figcaption>${htmlLabel(caption)}</figcaption>` : ''}</figure>`;
}
