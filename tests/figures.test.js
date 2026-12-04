// The step-by-step diagrams on the calculation sheet: every example must give
// a diagram for each step that draws one, with real numbers, and nothing drawn
// outside the picture.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as M from '../js/engine/model.js';
import { analyzeTruss } from '../js/engine/truss.js';
import { analyzeSection } from '../js/engine/sections.js';
import { figureHtml } from '../js/ui/figures.js';

const example = (name) => M.deserialize(readFileSync(new URL(`../examples/${name}`, import.meta.url), 'utf8'));
const EXAMPLES = readdirSync(new URL('../examples/', import.meta.url)).filter((f) => f.endsWith('.json'));

const figsOf = (blocks) => blocks.filter((b) => b.t === 'fig');
const allFigs = (a) => a.working.sections.flatMap((s) => [...figsOf(s.blocks ?? []), ...(s.cards ?? []).flatMap((c) => figsOf(c.blocks))]);

/** A vertical cut half-way along the truss, through bars only. */
function middleCut(a) {
  const xs = a.truss.joints.map((j) => j.x).sort((p, q) => p - q);
  const ys = a.truss.joints.map((j) => j.y);
  const mid = (xs[0] + xs.at(-1)) / 2;
  const right = xs.find((x) => x > mid + 1e-9) ?? xs.at(-1);
  const left = [...xs].reverse().find((x) => x <= mid + 1e-9) ?? xs[0];
  const x = (left + right) / 2;
  return { x1: x, y1: Math.min(...ys) - 1, x2: x, y2: Math.max(...ys) + 1 };
}

/** Rendered SVG: real numbers only, and every mark inside the viewBox. */
function assertDrawable(html, label) {
  assert.ok(html.includes('<svg'), `${label}: no svg`);
  for (const bad of ['NaN', 'undefined', 'Infinity', 'null']) assert.ok(!html.includes(bad), `${label}: "${bad}" in the drawing`);
  const [, W, H] = html.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/).map(Number);
  const inside = (x, y, what) => {
    assert.ok(x >= -2 && x <= W + 2 && y >= -2 && y <= H + 2, `${label}: ${what} at (${x}, ${y}) is outside 0 0 ${W} ${H}`);
  };
  for (const [, x1, y1, x2, y2] of html.matchAll(/<line[^>]*x1="([-\d.]+)" y1="([-\d.]+)" x2="([-\d.]+)" y2="([-\d.]+)"/g)) {
    inside(+x1, +y1, 'line start');
    inside(+x2, +y2, 'line end');
  }
  // (support glyphs are drawn in their own coordinates: skip them)
  for (const [, cls, cx, cy] of html.matchAll(/<circle class="([^"]*)" cx="([-\d.]+)" cy="([-\d.]+)"/g)) if (cls !== 'f-support') inside(+cx, +cy, 'circle');
  // text: estimate its width from the font size and check both ends
  for (const [, cls, x, y, anchor, rot, body] of html.matchAll(/<text class="([^"]*)" x="([-\d.]+)" y="([-\d.]+)" text-anchor="(\w+)"( transform="[^"]*")?>(.*?)<\/text>/g)) {
    const chars = body.replace(/<[^>]+>/g, '').replace(/​/g, '').length;
    const size = /f-joint-label/.test(cls) ? (/is-big/.test(cls) ? 15 : 12) : /is-big/.test(cls) ? 12.5 : 11;
    const w = rot ? 0 : chars * size * 0.55;
    const left = anchor === 'start' ? +x : anchor === 'end' ? +x - w : +x - w / 2;
    inside(left, +y - size * 0.7, `text "${body.replace(/<[^>]+>/g, '')}" (left/top)`);
    inside(left + w, +y, `text "${body.replace(/<[^>]+>/g, '')}" (right/bottom)`);
  }
}

