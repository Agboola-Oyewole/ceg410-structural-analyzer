// Slope-deflection (frames and continuous beams): every answer is checked
// against an independent frame stiffness solver written here (members made
// almost rigid axially, so they don't change length), and against the beam
// module and closed-form results.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as M from '../js/engine/model.js';
import * as F from '../js/engine/frame.js';
import * as B from '../js/engine/beam.js';
import { solve } from '../js/engine/linalg.js';
import { poly } from '../js/engine/beam.js';

const close = (a, e, tol, msg) => assert.ok(Math.abs(a - e) <= tol, `${msg}: expected ${e}, got ${a}`);

/** Build a frame: joints { A: [x, y] }, members [['A', 'B', k]], supports { A: 'fixed' | ['pin', settle] | ['fixed', settle, rotate] }. */
function frame({ joints, members, supports, loads = {}, mloads = [] }) {
  const f = F.createFrame('test');
  const id = {};
  for (const [label, [x, y]] of Object.entries(joints)) id[label] = M.addJoint(f, x, y, label).id;
  const mid = {};
  for (const [a, b, k = 1] of members) mid[a + b] = F.addMember(f, id[a], id[b], { k }).id;
  for (const [label, s] of Object.entries(supports)) {
    const [type, settle = 0, rotate] = Array.isArray(s) ? s : [s];
    F.setSupport(f, id[label], type, settle, rotate);
  }
  for (const [label, [Fx, Fy, Mz = 0]] of Object.entries(loads)) F.setJointLoad(f, id[label], Fx, Fy, Mz);
  for (const [m, load] of mloads) F.addMemberLoad(f, mid[m], load);
  return f;
}

const endM = (a, label) => {
  const m = a.members.find((q) => q.label === label);
  assert.ok(m, `member ${label}`);
  return m.M;
};

// ───────── independent reference: 2D frame stiffness, 3 dof per joint ─────────

