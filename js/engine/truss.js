// Plane truss analysis: stability, support reactions, member forces and
// joint displacements.
//
//   analyzeTruss(model) →
//     1. determinacy count, m + r compared with 2j
//     2. direct stiffness method: proves the truss is stable, gives joint
//        displacements, and gives the forces when the truss is indeterminate
//     3. determinate trusses: all 2j joint equilibrium equations solved
//        together (pure statics). These are the "official" answers.
//     4. the hand-calculation working (truss-working.js) is generated from
//        the same numbers, joint by joint, the way it's done in class.
//
// Sign convention: tension positive. Reactions are positive along +x (→)
// and +y (↑). Units: kN, m, kN/m².

import { solve, zeros, SingularMatrixError } from './linalg.js';
import { SUPPORT_TYPES, trussDeterminacy, memberLabel } from './model.js';
import { buildWorking } from './truss-working.js';

// ───────────────────────── preparation ─────────────────────────

/** Geometry and bookkeeping shared by the solvers and the working. */
export function prepareTruss(model) {
  const index = new Map(model.joints.map((j, k) => [j.id, k]));
  const jointOf = (id) => model.joints[index.get(id)];

  const members = model.members.map((m) => {
    const a = jointOf(m.i);
    const b = jointOf(m.j);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const L = Math.hypot(dx, dy);
    return { id: m.id, i: m.i, j: m.j, a, b, L, c: dx / L, s: dy / L, E: m.E, A: m.A, label: memberLabel(model, m) };
  });

  const reactions = [];
  for (const s of model.supports) {
    const joint = jointOf(s.node);
    if (!joint) continue;
    for (const comp of SUPPORT_TYPES[s.type]?.reactions ?? []) {
      const dir = comp === 'Rx' ? 'x' : 'y';
      reactions.push({ id: `${s.node}:${dir}`, node: s.node, joint, dir, type: s.type });
    }
  }
  reactions.sort((p, q) => index.get(p.node) - index.get(q.node) || (p.dir === 'x' ? -1 : 1));

  const loadAt = new Map(model.loads.map((l) => [l.node, l]));
  const scale = Math.max(1, ...model.loads.flatMap((l) => [Math.abs(l.Fx), Math.abs(l.Fy)]));

  return {
    model,
    joints: model.joints,
    index,
    jointOf,
    members,
    memberById: new Map(members.map((m) => [m.id, m])),
    membersAt: (jointId) => members.filter((m) => m.i === jointId || m.j === jointId),
    reactions,
    reactionsAt: (jointId) => reactions.filter((r) => r.node === jointId),
    loadAt,
    /** Forces smaller than this are treated as zero. */
    tol: 1e-6 * scale,
  };
}

/** Position of a joint's u (x) or v (y) movement in the global list: u1, v1, u2, v2, … */
export const dofOf = (t, jointId, dir) => 2 * t.index.get(jointId) + (dir === 'x' ? 0 : 1);

// ───────────────────────── solvers ─────────────────────────

/**
 * One member's 4×4 stiffness matrix in global axes (kN/m) and the global
 * positions of its four movements [u_i, v_i, u_j, v_j]:
 *   [k] = EA/L · BᵀB,  B = [−c, −s, c, s]
 */
export function memberStiffness(t, m) {
  const EAL = (m.E * m.A) / m.L;
  const dofs = [dofOf(t, m.i, 'x'), dofOf(t, m.i, 'y'), dofOf(t, m.j, 'x'), dofOf(t, m.j, 'y')];
  const B = [-m.c, -m.s, m.c, m.s];
  const k = B.map((bp) => B.map((bq) => EAL * bp * bq));
  return { EAL, dofs, k };
}

/**
 * The unconstrained global stiffness equation [K]{d} = {F} (before any
 * support is applied): every member matrix added into its rows/columns, and
 * the applied joint loads. Also lists which movements the supports stop.
 */
export function assembleStiffness(t) {
  const n = 2 * t.joints.length;
  const K = zeros(n);
  const F = new Array(n).fill(0);
  for (const m of t.members) {
    const { dofs, k } = memberStiffness(t, m);
    for (let p = 0; p < 4; p++) for (let q = 0; q < 4; q++) K[dofs[p]][dofs[q]] += k[p][q];
  }
  for (const l of t.model.loads) {
    F[dofOf(t, l.node, 'x')] += l.Fx;
    F[dofOf(t, l.node, 'y')] += l.Fy;
  }
  const restrained = new Set(t.reactions.map((r) => dofOf(t, r.node, r.dir)));
  const free = [];
  for (let d = 0; d < n; d++) if (!restrained.has(d)) free.push(d);
  return { n, K, F, restrained, free };
}

