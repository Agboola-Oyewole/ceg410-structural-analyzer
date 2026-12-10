// Beam analysis: support reactions, shear force V(x), bending moment M(x) and
// deflection for a straight beam along x (0 → L).
//
// Units: kN, m, kN·m; EI in kN·m².
// Signs (as in class):
//   loads   P (kN) and w (kN/m) positive downwards; applied moments positive clockwise
//   reactions  forces positive upwards; a fixed end's moment is stored as the
//              couple it puts on the beam, clockwise positive (shown with ↻ / ↺)
//   V(x)   positive when the forces left of the cut add up to an upward push
//   M(x)   positive when sagging (the forces left of the cut turn clockwise about it)
//
// Reactions come from the beam stiffness method (exact at the nodes for these
// loads), so determinate and indeterminate beams are handled alike. V(x) and
// M(x) are then exact polynomials, segment by segment, from statics.
//
// Pure module: no DOM.

import { wrongPageMessage } from './file-kind.js';
import { solve, SingularMatrixError } from './linalg.js';

export class BeamError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BeamError';
  }
}

export const BEAM_SUPPORTS = Object.freeze({
  pin: { label: 'Pin', unknowns: ['H', 'V'] },
  roller: { label: 'Roller', unknowns: ['V'] },
  fixed: { label: 'Fixed', unknowns: ['H', 'V', 'M'] },
});

export const DEFAULT_EI = 20000; // kN·m²: E = 200 GPa, I = 100 × 10⁶ mm⁴

const TOL = 1e-9;
let nextId = 1;
const newId = (prefix) => `${prefix}${Date.now().toString(36)}${(nextId++).toString(36)}`;

// ───────────────────────── model ─────────────────────────

export function createBeam(title = 'Untitled beam', L = 8) {
  return { app: 'ceg410-structural-analyzer', kind: 'beam', version: 1, meta: { title }, L, E: 200e6, I: 100e-6, supports: [], loads: [] };
}

export const beamEI = (b) => (b.E > 0 && b.I > 0 ? b.E * b.I : DEFAULT_EI);

export function addSupport(b, x, type = 'pin') {
  if (!BEAM_SUPPORTS[type]) throw new BeamError(`Unknown support "${type}".`);
  x = clampX(b, x);
  const existing = b.supports.find((s) => Math.abs(s.x - x) < 1e-6);
  if (existing) {
    existing.type = type;
    return existing;
  }
  const s = { id: newId('s'), x, type };
  b.supports.push(s);
  return s;
}

export function addLoad(b, load) {
  const l = { id: newId('l'), ...load };
  if (l.type === 'point' || l.type === 'moment') l.x = clampX(b, l.x);
  if (l.type === 'udl') {
    [l.x1, l.x2] = [clampX(b, Math.min(l.x1, l.x2)), clampX(b, Math.max(l.x1, l.x2))];
    if (l.x2 - l.x1 < 1e-6) throw new BeamError('A distributed load needs a length: drag along the beam.');
    l.w2 ??= l.w1;
  }
  b.loads.push(l);
  return l;
}

export function removeItem(b, id) {
  b.supports = b.supports.filter((s) => s.id !== id);
  b.loads = b.loads.filter((l) => l.id !== id);
}

export const itemById = (b, id) => b.supports.find((s) => s.id === id) ?? b.loads.find((l) => l.id === id) ?? null;

function clampX(b, x) {
  if (!Number.isFinite(x)) throw new BeamError('Position must be a number.');
  return Math.min(b.L, Math.max(0, Math.round(x * 1e6) / 1e6));
}

/** Change the span; anything past the new end is moved onto it. */
export function setLength(b, L) {
  if (!(L > 0)) throw new BeamError('The beam length must be greater than zero.');
  b.L = L;
  for (const s of b.supports) s.x = Math.min(s.x, L);
  for (const l of b.loads) {
    if ('x' in l) l.x = Math.min(l.x, L);
    if (l.type === 'udl') {
      l.x2 = Math.min(l.x2, L);
      l.x1 = Math.min(l.x1, l.x2);
    }
  }
  b.loads = b.loads.filter((l) => l.type !== 'udl' || l.x2 - l.x1 > 1e-6);
  const seen = new Set();
  b.supports = b.supports.filter((s) => (seen.has(s.x) ? false : seen.add(s.x)));
}