function reference(f) {
  const EI0 = F.frameEI(f);
  const idx = new Map(f.joints.map((j, k) => [j.id, k]));
  const nd = 3 * f.joints.length;
  const K = Array.from({ length: nd }, () => new Array(nd).fill(0));
  const P = new Array(nd).fill(0);
  const elems = [];
  for (const mem of f.members) {
    // split each member at its point loads and along each distributed load (exact linear loads on every piece)
    const a = M.jointById(f, mem.i);
    const b = M.jointById(f, mem.j);
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    const flip = Math.abs(b.y - a.y) < 1e-9 ? b.x < a.x : b.y < a.y;
    const [p, q] = flip ? [b, a] : [a, b];
    const loads = f.memberLoads.filter((l) => l.member === mem.id);
    const xs = new Set([0, L]);
    for (const l of loads) {
      if (l.type === 'point') xs.add(l.a);
      else for (let t = 0; t <= 16; t++) xs.add(l.x1 + ((l.x2 - l.x1) * t) / 16);
    }
    const stations = [...xs].sort((u, v) => u - v);
    let prev = null;
    for (const x of stations) {
      let node;
      if (x === 0) node = idx.get(p.id);
      else if (Math.abs(x - L) < 1e-12) node = idx.get(q.id);
      else {
        node = K.length / 3;
        for (let r = 0; r < 3; r++) {
          K.push(new Array(K.length + 3).fill(0));
          P.push(0);
        }
        for (const row of K) while (row.length < K.length) row.push(0);
      }
      if (prev) elems.push({ n1: prev.node, n2: node, x1: prev.x, x2: x, mem, p, q, L, EI: EI0 * mem.k, loads });
      prev = { node, x };
    }
  }
  const N = K.length;
  for (const row of K) while (row.length < N) row.push(0);
  for (const e of elems) {
    const h = e.x2 - e.x1;
    const c = (e.q.x - e.p.x) / e.L;
    const s = (e.q.y - e.p.y) / e.L;
    const EA = e.EI * 1e7;
    const k = [
      [EA / h, 0, 0, -EA / h, 0, 0],
      [0, (12 * e.EI) / h ** 3, (6 * e.EI) / h ** 2, 0, (-12 * e.EI) / h ** 3, (6 * e.EI) / h ** 2],
      [0, (6 * e.EI) / h ** 2, (4 * e.EI) / h, 0, (-6 * e.EI) / h ** 2, (2 * e.EI) / h],
      [-EA / h, 0, 0, EA / h, 0, 0],
      [0, (-12 * e.EI) / h ** 3, (-6 * e.EI) / h ** 2, 0, (12 * e.EI) / h ** 3, (-6 * e.EI) / h ** 2],
      [0, (6 * e.EI) / h ** 2, (2 * e.EI) / h, 0, (-6 * e.EI) / h ** 2, (4 * e.EI) / h],
    ];
    const T = [
      [c, s, 0, 0, 0, 0],
      [-s, c, 0, 0, 0, 0],
      [0, 0, 1, 0, 0, 0],
      [0, 0, 0, c, s, 0],
      [0, 0, 0, -s, c, 0],
      [0, 0, 0, 0, 0, 1],
    ];
    // fixed-end forces (local, on the piece) from loads over this piece: UDL pieces use the mid-piece intensity
    const fF = [0, 0, 0, 0, 0, 0];
    for (const l of e.loads) {
      if (l.type !== 'udl' || l.x2 <= e.x1 + 1e-12 || l.x1 >= e.x2 - 1e-12) continue;
      const w = (x) => l.w1 + ((l.w2 - l.w1) * (x - l.x1)) / (l.x2 - l.x1); // acts in −y local
      const [wa, wb] = [w(e.x1), w(e.x2)];
      fF[1] += (h * (7 * wa + 3 * wb)) / 20;
      fF[2] += (h * h * (3 * wa + 2 * wb)) / 60;
      fF[4] += (h * (3 * wa + 7 * wb)) / 20;
      fF[5] -= (h * h * (2 * wa + 3 * wb)) / 60;
    }
    e.k = k;
    e.T = T;
    e.fF = fF;
    const dofs = [3 * e.n1, 3 * e.n1 + 1, 3 * e.n1 + 2, 3 * e.n2, 3 * e.n2 + 1, 3 * e.n2 + 2];
    e.dofs = dofs;
    for (let r = 0; r < 6; r++) {
      for (let cI = 0; cI < 6; cI++) {
        let v = 0;
        for (let a1 = 0; a1 < 6; a1++) for (let b1 = 0; b1 < 6; b1++) v += T[a1][r] * k[a1][b1] * T[b1][cI];
        K[dofs[r]][dofs[cI]] += v;
      }
      let g = 0;
      for (let a1 = 0; a1 < 6; a1++) g += T[a1][r] * fF[a1];
      P[dofs[r]] -= g;
    }
  }
  // point loads at the nodes we placed (−y local = down on a beam, right on a column)
  for (const e of elems) {
    for (const l of e.loads) {
      if (l.type !== 'point' || Math.abs(l.a - e.x2) > 1e-12) continue;
      const c = (e.q.x - e.p.x) / e.L;
      const s = (e.q.y - e.p.y) / e.L;
      P[3 * e.n2] += l.P * s; // −y_local = (s, −c)
      P[3 * e.n2 + 1] -= l.P * c;
    }
  }
  for (const l of f.loads) {
    const k3 = 3 * idx.get(l.node);
    P[k3] += l.Fx;
    P[k3 + 1] += l.Fy;
    P[k3 + 2] -= l.M ?? 0; // clockwise + → anticlockwise dof
  }
  const fixed = new Map();
  for (const s of f.supports) {
    const k3 = 3 * idx.get(s.node);
    if (s.type !== 'roller') fixed.set(k3, 0);
    fixed.set(k3 + 1, -(s.settle ?? 0));
    if (s.type === 'fixed') fixed.set(k3 + 2, -(s.rotate ?? 0)); // clockwise + → anticlockwise dof
  }
  const free = [...Array(N).keys()].filter((d) => !fixed.has(d));
  const Kff = free.map((r) => free.map((c) => K[r][c]));
  const rhs = free.map((r) => P[r] - [...fixed].reduce((acc, [c, v]) => acc + K[r][c] * v, 0));
  const d = new Array(N).fill(0);
  for (const [c, v] of fixed) d[c] = v;
  solve(Kff, rhs).forEach((v, i) => (d[free[i]] = v));
  // end moments of each original member (clockwise +), at its left/bottom and right/top ends
  const out = new Map();
  for (const mem of f.members) {
    const pieces = elems.filter((e) => e.mem === mem);
    const end = (e, which) => {
      const dl = e.T.map((row) => row.reduce((acc, v, c) => acc + v * d[e.dofs[c]], 0));
      const fl = e.k.map((row, r) => row.reduce((acc, v, c) => acc + v * dl[c], 0) + e.fF[r]);
      return which === 0 ? -fl[2] : -fl[5];
    };
    const first = pieces.find((e) => e.x1 === 0);
    const last = pieces.find((e) => Math.abs(e.x2 - e.L) < 1e-12);
    out.set(`${first.p.label}${first.q.label}`, [end(first, 0), end(last, 1)]);
  }
  return out;
}