/**
 * Direct stiffness method.
 * Assemble [K]; solve [K_ff]{d_f} = {F_f}; then N = EA/L · B·d and
 * R = [K]{d} − {F}.
 */
export function stiffnessSolve(t) {
  const { n, K, F, free } = assembleStiffness(t);

  let df;
  try {
    df = free.length ? solve(free.map((r) => free.map((c) => K[r][c])), free.map((r) => F[r])) : [];
  } catch (err) {
    if (!(err instanceof SingularMatrixError)) throw err;
    const dof = free[err.column] ?? null;
    return { ok: false, dof: dof == null ? null : { joint: t.joints[dof >> 1], dir: dof % 2 ? 'y' : 'x' } };
  }

  const d = new Array(n).fill(0);
  free.forEach((dof, k) => (d[dof] = df[k]));

  const N = new Map();
  for (const m of t.members) {
    const du = d[dofOf(t, m.j, 'x')] - d[dofOf(t, m.i, 'x')];
    const dv = d[dofOf(t, m.j, 'y')] - d[dofOf(t, m.i, 'y')];
    N.set(m.id, ((m.E * m.A) / m.L) * (du * m.c + dv * m.s));
  }
  const R = new Map();
  for (const r of t.reactions) {
    const dof = dofOf(t, r.node, r.dir);
    let sum = -F[dof];
    for (let q = 0; q < n; q++) sum += K[dof][q] * d[q];
    R.set(r.id, sum);
  }
  return { ok: true, d, N, R, size: n, freeCount: free.length };
}

/**
 * Statics: the 2j joint equilibrium equations with all m + r forces as
 * unknowns (only square when the truss is determinate). [A]{x} = −{F}.
 */
export function equilibriumSolve(t) {
  const n = 2 * t.joints.length;
  const m = t.members.length;
  if (m + t.reactions.length !== n) return null;
  const A = zeros(n);
  const b = new Array(n).fill(0);
  t.members.forEach((mem, k) => {
    A[dofOf(t, mem.i, 'x')][k] += mem.c;
    A[dofOf(t, mem.i, 'y')][k] += mem.s;
    A[dofOf(t, mem.j, 'x')][k] -= mem.c;
    A[dofOf(t, mem.j, 'y')][k] -= mem.s;
  });
  t.reactions.forEach((r, k) => (A[dofOf(t, r.node, r.dir)][m + k] += 1));
  for (const l of t.model.loads) {
    b[dofOf(t, l.node, 'x')] -= l.Fx;
    b[dofOf(t, l.node, 'y')] -= l.Fy;
  }
  const x = solve(A, b);
  return {
    N: new Map(t.members.map((mem, k) => [mem.id, x[k]])),
    R: new Map(t.reactions.map((r, k) => [r.id, x[m + k]])),
  };
}

// ───────────────────────── inspection ─────────────────────────

const cross = (u, v) => u[0] * v[1] - u[1] * v[0];

/** Unit vector from a joint along a member, towards the member's far end. */
export function directionFrom(member, jointId) {
  return member.i === jointId ? [member.c, member.s] : [-member.c, -member.s];
}

/**
 * Zero-force members by inspection, applied repeatedly (members already
 * found are ignored on the next pass). Only unloaded, unsupported joints count.
 *   Rule 1: two non-collinear members → both are zero-force.
 *   Rule 2: three members, two collinear → the third is zero-force.
 */
