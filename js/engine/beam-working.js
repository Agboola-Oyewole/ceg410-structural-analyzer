// Step-by-step working for a beam (the Working tab on the Beams page):
// the beam → determinacy → distributed loads as single forces → reactions →
// a cut in every segment for V(x) and M(x) → shear force and bending moment
// diagrams → deflection → answers. Every step carries a diagram.
//
// Blocks are the same as the truss sheet (p, note, eq, result, check, table, fig).

import { fmt } from '../core/format.js';
import { poly, resultant, BEAM_SUPPORTS } from './beam.js';

const n = (v, dp = 3) => fmt(v, dp);
const name = (label) => `\\mathrm{${label}}`;
const sym = (r) => `${r.kind}_{${name(r.label)}}`;
const kN = (v) => `${n(v, 2)}\\text{ kN}`;
const kNm = (v) => `${n(v, 2)}\\text{ kN}\\cdot\\text{m}`;
const arm = (from) => (Math.abs(from) < 1e-9 ? 'x' : `(x - ${n(from)})`);
const turn = (C) => (C >= 0 ? '↻' : '↺');

/** "a + b − c" from [{ s: ±1, tex }], dropping a leading "+". */
function joinTerms(terms) {
  if (!terms.length) return '0';
  return terms.map((t, i) => (t.s < 0 ? ` - ${t.tex}` : i ? ` + ${t.tex}` : t.tex)).join('');
}
const term = (v, body = '') => ({ s: v < 0 ? -1 : 1, tex: `${n(Math.abs(v))}${body}` });

/** A polynomial in x as TeX, highest power first: −2.5x² + 23x − 20. */
export function polyTex(a, dp = 3) {
  const parts = [];
  for (let k = a.length - 1; k >= 0; k--) {
    const c = a[k] ?? 0;
    if (Math.abs(c) < 0.5 * 10 ** -dp) continue;
    const mag = Math.abs(c);
    const coef = k > 0 && Math.abs(mag - 1) < 1e-9 ? '' : fmt(mag, dp);
    const pow = k === 0 ? '' : k === 1 ? 'x' : `x^{${k}}`;
    parts.push({ s: c < 0 ? -1 : 1, tex: `${coef}${pow}` || '1' });
  }
  return joinTerms(parts);
}

// ───────────────────────── figures (data; drawn by js/ui/beam-figures.js) ─────────────────────────

function loadsData(b) {
  return b.loads.map((l) =>
    l.type === 'udl' ? { type: 'udl', x1: l.x1, x2: l.x2, w1: l.w1, w2: l.w2 } : l.type === 'point' ? { type: 'point', x: l.x, P: l.P } : { type: 'moment', x: l.x, M: l.M },
  );
}

/** The beam (or the part of it left of a cut). */
export function beamFig(a, opts = {}) {
  const b = a.beam;
  return {
    t: 'fig',
    kind: 'beam',
    caption: opts.caption ?? '',
    L: a.L,
    points: a.points,
    supports: opts.reactions ? [] : b.supports.map((s) => ({ x: s.x, type: s.type })),
    loads: opts.loads ?? loadsData(b),
    reactions: opts.reactions ?? [],
    resultants: opts.resultants ?? [],
    cut: opts.cut ?? null,
    upTo: opts.upTo ?? null,
    dims: opts.dims ?? true,
  };
}