function assertMatchesReference(f, label, tol = 1e-3) {
  const a = F.analyzeFrame(f);
  assert.ok(a.ok, `${label}: ${a.message}`);
  const ref = reference(f);
  for (const [m, [r0, r1]] of ref) {
    const [m0, m1] = endM(a, m);
    close(m0, r0, tol * Math.max(1, Math.abs(r0)), `${label}: M at the start of ${m}`);
    close(m1, r1, tol * Math.max(1, Math.abs(r1)), `${label}: M at the end of ${m}`);
  }
  return a;
}

function assertEquilibrium(a, label) {
  const f = a.model;
  let Fx = 0;
  let Fy = 0;
  let Mo = 0; // clockwise about the origin
  const at = (x, y, fx, fy) => {
    Fx += fx;
    Fy += fy;
    Mo += -(x * fy - y * fx);
  };
  for (const l of f.loads) {
    const j = M.jointById(f, l.node);
    at(j.x, j.y, l.Fx, l.Fy);
    Mo += l.M ?? 0;
  }
  for (const m of a.members) {
    for (const q of m.loads) {
      const { W, Wa } = F.loadTotals([q]);
      if (!W) continue;
      const x = Wa / W;
      at(m.i.x + m.dir[0] * x, m.i.y + m.dir[1] * x, -m.yp[0] * W, -m.yp[1] * W);
    }
  }
  for (const r of a.reactions) {
    if (r.kind === 'H') at(r.joint.x, r.joint.y, r.value, 0);
    if (r.kind === 'V') at(r.joint.x, r.joint.y, 0, r.value);
    if (r.kind === 'M') Mo += r.value;
  }
  close(Fx, 0, 1e-6, `${label}: ΣFx`);
  close(Fy, 0, 1e-6, `${label}: ΣFy`);
  close(Mo, 0, 1e-6, `${label}: ΣM`);
  // every equation of the method is satisfied, and the deflection meets every joint
  for (const e of a.equations) {
    const v = e.lhs.c + e.lhs.a.reduce((s, c, u) => s + c * a.X[u], 0);
    close(v, e.rhs, 1e-6, `${label}: ${e.kind} equation`);
  }
  for (const m of a.core) {
    const end = F.pieceAt(m.deflection, m.L);
    const dj = a.displacement.get(m.j.id);
    close(end.v, dj[0] * m.yp[0] + dj[1] * m.yp[1], 1e-9, `${label}: ${m.label} deflection meets ${m.j.label}`);
    close(end.slope, -a.rotation(m.j), 1e-9, `${label}: ${m.label} slope meets ${m.j.label}`);
  }
}

// ───────── fixed-end moments ─────────

test('fixed-end moments match the standard table', () => {
  const [ua, ub] = F.fixedEndMoments({ type: 'udl', x1: 0, x2: 6, w1: 10, w2: 10 }, 6);
  close(ua, -30, 1e-9, 'UDL left −wL²/12');
  close(ub, 30, 1e-9, 'UDL right +wL²/12');
  const [pa, pb] = F.fixedEndMoments({ type: 'point', a: 2, P: 9 }, 6);
  close(pa, (-9 * 2 * 16) / 36, 1e-9, '−Pab²/L²');
  close(pb, (9 * 4 * 4) / 36, 1e-9, '+Pa²b/L²');
  const [ta, tb] = F.fixedEndMoments({ type: 'udl', x1: 0, x2: 6, w1: 0, w2: 10 }, 6);
  close(ta, (-10 * 36) / 30, 1e-9, 'triangle −wL²/30');
  close(tb, (10 * 36) / 20, 1e-9, 'triangle +wL²/20');
});

// ───────── continuous beams ─────────

