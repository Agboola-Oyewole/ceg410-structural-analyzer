// The hand calculation for a truss, written out step by step.
//
// buildWorking() returns { sections, solvedAt }. Each section is
// { id, title, blocks, cards? }. Blocks are plain data for the UI to render:
//   { t: 'p', text }            paragraph; $…$ is inline maths
//   { t: 'note', text }         smaller explanatory text
//   { t: 'eq', tex }            display equation
//   { t: 'result', tex }        an answer (highlighted)
//   { t: 'check', tex }         a verification line
//   { t: 'table', head, rows }  cells may contain $…$
//   { t: 'matrix', rows, cols, cells, vectors?, strike? }   a matrix (stiffness method)
//   { t: 'matrices', items: [matrix, …] }                    several small matrices
//   { t: 'fig', kind, … }       a diagram with lengths (m), angles (°) and forces (kN); see figures.js
// Cards are the joints of the method of joints, and the steps of the matrix
// stiffness method: { id, joint, title, subtitle, blocks, solved }.
//
// The numbers come from the same equations the text shows. The tests
// confirm they agree with the matrix solution in truss.js.

import * as T from './tex.js';
import { fmt, fmtFixed } from '../core/format.js';
import { buildStiffnessSection } from './stiffness-working.js';
import { structureFig, jointFig } from './figures.js';

const EPS = 1e-9;
const sign = (v) => (v < 0 ? -1 : 1);
const dirFrom = (m, jointId) => (m.i === jointId ? [m.c, m.s] : [-m.c, -m.s]);
const NATURE_WORD = { tension: 'Tension', compression: 'Compression', zero: 'Zero' };

export function buildWorking(t, sol) {
  const sections = [determinacySection(t, sol)];
  const solvedAt = new Map();
  if (!sol.ok) {
    // Even an unsupported or unstable truss has a stiffness matrix: show it.
    if (t?.members.length) sections.push(buildStiffnessSection(t, sol));
    return { sections, solvedAt };
  }

  let known = new Map();
  if (t.reactions.length === 3) {
    const r = reactionsSection(t, sol);
    sections.push(r.section);
    known = r.known;
  }
  sections.push(zeroSection(t, sol));
  if (sol.method === 'statics') sections.push(jointsSection(t, sol, known, solvedAt));
  else sections.push(indeterminateSection(sol));
  sections.push(summarySection(t, sol, solvedAt));
  sections.push(buildStiffnessSection(t, sol));
  return { sections, solvedAt };
}

// ───────────────────────── 1. determinacy ─────────────────────────

function determinacySection(t, sol) {
  const d = sol.determinacy;
  const blocks = [
    ...(t?.members.length ? [structureFig(t, { caption: 'The truss: lengths in m, angles from the horizontal, loads in kN' })] : []),
    { t: 'p', text: 'Count the joints $j$, members $m$ and reaction components $r$:' },
    { t: 'eq', tex: `j = ${d.j},\\qquad m = ${d.m},\\qquad r = ${d.r}` },
    { t: 'eq', tex: `m + r = ${d.m} + ${d.r} = ${d.lhs},\\qquad 2j = 2 \\times ${d.j} = ${d.rhs}` },
  ];
  if (d.status === 'determinate') blocks.push({ t: 'result', tex: 'm + r = 2j \\;\\Rightarrow\\; \\text{statically determinate}' });
  else if (d.status === 'indeterminate') blocks.push({ t: 'result', tex: `m + r > 2j \\;\\Rightarrow\\; \\text{indeterminate to degree } ${d.degree}` });
  else if (d.lhs < d.rhs) blocks.push({ t: 'result', tex: 'm + r < 2j \\;\\Rightarrow\\; \\text{unstable (a mechanism)}' });

  if (sol.ok) {
    blocks.push({ t: 'note', text: 'The stiffness matrix of the truss is non-singular, so the geometry is stable as well.' });
  } else {
    blocks.push({ t: 'note', text: sol.message });
  }
  return { id: 'determinacy', title: 'Determinacy and stability', blocks };
}

// ───────────────────────── 2. reactions ─────────────────────────

