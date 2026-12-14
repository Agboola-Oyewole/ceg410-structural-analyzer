import test from 'node:test';
import assert from 'node:assert/strict';
import { touchHint, segmentDistance, pick, JOINT_REACH } from '../js/core/touch.js';
import { hintFor } from '../js/ui/toolbar.js';
import { beamHint } from '../js/ui/beam-toolbar.js';
import { frameHint } from '../js/ui/frame-toolbar.js';

test('hints are reworded for tapping', () => {
  assert.equal(touchHint('Click to place a joint.'), 'Tap to place a joint.');
  assert.equal(touchHint('or click point after point, then keep clicking'), 'or tap point after point, then keep tapping');
  assert.equal(touchHint('Drawing from joint D. Click the next point · Esc or right-click to finish.'), 'Drawing from joint D. Tap the next point · tap the last joint again to finish.');
  assert.equal(touchHint('Click to select · drag empty space (or hold Space) to pan'), 'Tap to select · drag empty space to pan');
  assert.equal(touchHint('Click a support or load to delete it. ⌘Z undoes.'), 'Tap a support or load to delete it. Undo brings it back.');
  assert.equal(touchHint('Click any joint to delete it. Ctrl+Z undoes.'), 'Tap any joint to delete it. Undo brings it back.');
});

test('no hint on any page still mentions clicks, keys or the mouse once reworded', () => {
  const ui = { chainStart: null };
  const model = { joints: [], members: [] };
  const truss = { model, cut: null, toolOptions: { supportType: 'pin' } };
  const texts = [
    ...['select', 'joint', 'member', 'support', 'load', 'section', 'delete'].map((t) => hintFor(t, truss, ui)),
    hintFor('section', { ...truss, cut: {} }, ui),
    ...['select', 'support', 'point', 'udl', 'moment', 'delete'].map((t) => beamHint(t, { toolOptions: { supportType: 'pin' } })),
    ...['select', 'joint', 'member', 'support', 'load', 'point', 'udl', 'delete'].map((t) => frameHint(t, { model, toolOptions: { supportType: 'pin' } }, ui)),
  ];
  for (const t of texts.map(touchHint)) assert.doesNotMatch(t, /click|\bEsc\b|hold Space|⌘|Ctrl\+/i, t);
});

test('a finger reaches further than a mouse', () => {
  assert.ok(pick(JOINT_REACH, true) >= 2 * pick(JOINT_REACH, false));
});

test('distance to a segment', () => {
  assert.equal(segmentDistance([5, 3], [0, 0], [10, 0]), 3);
  assert.equal(segmentDistance([-4, 3], [0, 0], [10, 0]), 5); // past the end: to the end point
  assert.equal(segmentDistance([1, 1], [2, 2], [2, 2]), Math.SQRT2); // a point
});

test('a pinch takes back what its first finger did, and nothing earlier', async () => {
  const { createStore } = await import('../js/core/store.js');
  const store = createStore({ model: { joints: [], members: [] }, view: null });
  store.commit('Add joint', (m) => m.joints.push({ id: 'j1', x: 0, y: 0 }));
  const depth = store.depth;
  store.commit('Add joint', (m) => m.joints.push({ id: 'j2', x: 3, y: 0 })); // the first finger
  store.commit('Add joint', (m) => m.joints.push({ id: 'j3', x: 6, y: 0 }));
  store.rollback(depth);
  assert.deepEqual(store.state.model.joints.map((j) => j.id), ['j1']);
  assert.equal(store.depth, depth);
  assert.equal(store.canRedo, false); // nothing to redo: the pinch left no trace
  store.rollback(depth); // nothing more to take back
  assert.deepEqual(store.state.model.joints.map((j) => j.id), ['j1']);
  assert.equal(store.undo(), 'Add joint');
  assert.equal(store.state.model.joints.length, 0);
});