test('two equal spans, UDL: M_B = −wL²/8, same as the beam module', () => {
  const f = frame({
    joints: { A: [0, 0], B: [6, 0], C: [12, 0] },
    members: [['A', 'B'], ['B', 'C']],
    supports: { A: 'pin', B: 'roller', C: 'roller' },
    mloads: [
      ['AB', { type: 'udl', x1: 0, x2: 6, w1: 10, w2: 10 }],
      ['BC', { type: 'udl', x1: 0, x2: 6, w1: 10, w2: 10 }],
    ],
  });
  const a = assertMatchesReference(f, 'two spans');
  close(endM(a, 'AB')[1], 45, 1e-9, 'M_BA (clockwise +)');
  close(endM(a, 'BC')[0], -45, 1e-9, 'M_BC');
  close(endM(a, 'AB')[0], 0, 1e-9, 'M_AB at the pin');
  assert.deepEqual(a.unknowns.map((u) => u.kind), ['theta', 'theta', 'theta']);
  const V = (label) => a.reactions.find((r) => r.joint.label === label && r.kind === 'V').value;
  close(V('A'), 22.5, 1e-9, 'V_A');
  close(V('B'), 75, 1e-9, 'V_B');
  assertEquilibrium(a, 'two spans');
});

test('fixed end, unequal spans and I, point load: matches the stiffness method', () => {
  const f = frame({
    joints: { A: [0, 0], B: [5, 0], C: [12, 0] },
    members: [['A', 'B', 2], ['B', 'C', 1]],
    supports: { A: 'fixed', B: 'roller', C: 'pin' },
    mloads: [
      ['AB', { type: 'point', a: 2, P: 30 }],
      ['BC', { type: 'udl', x1: 1, x2: 5, w1: 8, w2: 4 }],
    ],
  });
  assertEquilibrium(assertMatchesReference(f, 'unequal spans'), 'unequal spans');
});

test('overhang is found by statics and matches the beam module', () => {
  const f = frame({
    joints: { A: [0, 0], B: [8, 0], C: [10, 0] },
    members: [['A', 'B'], ['B', 'C']],
    supports: { A: 'pin', B: 'roller' },
    loads: { C: [0, -10] },
    mloads: [['AB', { type: 'udl', x1: 0, x2: 8, w1: 4, w2: 4 }]],
  });
  const a = assertMatchesReference(f, 'overhang');
  assert.equal(a.overhangs.length, 1);
  close(endM(a, 'BC')[0], -20, 1e-9, 'M_BC = −10 × 2');
  const b = B.createBeam('same', 10);
  B.addSupport(b, 0, 'pin');
  B.addSupport(b, 8, 'roller');
  B.addLoad(b, { type: 'udl', x1: 0, x2: 8, w1: 4 });
  B.addLoad(b, { type: 'point', x: 10, P: 10 });
  const ab = B.analyzeBeam(b);
  const V = (label) => a.reactions.find((r) => r.joint.label === label && r.kind === 'V').value;
  close(V('A'), ab.reactions.find((r) => r.kind === 'V' && r.x === 0).value, 1e-9, 'V_A as the beam module');
  close(V('B'), ab.reactions.find((r) => r.kind === 'V' && r.x === 8).value, 1e-9, 'V_B as the beam module');
  // tip deflection as the beam module
  const tip = a.displacement.get(a.joints.find((j) => j.label === 'C').id);
  close(tip[1], ab.nodes.at(-1).v, 1e-9, 'tip deflection');
  assertEquilibrium(a, 'overhang');
});

test('support settlement: fixed–fixed beam, M = −6EIΔ/L² at both ends', () => {
  const f = frame({ joints: { A: [0, 0], B: [6, 0] }, members: [['A', 'B']], supports: { A: 'fixed', B: ['fixed', 0.01] } });
  const a = F.analyzeFrame(f);
  assert.ok(a.ok, a.message);
  const want = (-6 * F.frameEI(f) * 0.01) / 36;
  close(endM(a, 'AB')[0], want, 1e-9, 'M_AB');
  close(endM(a, 'AB')[1], want, 1e-9, 'M_BA');
});

test('settlement of an inner support in a continuous beam matches the stiffness method', () => {
  const f = frame({
    joints: { A: [0, 0], B: [6, 0], C: [14, 0] },
    members: [['A', 'B'], ['B', 'C', 1.5]],
    supports: { A: 'fixed', B: ['roller', 0.012], C: 'roller' },
    mloads: [['AB', { type: 'udl', x1: 0, x2: 6, w1: 12, w2: 12 }]],
  });
  assertEquilibrium(assertMatchesReference(f, 'settlement'), 'settlement');
});

