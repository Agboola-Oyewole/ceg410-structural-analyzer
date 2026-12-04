// Step-by-step working for the slope-deflection method (the Working tab on
// the Frames page):
//   structure → unknowns → fixed-end moments → chord rotations → SDM
//   equations → joint and sway equations → solve → end moments → checks →
//   end shears → axial forces and reactions → SFD, BMD, deflected shape →
//   answers.
//
// Blocks are the same as the other sheets (p, note, eq, result, check,
// table, matrix, fig). Frame figures are drawn by js/ui/frame-figures.js;
// a single member's free body reuses the beam figure.

import { fmt } from '../core/format.js';
import { name, sum, coefTerm, CHECK } from './tex.js';
import { FRAME_SUPPORTS, loadTotals, pieceAt } from './frame.js';
import { poly } from './beam.js';

const n = (v, dp = 3) => fmt(v, dp);
const kN = (v) => `${n(v, 2)}\\text{ kN}`;
const kNm = (v) => `${n(v, 2)}\\text{ kN}\\cdot\\text{m}`;
const br = (v, dp = 3) => (Number(fmt(v, dp)) < 0 ? `(${fmt(v, dp)})` : fmt(v, dp));
const pair = (p, q) => name(`${p.label}${q.label}`);
const TOL = 1e-9;

// ───────────────────────── symbols ─────────────────────────

/** A fixed support's given rotation (rad, clockwise +), or 0. */
function turnOf(sup, j) {
  const s = sup.get(j.id);
  return s?.type === 'fixed' ? Number(s.rotate ?? 0) : 0;
}

const uSym = (u) =>(u.kind === 'theta' ? `\\theta_{${name(u.label)}}` : u.label ? `\\Delta_{${name(u.label)}}` : '\\Delta');
const eiSym = (u) => `EI${uSym(u)}`;

/** End symbol, e.g. M_AB (near end first). */
const endPair = (m, at) => (at === 'i' ? pair(m.i, m.j) : pair(m.j, m.i));
const Msym = (m, at) => `M_{${endPair(m, at)}}`;
const FEMsym = (m, at) => `M^F_{${endPair(m, at)}}`;
/** Shear symbol: V on a beam (↑ on the member), H on a column (← on the member). */
const Ssym = (m, at) => `${m.horizontal ? 'V' : 'H'}_{${endPair(m, at)}}`;
const Nsym = (m) => `N_{${name(m.label)}}`;
const kindOf = (m) => (m.overhang ? (m.horizontal ? 'overhang' : 'cantilever column') : m.horizontal ? 'beam' : 'column');

/** A linear form c + Σ a·X as TeX, constant first ("−12.5 + 0.667EIθ_B"). */
function formTex(f, unknowns, { dp = 4, constLast = false } = {}) {
  const terms = [];
  f.a.forEach((v, u) => {
    if (Math.abs(v) > 1e-12) terms.push(coefTerm(v, eiSym(unknowns[u]), dp));
  });
  if (Math.abs(f.c) > 1e-9 || !terms.length) {
    const t = { sign: f.c < 0 ? -1 : 1, body: n(Math.abs(f.c), 3) };
    if (constLast) terms.push(t);
    else terms.unshift(t);
  }
  return sum(terms);
}

/** The same form with the unknowns' values put in: −12.5 + 0.667(12.3) … */
function formSubTex(f, X) {
  const terms = [];
  if (Math.abs(f.c) > 1e-9) terms.push({ sign: f.c < 0 ? -1 : 1, body: n(Math.abs(f.c), 3) });
  f.a.forEach((v, u) => {
    if (Math.abs(v) > 1e-12) terms.push({ sign: v < 0 ? -1 : 1, body: `${Math.abs(Math.abs(v) - 1) < 1e-12 ? '' : n(Math.abs(v), 4)}(${n(X[u], 3)})` });
  });
  return sum(terms);
}

/** Very small numbers in powers of ten: 0.000617 → 6.17 × 10⁻⁴. */
function sci(v, dp = 3) {
  if (Math.abs(v) < 1e-15) return '0';
  const e = Math.floor(Math.log10(Math.abs(v)));
  if (e >= -2 && e < 4) return n(v, dp + Math.max(0, -e));
  const mant = v / 10 ** e;
  return `${n(mant, dp)} \\times 10^{${e}}`;
}

/** Load terms Σ P·a about the member's left / bottom end, as TeX. */
function loadArmTerms(m) {
  return m.loads.map((q) => {
    if (q.type === 'point') return { sign: q.P < 0 ? -1 : 1, body: `${n(Math.abs(q.P))}(${n(q.a)})` };
    const { W, Wa } = loadTotals([q]);
    return { sign: W < 0 ? -1 : 1, body: `${n(Math.abs(W))}(${n(Wa / W)})` };
  });
}

const loadWord = (m) => (m.horizontal ? 'down' : 'to the right');

function describeLoad(q, m) {
  if (q.type === 'point') return `${n(Math.abs(q.P), 2)} kN ${q.P >= 0 ? loadWord(m) : m.horizontal ? 'up' : 'to the left'} at ${n(q.a)} m`;
  const w = Math.abs(q.w1 - q.w2) < 1e-9 ? `${n(q.w1, 2)} kN/m` : `${n(q.w1, 2)} → ${n(q.w2, 2)} kN/m`;
  return `${w} from ${n(q.x1)} to ${n(q.x2)} m`;
}

// ───────────────────────── figures (data; drawn by js/ui/frame-figures.js) ─────────────────────────

/** Geometry shared by every frame figure. */
function frameBase(a) {
  const model = a.model;
  return {
    joints: a.joints.map((j) => ({ id: j.id, x: j.x, y: j.y, label: j.label })),
    members: a.members.map((m) => ({ id: m.id, label: m.label, i: [m.i.x, m.i.y], j: [m.j.x, m.j.y], horizontal: m.horizontal, L: m.L, k: m.k, overhang: !!m.overhang })),
    supports: model.supports.map((s) => {
      const j = a.joints.find((q) => q.id === s.node);
      return { joint: s.node, x: j.x, y: j.y, type: s.type, settle: s.settle ?? 0, rotate: s.type === 'fixed' ? s.rotate ?? 0 : 0 };
    }),
  };
}

function loadData(a) {
  const model = a.model;
  return {
    jloads: model.loads.map((l) => {
      const j = a.joints.find((q) => q.id === l.node);
      return { x: j.x, y: j.y, Fx: l.Fx, Fy: l.Fy, M: l.M };
    }),
    mloads: a.members.flatMap((m) => m.loads.map((q) => ({ ...q, at: [m.i.x, m.i.y], dir: m.dir, yp: m.yp, L: m.L }))),
  };
}

