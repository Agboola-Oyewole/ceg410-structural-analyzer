// Continuous beams and frames by the slope-deflection method.
//
// Model: joints and members (as on the truss page), supports (pin, roller,
// fixed, with an optional settlement; a fixed one may also be given a
// rotation, as when a wall turns), joint loads (Fx, Fy, M) and member
// loads (point or distributed, perpendicular to the member).
//
// Members are horizontal or vertical and don't change length, so:
//   • every joint that isn't fixed has an unknown rotation θ;
//   • joints tied together by beams sway sideways together (one Δ per level),
//     and joints tied by columns move up and down together;
//   • an overhang (a member with a free end) is found by statics.
//
// Signs (as in the lecture method):
//   • end moments M_ij and rotations θ are clockwise positive;
//   • chord rotation ψ is clockwise positive: ψ = Δ/L;
//   • M_ij = M^F_ij + (2EI/L)(2θ_i + θ_j − 3ψ);
//   • member loads: + acts downward on a beam, to the right on a column;
//   • joint loads: Fx + right, Fy + up, M + clockwise; settlement + down;
//   • sway Δ + to the right; vertical movement Δ + down.
// Each member is read from its left end (beams) or bottom end (columns):
// local x along it, the shear V and the moment M (sagging +) as on a beam.

import * as M from './model.js';
import { solve, SingularMatrixError } from './linalg.js';
import { poly, rootsIn } from './beam.js';
import { wrongPageMessage } from './file-kind.js';

export const FRAME_SUPPORTS = Object.freeze({
  pin: { label: 'Pin', reactions: ['H', 'V'], description: 'Stops movement both ways; free to rotate' },
  roller: { label: 'Roller', reactions: ['V'], description: 'Stops vertical movement only' },
  fixed: { label: 'Fixed', reactions: ['H', 'V', 'M'], description: 'Stops movement and rotation' },
});

const TOL = 1e-9;
const round6 = (v) => Math.round(v * 1e6) / 1e6 || 0;

// ───────────────────────── model ─────────────────────────

export function createFrame(title = 'Untitled frame') {
  return {
    app: M.APP_ID,
    kind: 'frame',
    version: 1,
    meta: { title },
    units: { force: 'kN', length: 'm' },
    E: 200e6, // kN/m²
    I: 100e-6, // m⁴: the reference I; each member is k × I
    joints: [],
    members: [],
    supports: [],
    loads: [],
    memberLoads: [],
  };
}