function reactionsSection(t, sol) {
  const R = t.reactions;
  const known = new Map();
  const sym = (r) => T.reaction(r.joint.label, r.dir);
  const blocks = [
    {
      t: 'p',
      text: `There are three reaction components (${R.map((r) => `$${sym(r)}$`).join(', ')}), so the three equations of overall equilibrium give them directly. Positive directions are $\\rightarrow$, $\\uparrow$ and clockwise ($\\circlearrowright$) for moments.`,
    },
    structureFig(t, {
      reactions: 'symbols',
      angles: false,
      caption: 'Free-body diagram of the whole truss: supports replaced by reactions (assumed → and ↑). Lever arms are the distances in m.',
    }),
  ];

  const loads = [];
  for (const joint of t.joints) {
    const l = t.loadAt.get(joint.id);
    if (!l) continue;
    if (l.Fx) loads.push({ joint, dir: 'x', F: l.Fx });
    if (l.Fy) loads.push({ joint, dir: 'y', F: l.Fy });
  }
  const order = (joint, dir) => 2 * t.index.get(joint.id) + (dir === 'x' ? 0 : 1);

  // Clockwise moment about P of a unit force at a joint: (y − yP)Fx − (x − xP)Fy.
  function momentEq(P, pName) {
    const arm = (joint, dir) => (dir === 'x' ? joint.y - P.y : -(joint.x - P.x));
    const items = [];
    for (const r of R) {
      const k = arm(r.joint, r.dir);
      if (Math.abs(k) > EPS) items.push({ r, k, order: order(r.joint, r.dir) });
    }
    for (const c of loads) {
      const k = arm(c.joint, c.dir);
      if (Math.abs(k) > EPS) items.push({ load: c, k, order: order(c.joint, c.dir) });
    }
    items.sort((p, q) => p.order - q.order);
    return { title: `\\circlearrowright\\;\\Sigma M_{${pName}} = 0`, short: `\\Sigma M_{${pName}}`, items, moment: true };
  }

  function forceEq(dir) {
    const items = [];
    for (const r of R) if (r.dir === dir) items.push({ r, k: 1, order: order(r.joint, dir) });
    for (const c of loads) if (c.dir === dir) items.push({ load: c, k: 1, order: order(c.joint, dir) });
    items.sort((p, q) => p.order - q.order);
    const arrow = dir === 'x' ? '\\rightarrow' : '\\uparrow';
    return { title: `${arrow}\\;\\Sigma F_${dir} = 0`, short: `\\Sigma F_${dir}`, items, moment: false };
  }

  const armText = (k) => `(${fmt(Math.abs(k), 3)})`;
  const symbolic = (eq, it) => {
    if (it.r) return { sign: sign(it.k), body: sym(it.r) + (eq.moment ? armText(it.k) : '') };
    const c = it.k * it.load.F;
    return { sign: sign(c), body: T.num(Math.abs(it.load.F)) + (eq.moment ? armText(it.k) : '') };
  };
  const substituted = (eq, it) => {
    if (it.r && known.has(it.r.id)) return { sign: sign(it.k), body: T.paren(known.get(it.r.id)) + (eq.moment ? armText(it.k) : '') };
    return symbolic(eq, it);
  };
  const unknownItems = (eq) => eq.items.filter((it) => it.r && !known.has(it.r.id));
  const constant = (eq) =>
    eq.items.reduce((s, it) => {
      if (it.load) return s + it.k * it.load.F;
      if (known.has(it.r.id)) return s + it.k * known.get(it.r.id);
      return s;
    }, 0);

  function writeResult(r, value) {
    const arrow = T.reactionArrow(value, r.dir, t.tol);
    const tex =
      Math.abs(value) <= t.tol
        ? `${sym(r)} = 0`
        : value > 0
          ? `${sym(r)} = ${T.kN(value)}\\;${arrow}`
          : `${sym(r)} = ${T.kN(value)}\\quad\\text{i.e. } ${T.kN(-value)}\\;${arrow}`;
    blocks.push({ t: 'result', tex });
  }

  function solveWith(eq, intro) {
    const [u] = unknownItems(eq);
    const C = constant(eq);
    const value = -C / u.k;
    blocks.push({ t: 'p', text: intro });
    const l1 = T.sum(eq.items.map((it) => symbolic(eq, it)));
    blocks.push({ t: 'eq', tex: `${eq.title}:\\quad ${l1} = 0` });
    const l2 = T.sum(eq.items.map((it) => substituted(eq, it)));
    if (l2 !== l1) blocks.push({ t: 'eq', tex: `${l2} = 0` });
    if (Math.abs(Math.abs(u.k) - 1) > EPS) {
      const lhs = T.coefTerm(Math.abs(u.k), sym(u.r), 3).body;
      blocks.push({ t: 'eq', tex: `${lhs} = ${T.num(u.k > 0 ? -C : C)}` });
    }
    known.set(u.r.id, value);
    writeResult(u.r, value);
  }

  const usedPoints = new Set();
  for (let guard = 0; guard < 6; guard++) {
    const U = R.filter((r) => !known.has(r.id));
    if (!U.length) break;

    const moments = [];
    for (let p = 0; p < U.length; p++) {
      for (let q = p + 1; q < U.length; q++) {
        const a = U[p];
        const b = U[q];
        if (a.dir === b.dir) continue; // parallel lines of action never meet
        const rx = a.dir === 'x' ? a : b;
        const ry = a.dir === 'y' ? a : b;
        const P = { x: ry.joint.x, y: rx.joint.y };
        const at = t.joints.find((j) => Math.abs(j.x - P.x) < 1e-9 && Math.abs(j.y - P.y) < 1e-9);
        moments.push({ P, at, pair: [a, b], pin: a.node === b.node });
      }
    }
    moments.sort((p, q) => Number(q.pin) - Number(p.pin) || Number(Boolean(q.at)) - Number(Boolean(p.at)));

    let done = false;
    for (const m of moments) {
      const pName = m.at ? T.name(m.at.label) : '\\mathrm{O}';
      const eq = momentEq(m.P, pName);
      if (unknownItems(eq).length !== 1) continue;
      const pair = `$${sym(m.pair[0])}$ and $${sym(m.pair[1])}$`;
      const intro = m.at
        ? `Take moments about ${m.at.label}. ${pair} pass through ${m.at.label}, so they drop out:`
        : `Take moments about O = (${fmt(m.P.x)}, ${fmt(m.P.y)}), where the lines of action of ${pair} meet, so they drop out:`;
      usedPoints.add(`${m.P.x},${m.P.y}`);
      solveWith(eq, intro);
      done = true;
      break;
    }
    if (done) continue;

    for (const dir of ['y', 'x']) {
      const eq = forceEq(dir);
      if (unknownItems(eq).length !== 1) continue;
      solveWith(eq, dir === 'y' ? 'Resolve vertically:' : 'Resolve horizontally:');
      done = true;
      break;
    }
    if (!done) break;
  }

  const left = R.filter((r) => !known.has(r.id));
  if (left.length) {
    blocks.push({ t: 'p', text: "These reactions can't be separated one at a time, so the three equilibrium equations were solved simultaneously:" });
    for (const r of left) {
      const value = sol.reactionById.get(r.id).value;
      known.set(r.id, value);
      writeResult(r, value);
    }
  }

  // Check with the one equation not used: moments about another support.
  const checkJoint = R.map((r) => r.joint).find((j) => !usedPoints.has(`${j.x},${j.y}`));
  if (checkJoint) {
    const eq = momentEq(checkJoint, T.name(checkJoint.label));
    if (eq.items.length) {
      const contributions = eq.items.map((it) => it.k * (it.load ? it.load.F : known.get(it.r.id)));
      const terms = contributions.filter((c) => Math.abs(c) > EPS).map((c) => ({ sign: sign(c), body: T.num(Math.abs(c)) }));
      const residual = contributions.reduce((s, c) => s + c, 0);
      blocks.push({ t: 'p', text: `Check by taking moments about ${checkJoint.label}:` });
      blocks.push({ t: 'check', tex: `${eq.short} = ${T.sum(terms)} = ${T.num(residual)}${T.CHECK}` });
    }
  }

  return { section: { id: 'reactions', title: 'Support reactions', blocks }, known };
}

