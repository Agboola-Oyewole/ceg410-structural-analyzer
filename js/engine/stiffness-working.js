// The matrix stiffness (displacement) method, written out step by step the way
// textbooks set it out (e.g. Mau, Introduction to Structural Analysis, ch. 1).
//
//   buildStiffnessSection(t, sol) → { id, title, blocks, cards: [step, …] }
//
// t   = prepareTruss(model)
// sol = the analysis (may be not ok: an unsupported or unstable truss still
//       gets steps 1–5, so the "unconstrained" matrix is shown)
//
// Units on screen are kN and mm, so [K] is in kN/mm (= MN/m), {d} in mm and
// {F} in kN: [K]{d} = {F} needs no conversion factors.
// The numbers come from the same assembleStiffness() the solver uses.

import * as T from './tex.js';
import { fmt, fmtFixed } from '../core/format.js';
import { assembleStiffness, memberStiffness } from './truss.js';
import { structureFig, barFig } from './figures.js';

const SUPPORT_WORD = { pin: 'Pin', roller: 'Roller', rollerX: 'Wall roller' };
const s1 = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function buildStiffnessSection(t, sol) {
  const { n, K, F, restrained, free } = assembleStiffness(t);

  // ── labels and number formats ──
  const dofTex = (d) => `${d % 2 ? 'v' : 'u'}_{${T.name(t.joints[d >> 1].label)}}`;
  const dofs = Array.from({ length: n }, (_, d) => d);
  const maxK = Math.max(1e-12, ...K.flat().map((v) => Math.abs(v / 1000)));
  const kdp = maxK >= 1 ? 2 : 4;
  const kv = (v) => (Math.abs(v / 1000) < maxK * 1e-9 ? '0' : fmtFixed(v / 1000, kdp)); // kN/m → kN/mm
  const cs = (v) => fmt(Math.abs(v) < 1e-12 ? 0 : v, 4);
  const reactionAt = new Map(t.reactions.map((r) => [2 * t.index.get(r.node) + (r.dir === 'x' ? 0 : 1), r]));
  const loadTex = (d) => {
    const r = reactionAt.get(d);
    if (!r) return fmt(F[d], 2);
    const R = T.reaction(r.joint.label, r.dir);
    return Math.abs(F[d]) < 1e-12 ? `$${R}$` : `$${fmt(F[d], 2)} + ${R}$`;
  };

  const cards = [];
  const card = (id, title, subtitle, blocks) => cards.push({ id, joint: null, title, subtitle, blocks, solved: [] });
  const section = () => ({
    id: 'stiffness',
    title: 'Matrix stiffness method',
    blocks: [
      { t: 'p', text: 'Unknowns are the joint movements $\\{d\\}$. Build $[K]$, solve $[K]\\{d\\} = \\{F\\}$, then get the forces.' },
    ],
    cards,
  });

  // ── 1. degrees of freedom ──
  card('k-dofs', 'Step 1 · Degrees of freedom', `$2j = ${n}$`, [
    { t: 'p', text: 'Each joint can move $u$ (→ +) and $v$ (↑ +). A support makes that movement zero.' },
    structureFig(t, { dofs: restrained, loads: false, angles: false, dims: false, caption: 'The movements at each joint; greyed = stopped by a support' }),
    {
      t: 'table',
      head: ['Joint', 'Movements', 'Support', 'Fixed'],
      rows: t.joints.map((j, k) => {
        const fixed = [2 * k, 2 * k + 1].filter((d) => restrained.has(d));
        const sup = t.model.supports.find((s) => s.node === j.id);
        return [
          j.label,
          `$${dofTex(2 * k)},\\; ${dofTex(2 * k + 1)}$`,
          sup ? (SUPPORT_WORD[sup.type] ?? sup.type) : '–',
          fixed.length ? `$${fixed.map((d) => `${dofTex(d)} = 0`).join(',\\; ')}$` : '–',
        ];
      }),
      align: ['l', 'l', 'l', 'l'],
    },
  ]);

  // ── 2. bar stiffness ──
  const show = t.members.find((m) => Math.abs(m.c) > 1e-9 && Math.abs(m.s) > 1e-9) ?? t.members[0];
  const barBlocks = [
    { t: 'eq', tex: 'L = \\sqrt{\\Delta x^2 + \\Delta y^2},\\quad c = \\cos\\theta = \\frac{\\Delta x}{L},\\quad s = \\sin\\theta = \\frac{\\Delta y}{L}' },
    { t: 'eq', tex: '\\frac{EA}{L}\\ \\text{in kN/mm, with } E \\text{ in kN/mm}^2 (= \\text{GPa}),\\ A \\text{ in mm}^2,\\ L \\text{ in mm}' },
  ];
  if (show) {
    const dx = show.b.x - show.a.x;
    const dy = show.b.y - show.a.y;
    barBlocks.push({ t: 'p', text: `Bar ${show.label} (${show.a.label} → ${show.b.label}):` });
    barBlocks.push(barFig(show, `Bar ${show.label}: Δx, Δy and L in m, θ from the horizontal`));
    barBlocks.push({
      t: 'eq',
      tex: `L = \\sqrt{${T.paren(dx, 3)}^2 + ${T.paren(dy, 3)}^2} = ${fmt(show.L, 4)}\\text{ m},\\quad c = \\frac{${fmt(dx, 3)}}{${fmt(show.L, 4)}} = ${cs(show.c)},\\quad s = \\frac{${fmt(dy, 3)}}{${fmt(show.L, 4)}} = ${cs(show.s)}`,
    });
    barBlocks.push({
      t: 'eq',
      tex: `\\frac{EA}{L} = \\frac{${fmt(show.E / 1e6, 3)} \\times ${fmt(show.A * 1e6, 2)}}{${fmt(show.L * 1000, 2)}} = ${kv((show.E * show.A) / show.L)}\\text{ kN/mm}`,
    });
  }
  barBlocks.push({
    t: 'table',
    head: ['Bar', 'L (m)', 'c', 's', 'EA/L (kN/mm)'],
    rows: t.members.map((m) => [m.label, fmt(m.L, 4), cs(m.c), cs(m.s), kv((m.E * m.A) / m.L)]),
    align: ['l', 'r', 'r', 'r', 'r'],
  });
  card('k-bars', 'Step 2 · Bar stiffness EA/L', s1(t.members.length, 'bar'), barBlocks);

  // ── 3. member matrices ──
  const memberMats = t.members.map((m) => ({ m, ...memberStiffness(t, m) }));
  const kBlocks = [
    {
      t: 'eq',
      tex: '[k] = \\frac{EA}{L}\\begin{bmatrix} c^2 & cs & -c^2 & -cs \\\\ cs & s^2 & -cs & -s^2 \\\\ -c^2 & -cs & c^2 & cs \\\\ -cs & -s^2 & cs & s^2 \\end{bmatrix}',
    },
    { t: 'note', text: 'Order: $u_i, v_i, u_j, v_j$ (start joint, then end joint).' },
  ];
  if (show) {
    const e = (show.E * show.A) / show.L;
    kBlocks.push({ t: 'p', text: `Bar ${show.label}:` });
    kBlocks.push({ t: 'eq', tex: `\\tfrac{EA}{L}c^2 = ${kv(e)} \\times ${T.paren(show.c, 4)}^2 = ${kv(e * show.c * show.c)}` });
    kBlocks.push({ t: 'eq', tex: `\\tfrac{EA}{L}cs = ${kv(e)} \\times ${T.paren(show.c, 4)} \\times ${T.paren(show.s, 4)} = ${kv(e * show.c * show.s)}` });
    kBlocks.push({ t: 'eq', tex: `\\tfrac{EA}{L}s^2 = ${kv(e)} \\times ${T.paren(show.s, 4)}^2 = ${kv(e * show.s * show.s)}` });
  }
  kBlocks.push({
    t: 'matrices',
    items: memberMats.map(({ m, EAL, dofs: md, k }) => ({
      title: `Bar ${m.label}: $EA/L = ${kv(EAL)}$, $c = ${cs(m.c)}$, $s = ${cs(m.s)}$`,
      rows: md.map(dofTex),
      cols: md.map(dofTex),
      cells: k.map((row) => row.map(kv)),
    })),
  });
  card('k-members', 'Step 3 · Bar matrices [k]', '4 × 4, kN/mm', kBlocks);

  // ── 4. assembly ──
  const asmBlocks = [{ t: 'p', text: 'Add every $[k]$ into the boxes with the same row and column labels.' }];
  for (const d of dofs) {
    const parts = memberMats.flatMap(({ m, dofs: md, k }) => {
      const p = md.indexOf(d);
      return p >= 0 && Math.abs(k[p][p]) > maxK * 1e-6 ? [{ m, v: k[p][p] }] : [];
    });
    if (parts.length >= 2) {
      asmBlocks.push({ t: 'p', text: `e.g. bars ${parts.map((p) => p.m.label).join(', ')} meet at joint ${t.joints[d >> 1].label}:` });
      asmBlocks.push({ t: 'eq', tex: `K_{${dofTex(d)},\\,${dofTex(d)}} = ${parts.map((p) => T.paren(p.v / 1000, kdp)).join(' + ')} = ${kv(K[d][d])}` });
      break;
    }
  }
  asmBlocks.push({
    t: 'matrix',
    rows: dofs.map(dofTex),
    cols: dofs.map(dofTex),
    cells: K.map((row) => row.map(kv)),
    vectors: [
      { head: '\\{d\\}', cells: dofs.map((d) => `$${dofTex(d)}$`) },
      { head: '\\{F\\}', cells: dofs.map(loadTex), before: '=' },
    ],
  });
  asmBlocks.push({ t: 'note', text: '$\\{F\\}$: joint loads (kN) plus the unknown reactions. $[K]$ is symmetric. With no supports it is singular: the truss could slide away.' });
  card('k-assemble', 'Step 4 · Global matrix [K]', `$${n} \\times ${n}$`, asmBlocks);

  // ── 5. supports ──
  if (!t.reactions.length) {
    card('k-supports', 'Step 5 · Apply the supports', 'none yet', [
      { t: 'p', text: 'No supports, so $[K]$ is singular and $[K]\\{d\\} = \\{F\\}$ has no single answer. Add a pin and a roller to carry on.' },
    ]);
    return section();
  }
  const fixedList = [...restrained].sort((a, b) => a - b);
  const supBlocks = [
    { t: 'p', text: `$${fixedList.map((d) => `${dofTex(d)} = 0`).join(',\\; ')}$: remove ${fixedList.length === 1 ? 'that row and column' : 'those rows and columns'}.` },
    { t: 'matrix', rows: dofs.map(dofTex), cols: dofs.map(dofTex), cells: K.map((row) => row.map(kv)), strike: fixedList },
  ];
  if (free.length) {
    supBlocks.push({ t: 'p', text: `Left: $[K_{ff}]\\{d_f\\} = \\{F_f\\}$, ${s1(free.length, 'equation')}.` });
    supBlocks.push({
      t: 'matrix',
      rows: free.map(dofTex),
      cols: free.map(dofTex),
      cells: free.map((r) => free.map((c) => kv(K[r][c]))),
      vectors: [
        { head: '\\{d_f\\}', cells: free.map((d) => `$${dofTex(d)}$`) },
        { head: '\\{F_f\\}', cells: free.map((d) => fmt(F[d], 2)), before: '=' },
      ],
    });
  }
  card('k-supports', 'Step 5 · Apply the supports', `${free.length} free`, supBlocks);

  // ── 6. solve ──
  if (!sol?.ok || !sol.stiffness?.ok) {
    card('k-solve', 'Step 6 · Solve for the movements', 'no answer', [
      { t: 'p', text: '$[K_{ff}]$ is singular: part of the truss can move without stretching any bar (a mechanism).' },
      ...(sol?.message ? [{ t: 'note', text: sol.message }] : []),
    ]);
    return section();
  }
  const st = sol.stiffness;
  const d = st.d; // m
  const maxmm = Math.max(...d.map((v) => Math.abs(v * 1000)));
  const ddp = maxmm >= 1 ? 3 : maxmm >= 0.01 ? 4 : 6;
  const dmm = (v) => (Math.abs(v * 1000) < 1e-12 ? '0' : fmtFixed(v * 1000, ddp));
  let resid = 0;
  for (const r of free) {
    let s = -F[r];
    for (const c of free) s += K[r][c] * d[c];
    resid = Math.max(resid, Math.abs(s));
  }
  card('k-solve', 'Step 6 · Solve for the movements', 'Gaussian elimination', [
    { t: 'eq', tex: '\\{d_f\\} = [K_{ff}]^{-1}\\{F_f\\}' },
    structureFig(t, { displaced: d, loads: true, angles: false, dims: false, caption: 'Solid: the truss as drawn' }),
    {
      t: 'table',
      head: ['Joint', 'u (mm)', 'v (mm)'],
      rows: t.joints.map((j, k) => [j.label, restrained.has(2 * k) ? '0' : dmm(d[2 * k]), restrained.has(2 * k + 1) ? '0' : dmm(d[2 * k + 1])]),
      align: ['l', 'r', 'r'],
    },
    { t: 'check', tex: `\\max\\big|[K_{ff}]\\{d_f\\} - \\{F_f\\}\\big| = ${resid < 5e-4 ? '0.000' : fmt(resid, 4)}\\text{ kN}${resid < 5e-3 ? T.CHECK : ''}` },
  ]);

  // ── 7. bar forces ──
  const uv = (jointId) => {
    const k = t.index.get(jointId);
    return [d[2 * k], d[2 * k + 1]];
  };
  const p = (v) => (Math.abs(v * 1000) < 1e-12 ? '0' : T.paren(v * 1000, ddp));
  const q = (v) => (Math.abs(v * 1000) < 1e-12 ? '0' : fmtFixed(v * 1000, ddp));
  const forceBlocks = [{ t: 'eq', tex: 'N = \\frac{EA}{L}\\Big[(u_j - u_i)\\,c + (v_j - v_i)\\,s\\Big]' }, { t: 'note', text: '+ tension, − compression.' }];
  for (const m of t.members) {
    const [ui, vi] = uv(m.i);
    const [uj, vj] = uv(m.j);
    const N = st.N.get(m.id);
    forceBlocks.push({
      t: 'eq',
      tex: `${T.force(m.label)} = ${kv((m.E * m.A) / m.L)}\\Big[(${q(uj)} - ${p(ui)})(${cs(m.c)}) + (${q(vj)} - ${p(vi)})(${cs(m.s)})\\Big] = ${fmtFixed(Math.abs(N) <= t.tol ? 0 : N, 2)}\\text{ kN}\\;${T.nature(N, t.tol)}`,
    });
  }
  card('k-forces', 'Step 7 · Bar forces', 'EA/L × stretch', forceBlocks);

  // ── 8. reactions ──
  const reactBlocks = [{ t: 'eq', tex: 'R = (\\text{its row of } [K])\\{d\\} - (\\text{load there})' }];
  for (const r of t.reactions) {
    const row = 2 * t.index.get(r.node) + (r.dir === 'x' ? 0 : 1);
    const terms = dofs.filter((c) => Math.abs(d[c]) > 1e-15 && Math.abs(K[row][c] / 1000) > maxK * 1e-9);
    const sum = terms.map((c) => `(${kv(K[row][c])})(${fmtFixed(d[c] * 1000, ddp)})`).join(' + ') || '0';
    const load = Math.abs(F[row]) > 1e-12 ? ` - ${T.paren(F[row], 2)}` : '';
    const R = st.R.get(r.id);
    const Rv = Math.abs(R) <= t.tol ? 0 : R;
    reactBlocks.push({ t: 'eq', tex: `${T.reaction(r.joint.label, r.dir)} = ${sum}${load} = ${fmtFixed(Rv, 2)}\\text{ kN}\\;${T.reactionArrow(Rv, r.dir, t.tol)}` });
  }
  card('k-reactions', 'Step 8 · Reactions', 'rows removed in step 5', reactBlocks);

  // ── 9. check ──
  if (sol.method === 'statics') {
    let worst = 0;
    const rows = t.members.map((m) => {
      const a = sol.members.get(m.id).N;
      const b = st.N.get(m.id);
      worst = Math.max(worst, Math.abs(a - b));
      return [`$${T.force(m.label)}$`, fmtFixed(a, 2), fmtFixed(Math.abs(b) <= t.tol ? 0 : b, 2)];
    });
    card('k-check', 'Step 9 · Check', 'vs method of joints', [
      { t: 'table', head: ['Bar', 'Joints (kN)', 'Matrix (kN)'], rows, align: ['l', 'r', 'r'] },
      { t: 'check', tex: `\\max\\,|\\Delta N| = ${worst < 5e-4 ? '0.000' : fmt(worst, 4)}\\text{ kN}${worst < 5e-3 ? T.CHECK : ''}` },
    ]);
  } else {
    let worst = 0;
    for (const j of t.joints) {
      let fx = t.loadAt.get(j.id)?.Fx ?? 0;
      let fy = t.loadAt.get(j.id)?.Fy ?? 0;
      for (const m of t.membersAt(j.id)) {
        const N = st.N.get(m.id);
        const sgn = m.i === j.id ? 1 : -1; // tension pulls the joint towards the bar's other end
        fx += N * m.c * sgn;
        fy += N * m.s * sgn;
      }
      for (const r of t.reactionsAt(j.id)) {
        if (r.dir === 'x') fx += st.R.get(r.id);
        else fy += st.R.get(r.id);
      }
      worst = Math.max(worst, Math.abs(fx), Math.abs(fy));
    }
    card('k-check', 'Step 9 · Check', 'every joint balances', [
      { t: 'check', tex: `\\max\\,|\\Sigma F_x|,\\,|\\Sigma F_y| = ${worst < 5e-4 ? '0.000' : fmt(worst, 4)}\\text{ kN}${worst < 5e-3 ? T.CHECK : ''}` },
    ]);
  }
  return section();
}
