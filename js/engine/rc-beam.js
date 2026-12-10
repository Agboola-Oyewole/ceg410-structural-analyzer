// Reinforced concrete beam design to BS 8110-1:1997 (rectangular section).
//
//   bending            cl 3.4.4.4: K, z, As; compression steel when K > K'
//   steel limits       Table 3.25 (min 0.13 % / 0.24 %, max 4 %)
//   bar spacing        cl 3.12.11 (min: aggregate + 5 mm; max: 47 000 / fs)
//   shear              cl 3.4.5, Tables 3.7 and 3.8: v, vc, links
//   deflection         cl 3.4.6, Tables 3.9–3.11: span / effective depth
//
// Each tension face (bottom at midspan for sagging, top at the support for
// hogging) is designed on its own. With bars on "auto", every bar size and
// count is tried and the lightest arrangement that fits one layer (and passes
// deflection) is kept, so d always matches the bars actually chosen.
//
// Units: mm, N/mm² (fcu, fy, stresses), kN·m (M), kN (V), m (span L).
// Pure maths, no DOM.

import { wrongPageMessage } from './file-kind.js';

export const MAIN_BARS = [12, 16, 20, 25, 32, 40];
/** Sizes tried on "auto": T16 and up, the usual main bars in a beam. */
export const AUTO_BARS = [16, 20, 25, 32, 40];
export const LINK_SIZES = [6, 8, 10, 12];
export const SUPPORT_TYPES = { simple: 'Simply supported', continuous: 'Continuous', cantilever: 'Cantilever' };
/** Basic span / effective depth ratios, rectangular sections (Table 3.9). */
export const BASIC_RATIO = { cantilever: 7, simple: 20, continuous: 26 };
/** K' for moment redistribution of 10 % or less (cl 3.4.4.4). */
export const K_LIMIT = 0.156;
export const ES = 200000;
export const HANGER = 12; // nominal top bars where no top steel is needed
const MAX_BARS_PER_LAYER = 5; // preferred most bars in one layer

export const barArea = (phi) => (Math.PI * phi * phi) / 4;
/** "T" for high-yield bars, "R" for mild steel (fy 250). */
export const barMark = (fy) => (fy < 300 ? 'R' : 'T');

export class DesignError extends Error {}

export function createDesign(title = 'Untitled beam') {
  return {
    kind: 'rc-beam',
    version: 1,
    meta: { title },
    // section (mm)
    b: 300,
    h: 500,
    cover: 25,
    // materials (N/mm², aggregate mm)
    fcu: 30,
    fy: 460,
    fyv: 250,
    agg: 20,
    edition: '1997', // '1997': 0.95 fy (γm = 1.05) · '1985': 0.87 fy (γm = 1.15)
    // span (m)
    L: 6,
    support: 'simple',
    // ultimate design forces
    Msag: 150, // kN·m, at midspan
    Mhog: 0, // kN·m, at the support
    V: 100, // kN, at the support
    // bars
    bar: 'auto', // bottom bars: 'auto' or a size in mm
    topBar: 'auto', // top bars over the support
    link: 8,
    legs: 2,
    source: null, // where the forces came from: { page, title }
  };
}

const NUMERIC = {
  b: [100, 2000, 'Width b'],
  h: [150, 3000, 'Depth h'],
  cover: [10, 100, 'Cover'],
  fcu: [20, 60, 'fcu'],
  fy: [250, 600, 'fy'],
  fyv: [250, 600, 'fyv'],
  agg: [5, 40, 'Aggregate size'],
  L: [0.5, 30, 'Span L'],
  Msag: [0, 1e5, 'M (sagging)'],
  Mhog: [0, 1e5, 'M (hogging)'],
  V: [0, 1e5, 'V'],
  link: [6, 16, 'Link size'],
  legs: [2, 8, 'Link legs'],
};