// ───────────────────────── 3. zero-force members ─────────────────────────

function zeroSection(t, sol) {
  const blocks = [
    {
      t: 'note',
      text: 'At a joint with no load and no support: (1) if only two members meet and they are not in line, both carry zero force; (2) if three members meet and two are in line, the third carries zero force.',
    },
  ];
  if (!sol.zero.length) {
    blocks.push({ t: 'p', text: 'No joint fits either rule, so no member can be ruled out by inspection.' });
  } else {
    const zero = new Set(sol.zero.flatMap((z) => z.members.map((m) => m.id)));
    blocks.push(
      structureFig(t, { memberInfo: (m) => (zero.has(m.id) ? { style: 'zero', value: 0 } : {}), angles: false, dims: false, caption: 'Zero-force members by inspection (dashed)' }),
    );
  }
  for (const z of sol.zero) {
    const f = (m) => `$${T.force(m.label)}$`;
    if (z.rule === 1) {
      blocks.push({
        t: 'p',
        text: `Joint ${z.joint.label}: only ${f(z.members[0])} and ${f(z.members[1])} meet there and they are not in line, so $${T.force(z.members[0].label)} = ${T.force(z.members[1].label)} = 0$.`,
      });
    } else {
      blocks.push({
        t: 'p',
        text: `Joint ${z.joint.label}: ${f(z.collinear[0])} and ${f(z.collinear[1])} are in line, so $${T.force(z.members[0].label)} = 0$.`,
      });
    }
  }
  const byInspection = sol.zeroMembers;
  const byCalc = t.members.filter((m) => sol.members.get(m.id).nature === 'zero' && !byInspection.has(m.id));
  if (byCalc.length) {
    blocks.push({
      t: 'note',
      text: `Also zero, but only found by calculation: ${byCalc.map((m) => `$${T.force(m.label)}$`).join(', ')}.`,
    });
  }
  return { id: 'zero', title: 'Zero-force members', blocks };
}

