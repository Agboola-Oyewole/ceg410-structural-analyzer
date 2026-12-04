// Draws the frame figures described in js/engine/frame-working.js as SVG:
// the structure with loads and dimensions, the unknowns (θ, Δ), reactions,
// the shear force and bending moment diagrams (BMD on the tension side) and
// the deflected shape. Pure strings, no DOM access.

import { esc, fmt } from '../core/format.js';

const px = (n) => Math.round(n * 10) / 10;
const W = 520;

function label(s) {
  return esc(String(s)).replace(/([A-Za-zθΔ])_([A-Za-z0-9]+)/g, (_, a, b) => `${a}<tspan class="f-sub" dy="3">${b}</tspan><tspan dy="-3">​</tspan>`);
}
function text(x, y, str, cls, anchor = 'middle', rotate = 0) {
  const r = rotate ? ` transform="rotate(${rotate} ${px(x)} ${px(y)})"` : '';
  return `<text class="${cls}" x="${px(x)}" y="${px(y)}" text-anchor="${anchor}"${r}>${label(str)}</text>`;
}
/** Text kept inside the figure (rough width: 6.2 px a character). */
function fitText(x, y, str, cls, anchor = 'middle') {
  const w = String(str).replace(/_/g, '').length * 6.2;
  const left = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2;
  const shift = Math.max(0, 6 - left) - Math.max(0, left + w - (W - 6));
  return text(x + shift, y, str, cls, anchor);
}
function arrow(x1, y1, x2, y2, cls, head = 8) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const w = head * 0.5;
  const bx = x2 - head * Math.cos(a);
  const by = y2 - head * Math.sin(a);
  const [nx, ny] = [-Math.sin(a) * w, Math.cos(a) * w];
  return `<g class="${cls}"><line x1="${px(x1)}" y1="${px(y1)}" x2="${px(bx)}" y2="${px(by)}"/><path d="M${px(x2)} ${px(y2)}L${px(bx + nx)} ${px(by + ny)}L${px(bx - nx)} ${px(by - ny)}Z"/></g>`;
}
/** Curved arrow round (cx, cy), clockwise or not, with the gap at angle `gap` (screen radians). */
function turnArrow(cx, cy, r, cw, cls, gap = Math.PI / 2) {
  const span = Math.PI * 1.5;
  const a1 = gap + (Math.PI * 2 - span) / 2;
  const a2 = a1 + span;
  const [s, e] = cw ? [a1, a2] : [a2, a1];
  const p = (a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  const [x1, y1] = p(s);
  const [x2, y2] = p(e);
  const tang = cw ? e + Math.PI / 2 : e - Math.PI / 2;
  const h = 7;
  const [bx, by] = [x2 - h * Math.cos(tang), y2 - h * Math.sin(tang)];
  const [nx, ny] = [-Math.sin(tang) * 3.5, Math.cos(tang) * 3.5];
  return `<g class="${cls}"><path class="f-turn" d="M${px(x1)} ${px(y1)}A${r} ${r} 0 1 ${cw ? 1 : 0} ${px(x2)} ${px(y2)}"/><path d="M${px(x2)} ${px(y2)}L${px(bx + nx)} ${px(by + ny)}L${px(bx - nx)} ${px(by - ny)}Z"/></g>`;
}
function dimH(x1, x2, y, str) {
  const t = (x) => `<path class="f-dim" d="M${px(x - 3)} ${px(y + 3)}L${px(x + 3)} ${px(y - 3)}"/>`;
  return `<line class="f-dim" x1="${px(x1)}" y1="${px(y)}" x2="${px(x2)}" y2="${px(y)}"/>${t(x1)}${t(x2)}${text((x1 + x2) / 2, y - 4, str, 'f-dim-text')}`;
}
function dimV(y1, y2, x, str) {
  const t = (y) => `<path class="f-dim" d="M${px(x - 3)} ${px(y + 3)}L${px(x + 3)} ${px(y - 3)}"/>`;
  return `<line class="f-dim" x1="${px(x)}" y1="${px(y1)}" x2="${px(x)}" y2="${px(y2)}"/>${t(y1)}${t(y2)}${text(x - 5, (y1 + y2) / 2, str, 'f-dim-text', 'middle', -90)}`;
}

const ROT = { down: 0, up: 180, left: 90, right: -90 };

/** Support glyph with the ground on side `side` of the joint (down, up, left, right). */
export function supportGlyph(type, x, y, side = 'down', cls = '') {
  const hatch = (yy, x0 = -13, x1 = 13) => {
    let d = '';
    for (let k = x0; k <= x1; k += 5) d += `M${k} ${yy}l-4 5`;
    return `<path class="f-hatch" d="${d}"/>`;
  };
  let body;
  if (type === 'fixed') body = `<path class="f-ground" d="M-16 0H16"/>${hatch(0, -14, 16)}`;
  else if (type === 'pin') body = `<path class="f-support" d="M0 0L-9 15H9Z"/><path class="f-ground" d="M-13 15H13"/>${hatch(15)}`;
  else body = `<path class="f-support" d="M0 0L-9 12H9Z"/><circle class="f-support" cx="-5" cy="15.5" r="3"/><circle class="f-support" cx="5" cy="15.5" r="3"/><path class="f-ground" d="M-13 19H13"/>${hatch(19)}`;
  return `<g class="f-support-g ${cls}" transform="translate(${px(x)} ${px(y)}) rotate(${ROT[side]})">${body}</g>`;
}

/** Which side of a support joint the ground goes: away from its members. */
export function supportSide(type, joint, members) {
  const at = members.filter((m) => sameP(m.i, joint) || sameP(m.j, joint));
  const dirs = at.map((m) => {
    const other = sameP(m.i, joint) ? m.j : m.i;
    return [other[0] - joint[0], other[1] - joint[1]];
  });
  const up = dirs.some((d) => d[1] > 1e-9);
  const down = dirs.some((d) => d[1] < -1e-9);
  if (up || !dirs.length) return 'down';
  if (down) return 'up';
  if (type !== 'fixed') return 'down';
  const right = dirs.some((d) => d[0] > 0);
  return right ? 'left' : 'right';
}
const sameP = (p, q) => Math.abs(p[0] - q[0]) < 1e-9 && Math.abs(p[1] - q[1]) < 1e-9;

/** Screen layout of a frame inside a figure of width W. */
function layout(f, { top, bottom, left = 70, right = 70, maxH = 300 }) {
  const xs = f.joints.map((j) => j.x);
  const ys = f.joints.map((j) => j.y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const [spanX, spanY] = [maxX - minX, maxY - minY];
  const availW = W - left - right;
  let k;
  if (spanX < 1e-9 && spanY < 1e-9) k = 40;
  else if (spanY < 1e-9) k = availW / spanX;
  else if (spanX < 1e-9) k = maxH / spanY;
  else k = Math.min(availW / spanX, maxH / spanY);
  const ox = left + (availW - spanX * k) / 2;
  const sx = (x) => ox + (x - minX) * k;
  const sy = (y) => top + (maxY - y) * k;
  return { sx, sy, k, minX, maxX, minY, maxY, H: top + spanY * k + bottom, ox };
}

/** Best free direction round a joint for its label (screen unit vector). */
function freeDir(p, f, extra = []) {
  const used = [...extra];
  for (const m of f.members) {
    const atI = sameP(m.i, p);
    if (!atI && !sameP(m.j, p)) continue;
    const o = atI ? m.j : m.i;
    used.push(Math.atan2(-(o[1] - p[1]), o[0] - p[0]));
  }
  const cands = [-3, -1, 1, 3, -2, 2, 0, 4].map((q) => (q * Math.PI) / 4);
  let best = cands[0];
  let score = -1;
  for (const c of cands) {
    const s = used.length ? Math.min(...used.map((u) => Math.abs(Math.atan2(Math.sin(c - u), Math.cos(c - u))))) : Math.PI;
    if (s > score + 1e-6) [best, score] = [c, s];
  }
  return [Math.cos(best), Math.sin(best)];
}

// ───────────────────────── the frame ─────────────────────────

function frameSvg(f) {
  const hasLoads = f.jloads.length || f.mloads.length;
  const diag = f.diagram;
  const top = hasLoads ? 84 : diag || f.dof ? 60 : 42;
  const bottom = 46 + (f.dims ? 40 : 0) + (f.reactions ? 70 : 0);
  const L = layout(f, { top, bottom, left: f.dims ? 84 : 74, right: 74 });
  const { sx, sy } = L;
  const S = (p) => [sx(p[0]), sy(p[1])];
  const scr = (v) => [v[0], -v[1]]; // world direction → screen direction
  let back = '';
  let mid = '';
  let front = '';
  const faint = !!(diag || f.deflected);

  // members
  for (const m of f.members) {
    const [a, b] = [S(m.i), S(m.j)];
    mid += `<line class="f-member${faint ? ' f-ghost' : ''}" x1="${px(a[0])}" y1="${px(a[1])}" x2="${px(b[0])}" y2="${px(b[1])}"/>`;
    if (f.dims && f.members.some((q) => q.k !== 1)) {
      const mp = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const tag = m.k === 1 ? 'I' : `${fmt(m.k, 3)}I`;
      front += m.horizontal ? text(mp[0], mp[1] + 16, tag, 'f-len-text') : text(mp[0] + 8, mp[1] + 4, tag, 'f-len-text', 'start');
    }
  }

  // supports
  for (const s of f.supports) {
    const side = supportSide(s.type, [s.x, s.y], f.members);
    front += supportGlyph(s.type, sx(s.x), sy(s.y), side, faint ? 'is-faint' : '');
    if (Math.abs(s.settle) > 1e-12 && !faint) front += text(sx(s.x) + 18, sy(s.y) + 30, `Δ = ${fmt(s.settle * 1000, 2)} mm ${s.settle > 0 ? '↓' : '↑'}`, 'f-load-text', 'start');
    if (Math.abs(s.rotate ?? 0) > 1e-12 && !faint) front += text(sx(s.x) + 18, sy(s.y) + (Math.abs(s.settle) > 1e-12 ? 44 : 30), `θ = ${fmt(s.rotate, 4)} rad ${s.rotate > 0 ? '↻' : '↺'}`, 'f-load-text', 'start');
  }

  // member loads, on the + side of the member (above beams, left of columns)
  const wMax = Math.max(1e-9, ...f.mloads.filter((q) => q.type === 'udl').flatMap((q) => [Math.abs(q.w1), Math.abs(q.w2)]));
  for (const q of f.mloads) {
    const n = scr(q.yp);
    const d = scr(q.dir);
    const at = (s) => [sx(q.at[0] + q.dir[0] * s), sy(q.at[1] + q.dir[1] * s)];
    const off = (p, h) => [p[0] + n[0] * h, p[1] + n[1] * h];
    if (q.type === 'point') {
      const p = at(q.a);
      const [t, h] = [off(p, 54), off(p, 5)];
      front += q.P >= 0 ? arrow(t[0], t[1], h[0], h[1], 'f-load') : arrow(h[0], h[1], t[0], t[1], 'f-load');
      const lp = off(p, 62);
      front += text(lp[0] + (n[0] ? n[0] * 4 : 0), lp[1] + (n[1] ? 0 : 4), `${fmt(Math.abs(q.P), 2)} kN`, 'f-load-text', n[0] < 0 ? 'end' : 'middle');
    } else {
      const hgt = (w) => 12 + (26 * Math.abs(w)) / wMax;
      const w = (s) => q.w1 + ((q.w2 - q.w1) * (s - q.x1)) / (q.x2 - q.x1 || 1);
      const p1 = at(q.x1);
      const p2 = at(q.x2);
      const t1 = off(p1, 5 + hgt(q.w1));
      const t2 = off(p2, 5 + hgt(q.w2));
      const b1 = off(p1, 5);
      const b2 = off(p2, 5);
      mid += `<path class="f-udl-band" d="M${px(b1[0])} ${px(b1[1])}L${px(t1[0])} ${px(t1[1])}L${px(t2[0])} ${px(t2[1])}L${px(b2[0])} ${px(b2[1])}Z"/>`;
      const len = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      const nA = Math.max(2, Math.round(len / 22));
      for (let i = 0; i <= nA; i++) {
        const s = q.x1 + ((q.x2 - q.x1) * i) / nA;
        const hh = hgt(w(s));
        if (hh < 12) continue;
        const p = at(s);
        const [t, h] = [off(p, 5 + hh), off(p, 6)];
        mid += w(s) >= 0 ? arrow(t[0], t[1], h[0], h[1], 'f-load f-load--thin', 6) : arrow(h[0], h[1], t[0], t[1], 'f-load f-load--thin', 6);
      }
      const str = Math.abs(q.w1 - q.w2) < 1e-9 ? `${fmt(Math.abs(q.w1), 2)} kN/m` : `${fmt(q.w1, 2)} → ${fmt(q.w2, 2)} kN/m`;
      const midP = off([(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2], 5 + Math.max(hgt(q.w1), hgt(q.w2)) + 8);
      front += n[0] ? text(midP[0], midP[1] + 4, str, 'f-load-text', 'end') : text(midP[0], midP[1], str, 'f-load-text');
      void d;
    }
  }

  // joint loads
  for (const l of f.jloads) {
    const [x, y] = [sx(l.x), sy(l.y)];
    if (Math.abs(l.Fx) > 1e-9) {
      const s = Math.sign(l.Fx);
      front += arrow(x - s * 56, y, x - s * 7, y, 'f-load');
      front += text(x - s * 60, y - 6, `${fmt(Math.abs(l.Fx), 2)} kN`, 'f-load-text', s > 0 ? 'end' : 'start');
    }
    if (Math.abs(l.Fy) > 1e-9) {
      const s = Math.sign(l.Fy); // + up
      front += arrow(x, y + s * 56, x, y + s * 7, 'f-load');
      front += text(x + 6, y + s * 50 + (s < 0 ? 0 : 10), `${fmt(Math.abs(l.Fy), 2)} kN`, 'f-load-text', 'start');
    }
    if (Math.abs(l.M) > 1e-9) {
      front += turnArrow(x, y, 18, l.M > 0, 'f-load');
      front += text(x + 22, y - 18, `${fmt(Math.abs(l.M), 2)} kN·m`, 'f-load-text', 'start');
    }
  }

  // diagrams
  if (diag) {
    const all = diag.members.flatMap((m) => m.pts.map((p) => Math.abs(p[1])));
    const vmax = Math.max(1e-9, ...all);
    const amp = 44 / vmax;
    const cls = diag.what === 'V' ? 'f-diag--v' : 'f-diag--m';
    const sign = diag.what === 'M' ? -1 : 1; // M on the tension side (−yp for sagging)
    const placed = [];
    for (const m of diag.members) {
      const n = scr(m.yp).map((v) => v * sign);
      const base = (s) => [sx(m.at[0] + m.dir[0] * s), sy(m.at[1] + m.dir[1] * s)];
      const pt = (s, v) => {
        const b = base(s);
        return [b[0] + n[0] * v * amp, b[1] + n[1] * v * amp];
      };
      // split into runs of one sign
      const runs = [];
      let run = null;
      const pts = m.pts;
      for (let i = 0; i < pts.length; i++) {
        const [s, v] = pts[i];
        const sg = Math.abs(v) < 1e-9 ? 0 : Math.sign(v);
        if (!run) {
          run = { sg, pts: [[s, v]] };
          continue;
        }
        if (sg && run.sg && sg !== run.sg) {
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
        const a0 = base(r.pts[0][0]);
        const a1 = base(r.pts.at(-1)[0]);
        const poly = r.pts.map(([s, v]) => pt(s, v));
        mid += `<path class="f-diag-fill ${cls} ${r.sg >= 0 ? 'is-pos' : 'is-neg'}" d="M${px(a0[0])} ${px(a0[1])}L${poly.map((p) => `${px(p[0])} ${px(p[1])}`).join('L')}L${px(a1[0])} ${px(a1[1])}Z"/>`;
      }
      mid += `<path class="f-diag-line ${cls}" d="M${m.pts.map(([s, v]) => pt(s, v)).map((p) => `${px(p[0])} ${px(p[1])}`).join('L')}"/>`;
      // values
      for (const mk of m.marks) {
        if (Math.abs(mk.v) < 5e-3 && !mk.peak) continue;
        const p = pt(mk.s, mk.v);
        const out = Math.sign(mk.v || 1);
        const along = scr(m.dir);
        const inset = mk.end === 'i' ? 1 : mk.end === 'j' ? -1 : 0;
        const q = [p[0] + n[0] * out * 9 + along[0] * inset * 8, p[1] + n[1] * out * 9 + along[1] * inset * 8 + 4];
        const str = fmt(mk.v, 2);
        const w = str.length * 6.2;
        const anchor = Math.abs(n[0] * out) > 0.5 ? (n[0] * out > 0 ? 'start' : 'end') : 'middle';
        const left = anchor === 'start' ? q[0] : anchor === 'end' ? q[0] - w : q[0] - w / 2;
        if (placed.some((b) => left < b.r + 2 && left + w > b.l - 2 && Math.abs(b.y - q[1]) < 12)) continue;
        placed.push({ l: left, r: left + w, y: q[1] });
        if (mk.peak) front += `<circle class="f-diag-dot ${cls}" cx="${px(p[0])}" cy="${px(p[1])}" r="2.8"/>`;
        front += text(q[0], q[1], str, `f-diag-value ${cls}`, anchor);
      }
    }
  }

  // deflected shape
  if (f.deflected) {
    const dmax = Math.max(1e-12, ...f.deflected.members.flatMap((m) => m.pts.map((p) => Math.hypot(p.d[0], p.d[1]))));
    const size = Math.max((L.maxX - L.minX) * L.k, (L.maxY - L.minY) * L.k, 120);
    const amp = (0.08 * size) / dmax;
    for (const m of f.deflected.members) {
      const pts = m.pts.map(({ p, d }) => [sx(p[0]) + d[0] * amp, sy(p[1]) - d[1] * amp]);
      mid += `<path class="f-defl" d="M${pts.map((p) => `${px(p[0])} ${px(p[1])}`).join('L')}"/>`;
    }
  }

  // DOF markers
  if (f.dof) {
    for (const d of f.dof) {
      const [x, y] = [sx(d.x), sy(d.y)];
      if (d.kind === 'theta') {
        front += turnArrow(x, y, 15, true, 'f-dof', Math.PI / 2);
        front += text(x, y - 24, d.label, 'f-dof-text is-big');
      } else if (d.kind === 'fixed') {
        front += text(x + 22, y + 14, d.label, 'f-dof-text is-fixed', 'start');
      } else if (d.dir === 'h') {
        front += arrow(x - 70, y - 36, x - 22, y - 36, 'f-dof');
        front += text(x - 46, y - 42, d.label, 'f-dof-text is-big');
      } else {
        front += arrow(x + 22, y - 62, x + 22, y - 16, 'f-dof');
        front += text(x + 28, y - 40, d.label, 'f-dof-text is-big', 'start');
      }
    }
  }

  // reactions
  if (f.reactions) {
    for (const r of f.reactions) {
      const [x, y] = [sx(r.x), sy(r.y)];
      if (Math.abs(r.value) < 1e-9) continue;
      const right = x > W / 2;
      if (r.kind === 'H') {
        const s = Math.sign(r.value);
        front += arrow(x - s * 58, y + 30, x - s * 10, y + 30, 'f-reaction');
        front += fitText(x - s * 34, y + 46, `H_${r.label} = ${fmt(Math.abs(r.value), 2)} kN`, 'f-reaction-text', 'middle');
      } else if (r.kind === 'V') {
        const s = Math.sign(r.value);
        front += s > 0 ? arrow(x, y + 96, x, y + 52, 'f-reaction') : arrow(x, y + 52, x, y + 96, 'f-reaction');
        front += fitText(x + (right ? -6 : 6), y + 92, `V_${r.label} = ${fmt(Math.abs(r.value), 2)} kN`, 'f-reaction-text', right ? 'end' : 'start');
      } else {
        front += turnArrow(x, y, 22, r.value > 0, 'f-reaction', Math.PI / 2);
        front += fitText(x + (right ? -26 : 26), y - 18, `M_${r.label} = ${fmt(Math.abs(r.value), 2)} kN·m`, 'f-reaction-text', right ? 'end' : 'start');
      }
    }
  }

  // joints and labels
  for (const j of f.joints) {
    const [x, y] = [sx(j.x), sy(j.y)];
    front += `<circle class="f-joint${faint ? ' is-faint' : ''}" cx="${px(x)}" cy="${px(y)}" r="3.2"/>`;
    const extra = [];
    const s = f.supports.find((q) => Math.abs(q.x - j.x) < 1e-9 && Math.abs(q.y - j.y) < 1e-9);
    if (s) {
      const side = supportSide(s.type, [s.x, s.y], f.members);
      extra.push({ down: Math.PI / 2, up: -Math.PI / 2, left: Math.PI, right: 0 }[side]);
    }
    if (f.jloads.some((l) => Math.abs(l.x - j.x) < 1e-9 && Math.abs(l.y - j.y) < 1e-9 && Math.abs(l.Fx) > 1e-9)) extra.push(Math.PI);
    if (f.jloads.some((l) => Math.abs(l.x - j.x) < 1e-9 && Math.abs(l.y - j.y) < 1e-9 && Math.abs(l.Fy) > 1e-9)) extra.push(-Math.PI / 2);
    if (f.dof?.some((d) => d.kind === 'theta' && d.x === j.x && d.y === j.y)) extra.push(-Math.PI / 2);
    if (f.dof?.some((d) => d.kind === 'delta' && d.dir === 'h' && d.x === j.x && d.y === j.y)) extra.push(Math.PI);
    const [dx, dy] = freeDir([j.x, j.y], f, extra);
    const r = s ? 19 : 14;
    const lift = s && dy > -0.3 ? -7 : 0;
    front += text(x + dx * r, y + dy * r + 4.5 + lift, j.label, 'f-joint-label', dx > 0.3 ? 'start' : dx < -0.3 ? 'end' : 'middle');
  }

  // dimensions
  let H = L.H;
  if (f.dims) {
    const xs = [...new Set(f.joints.map((j) => Math.round(j.x * 1e6) / 1e6))].sort((a, b) => a - b);
    const ys = [...new Set(f.joints.map((j) => Math.round(j.y * 1e6) / 1e6))].sort((a, b) => a - b);
    const yd = sy(L.minY) + 46;
    if (xs.length > 1) {
      for (const x of xs) back += `<line class="f-ext" x1="${px(sx(x))}" y1="${px(yd - 10)}" x2="${px(sx(x))}" y2="${px(yd + 4)}"/>`;
      for (let i = 1; i < xs.length; i++) back += dimH(sx(xs[i - 1]), sx(xs[i]), yd, `${fmt(xs[i] - xs[i - 1], 3)} m`);
    }
    if (ys.length > 1) {
      const xd = sx(L.maxX) + 50;
      for (const y of ys) back += `<line class="f-ext" x1="${px(xd - 10)}" y1="${px(sy(y))}" x2="${px(xd + 4)}" y2="${px(sy(y))}"/>`;
      for (let i = 1; i < ys.length; i++) back += dimV(sy(ys[i]), sy(ys[i - 1]), xd, `${fmt(ys[i] - ys[i - 1], 3)} m`);
    }
  }
  H = Math.ceil(H);
  return { svg: `<svg class="f-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(f.caption || 'Frame')}">${back}${mid}${front}</svg>`, caption: f.caption };
}

export const frameFigures = { frame: frameSvg };
