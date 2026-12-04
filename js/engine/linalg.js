// Linear algebra for the analysis engine.
//
// Every method in this course ends in a set of simultaneous equations
// ([K]{x} = {b}): joint equilibrium, slope-deflection joint/shear
// equations, stiffness equations. We solve them with Gaussian elimination
// and partial pivoting, written out here so it can be explained line by line.

export class SingularMatrixError extends Error {
  constructor(message, { column } = {}) {
    super(message);
    this.name = 'SingularMatrixError';
    this.column = column;
  }
}

export function zeros(rows, cols = rows) {
  return Array.from({ length: rows }, () => new Array(cols).fill(0));
}

export function identity(n) {
  const I = zeros(n);
  for (let i = 0; i < n; i++) I[i][i] = 1;
  return I;
}

export function matVec(A, x) {
  return A.map((row) => row.reduce((sum, a, j) => sum + a * x[j], 0));
}

/**
 * Solve A·x = b.
 *
 * Step 1 (forward elimination): for each column k, swap up the row with the
 *   largest |A[i][k]| (partial pivoting, which keeps round-off small), then
 *   subtract multiples of that pivot row to make every entry below it zero.
 * Step 2 (back substitution): solve the resulting upper-triangular system
 *   from the last unknown upwards.
 *
 * Throws SingularMatrixError when a column has no usable pivot. For a
 * structure that means it's a mechanism (geometrically unstable).
 *
 * @param {number[][]} A  n×n coefficient matrix (not modified)
 * @param {number[]} b    right-hand side, length n (not modified)
 * @param {{ relTol?: number }} [options]
 * @returns {number[]} x
 */
export function solve(A, b, { relTol = 1e-10 } = {}) {
  const n = b.length;
  if (!Array.isArray(A) || A.length !== n || A.some((row) => !Array.isArray(row) || row.length !== n)) {
    throw new RangeError(`solve: expected an ${n}×${n} matrix to match b`);
  }
  if (n === 0) return [];

  const M = A.map((row) => row.slice());
  const y = b.slice();

  let scale = 0;
  for (const row of M) for (const v of row) scale = Math.max(scale, Math.abs(v));
  if (scale === 0) throw new SingularMatrixError('The coefficient matrix is all zeros.', { column: 0 });
  const tol = relTol * scale;

  // Forward elimination with partial pivoting
  for (let k = 0; k < n; k++) {
    let p = k;
    let best = Math.abs(M[k][k]);
    for (let i = k + 1; i < n; i++) {
      const v = Math.abs(M[i][k]);
      if (v > best) {
        best = v;
        p = i;
      }
    }
    if (best <= tol) {
      throw new SingularMatrixError(`The equations are singular: no usable pivot in column ${k + 1}.`, { column: k });
    }
    if (p !== k) {
      [M[k], M[p]] = [M[p], M[k]];
      [y[k], y[p]] = [y[p], y[k]];
    }
    for (let i = k + 1; i < n; i++) {
      const factor = M[i][k] / M[k][k];
      if (factor === 0) continue;
      M[i][k] = 0;
      for (let j = k + 1; j < n; j++) M[i][j] -= factor * M[k][j];
      y[i] -= factor * y[k];
    }
  }

  // Back substitution
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = y[i];
    for (let j = i + 1; j < n; j++) sum -= M[i][j] * x[j];
    x[i] = sum / M[i][i];
  }
  return x;
}