/** A problem with the input that stops the design, or null. */
export function checkInput(m) {
  for (const [key, [lo, hi, label]] of Object.entries(NUMERIC)) {
    const v = m[key];
    if (!Number.isFinite(v)) return `${label} must be a number.`;
    if (v < lo || v > hi) return `${label} must be between ${lo} and ${hi}.`;
  }
  if (!(m.support in SUPPORT_TYPES)) return 'Pick how the beam is supported.';
  if (m.support === 'cantilever' && !(m.Mhog > 0)) return 'A cantilever hogs: enter M over the support.';
  if (!(m.Msag > 0) && !(m.Mhog > 0)) return 'Enter a design moment: M at midspan (sagging) or over the support (hogging).';
  if (m.h - m.cover - m.link - 40 < 0.5 * m.h) return 'The cover and bars take up too much of the depth. Make h larger or the cover smaller.';
  if (m.b - 2 * (m.cover + m.link) < 2 * HANGER + m.agg + 5) return 'The beam is too narrow for two bars inside the links.';
  return null;
}

export function serializeDesign(m) {
  return JSON.stringify(m, null, 2);
}

export function deserializeDesign(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new DesignError("That file isn't valid JSON.");
  }
  if (raw?.kind !== 'rc-beam') throw new DesignError(wrongPageMessage(raw, 'rc-beam'));
  const m = createDesign(String(raw.meta?.title ?? 'Untitled beam'));
  for (const key of Object.keys(NUMERIC)) if (raw[key] !== undefined) m[key] = Number(raw[key]);
  if (raw.support in SUPPORT_TYPES) m.support = raw.support;
  if (raw.edition === '1985' || raw.edition === '1997') m.edition = raw.edition;
  for (const key of ['bar', 'topBar']) if (raw[key] === 'auto' || MAIN_BARS.includes(Number(raw[key]))) m[key] = raw[key] === 'auto' ? 'auto' : Number(raw[key]);
  if (raw.source && typeof raw.source === 'object') m.source = { page: String(raw.source.page ?? ''), title: String(raw.source.title ?? '') };
  const bad = checkInput(m);
  if (bad && !/design moment/.test(bad)) throw new DesignError(`That file has a problem: ${bad}`);
  return m;
}

// ───────────────────────── code factors ─────────────────────────

/** Partial factor for steel and the matching service-stress factor (eq 8 / cl 3.12.11.2.3). */
export function codeFactors(edition) {
  return edition === '1985' ? { gm: 1.15, gs: 0.87, fsk: 5 / 8 } : { gm: 1.05, gs: 0.95, fsk: 2 / 3 };
}

/** Least tension steel, Table 3.25 (rectangular beams): 0.24 % for fy 250, 0.13 % for fy 460. */
export const minSteelRatio = (fy) => (fy < 300 ? 0.0024 : 0.0013);

/** Design concrete shear stress vc, Table 3.8 (members with links). */
export function shearStressVc({ As, b, d, fcu }) {
  const p = Math.min((100 * As) / (b * d), 3);
  const depth = Math.max(400 / d, 1) ** 0.25;
  const grade = (Math.min(fcu, 40) / 25) ** (1 / 3);
  return { p, depth, grade, vc: (0.79 * p ** (1 / 3) * depth * grade) / 1.25 };
}

/** Modification factor for tension steel, Table 3.10 (eq 7). */
export function tensionFactor(fs, Mbd2) {
  const raw = 0.55 + (477 - fs) / (120 * (0.9 + Mbd2));
  return { raw, value: Math.min(raw, 2) };
}

/** Modification factor for compression steel, Table 3.11 (eq 8): ρ' = 100 As'/(bd). */
export function compressionFactor(rho) {
  const raw = 1 + rho / (3 + rho);
  return { raw, value: Math.min(raw, 1.5) };
}

// ───────────────────────── one tension face ─────────────────────────

/** Bars across one layer: clear gap between them and the limits on it. */
function layer(m, n, phi) {
  const inner = m.b - 2 * (m.cover + m.link);
  const clear = (inner - n * phi) / (n - 1);
  return { inner, clear, min: Math.max(phi, m.agg + 5) };
}

