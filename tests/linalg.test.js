import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solve, matVec, identity, SingularMatrixError } from '../js/engine/linalg.js';

const close = (actual, expected, tol = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= tol * Math.max(1, Math.abs(expected)), `${actual} ≠ ${expected}`);

test('solves a textbook 3×3 system', () => {
  // 2x + y − z = 8, −3x − y + 2z = −11, −2x + y + 2z = −3  →  x = 2, y = 3, z = −1
  const x = solve(
    [
      [2, 1, -1],
      [-3, -1, 2],
      [-2, 1, 2],
    ],
    [8, -11, -3],
  );
  [2, 3, -1].forEach((v, i) => close(x[i], v));
});

test('pivots when a leading diagonal entry is zero', () => {
  const x = solve(
    [
      [0, 1],
      [1, 0],
    ],
    [3, 4],
  );
  close(x[0], 4);
  close(x[1], 3);
});

test('leaves its inputs untouched', () => {
  const A = [
    [4, 1],
    [2, 3],
  ];
  const b = [1, 2];
  solve(A, b);
  assert.deepEqual(A, [
    [4, 1],
    [2, 3],
  ]);
  assert.deepEqual(b, [1, 2]);
});

test('identity returns the right-hand side', () => {
  assert.deepEqual(solve(identity(3), [5, -2, 7]), [5, -2, 7]);
});

test('detects a singular (mechanism) system', () => {
  assert.throws(
    () =>
      solve(
        [
          [1, 2],
          [2, 4],
        ],
        [3, 6],
      ),
    SingularMatrixError,
  );
  assert.throws(() => solve([[0]], [1]), SingularMatrixError);
});

test('handles stiffness-sized coefficients accurately', () => {
  // Deterministic pseudo-random, diagonally dominant 12×12 system with entries ~1e5
  let seed = 42;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31) * 2 - 1;
  const n = 12;
  const A = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1e6 : rand() * 1e5)));
  const xTrue = Array.from({ length: n }, () => rand() * 10);
  const x = solve(A, matVec(A, xTrue));
  xTrue.forEach((v, i) => close(x[i], v, 1e-8));
});

test('rejects mismatched dimensions', () => {
  assert.throws(() => solve([[1, 2]], [1]), RangeError);
  assert.deepEqual(solve([], []), []);
});
