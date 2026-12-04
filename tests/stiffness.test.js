// The matrix stiffness method (Working tab, last section).
// The textbook truss (Mau, Introduction to Structural Analysis, §1.4) must give
// the book's global stiffness matrix, and every example must produce steps
// whose formulas are valid and whose checks come out at zero.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import katex from '../vendor/katex/katex.mjs';
import * as M from '../js/engine/model.js';
import { analyzeTruss, assembleStiffness } from '../js/engine/truss.js';

const example = (name) => M.deserialize(readFileSync(new URL(`../examples/${name}`, import.meta.url), 'utf8'));
const close = (a, e, tol, msg) => assert.ok(Math.abs(a - e) <= tol, `${msg}: expected ${e}, got ${a}`);
const stiffnessSection = (a) => a.working.sections.find((s) => s.id === 'stiffness');
const STEPS = ['k-dofs', 'k-bars', 'k-members', 'k-assemble', 'k-supports', 'k-solve', 'k-forces', 'k-reactions', 'k-check'];

/** Every formula must be valid LaTeX, every matrix cell a number, and every check zero. */
function assertValid(section, label) {
  const pieces = [];
  const inline = (text) => {
    if (typeof text === 'string') for (const m of text.matchAll(/\$([^$]+)\$/g)) pieces.push(m[1]);
  };
  const matrix = (b) => {
    pieces.push(...b.rows, ...b.cols);
    inline(b.title);
    for (const v of b.vectors ?? []) {
      pieces.push(v.head);
      v.cells.forEach(inline);
    }
    for (const row of b.cells) for (const v of row) assert.ok(Number.isFinite(Number(v)), `${label}: matrix cell ${v}`);
  };
  const blocks = [...section.blocks, ...section.cards.flatMap((c) => c.blocks)];
  section.cards.forEach((c) => inline(c.subtitle));
  for (const b of blocks) {
    if (b.tex) pieces.push(b.tex);
    inline(b.text);
    if (b.t === 'table') (b.rows ?? []).flat().forEach(inline);
    if (b.t === 'matrix') matrix(b);
    if (b.t === 'matrices') b.items.forEach(matrix);
    if (b.t === 'check') {
      assert.match(b.tex, /\\checkmark/, `${label}: check passes: ${b.tex}`);
      for (const m of b.tex.matchAll(/= (-?[\d.]+)\\text\{ kN\}/g)) assert.equal(Number(m[1]), 0, `${label}: ${b.tex}`);
    }
  }
  for (const tex of pieces) assert.doesNotThrow(() => katex.renderToString(tex, { throwOnError: true }), `${label}: ${tex}`);
}

test('Mau §1.4: global stiffness matrix matches the book (MN/m = kN/mm)', () => {
  const a = analyzeTruss(example('mau-three-bar-truss.json'));
  assert.ok(a.ok, a.message);
  const K = assembleStiffness(a.truss).K.map((row) => row.map((v) => v / 1000)); // kN/m → kN/mm

  // EA/L = 70 GPa × 1430 mm² / 5000 mm = 20.02 (bars 12, 23), / 6000 mm = 16.683 (bar 13)
  const e1 = 20.02;
  const e3 = 100.1 / 6;
  const expected = [
    [0.36 * e1 + e3, 0.48 * e1, -0.36 * e1, -0.48 * e1, -e3, 0],
    [0.48 * e1, 0.64 * e1, -0.48 * e1, -0.64 * e1, 0, 0],
    [-0.36 * e1, -0.48 * e1, 0.72 * e1, 0, -0.36 * e1, 0.48 * e1],
    [-0.48 * e1, -0.64 * e1, 0, 1.28 * e1, 0.48 * e1, -0.64 * e1],
    [-e3, 0, -0.36 * e1, 0.48 * e1, 0.36 * e1 + e3, -0.48 * e1],
    [0, 0, 0.48 * e1, -0.64 * e1, -0.48 * e1, 0.64 * e1],
  ];
  for (let r = 0; r < 6; r++) {
    for (let c = 0; c < 6; c++) {
      close(K[r][c], expected[r][c], 1e-9, `K[${r + 1}][${c + 1}]`);
      close(K[r][c], K[c][r], 1e-12, `symmetry ${r + 1},${c + 1}`);
    }
    // a rigid shift of the whole truss needs no force
    close(K[r][0] + K[r][2] + K[r][4], 0, 1e-12, `row ${r + 1}, x columns`);
    close(K[r][1] + K[r][3] + K[r][5], 0, 1e-12, `row ${r + 1}, y columns`);
  }

  // the numbers printed in the book (1 decimal place)
  const book = { '0,0': 23.9, '0,1': 9.6, '0,2': -7.2, '0,3': -9.6, '0,4': -16.7, '1,1': 12.8, '2,2': 14.4, '3,3': 25.6 };
  for (const [key, value] of Object.entries(book)) {
    const [r, c] = key.split(',').map(Number);
    close(K[r][c], value, 0.06, `book K[${r + 1}][${c + 1}]`);
  }
});