/** Lightest bars of one of `sizes` giving at least `area`, with their layout (compression bars). */
function pickBars(m, area, sizes) {
  const tries = sizes.map((phi) => {
    const n = Math.max(2, Math.ceil(area / barArea(phi) - 1e-9));
    return { phi, n, area: n * barArea(phi), ...layer(m, n, phi) };
  });
  const fits = (t) => t.clear >= t.min;
  const byArea = (a, b) => a.area - b.area || a.n - b.n;
  return [...tries.filter((t) => fits(t) && t.n <= MAX_BARS_PER_LAYER)].sort(byArea)[0] ?? [...tries.filter(fits)].sort(byArea)[0] ?? tries.at(-1);
}

/**
 * Bending of one face with tension bars of size phi: K, z, As and (if K > K')
 * the compression steel. Uses the code's simplified stress block (0.45 fcu over 0.9x).
 */
function bending(m, M, phi, f) {
  const { b, h, cover, link, fcu, fy } = m;
  const d = h - cover - link - phi / 2;
  const K = (M * 1e6) / (b * d * d * fcu);
  const out = { phi, d, K, Kd: K_LIMIT, M };
  if (K <= K_LIMIT) {
    const zRaw = d * (0.5 + Math.sqrt(0.25 - K / 0.9));
    out.zRaw = zRaw;
    out.z = Math.min(zRaw, 0.95 * d);
    out.zCapped = zRaw > 0.95 * d;
    out.x = (d - out.z) / 0.45;
    out.As = (M * 1e6) / (f.gs * fy * out.z);
    out.comp = null;
  } else {
    const zRaw = d * (0.5 + Math.sqrt(0.25 - K_LIMIT / 0.9));
    out.zRaw = zRaw;
    out.z = zRaw;
    out.zCapped = false;
    out.x = (d - out.z) / 0.45;
    // compression bars: their size sets d', which sets their stress
    const limit = 1 - (f.gs * fy) / ES / 0.0035; // d'/x up to which they yield (0.37 for fy 460)
    const trial = (phiC) => {
      const d2 = cover + link + phiC / 2;
      const ratio = d2 / out.x;
      const fsc = ratio <= limit ? f.gs * fy : Math.min(f.gs * fy, 0.0035 * (1 - ratio) * ES);
      const AsReq = ((K - K_LIMIT) * fcu * b * d * d) / (fsc * (d - d2));
      return { phi: phiC, d2, ratio, limit, fsc, AsReq };
    };
    const AsMinC = 0.002 * b * h; // Table 3.25: compression steel in a rectangular beam
    const size = pickBars(m, Math.max(trial(16).AsReq, AsMinC), AUTO_BARS.filter((s) => s <= 32)).phi;
    const c = trial(size);
    c.AsMin = AsMinC;
    c.bars = pickBars(m, Math.max(c.AsReq, AsMinC), [size]);
    c.AsProv = c.bars.area;
    out.comp = c;
    out.As = (K_LIMIT * fcu * b * d * d) / (f.gs * fy * out.z) + (c.AsReq * c.fsc) / (f.gs * fy);
  }
  out.AsMin = minSteelRatio(fy) * b * h;
  out.AsMax = 0.04 * b * h;
  out.AsReq = Math.max(out.As, out.AsMin);
  return out;
}

/** One arrangement: n bars of size phi on a face already worked out by bending(). */
function arrangement(m, bend, n, f, needDeflection) {
  const { phi, d } = bend;
  const area = n * barArea(phi);
  const fs = (f.fsk * m.fy * bend.As) / area; // service stress, βb = 1 (no redistribution)
  const lay = layer(m, n, phi);
  const max = Math.min(47000 / fs, 300);
  const t = { ...bend, n, area, fs, ...lay, max };
  t.fits = lay.clear >= lay.min;
  t.spacingOk = t.fits && lay.clear <= max;
  t.steelOk = area <= bend.AsMax && (!bend.comp || bend.comp.AsProv <= bend.AsMax);
  if (needDeflection) t.deflection = deflection(m, t);
  return t;
}