export function frameFig(a, opts = {}) {
  return {
    t: 'fig',
    kind: 'frame',
    caption: opts.caption ?? '',
    ...frameBase(a),
    ...(opts.loads === false ? { jloads: [], mloads: [] } : loadData(a)),
    dims: opts.dims ?? true,
    dof: opts.dof ?? null,
    diagram: opts.diagram ?? null,
    deflected: opts.deflected ?? null,
    reactions: opts.reactions ?? null,
  };
}

/** V or M along every member, sampled, for a diagram figure. */
export function diagramData(a, what) {
  return a.members.map((m) => {
    const pts = [];
    for (const s of m.segments) {
      const N = 24;
      for (let i = 0; i <= N; i++) {
        const x = s.x0 + ((s.x1 - s.x0) * i) / N;
        pts.push([x, poly.at(what === 'V' ? s.V : s.M, x)]);
      }
    }
    const marks = [];
    const first = m.segments[0];
    const last = m.segments.at(-1);
    marks.push({ s: 0, v: poly.at(what === 'V' ? first.V : first.M, 0), end: 'i' });
    marks.push({ s: m.L, v: poly.at(what === 'V' ? last.V : last.M, m.L), end: 'j' });
    if (what === 'M') for (const p of m.extremes.peaks) marks.push({ s: p.x, v: p.M, peak: true });
    return { id: m.id, at: [m.i.x, m.i.y], dir: m.dir, yp: m.yp, L: m.L, pts, marks };
  });
}

/** The deflected shape: points along every member, displaced (m). */
export function deflectedData(a) {
  return a.members.map((m) => {
    const pts = [];
    const N = 24;
    for (let i = 0; i <= N; i++) {
      const s = (m.L * i) / N;
      const v = pieceAt(m.deflection, s).v;
      pts.push({ p: [m.i.x + m.dir[0] * s, m.i.y + m.dir[1] * s], d: [m.dir[0] * m.axial + m.yp[0] * v, m.dir[1] * m.axial + m.yp[1] * v] });
    }
    return { id: m.id, pts };
  });
}

/** One member on its own, drawn lying down (a column with its bottom on the left). */
function memberFig(m, caption) {
  const loads = m.loads.map((q) => (q.type === 'point' ? { type: 'point', x: q.a, P: q.P } : { type: 'udl', x1: q.x1, x2: q.x2, w1: q.w1, w2: q.w2 }));
  const reactions = [];
  const ends = [
    ['i', 0],
    ['j', m.L],
  ];
  for (const [at, x] of ends) {
    const k = at === 'i' ? 0 : 1;
    const S = m.F[k];
    const Mv = m.M[k];
    const lab = endPair(m, at).replace(/\\mathrm\{(.*)\}/, '$1');
    if (Math.abs(Mv) > TOL) reactions.push({ x, kind: 'M', label: lab, value: Mv });
    if (Math.abs(S) > TOL) reactions.push({ x, kind: 'V', label: lab, value: S, sym: `${m.horizontal ? 'V' : 'H'}_${lab}` });
  }
  return {
    t: 'fig',
    kind: 'beam',
    caption,
    L: m.L,
    points: [
      { x: 0, label: m.i.label },
      { x: m.L, label: m.j.label },
    ],
    supports: [],
    loads,
    reactions,
    resultants: [],
    cut: null,
    upTo: null,
    dims: true,
  };
}

// ───────────────────────── the sheet ─────────────────────────