function diagramFig(a, what, caption) {
  const segs = a.segments.map((s) => ({ x0: s.x0, x1: s.x1, p: what === 'V' ? s.V : what === 'M' ? s.M : s.v }));
  const marks = [];
  if (what === 'V') {
    for (const s of a.segments) {
      marks.push({ x: s.x0, y: poly.at(s.V, s.x0), side: 1 }, { x: s.x1, y: poly.at(s.V, s.x1), side: -1 });
      for (const x of s.zeroV) marks.push({ x, y: 0, zero: true });
    }
  } else if (what === 'M') {
    for (const p of a.points) {
      const l = p.x > 0 ? a.M(p.x, -1) : null;
      const r = p.x < a.L ? a.M(p.x, 1) : null;
      const jump = l !== null && r !== null && Math.abs(r - l) > 1e-6; // a couple acts here
      if (l !== null) marks.push({ x: p.x, y: l, side: jump ? -1 : 0 });
      if (r !== null && (l === null || jump)) marks.push({ x: p.x, y: r, side: jump ? 1 : 0 });
    }
    for (const s of a.segments) for (const x of s.zeroV) marks.push({ x, y: poly.at(s.M, x), peak: true });
    for (const x of a.extremes.contraflexure) marks.push({ x, y: 0, zero: true });
  } else {
    marks.push({ x: a.extremes.deflection.x, y: a.extremes.deflection.v, peak: true });
  }
  return { t: 'fig', kind: 'diagram', what, caption, L: a.L, points: a.points, supports: a.beam.supports.map((s) => ({ x: s.x, type: s.type })), segs, marks };
}

// ───────────────────────── the sheet ─────────────────────────