test('Mau §1.4 with a pin, a roller and 100 kN down at joint 2', () => {
  const a = analyzeTruss(example('mau-three-bar-truss.json'));
  assert.equal(a.method, 'statics');
  const N = (label) => a.members.get(a.truss.members.find((m) => m.label === label).id);
  close(N('12').N, -62.5, 1e-9, 'N12 (compression)');
  close(N('23').N, -62.5, 1e-9, 'N23 (compression)');
  close(N('13').N, 37.5, 1e-9, 'N13 (tension)');
  for (const label of ['12', '23', '13']) close(N(label).stiffnessN, N(label).N, 1e-9, `matrix N${label} = joints N${label}`);
  const R = Object.fromEntries(a.reactions.map((r) => [`${r.dir === 'x' ? 'H' : 'V'}${r.joint.label}`, r.value]));
  close(R.V1, 50, 1e-9, 'V1');
  close(R.V3, 50, 1e-9, 'V3');
  close(R.H1, 0, 1e-9, 'H1');
  const d = a.stiffness.d.map((v) => v * 1000); // mm
  close(d[2], 1.124, 5e-4, 'u2');
  close(d[3], -4.745, 5e-4, 'v2');
  close(d[4], 2.248, 5e-4, 'u3');
});

test('the sheet shows the book’s first row of [K] and crosses out the supports', () => {
  const a = analyzeTruss(example('mau-three-bar-truss.json'));
  const cards = stiffnessSection(a).cards;
  const full = cards.find((c) => c.id === 'k-assemble').blocks.find((b) => b.t === 'matrix');
  assert.deepEqual(full.cells[0], ['23.89', '9.61', '-7.21', '-9.61', '-16.68', '0']);
  const [struck, reduced] = cards.find((c) => c.id === 'k-supports').blocks.filter((b) => b.t === 'matrix');
  assert.deepEqual(struck.strike, [0, 1, 5], 'pin at 1 stops u1, v1; roller at 3 stops v3');
  assert.equal(reduced.cells.length, 3, 'K_ff is 3 × 3');
});

test('every example: nine matrix-method steps with valid formulas', () => {
  const files = readdirSync(new URL('../examples/', import.meta.url)).filter((f) => f.endsWith('.json'));
  assert.ok(files.length >= 4);
  for (const file of files) {
    const a = analyzeTruss(example(file));
    assert.ok(a.ok, `${file}: ${a.message}`);
    const section = stiffnessSection(a);
    assert.deepEqual(section.cards.map((c) => c.id), STEPS, file);
    assertValid(section, file);
  }
});

test('an indeterminate truss: the matrix method gives the answer and every joint balances', () => {
  // a square with both diagonals: one redundant bar
  const m = M.createModel('square');
  const [A, B, C, D] = [[0, 0, 'A'], [4, 0, 'B'], [4, 3, 'C'], [0, 3, 'D']].map(([x, y, l]) => M.addJoint(m, x, y, l));
  for (const [i, j] of [[A, B], [B, C], [C, D], [D, A], [A, C], [B, D]]) M.addMember(m, i.id, j.id);
  M.setSupport(m, A.id, 'pin');
  M.setSupport(m, B.id, 'roller');
  M.setLoad(m, C.id, 10, -20);
  const a = analyzeTruss(m);
  assert.equal(a.method, 'stiffness');
  const section = stiffnessSection(a);
  assert.deepEqual(section.cards.map((c) => c.id), STEPS);
  assertValid(section, 'indeterminate');
});

test('no supports: the sheet still shows the unconstrained [K] (the book’s page) and stops at step 5', () => {
  const m = example('mau-three-bar-truss.json');
  m.supports = [];
  const a = analyzeTruss(m);
  assert.equal(a.ok, false);
  const section = stiffnessSection(a);
  assert.ok(section, 'the matrix section is shown even though the truss is unstable');
  assert.deepEqual(section.cards.map((c) => c.id), STEPS.slice(0, 5));
  assert.match(section.cards.at(-1).blocks[0].text, /No supports/);
  assertValid(section, 'no supports');
});

test('a mechanism: the sheet stops at step 6 and says why', () => {
  const m = M.createModel('square, no diagonal');
  const [A, B, C, D] = [[0, 0, 'A'], [4, 0, 'B'], [4, 3, 'C'], [0, 3, 'D']].map(([x, y, l]) => M.addJoint(m, x, y, l));
  for (const [i, j] of [[A, B], [B, C], [C, D], [D, A]]) M.addMember(m, i.id, j.id);
  M.setSupport(m, A.id, 'pin');
  M.setSupport(m, B.id, 'roller');
  M.setLoad(m, C.id, 10, 0);
  const a = analyzeTruss(m);
  assert.equal(a.ok, false);
  // m + r < 2j here, so the count already says unstable; the matrix still shows why
  const section = stiffnessSection(a);
  assert.ok(section, 'the matrix section is shown');
  assert.equal(section.cards.at(-1).id, 'k-solve');
  assert.match(section.cards.at(-1).blocks[0].text, /mechanism/);
  assertValid(section, 'mechanism');
});