export function buildFrameWorking(a) {
  const sections = [];
  if (!a?.ok) return { sections };
  const { unknowns, core, overhangs, equations, X } = a;
  const model = a.model;
  const sup = new Map(model.supports.map((s) => [s.node, s]));

  // 1. the structure
  {
    const custom = model.E > 0 && model.I > 0;
    const rows = a.members.map((m) => [
      `$${name(m.label)}$`,
      kindOf(m),
      n(m.L),
      m.k === 1 ? '$I$' : `$${n(m.k)}I$`,
      m.overhang ? '–' : n(m.k / m.L, 4),
    ]);
    const blocks = [
      frameFig(a, { caption: 'The structure: lengths in m, loads in kN, kN/m and kN·m' }),
      {
        t: 'p',
        text: custom
          ? `$E = ${n(model.E / 1e6, 1)}$ GPa, $I = ${n(model.I * 1e6, 1)} \\times 10^{6}$ mm⁴, so $EI = ${n(a.EI, 1)}$ kN·m². Each member's I is a multiple of I.`
          : `$EI = ${n(a.EI, 1)}$ kN·m². Each member's I is a multiple of I.`,
      },
      { t: 'table', head: ['Member', 'Type', 'L (m)', 'I', 'Stiffness k/L'], rows, align: ['l', 'l', 'r', 'r', 'r'] },
      { t: 'note', text: 'Signs: end moments, rotations θ and chord rotations ψ are clockwise positive (↻ +). Beams are read left to right, columns bottom to top.' },
    ];
    if (overhangs.length) blocks.push({ t: 'note', text: `${overhangs.map((o) => o.label).join(', ')} ${overhangs.length > 1 ? 'have' : 'has'} a free end: ${overhangs.length > 1 ? 'their' : 'its'} end moment comes from statics, not slope-deflection.` });
    sections.push({ id: 'structure', title: 'The structure', blocks });
  }

  // 2. unknowns
  {
    const blocks = [frameFig(a, { caption: 'Unknowns: joint rotations θ and sway Δ', loads: false, dims: false, dof: dofData(a) })];
    const fixedJoints = a.joints.filter((j) => sup.get(j.id)?.type === 'fixed');
    const thetas = unknowns.filter((u) => u.kind === 'theta');
    const held = fixedJoints.filter((j) => !turnOf(sup, j));
    if (held.length) blocks.push({ t: 'p', text: `Fixed support${held.length > 1 ? 's' : ''} ${held.map((j) => j.label).join(', ')}: no rotation, so $${held.map((j) => `\\theta_{${name(j.label)}}`).join(' = ')} = 0$.` });
    for (const j of fixedJoints.filter((q) => turnOf(sup, q))) {
      const r = turnOf(sup, j);
      blocks.push({ t: 'p', text: `Fixed support ${j.label} is turned by a given amount: $\\theta_{${name(j.label)}} = ${n(r, 5)}$ rad ${r > 0 ? '↻' : '↺'}, so $EI\\theta_{${name(j.label)}} = ${n(a.EI)} \\times (${n(r, 5)}) = ${n(a.EI * r, 4)}$, a known value, not an unknown.` });
    }
    if (thetas.length) blocks.push({ t: 'p', text: `Joints free to rotate: ${thetas.map((u) => `$\\theta_{${name(u.label)}}$`).join(', ')}.` });
    for (const g of a.groups) {
      const names = g.joints.map((j) => j.label).join(', ');
      if (g.dir === 'h') {
        if (g.unknown >= 0) blocks.push({ t: 'p', text: `${names} can sway sideways together (the beam doesn't change length): one unknown $${uSym(unknowns[g.unknown])}$, → +.` });
        else if (g.joints.length > 1 && !g.ignored && core.some((m) => !m.horizontal && g.joints.some((j) => j.id === m.i.id || j.id === m.j.id))) {
          const held = g.joints.find((j) => ['pin', 'fixed'].includes(sup.get(j.id)?.type));
          if (held) blocks.push({ t: 'p', text: `${names}: held sideways by the support at ${held.label}, so no sway.` });
        }
      } else if (g.unknown >= 0) blocks.push({ t: 'p', text: `${names} can move up and down together: unknown $${uSym(unknowns[g.unknown])}$, ↓ +.` });
      else if (Math.abs(g.known ?? 0) > 1e-12) blocks.push({ t: 'p', text: `${names}: support settlement, a known $\\Delta = ${n(g.known * 1000, 2)}$ mm ↓.` });
    }
    blocks.push({ t: 'result', tex: unknowns.length ? `${unknowns.length} \\text{ unknown${unknowns.length > 1 ? 's' : ''}: } ${unknowns.map(uSym).join(',\\ ')}` : '\\text{No unknowns: statics alone}' });
    if (unknowns.length) blocks.push({ t: 'note', text: 'We work in $EI\\theta$ and $EI\\Delta$ so the numbers stay simple; divide by EI at the end.' });
    sections.push({ id: 'unknowns', title: 'Unknowns (degrees of freedom)', blocks });
  }

  // 3. fixed-end moments
  sections.push(femSection(a));

  // 4. chord rotations
  const swaying = core.filter((m) => m.psi.a.some((v) => Math.abs(v) > 1e-12) || Math.abs(m.psi.c) > 1e-9);
  if (swaying.length) sections.push(psiSection(a, swaying));

  // 5. slope-deflection equations
  sections.push(sdmSection(a));

  if (unknowns.length) {
    // 6. equilibrium equations
    sections.push(equationsSection(a));
    // 7. solve
    sections.push(solveSection(a));
  }

  // 8. end moments
  sections.push(endMomentsSection(a));

  // 9. checks
  if (equations.length) {
    const blocks = [];
    for (const e of equations) {
      if (e.kind === 'joint') {
        const parts = e.ends.map((t) => `${Msym(t.m, t.at)}`);
        const vals = e.ends.map((t) => br(t.m.M[t.at === 'i' ? 0 : 1], 2));
        for (const ov of e.overhangs) {
          parts.push(Msym(ov, ov.tip === 'j' ? 'i' : 'j'));
          vals.push(br(ov.Mroot, 2));
        }
        const total = e.ends.reduce((s, t) => s + t.m.M[t.at === 'i' ? 0 : 1], 0) + e.overhangs.reduce((s, ov) => s + ov.Mroot, 0);
        if (Math.abs(e.Mext) > TOL) {
          parts.push(`(${n(e.Mext)})`);
          vals.push(`(${n(-e.Mext)})`);
        }
        const lhs = parts.join(' + ').replace(/\+ \((-?[\d.]+)\)$/, (_, v) => `- ${n(Number(v))}`);
        blocks.push({ t: 'check', tex: `\\text{Joint } ${name(e.joint.label)}: \\ ${lhs} = ${vals.join(' + ')} = ${n(total - e.Mext, 3)} ${CHECK}` });
      } else {
        const { parts, vals, total } = swayTerms(a, e);
        blocks.push({ t: 'check', tex: `\\text{Sway } ${uSym(unknowns[e.group.unknown])}: \\ ${parts.join(' + ')} = ${vals.join(' + ')} = ${n(total, 3)} ${CHECK}` });
      }
    }
    sections.push({ id: 'checks', title: 'Checks', blocks: [{ t: 'p', text: 'Put the end moments back into the equilibrium equations: each must balance.' }, ...blocks] });
  }

  // 10. end shears
  sections.push(shearsSection(a));

  // 11. axial forces and reactions
  sections.push(reactionsSection(a));

  // 12–14. diagrams
  sections.push(diagramsSection(a));

  // 15. answers
  sections.push(answersSection(a));
  return { sections };
}

// ───────────────────────── unknowns figure ─────────────────────────

function dofData(a) {
  const out = [];
  const sup = new Map(a.model.supports.map((s) => [s.node, s]));
  for (const j of a.joints) {
    const u = a.unknowns.find((q) => q.kind === 'theta' && q.joint.id === j.id);
    if (u) out.push({ kind: 'theta', x: j.x, y: j.y, label: `θ_${j.label}` });
    else if (sup.get(j.id)?.type === 'fixed') out.push({ kind: 'fixed', x: j.x, y: j.y, label: `θ_${j.label} = ${turnOf(sup, j) ? `${fmt(turnOf(sup, j), 4)} rad` : '0'}` });
  }
  for (const u of a.unknowns.filter((q) => q.kind === 'delta')) {
    const g = u.group;
    const top = g.dir === 'h' ? g.joints.reduce((p, q) => (q.x < p.x ? q : p)) : g.joints.reduce((p, q) => (q.y > p.y ? q : p));
    out.push({ kind: 'delta', dir: g.dir, x: top.x, y: top.y, label: u.label ? `Δ_${u.label}` : 'Δ' });
  }
  return out;
}

// ───────────────────────── fixed-end moments ─────────────────────────