export function zeroForceByInspection(t) {
  const removed = new Set();
  const found = [];
  const supported = new Set(t.reactions.map((r) => r.node));
  const loaded = (id) => {
    const l = t.loadAt.get(id);
    return Boolean(l && (l.Fx || l.Fy));
  };
  const parallel = (p, q, jointId) => Math.abs(cross(directionFrom(p, jointId), directionFrom(q, jointId))) < 1e-9;

  let changed = true;
  while (changed) {
    changed = false;
    for (const joint of t.joints) {
      if (loaded(joint.id) || supported.has(joint.id)) continue;
      const ms = t.membersAt(joint.id).filter((m) => !removed.has(m.id));
      if (ms.length === 2 && !parallel(ms[0], ms[1], joint.id)) {
        ms.forEach((m) => removed.add(m.id));
        found.push({ joint, members: ms, rule: 1, collinear: [] });
        changed = true;
      } else if (ms.length === 3) {
        const pairs = [
          [0, 1, 2],
          [0, 2, 1],
          [1, 2, 0],
        ].filter(([p, q]) => parallel(ms[p], ms[q], joint.id));
        if (pairs.length === 1) {
          const [p, q, odd] = pairs[0];
          removed.add(ms[odd].id);
          found.push({ joint, members: [ms[odd]], rule: 2, collinear: [ms[p], ms[q]] });
          changed = true;
        }
      }
    }
  }
  return found;
}

// ───────────────────────── main entry ─────────────────────────

const DIR_WORDS = { x: 'horizontally', y: 'vertically' };

export function analyzeTruss(model) {
  const determinacy = trussDeterminacy(model);
  const fail = (status, message, t = null) => ({
    ok: false,
    status,
    message,
    determinacy,
    truss: t,
    working: t ? buildWorking(t, { determinacy, ok: false, message }) : null,
  });

  if (determinacy.status === 'empty') return fail('empty', determinacy.message);
  if (!model.members.length) return fail('unstable', 'Add members between the joints.');

  const t = prepareTruss(model);
  if (determinacy.status === 'unstable') return fail('unstable', determinacy.message, t);

  const stiff = stiffnessSolve(t);
  if (!stiff.ok) {
    const where = stiff.dof ? ` Look around joint ${stiff.dof.joint.label}, which can move ${DIR_WORDS[stiff.dof.dir]}.` : '';
    return fail(
      'unstable',
      `The truss is geometrically unstable, so part of it can move without resistance.${where} Common causes: a panel with no diagonal, a joint held only by members in a straight line, or reactions that all meet at one point.`,
      t,
    );
  }

  let N = stiff.N;
  let R = stiff.R;
  let method = 'stiffness';
  if (determinacy.status === 'determinate') {
    try {
      ({ N, R } = equilibriumSolve(t));
      method = 'statics';
    } catch (err) {
      if (!(err instanceof SingularMatrixError)) throw err;
      return fail('unstable', 'The equilibrium equations are singular: the truss is geometrically unstable.', t);
    }
  }

  const members = new Map();
  let maxAbsN = 0;
  for (const m of t.members) {
    const value = N.get(m.id);
    const nature = Math.abs(value) <= t.tol ? 'zero' : value > 0 ? 'tension' : 'compression';
    maxAbsN = Math.max(maxAbsN, Math.abs(value));
    members.set(m.id, {
      N: nature === 'zero' ? 0 : value,
      nature,
      stiffnessN: stiff.N.get(m.id),
      stress: value / m.A, // kN/m²
      elongation: (value * m.L) / (m.E * m.A), // m
    });
  }

  const reactions = t.reactions.map((r) => {
    const value = R.get(r.id);
    return { ...r, value: Math.abs(value) <= t.tol ? 0 : value };
  });

  const displacements = new Map(t.joints.map((j, k) => [j.id, { u: stiff.d[2 * k], v: stiff.d[2 * k + 1] }]));
  let maxDisp = { value: 0, joint: null };
  for (const j of t.joints) {
    const { u, v } = displacements.get(j.id);
    const total = Math.hypot(u, v);
    if (total > maxDisp.value) maxDisp = { value: total, joint: j };
  }

  const zero = zeroForceByInspection(t);
  const result = {
    ok: true,
    status: determinacy.status,
    method,
    message:
      method === 'statics'
        ? 'Solved by statics: reactions, then the method of joints.'
        : `Indeterminate to degree ${determinacy.degree}: solved with the direct stiffness method.`,
    determinacy,
    truss: t,
    members,
    reactions,
    reactionById: new Map(reactions.map((r) => [r.id, r])),
    maxAbsN,
    displacements,
    maxDisp,
    stiffness: stiff,
    zero,
    zeroMembers: new Set(zero.flatMap((z) => z.members.map((m) => m.id))),
  };
  result.working = buildWorking(t, result);
  return result;
}
