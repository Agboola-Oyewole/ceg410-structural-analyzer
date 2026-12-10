// Label placement on the canvas: labels take the first free spot, stay on
// screen, and skip (diagram values) or still show (reactions) when crowded.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPlacer, rect, textBox } from '../js/render/labels.js';
import { boxesOverlap } from '../js/core/wedge.js';

test('a label takes the first spot that is free and on screen', () => {
  const p = createPlacer({ width: 300, height: 200 });
  p.block(rect(100, 80, 140, 100));
  const spots = [
    { x: 110, y: 95, anchor: 'start' }, // on the blocked box
    { x: 290, y: 60, anchor: 'start' }, // runs off the right edge
    { x: 290, y: 60, anchor: 'end' }, // free
  ];
  assert.deepEqual(p.place('V = 12.5 kN', 11.5, spots), spots[2]);
  // the spot is now taken, so the same label goes elsewhere
  const again = p.place('V = 12.5 kN', 11.5, [spots[2], { x: 20, y: 30, anchor: 'start' }]);
  assert.deepEqual(again, { x: 20, y: 30, anchor: 'start' });
});

test('labels never overlap each other when there is room', () => {
  const p = createPlacer({ width: 400, height: 300 });
  const placed = [];
  for (let i = 0; i < 6; i++) {
    const spots = [0, 16, 32, 48, 64, 80, 96].map((d) => ({ x: 50, y: 40 + d, anchor: 'start' }));
    const c = p.place(`H${i} = 10 kN`, 11.5, spots);
    placed.push(textBox(c.x, c.y, `H${i} = 10 kN`, 11.5, c.anchor));
  }
  for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) assert.equal(boxesOverlap(placed[i], placed[j]), false);
});

test('with no free spot: a forced label slides on screen, an optional one is skipped', () => {
  const p = createPlacer({ width: 200, height: 100 });
  const c = p.place('M = 458.46 kN·m', 11.5, [{ x: 180, y: 50, anchor: 'start' }]);
  const b = textBox(c.x, c.y, 'M = 458.46 kN·m', 11.5, c.anchor);
  assert.ok(b.cx + b.hw <= 200 && b.cx - b.hw >= 0, 'slid back inside the canvas');
  assert.equal(p.place('-123.59', 10.5, [{ x: c.x, y: c.y, anchor: c.anchor }], { force: false }), null);
});

test('on a short canvas, reaction labels never print over each other', async () => {
  const { readFileSync } = await import('node:fs');
  const { analyzeFrame, deserializeFrame } = await import('../js/engine/frame.js');
  const { frameSceneMarkup } = await import('../js/render/frame-canvas.js');
  const model = deserializeFrame(readFileSync(new URL('../examples/frames/two-storey.json', import.meta.url), 'utf8'));
  // a phone with the panel half open: about 375 × 316 px, frame at 21 px/m
  const size = { w: 375, h: 316 };
  const view = { scale: 21, ox: 124, oy: 232 };
  const svg = frameSceneMarkup({ model, view, selection: null, settings: {} }, { analysis: analyzeFrame(model), show: true, size });
  const boxes = [...svg.matchAll(/<text class="reaction-label" x="([^"]+)" y="([^"]+)"(?: text-anchor="([^"]+)")?>(.*?)<\/text>/g)].map(([, x, y, anchor, html]) => textBox(Number(x), Number(y), html, 11.5, anchor ?? 'start'));
  assert.ok(boxes.length >= 2, 'the labels that fit are still drawn');
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) assert.equal(boxesOverlap(boxes[i], boxes[j]), false, `labels ${i} and ${j}`);
});

test('on a small screen a label may cross a line, but never other text', () => {
  const p = createPlacer({ width: 300, height: 200 });
  p.block(textBox(100, 100, 'Δ 10 mm ↓', 11.5), rect(90, 140, 290, 142));
  const spots = [
    { x: 100, y: 102, anchor: 'start' }, // on the text
    { x: 100, y: 145, anchor: 'start' }, // across the line only
  ];
  assert.deepEqual(p.place('MA = 139.84 kN·m', 11.5, spots, { crossLines: true }), spots[1]);
  assert.equal(p.place('MD = 14.53 kN·m', 11.5, [spots[0]], { crossLines: true }), null, 'only spot is on text');
});