test('a cantilever alone is pure statics', () => {
  const f = frame({ joints: { A: [0, 0], B: [4, 0] }, members: [['A', 'B']], supports: { A: 'fixed' }, loads: { B: [0, -10] } });
  const a = F.analyzeFrame(f);
  assert.ok(a.ok, a.message);
  assert.equal(a.unknowns.length, 0);
  close(endM(a, 'AB')[0], -40, 1e-9, 'M_A = −PL');
  close(a.displacement.get(a.joints[1].id)[1], (-10 * 64) / (3 * F.frameEI(f)), 1e-12, 'PL³/3EI');
  assertEquilibrium(a, 'cantilever');
});

// ───────── frames ─────────

test('portal frame without sway (symmetric): no Δ needed in the answer', () => {
  const f = frame({
    joints: { A: [0, 0], B: [0, 4], C: [6, 4], D: [6, 0] },
    members: [['A', 'B'], ['B', 'C', 2], ['C', 'D']],
    supports: { A: 'fixed', D: 'fixed' },
    mloads: [['BC', { type: 'udl', x1: 0, x2: 6, w1: 20, w2: 20 }]],
  });
  const a = assertMatchesReference(f, 'symmetric portal');
  close(a.unknowns.find((u) => u.kind === 'delta').value, 0, 1e-9, 'Δ = 0 by symmetry');
  assertEquilibrium(a, 'symmetric portal');
});

test('portal frame with sway: horizontal load, fixed bases', () => {
  const f = frame({
    joints: { A: [0, 0], B: [0, 4], C: [6, 4], D: [6, 0] },
    members: [['A', 'B'], ['B', 'C', 2], ['C', 'D']],
    supports: { A: 'fixed', D: 'fixed' },
    loads: { B: [20, 0] },
    mloads: [['BC', { type: 'point', a: 2, P: 30 }]],
  });
  const a = assertMatchesReference(f, 'sway portal');
  assert.deepEqual(a.unknowns.map((u) => u.kind), ['theta', 'theta', 'delta']);
  const H = a.reactions.filter((r) => r.kind === 'H').reduce((s, r) => s + r.value, 0);
  close(H, -20, 1e-9, 'the bases take the 20 kN');
  assertEquilibrium(a, 'sway portal');
});

test('portal with pinned bases, unequal columns and wind on a column', () => {
  const f = frame({
    joints: { A: [0, 0], B: [0, 5], C: [8, 5], D: [8, 2] },
    members: [['A', 'B'], ['B', 'C', 3], ['C', 'D', 1.5]],
    supports: { A: 'pin', D: 'pin' },
    mloads: [
      ['AB', { type: 'udl', x1: 0, x2: 5, w1: 4, w2: 4 }],
      ['BC', { type: 'udl', x1: 0, x2: 8, w1: 15, w2: 15 }],
    ],
  });
  assertEquilibrium(assertMatchesReference(f, 'pinned portal'), 'pinned portal');
});

test('two-bay frame, joint moment and an overhanging beam', () => {
  const f = frame({
    joints: { A: [0, 0], B: [0, 4], C: [5, 4], D: [5, 0], E: [10, 4], F: [10, 0], G: [12, 4] },
    members: [['A', 'B'], ['B', 'C', 2], ['C', 'D'], ['C', 'E', 2], ['E', 'F'], ['E', 'G']],
    supports: { A: 'fixed', D: 'pin', F: 'fixed' },
    loads: { B: [15, 0, 0], C: [0, 0, 12], G: [0, -8] },
    mloads: [
      ['BC', { type: 'udl', x1: 0, x2: 5, w1: 10, w2: 10 }],
      ['CE', { type: 'point', a: 3, P: 25 }],
    ],
  });
  const a = assertMatchesReference(f, 'two-bay');
  assert.equal(a.unknowns.filter((u) => u.kind === 'delta').length, 1, 'one sway for one beam level');
  assertEquilibrium(a, 'two-bay');
});

test('two-storey frame: one sway per storey', () => {
  const f = frame({
    joints: { A: [0, 0], B: [0, 4], C: [0, 7], D: [6, 7], E: [6, 4], F: [6, 0] },
    members: [['A', 'B'], ['B', 'C'], ['C', 'D'], ['D', 'E'], ['E', 'F'], ['B', 'E', 2]],
    supports: { A: 'fixed', F: 'fixed' },
    loads: { C: [10, 0], B: [20, 0] },
    mloads: [['BE', { type: 'udl', x1: 0, x2: 6, w1: 12, w2: 12 }]],
  });
  const a = assertMatchesReference(f, 'two-storey');
  assert.equal(a.unknowns.filter((u) => u.kind === 'delta').length, 2);
  assertEquilibrium(a, 'two-storey');
});

