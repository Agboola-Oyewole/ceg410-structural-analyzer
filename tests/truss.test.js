import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import katex from '../vendor/katex/katex.mjs';
import * as M from '../js/engine/model.js';
import { analyzeTruss } from '../js/engine/truss.js';
import { jointBalance } from '../js/engine/truss-working.js';
import { analyzeSection } from '../js/engine/sections.js';

const example = (name) => M.deserialize(readFileSync(new URL(`../examples/${name}`, import.meta.url), 'utf8'));
const close = (actual, expected, tol = 0.01, msg) => assert.ok(Math.abs(actual - expected) <= tol, `${msg ?? ''} expected ${expected}, got ${actual}`);

/** Build a truss from compact data: joints [[label, x, y]], members ['AB'], supports {A: 'pin'}, loads {C: [Fx, Fy]}. */
function build(joints, members, supports, loads = {}) {
  const m = M.createModel('test');
  const id = {};
  for (const [label, x, y] of joints) id[label] = M.addJoint(m, x, y, label).id;
  for (const pair of members) {
    const [a, b] = pair.length === 2 ? [...pair] : pair.split('-');
    M.addMember(m, id[a], id[b]);
  }
  for (const [label, type] of Object.entries(supports)) M.setSupport(m, id[label], type);
  for (const [label, [Fx, Fy]] of Object.entries(loads)) M.setLoad(m, id[label], Fx, Fy);
  return m;
}

const force = (a, label) => {
  const mem = a.truss.members.find((m) => m.label === label || m.label === [...label].reverse().join(''));
  assert.ok(mem, `member ${label}`);
  return a.members.get(mem.id).N;
};
const reaction = (a, label, dir) => a.reactions.find((r) => r.joint.label === label && r.dir === dir)?.value;

/** Every joint must be in equilibrium with the computed forces. */
function assertEquilibrium(a) {
  for (const joint of a.truss.joints) {
    const b = jointBalance(a.truss, a, joint.id);
    let fx = 0;
    let fy = 0;
    for (const f of b.forces) {
      fx += f.value * f.ux;
      fy += f.value * f.uy;
    }
    close(fx, 0, 1e-6, `ΣFx at ${joint.label}`);
    close(fy, 0, 1e-6, `ΣFy at ${joint.label}`);
    for (const line of b.lines) {
      for (const src of [line.symbolic, line.numeric]) assert.doesNotThrow(() => katex.renderToString(src, { throwOnError: true }), src);
      assert.ok(line.numeric.endsWith('= 0\\;\\checkmark'), `joint ${joint.label} balances: ${line.numeric}`);
    }
  }
}

/** Every equation in the working must be valid LaTeX, and every check must come out at zero. */
function assertWorkingValid(a) {
  const all = [];
  for (const s of a.working.sections) {
    all.push(...s.blocks);
    for (const c of s.cards ?? []) all.push(...c.blocks);
  }
  for (const b of all) {
    const pieces = [];
    if (b.tex) pieces.push(b.tex);
    for (const text of [b.text, ...(b.rows ?? []).flat()]) {
      if (typeof text === 'string') for (const m of text.matchAll(/\$([^$]+)\$/g)) pieces.push(m[1]);
    }
    for (const tex of pieces) assert.doesNotThrow(() => katex.renderToString(tex, { throwOnError: true }), tex);
    if (b.t === 'check' && /\\checkmark/.test(b.tex)) {
      for (const m of b.tex.matchAll(/= (-?[\d.]+)\\;\\checkmark/g)) assert.equal(Number(m[1]), 0, `check: ${b.tex}`);
    }
  }
}

// ───────── textbook cases ─────────

test('Pratt truss: reactions, member forces and zero-force member', () => {
  const a = analyzeTruss(example('pratt-truss.json'));
  assert.equal(a.ok, true);
  assert.equal(a.status, 'determinate');
  assert.equal(a.method, 'statics');
  close(reaction(a, 'A', 'x'), 0);
  close(reaction(a, 'A', 'y'), 30);
  close(reaction(a, 'E', 'y'), 30);
  for (const m of ['AB', 'BC', 'CD', 'DE']) close(force(a, m), 30, 0.01, m);
  close(force(a, 'FG'), -40);
  close(force(a, 'GH'), -40);
  close(force(a, 'AF'), -42.43);
  close(force(a, 'HE'), -42.43);
  close(force(a, 'BF'), 20);
  close(force(a, 'DH'), 20);
  close(force(a, 'FC'), 14.14);
  close(force(a, 'HC'), 14.14);
  close(force(a, 'CG'), 0);
  assert.deepEqual(
    a.zero.map((z) => [z.joint.label, z.rule, z.members.map((m) => m.label)]),
    [['G', 2, ['CG']]],
  );
  assertEquilibrium(a);
  assertWorkingValid(a);
});

