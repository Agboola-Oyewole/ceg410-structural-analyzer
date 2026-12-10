// Beams: reactions, shear, moment and deflection against textbook results,
// the stability check, and a working sheet whose formulas are valid and whose
// diagrams draw with real numbers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import katex from '../vendor/katex/katex.mjs';
import * as B from '../js/engine/beam.js';
import { buildBeamWorking } from '../js/engine/beam-working.js';
import { figureHtml } from '../js/ui/figures.js';

const close = (a, e, tol, msg) => assert.ok(Math.abs(a - e) <= tol, `${msg}: expected ${e}, got ${a}`);
const EI = B.DEFAULT_EI; // 20 000 kN·m²
const EXAMPLES = readdirSync(new URL('../examples/beams/', import.meta.url)).filter((f) => f.endsWith('.json'));
const example = (name) => B.deserializeBeam(readFileSync(new URL(`../examples/beams/${name}`, import.meta.url), 'utf8'));

/** Build a beam: supports as [x, type], loads as objects. */
function beam(L, supports, loads) {
  const b = B.createBeam('test', L);
  for (const [x, type] of supports) B.addSupport(b, x, type);
  for (const l of loads) B.addLoad(b, l);
  return b;
}
const solve = (b) => {
  const a = B.analyzeBeam(b);
  assert.ok(a.ok, a.message);
  return a;
};
const R = (a, kind, x) => a.reactions.find((r) => r.kind === kind && Math.abs(r.x - x) < 1e-9).value;

test('simply supported, point load: Pb/L and Pa/L, M = Pab/L', () => {
  const a = solve(beam(8, [[0, 'pin'], [8, 'roller']], [{ type: 'point', x: 2, P: 10 }]));
  close(R(a, 'V', 0), 7.5, 1e-9, 'V_A');
  close(R(a, 'V', 8), 2.5, 1e-9, 'V_B');
  close(a.M(2), 15, 1e-9, 'M under the load');
  close(a.extremes.Mmax.M, 15, 1e-9, 'M_max');
  // v_max = Pb(L² − b²)^1.5 / (9√3 L EI), b = the shorter distance (2 m), at √((L² − b²)/3) from the far end
  const bb = 2;
  close(a.extremes.deflection.v, (-10 * bb * (64 - bb * bb) ** 1.5) / (9 * Math.sqrt(3) * 8 * EI), 1e-9, 'v_max');
  close(a.extremes.deflection.x, 8 - Math.sqrt((64 - bb * bb) / 3), 1e-4, 'x of v_max');
});

test('simply supported, UDL: wL/2, wL²/8, 5wL⁴/384EI', () => {
  const a = solve(beam(8, [[0, 'pin'], [8, 'roller']], [{ type: 'udl', x1: 0, x2: 8, w1: 5 }]));
  close(R(a, 'V', 0), 20, 1e-9, 'V_A');
  close(R(a, 'V', 8), 20, 1e-9, 'V_B');
  close(a.extremes.Mmax.M, 40, 1e-9, 'M_max');
  close(a.extremes.Mmax.x, 4, 1e-6, 'at midspan');
  close(a.extremes.deflection.v, (-5 * 5 * 8 ** 4) / (384 * EI), 1e-9, 'v_max');
});

test('cantilever, tip load: V = P, M_A = −PL, v = PL³/3EI', () => {
  const a = solve(beam(4, [[0, 'fixed']], [{ type: 'point', x: 4, P: 10 }]));
  close(R(a, 'V', 0), 10, 1e-9, 'V_A');
  close(a.M(0, 1), -40, 1e-9, 'M at the wall (hogging)');
  close(a.extremes.deflection.v, (-10 * 64) / (3 * EI), 1e-9, 'tip deflection');
  close(a.extremes.deflection.x, 4, 1e-9, 'at the tip');
});