function nextId(list, prefix) {
  let max = 0;
  for (const item of list) {
    const m = /(\d+)$/.exec(item.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}${max + 1}`;
}

export const memberLoadById = (model, id) => model.memberLoads.find((l) => l.id === id) ?? null;
export const supportAt = (model, jointId) => model.supports.find((s) => s.node === jointId) ?? null;
export const jointLoadAt = (model, jointId) => model.loads.find((l) => l.node === jointId) ?? null;

export function addMember(model, i, j, props = {}) {
  if (i === j) throw new M.ModelError('A member must connect two different joints.');
  const a = M.jointById(model, i);
  const b = M.jointById(model, j);
  if (!a || !b) throw new M.ModelError('That joint no longer exists.');
  if (model.members.some((m) => (m.i === i && m.j === j) || (m.i === j && m.j === i))) throw new M.ModelError(`Member ${a.label}${b.label} already exists.`);
  const k = props.k ?? 1;
  if (!(k > 0)) throw new M.ModelError('I must be greater than zero.');
  const member = { id: nextId(model.members, 'm'), i, j, k };
  model.members.push(member);
  return member;
}

export function setMemberK(model, id, k) {
  const m = M.memberById(model, id);
  if (!m) throw new M.ModelError('That member no longer exists.');
  if (!(k > 0)) throw new M.ModelError('I must be greater than zero.');
  m.k = k;
}

export function removeJoint(model, id) {
  const gone = new Set(model.members.filter((m) => m.i === id || m.j === id).map((m) => m.id));
  model.joints = model.joints.filter((j) => j.id !== id);
  model.members = model.members.filter((m) => !gone.has(m.id));
  model.memberLoads = model.memberLoads.filter((l) => !gone.has(l.member));
  model.supports = model.supports.filter((s) => s.node !== id);
  model.loads = model.loads.filter((l) => l.node !== id);
}

/** Move a joint; loads on its members are kept on the (new) member length. */
export function moveJoint(model, id, x, y) {
  M.moveJoint(model, id, x, y);
  for (const m of model.members.filter((q) => q.i === id || q.j === id)) {
    const L = memberLength(model, m);
    for (const l of model.memberLoads.filter((q) => q.member === m.id)) {
      if (l.type === 'point') l.a = Math.min(l.a, round6(L));
      else {
        l.x2 = Math.min(l.x2, round6(L));
        l.x1 = Math.min(l.x1, Math.max(0, l.x2 - 0.1));
      }
    }
  }
}

/** A member's ends in reading order (left → right, bottom → top) and its length. */
export function memberAxis(model, m) {
  const a = M.jointById(model, m.i);
  const b = M.jointById(model, m.j);
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const horizontal = Math.abs(dy) < TOL;
  const vertical = Math.abs(dx) < TOL;
  const flip = horizontal ? dx < 0 : vertical ? dy < 0 : false;
  const [p, q] = flip ? [b, a] : [a, b];
  const L = Math.hypot(dx, dy);
  const dir = [(q.x - p.x) / (L || 1), (q.y - p.y) / (L || 1)];
  return { start: p, end: q, L, dir, yp: [-dir[1], dir[0]], horizontal, vertical };
}

export function removeMember(model, id) {
  model.members = model.members.filter((m) => m.id !== id);
  model.memberLoads = model.memberLoads.filter((l) => l.member !== id);
}

/** Set (or with "none", remove) the support at a joint. Settlement in m, + down; rotation (fixed only) in rad, + clockwise. */
export function setSupport(model, jointId, type, settle, rotate) {
  if (!M.jointById(model, jointId)) throw new M.ModelError('That joint no longer exists.');
  if (type == null || type === 'none') {
    model.supports = model.supports.filter((s) => s.node !== jointId);
    return null;
  }
  if (!FRAME_SUPPORTS[type]) throw new M.ModelError(`Unknown support type "${type}".`);
  const existing = supportAt(model, jointId);
  if (existing) {
    existing.type = type;
    if (settle !== undefined) existing.settle = settle;
    if (rotate !== undefined) existing.rotate = rotate;
    if (type !== 'fixed') delete existing.rotate;
    return existing;
  }
  const s = { id: nextId(model.supports, 's'), node: jointId, type, settle: settle ?? 0 };
  if (type === 'fixed' && rotate) s.rotate = rotate;
  model.supports.push(s);
  return s;
}

/** Joint load: Fx (+ right), Fy (+ up), M (+ clockwise). All zero removes it. */
export function setJointLoad(model, jointId, Fx, Fy, Mz) {
  if (!M.jointById(model, jointId)) throw new M.ModelError('That joint no longer exists.');
  for (const v of [Fx, Fy, Mz ?? 0]) if (!Number.isFinite(v)) throw new M.ModelError('Enter a valid number.');
  const existing = jointLoadAt(model, jointId);
  Mz ??= existing?.M ?? 0;
  [Fx, Fy, Mz] = [round6(Fx), round6(Fy), round6(Mz)];
  if (!Fx && !Fy && !Mz) {
    model.loads = model.loads.filter((l) => l.node !== jointId);
    return null;
  }
  if (existing) return Object.assign(existing, { Fx, Fy, M: Mz });
  const l = { id: nextId(model.loads, 'l'), node: jointId, Fx, Fy, M: Mz };
  model.loads.push(l);
  return l;
}

/**
 * Member load, positions in m from the member's left end (beams) or bottom
 * end (columns). { type: 'point', a, P } or { type: 'udl', x1, x2, w1, w2 };
 * + acts down on a beam, right on a column.
 */
export function addMemberLoad(model, memberId, load) {
  const m = M.memberById(model, memberId);
  if (!m) throw new M.ModelError('That member no longer exists.');
  const L = memberLength(model, m);
  const l = { id: nextId(model.memberLoads, 'q'), member: memberId, ...load };
  checkMemberLoad(l, L);
  model.memberLoads.push(l);
  return l;
}

export function checkMemberLoad(l, L) {
  if (l.type === 'point') {
    if (!Number.isFinite(l.P) || !Number.isFinite(l.a)) throw new M.ModelError('Enter numbers for P and a.');
    if (l.a < -TOL || l.a > L + TOL) throw new M.ModelError(`Keep the load on the member: a from 0 to ${round6(L)} m.`);
  } else if (l.type === 'udl') {
    l.w2 ??= l.w1;
    for (const v of [l.x1, l.x2, l.w1, l.w2]) if (!Number.isFinite(v)) throw new M.ModelError('Enter numbers for the load.');
    if (l.x1 > l.x2) [l.x1, l.x2, l.w1, l.w2] = [l.x2, l.x1, l.w2, l.w1];
    if (l.x1 < -TOL || l.x2 > L + TOL) throw new M.ModelError(`Keep the load on the member: 0 to ${round6(L)} m.`);
    if (l.x2 - l.x1 < 1e-6) throw new M.ModelError('A distributed load needs a length.');
  } else throw new M.ModelError(`Unknown load type "${l.type}".`);
}

export function removeEntity(model, kind, id) {
  if (kind === 'joint') return removeJoint(model, id);
  if (kind === 'member') return removeMember(model, id);
  if (kind === 'support') model.supports = model.supports.filter((s) => s.id !== id);
  else if (kind === 'load') model.loads = model.loads.filter((l) => l.id !== id);
  else if (kind === 'mload') model.memberLoads = model.memberLoads.filter((l) => l.id !== id);
  else throw new M.ModelError(`Can't delete a ${kind}.`);
}

function memberLength(model, m) {
  const a = M.jointById(model, m.i);
  const b = M.jointById(model, m.j);
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export const frameEI = (model) => (model.E > 0 && model.I > 0 ? model.E * model.I : 20000);

// ───────────────────────── files ─────────────────────────

export function serializeFrame(model) {
  return JSON.stringify(model, null, 2);
}

export function deserializeFrame(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new M.ModelError("That file isn't valid JSON.");
  }
  if (raw?.kind !== 'frame') throw new M.ModelError(wrongPageMessage(raw, 'frame'));
  const f = createFrame(String(raw.meta?.title ?? 'Untitled frame'));
  if (Number(raw.E) > 0) f.E = Number(raw.E);
  if (Number(raw.I) > 0) f.I = Number(raw.I);
  const ids = new Map();
  for (const j of raw.joints ?? []) ids.set(j.id, M.addJoint(f, Number(j.x), Number(j.y), j.label ? String(j.label) : undefined).id);
  const mids = new Map();
  for (const m of raw.members ?? []) mids.set(m.id, addMember(f, ids.get(m.i), ids.get(m.j), { k: Number(m.k ?? 1) }).id);
  for (const s of raw.supports ?? []) setSupport(f, ids.get(s.node), s.type, Number(s.settle ?? 0), Number(s.rotate ?? 0));
  for (const l of raw.loads ?? []) setJointLoad(f, ids.get(l.node), Number(l.Fx ?? 0), Number(l.Fy ?? 0), Number(l.M ?? 0));
  for (const q of raw.memberLoads ?? []) {
    const { id: _id, member, ...rest } = q;
    addMemberLoad(f, mids.get(member), rest);
  }
  return f;
}

// ───────────────────────── member mechanics ─────────────────────────

const mul = (a, b) => {
  const out = new Array(a.length + b.length - 1).fill(0);
  a.forEach((x, i) => b.forEach((y, j) => (out[i + j] += x * y)));
  return out;
};
const definite = (p, lo, hi) => {
  const F = poly.integ(p, 0);
  return poly.at(F, hi) - poly.at(F, lo);
};
/** Intensity of a distributed load as a polynomial in x. */
const intensity = (q) => {
  const slope = (q.w2 - q.w1) / (q.x2 - q.x1);
  return [q.w1 - slope * q.x1, slope];
};

/** Fixed-end moments of one load on a member of length L (clockwise +). */
export function fixedEndMoments(q, L) {
  if (q.type === 'point') {
    const [a, b] = [q.a, L - q.a];
    return [(-q.P * a * b * b) / (L * L), (q.P * a * a * b) / (L * L)];
  }
  const w = intensity(q);
  const Mi = -definite(mul(w, mul([0, 1], mul([L, -1], [L, -1]))), q.x1, q.x2) / (L * L); // ∫ w x (L−x)² dx / L²
  const Mj = definite(mul(w, mul([0, 0, 1], [L, -1])), q.x1, q.x2) / (L * L); // ∫ w x² (L−x) dx / L²
  return [Mi, Mj];
}

/** Total load W and its moment about the left/bottom end (Σ P·a). */
export function loadTotals(loads) {
  let W = 0;
  let Wa = 0;
  for (const q of loads) {
    if (q.type === 'point') {
      W += q.P;
      Wa += q.P * q.a;
    } else {
      const w = intensity(q);
      W += definite(w, q.x1, q.x2);
      Wa += definite(mul(w, [0, 1]), q.x1, q.x2);
    }
  }
  return { W, Wa };
}

/** Piecewise V(x) and M(x) along a member from its end values (see header). */
export function memberSegments(L, loads, Mi, Fi) {
  const cuts = new Set([0, L]);
  for (const q of loads) {
    if (q.type === 'point') cuts.add(round6(q.a));
    else [q.x1, q.x2].forEach((x) => cuts.add(round6(x)));
  }
  const xs = [...cuts].filter((x) => x >= -TOL && x <= L + TOL).sort((a, b) => a - b);
  const segs = [];
  for (let s = 0; s < xs.length - 1; s++) {
    const [x0, x1] = [xs[s], xs[s + 1]];
    if (x1 - x0 < 1e-9) continue;
    let V = [Fi];
    let Mx = [Mi, Fi];
    for (const q of loads) {
      if (q.type === 'point') {
        if (q.a <= x0 + TOL) {
          V = poly.add(V, [-q.P]);
          Mx = poly.add(Mx, poly.scale(poly.shiftPow(q.a, 1), -q.P));
        }
      } else if (q.x1 <= x0 + TOL) {
        const w = intensity(q);
        if (q.x2 <= x0 + TOL) {
          const W = definite(w, q.x1, q.x2);
          const xbar = definite(mul(w, [0, 1]), q.x1, q.x2) / (W || 1);
          V = poly.add(V, [-W]);
          Mx = poly.add(Mx, poly.scale(poly.shiftPow(xbar, 1), -W));
        } else {
          const Q1 = poly.integ(w, q.x1);
          V = poly.add(V, poly.scale(Q1, -1));
          Mx = poly.add(Mx, poly.scale(poly.integ(Q1, q.x1), -1));
        }
      }
    }
    segs.push({ x0, x1, V: poly.clean(V), M: poly.clean(Mx) });
  }
  return segs;
}

// ───────────────────────── analysis ─────────────────────────

/** Member read from its left (beam) or bottom (column) end. */
function orient(model, m) {
  const a = M.jointById(model, m.i);
  const b = M.jointById(model, m.j);
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const horizontal = Math.abs(dy) < TOL;
  const vertical = Math.abs(dx) < TOL;
  if (!horizontal && !vertical) return null;
  const flip = horizontal ? dx < 0 : dy < 0;
  const [p, q] = flip ? [b, a] : [a, b];
  return {
    id: m.id,
    i: p,
    j: q,
    L: Math.hypot(dx, dy),
    k: m.k ?? 1,
    horizontal,
    label: `${p.label}${q.label}`,
    dir: horizontal ? [1, 0] : [0, 1],
    yp: horizontal ? [0, 1] : [-1, 0], // + side of the member; loads act the other way
    loads: model.memberLoads.filter((l) => l.member === m.id).map((l) => ({ ...l })),
  };
}

/** Linear form c + Σ a_u X_u in the unknowns X (EI·θ and EI·Δ). */
const form = (n, c = 0) => ({ c, a: new Array(n).fill(0) });
const addForm = (f, g, s = 1) => ({ c: f.c + s * g.c, a: f.a.map((v, u) => v + s * g.a[u]) });
const evalForm = (f, X) => f.c + f.a.reduce((acc, v, u) => acc + v * X[u], 0);

function unionFind(ids) {
  const parent = new Map(ids.map((id) => [id, id]));
  const find = (x) => (parent.get(x) === x ? x : (parent.set(x, find(parent.get(x))), parent.get(x)));
  return { find, union: (a, b) => parent.set(find(a), find(b)) };
}

/**
 * Solve by slope-deflection. Returns { ok, status, message, … } with the
 * unknowns, the equations (as linear forms, for the working), the end
 * moments, end shears, reactions and V/M along every member.
 */
export function analyzeFrame(model) {
  if (!model?.members?.length) return { ok: false, status: 'empty', message: 'Draw the members: click joint to joint with the Member tool.' };
  const fail = (message, status = 'unstable') => ({ ok: false, status, message });
  const EI = frameEI(model);

  // members, read left→right / bottom→top
  const members = [];
  for (const m of model.members) {
    const o = orient(model, m);
    if (!o) return fail(`Member ${M.memberLabel(model, m)} is sloping. Slope-deflection here takes horizontal and vertical members only.`, 'unsupported');
    members.push(o);
  }
  const used = new Set(members.flatMap((m) => [m.i.id, m.j.id]));
  for (const s of model.supports) if (!used.has(s.node)) return fail(`Joint ${M.jointById(model, s.node).label} has a support but no member.`, 'unsupported');
  for (const l of model.loads) if (!used.has(l.node)) return fail(`Joint ${M.jointById(model, l.node).label} has a load but no member.`, 'unsupported');
  const joints = model.joints.filter((j) => used.has(j.id));

  const uf = unionFind(joints.map((j) => j.id));
  for (const m of members) uf.union(m.i.id, m.j.id);
  if (new Set(joints.map((j) => uf.find(j.id))).size > 1) return fail('Some members are not joined to the rest. Connect them, or delete them.', 'unsupported');
  if (!model.supports.length) return fail('Add supports: the structure has none.');

  const sup = new Map(model.supports.map((s) => [s.node, s]));
  const jload = new Map(model.loads.map((l) => [l.node, l]));
  const degree = new Map(joints.map((j) => [j.id, 0]));
  for (const m of members) for (const id of [m.i.id, m.j.id]) degree.set(id, degree.get(id) + 1);

  // overhangs: a member with a free end is solved by statics
  const isTip = (id) => degree.get(id) === 1 && !sup.has(id);
  const core = [];
  const overhangs = [];
  for (const m of members) {
    const [ti, tj] = [isTip(m.i.id), isTip(m.j.id)];
    if (ti && tj) return fail(`Member ${m.label} is not held by anything.`);
    if (ti || tj) overhangs.push({ ...m, tip: ti ? 'i' : 'j' });
    else core.push(m);
  }
  const inCore = new Set(core.flatMap((m) => [m.i.id, m.j.id]));
  for (const ov of overhangs) {
    const root = ov.tip === 'i' ? ov.j : ov.i;
    ov.root = root;
    if (!inCore.has(root.id)) {
      if (core.length || sup.get(root.id)?.type !== 'fixed') {
        return fail(
          core.length
            ? `Overhang ${ov.label} hangs off another overhang. Model it as one member, or add a support.`
            : `Member ${ov.label} is a cantilever: its support must be fixed.`,
        );
      }
    }
  }
  const coreJoints = joints.filter((j) => inCore.has(j.id));

  // translations: beams tie joints sideways, columns tie them up and down
  const hu = unionFind(coreJoints.map((j) => j.id));
  const vu = unionFind(coreJoints.map((j) => j.id));
  for (const m of core) (m.horizontal ? hu : vu).union(m.i.id, m.j.id);
  const groups = [];
  const groupOf = { h: new Map(), v: new Map() };
  for (const [dirKey, u] of [
    ['h', hu],
    ['v', vu],
  ]) {
    const byRoot = new Map();
    for (const j of coreJoints) {
      const r = u.find(j.id);
      if (!byRoot.has(r)) byRoot.set(r, []);
      byRoot.get(r).push(j);
    }
    for (const list of byRoot.values()) {
      const g = { dir: dirKey, joints: list, known: null, unknown: -1 };
      if (dirKey === 'h') {
        if (list.some((j) => ['pin', 'fixed'].includes(sup.get(j.id)?.type))) g.known = 0;
      } else {
        const held = list.filter((j) => sup.has(j.id));
        if (held.length) {
          const s0 = sup.get(held[0].id).settle ?? 0;
          const odd = held.find((j) => Math.abs((sup.get(j.id).settle ?? 0) - s0) > 1e-12);
          if (odd) return fail(`Joints ${held[0].label} and ${odd.label} are joined by a column, so they must settle by the same amount.`, 'unsupported');
          g.known = s0;
        }
      }
      for (const j of list) groupOf[dirKey].set(j.id, g);
      groups.push(g);
    }
  }

  // loads on the overhangs, as forces on their roots
  const world = (m, x) => [m.i.x + m.dir[0] * x, m.i.y + m.dir[1] * x];
  for (const ov of overhangs) {
    const tip = ov.tip === 'i' ? ov.i : ov.j;
    const forces = []; // { p: [x, y], F: [Fx, Fy] } in the world
    for (const q of ov.loads) {
      const { W, Wa } = loadTotals([q]);
      if (Math.abs(W) < TOL) continue;
      forces.push({ p: world(ov, Wa / W), F: [-ov.yp[0] * W, -ov.yp[1] * W] });
    }
    const tl = jload.get(tip.id);
    if (tl) forces.push({ p: [tip.x, tip.y], F: [tl.Fx, tl.Fy] });
    ov.tipMoment = tl?.M ?? 0;
    ov.forces = forces;
    ov.force = forces.reduce((acc, f) => [acc[0] + f.F[0], acc[1] + f.F[1]], [0, 0]);
    // clockwise moment of the loads about the root, then M_root by statics
    ov.loadMoment = forces.reduce((acc, f) => acc - ((f.p[0] - ov.root.x) * f.F[1] - (f.p[1] - ov.root.y) * f.F[0]), 0);
    ov.Mroot = -ov.tipMoment - ov.loadMoment;
  }
  const overhangsAt = (id) => overhangs.filter((ov) => ov.root.id === id);
  const loadOn = (j) => {
    const l = jload.get(j.id);
    return { Fx: l?.Fx ?? 0, Fy: l?.Fy ?? 0, M: l?.M ?? 0 };
  };

  // a sway with nothing to resist it: fine if nothing pushes it, else a mechanism
  for (const g of groups) {
    if (g.known !== null) continue;
    const stiff = core.some((m) => m.horizontal === (g.dir === 'v') && g.joints.some((j) => j.id === m.i.id || j.id === m.j.id));
    if (stiff) continue;
    const push = g.joints.reduce((acc, j) => {
      const ovF = overhangsAt(j.id).reduce((s, ov) => s + (g.dir === 'h' ? ov.force[0] : ov.force[1]), 0);
      return acc + (g.dir === 'h' ? loadOn(j).Fx : loadOn(j).Fy) + ovF;
    }, 0);
    const names = g.joints.map((j) => j.label).join(', ');
    if (Math.abs(push) > 1e-9) return fail(`Nothing stops ${names} moving ${g.dir === 'h' ? 'sideways' : 'up and down'} under the load. Add a pin or fixed support.`);
    g.known = 0;
    g.ignored = true;
  }

  // a fixed support may be given a rotation (rad, clockwise +)
  const givenTurn = (j) => (sup.get(j.id)?.type === 'fixed' ? Number(sup.get(j.id).rotate ?? 0) : 0);
  // unknowns: θ at every core joint that can rotate, then the free translations
  const unknowns = [];
  const thetaOf = new Map();
  for (const j of coreJoints) {
    if (sup.get(j.id)?.type === 'fixed') continue;
    thetaOf.set(j.id, unknowns.length);
    unknowns.push({ kind: 'theta', joint: j, label: j.label });
  }
  const sways = groups.filter((g) => g.known === null);
  const hSways = sways.filter((g) => g.dir === 'h');
  for (const g of sways) {
    g.unknown = unknowns.length;
    const many = g.dir === 'h' ? hSways.length > 1 : true;
    unknowns.push({ kind: 'delta', group: g, dir: g.dir, label: many ? g.joints.map((j) => j.label).join('') : '' });
  }
  const n = unknowns.length;

  // slope-deflection equations for every core member end
  const translation = (g) => {
    if (g.known !== null) return form(n, g.known * EI); // EI·Δ known (settlement)
    const f = form(n);
    f.a[g.unknown] = 1;
    return f;
  };
  const rot = (j) => {
    const f = form(n, EI * givenTurn(j)); // EI·θ known where a fixed support turns
    if (thetaOf.has(j.id)) f.a[thetaOf.get(j.id)] = 1;
    return f;
  };
  for (const m of core) {
    const gi = groupOf[m.horizontal ? 'v' : 'h'].get(m.i.id);
    const gj = groupOf[m.horizontal ? 'v' : 'h'].get(m.j.id);
    // EI·ψ: beams (Δ down): (Δ_j − Δ_i)/L; columns (Δ right): (Δ_top − Δ_bottom)/L
    m.psi = addForm(translation(gj), translation(gi), -1);
    m.psi = { c: m.psi.c / m.L, a: m.psi.a.map((v) => v / m.L) };
    m.FEMs = m.loads.map((q) => ({ q, M: fixedEndMoments(q, m.L) }));
    m.FEM = m.FEMs.reduce((acc, f) => [acc[0] + f.M[0], acc[1] + f.M[1]], [0, 0]);
    const k2 = (2 * m.k) / m.L;
    const end = (near, far, F) => {
      let f = form(n, F);
      f = addForm(f, rot(near), 2 * k2);
      f = addForm(f, rot(far), k2);
      f = addForm(f, m.psi, -3 * k2);
      return f;
    };
    m.Mi = end(m.i, m.j, m.FEM[0]);
    m.Mj = end(m.j, m.i, m.FEM[1]);
    const t = loadTotals(m.loads);
    m.W = t.W;
    m.Wa = t.Wa;
    // end shears (in the member's + side direction): F_j = (M_ij + M_ji + ΣPa)/L, F_i = W − F_j
    m.Fj = addForm(m.Mi, m.Mj);
    m.Fj = { c: (m.Fj.c + t.Wa) / m.L, a: m.Fj.a.map((v) => v / m.L) };
    m.Fi = addForm(form(n, t.W), m.Fj, -1);
  }

  // equilibrium equations
  const equations = [];
  for (const u of unknowns.filter((q) => q.kind === 'theta')) {
    const j = u.joint;
    const ends = core.filter((m) => m.i.id === j.id || m.j.id === j.id).map((m) => ({ m, f: m.i.id === j.id ? m.Mi : m.Mj, at: m.i.id === j.id ? 'i' : 'j' }));
    let lhs = form(n);
    for (const e of ends) lhs = addForm(lhs, e.f);
    const ovs = overhangsAt(j.id);
    const rhs = loadOn(j).M - ovs.reduce((s, ov) => s + ov.Mroot, 0);
    equations.push({ kind: 'joint', joint: j, ends, overhangs: ovs, Mext: loadOn(j).M, lhs, rhs });
  }
  for (const g of sways) {
    // Σ forces on the joints of the group, in the direction of Δ (right, or down)
    const terms = [];
    let lhs = form(n);
    let c = 0;
    for (const j of g.joints) {
      const L = loadOn(j);
      const jl = g.dir === 'h' ? L.Fx : -L.Fy;
      if (jl) terms.push({ kind: 'joint', joint: j, value: jl });
      c += jl;
      for (const m of core) {
        if (m.horizontal === (g.dir === 'h')) continue; // members along Δ carry it axially
        const atI = m.i.id === j.id;
        if (!atI && m.j.id !== j.id) continue;
        terms.push({ kind: 'member', m, at: atI ? 'i' : 'j', joint: j });
        lhs = addForm(lhs, atI ? m.Fi : m.Fj);
      }
      for (const ov of overhangsAt(j.id)) {
        const v = g.dir === 'h' ? ov.force[0] : -ov.force[1];
        if (Math.abs(v) > TOL) terms.push({ kind: 'overhang', m: ov, value: v });
        c += v;
      }
    }
    lhs = addForm(lhs, form(n, c));
    equations.push({ kind: 'sway', group: g, terms, lhs: { c: 0, a: lhs.a }, rhs: -lhs.c, constant: c });
  }

  // solve
  let X = [];
  if (n) {
    const A = equations.map((e) => e.lhs.a);
    const b = equations.map((e) => e.rhs - e.lhs.c);
    try {
      X = solve(A, b);
    } catch (err) {
      if (err instanceof SingularMatrixError) return fail('The structure can move without bending (a mechanism). Check the supports.');
      throw err;
    }
  }
  unknowns.forEach((u, idx) => {
    u.value = X[idx]; // EI·θ (kN·m²) or EI·Δ (kN·m³)
    u.real = X[idx] / EI; // rad, or m
  });

  // end moments and shears
  for (const m of core) {
    m.M = [evalForm(m.Mi, X), evalForm(m.Mj, X)];
    m.F = [evalForm(m.Fi, X), evalForm(m.Fj, X)];
    m.psiValue = evalForm(m.psi, X) / EI;
  }
  for (const ov of overhangs) {
    ov.M = ov.tip === 'i' ? [ov.tipMoment, ov.Mroot] : [ov.Mroot, ov.tipMoment];
    const t = loadTotals(ov.loads);
    Object.assign(ov, t);
    const Fj = (ov.M[0] + ov.M[1] + t.Wa) / ov.L;
    ov.F = [t.W - Fj, Fj];
  }
  const all = [...core, ...overhangs.map((o) => Object.assign(o, { overhang: true }))];

  // axial forces and reactions from the equilibrium of every joint
  const cols = [];
  for (const m of all) cols.push({ kind: 'N', m });
  for (const s of model.supports) for (const r of FRAME_SUPPORTS[s.type].reactions.filter((r) => r !== 'M')) cols.push({ kind: r, s });
  const rows = [];
  const rhs = [];
  for (const j of joints) {
    for (const axis of [0, 1]) {
      const row = new Array(cols.length).fill(0);
      let known = axis === 0 ? loadOn(j).Fx : loadOn(j).Fy; // + forces on the joint
      for (const m of all) {
        const atI = m.i.id === j.id;
        if (!atI && m.j.id !== j.id) continue;
        known += -(atI ? m.F[0] : m.F[1]) * m.yp[axis]; // the shear the member puts on the joint
        const away = atI ? m.dir[axis] : -m.dir[axis]; // tension pulls the joint along the member
        row[cols.findIndex((c) => c.kind === 'N' && c.m === m)] = away;
      }
      cols.forEach((c, ci) => {
        if (c.s?.node === j.id && ((c.kind === 'H' && axis === 0) || (c.kind === 'V' && axis === 1))) row[ci] = 1;
      });
      rows.push(row);
      rhs.push(-known);
    }
  }
  const sol = leastSquares(rows, rhs);
  all.forEach((m, mi) => (m.N = clean(sol[mi])));
  const reactions = [];
  cols.forEach((c, ci) => {
    if (c.kind === 'N') return;
    reactions.push({ support: c.s, joint: M.jointById(model, c.s.node), kind: c.kind, value: clean(sol[ci]) });
  });
  for (const s of model.supports.filter((q) => q.type === 'fixed')) {
    const j = M.jointById(model, s.node);
    const sum = all.reduce((acc, m) => acc + (m.i.id === j.id ? m.M[0] : m.j.id === j.id ? m.M[1] : 0), 0);
    reactions.push({ support: s, joint: j, kind: 'M', value: clean(sum - loadOn(j).M) });
  }
  const order = { H: 0, V: 1, M: 2 };
  reactions.sort((p, q) => joints.indexOf(p.joint) - joints.indexOf(q.joint) || order[p.kind] - order[q.kind]);

  // V(x), M(x) and the deflected shape of every member
  const disp = new Map(); // joint id → [u, v] in m (world, v up)
  for (const j of coreJoints) {
    const gh = groupOf.h.get(j.id);
    const gv = groupOf.v.get(j.id);
    const val = (g) => (g.known !== null ? g.known : X[g.unknown] / EI);
    disp.set(j.id, [val(gh), -val(gv)]);
  }
  const thetaReal = (j) => (thetaOf.has(j.id) ? X[thetaOf.get(j.id)] / EI : givenTurn(j));
  const memberEI = (m) => m.k * EI;
  for (const m of all) {
    m.segments = memberSegments(m.L, m.loads, m.M[0], m.F[0]);
    m.extremes = memberExtremes(m);
    // deflection across the member (+ side), integrated from a known end
    const fromI = !m.overhang || m.tip === 'j';
    const start = fromI ? m.i : m.j;
    const d0 = disp.get(start.id) ?? [0, 0];
    const v0 = d0[0] * m.yp[0] + d0[1] * m.yp[1];
    const slope0 = -thetaReal(start); // clockwise rotation is a falling slope
    m.axial = d0[0] * m.dir[0] + d0[1] * m.dir[1];
    m.deflection = deflectionPieces(m.segments, memberEI(m), fromI ? 0 : m.L, v0, slope0, fromI);
    if (m.overhang) {
      const tip = m.tip === 'i' ? m.i : m.j;
      const vt = pieceAt(m.deflection, m.tip === 'i' ? 0 : m.L);
      disp.set(tip.id, [m.axial * m.dir[0] + vt.v * m.yp[0], m.axial * m.dir[1] + vt.v * m.yp[1]]);
      m.tipRotation = -vt.slope;
    }
  }

  const status = n ? 'solved' : 'statics';
  return {
    ok: true,
    status,
    message: n ? `${n} unknown${n === 1 ? '' : 's'}: ${unknowns.map((u) => (u.kind === 'theta' ? `θ${u.label}` : `Δ${u.label}`)).join(', ')}.` : 'Nothing can rotate or sway: the moments come from statics alone.',
    model,
    EI,
    joints,
    members: all,
    core,
    overhangs,
    groups,
    unknowns,
    equations,
    X,
    reactions,
    displacement: disp,
    rotation: (j) => thetaReal(j),
  };
}

function clean(v) {
  return Math.abs(v) < 1e-9 ? 0 : v;
}

/** Min-norm least squares (exact when the equations determine everything). */
function leastSquares(A, b) {
  const nC = A[0]?.length ?? 0;
  if (!nC) return [];
  const N = Array.from({ length: nC }, () => new Array(nC).fill(0));
  const r = new Array(nC).fill(0);
  let scale = 0;
  for (let k = 0; k < A.length; k++) {
    for (let i = 0; i < nC; i++) {
      if (!A[k][i]) continue;
      r[i] += A[k][i] * b[k];
      for (let j = 0; j < nC; j++) N[i][j] += A[k][i] * A[k][j];
    }
  }
  for (let i = 0; i < nC; i++) scale = Math.max(scale, N[i][i]);
  const Nr = N.map((row, i) => row.map((v, j) => (i === j ? v + 1e-10 * (scale || 1) : v)));
  // a tiny ridge picks the smallest answer when some forces are shared;
  // a few refinement steps remove its bias where the answer is unique
  let x = solve(Nr, r);
  for (let it = 0; it < 4; it++) {
    const res = r.map((ri, i) => ri - N[i].reduce((acc, v, j) => acc + v * x[j], 0));
    const dx = solve(Nr, res);
    x = x.map((v, i) => v + dx[i]);
  }
  return x;
}

function memberExtremes(m) {
  const cands = [];
  for (const s of m.segments) for (const x of [s.x0, s.x1, ...rootsIn(s.V, s.x0, s.x1)]) cands.push({ x, M: clean(poly.at(s.M, x)), V: clean(poly.at(s.V, x)) });
  const by = (f) => cands.reduce((best, c) => (f(c) > f(best) + 1e-9 ? c : best), cands[0]);
  return {
    Mmax: by((c) => c.M),
    Mmin: by((c) => -c.M),
    Vabs: by((c) => Math.abs(c.V)),
    // where V = 0 inside a segment, or V changes sign at a point load
    peaks: [
      ...m.segments.flatMap((s) => rootsIn(s.V, s.x0, s.x1).map((x) => ({ x, M: clean(poly.at(s.M, x)) }))),
      ...m.segments.slice(1).flatMap((s, k) => {
        const [vl, vr] = [poly.at(m.segments[k].V, s.x0), poly.at(s.V, s.x0)];
        return vl * vr < 0 && Math.abs(vl - vr) > 1e-9 ? [{ x: s.x0, M: clean(poly.at(s.M, s.x0)) }] : [];
      }),
    ].sort((p, q) => p.x - q.x),
    contraflexure: m.segments.flatMap((s) => rootsIn(s.M, s.x0, s.x1)),
  };
}

/** v(x) = v0 + slope0 (x − x0) + (1/EI)∬M, segment by segment away from x0. */
function deflectionPieces(segs, EI, x0, v0, slope0, forward) {
  const order = forward ? segs : [...segs].reverse();
  const out = [];
  let [v, t, at] = [v0, slope0, x0];
  for (const s of order) {
    const th = poly.add([t], poly.scale(poly.integ(s.M, at), 1 / EI));
    const vv = poly.add(poly.add([v], poly.scale(poly.shiftPow(at, 1), t)), poly.scale(poly.integ(poly.integ(s.M, at), at), 1 / EI));
    out.push({ x0: s.x0, x1: s.x1, v: vv, slope: th });
    at = forward ? s.x1 : s.x0;
    [v, t] = [poly.at(vv, at), poly.at(th, at)];
  }
  return forward ? out : out.reverse();
}

export function pieceAt(pieces, x) {
  const p = pieces.find((q) => x >= q.x0 - 1e-9 && x <= q.x1 + 1e-9) ?? pieces.at(-1);
  return { v: poly.at(p.v, x), slope: poly.at(p.slope, x) };
}