function femSection(a) {
  const cards = [];
  const quiet = [];
  for (const m of a.core) {
    if (!m.loads.length) {
      quiet.push(m.label);
      continue;
    }
    const blocks = [];
    if (!m.horizontal) blocks.push({ t: 'note', text: 'Column read bottom → top: a load to the right acts like a downward load on a beam.' });
    const [si, sj] = [FEMsym(m, 'i'), FEMsym(m, 'j')];
    const L = m.L;
    m.FEMs.forEach(({ q, M }, idx) => {
      const S = (at) => (m.FEMs.length > 1 ? `M^{F(${idx + 1})}_{${endPair(m, at)}}` : FEMsym(m, at));
      blocks.push({ t: 'p', text: `${m.FEMs.length > 1 ? `Load ${idx + 1}: ` : ''}${describeLoad(q, m)}.` });
      if (q.type === 'point') {
        const [pa, pb] = [q.a, L - q.a];
        blocks.push(
          { t: 'eq', tex: `${S('i')} = -\\dfrac{Pab^2}{L^2} = -\\dfrac{${n(q.P)}(${n(pa)})(${n(pb)})^2}{${n(L)}^2} = ${n(M[0])}` },
          { t: 'eq', tex: `${S('j')} = +\\dfrac{Pa^2b}{L^2} = \\dfrac{${n(q.P)}(${n(pa)})^2(${n(pb)})}{${n(L)}^2} = ${n(M[1])}` },
        );
      } else {
        const full = Math.abs(q.x1) < 1e-9 && Math.abs(q.x2 - L) < 1e-9;
        const uniform = Math.abs(q.w1 - q.w2) < 1e-9;
        if (full && uniform) {
          blocks.push(
            { t: 'eq', tex: `${S('i')} = -\\dfrac{wL^2}{12} = -\\dfrac{${n(q.w1)}(${n(L)})^2}{12} = ${n(M[0])}` },
            { t: 'eq', tex: `${S('j')} = +\\dfrac{wL^2}{12} = ${n(M[1])}` },
          );
        } else if (full && (Math.abs(q.w1) < 1e-9 || Math.abs(q.w2) < 1e-9)) {
          const w = Math.abs(q.w1) < 1e-9 ? q.w2 : q.w1;
          const [ci, cj] = Math.abs(q.w1) < 1e-9 ? [30, 20] : [20, 30];
          blocks.push(
            { t: 'eq', tex: `${S('i')} = -\\dfrac{wL^2}{${ci}} = -\\dfrac{${n(w)}(${n(L)})^2}{${ci}} = ${n(M[0])}` },
            { t: 'eq', tex: `${S('j')} = +\\dfrac{wL^2}{${cj}} = \\dfrac{${n(w)}(${n(L)})^2}{${cj}} = ${n(M[1])}` },
          );
        } else {
          blocks.push(
            { t: 'p', text: 'Part-span or varying load: add up small point loads $w\\,dx$ with the point-load formula:' },
            { t: 'eq', tex: `${S('i')} = -\\dfrac{1}{L^2}\\int_{${n(q.x1)}}^{${n(q.x2)}} w(x)\\,x\\,(L-x)^2\\,dx = ${n(M[0])}` },
            { t: 'eq', tex: `${S('j')} = +\\dfrac{1}{L^2}\\int_{${n(q.x1)}}^{${n(q.x2)}} w(x)\\,x^2(L-x)\\,dx = ${n(M[1])}` },
          );
          if (!uniform) blocks.push({ t: 'note', text: `Here $w(x)$ goes from ${n(q.w1)} to ${n(q.w2)} kN/m in a straight line.` });
        }
      }
    });
    if (m.FEMs.length > 1) blocks.push({ t: 'result', tex: `${si} = ${n(m.FEM[0])} \\text{ kN}\\cdot\\text{m}, \\quad ${sj} = ${n(m.FEM[1])} \\text{ kN}\\cdot\\text{m}` });
    else blocks.push({ t: 'result', tex: `${si} = ${kNm(m.FEM[0])}, \\quad ${sj} = ${kNm(m.FEM[1])}` });
    cards.push({ id: `fem-${m.id}`, title: `Member ${m.label}`, subtitle: `L = ${n(m.L)} m`, blocks });
  }
  const blocks = [
    { t: 'p', text: 'Lock every joint (no rotation, no sway). The loads then cause fixed-end moments; clockwise +.' },
    {
      t: 'table',
      head: ['End', '$M^F$ (kN·m)'],
      rows: a.core.flatMap((m) => [
        [`$${FEMsym(m, 'i')}$`, n(m.FEM[0], 3)],
        [`$${FEMsym(m, 'j')}$`, n(m.FEM[1], 3)],
      ]),
      align: ['l', 'r'],
    },
  ];
  if (quiet.length) blocks.push({ t: 'note', text: `No load on ${quiet.join(', ')}: ${quiet.length > 1 ? 'their' : 'its'} fixed-end moments are 0.` });
  return { id: 'fem', title: 'Fixed-end moments', blocks, cards };
}

// ───────────────────────── chord rotations ─────────────────────────

function psiSection(a, swaying) {
  const { unknowns } = a;
  const blocks = [{ t: 'p', text: 'When one end of a member moves across it relative to the other, the chord turns by $\\psi = \\Delta/L$ (clockwise +).' }];
  for (const m of swaying) {
    const psiSym = `\\psi_{${name(m.label)}}`;
    const how = m.horizontal ? `\\dfrac{\\Delta_{${name(m.j.label)}} - \\Delta_{${name(m.i.label)}}}{L}` : `\\dfrac{\\Delta_{\\text{top}} - \\Delta_{\\text{bottom}}}{h}`;
    const free = m.psi.a.some((v) => Math.abs(v) > 1e-12);
    if (free) {
      blocks.push({ t: 'eq', tex: `${psiSym} = ${how} \\;\\Rightarrow\\; EI${psiSym} = ${formTex(m.psi, unknowns, { constLast: true })}` });
    } else {
      const val = m.psi.c / a.EI;
      blocks.push({ t: 'eq', tex: `${psiSym} = ${how} = ${sci(val, 4)}\\text{ rad} \\;\\Rightarrow\\; EI${psiSym} = ${n(a.EI, 1)} \\times ${sci(val, 4)} = ${n(m.psi.c, 3)}` });
    }
  }
  const still = a.core.filter((m) => !swaying.includes(m));
  if (still.length) blocks.push({ t: 'note', text: `$\\psi = 0$ for ${still.map((m) => m.label).join(', ')}: ${m1(still) ? 'its ends move' : 'their ends move'} together.` });
  const hasSettle = a.groups.some((g) => g.dir === 'v' && g.unknown < 0 && Math.abs(g.known ?? 0) > 1e-12);
  if (hasSettle) blocks.push({ t: 'note', text: 'Settlement Δ is ↓ +; a beam end dropping relative to the other turns the chord clockwise.' });
  return { id: 'psi', title: 'Chord rotations ψ', blocks };
}
const m1 = (list) => list.length === 1;

// ───────────────────────── slope-deflection equations ─────────────────────────