test('propped cantilever, UDL: R_B = 3wL/8, M_A = −wL²/8, M⁺ = 9wL²/128', () => {
  const a = solve(beam(6, [[0, 'fixed'], [6, 'roller']], [{ type: 'udl', x1: 0, x2: 6, w1: 10 }]));
  assert.equal(a.determinacy.degree, 1);
  close(R(a, 'V', 6), 22.5, 1e-9, 'R_B');
  close(R(a, 'V', 0), 37.5, 1e-9, 'R_A');
  close(a.M(0, 1), -45, 1e-9, 'M_A');
  close(a.extremes.Mmax.M, (9 * 10 * 36) / 128, 1e-9, 'M_max');
  close(a.extremes.Mmax.x, 3.75, 1e-6, 'at 5L/8');
  // exact: v_max = (39 + 55√33) wL⁴ / 65536 EI  (≈ wL⁴/185EI)
  close(a.extremes.deflection.v, (-(39 + 55 * Math.sqrt(33)) * 10 * 6 ** 4) / (65536 * EI), 1e-9, 'v_max');
});

test('fixed–fixed, central point load: M = ∓PL/8 at the ends, +PL/8 at midspan', () => {
  const a = solve(beam(8, [[0, 'fixed'], [8, 'fixed']], [{ type: 'point', x: 4, P: 16 }]));
  close(a.M(0, 1), -16, 1e-9, 'M_A');
  close(a.M(8, -1), -16, 1e-9, 'M_B');
  close(a.M(4), 16, 1e-9, 'M at midspan');
  close(a.extremes.deflection.v, (-16 * 512) / (192 * EI), 1e-9, 'v = PL³/192EI');
});

test('a clockwise couple at midspan: reactions ∓M/L and a jump of M in the BMD', () => {
  const a = solve(beam(8, [[0, 'pin'], [8, 'roller']], [{ type: 'moment', x: 4, M: 12 }]));
  close(R(a, 'V', 0), -1.5, 1e-9, 'V_A');
  close(R(a, 'V', 8), 1.5, 1e-9, 'V_B');
  close(a.M(4, -1), -6, 1e-9, 'M just left of the couple');
  close(a.M(4, 1), 6, 1e-9, 'M just right of the couple');
});

test('triangular load 0 → w: wL/6 and wL/3, M_max = wL²/(9√3) at L/√3', () => {
  const a = solve(beam(6, [[0, 'pin'], [6, 'roller']], [{ type: 'udl', x1: 0, x2: 6, w1: 0, w2: 9 }]));
  close(R(a, 'V', 0), 9, 1e-9, 'V_A');
  close(R(a, 'V', 6), 18, 1e-9, 'V_B');
  close(a.extremes.Mmax.M, (9 * 36) / (9 * Math.sqrt(3)), 1e-6, 'M_max');
  close(a.extremes.Mmax.x, 6 / Math.sqrt(3), 1e-6, 'x of M_max');
});

test('overhang: reactions by moments, contraflexure where M = 0', () => {
  const a = solve(example('overhang.json'));
  close(R(a, 'V', 0), 13.5, 1e-9, 'V_A');
  close(R(a, 'V', 8), 28.5, 1e-9, 'V_B');
  close(a.extremes.Mmax.M, 13.5 ** 2 / 8, 1e-9, 'M_max = V_A²/2w');
  close(a.extremes.Mmin.M, -20, 1e-9, 'M over B = −10 × 2');
  assert.equal(a.extremes.contraflexure.length, 1);
  close(a.extremes.contraflexure[0], 6.75, 1e-6, 'contraflexure');
});

test('two equal spans, UDL: 3wL/8, 10wL/8, 3wL/8 and M_B = −wL²/8', () => {
  const a = solve(beam(12, [[0, 'pin'], [6, 'roller'], [12, 'roller']], [{ type: 'udl', x1: 0, x2: 12, w1: 10 }]));
  assert.equal(a.status, 'indeterminate');
  close(R(a, 'V', 0), 22.5, 1e-9, 'V_A');
  close(R(a, 'V', 6), 75, 1e-9, 'V_B');
  close(R(a, 'V', 12), 22.5, 1e-9, 'V_C');
  close(a.M(6), -45, 1e-9, 'M_B');
});