export function serializeBeam(b) {
  return JSON.stringify(b, null, 2);
}

export function deserializeBeam(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new BeamError("That file isn't valid JSON.");
  }
  if (raw?.kind !== 'beam') throw new BeamError(wrongPageMessage(raw, 'beam'));
  const b = createBeam(String(raw.meta?.title ?? 'Untitled beam'), Number(raw.L));
  if (!(b.L > 0)) throw new BeamError('The beam in that file has no length.');
  if (Number(raw.E) > 0) b.E = Number(raw.E);
  if (Number(raw.I) > 0) b.I = Number(raw.I);
  for (const s of raw.supports ?? []) addSupport(b, Number(s.x), s.type);
  for (const l of raw.loads ?? []) {
    if (l.type === 'point') addLoad(b, { type: 'point', x: Number(l.x), P: Number(l.P) });
    else if (l.type === 'moment') addLoad(b, { type: 'moment', x: Number(l.x), M: Number(l.M) });
    else if (l.type === 'udl') addLoad(b, { type: 'udl', x1: Number(l.x1), x2: Number(l.x2), w1: Number(l.w1), w2: Number(l.w2 ?? l.w1) });
  }
  return b;
}

// ───────────────────────── polynomials in x ─────────────────────────
// Coefficients low → high: [c0, c1, c2, c3] means c0 + c1·x + c2·x² + c3·x³.

export const poly = {
  add: (a, b) => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => (a[i] ?? 0) + (b[i] ?? 0)),
  scale: (a, k) => a.map((c) => c * k),
  at: (a, x) => a.reduceRight((acc, c) => acc * x + c, 0),
  deriv: (a) => a.slice(1).map((c, i) => c * (i + 1)),
  /** (x − s)^n expanded in powers of x. */
  shiftPow(s, n) {
    const out = new Array(n + 1).fill(0);
    let binom = 1;
    for (let k = 0; k <= n; k++) {
      out[k] = binom * (-s) ** (n - k);
      binom = (binom * (n - k)) / (k + 1);
    }
    return out;
  },
  clean: (a) => a.map((c) => (Math.abs(c) < 1e-9 ? 0 : c)),
  /** Antiderivative that is zero at x0. */
  integ(a, x0 = 0) {
    const F = [0, ...a.map((c, i) => c / (i + 1))];
    F[0] = -poly.at(F, x0);
    return F;
  },
};

/** Real roots of a polynomial (degree ≤ 3) strictly inside (lo, hi). */
export function rootsIn(a, lo, hi) {
  const f = (x) => poly.at(a, x);
  const out = [];
  const n = 64;
  let x0 = lo;
  let f0 = f(lo);
  for (let i = 1; i <= n; i++) {
    const x1 = lo + ((hi - lo) * i) / n;
    const f1 = f(x1);
    if (f0 === 0 && x0 > lo + 1e-9 && x0 < hi - 1e-9) out.push(x0);
    else if (f0 * f1 < 0) {
      let [a0, b0, fa] = [x0, x1, f0];
      for (let k = 0; k < 60; k++) {
        const m = (a0 + b0) / 2;
        const fm = f(m);
        if (fa * fm <= 0) b0 = m;
        else [a0, fa] = [m, fm];
      }
      out.push((a0 + b0) / 2);
    }
    [x0, f0] = [x1, f1];
  }
  return out.filter((x) => x > lo + 1e-6 && x < hi - 1e-6);
}

// ───────────────────────── analysis ─────────────────────────

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const letter = (i) => (i < 26 ? LETTERS[i] : `P${i + 1}`);