// ───────────────────────── 4. method of joints ─────────────────────────

/** The forces in ΣF_x or ΣF_y at one joint, as terms. */
function jointTerms(t, joint, dir, skip = new Set()) {
  const terms = [];
  for (const r of t.reactionsAt(joint.id)) {
    if (r.dir === dir) terms.push({ key: `r:${r.id}`, reaction: r, sym: T.reaction(r.joint.label, dir), coef: 1, trig: '', trigNum: '' });
  }
  const l = t.loadAt.get(joint.id);
  const F = l ? (dir === 'x' ? l.Fx : l.Fy) : 0;
  if (F) terms.push({ key: null, value: F, coef: 1 });
  for (const m of t.membersAt(joint.id)) {
    if (skip.has(m.id)) continue;
    const [ux, uy] = dirFrom(m, joint.id);
    const comp = dir === 'x' ? ux : uy;
    if (Math.abs(comp) < 1e-12) continue;
    const theta = (Math.atan2(Math.abs(uy), Math.abs(ux)) * 180) / Math.PI;
    let trig = '';
    if (dir === 'x' && theta > 1e-7) trig = `\\cos ${T.deg(theta)}`;
    if (dir === 'y' && Math.abs(theta - 90) > 1e-7) trig = `\\sin ${T.deg(theta)}`;
    terms.push({ key: `m:${m.id}`, member: m, sym: T.force(m.label), coef: comp, trig, trigNum: trig ? fmt(Math.abs(comp), 4) : '' });
  }
  return terms;
}

const symbolicTerm = (term) =>
  term.key ? { sign: sign(term.coef), body: term.sym + term.trig } : { sign: sign(term.value), body: T.num(Math.abs(term.value)) };

function substitutedTerm(term, known) {
  if (!term.key) return symbolicTerm(term);
  if (known.has(term.key)) {
    const v = known.get(term.key);
    return { sign: sign(term.coef), body: T.paren(v) + (term.trigNum ? `(${term.trigNum})` : '') };
  }
  return T.coefTerm(term.coef, term.sym);
}

const contribution = (term, known) => (term.key ? term.coef * known.get(term.key) : term.value);