test('mechanisms, sloping members and loose parts are refused with a reason', () => {
  const rollers = frame({
    joints: { A: [0, 0], B: [0, 4], C: [6, 4], D: [6, 0] },
    members: [['A', 'B'], ['B', 'C'], ['C', 'D']],
    supports: { A: 'roller', D: 'roller' },
    loads: { B: [10, 0] },
  });
  assert.equal(F.analyzeFrame(rollers).ok, false);
  const sloped = frame({ joints: { A: [0, 0], B: [3, 4] }, members: [['A', 'B']], supports: { A: 'fixed' } });
  const s = F.analyzeFrame(sloped);
  assert.equal(s.ok, false);
  assert.match(s.message, /sloping/);
  const none = frame({ joints: { A: [0, 0], B: [3, 0] }, members: [['A', 'B']], supports: {} });
  assert.match(F.analyzeFrame(none).message, /supports/);
  assert.equal(F.analyzeFrame(F.createFrame()).status, 'empty');
});

test('every example matches the stiffness method and balances', () => {
  const dir = new URL('../examples/frames/', import.meta.url);
  for (const file of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const f = F.deserializeFrame(readFileSync(new URL(file, dir), 'utf8'));
    assertEquilibrium(assertMatchesReference(f, file), file);
  }
});