function sdmSection(a) {
  const { unknowns } = a;
  const sup = new Map(a.model.supports.map((s) => [s.node, s]));
  const cards = [];
  for (const m of a.core) {
    const k2 = (2 * m.k) / m.L;
    const stiff = m.k === 1 ? `\\dfrac{2EI}{${n(m.L)}}` : `\\dfrac{2(${n(m.k)}EI)}{${n(m.L)}}`;
    const psiSym = `\\psi_{${name(m.label)}}`;
    const blocks = [];
    for (const at of ['i', 'j']) {
      const [near, far] = at === 'i' ? [m.i, m.j] : [m.j, m.i];
      const F = m.FEM[at === 'i' ? 0 : 1];
      const t = (j) => `\\theta_{${name(j.label)}}`;
      blocks.push(
        { t: 'eq', tex: `${Msym(m, at)} = ${n(F)} + ${stiff}\\left(2${t(near)} + ${t(far)} - 3${psiSym}\\right)` },
        { t: 'result', tex: `${Msym(m, at)} = ${formTex(at === 'i' ? m.Mi : m.Mj, unknowns)}` },
      );
    }
    const zero = [];
    for (const j of [m.i, m.j]) if (sup.get(j.id)?.type === 'fixed') zero.push(turnOf(sup, j) ? `$EI\\theta_{${name(j.label)}} = ${n(a.EI * turnOf(sup, j), 4)}$ (given)` : `$\\theta_{${name(j.label)}} = 0$`);
    const psiFree = m.psi.a.some((v) => Math.abs(v) > 1e-12) || Math.abs(m.psi.c) > 1e-9;
    if (!psiFree) zero.push(`$${psiSym} = 0$`);
    const note = `$2EI/L$ = ${n(k2, 4)}EI${zero.length ? `; ${zero.join(', ')}` : ''}.`;
    blocks.splice(0, 0, { t: 'note', text: note });
    cards.push({ id: `sdm-${m.id}`, title: `Member ${m.label}`, subtitle: `${m.k === 1 ? 'I' : `${n(m.k)}I`}, L = ${n(m.L)} m`, blocks });
  }
  const blocks = [
    { t: 'p', text: 'For each end of each member:' },
    { t: 'eq', tex: 'M_{ij} = M^F_{ij} + \\dfrac{2EI}{L}\\left(2\\theta_i + \\theta_j - 3\\psi_{ij}\\right)' },
    { t: 'note', text: '$i$ is the near end, $j$ the far end. θ = 0 at a fixed support; ψ from the step before.' },
    { t: 'note', text: 'The course note writes the same thing as $M_{AB} = M_{FAB} + 2Ek\\left(2\\theta_A + \\theta_B - \\dfrac{3\\Delta}{l}\\right)$, with $k = I/l$ and $\\psi = \\Delta/l$.' },
  ];
  if (a.overhangs.length) {
    for (const ov of a.overhangs) {
      const at = ov.tip === 'j' ? 'i' : 'j';
      blocks.push(
        { t: 'p', text: `Overhang ${ov.label}: moments about ${ov.root.label} of everything beyond it give the end moment directly.` },
        { t: 'result', tex: `${Msym(ov, at)} = ${kNm(ov.Mroot)}` },
      );
    }
  }
  return { id: 'sdm', title: 'Slope-deflection equations', blocks, cards };
}

// ───────────────────────── equilibrium equations ─────────────────────────

/** Sway equation parts: symbols, values and the total (for the check). */
function swayTerms(a, e) {
  const parts = [];
  const vals = [];
  let total = 0;
  for (const t of e.terms) {
    if (t.kind === 'member') {
      parts.push(Ssym(t.m, t.at));
      const v = t.m.F[t.at === 'i' ? 0 : 1];
      vals.push(br(v, 2));
      total += v;
    } else {
      parts.push(n(t.value, 2));
      vals.push(br(t.value, 2));
      total += t.value;
    }
  }
  return { parts, vals, total };
}

function equationsSection(a) {
  const { unknowns, equations } = a;
  const cards = [];
  equations.forEach((e, idx) => {
    const num = `\\quad (${idx + 1})`;
    const blocks = [];
    if (e.kind === 'joint') {
      const syms = e.ends.map((t) => Msym(t.m, t.at));
      const ovSyms = e.overhangs.map((ov) => Msym(ov, ov.tip === 'j' ? 'i' : 'j'));
      blocks.push({ t: 'eq', tex: `\\Sigma M_{${name(e.joint.label)}} = 0: \\quad ${[...syms, ...ovSyms].join(' + ')} = ${n(e.Mext)}` });
      if (Math.abs(e.Mext) > TOL) blocks.push({ t: 'note', text: `${n(Math.abs(e.Mext), 2)} kN·m is applied ${e.Mext > 0 ? 'clockwise' : 'anticlockwise'} at ${e.joint.label}.` });
      if (e.overhangs.length) blocks.push({ t: 'note', text: `${e.overhangs.map((ov) => `$${Msym(ov, ov.tip === 'j' ? 'i' : 'j')} = ${n(ov.Mroot)}$`).join(', ')} (overhang, known).` });
      const sub = [...e.ends.map((t) => `\\left(${formTex(t.f, unknowns)}\\right)`), ...e.overhangs.map((ov) => br(ov.Mroot))].join(' + ');
      blocks.push({ t: 'eq', tex: `${sub} = ${n(e.Mext)}` });
      blocks.push({ t: 'result', tex: `${formTex({ c: 0, a: e.lhs.a }, unknowns)} = ${n(e.rhs - e.lhs.c)}${num}` });
      cards.push({ id: `eq-${idx}`, title: `Joint ${e.joint.label}`, subtitle: 'ΣM = 0', blocks });
    } else {
      const g = e.group;
      const h = g.dir === 'h';
      const { parts } = swayTerms(a, e);
      const names = g.joints.map((j) => j.label).join(', ');
      blocks.push({
        t: 'p',
        text: h
          ? `Take ${names} as one free body (cut the columns next to it). Sideways forces on it: column shears ($H$, → + on the joint) and loads.`
          : `Take ${names} as one free body. Vertical forces on it: beam shears ($V$, ↓ + on the joint) and loads.`,
      });
      blocks.push({ t: 'eq', tex: `\\Sigma F_${h ? 'x' : 'y'} = 0: \\quad ${parts.join(' + ')} = 0` });
      for (const t of e.terms.filter((q) => q.kind === 'member')) {
        const m = t.m;
        const arms = loadArmTerms(m);
        const top = `${Msym(m, 'i')} + ${Msym(m, 'j')}${arms.length ? ` ${sum(arms).startsWith('-') ? '' : '+ '}${sum(arms)}` : ''}`;
        const len = m.horizontal ? 'L' : 'h';
        if (t.at === 'j') blocks.push({ t: 'eq', tex: `${Ssym(m, 'j')} = \\dfrac{${top}}{${len}} = ${formTex(m.Fj, unknowns)}` });
        else blocks.push({ t: 'eq', tex: `${Ssym(m, 'i')} = W - ${Ssym(m, 'j')} = ${n(m.W)} - \\dfrac{${top}}{${n(m.L)}} = ${formTex(m.Fi, unknowns)}` });
      }
      blocks.push({ t: 'note', text: `${h ? '$H$' : '$V$'} at the far end: take moments about the member's other end (${h ? 'bottom' : 'left'}), $h$ = ${h ? 'column height' : 'span'}.` });
      const subs = e.terms.map((t) => (t.kind === 'member' ? `\\left(${formTex(t.at === 'i' ? t.m.Fi : t.m.Fj, unknowns)}\\right)` : n(t.value)));
      blocks.push({ t: 'eq', tex: `${subs.join(' + ')} = 0` });
      blocks.push({ t: 'result', tex: `${formTex({ c: 0, a: e.lhs.a }, unknowns)} = ${n(e.rhs)}${num}` });
      const u = unknowns[g.unknown];
      cards.push({ id: `eq-${idx}`, title: `Sway Δ${u.label ? ` ${u.label}` : ''}`, subtitle: h ? 'ΣFx = 0' : 'ΣFy = 0', blocks });
    }
  });
  const nJ = equations.filter((e) => e.kind === 'joint').length;
  const nS = equations.length - nJ;
  const blocks = [
    {
      t: 'p',
      text: `One equation per unknown: ${nJ ? `${nJ} joint equation${nJ > 1 ? 's' : ''} (the end moments at a joint balance any applied moment)` : ''}${nJ && nS ? ' and ' : ''}${nS ? `${nS} sway (shear) equation${nS > 1 ? 's' : ''}` : ''}.`,
    },
  ];
  return { id: 'equations', title: 'Equilibrium equations', blocks, cards };
}