function jointsSection(t, sol, reactionsKnown, solvedAt) {
  const known = new Map();
  for (const [id, v] of reactionsKnown) known.set(`r:${id}`, v);
  const zeroSet = sol.zeroMembers;
  for (const id of zeroSet) known.set(`m:${id}`, 0);

  const allKeys = [...t.members.map((m) => `m:${m.id}`), ...t.reactions.map((r) => `r:${r.id}`)];
  const symOf = new Map([...t.members.map((m) => [`m:${m.id}`, T.force(m.label)]), ...t.reactions.map((r) => [`r:${r.id}`, T.reaction(r.joint.label, r.dir)])]);
  const valueOf = (key) => (key.startsWith('m:') ? sol.members.get(key.slice(2)).N : sol.reactionById.get(key.slice(2)).value);
  const resultTex = (key, v) =>
    key.startsWith('m:')
      ? `${symOf.get(key)} = ${T.kN(v)}\\;${T.nature(v, t.tol)}`
      : `${symOf.get(key)} = ${T.kN(v)}`;

  function equations(joint) {
    return ['x', 'y'].map((dir) => {
      const terms = jointTerms(t, joint, dir, zeroSet).filter((term) => !(term.reaction && known.has(term.key) && Math.abs(known.get(term.key)) <= t.tol));
      const coef = new Map();
      let C = 0;
      for (const term of terms) {
        if (!term.key) C += term.value;
        else if (known.has(term.key)) C += term.coef * known.get(term.key);
        else coef.set(term.key, (coef.get(term.key) ?? 0) + term.coef);
      }
      return { dir, terms, coef, C, title: `\\Sigma F_${dir} = 0` };
    });
  }

  const unknownsOf = (eqs) => [...new Set(eqs.flatMap((e) => [...e.coef.keys()]))];

  function solvable(eqs, U) {
    if (U.length === 1) return true;
    if (U.length !== 2) return false;
    const [ex, ey] = eqs;
    const det = (ex.coef.get(U[0]) ?? 0) * (ey.coef.get(U[1]) ?? 0) - (ey.coef.get(U[0]) ?? 0) * (ex.coef.get(U[1]) ?? 0);
    return Math.abs(det) > 1e-9;
  }

  const cards = [];
  const done = new Set();

  function writeSingle(blocks, eq, key) {
    // Re-evaluate the constant: an unknown found a moment ago may now be known.
    let C = 0;
    let a = 0;
    for (const term of eq.terms) {
      if (!term.key) C += term.value;
      else if (term.key === key) a += term.coef;
      else C += term.coef * known.get(term.key);
    }
    const value = -C / a;
    const l1 = T.sum(eq.terms.map(symbolicTerm));
    const l2 = T.sum(eq.terms.map((term) => substitutedTerm(term, known)));
    blocks.push({ t: 'eq', tex: `${eq.title}:\\quad ${l1} = 0` });
    if (l2 !== l1) blocks.push({ t: 'eq', tex: `${l2} = 0` });
    known.set(key, value);
    blocks.push({ t: 'result', tex: `\\Rightarrow\\; ${resultTex(key, value)}` });
  }

  function writeCheck(blocks, eq) {
    if (!eq.terms.length) return;
    const cs = eq.terms.map((term) => contribution(term, known));
    const shown = cs.filter((c) => Math.abs(c) > EPS).map((c) => ({ sign: sign(c), body: T.num(Math.abs(c)) }));
    const residual = cs.reduce((s, c) => s + c, 0);
    blocks.push({ t: 'check', tex: `\\text{Check } \\Sigma F_${eq.dir} = ${T.sum(shown)} = ${T.num(residual)}${T.CHECK}` });
  }

  for (let guard = 0; guard < 4 * t.joints.length + 4; guard++) {
    const open = allKeys.filter((k) => !known.has(k));
    if (!open.length) break;

    let best = null;
    for (const joint of t.joints) {
      if (done.has(joint.id)) continue;
      const eqs = equations(joint);
      const U = unknownsOf(eqs);
      if (!U.length || !solvable(eqs, U)) continue;
      if (!best || U.length < best.U.length) best = { joint, eqs, U };
    }

    if (!best) {
      const blocks = [
        {
          t: 'p',
          text: `No joint has two or fewer unknowns left. The remaining ${open.length} unknowns come from solving their joint equations simultaneously (Gaussian elimination):`,
        },
      ];
      for (const key of open) {
        const v = valueOf(key);
        known.set(key, v);
        if (key.startsWith('m:')) solvedAt.set(key.slice(2), null);
        blocks.push({ t: 'result', tex: resultTex(key, v) });
      }
      cards.push({ id: 'simultaneous', joint: null, title: 'Remaining unknowns', subtitle: 'Solved simultaneously', blocks, solved: open.filter((k) => k.startsWith('m:')).map((k) => k.slice(2)) });
      break;
    }

    const { joint, eqs, U } = best;
    // the joint as it stands before solving it: known forces filled in, unknowns marked "?"
    const blocks = [jointFig(t, joint, (key) => known.get(key), zeroSet)];
    const zeroHere = t.membersAt(joint.id).filter((m) => zeroSet.has(m.id));
    if (zeroHere.length) {
      blocks.push({ t: 'note', text: `${zeroHere.map((m) => `$${T.force(m.label)} = 0$`).join(', ')} (zero-force, found above) is left out.` });
    }

    const [ex, ey] = eqs;
    if (U.length === 1) {
      const [u] = U;
      const primary = Math.abs(ex.coef.get(u) ?? 0) >= Math.abs(ey.coef.get(u) ?? 0) ? ex : ey;
      const other = primary === ex ? ey : ex;
      writeSingle(blocks, primary, u);
      writeCheck(blocks, other);
    } else {
      const single = eqs.find((e) => e.coef.size === 1);
      if (single) {
        const first = [...single.coef.keys()][0];
        const second = U.find((k) => k !== first);
        writeSingle(blocks, single, first);
        writeSingle(blocks, single === ex ? ey : ex, second);
      } else {
        const [u1, u2] = U;
        const rows = eqs.map((e) => ({ a: e.coef.get(u1) ?? 0, b: e.coef.get(u2) ?? 0, r: -e.C }));
        eqs.forEach((e, n) => {
          const l1 = T.sum(e.terms.map(symbolicTerm));
          blocks.push({ t: 'eq', tex: `${e.title}:\\quad ${l1} = 0` });
          if (e.terms.some((term) => term.key && known.has(term.key))) {
            blocks.push({ t: 'eq', tex: `${T.sum(e.terms.map((term) => substitutedTerm(term, known)))} = 0` });
          }
          const lhs = T.sum([T.coefTerm(rows[n].a, symOf.get(u1)), T.coefTerm(rows[n].b, symOf.get(u2))]);
          blocks.push({ t: 'eq', tex: `${lhs} = ${T.num(rows[n].r)} \\qquad (${n + 1})` });
        });
        const det = rows[0].a * rows[1].b - rows[1].a * rows[0].b;
        const v1 = (rows[0].r * rows[1].b - rows[1].r * rows[0].b) / det;
        const v2 = (rows[0].a * rows[1].r - rows[1].a * rows[0].r) / det;
        known.set(u1, v1);
        known.set(u2, v2);
        blocks.push({ t: 'p', text: 'Solving (1) and (2) simultaneously:' });
        blocks.push({ t: 'result', tex: resultTex(u1, v1) });
        blocks.push({ t: 'result', tex: resultTex(u2, v2) });
      }
    }

    done.add(joint.id);
    const solved = U.filter((k) => k.startsWith('m:')).map((k) => k.slice(2));
    for (const id of solved) solvedAt.set(id, joint.id);
    cards.push({
      id: `joint-${joint.id}`,
      joint: joint.id,
      title: `Joint ${joint.label}`,
      subtitle: `Unknowns: ${U.map((k) => `$${symOf.get(k)}$`).join(', ')}`,
      blocks,
      solved,
    });
  }

  // Every force is known now; the joints not visited give equilibrium checks.
  const rest = t.joints.filter((j) => !done.has(j.id));
  if (rest.length) {
    const blocks = [{ t: 'p', text: 'All forces are known, so the joints not used above must balance. They check the arithmetic:' }];
    for (const joint of rest) {
      for (const dir of ['x', 'y']) {
        const terms = jointTerms(t, joint, dir, zeroSet);
        if (!terms.length) continue;
        const cs = terms.map((term) => contribution(term, known));
        const shown = cs.filter((c) => Math.abs(c) > EPS).map((c) => ({ sign: sign(c), body: T.num(Math.abs(c)) }));
        blocks.push({
          t: 'check',
          tex: `\\text{Joint } ${T.name(joint.label)}:\\quad \\Sigma F_${dir} = ${T.sum(shown)} = ${T.num(cs.reduce((s, c) => s + c, 0))}${T.CHECK}`,
        });
      }
    }
    cards.push({ id: 'checks', joint: null, title: 'Equilibrium checks', subtitle: `Joint${rest.length === 1 ? '' : 's'} ${rest.map((j) => j.label).join(', ')}`, blocks, solved: [] });
  }

  for (const z of sol.zero) for (const m of z.members) solvedAt.set(m.id, 'inspection');

  return {
    id: 'joints',
    title: 'Method of joints',
    blocks: [
      {
        t: 'p',
        text: 'Each unknown member force is assumed to be tension, pulling away from the joint. A negative answer means compression. Each joint is taken in turn once it has at most two unknowns. $\\theta$ is the angle each member makes with the horizontal.',
      },
    ],
    cards,
  };
}