/** Span / effective depth check (cl 3.4.6) for the face that governs it. */
function deflection(m, t) {
  const basic = BASIC_RATIO[m.support];
  const Mbd2 = (t.M * 1e6) / (m.b * t.d * t.d);
  const mt = tensionFactor(t.fs, Mbd2);
  const rho = t.comp ? (100 * t.comp.AsProv) / (m.b * t.d) : 0;
  const mc = compressionFactor(rho);
  const longSpan = m.support !== 'cantilever' && m.L > 10 ? 10 / m.L : 1;
  const allowed = basic * mt.value * mc.value * longSpan;
  const actual = (m.L * 1000) / t.d;
  return { basic, Mbd2, mt, rho, mc, longSpan, allowed, actual, ok: actual <= allowed + 1e-9 };
}

/**
 * Design one tension face for moment M. `choice` is 'auto' or a bar size.
 * Tries a few counts of each size (more bars than strength needs can be
 * what passes deflection or the spacing limit) and keeps the best.
 */
function designFace(m, M, choice, f, needDeflection) {
  const sizes = choice === 'auto' ? AUTO_BARS : [Number(choice)];
  const options = [];
  for (const phi of sizes) {
    const bend = bending(m, M, phi, f);
    if (!(bend.d > 0)) continue;
    const n0 = Math.max(2, Math.ceil(bend.AsReq / barArea(phi) - 1e-9));
    for (let n = n0; n <= n0 + 4; n++) options.push(arrangement(m, bend, n, f, needDeflection));
  }
  const good = (t) => t.spacingOk && t.steelOk && (!needDeflection || t.deflection.ok);
  const byArea = (a, b) => a.area - b.area || a.n - b.n;
  const tiers = [
    (t) => good(t) && t.n <= MAX_BARS_PER_LAYER,
    good,
    (t) => t.spacingOk && t.steelOk && t.n <= MAX_BARS_PER_LAYER,
    (t) => t.spacingOk && t.steelOk,
    (t) => t.fits,
  ];
  // the fewest bars of the strength minimum, if nothing passes
  const fallback = options.filter((t) => t.n === Math.max(2, Math.ceil(t.AsReq / barArea(t.phi) - 1e-9))).sort((a, b) => b.clear - a.clear)[0];
  for (const tier of tiers) {
    const pick = options.filter(tier).sort(byArea)[0];
    if (pick) return pick;
  }
  return fallback;
}

// ───────────────────────── the whole beam ─────────────────────────