export function buildBeamWorking(a) {
  const sections = [];
  const b = a.beam;
  const reactions = a.reactions ?? [];
  const pointsTable = a.points.map((p) => {
    const what = [];
    for (const s of b.supports) if (Math.abs(s.x - p.x) < 1e-6) what.push(`${BEAM_SUPPORTS[s.type].label} support`);
    for (const l of b.loads) {
      if (l.type === 'point' && Math.abs(l.x - p.x) < 1e-6) what.push(`${n(l.P, 2)} kN load`);
      if (l.type === 'moment' && Math.abs(l.x - p.x) < 1e-6) what.push(`${n(Math.abs(l.M), 2)} kN·m moment ${turn(l.M)}`);
      if (l.type === 'udl' && Math.abs(l.x1 - p.x) < 1e-6) what.push('distributed load starts');
      if (l.type === 'udl' && Math.abs(l.x2 - p.x) < 1e-6) what.push('distributed load ends');
    }
    if (!what.length) what.push(p.x === 0 || Math.abs(p.x - a.L) < 1e-6 ? 'free end' : '–');
    return [`$${name(p.label)}$`, n(p.x), what.join(', ')];
  });

  // 1. the beam
  sections.push({
    id: 'beam',
    title: 'The beam',
    blocks: [
      beamFig(a, { caption: 'The beam: distances in m, loads in kN, kN/m and kN·m' }),
      { t: 'p', text: `Span $L = ${n(a.L)}$ m. The key points are the ends, the supports and where loads act, start or stop:` },
      { t: 'table', head: ['Point', 'x (m)', 'What is there'], rows: pointsTable },
    ],
  });

  // 2. determinacy
  const det = a.determinacy;
  const symbolsFig = beamFig(a, {
    caption: 'Free-body diagram: supports replaced by their reactions (assumed ↑, and ↺ at a fixed end)',
    reactions: reactions.filter((r) => r.kind !== 'H').map((r) => ({ x: r.x, kind: r.kind, label: r.label, value: null })),
  });
  sections.push({
    id: 'determinacy',
    title: 'Determinacy and stability',
    blocks: [
      symbolsFig,
      { t: 'p', text: 'Unknown reactions: a pin gives $H$ and $V$, a roller $V$, a fixed end $H$, $V$ and $M$. Statics gives 3 equations ($\\Sigma F_x$, $\\Sigma F_y$, $\\Sigma M$).' },
      { t: 'eq', tex: `r = ${b.supports.map((s) => BEAM_SUPPORTS[s.type].unknowns.length).join(' + ') || 0} = ${det.r}, \\qquad r - 3 = ${det.degree}` },
      {
        t: det.status === 'unstable' ? 'note' : 'result',
        ...(det.status === 'unstable' ? { text: det.message } : { tex: det.degree === 0 ? `r - 3 = 0 \\Rightarrow \\text{statically determinate}` : `r - 3 = ${det.degree} \\Rightarrow \\text{indeterminate to degree } ${det.degree}` }),
      },
      ...(det.status !== 'unstable' && b.supports.some((s) => s.type !== 'roller') ? [{ t: 'note', text: 'No horizontal loads, so $\\Sigma F_x = 0$ gives every $H = 0$.' }] : []),
    ],
  });
  if (!a.ok) return { sections };

  // 3. distributed loads as single forces
  const udls = b.loads.filter((l) => l.type === 'udl');
  if (udls.length) {
    const blocks = [{ t: 'p', text: 'For the reactions, each distributed load is replaced by one force: its area, acting through its centroid.' }];
    for (const l of udls) {
      const len = l.x2 - l.x1;
      const { W, xbar } = resultant(l);
      const span = `${name(a.labelAt(l.x1))}${name(a.labelAt(l.x2))}`;
      if (Math.abs(l.w1 - l.w2) < 1e-9) {
        blocks.push(
          { t: 'p', text: `UDL on $${span}$: $w = ${n(l.w1)}$ kN/m over $${n(len)}$ m.` },
          { t: 'eq', tex: `W = w \\times \\ell = ${n(l.w1)} \\times ${n(len)} = ${kN(W)}` },
          { t: 'eq', tex: `\\text{acting at the middle: } x = ${n(l.x1)} + \\tfrac{${n(len)}}{2} = ${n(xbar)}\\text{ m}` },
        );
      } else {
        const [lo, hi] = [Math.min(l.w1, l.w2), Math.max(l.w1, l.w2)];
        const heavyRight = l.w2 > l.w1;
        const tri = ((hi - lo) * len) / 2;
        const xTri = heavyRight ? l.x1 + (2 * len) / 3 : l.x1 + len / 3;
        blocks.push({ t: 'p', text: `Varying load on $${span}$: from $${n(l.w1)}$ to $${n(l.w2)}$ kN/m over $${n(len)}$ m.` });
        if (lo > 1e-9) {
          blocks.push(
            { t: 'p', text: 'Split it into a rectangle and a triangle:' },
            { t: 'eq', tex: `W_1 = ${n(lo)} \\times ${n(len)} = ${kN(lo * len)} \\quad \\text{at } x = ${n(l.x1 + len / 2)}\\text{ m}` },
          );
        }
        blocks.push(
          { t: 'eq', tex: `W_${lo > 1e-9 ? 2 : '{}'} = \\tfrac{1}{2} \\times ${n(hi - lo)} \\times ${n(len)} = ${kN(tri)} \\quad \\text{at } x = ${n(xTri)}\\text{ m}` },
          { t: 'note', text: 'A triangle’s centroid is a third of its length from the tall side.' },
        );
        if (lo > 1e-9) blocks.push({ t: 'eq', tex: `W = ${kN(W)} \\text{ at } x = \\dfrac{${n(lo * len)}(${n(l.x1 + len / 2)}) + ${n(tri)}(${n(xTri)})}{${n(W)}} = ${n(xbar)}\\text{ m}` });
      }
    }
    blocks.push(
      beamFig(a, {
        caption: 'Distributed loads replaced by their resultants (dashed), with their distances from A',
        loads: loadsData(b).filter((l) => l.type !== 'udl'),
        resultants: udls.map((l) => ({ ...resultant(l), x1: l.x1, x2: l.x2 })),
      }),
    );
    sections.push({ id: 'resultants', title: 'Distributed loads as single forces', blocks });
  }

  // 4. reactions
  sections.push(reactionsSection(a));

  // 5. cuts, segment by segment
  sections.push(sectionsSection(a));

  // 6–7. diagrams
  const e = a.extremes;
  sections.push({
    id: 'sfd',
    title: 'Shear force diagram',
    blocks: [
      { t: 'p', text: 'Plot $V(x)$ from each segment. Point forces make jumps; a UDL makes a straight slope; a varying load makes a curve.' },
      diagramFig(a, 'V', 'Shear force V (kN): + drawn above the line'),
      { t: 'result', tex: `|V|_{\\max} = ${kN(Math.abs(e.Vabs.V))} \\text{ at } x = ${n(e.Vabs.x)}\\text{ m}` },
    ],
  });
  const mBlocks = [
    { t: 'p', text: 'Plot $M(x)$. The moment peaks where $V = 0$, and changes sign (contraflexure) where $M = 0$.' },
    diagramFig(a, 'M', 'Bending moment M (kN·m), on the tension side: sagging (+) drawn below the line'),
  ];
  if (e.Mmax.M > 1e-9) mBlocks.push({ t: 'result', tex: `M_{\\max} = ${kNm(e.Mmax.M)} \\text{ (sagging) at } x = ${n(e.Mmax.x)}\\text{ m}` });
  if (e.Mmin.M < -1e-9) mBlocks.push({ t: 'result', tex: `M_{\\min} = ${kNm(e.Mmin.M)} \\text{ (hogging) at } x = ${n(e.Mmin.x)}\\text{ m}` });
  if (e.contraflexure.length) mBlocks.push({ t: 'p', text: `Points of contraflexure ($M = 0$): $x = ${e.contraflexure.map((x) => n(x)).join(',\\ ')}$ m.` });
  sections.push({ id: 'bmd', title: 'Bending moment diagram', blocks: mBlocks });

  // 8. deflection
  sections.push(deflectionSection(a));

  // 9. answers
  sections.push({
    id: 'answers',
    title: 'Answers',
    blocks: [
      {
        t: 'table',
        head: ['Quantity', 'Value'],
        rows: [
          ...reactions.filter((r) => r.kind !== 'H' || r.value !== 0).map((r) => [`$${sym(r)}$`, r.kind === 'M' ? `${n(Math.abs(r.value), 2)} kN·m ${turn(r.value)}` : `${n(r.value, 2)} kN`]),
          ['$|V|_{\\max}$', `${n(Math.abs(e.Vabs.V), 2)} kN at x = ${n(e.Vabs.x)} m`],
          ...(e.Mmax.M > 1e-9 ? [['$M_{\\max}$ (sagging)', `${n(e.Mmax.M, 2)} kN·m at x = ${n(e.Mmax.x)} m`]] : []),
          ...(e.Mmin.M < -1e-9 ? [['$M_{\\min}$ (hogging)', `${n(e.Mmin.M, 2)} kN·m at x = ${n(e.Mmin.x)} m`]] : []),
          ['$v_{\\max}$', `${n(e.deflection.v * 1000, 2)} mm at x = ${n(e.deflection.x)} m`],
        ],
      },
    ],
  });
  return { sections };
}