/** Key points: ends, supports, loads; each gets a letter, left to right. */
export function keyPoints(b) {
  const xs = [0, b.L, ...b.supports.map((s) => s.x)];
  for (const l of b.loads) {
    if (l.type === 'udl') xs.push(l.x1, l.x2);
    else xs.push(l.x);
  }
  const keys = [...new Set(xs.map((x) => Math.round(x * 1e6) / 1e6))].sort((p, q) => p - q);
  return keys.map((x, i) => ({ x, label: letter(i) }));
}

/** Determinacy and stability for a beam with transverse loads. */
export function beamDeterminacy(b) {
  const r = b.supports.reduce((n, s) => n + BEAM_SUPPORTS[s.type].unknowns.length, 0);
  const out = { r, eq: 3, degree: r - 3, status: 'determinate', message: '' };
  if (!b.supports.length) return { ...out, status: 'unstable', message: 'Add supports: a beam with none just falls.' };
  const fixed = b.supports.some((s) => s.type === 'fixed');
  const horizontal = b.supports.some((s) => s.type !== 'roller');
  const vertical = new Set(b.supports.map((s) => s.x)).size;
  if (!horizontal) return { ...out, status: 'unstable', message: 'Only rollers: nothing stops the beam sliding sideways. Make one support a pin.' };
  if (!fixed && vertical < 2) return { ...out, status: 'unstable', message: 'One pin alone lets the beam spin about it. Add a second support or make it fixed.' };
  if (out.degree < 0) return { ...out, status: 'unstable', message: 'Not enough supports.' };
  if (out.degree > 0) return { ...out, status: 'indeterminate', message: `Statically indeterminate to degree ${out.degree}: statics alone is not enough.` };
  return { ...out, message: 'Statically determinate: statics alone gives the reactions.' };
}

/**
 * Solve the beam. Returns { ok, status, message, … } — see the header for signs.
 */