test('statics hold for every example: ΣFy = 0, ΣM = 0, V and M continuous', () => {
  for (const name of EXAMPLES) {
    const a = solve(example(name));
    const b = a.beam;
    let F = 0;
    let Mo = 0; // clockwise moments about x = 0
    for (const l of b.loads) {
      if (l.type === 'point') [F, Mo] = [F - l.P, Mo + l.P * l.x];
      if (l.type === 'moment') Mo += l.M;
      if (l.type === 'udl') {
        const { W, xbar } = B.resultant(l);
        [F, Mo] = [F - W, Mo + W * xbar];
      }
    }
    for (const r of a.reactions) {
      if (r.kind === 'V') [F, Mo] = [F + r.value, Mo - r.value * r.x];
      if (r.kind === 'M') Mo += r.value;
    }
    close(F, 0, 1e-8, `${name}: ΣFy`);
    close(Mo, 0, 1e-8, `${name}: ΣM about A`);
    close(a.M(b.L, -1), 0, 1e-8, `${name}: M = 0 at a free or pinned right end`);
    for (let i = 1; i < a.segments.length; i++) {
      const [s0, s1] = [a.segments[i - 1], a.segments[i]];
      const x = s1.x0;
      close(B.poly.at(s0.v, x), B.poly.at(s1.v, x), 1e-12, `${name}: v continuous at ${x}`);
      close(B.poly.at(s0.theta, x), B.poly.at(s1.theta, x), 1e-12, `${name}: θ continuous at ${x}`);
    }
  }
});

test('unstable or empty beams are refused with a reason', () => {
  const cases = [
    ['no supports', beam(6, [], [{ type: 'point', x: 3, P: 5 }])],
    ['rollers only', beam(6, [[0, 'roller'], [6, 'roller']], [])],
    ['a single pin', beam(6, [[2, 'pin']], [])],
    ['a single roller', beam(6, [[0, 'roller']], [])],
  ];
  for (const [what, b] of cases) {
    const a = B.analyzeBeam(b);
    assert.equal(a.ok, false, `${what} is refused`);
    assert.equal(a.status, 'unstable', what);
    assert.ok(a.message.length > 10, `${what}: says why`);
  }
  assert.equal(B.analyzeBeam(null).ok, false);
});

test('editing: a support on a support replaces it; shortening the beam keeps items on it', () => {
  const b = beam(10, [[0, 'pin'], [10, 'roller']], [{ type: 'udl', x1: 6, x2: 10, w1: 4 }, { type: 'point', x: 9, P: 5 }]);
  B.addSupport(b, 0, 'fixed');
  assert.equal(b.supports.length, 2);
  assert.equal(b.supports[0].type, 'fixed');
  B.setLength(b, 8);
  assert.deepEqual(b.supports.map((s) => s.x), [0, 8]);
  assert.deepEqual([b.loads[0].x1, b.loads[0].x2], [6, 8]);
  assert.equal(b.loads[1].x, 8);
  B.setLength(b, 5);
  assert.equal(b.loads.filter((l) => l.type === 'udl').length, 0, 'a UDL squeezed to nothing goes');
  assert.throws(() => B.addLoad(b, { type: 'udl', x1: 2, x2: 2, w1: 1 }), B.BeamError);
  assert.throws(() => B.deserializeBeam('{"kind":"truss"}'), /Truss page/);
  const again = B.deserializeBeam(B.serializeBeam(b));
  assert.deepEqual(again.supports.map((s) => [s.x, s.type]), b.supports.map((s) => [s.x, s.type]));
});

/** Every formula must be valid LaTeX and every check must come out at zero. */
function assertValid(section, label) {
  const pieces = [];
  const inline = (text) => {
    if (typeof text === 'string') for (const m of text.matchAll(/\$([^$]+)\$/g)) pieces.push(m[1]);
  };
  const cards = section.cards ?? [];
  const blocks = [...section.blocks, ...cards.flatMap((c) => c.blocks)];
  cards.forEach((c) => inline(c.subtitle));
  for (const b of blocks) {
    if (b.tex) pieces.push(b.tex);
    inline(b.text);
    inline(b.caption);
    if (b.t === 'table') [...(b.head ?? []), ...(b.rows ?? []).flat()].forEach(inline);
    if (b.t === 'check') {
      assert.match(b.tex, /\\checkmark/, `${label}: ${b.tex}`);
      const [, v] = b.tex.match(/= (-?[\d.]+) \\;\\checkmark/) ?? [];
      assert.equal(Number(v), 0, `${label}: check is zero: ${b.tex}`);
    }
  }
  for (const tex of pieces) assert.doesNotThrow(() => katex.renderToString(tex, { throwOnError: true }), `${label}: ${tex}`);
}