export function designBeam(m) {
  const bad = checkInput(m);
  if (bad) return { ok: false, status: 'invalid', message: bad, input: m };
  const f = codeFactors(m.edition);
  const cant = m.support === 'cantilever';
  const sag = !cant && m.Msag > 0 ? designFace(m, m.Msag, m.bar, f, true) : null; // a cantilever has no midspan sag
  const hog = m.Mhog > 0 ? designFace(m, m.Mhog, m.topBar, f, cant) : null;
  const deflFace = cant ? hog : sag;

  // shear at the support: d and As of the bars in tension there
  const sf = hog ?? sag;
  const vmax = Math.min(0.8 * Math.sqrt(m.fcu), 5);
  const v = (m.V * 1e3) / (m.b * sf.d);
  const c = shearStressVc({ As: sf.area, b: m.b, d: sf.d, fcu: m.fcu });
  const Asv = m.legs * barArea(m.link);
  let range;
  let need; // Asv / sv needed (mm²/mm)
  if (v < 0.5 * c.vc) [range, need] = ['nominal', (0.4 * m.b) / (f.gs * m.fyv)];
  else if (v < c.vc + 0.4) [range, need] = ['minimum', (0.4 * m.b) / (f.gs * m.fyv)];
  else [range, need] = ['design', (m.b * (v - c.vc)) / (f.gs * m.fyv)];
  const svReq = Asv / need;
  const svMax = 0.75 * sf.d;
  const sv = Math.floor(Math.min(svReq, svMax) / 25 + 1e-9) * 25;
  const vs = (Asv * f.gs * m.fyv) / (m.b * Math.max(sv, 1));
  const shear = { d: sf.d, face: sf === hog ? 'top' : 'bottom', As: sf.area, v, vmax, ...c, range, need, Asv, svReq, svMax, sv, vs, capacity: c.vc + vs, vOk: v <= vmax, svOk: sv >= 75 };

  const checks = [];
  const faceChecks = (t, where) => {
    if (!t) return;
    checks.push({ id: `bend-${where}`, label: `Bending ${where === 'sag' ? 'at midspan' : 'over the support'}`, ok: t.steelOk, text: !t.steelOk ? `K = ${r3(t.K)}: needs over 4 % steel, so make the beam bigger` : t.comp ? `K = ${r3(t.K)} > K' = 0.156: compression steel needed` : `K = ${r3(t.K)} ≤ K' = 0.156` });
    checks.push({ id: `steel-${where}`, label: 'Steel area', ok: t.area >= t.AsReq - 1e-6 && t.area <= t.AsMax, text: t.area <= t.AsMax ? `${Math.round(t.area)} mm² provided ≥ ${Math.round(t.AsReq)} needed` : `${Math.round(t.area)} mm² is over 4 % of bh (${Math.round(t.AsMax)})` });
    checks.push({ id: `spacing-${where}`, label: 'Bar spacing', ok: t.spacingOk, text: `clear gap ${Math.round(t.clear)} mm (${Math.round(t.min)} to ${Math.round(t.max)})` });
  };
  faceChecks(sag, 'sag');
  faceChecks(hog, 'hog');
  checks.push({ id: 'shear', label: 'Shear stress', ok: shear.vOk, text: `v = ${r2(v)} ${v <= vmax ? '≤' : '>'} ${r2(vmax)} N/mm²` });
  const linkText = !shear.vOk
    ? 'v is over the limit, so make the beam wider or deeper'
    : `${barMark(m.fyv)}${m.link} at ${sv} mm (needs ≤ ${Math.round(Math.min(svReq, svMax))})${shear.svOk ? '' : ': under 75 mm, so use bigger links or more legs'}`;
  checks.push({ id: 'links', label: 'Links', ok: shear.vOk && shear.svOk, text: linkText });
  if (deflFace) checks.push({ id: 'deflection', label: 'Deflection', ok: deflFace.deflection.ok, text: `L/d = ${r2(deflFace.deflection.actual)} ${deflFace.deflection.ok ? '≤' : '>'} ${r2(deflFace.deflection.allowed)}` });

  // what goes where (for the schedule and the section drawings)
  const mark = barMark(m.fy);
  const hanger = { n: 2, phi: HANGER, nominal: true };
  const bars = (t) => ({ n: t.n, phi: t.phi });
  const midTop = sag?.comp ? bars(sag.comp.bars) : hanger;
  const supBottom = hog?.comp ? bars(hog.comp.bars) : sag ? { n: Math.max(2, Math.ceil(sag.n / 2)), phi: sag.phi, continued: true } : hanger;
  const sections = [];
  if (sag) sections.push({ id: 'mid', title: 'At midspan', top: midTop, bottom: bars(sag), tension: 'bottom' });
  if (hog) sections.push({ id: 'support', title: 'Over the support', top: bars(hog), bottom: supBottom, tension: 'top' });
  const links = { phi: m.link, sv, legs: m.legs, mark: barMark(m.fyv) };

  const ok = checks.every((c) => c.ok);
  return { ok: true, design: ok, status: ok ? 'pass' : 'fail', input: m, f, sag, hog, deflFace, shear, checks, sections, links, mark };
}

const r2 = (v) => String(Math.round(v * 100) / 100);
const r3 = (v) => String(Math.round(v * 1000) / 1000);

/** "3T20" */
export const barsText = (bars, mark) => `${bars.n}${mark}${bars.phi}`;
