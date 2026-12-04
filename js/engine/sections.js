// Method of sections.
//
// A straight cut splits the truss into two parts. One part is kept as a free
// body, and the forces in the cut members (assumed tensile) are its unknowns.
// With three cut members, each force is found from one equation:
//   • moments about the point where the other two members' lines meet, or
//   • resolving perpendicular to the other two, when they are parallel.

import * as T from './tex.js';
import { fmt } from '../core/format.js';
import { structureFig } from './figures.js';

const EPS = 1e-9;
const sign = (v) => (v < 0 ? -1 : 1);
const cross = (ax, ay, bx, by) => ax * by - ay * bx;

/** Where segment p1→p2 meets segment a→b: params t (cut) and u (member), or null if parallel. */
function intersect(p1, p2, a, b) {
  const rx = p2.x - p1.x;
  const ry = p2.y - p1.y;
  const sx = b.x - a.x;
  const sy = b.y - a.y;
  const denom = cross(rx, ry, sx, sy);
  if (Math.abs(denom) < 1e-12) return null;
  const qx = a.x - p1.x;
  const qy = a.y - p1.y;
  const t = cross(qx, qy, sx, sy) / denom;
  const u = cross(qx, qy, rx, ry) / denom;
  return { t, u, x: p1.x + t * rx, y: p1.y + t * ry };
}

/** Intersection of two infinite lines (point + direction), or null if parallel. */
function lineMeet(p, u, q, v) {
  const denom = cross(u[0], u[1], v[0], v[1]);
  if (Math.abs(denom) < 1e-9) return null;
  const s = cross(q.x - p.x, q.y - p.y, v[0], v[1]) / denom;
  return { x: p.x + s * u[0], y: p.y + s * u[1] };
}

function components(t, skip) {
  const parent = new Map(t.joints.map((j) => [j.id, j.id]));
  const find = (id) => {
    while (parent.get(id) !== id) {
      parent.set(id, parent.get(parent.get(id)));
      id = parent.get(id);
    }
    return id;
  };
  for (const m of t.members) if (!skip.has(m.id)) parent.set(find(m.i), find(m.j));
  return find;
}