test('Pratt truss: statics and the stiffness method agree', () => {
  const a = analyzeTruss(example('pratt-truss.json'));
  for (const [, r] of a.members) close(r.N, r.stiffnessN, 1e-6);
  // Midspan sags, supports don't move vertically.
  const C = a.truss.joints.find((j) => j.label === 'C');
  assert.ok(a.displacements.get(C.id).v < 0);
  const A = a.truss.joints.find((j) => j.label === 'A');
  assert.equal(a.displacements.get(A.id).v, 0);
});

test('3-4-5 triangle with a 10 kN apex load', () => {
  const m = build(
    [
      ['A', 0, 0],
      ['B', 8, 0],
      ['C', 4, 3],
    ],
    ['AB', 'BC', 'AC'],
    { A: 'pin', B: 'roller' },
    { C: [0, -10] },
  );
  const a = analyzeTruss(m);
  assert.equal(a.status, 'determinate');
  close(reaction(a, 'A', 'y'), 5);
  close(reaction(a, 'B', 'y'), 5);
  close(force(a, 'AC'), -8.333);
  close(force(a, 'BC'), -8.333);
  close(force(a, 'AB'), 6.667);
  assertEquilibrium(a);
  assertWorkingValid(a);
});

test('Warren truss with a horizontal load: the pin takes the horizontal reaction', () => {
  const a = analyzeTruss(example('warren-truss.json'));
  assert.equal(a.ok, true);
  close(reaction(a, 'A', 'x'), -10);
  // ΣFy: total vertical load 60 kN
  close(reaction(a, 'A', 'y') + reaction(a, 'D', 'y'), 60);
  // ΣM_A (clockwise +): 30·4 + 30·8 + 10·3 (10 kN → at height 3 is clockwise about A) = V_D·12
  close(reaction(a, 'D', 'y'), (30 * 4 + 30 * 8 + 10 * 3) / 12);
  assertEquilibrium(a);
  assertWorkingValid(a);
});

test('roof truss: two zero-force verticals found by inspection', () => {
  const a = analyzeTruss(example('roof-truss.json'));
  const zero = a.zero.flatMap((z) => z.members.map((m) => m.label)).sort();
  assert.deepEqual(zero, ['BF', 'DH']);
  close(force(a, 'BF'), 0);
  close(force(a, 'DH'), 0);
  close(force(a, 'CG'), 10);
  assertEquilibrium(a);
  assertWorkingValid(a);
});