export function analyzeBeam(b) {
  if (!b || !(b.L > 0)) return { ok: false, status: 'empty', message: 'Draw a beam to start.' };
  const L = b.L;
  const EI = beamEI(b);
  const det = beamDeterminacy(b);

  const points = keyPoints(b);
  const keys = points.map((p) => p.x);
  const labelAt = (x) => points.find((p) => Math.abs(p.x - x) < 1e-6)?.label ?? '?';
  const base = { L, EI, points, labelAt, determinacy: det, beam: b };

  if (det.status === 'unstable') return { ok: false, status: 'unstable', message: det.message, ...base };

  // ── stiffness solution on a mesh through every key point ──
  // (cubic beam elements with consistent loads are exact at the nodes, so the key points are enough)
  const mesh = keys;
  const nn = mesh.length;
  const node = (x) => mesh.findIndex((m) => Math.abs(m - x) < 1e-6);
  const K = Array.from({ length: 2 * nn }, () => new Array(2 * nn).fill(0));
  const F = new Array(2 * nn).fill(0); // dofs: v (up +), θ (anticlockwise +)
  for (let e = 0; e < nn - 1; e++) {
    const h = mesh[e + 1] - mesh[e];
    const c = EI / h ** 3;
    const ke = [
      [12, 6 * h, -12, 6 * h],
      [6 * h, 4 * h * h, -6 * h, 2 * h * h],
      [-12, -6 * h, 12, -6 * h],
      [6 * h, 2 * h * h, -6 * h, 4 * h * h],
    ];
    const d = [2 * e, 2 * e + 1, 2 * e + 2, 2 * e + 3];
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) K[d[i]][d[j]] += c * ke[i][j];
    // distributed loads over this element (consistent nodal loads; p = upward intensity)
    const xm = (mesh[e] + mesh[e + 1]) / 2;
    for (const l of b.loads) {
      if (l.type !== 'udl' || xm < l.x1 || xm > l.x2) continue;
      const wAt = (x) => l.w1 + ((l.w2 - l.w1) * (x - l.x1)) / (l.x2 - l.x1);
      const [p1, p2] = [-wAt(mesh[e]), -wAt(mesh[e + 1])];
      F[d[0]] += (h * (7 * p1 + 3 * p2)) / 20;
      F[d[1]] += (h * h * (3 * p1 + 2 * p2)) / 60;
      F[d[2]] += (h * (3 * p1 + 7 * p2)) / 20;
      F[d[3]] -= (h * h * (2 * p1 + 3 * p2)) / 60;
    }
  }
  for (const l of b.loads) {
    if (l.type === 'point') F[2 * node(l.x)] -= l.P;
    if (l.type === 'moment') F[2 * node(l.x) + 1] -= l.M; // clockwise load = negative anticlockwise
  }
  const fixedDofs = new Set();
  for (const s of b.supports) {
    fixedDofs.add(2 * node(s.x));
    if (s.type === 'fixed') fixedDofs.add(2 * node(s.x) + 1);
  }
  const free = [...Array(2 * nn).keys()].filter((i) => !fixedDofs.has(i));
  const d = new Array(2 * nn).fill(0);
  try {
    const df = solve(
      free.map((i) => free.map((j) => K[i][j])),
      free.map((i) => F[i]),
    );
    free.forEach((i, k) => (d[i] = df[k]));
  } catch (err) {
    if (err instanceof SingularMatrixError) return { ok: false, status: 'unstable', message: 'The beam can move without bending (a mechanism). Check the supports.', ...base };
    throw err;
  }
  const R = (i) => K[i].reduce((acc, k, j) => acc + k * d[j], 0) - F[i];

  // reactions, left to right
  const reactions = [];
  for (const s of [...b.supports].sort((p, q) => p.x - q.x)) {
    const lab = labelAt(s.x);
    if (s.type !== 'roller') reactions.push({ id: `${s.id}:H`, support: s, x: s.x, kind: 'H', label: lab, value: 0 });
    reactions.push({ id: `${s.id}:V`, support: s, x: s.x, kind: 'V', label: lab, value: clean(R(2 * node(s.x))) });
    if (s.type === 'fixed') reactions.push({ id: `${s.id}:M`, support: s, x: s.x, kind: 'M', label: lab, value: clean(-R(2 * node(s.x) + 1)) });
  }

  // ── V(x) and M(x), segment by segment, from the forces left of the cut ──
  const forces = [
    ...reactions.filter((r) => r.kind === 'V').map((r) => ({ kind: 'force', x: r.x, F: r.value, src: r })),
    ...reactions.filter((r) => r.kind === 'M').map((r) => ({ kind: 'couple', x: r.x, C: r.value, src: r })),
    ...b.loads.filter((l) => l.type === 'point').map((l) => ({ kind: 'force', x: l.x, F: -l.P, src: l })),
    ...b.loads.filter((l) => l.type === 'moment').map((l) => ({ kind: 'couple', x: l.x, C: l.M, src: l })),
  ];
  const segments = [];
  for (let i = 0; i < keys.length - 1; i++) {
    const [x0, x1] = [keys[i], keys[i + 1]];
    let V = [0];
    let M = [0];
    const terms = []; // what each force contributes (for the working)
    for (const f of forces) {
      if (f.x > x0 + 1e-9) continue;
      if (f.kind === 'force') {
        V = poly.add(V, [f.F]);
        M = poly.add(M, poly.scale(poly.shiftPow(f.x, 1), f.F));
        terms.push({ type: 'force', x: f.x, F: f.F, src: f.src });
      } else {
        M = poly.add(M, [f.C]);
        terms.push({ type: 'couple', x: f.x, C: f.C, src: f.src });
      }
    }
    for (const l of b.loads) {
      if (l.type !== 'udl' || l.x1 > x0 + 1e-9) continue;
      const k = (l.w2 - l.w1) / (l.x2 - l.x1);
      if (l.x2 <= x0 + 1e-9) {
        const { W, xbar } = resultant(l);
        V = poly.add(V, [-W]);
        M = poly.add(M, poly.scale(poly.shiftPow(xbar, 1), -W));
        terms.push({ type: 'resultant', W, xbar, src: l });
      } else {
        // the cut is inside the load: only the part from x1 to the cut acts
        V = poly.add(V, poly.add(poly.scale(poly.shiftPow(l.x1, 1), -l.w1), poly.scale(poly.shiftPow(l.x1, 2), -k / 2)));
        M = poly.add(M, poly.add(poly.scale(poly.shiftPow(l.x1, 2), -l.w1 / 2), poly.scale(poly.shiftPow(l.x1, 3), -k / 6)));
        terms.push({ type: 'partial', x1: l.x1, w1: l.w1, k, src: l });
      }
    }
    V = poly.clean(V);
    M = poly.clean(M);
    const zeroV = rootsIn(V, x0, x1);
    // deflection: EI v'' = M, starting from the node values at x0
    const [v0, t0] = [d[2 * i], d[2 * i + 1]];
    const theta = poly.add([t0], poly.scale(poly.integ(M, x0), 1 / EI));
    const v = poly.add(poly.add([v0], poly.scale(poly.shiftPow(x0, 1), t0)), poly.scale(poly.integ(poly.integ(M, x0), x0), 1 / EI));
    segments.push({ i, x0, x1, a: points[i], b: points[i + 1], V, M, theta, v, terms, zeroV, zeroM: rootsIn(M, x0, x1), zeroTheta: rootsIn(theta, x0, x1) });
  }
  /** The segment just left (side −1) or just right (+1) of x. */
  const segAt = (x, side = 1) =>
    side < 0
      ? (segments.find((q) => x > q.x0 + 1e-9 && x <= q.x1 + 1e-9) ?? segments[0])
      : (segments.find((q) => x >= q.x0 - 1e-9 && x < q.x1 - 1e-9) ?? segments.at(-1));
  /** V and M just left (side −1) or right (+1) of x. */
  const Vx = (x, side = 1) => clean(poly.at(segAt(x, side).V, x));
  const Mx = (x, side = 1) => clean(poly.at(segAt(x, side).M, x));

  // extremes
  const candidates = [];
  for (const s of segments) {
    for (const x of [s.x0, s.x1, ...s.zeroV]) candidates.push({ x, V: clean(poly.at(s.V, x)), M: clean(poly.at(s.M, x)) });
  }
  const maxBy = (key, sign) => candidates.reduce((best, c) => (sign * c[key] > sign * best[key] + 1e-9 ? c : best), candidates[0]);
  const absV = candidates.reduce((best, c) => (Math.abs(c.V) > Math.abs(best.V) + 1e-9 ? c : best), candidates[0]);
  const deflection = segments.flatMap((s) => Array.from({ length: 25 }, (_, k) => s.x0 + ((s.x1 - s.x0) * k) / 24).map((x) => ({ x, v: poly.at(s.v, x) })));
  const dCands = segments.flatMap((s) => [s.x0, s.x1, ...s.zeroTheta].map((x) => ({ x, v: clean(poly.at(s.v, x)) })));
  const dMax = dCands.reduce((best, p) => (Math.abs(p.v) > Math.abs(best.v) + 1e-12 ? p : best), dCands[0]);
  // exact end values of V just inside the beam (the end reactions count)
  const VEnds = [Vx(0, 1), Vx(L, -1)];

  return {
    ok: true,
    status: det.status,
    message: det.message,
    ...base,
    reactions,
    segments,
    V: Vx,
    M: Mx,
    VEnds,
    extremes: {
      Vabs: absV,
      Mmax: maxBy('M', 1),
      Mmin: maxBy('M', -1),
      contraflexure: segments.flatMap((s) => s.zeroM),
      deflection: dMax,
    },
    deflection,
    nodes: keys.map((x, k) => ({ x, v: d[2 * k], theta: d[2 * k + 1] })),
  };
}

/** Resultant of a distributed load and where it acts. */
export function resultant(l) {
  const len = l.x2 - l.x1;
  const W = ((l.w1 + l.w2) / 2) * len;
  const xbar = Math.abs(l.w1 + l.w2) < TOL ? (l.x1 + l.x2) / 2 : l.x1 + (len * (l.w1 + 2 * l.w2)) / (3 * (l.w1 + l.w2));
  return { W, xbar };
}

function clean(v) {
  return Math.abs(v) < 1e-9 ? 0 : v;
}