test('files round-trip', () => {
  const f = frame({
    joints: { A: [0, 0], B: [0, 4], C: [6, 4] },
    members: [['A', 'B'], ['B', 'C', 2]],
    supports: { A: 'fixed', C: ['roller', 0.005] },
    loads: { B: [5, 0, 3] },
    mloads: [['BC', { type: 'udl', x1: 1, x2: 4, w1: 2, w2: 6 }]],
  });
  const g = F.deserializeFrame(F.serializeFrame(f));
  assert.deepEqual(F.analyzeFrame(g).members.map((m) => m.M.map((v) => +v.toFixed(9))), F.analyzeFrame(f).members.map((m) => m.M.map((v) => +v.toFixed(9))));
  assert.throws(() => F.deserializeFrame('{"kind":"beam"}'), /isn't a frame/);
  void poly;
});

// ───────── the working sheet ─────────

import katex from '../vendor/katex/katex.mjs';
import { buildFrameWorking } from '../js/engine/frame-working.js';
import { figureHtml } from '../js/ui/figures.js';

/** Every formula must be valid LaTeX and every check must come out at zero. */
function assertValidSheet(sections, label) {
  const pieces = [];
  const inline = (text) => {
    if (typeof text === 'string') for (const m of text.matchAll(/\$([^$]+)\$/g)) pieces.push(m[1]);
  };
  for (const s of sections) {
    const cards = s.cards ?? [];
    const blocks = [...s.blocks, ...cards.flatMap((c) => c.blocks), ...(s.after ?? [])];
    cards.forEach((c) => inline(c.subtitle));
    for (const b of blocks) {
      if (b.tex) pieces.push(b.tex);
      inline(b.text);
      if (b.t === 'table') [...(b.head ?? []), ...(b.rows ?? []).flat()].forEach(inline);
      if (b.t === 'matrix') [...b.rows, ...b.cols, ...(b.vectors ?? []).map((v) => v.head)].forEach((t) => pieces.push(t));
      if (b.t === 'check') {
        const [, v] = b.tex.match(/= (-?[\d.]+) \\;\\checkmark/) ?? [];
        assert.equal(Number(v), 0, `${label} / ${s.id}: check is zero: ${b.tex}`);
      }
      if (b.t === 'fig') {
        const html = figureHtml(b);
        assert.ok(html.includes('<svg'), `${label}: ${b.caption}`);
        for (const bad of ['NaN', 'undefined', 'Infinity', 'null']) assert.ok(!html.includes(bad), `${label}: "${bad}" in ${b.caption}`);
      }
    }
  }
  for (const tex of pieces) assert.doesNotThrow(() => katex.renderToString(tex, { throwOnError: true }), `${label}: ${tex}`);
}

test('the working sheet: valid formulas, checks at zero, every figure draws', () => {
  const cases = {
    'two spans': frame({
      joints: { A: [0, 0], B: [6, 0], C: [12, 0] },
      members: [['A', 'B'], ['B', 'C']],
      supports: { A: 'pin', B: 'roller', C: 'roller' },
      mloads: [
        ['AB', { type: 'udl', x1: 0, x2: 6, w1: 10, w2: 10 }],
        ['BC', { type: 'udl', x1: 0, x2: 6, w1: 10, w2: 10 }],
      ],
    }),
    'settlement + overhang': frame({
      joints: { A: [0, 0], B: [5, 0], C: [9, 0], D: [11, 0] },
      members: [['A', 'B', 2], ['B', 'C'], ['C', 'D']],
      supports: { A: 'fixed', B: ['roller', 0.01], C: 'roller' },
      loads: { D: [0, -10] },
      mloads: [
        ['AB', { type: 'point', a: 2, P: 30 }],
        ['BC', { type: 'udl', x1: 0, x2: 4, w1: 0, w2: 12 }],
      ],
    }),
    'sway portal': frame({
      joints: { A: [0, 0], B: [0, 4], C: [6, 4], D: [6, 0] },
      members: [['A', 'B'], ['B', 'C', 2], ['C', 'D']],
      supports: { A: 'fixed', D: 'pin' },
      loads: { B: [20, 0, 0], C: [0, 0, -8] },
      mloads: [
        ['BC', { type: 'point', a: 2, P: 30 }],
        ['AB', { type: 'udl', x1: 1, x2: 4, w1: 5, w2: 2 }],
      ],
    }),
    'two-storey': frame({
      joints: { A: [0, 0], B: [0, 4], C: [0, 7], D: [6, 7], E: [6, 4], F: [6, 0] },
      members: [['A', 'B'], ['B', 'C'], ['C', 'D'], ['D', 'E'], ['E', 'F'], ['B', 'E', 2]],
      supports: { A: 'fixed', F: 'fixed' },
      loads: { C: [10, 0], B: [20, 0] },
      mloads: [['BE', { type: 'udl', x1: 0, x2: 6, w1: 12, w2: 12 }]],
    }),
    cantilever: frame({ joints: { A: [0, 0], B: [3, 0] }, members: [['A', 'B']], supports: { A: 'fixed' }, loads: { B: [0, -5, 2] } }),
  };
  const dir = new URL('../examples/frames/', import.meta.url);
  for (const file of readdirSync(dir).filter((x) => x.endsWith('.json'))) cases[file] = F.deserializeFrame(readFileSync(new URL(file, dir), 'utf8'));
  for (const [label, f] of Object.entries(cases)) {
    const a = F.analyzeFrame(f);
    assert.ok(a.ok, `${label}: ${a.message}`);
    const { sections } = buildFrameWorking(a);
    const ids = sections.map((s) => s.id);
    for (const id of ['structure', 'unknowns', 'fem', 'sdm', 'moments', 'shears', 'reactions', 'diagrams', 'answers']) assert.ok(ids.includes(id), `${label}: section ${id}`);
    if (a.unknowns.length) for (const id of ['equations', 'solve', 'checks']) assert.ok(ids.includes(id), `${label}: section ${id}`);
    assertValidSheet(sections, label);
  }
});

// ───────── the worked examples in the CEG 410 note (Dr Oyelade, slope-deflection chapter) ─────────

test('the CEG 410 note: every slope-deflection worked example (pp. 42–98)', () => {
  const load = (file) => {
    const a = F.analyzeFrame(F.deserializeFrame(readFileSync(new URL(`../examples/frames/${file}.json`, import.meta.url), 'utf8')));
    assert.ok(a.ok, `${file}: ${a.message}`);
    return a;
  };
  const near = (v, want, tol, msg) => assert.ok(Math.abs(v - want) <= tol, `${msg}: expected ${want} ± ${tol}, got ${v}`);
  const EIu = (a, label) => a.X[a.unknowns.findIndex((u) => (u.kind === 'theta' ? `θ${u.label}` : `Δ${u.label}`) === label)];
  const Mof = (a, X, Y) => {
    const m = a.members.find((q) => (q.i.label === X && q.j.label === Y) || (q.i.label === Y && q.j.label === X));
    assert.ok(m, `member ${X}${Y}`);
    return m.M[m.i.label === X ? 0 : 1];
  };
  const moments = (a, want, tol, file) => {
    for (const [k, v] of Object.entries(want)) near(Mof(a, k[0], k[1]), v, tol, `${file} M${k}`);
  };

  // Example 1: EIθB = 48.89, EIθC = −51.11
  let a = load('note-ex1-continuous-beam');
  near(EIu(a, 'θB'), 48.889, 0.001, 'Ex1 EIθB');
  near(EIu(a, 'θC'), -51.111, 0.001, 'Ex1 EIθC');
  moments(a, { AB: -2.22, BA: 75.56, BC: -75.56, CB: 71.11, CD: -71.11, DC: -5.56 }, 0.01, 'Ex1');

  // Example 2: no loads; B sinks 10 mm, C 5 mm, wall D turns 0.1 rad anticlockwise (EI = 8000 kN·m²)
  a = load('note-ex2-sinking-supports');
  near(a.EI, 8000, 1e-9, 'Ex2 EI');
  near(a.rotation(a.joints.find((j) => j.label === 'B')), -0.0073077, 1e-6, 'Ex2 θB');
  near(a.rotation(a.joints.find((j) => j.label === 'C')), 0.025577, 1e-6, 'Ex2 θC');
  moments(a, { AB: 0, BA: -35.9, CB: 123.59, DC: -458.46 }, 0.01, 'Ex2');

  // Example 3: loads + B sinks 10 mm (EI = 32000 kN·m²); the note gives θB = −1/402.4, θC = −1/464.4
  a = load('note-ex3-loads-and-settlement');
  near(1 / a.rotation(a.joints.find((j) => j.label === 'B')), -402.4, 0.5, 'Ex3 1/θB');
  near(1 / a.rotation(a.joints.find((j) => j.label === 'C')), -464.4, 0.5, 'Ex3 1/θC');
  moments(a, { AB: -139.84, BA: -46.35, BC: 46.35, CB: 83.44, CD: -83.44, DC: 14.53 }, 0.01, 'Ex3');

  // Example 4: frame with an overhang, no sway; shears 15.8, 24.2, 7.9, 12.1 kN
  a = load('note-ex4-frame-overhang');
  assert.equal(a.unknowns.length, 1);
  near(EIu(a, 'θB'), 5.556, 0.001, 'Ex4 EIθB');
  moments(a, { AB: -7.78, BA: 24.44, BC: -20, BE: -4.44, EB: 12.78 }, 0.01, 'Ex4');
  const R = (k, l) => a.reactions.find((r) => r.kind === k && r.joint.label === l).value;
  near(R('V', 'A'), 15.83, 0.01, 'Ex4 V at A');
  near(Math.abs(R('H', 'A')), 7.92, 0.01, 'Ex4 column shear above the load');
  near(Math.abs(R('H', 'E')), 12.08, 0.01, 'Ex4 column shear below the load');

  // Portal frame 1: EIδ = 9.2 (the note prints −9.2; its own moments need +9.2)
  a = load('note-portal1-sway');
  near(EIu(a, 'θB'), 20.43, 0.01, 'P1 EIθB');
  near(EIu(a, 'θC'), -19.14, 0.01, 'P1 EIθC');
  near(EIu(a, 'θD'), 13.02, 0.01, 'P1 EIθD');
  near(EIu(a, 'Δ'), 9.21, 0.01, 'P1 EIδ');
  moments(a, { AB: 5.96, BA: 14.14, BC: -14.14, CB: 16.08, CD: -16.08, DC: 0 }, 0.01, 'P1');

  // Portal frame 2: EIθB = 0.4148, EIθC = −0.044, EIδ = 1.42
  a = load('note-portal2-side-load');
  near(EIu(a, 'θB'), 0.4149, 0.001, 'P2 EIθB');
  near(EIu(a, 'θC'), -0.0446, 0.001, 'P2 EIθC');
  near(EIu(a, 'Δ'), 1.4186, 0.001, 'P2 EIδ');
});

test('a fixed support given a rotation: fixed–fixed beam, M = 4EIθ/L near, 2EIθ/L far', () => {
  const f = frame({ joints: { A: [0, 0], B: [5, 0] }, members: [['A', 'B']], supports: { A: ['fixed', 0, 0.002], B: 'fixed' } });
  const a = F.analyzeFrame(f);
  assert.ok(a.ok, a.message);
  const EI = a.EI;
  const [MAB, MBA] = endM(a, 'AB');
  assert.ok(Math.abs(MAB - (4 * EI * 0.002) / 5) < 1e-9);
  assert.ok(Math.abs(MBA - (2 * EI * 0.002) / 5) < 1e-9);
  assertEquilibrium(assertMatchesReference(f, 'turned support'), 'turned support');
  // the rotation survives saving and is dropped when the support stops being fixed
  const g = F.deserializeFrame(F.serializeFrame(f));
  assert.equal(g.supports[0].rotate, 0.002);
  F.setSupport(g, g.supports[0].node, 'pin');
  assert.equal(g.supports[0].rotate, undefined);
});