test('every example gives a full working sheet with valid formulas and checks at zero', () => {
  for (const name of EXAMPLES) {
    const a = solve(example(name));
    const { sections } = buildBeamWorking(a);
    const ids = sections.map((s) => s.id);
    const hasUdl = a.beam.loads.some((l) => l.type === 'udl');
    const expected = ['beam', 'determinacy', ...(hasUdl ? ['resultants'] : []), 'reactions', 'cuts', 'sfd', 'bmd', 'deflection', 'answers'];
    assert.deepEqual(ids, expected, name);
    assert.equal(sections.find((s) => s.id === 'cuts').cards.length, a.segments.length, `${name}: a card per segment`);
    for (const s of sections) assertValid(s, `${name} / ${s.id}`);
  }
});

test('every diagram on the sheet draws with real numbers', () => {
  for (const name of EXAMPLES) {
    const a = solve(example(name));
    const figs = buildBeamWorking(a).sections.flatMap((s) => [...s.blocks, ...(s.cards ?? []).flatMap((c) => c.blocks)]).filter((b) => b.t === 'fig');
    const kinds = new Set(figs.map((f) => f.kind));
    assert.ok(kinds.has('beam') && kinds.has('diagram'), `${name}: beam and diagram figures`);
    for (const f of figs) {
      const html = figureHtml(f);
      assert.ok(html.includes('<svg'), `${name}: ${f.caption}`);
      for (const bad of ['NaN', 'undefined', 'Infinity', 'null']) assert.ok(!html.includes(bad), `${name}: "${bad}" in ${f.caption}`);
    }
  }
});

test('the BMD is drawn on the tension side and shows both values where a couple acts', () => {
  const a = solve(example('continuous.json')); // 15 kN·m couple at x = 9
  const fig = buildBeamWorking(a).sections.flatMap((s) => s.blocks).find((b) => b.t === 'fig' && b.kind === 'diagram' && b.what === 'M');
  assert.match(fig.caption, /tension side/);
  const atC = fig.marks.filter((m) => Math.abs(m.x - 9) < 1e-9);
  assert.equal(atC.length, 2, 'left and right of the couple');
  assert.ok(Math.abs(atC[1].y - atC[0].y - 15) < 1e-6, 'they differ by the couple');
  const html = figureHtml(fig);
  for (const m of atC) assert.ok(html.includes(Math.abs(m.y).toFixed(2)), `${m.y.toFixed(2)} is labelled`);
  // sagging drawn below the zero line: the sagging peak's label sits lower than the axis
  const axisY = Number(html.match(/class="f-diag-axis" x1="[^"]+" y1="([^"]+)"/)[1]);
  const peak = fig.marks.find((m) => m.peak && m.y > 0);
  const label = [...html.matchAll(/<text[^>]*y="([^"]+)"[^>]*>([^<]*)<\/text>/g)].find(([, , t]) => t.startsWith(peak.y.toFixed(2)));
  assert.ok(Number(label[1]) > axisY, 'sagging below the line');
});

test('the canvas draws every example with its diagrams', async () => {
  const { beamSceneMarkup } = await import('../js/render/beam-canvas.js');
  for (const name of EXAMPLES) {
    const model = example(name);
    const view = { scale: 60, ox: 80, oy: 200 };
    const svg = beamSceneMarkup({ model, view, selection: null, settings: {} }, { analysis: solve(model), show: true, room: 900 });
    assert.match(svg, /class="diagram"/, name);
    assert.match(svg, /tension side/, `${name}: BMD title`);
    for (const bad of ['NaN', 'undefined', 'Infinity']) assert.ok(!svg.includes(bad), `${name}: "${bad}"`);
  }
});