// ───────────────────────── reactions ─────────────────────────

/** Moment terms (clockwise +) about xp of every load, for ΣM = 0. */
function loadMomentTerms(b, xp) {
  const terms = [];
  let total = 0;
  for (const l of b.loads) {
    if (l.type === 'point') {
      const d = l.x - xp;
      if (Math.abs(d) < 1e-9) continue;
      terms.push({ s: Math.sign(d) * Math.sign(l.P || 1), tex: `${n(Math.abs(l.P))}(${n(Math.abs(d))})` });
      total += l.P * d;
    } else if (l.type === 'udl') {
      const { W, xbar } = resultant(l);
      const d = xbar - xp;
      if (Math.abs(d) < 1e-9 || Math.abs(W) < 1e-12) continue;
      terms.push({ s: Math.sign(d) * Math.sign(W), tex: `${n(Math.abs(W))}(${n(Math.abs(d))})` });
      total += W * d;
    } else {
      terms.push({ s: Math.sign(l.M || 1), tex: n(Math.abs(l.M)) });
      total += l.M;
    }
  }
  return { terms, total };
}

const totalLoad = (b) => b.loads.reduce((s, l) => s + (l.type === 'point' ? l.P : l.type === 'udl' ? resultant(l).W : 0), 0);

function reactionsSection(a) {
  const b = a.beam;
  const R = a.reactions.filter((r) => r.kind !== 'H');
  const blocks = [];
  const valueFig = beamFig(a, {
    caption: 'The reactions found (kN, kN·m)',
    reactions: R.map((r) => ({ x: r.x, kind: r.kind, label: r.label, value: r.value })),
  });

  if (a.determinacy.degree === 0) {
    blocks.push({ t: 'p', text: 'Moments are taken clockwise positive ($\\circlearrowright +$); forces upward positive.' });
    const W = totalLoad(b);
    const fixed = b.supports.find((s) => s.type === 'fixed');
    if (fixed) {
      const V = R.find((r) => r.kind === 'V');
      const Mr = R.find((r) => r.kind === 'M');
      blocks.push(
        { t: 'eq', tex: `\\Sigma F_y = 0: \\quad ${sym(V)} - ${n(W)} = 0` },
        { t: 'result', tex: `${sym(V)} = ${kN(V.value)}` },
      );
      const { terms, total } = loadMomentTerms(b, fixed.x);
      blocks.push(
        { t: 'eq', tex: `\\Sigma M_{${name(V.label)}} = 0: \\quad ${joinTerms(terms)} + ${sym(Mr)} = 0` },
        { t: 'result', tex: `${sym(Mr)} = ${n(-total, 3)} \\Rightarrow ${kNm(Math.abs(Mr.value))} ${Mr.value >= 0 ? '\\circlearrowright' : '\\circlearrowleft'}` },
      );
    } else {
      const [r1, r2] = [...R].sort((p, q) => p.x - q.x);
      const d = r2.x - r1.x;
      const { terms, total } = loadMomentTerms(b, r1.x);
      blocks.push(
        { t: 'p', text: `Take moments about $${name(r1.label)}$, so $${sym(r1)}$ drops out:` },
        { t: 'eq', tex: `\\Sigma M_{${name(r1.label)}} = 0: \\quad ${joinTerms(terms)} - ${sym(r2)}(${n(d)}) = 0` },
        { t: 'eq', tex: `${sym(r2)} = \\dfrac{${n(total)}}{${n(d)}}` },
        { t: 'result', tex: `${sym(r2)} = ${kN(r2.value)}` },
        { t: 'eq', tex: `\\Sigma F_y = 0: \\quad ${sym(r1)} + ${n(r2.value)} - ${n(W)} = 0` },
        { t: 'result', tex: `${sym(r1)} = ${kN(r1.value)}` },
      );
      const chk = loadMomentTerms(b, r2.x);
      const back = -r1.value * (r1.x - r2.x); // V1 upward, left of r2 → clockwise about r2
      blocks.push({ t: 'check', tex: `\\text{Check } \\Sigma M_{${name(r2.label)}}: \\ ${n(chk.total)} ${back >= 0 ? '+' : '-'} ${n(Math.abs(r1.value))}(${n(d)}) = ${n(chk.total + back, 3)} \\;\\checkmark` });
    }
  } else {
    blocks.push(
      { t: 'p', text: `Indeterminate to degree ${a.determinacy.degree}: more unknowns than equations, so the reactions below come from the stiffness method (bending stiffness $EI$ along the beam). The Slope-deflection module works these by hand.` },
      { t: 'table', head: ['Reaction', 'Value'], rows: R.map((r) => [`$${sym(r)}$`, r.kind === 'M' ? `${n(Math.abs(r.value), 2)} kN·m ${turn(r.value)}` : `${n(r.value, 2)} kN`]) },
    );
    const W = totalLoad(b);
    const sumV = R.filter((r) => r.kind === 'V').reduce((s, r) => s + r.value, 0);
    blocks.push({ t: 'check', tex: `\\Sigma F_y: \\ ${R.filter((r) => r.kind === 'V').map((r) => n(r.value)).join(' + ')} - ${n(W)} = ${n(sumV - W, 3)} \\;\\checkmark` });
    const { total } = loadMomentTerms(b, 0);
    const mR = R.reduce((s, r) => s + (r.kind === 'V' ? -r.value * r.x : r.value), 0);
    blocks.push({ t: 'check', tex: `\\Sigma M_{${name(a.points[0].label)}}: \\ ${n(total)} ${mR >= 0 ? '+' : '-'} ${n(Math.abs(mR))} = ${n(total + mR, 3)} \\;\\checkmark` });
  }
  blocks.push(valueFig);
  return { id: 'reactions', title: 'Support reactions', blocks };
}