// ───────────────────────── solve ─────────────────────────

function solveSection(a) {
  const { unknowns, equations, X, EI } = a;
  const blocks = [
    { t: 'p', text: `Equations (1)–(${equations.length}) as a matrix:` },
    {
      t: 'matrix',
      rows: equations.map((_, i) => `(${i + 1})`),
      cols: unknowns.map(eiSym),
      cells: equations.map((e) => e.lhs.a.map((v) => n(v, 4))),
      vectors: [{ head: '\\text{RHS}', before: '=', cells: equations.map((e) => n(e.rhs - e.lhs.c, 3)) }],
    },
    { t: 'p', text: 'Solve (elimination):' },
  ];
  unknowns.forEach((u, idx) => blocks.push({ t: 'result', tex: `${eiSym(u)} = ${n(X[idx], 4)}` }));
  blocks.push({ t: 'p', text: `Divide by $EI = ${n(EI, 1)}$ kN·m²:` });
  unknowns.forEach((u, idx) => {
    if (u.kind === 'theta') blocks.push({ t: 'eq', tex: `${uSym(u)} = \\dfrac{${n(X[idx], 4)}}{${n(EI, 1)}} = ${sci(u.real, 4)}\\text{ rad} \\ ${u.real >= 0 ? '↻' : '↺'}` });
    else blocks.push({ t: 'eq', tex: `${uSym(u)} = \\dfrac{${n(X[idx], 4)}}{${n(EI, 1)}} = ${sci(u.real, 4)}\\text{ m} = ${n(u.real * 1000, 3)}\\text{ mm} \\ ${deltaArrow(u)}` });
  });
  const still = unknowns.filter((u) => u.kind === 'delta' && Math.abs(u.value) < 1e-7);
  if (still.length) blocks.push({ t: 'note', text: `${still.map((u) => `$${uSym(u)}$`).join(', ')} = 0: the frame doesn't sway (symmetric). You could have left ${still.length > 1 ? 'them' : 'it'} out.` });
  return { id: 'solve', title: 'Solve', blocks };
}

const deltaArrow = (u) => (u.dir === 'h' ? (u.real >= 0 ? '\\rightarrow' : '\\leftarrow') : u.real >= 0 ? '\\downarrow' : '\\uparrow');

// ───────────────────────── end moments ─────────────────────────

function endMomentsSection(a) {
  const { X } = a;
  const blocks = [{ t: 'p', text: a.unknowns.length ? 'Put the solved values back into the slope-deflection equations:' : 'Nothing can rotate or sway, so the end moments are the fixed-end moments (and statics for overhangs).' }];
  for (const m of a.core) {
    for (const at of ['i', 'j']) {
      const f = at === 'i' ? m.Mi : m.Mj;
      const val = m.M[at === 'i' ? 0 : 1];
      const hasX = f.a.some((v) => Math.abs(v) > 1e-12);
      blocks.push({ t: 'eq', tex: `${Msym(m, at)} = ${hasX ? `${formSubTex(f, X)} = ` : ''}${kNm(val)}` });
    }
  }
  for (const ov of a.overhangs) {
    const at = ov.tip === 'j' ? 'i' : 'j';
    blocks.push({ t: 'eq', tex: `${Msym(ov, at)} = ${kNm(ov.Mroot)} \\ (\\text{statics})` });
  }
  blocks.push({
    t: 'table',
    head: ['Member', '$M$ near (kN·m)', '$M$ far (kN·m)'],
    rows: a.members.map((m) => [`$${name(m.label)}$`, `$${Msym(m, 'i')}$ = ${n(m.M[0], 2)}`, `$${Msym(m, 'j')}$ = ${n(m.M[1], 2)}`]),
  });
  blocks.push({ t: 'note', text: '+ is clockwise on the member end. A clockwise moment on a left (or bottom) end causes sagging there.' });
  return { id: 'moments', title: 'End moments', blocks };
}

// ───────────────────────── end shears ─────────────────────────

function shearsSection(a) {
  const cards = [];
  for (const m of a.members) {
    const len = m.horizontal ? 'L' : 'h';
    const arms = loadArmTerms(m);
    const armSum = arms.length ? ` ${sum(arms).startsWith('-') ? '' : '+ '}${sum(arms)}` : '';
    const blocks = [
      memberFig(m, `${m.label} on its own${m.horizontal ? '' : ', turned to lie flat (bottom on the left)'}: end moments ↻ +, ${m.horizontal ? 'V ↑ +' : 'H ← + (shown ↑)'}`),
      { t: 'eq', tex: `\\Sigma M_{${name(m.i.label)}} = 0: \\quad ${Ssym(m, 'j')} = \\dfrac{${Msym(m, 'i')} + ${Msym(m, 'j')}${arms.length ? ' + \\Sigma Pa' : ''}}{${len}} = \\dfrac{${br(m.M[0], 3)} + ${br(m.M[1], 3)}${armSum}}{${n(m.L)}}` },
      { t: 'result', tex: `${Ssym(m, 'j')} = ${kN(m.F[1])}` },
      { t: 'eq', tex: `\\Sigma F = 0: \\quad ${Ssym(m, 'i')} = W - ${Ssym(m, 'j')} = ${n(m.W, 3)} - ${br(m.F[1], 3)}` },
      { t: 'result', tex: `${Ssym(m, 'i')} = ${kN(m.F[0])}` },
    ];
    if (m.extremes.peaks.length) {
      for (const p of m.extremes.peaks) blocks.push({ t: 'p', text: `Shear ${m.segments.some((s) => Math.abs(s.x0 - p.x) < 1e-9 && s.x0 > 0) ? 'changes sign' : 'is zero'} at $x = ${n(p.x)}$ m from ${m.i.label}: the span moment peaks there, $M = ${n(p.M, 2)}$ kN·m.` });
    }
    cards.push({ id: `sh-${m.id}`, title: `Member ${m.label}`, subtitle: kindOf(m), blocks });
  }
  return {
    id: 'shears',
    title: 'End shears',
    blocks: [
      { t: 'p', text: 'Each member on its own: moments about one end give the shear at the other; $\\Sigma F$ across it gives the first.' },
      { t: 'note', text: 'Beams: V ↑ + on the member. Columns: H ← + on the member (→ on the joint). W is the total load across the member; ΣPa its moment about the near end.' },
    ],
    cards,
  };
}

