// RC beam design to BS 8110-1:1997: the code's own tables, a worked hand
// calculation, equilibrium of the doubly reinforced section, and a working
// sheet with valid formulas for every example.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import katex from '../vendor/katex/katex.mjs';
import * as D from '../js/engine/rc-beam.js';
import { buildDesignWorking } from '../js/engine/rc-working.js';
import { figureHtml } from '../js/ui/figures.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} ${a} ≉ ${b}`);
const example = (name) => D.deserializeDesign(readFileSync(new URL(`../examples/design/${name}`, import.meta.url), 'utf8'));
const EXAMPLES = readdirSync(new URL('../examples/design/', import.meta.url)).filter((f) => f.endsWith('.json'));

test('vc matches BS 8110 Table 3.8 (fcu 25, rounded to 2 dp)', () => {
  const b = 1000;
  const vc = (p, d) => Math.round(D.shearStressVc({ As: (p * b * d) / 100, b, d, fcu: 25 }).vc * 100) / 100;
  // rows 100As/bd = 0.15, 1.00 and 3.00; columns d = 125 and ≥ 400
  assert.equal(vc(0.15, 125), 0.45);
  assert.equal(vc(0.15, 400), 0.34);
  assert.equal(vc(0.15, 600), 0.34); // d over 400 reads the ≥ 400 column
  assert.equal(vc(1, 150), 0.81);
  assert.equal(vc(1, 250), 0.71);
  assert.equal(vc(1, 400), 0.63);
  assert.equal(vc(3, 400), 0.91);
  assert.equal(vc(5, 400), 0.91); // 100As/bd is capped at 3
  // higher grades: × (fcu/25)^(1/3), fcu at most 40
  const at40 = D.shearStressVc({ As: 4000, b, d: 400, fcu: 40 }).vc;
  near(D.shearStressVc({ As: 4000, b, d: 400, fcu: 50 }).vc, at40, 1e-12);
});

test('modification factors match Tables 3.10 and 3.11', () => {
  // fs = 307 (fy 460): M/bd² 0.50 → 1.56, 2.00 → 1.04, 6.00 → 0.76
  near(D.tensionFactor(307, 0.5).value, 1.56, 0.005);
  near(D.tensionFactor(307, 2).value, 1.04, 0.005);
  near(D.tensionFactor(307, 6).value, 0.76, 0.005);
  assert.equal(D.tensionFactor(100, 0.5).value, 2); // capped at 2.0
  near(D.compressionFactor(1).value, 1.25, 1e-12); // 100As'/bd = 1.00 → 1.25
  assert.equal(D.compressionFactor(5).value, 1.5); // capped at 1.5
});

test('a simply supported beam, checked by hand', () => {
  // b 300, h 500, c 25, R8 links, fcu 30, fy 460, M 150 kN·m, V 100 kN, L 6 m
  const r = D.designBeam(example('simply-supported.json'));
  assert.ok(r.ok && r.design, 'adequate');
  const t = r.sag;
  assert.equal(t.phi, 20);
  assert.equal(t.n, 3); // 3T20 = 942 mm²
  assert.equal(t.d, 457); // 500 − 25 − 8 − 10
  near(t.K, 150e6 / (30 * 300 * 457 ** 2), 1e-12);
  near(t.z, 457 * (0.5 + Math.sqrt(0.25 - t.K / 0.9)), 1e-9);
  near(t.As, 833.0, 0.5);
  near(t.area, 942.5, 0.5);
  near(t.clear, 87, 1e-9); // (300 − 66 − 60) / 2
  // shear: v = 0.729, vc = 0.593 → minimum links, R8 (100.5 mm²) at ≤ 199 → 175 mm
  near(r.shear.v, 0.7294, 1e-4);
  near(r.shear.vc, 0.5927, 1e-4);
  assert.equal(r.shear.range, 'minimum');
  assert.equal(r.shear.sv, 175);
  // deflection: 20 × 1.071 = 21.42 ≥ 6000/457 = 13.13
  near(t.deflection.allowed, 21.42, 0.01);
  near(t.deflection.actual, 13.13, 0.01);
});

test('a doubly reinforced section is in equilibrium', () => {
  const r = D.designBeam(example('doubly-reinforced.json'));
  const t = r.sag;
  const m = r.input;
  assert.ok(t.K > D.K_LIMIT && t.comp, 'needs compression steel');
  const c = t.comp;
  const Fcc = 0.45 * m.fcu * m.b * 0.9 * t.x; // concrete block
  const Fsc = c.fsc * c.AsReq;
  const Fst = 0.95 * m.fy * t.As;
  near(Fst, Fcc + Fsc, 1e-3 * Fst, 'ΣF = 0');
  const Mr = Fcc * t.z + Fsc * (t.d - c.d2); // about the tension steel
  near(Mr / 1e6, m.Msag, 1e-6 * m.Msag, 'ΣM = M');
  assert.ok(c.bars.area >= Math.max(c.AsReq, c.AsMin) - 1e-9);
  assert.ok(t.area >= t.As - 1e-9);
});

test('compression bars past d′/x = 0.37 are not taken as yielding', () => {
  const r = D.designBeam({ ...D.createDesign(), b: 300, h: 300, cover: 40, Msag: 140, V: 50, L: 3 });
  const c = r.sag.comp;
  assert.ok(c, 'doubly reinforced');
  if (c.ratio > c.limit) assert.ok(c.fsc < 0.95 * 460 - 1e-9);
  near(c.limit, 1 - (0.95 * 460) / 200000 / 0.0035, 1e-12);
  near(c.limit, 0.376, 0.001);
});