test('three rollers: moments about a point that is not a joint', () => {
  const m = build(
    [
      ['A', 0, 0],
      ['B', 8, 0],
      ['C', 4, 3],
    ],
    ['AB', 'BC', 'AC'],
    { A: 'roller', B: 'roller', C: 'rollerX' },
    { C: [0, -10], B: [6, 0] },
  );
  const a = analyzeTruss(m);
  assert.equal(a.status, 'determinate');
  close(reaction(a, 'C', 'x'), -6);
  // ΣM_A: V_B·8 = 10·4 − 6·3 (H_C = −6 at height 3, acting left → anticlockwise about A)
  close(reaction(a, 'B', 'y'), (10 * 4 - 6 * 3) / 8);
  close(reaction(a, 'A', 'y') + reaction(a, 'B', 'y'), 10);
  const reactions = a.working.sections.find((s) => s.id === 'reactions');
  assert.ok(reactions.blocks.some((b) => b.t === 'p' && /O = \(/.test(b.text)), 'uses a non-joint moment point');
  assertEquilibrium(a);
  assertWorkingValid(a);
});

test('two pins (r = 4) still solve joint by joint when m + r = 2j', () => {
  // A three-member arch-like truss: two pins, one free apex.
  const m = build(
    [
      ['A', 0, 0],
      ['B', 6, 0],
      ['C', 3, 4],
    ],
    ['AC', 'BC'],
    { A: 'pin', B: 'pin' },
    { C: [0, -12] },
  );
  const a = analyzeTruss(m);
  assert.equal(a.status, 'determinate');
  // Symmetric: each bar takes 6/sin θ in compression; sin θ = 4/5.
  close(force(a, 'AC'), -7.5);
  close(force(a, 'BC'), -7.5);
  close(reaction(a, 'A', 'x'), 4.5);
  close(reaction(a, 'B', 'x'), -4.5);
  assert.equal(a.working.sections.some((s) => s.id === 'reactions'), false, 'reactions come from the joints, not overall equilibrium');
  assertEquilibrium(a);
  assertWorkingValid(a);
});

// ───────── indeterminate and unstable ─────────

test('indeterminate three-bar hanger matches the closed-form answer', () => {
  // Bars from three pins down to D; equal EA. N_mid = P/(1 + 2cos³θ), N_side = N_mid·cos²θ.
  const m = build(
    [
      ['A', -3, 3],
      ['B', 0, 3],
      ['C', 3, 3],
      ['D', 0, 0],
    ],
    ['AD', 'BD', 'CD'],
    { A: 'pin', B: 'pin', C: 'pin' },
    { D: [0, -100] },
  );
  const a = analyzeTruss(m);
  assert.equal(a.status, 'indeterminate');
  assert.equal(a.determinacy.degree, 1);
  assert.equal(a.method, 'stiffness');
  const c = Math.SQRT1_2;
  const mid = 100 / (1 + 2 * c ** 3);
  close(force(a, 'BD'), mid);
  close(force(a, 'AD'), mid * c * c);
  close(force(a, 'CD'), mid * c * c);
  assertEquilibrium(a);
  assertWorkingValid(a);
});

test('Pratt truss with an extra diagonal is indeterminate to degree 1', () => {
  const m = example('pratt-truss.json');
  const id = (label) => m.joints.find((j) => j.label === label).id;
  M.addMember(m, id('G'), id('D'));
  const a = analyzeTruss(m);
  assert.equal(a.status, 'indeterminate');
  assert.equal(a.ok, true);
  close(reaction(a, 'A', 'y'), 30); // externally still determinate
  assertEquilibrium(a);
  assertWorkingValid(a);
});

test('a panel with no diagonal is caught even when m + r = 2j', () => {
  const m = example('pratt-truss.json');
  const id = (label) => m.joints.find((j) => j.label === label).id;
  const fc = m.members.find((mem) => mem.i === id('F') && mem.j === id('C'));
  M.removeMember(m, fc.id);
  M.addMember(m, id('G'), id('D')); // panel 3 now has two diagonals, panel 2 none
  assert.equal(M.trussDeterminacy(m).status, 'determinate');
  const a = analyzeTruss(m);
  assert.equal(a.ok, false);
  assert.equal(a.status, 'unstable');
  assert.match(a.message, /geometrically unstable/);
});

test('counting failures are reported without solving', () => {
  const m = example('pratt-truss.json');
  M.removeMember(m, m.members[0].id);
  const a = analyzeTruss(m);
  assert.equal(a.ok, false);
  assert.equal(a.status, 'unstable');
  assert.equal(analyzeTruss(M.createModel()).status, 'empty');
});

// ───────── method of sections ─────────

test('method of sections through the second Pratt panel', () => {
  const a = analyzeTruss(example('pratt-truss.json'));
  const s = analyzeSection(a, { x1: 4.5, y1: -1, x2: 4.5, y2: 4 });
  assert.equal(s.ok, true, s.message);
  const labels = s.cutMembers.map((id) => a.truss.memberById.get(id).label).sort();
  assert.deepEqual(labels, ['BC', 'FC', 'FG']);
  const freeLabels = [...s.free].map((id) => a.truss.jointOf(id).label).sort();
  assert.deepEqual(freeLabels, ['A', 'B', 'F']); // the smaller side
  const value = (label) => s.results.find((r) => a.truss.memberById.get(r.member).label === label).value;
  close(value('FG'), -40);
  close(value('BC'), 30);
  close(value('FC'), 14.14);

  // The other side gives the same forces.
  const flipped = analyzeSection(a, { x1: 4.5, y1: -1, x2: 4.5, y2: 4 }, -s.side);
  assert.equal(flipped.ok, true, flipped.message);
  assert.equal(flipped.free.size, 5);
  for (const r of flipped.results) assert.ok(r.match);
  for (const b of [...s.blocks, ...flipped.blocks]) if (b.tex) assert.doesNotThrow(() => katex.renderToString(b.tex, { throwOnError: true }), b.tex);
});

test('sections that cannot work say why', () => {
  const a = analyzeTruss(example('pratt-truss.json'));
  assert.match(analyzeSection(a, { x1: -5, y1: 10, x2: 20, y2: 10 }).message, /doesn't cross any member/);
  assert.match(analyzeSection(a, { x1: 4.5, y1: -1, x2: 4.5, y2: 1 }).message, /doesn't split the truss/);
  assert.match(analyzeSection(a, { x1: 3, y1: -1, x2: 3, y2: 4 }).message, /through joint/);
  // A slanted cut through four members.
  const four = analyzeSection(a, { x1: 2, y1: 3.5, x2: 7, y2: -0.5 });
  assert.equal(four.ok, false);
  assert.match(four.message, /at most 3 members/);
});