// ───────────────────────── axial forces and reactions ─────────────────────────

function reactionsSection(a) {
  const model = a.model;
  const unknownsMap = new Map(); // key → { tex, value, solved }
  for (const m of a.members) unknownsMap.set(`N:${m.id}`, { tex: Nsym(m), value: m.N, m });
  for (const r of a.reactions) if (r.kind !== 'M') unknownsMap.set(`${r.kind}:${r.support.id}`, { tex: `${r.kind}_{${name(r.joint.label)}}`, value: r.value, r });
  const jl = new Map(model.loads.map((l) => [l.node, l]));
  const eqs = [];
  for (const j of a.joints) {
    for (const axis of [0, 1]) {
      const terms = []; // unknowns: { key, coef }
      const known = []; // { sym, value }
      for (const m of a.members) {
        const atI = m.i.id === j.id;
        if (!atI && m.j.id !== j.id) continue;
        const away = atI ? m.dir[axis] : -m.dir[axis];
        if (away) terms.push({ key: `N:${m.id}`, coef: away });
        const sh = -(atI ? m.F[0] : m.F[1]) * m.yp[axis];
        if (m.yp[axis]) known.push({ sym: m.yp[axis] < 0 ? Ssym(m, atI ? 'i' : 'j') : `-${Ssym(m, atI ? 'i' : 'j')}`, value: sh });
      }
      const l = jl.get(j.id);
      const lv = l ? (axis === 0 ? l.Fx : l.Fy) : 0;
      if (Math.abs(lv) > TOL) known.push({ sym: n(lv, 2), value: lv, load: true });
      for (const r of a.reactions) if (r.joint.id === j.id && r.kind === (axis === 0 ? 'H' : 'V')) terms.push({ key: `${r.kind}:${r.support.id}`, coef: 1 });
      if (terms.length) eqs.push({ j, axis, terms, known });
    }
  }
  // solve one unknown at a time, as by hand
  const solved = new Map();
  const steps = [];
  let progress = true;
  while (progress) {
    progress = false;
    for (const e of eqs) {
      if (e.done) continue;
      const open = e.terms.filter((t) => !solved.has(t.key));
      if (open.length !== 1) {
        if (!open.length) e.done = true;
        continue;
      }
      const t = open[0];
      const rest = e.known.reduce((s, k) => s + k.value, 0) + e.terms.filter((q) => q !== t).reduce((s, q) => s + q.coef * solved.get(q.key), 0);
      const value = -rest / t.coef;
      solved.set(t.key, value);
      steps.push({ e, t, value });
      e.done = true;
      progress = true;
    }
  }
  const cards = [];
  const byJoint = new Map();
  for (const s of steps) {
    if (!byJoint.has(s.e.j.id)) byJoint.set(s.e.j.id, []);
    byJoint.get(s.e.j.id).push(s);
  }
  for (const j of a.joints) {
    const list = byJoint.get(j.id);
    if (!list) continue;
    const blocks = [];
    for (const { e, t, value } of list) {
      const symParts = e.terms.map((q) => {
        const u = unknownsMap.get(q.key);
        return { sign: q.coef < 0 ? -1 : 1, body: u.tex };
      });
      const knownParts = e.known.map((k) => ({ sign: k.sym.startsWith('-') ? -1 : 1, body: k.sym.replace(/^-/, '') }));
      const numParts = [
        ...e.terms.map((q) => (q === t ? { sign: q.coef < 0 ? -1 : 1, body: unknownsMap.get(q.key).tex } : { sign: 1, body: br(q.coef * solved.get(q.key), 2) })),
        ...e.known.map((k) => ({ sign: 1, body: br(k.value, 2) })),
      ];
      const u = unknownsMap.get(t.key);
      const tag = u.m ? (Math.abs(value) < 1e-6 ? '\\ (\\text{zero})' : value > 0 ? '\\ (\\text{T})' : '\\ (\\text{C})') : '';
      blocks.push(
        { t: 'eq', tex: `\\Sigma F_${e.axis === 0 ? 'x' : 'y'} = 0: \\quad ${sum([...symParts, ...knownParts])} = 0` },
        { t: 'eq', tex: `${sum(numParts)} = 0` },
        { t: 'result', tex: `${u.tex} = ${kN(value)}${tag}` },
      );
    }
    cards.push({ id: `jt-${j.id}`, title: `Joint ${j.label}`, subtitle: model.supports.some((s) => s.node === j.id) ? 'support' : '', blocks });
  }
  const blocks = [
    { t: 'p', text: 'With every end shear known, take each joint on its own: $\\Sigma F_x = 0$ and $\\Sigma F_y = 0$ give the axial forces $N$ (tension +) and the reactions ($H$ → +, $V$ ↑ +). Start where only one force is unknown.' },
    { t: 'note', text: 'On a joint: a beam end pushes down by its V, a column end pushes right by its H, and a member in tension pulls the joint towards itself.' },
  ];
  const left = [...unknownsMap.keys()].filter((k) => !solved.has(k));
  const tail = [];
  if (left.length) {
    const allZero = left.every((k) => Math.abs(unknownsMap.get(k).value) < 1e-6);
    tail.push({
      t: 'note',
      text: `Statics can't split ${left.map((k) => `$${unknownsMap.get(k).tex}$`).join(', ')} on ${left.length > 1 ? 'their' : 'its'} own (more than one support resists the same direction).${allZero ? ' With no load along them they are taken as 0.' : ' They are shared as the stiffness solution gives (members don’t change length).'}`,
    });
  }
  // fixed-support moments
  for (const r of a.reactions.filter((q) => q.kind === 'M')) {
    const at = a.members.filter((m) => m.i.id === r.joint.id || m.j.id === r.joint.id);
    const syms = at.map((m) => Msym(m, m.i.id === r.joint.id ? 'i' : 'j'));
    tail.push({ t: 'eq', tex: `M_{${name(r.joint.label)}} = ${syms.join(' + ')} = ${kNm(r.value)} \\ ${r.value >= 0 ? '↻' : '↺'}` });
  }
  if (a.reactions.some((q) => q.kind === 'M')) tail.unshift({ t: 'p', text: 'Moment at a fixed support: the member end moment there (the support holds the member end with it).' });
  // reactions table and overall checks
  const R = a.reactions;
  tail.push(
    { t: 'table', head: ['Reaction', 'Value'], rows: R.map((r) => [`$${r.kind}_{${name(r.joint.label)}}$`, r.kind === 'M' ? `${n(Math.abs(r.value), 2)} kN·m ${r.value >= 0 ? '↻' : '↺'}` : `${n(Math.abs(r.value), 2)} kN ${r.kind === 'H' ? (r.value >= 0 ? '→' : '←') : r.value >= 0 ? '↑' : '↓'}`]) },
    ...globalChecks(a),
    frameFig(a, {
      caption: 'Reactions found (kN, kN·m)',
      dims: false,
      reactions: R.map((r) => ({ x: r.joint.x, y: r.joint.y, kind: r.kind, value: r.value, label: r.joint.label })),
    }),
  );
  return { id: 'reactions', title: 'Axial forces and reactions', blocks, cards, after: tail };
}