test('auto bars fit one layer and pass spacing; a fixed size is used as given', () => {
  for (const name of EXAMPLES) {
    const r = D.designBeam(example(name));
    for (const t of [r.sag, r.hog].filter(Boolean)) {
      assert.ok(t.clear >= t.min && t.clear <= t.max, `${name}: spacing ${t.clear}`);
      assert.ok(t.area >= t.AsReq - 1e-9, `${name}: area`);
    }
  }
  const r = D.designBeam({ ...example('simply-supported.json'), bar: 25 });
  assert.equal(r.sag.phi, 25);
  assert.ok(r.sag.n >= 3, '2T25 would leave too wide a gap');
});

test('deflection can need more steel than strength does', () => {
  // a long, shallow, lightly loaded beam: L/d is the problem, not bending
  const r = D.designBeam({ ...D.createDesign(), h: 400, L: 9, Msag: 60, V: 40 });
  const t = r.sag;
  assert.ok(t.deflection.ok, 'passes once steel is added');
  assert.ok(t.area > 1.2 * t.AsReq, 'more steel than bending alone asks for');
  const long = D.designBeam({ ...D.createDesign(), h: 900, L: 12, Msag: 300, V: 150 });
  near(long.sag.deflection.longSpan, 10 / 12, 1e-12);
});

test('bad input is reported, not designed', () => {
  assert.match(D.designBeam({ ...D.createDesign(), Msag: 0, Mhog: 0 }).message, /design moment/);
  assert.match(D.designBeam({ ...D.createDesign(), b: 110 }).message, /narrow/);
  const big = D.designBeam({ ...D.createDesign(), V: 900 });
  assert.equal(big.shear.vOk, false);
  assert.equal(big.design, false);
});

test('files round-trip and other files are refused', () => {
  const m = example('continuous.json');
  assert.deepEqual(D.deserializeDesign(D.serializeDesign(m)), m);
  assert.throws(() => D.deserializeDesign('{"kind":"beam"}'), D.DesignError);
  assert.throws(() => D.deserializeDesign('nope'), D.DesignError);
});

test('the 1985 edition uses 0.87 fy', () => {
  const a = D.designBeam(example('simply-supported.json'));
  const b = D.designBeam({ ...example('simply-supported.json'), edition: '1985' });
  near(b.sag.As / a.sag.As, 0.95 / 0.87, 1e-9);
});

test('every example gives a working sheet with valid formulas and drawable figures', () => {
  for (const name of EXAMPLES) {
    const r = D.designBeam(example(name));
    const { sections } = buildDesignWorking(r);
    assert.ok(sections.length >= 5, name);
    const pieces = [];
    const inline = (s) => {
      for (const [, tex] of String(s ?? '').matchAll(/\$([^$]+)\$/g)) pieces.push(tex);
    };
    for (const s of sections) {
      for (const b of s.blocks) {
        if (b.tex) pieces.push(b.tex);
        inline(b.text);
        inline(b.caption);
        if (b.t === 'table') [...b.head, ...b.rows.flat()].forEach(inline);
        if (b.t === 'fig') {
          const html = figureHtml(b);
          assert.match(html, /<svg/, `${name}: ${b.kind}`);
          assert.doesNotMatch(html, /NaN|undefined|Infinity/, `${name}: ${b.kind}`);
        }
      }
    }
    for (const tex of pieces) assert.doesNotThrow(() => katex.renderToString(tex, { throwOnError: true }), `${name}: ${tex}`);
  }
});

test('forces come over from the Beams and Slope-deflection pages', async () => {
  const { analyzeBeam, deserializeBeam } = await import('../js/engine/beam.js');
  const { analyzeFrame, deserializeFrame } = await import('../js/engine/frame.js');
  const { forcesFromBeam, forcesFromFrame } = await import('../js/engine/rc-import.js');
  const file = (p) => readFileSync(new URL(`../examples/${p}`, import.meta.url), 'utf8');
  const cant = forcesFromBeam(analyzeBeam(deserializeBeam(file('beams/cantilever.json'))));
  assert.equal(cant.support, 'cantilever');
  assert.equal(cant.Msag, 0);
  assert.ok(cant.Mhog > 0 && cant.V > 0);
  const ss = forcesFromBeam(analyzeBeam(deserializeBeam(file('beams/simply-supported.json'))));
  assert.equal(ss.support, 'simple');
  assert.equal(ss.Mhog, 0);
  const cont = forcesFromFrame(analyzeFrame(deserializeFrame(file('frames/note-ex1-continuous-beam.json'))));
  assert.equal(cont.support, 'continuous');
  assert.ok(cont.Msag > 0 && cont.Mhog > 0);
  // and the result designs
  const r = D.designBeam({ ...D.createDesign(), ...cont });
  assert.ok(r.ok);
});

test('a cantilever is designed for hogging only', () => {
  const cant = { ...D.createDesign(), support: 'cantilever', L: 2.5, Msag: 100, Mhog: 90, V: 60 };
  const r = D.designBeam(cant);
  assert.equal(r.sag, null, 'no midspan sag on a cantilever');
  assert.ok(r.hog && r.deflFace === r.hog);
  assert.deepEqual(r.sections.map((s) => s.id), ['support']);
  assert.match(D.designBeam({ ...cant, Mhog: 0 }).message, /cantilever hogs/);
});

test('failing checks say what to change', () => {
  const small = D.designBeam({ ...D.createDesign(), Msag: 900 });
  assert.match(small.checks.find((c) => c.id === 'bend-sag').text, /make the beam bigger/);
  const close = D.designBeam({ ...D.createDesign(), V: 450 });
  assert.equal(close.shear.svOk, false);
  assert.match(close.checks.find((c) => c.id === 'links').text, /bigger links or more legs/);
  const over = D.designBeam({ ...D.createDesign(), V: 900 });
  assert.match(over.checks.find((c) => c.id === 'links').text, /wider or deeper/);
});