function indeterminateSection(sol) {
  const d = sol.determinacy;
  return {
    id: 'joints',
    title: 'Why not the method of joints?',
    blocks: [
      {
        t: 'p',
        text: `There are $m + r = ${d.lhs}$ unknown forces but only $2j = ${d.rhs}$ joint equilibrium equations, so statics alone can't find every force. The ${d.degree} redundant force${d.degree === 1 ? '' : 's'} depend on how stiff each member is.`,
      },
      {
        t: 'p',
        text: 'The matrix stiffness method (last section) satisfies equilibrium and compatibility (members stay connected at the joints) together, so it gives every force.',
      },
    ],
  };
}

// ───────────────────────── 5. summary ─────────────────────────

function summarySection(t, sol, solvedAt) {
  const where = (id) => {
    const at = solvedAt.get(id);
    if (at === 'inspection') return 'Inspection';
    if (at === null || at === undefined) return sol.method === 'statics' ? 'Simultaneous' : 'Stiffness';
    return `Joint ${t.jointOf(at).label}`;
  };
  const memberRows = t.members.map((m) => {
    const r = sol.members.get(m.id);
    return [`$${T.force(m.label)}$`, fmtFixed(m.L, 3), fmtFixed(r.N, 2), NATURE_WORD[r.nature], where(m.id)];
  });
  const reactionRows = sol.reactions.map((r) => [
    `$${T.reaction(r.joint.label, r.dir)}$`,
    fmtFixed(r.value, 2),
    r.value === 0 ? 'Zero' : r.dir === 'x' ? (r.value > 0 ? '→' : '←') : r.value > 0 ? '↑' : '↓',
  ]);
  return {
    id: 'summary',
    title: 'Summary of results',
    blocks: [
      structureFig(t, {
        memberInfo: (m) => {
          const r = sol.members.get(m.id);
          return { style: r.nature, value: r.N };
        },
        reactions: new Map(sol.reactions.map((r) => [r.id, r.value])),
        angles: false,
        caption: 'Answers: bar forces in kN (T tension, C compression) and the reactions',
      }),
      { t: 'table', head: ['Reaction', 'kN', 'Acts'], rows: reactionRows, align: ['l', 'r', 'c'] },
      { t: 'table', head: ['Member', 'L (m)', 'Force (kN)', 'Nature', 'From'], rows: memberRows, align: ['l', 'r', 'r', 'l', 'l'] },
      { t: 'note', text: 'Tension is positive, compression negative.' },
    ],
  };
}


