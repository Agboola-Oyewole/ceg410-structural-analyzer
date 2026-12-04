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