// ───────────────────────── V(x), M(x) by cuts ─────────────────────────

function sectionsSection(a) {
  const cards = [];
  for (const s of a.segments) {
    if (s.x1 - s.x0 < 1e-9) continue;
    const xc = (s.x0 + s.x1) / 2;
    const vTerms = [];
    const mTerms = [];
    const figLoads = [];
    const figReactions = [];
    for (const t of s.terms) {
      if (t.type === 'force') {
        const label = t.src.kind === 'V' ? sym(t.src) : null;
        vTerms.push(label ? { s: 1, tex: label } : term(t.F));
        mTerms.push(label ? { s: 1, tex: `${label}\\,${arm(t.x)}` } : term(t.F, arm(t.x)));
        if (t.src.kind === 'V') figReactions.push({ x: t.x, kind: 'V', label: t.src.label, value: t.F });
        else figLoads.push({ type: 'point', x: t.x, P: t.src.P });
      } else if (t.type === 'couple') {
        const label = t.src.kind === 'M' ? sym(t.src) : null;
        mTerms.push(label ? { s: 1, tex: label } : term(t.C));
        if (t.src.kind === 'M') figReactions.push({ x: t.x, kind: 'M', label: t.src.label, value: t.C });
        else figLoads.push({ type: 'moment', x: t.x, M: t.src.M });
      } else if (t.type === 'resultant') {
        vTerms.push(term(-t.W));
        mTerms.push(term(-t.W, arm(t.xbar)));
        figLoads.push({ type: 'udl', x1: t.src.x1, x2: t.src.x2, w1: t.src.w1, w2: t.src.w2 });
      } else {
        const sx = arm(t.x1);
        if (Math.abs(t.w1) > 1e-12) {
          vTerms.push(term(-t.w1, sx));
          mTerms.push({ s: t.w1 > 0 ? -1 : 1, tex: `\\tfrac{${n(Math.abs(t.w1))}}{2}${sx}^2` });
        }
        if (Math.abs(t.k) > 1e-12) {
          vTerms.push({ s: t.k > 0 ? -1 : 1, tex: `\\tfrac{${n(Math.abs(t.k))}}{2}${sx}^2` });
          mTerms.push({ s: t.k > 0 ? -1 : 1, tex: `\\tfrac{${n(Math.abs(t.k))}}{6}${sx}^3` });
        }
        const wc = t.w1 + t.k * (xc - t.x1);
        figLoads.push({ type: 'udl', x1: t.x1, x2: xc, w1: t.w1, w2: wc });
      }
    }
    const blocks = [
      beamFig(a, {
        caption: `Left part, cut at x between ${s.a.label} and ${s.b.label}: V and M drawn positive`,
        upTo: xc,
        loads: figLoads,
        reactions: figReactions,
        cut: { x: xc },
      }),
      { t: 'eq', tex: `\\Sigma F_y = 0: \\quad V = ${joinTerms(vTerms)}` },
      { t: 'result', tex: `V = ${polyTex(s.V)} \\text{ kN}` },
      { t: 'eq', tex: `\\Sigma M_{\\text{cut}} = 0: \\quad M = ${joinTerms(mTerms)}` },
      { t: 'result', tex: `M = ${polyTex(s.M)} \\text{ kN}\\cdot\\text{m}` },
      {
        t: 'table',
        head: ['x (m)', 'V (kN)', 'M (kN·m)'],
        rows: [s.x0, s.x1].map((x) => [`${n(x)} (${s[x === s.x0 ? 'a' : 'b'].label})`, n(poly.at(s.V, x), 2), n(poly.at(s.M, x), 2)]),
      },
    ];
    for (const x of s.zeroV) {
      blocks.push(
        { t: 'p', text: `$V = 0$ inside this segment, so $M$ peaks there:` },
        { t: 'eq', tex: `${polyTex(s.V)} = 0 \\Rightarrow x = ${n(x)}\\text{ m}` },
        { t: 'result', tex: `M = ${kNm(poly.at(s.M, x))} \\text{ at } x = ${n(x)}\\text{ m}` },
      );
    }
    cards.push({ id: `seg-${s.i}`, joint: null, title: `Segment ${s.a.label}${s.b.label}`, subtitle: `$${n(s.x0)} \\le x \\le ${n(s.x1)}$ m`, blocks });
  }
  return {
    id: 'cuts',
    title: 'Shear force and bending moment, segment by segment',
    blocks: [
      { t: 'p', text: 'Cut the beam at a distance $x$ from A in each segment and keep the left part. $V$ is the sum of the upward forces on it; $M$ is the sum of their clockwise moments about the cut (sagging +).' },
    ],
    cards,
  };
}