export function analyzeSection(analysis, cut, preferredSide = null) {
  const out = { ok: false, message: '', cutMembers: [], free: new Set(), side: null, blocks: [], results: [] };
  if (!analysis?.ok) {
    out.message = 'The truss has to solve before a section can be taken.';
    return out;
  }
  const t = analysis.truss;
  const p1 = { x: cut.x1, y: cut.y1 };
  const p2 = { x: cut.x2, y: cut.y2 };
  const len = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  if (len < 1e-9) {
    out.message = 'Drag a line across the truss to cut it.';
    return out;
  }

  // 1. Which members does the cut cross?
  const hits = [];
  for (const m of t.members) {
    const hit = intersect(p1, p2, m.a, m.b);
    if (!hit || hit.t < 0 || hit.t > 1) continue;
    if (hit.u <= 1e-6 || hit.u >= 1 - 1e-6) {
      if (hit.u > -1e-6 && hit.u < 1 + 1e-6) {
        const joint = hit.u < 0.5 ? m.a : m.b;
        out.message = `The cut passes exactly through joint ${joint.label}. Move it slightly so it crosses members only.`;
        return out;
      }
      continue;
    }
    hits.push({ member: m, point: { x: hit.x, y: hit.y }, t: hit.t });
  }
  hits.sort((p, q) => p.t - q.t);
  out.cutMembers = hits.map((h) => h.member.id);
  if (!hits.length) {
    out.message = "The line doesn't cross any member. Drag it right across the truss.";
    return out;
  }

  // 2. Split the joints into the two sides of the cut.
  const sideOf = (pt) => sign(cross(p2.x - p1.x, p2.y - p1.y, pt.x - p1.x, pt.y - p1.y));
  const find = components(t, new Set(out.cutMembers));
  const compSide = new Map();
  for (const h of hits) {
    for (const joint of [h.member.a, h.member.b]) {
      const root = find(joint.id);
      const s = sideOf(joint);
      if (compSide.has(root) && compSide.get(root) !== s) {
        out.message = "This cut doesn't split the truss into two separate parts. Make the line cross the whole truss.";
        return out;
      }
      compSide.set(root, s);
    }
  }
  const sideJoints = { 1: [], [-1]: [] };
  for (const j of t.joints) sideJoints[compSide.get(find(j.id)) ?? sideOf(j)].push(j);

  let side = preferredSide === 1 || preferredSide === -1 ? preferredSide : null;
  if (side === null) {
    const [a, b] = [sideJoints[1], sideJoints[-1]];
    if (a.length !== b.length) side = a.length < b.length ? 1 : -1;
    else side = Math.min(...a.map((j) => j.x)) <= Math.min(...b.map((j) => j.x)) ? 1 : -1;
  }
  out.side = side;
  out.free = new Set(sideJoints[side].map((j) => j.id));
  const freeLabels = sideJoints[side].map((j) => j.label);

  // 3. Unknowns: cut member forces acting on the free body, pulling away from it.
  const unknowns = hits.map((h) => {
    const m = h.member;
    const at = out.free.has(m.i) ? m.a : m.b;
    const u = at === m.a ? [m.c, m.s] : [-m.c, -m.s];
    return { member: m, at, u, point: h.point, sym: T.force(m.label), expected: analysis.members.get(m.id).N };
  });
  out.unknowns = unknowns;

  const blocks = out.blocks;
  blocks.push({
    t: 'p',
    text: `The cut crosses ${unknowns.map((k) => `$${k.sym}$`).join(', ')}. Keep the part with joint${freeLabels.length === 1 ? '' : 's'} ${freeLabels.join(', ')} as the free body. Each cut force is assumed to be tension, pulling away from the free body.`,
  });

  // The free body: kept part solid, the rest faint, the cut forces as arrows.
  const momentPoints = [];
  const freeMember = (m) => out.free.has(m.i) && out.free.has(m.j);
  blocks.push(
    structureFig(t, {
      jointShown: (j) => out.free.has(j.id),
      memberInfo: (m) => (freeMember(m) ? {} : { style: 'ghost' }),
      reactions: new Map(analysis.reactions.map((r) => [r.id, r.value])),
      cut: {
        line: { x1: cut.x1, y1: cut.y1, x2: cut.x2, y2: cut.y2 },
        forces: unknowns.map((k) => ({ x: k.point.x, y: k.point.y, ux: k.u[0], uy: k.u[1], label: `F_${k.member.label}` })),
        points: momentPoints,
      },
      caption: 'Free body for the section: cut forces drawn as tension; ○ = point that moments are taken about',
    }),
  );

  if (unknowns.length > 3) {
    out.message = `This cut crosses ${unknowns.length} members, but a free body only gives 3 equations. Cut through at most 3 members.`;
    blocks.push({ t: 'note', text: out.message });
    return out;
  }

  // Known external forces on the free body: loads and reactions.
  const externals = [];
  for (const j of sideJoints[side]) {
    const l = t.loadAt.get(j.id);
    if (l?.Fx) externals.push({ at: j, dir: 'x', value: l.Fx, sym: null });
    if (l?.Fy) externals.push({ at: j, dir: 'y', value: l.Fy, sym: null });
    for (const r of analysis.reactions) {
      if (r.node === j.id && r.value !== 0) externals.push({ at: j, dir: r.dir, value: r.value, sym: T.reaction(j.label, r.dir) });
    }
  }

  const armText = (k) => `(${fmt(Math.abs(k), 3)})`;

  function solveOne(k) {
    const others = unknowns.filter((o) => o !== k);
    let eq = null;

    if (others.length === 2) {
      const P = lineMeet(others[0].at, others[0].u, others[1].at, others[1].u);
      if (P) eq = momentEquation(k, P, others);
    }
    if (!eq) {
      const ref = others[0]?.u ?? [-k.u[1], k.u[0]];
      let n = [-ref[1], ref[0]];
      if (Math.abs(n[0]) < EPS) n = [0, 1];
      else if (Math.abs(n[1]) < EPS) n = [1, 0];
      eq = resolveEquation(k, n, others);
    }
    return eq;
  }

  function momentEquation(k, P, others) {
    const joint = t.joints.find((j) => Math.abs(j.x - P.x) < 1e-6 && Math.abs(j.y - P.y) < 1e-6);
    const pName = joint ? T.name(joint.label) : '\\mathrm{O}';
    // Clockwise moment about P of a force (fx, fy) applied at a point.
    const moment = (pt, fx, fy) => (pt.y - P.y) * fx - (pt.x - P.x) * fy;
    const coef = moment(k.at, k.u[0], k.u[1]);
    if (Math.abs(coef) < EPS) return null;

    const sym = [];
    const sub = [];
    let C = 0;
    for (const e of externals) {
      const arm = e.dir === 'x' ? e.at.y - P.y : -(e.at.x - P.x);
      if (Math.abs(arm) < EPS) continue;
      const c = arm * e.value;
      C += c;
      if (e.sym) {
        sym.push({ sign: sign(arm), body: e.sym + armText(arm) });
        sub.push({ sign: sign(arm), body: T.paren(e.value) + armText(arm) });
      } else {
        sym.push({ sign: sign(c), body: T.num(Math.abs(e.value)) + armText(arm) });
        sub.push({ sign: sign(c), body: T.num(Math.abs(e.value)) + armText(arm) });
      }
    }
    const kTerm = { sign: sign(coef), body: k.sym + armText(coef) };
    sym.push(kTerm);
    sub.push(kTerm);

    const where = joint
      ? `joint ${joint.label}`
      : `O = (${fmt(P.x)}, ${fmt(P.y)})`;
    if (!momentPoints.some((q) => Math.abs(q.x - P.x) < 1e-6 && Math.abs(q.y - P.y) < 1e-6)) {
      momentPoints.push({ x: P.x, y: P.y, label: joint ? '' : 'O' });
    }
    const inclined = Math.abs(k.u[0]) > EPS && Math.abs(k.u[1]) > EPS;
    return {
      intro: `Take moments about ${where}, where $${others[0].sym}$ and $${others[1].sym}$ meet, so they drop out${inclined ? `. The lever arm of $${k.sym}$ is its perpendicular distance from ${joint ? joint.label : 'O'}` : ''}:`,
      title: `\\circlearrowright\\;\\Sigma M_{${pName}} = 0`,
      sym,
      sub,
      coef,
      C,
    };
  }

  function resolveEquation(k, n, others) {
    const coef = k.u[0] * n[0] + k.u[1] * n[1];
    if (Math.abs(coef) < EPS) return null;
    const axis = n[0] === 0 ? 'y' : n[1] === 0 ? 'x' : null;
    const trigFor = (u) => {
      if (!axis) return { num: fmt(Math.abs(u[0] * n[0] + u[1] * n[1]), 4), tex: '' };
      const theta = (Math.atan2(Math.abs(u[1]), Math.abs(u[0])) * 180) / Math.PI;
      if (axis === 'x') return theta < 1e-7 ? null : { tex: `\\cos ${T.deg(theta)}` };
      return Math.abs(theta - 90) < 1e-7 ? null : { tex: `\\sin ${T.deg(theta)}` };
    };

    const sym = [];
    const sub = [];
    let C = 0;
    for (const e of externals) {
      const comp = e.dir === 'x' ? n[0] : n[1];
      if (Math.abs(comp) < EPS) continue;
      const c = comp * e.value;
      C += c;
      const body = (v) => (axis ? v : `${fmt(Math.abs(comp), 4)}\\,${v}`);
      if (e.sym) {
        sym.push({ sign: sign(comp), body: body(e.sym) });
        sub.push({ sign: sign(comp), body: body(T.paren(e.value)) });
      } else {
        sym.push({ sign: sign(c), body: body(T.num(Math.abs(e.value))) });
        sub.push({ sign: sign(c), body: body(T.num(Math.abs(e.value))) });
      }
    }
    const trig = trigFor(k.u);
    const kSym = { sign: sign(coef), body: k.sym + (trig?.tex ?? '') };
    sym.push(kSym);
    sub.push(T.coefTerm(coef, k.sym));

    const title = axis === 'y' ? '\\uparrow\\;\\Sigma F_y = 0' : axis === 'x' ? '\\rightarrow\\;\\Sigma F_x = 0' : '\\Sigma F_{\\perp} = 0';
    const intro =
      others.length === 2
        ? `$${others[0].sym}$ and $${others[1].sym}$ are parallel, so resolve ${axis === 'y' ? 'vertically' : axis === 'x' ? 'horizontally' : 'perpendicular to them'}:`
        : others.length === 1
          ? `Resolve perpendicular to $${others[0].sym}$, so it drops out:`
          : `Resolve along $${k.sym}$:`;
    return { intro, title, sym, sub, coef, C };
  }

  let allOk = true;
  for (const k of unknowns) {
    const eq = solveOne(k);
    if (!eq) {
      allOk = false;
      blocks.push({ t: 'note', text: `$${k.sym}$ can't be isolated with one equation here: the other cut members meet on its line. Try a different cut.` });
      continue;
    }
    const value = -eq.C / eq.coef;
    blocks.push({ t: 'p', text: eq.intro });
    const l1 = T.sum(eq.sym);
    const l2 = T.sum(eq.sub);
    blocks.push({ t: 'eq', tex: `${eq.title}:\\quad ${l1} = 0` });
    if (l2 !== l1) blocks.push({ t: 'eq', tex: `${l2} = 0` });
    if (Math.abs(Math.abs(eq.coef) - 1) > 1e-9) {
      blocks.push({ t: 'eq', tex: `${fmt(Math.abs(eq.coef), 4)}\\,${k.sym} = ${T.num(eq.coef > 0 ? -eq.C : eq.C)}` });
    }
    const match = Math.abs(value - k.expected) <= Math.max(1e-6, 1e-6 * Math.abs(k.expected));
    blocks.push({ t: 'result', tex: `\\Rightarrow\\; ${k.sym} = ${T.kN(value)}\\;${T.nature(value, t.tol)}` });
    blocks.push({
      t: 'check',
      tex: `\\text{Method of joints: } ${T.kN(k.expected)}${match ? T.CHECK : '\\;\\times'}`,
    });
    out.results.push({ member: k.member.id, value, expected: k.expected, match });
    if (!match) allOk = false;
  }

  out.ok = allOk;
  if (!allOk && !out.message) out.message = 'Part of this section could not be solved on its own.';
  return out;
}