// ───────────────────────── joint free body (for the UI) ─────────────────────────

/**
 * Forces acting on one joint and its two equilibrium equations with the
 * numbers substituted. Used by the free-body diagram in the results panel.
 */
export function jointBalance(t, sol, jointId) {
  const joint = t.jointOf(jointId);
  const known = new Map();
  for (const m of t.members) known.set(`m:${m.id}`, sol.members.get(m.id).N);
  for (const r of sol.reactions) known.set(`r:${r.id}`, r.value);

  const forces = [];
  for (const m of t.membersAt(jointId)) {
    const [ux, uy] = dirFrom(m, jointId);
    forces.push({ kind: 'member', member: m, ux, uy, value: sol.members.get(m.id).N, nature: sol.members.get(m.id).nature });
  }
  const l = t.loadAt.get(jointId);
  if (l?.Fx) forces.push({ kind: 'load', ux: sign(l.Fx), uy: 0, value: Math.abs(l.Fx) });
  if (l?.Fy) forces.push({ kind: 'load', ux: 0, uy: sign(l.Fy), value: Math.abs(l.Fy) });
  for (const r of sol.reactions) {
    if (r.node !== jointId || r.value === 0) continue;
    forces.push({
      kind: 'reaction',
      reaction: r,
      ux: r.dir === 'x' ? sign(r.value) : 0,
      uy: r.dir === 'y' ? sign(r.value) : 0,
      value: Math.abs(r.value),
      sym: T.reaction(joint.label, r.dir),
    });
  }

  const lines = [];
  for (const dir of ['x', 'y']) {
    const terms = jointTerms(t, joint, dir);
    if (!terms.length) continue;
    const l1 = T.sum(terms.map(symbolicTerm));
    const l2 = T.sum(terms.map((term) => substitutedTerm(term, known)));
    const residual = terms.reduce((s, term) => s + contribution(term, known), 0);
    lines.push({ dir, symbolic: `\\Sigma F_${dir} = ${l1}`, numeric: `= ${l2} = ${T.num(residual)}${T.CHECK}` });
  }
  return { joint, forces, lines };
}