test('every example draws a diagram at each step, with real numbers, inside the picture', () => {
  for (const name of EXAMPLES) {
    const a = analyzeTruss(example(name));
    assert.ok(a.ok, `${name} solves`);
    const figs = allFigs(a);
    const joints = a.working.sections.find((s) => s.id === 'joints');
    if (joints) for (const c of joints.cards.filter((c) => c.joint)) assert.equal(c.blocks[0].t, 'fig', `${name}: joint card "${c.title}" starts with its free-body diagram`);
    const kinds = new Set(figs.map((f) => f.kind));
    for (const k of ['structure', 'joint', 'bar']) assert.ok(kinds.has(k), `${name}: has a ${k} diagram`);
    figs.forEach((f, i) => assertDrawable(figureHtml(f), `${name} figure ${i} (${f.kind}: ${f.caption})`));
  }
});

test('the first diagram carries the dimensions (m) and the angles (°)', () => {
  const a = analyzeTruss(example('pratt-truss.json'));
  const first = a.working.sections[0].blocks.find((b) => b.t === 'fig');
  assert.equal(first.kind, 'structure');
  assert.ok(first.dims && first.angles);
  const html = figureHtml(first);
  assert.match(html, /3 m/);
  assert.match(html, /12 m/);
  assert.match(html, /45°/);
  assert.match(html, /20 kN/);
});

test('a joint diagram shows each bar at its true angle with its length', () => {
  const a = analyzeTruss(example('pratt-truss.json'));
  const joints = a.working.sections.find((s) => s.id === 'joints');
  const cardA = joints.cards.find((c) => c.joint && c.blocks[0].label === 'A');
  const fig = cardA.blocks[0];
  assert.equal(fig.kind, 'joint');
  const degs = fig.rays.map((r) => Math.round(r.deg)).sort((p, q) => p - q);
  assert.deepEqual(degs, [0, 45]);
  const html = figureHtml(fig);
  assert.match(html, /L = 4\.243 m/);
  assert.match(html, /L = 3 m/);
  assert.match(html, /45°/);
});

test('the bar diagram gives Δx, Δy, L and θ (Mau bar 1–2: 3, 4, 5 m)', () => {
  const a = analyzeTruss(example('mau-three-bar-truss.json'));
  const st = a.working.sections.find((s) => s.id === 'stiffness');
  const bar = st.cards.flatMap((c) => c.blocks).find((b) => b.t === 'fig' && b.kind === 'bar');
  const html = figureHtml(bar);
  for (const s of ['Δx = 3 m', 'Δy = 4 m', 'L = 5 m', 'θ = 53.13°']) assert.ok(html.includes(s), `bar diagram shows ${s}`);
});

test('the matrix steps draw the movements and the displaced shape', () => {
  const a = analyzeTruss(example('mau-three-bar-truss.json'));
  const figs = a.working.sections.find((s) => s.id === 'stiffness').cards.flatMap((c) => figsOf(c.blocks));
  const dofs = figs.find((f) => f.dofs);
  assert.deepEqual(
    dofs.dofs.map((d) => d.fixed),
    [
      [true, true],
      [false, false],
      [false, true],
    ],
  );
  const moved = figs.find((f) => f.displaced);
  close(moved.displaced[1].u * 1000, 1.124, 0.01, 'u2 (mm)');
  close(moved.displaced[1].v * 1000, -4.745, 0.01, 'v2 (mm)');
  assert.match(figureHtml(moved), /times bigger/);
});

test('a section cut draws the free body, the cut forces and the moment points', () => {
  for (const name of EXAMPLES) {
    const a = analyzeTruss(example(name));
    for (const side of [1, -1]) {
      const s = analyzeSection(a, middleCut(a), side);
      if (!s.ok) continue;
      const fig = s.blocks.find((b) => b.t === 'fig');
      assert.ok(fig, `${name}: section has a diagram`);
      assert.equal(fig.cut.forces.length, s.cutMembers.length, `${name}: one arrow per cut bar`);
      assertDrawable(figureHtml(fig), `${name} section (side ${side})`);
    }
  }
});

function close(a, e, tol, msg) {
  assert.ok(Math.abs(a - e) <= tol, `${msg}: expected ${e}, got ${a}`);
}
