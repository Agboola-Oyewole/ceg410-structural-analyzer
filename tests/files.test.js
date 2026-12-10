// A file opened on the wrong page says which page it belongs on.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deserialize } from '../js/engine/model.js';
import { deserializeBeam } from '../js/engine/beam.js';
import { deserializeFrame } from '../js/engine/frame.js';
import { deserializeDesign } from '../js/engine/rc-beam.js';
import { fileKind } from '../js/engine/file-kind.js';

const file = (p) => readFileSync(new URL(`../examples/${p}`, import.meta.url), 'utf8');
const FILES = {
  Truss: file('pratt-truss.json'),
  Beams: file('beams/overhang.json'),
  'Slope-deflection': file('frames/two-storey.json'),
  Design: file('design/cantilever.json'),
};
const PAGES = { Truss: deserialize, Beams: deserializeBeam, 'Slope-deflection': deserializeFrame, Design: deserializeDesign };

test('each page opens its own files and names the right page for the others', () => {
  for (const [here, open] of Object.entries(PAGES)) {
    for (const [page, text] of Object.entries(FILES)) {
      if (page === here) assert.doesNotThrow(() => open(text), `${here} opens its own file`);
      else assert.throws(() => open(text), new RegExp(`belongs on the ${page} page`), `${page} file on the ${here} page`);
    }
  }
});

test('files that are not ours are refused plainly', () => {
  assert.equal(fileKind({ hello: 1 }), null);
  assert.equal(fileKind({ joints: [] }), 'truss');
  assert.throws(() => deserializeBeam('{"hello":1}'), /isn't a Beams file/);
  assert.throws(() => deserializeDesign('[]'), /isn't a Design file/);
});