function globalChecks(a) {
  const model = a.model;
  let fx = 0;
  let fy = 0;
  let mo = 0;
  const o = a.joints.find((j) => model.supports.some((s) => s.node === j.id)) ?? a.joints[0];
  const moment = (x, y, Fx, Fy) => -((x - o.x) * Fy - (y - o.y) * Fx); // clockwise +
  for (const l of model.loads) {
    const j = a.joints.find((q) => q.id === l.node);
    fx += l.Fx;
    fy += l.Fy;
    mo += moment(j.x, j.y, l.Fx, l.Fy) + l.M;
  }
  for (const m of a.members) {
    for (const q of m.loads) {
      const { W, Wa } = loadTotals([q]);
      if (Math.abs(W) < TOL) continue;
      const [Fx, Fy] = [-m.yp[0] * W, -m.yp[1] * W];
      const s = Wa / W;
      fx += Fx;
      fy += Fy;
      mo += moment(m.i.x + m.dir[0] * s, m.i.y + m.dir[1] * s, Fx, Fy);
    }
  }
  let rx = 0;
  let ry = 0;
  let rm = 0;
  for (const r of a.reactions) {
    if (r.kind === 'H') {
      rx += r.value;
      rm += moment(r.joint.x, r.joint.y, r.value, 0);
    } else if (r.kind === 'V') {
      ry += r.value;
      rm += moment(r.joint.x, r.joint.y, 0, r.value);
    } else rm += r.value; // the support turns the member end with it
  }
  return [
    { t: 'p', text: 'Whole structure:' },
    { t: 'check', tex: `\\Sigma F_x: \\ ${n(rx, 3)} ${fx < 0 ? '-' : '+'} ${n(Math.abs(fx), 3)} = ${n(rx + fx, 3)} ${CHECK}` },
    { t: 'check', tex: `\\Sigma F_y: \\ ${n(ry, 3)} ${fy < 0 ? '-' : '+'} ${n(Math.abs(fy), 3)} = ${n(ry + fy, 3)} ${CHECK}` },
    { t: 'check', tex: `\\Sigma M_{${name(o.label)}}: \\ ${n(rm, 3)} ${mo < 0 ? '-' : '+'} ${n(Math.abs(mo), 3)} = ${n(rm + mo, 3)} ${CHECK}` },
  ];
}

// ───────────────────────── diagrams ─────────────────────────

function diagramsSection(a) {
  const rows = [];
  for (const m of a.members) {
    const e = m.extremes;
    const peak = e.peaks.length ? e.peaks.map((p) => `${n(p.M, 2)} at ${n(p.x, 2)} m`).join('; ') : '–';
    rows.push([`$${name(m.label)}$`, n(poly.at(m.segments[0].M, 0), 2), n(poly.at(m.segments.at(-1).M, m.L), 2), peak]);
  }
  const blocks = [
    { t: 'p', text: 'Along each member: $M(x) = M_{\\text{near}} + V_{\\text{near}}\\,x - $ (loads), read from the left / bottom end. Sagging + (tension on the bottom of a beam, the right of a column).' },
    frameFig(a, { caption: 'Shear force diagram (kN): + on the top of beams, the left of columns', dims: false, loads: false, diagram: { what: 'V', members: diagramData(a, 'V') } }),
    frameFig(a, { caption: 'Bending moment diagram (kN·m), drawn on the tension side', dims: false, loads: false, diagram: { what: 'M', members: diagramData(a, 'M') } }),
    { t: 'table', head: ['Member', 'M(0), sagging +', 'M(L), sagging +', 'Span peak'], rows, align: ['l', 'r', 'r', 'l'] },
  ];
  const cf = a.members.flatMap((m) => m.extremes.contraflexure.map((x) => `${m.label}: ${n(x, 2)} m`));
  if (cf.length) blocks.push({ t: 'p', text: `Points of contraflexure ($M = 0$), from the left / bottom end: ${cf.join(', ')}.` });
  blocks.push({ t: 'note', text: 'Internal M uses sagging + along the member; the end moments ↻ + convert as $M(0) = M_{\\text{near}}$ and $M(L) = -M_{\\text{far}}$.' });
  // deflected shape
  const turns = a.unknowns.map((u) => (u.kind === 'theta' ? `$${uSym(u)} = ${sci(u.real, 3)}$ rad` : `$${uSym(u)} = ${n(u.real * 1000, 2)}$ mm`));
  blocks.push(
    frameFig(a, { caption: 'Deflected shape (exaggerated)', dims: false, loads: false, deflected: { members: deflectedData(a) } }),
    ...(turns.length ? [{ t: 'p', text: turns.join(', ') + '.' }] : []),
  );
  return { id: 'diagrams', title: 'Shear force, bending moment and deflected shape', blocks };
}

// ───────────────────────── answers ─────────────────────────

function answersSection(a) {
  const rows = [];
  for (const m of a.members) rows.push([`$${Msym(m, 'i')}$, $${Msym(m, 'j')}$`, `${n(m.M[0], 2)}, ${n(m.M[1], 2)} kN·m`]);
  for (const r of a.reactions) rows.push([`$${r.kind}_{${name(r.joint.label)}}$`, r.kind === 'M' ? `${n(Math.abs(r.value), 2)} kN·m ${r.value >= 0 ? '↻' : '↺'}` : `${n(Math.abs(r.value), 2)} kN ${r.kind === 'H' ? (r.value >= 0 ? '→' : '←') : r.value >= 0 ? '↑' : '↓'}`]);
  for (const u of a.unknowns) rows.push([`$${uSym(u)}$`, u.kind === 'theta' ? `$${sci(u.real, 3)}$ rad` : `${n(u.real * 1000, 2)} mm`]);
  for (const m of a.members) for (const p of m.extremes.peaks) rows.push([`Span $M$ in ${m.label}`, `${n(p.M, 2)} kN·m at ${n(p.x, 2)} m`]);
  return { id: 'answers', title: 'Answers', blocks: [{ t: 'table', head: ['Quantity', 'Value'], rows }] };
}

export { FRAME_SUPPORTS };