// ───────────────────────── deflection ─────────────────────────

function deflectionSection(a) {
  const b = a.beam;
  const e = a.extremes.deflection;
  const seg = a.segments.find((s) => e.x >= s.x0 - 1e-9 && e.x <= s.x1 + 1e-9);
  const custom = b.E > 0 && b.I > 0;
  const blocks = [
    { t: 'p', text: 'The beam bends so that its curvature follows the moment:' },
    { t: 'eq', tex: 'EI\\,\\dfrac{d^2v}{dx^2} = M(x)' },
    custom
      ? { t: 'eq', tex: `EI = E \\times I = ${n(b.E / 1e6, 1)}\\text{ GPa} \\times ${n(b.I * 1e6, 1)} \\times 10^{6}\\text{ mm}^4 = ${n(a.EI, 1)}\\text{ kN}\\cdot\\text{m}^2` }
      : { t: 'eq', tex: `EI = ${n(a.EI, 1)}\\text{ kN}\\cdot\\text{m}^2` },
    { t: 'p', text: 'Integrate twice in each segment: once for the slope $\\theta = dv/dx$, again for the deflection $v$. The constants come from the supports ($v = 0$, and $\\theta = 0$ at a fixed end) and from slope and deflection matching where segments meet.' },
  ];
  if (seg) {
    blocks.push(
      { t: 'p', text: `In segment ${seg.a.label}${seg.b.label}, where the largest deflection is:` },
      { t: 'eq', tex: `EI\\,\\theta = ${polyTex(poly.scale(seg.theta, a.EI), 4)}` },
      { t: 'eq', tex: `EI\\,v = ${polyTex(poly.scale(seg.v, a.EI), 4)}` },
    );
    if (seg.zeroTheta.some((x) => Math.abs(x - e.x) < 1e-6)) blocks.push({ t: 'p', text: `The slope is zero at $x = ${n(e.x)}$ m, so $v$ peaks there.` });
  }
  blocks.push(
    { t: 'result', tex: `v_{\\max} = ${n(e.v * 1000, 2)}\\text{ mm}\\ (${e.v <= 0 ? '\\text{down}' : '\\text{up}'}) \\text{ at } x = ${n(e.x)}\\text{ m}` },
    diagramFig(a, 'v', 'Deflected shape (exaggerated); deflection in mm'),
  );
  return { id: 'deflection', title: 'Deflection', blocks };
}
