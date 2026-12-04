import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import * as M from '../js/engine/model.js';
import { fmtInput, parseNumber } from '../js/core/format.js';

const example = (name) => M.deserialize(readFileSync(new URL(`../examples/${name}`, import.meta.url), 'utf8'));

test('joint labels run A…Z, then AA, AB…', () => {
  assert.equal(M.labelFromIndex(0), 'A');
  assert.equal(M.labelFromIndex(25), 'Z');
  assert.equal(M.labelFromIndex(26), 'AA');
  assert.equal(M.labelFromIndex(27), 'AB');
  assert.equal(M.labelFromIndex(701), 'ZZ');
  assert.equal(M.labelFromIndex(702), 'AAA');
});

test('addJoint auto-labels and refuses duplicate positions', () => {
  const m = M.createModel();
  const a = M.addJoint(m, 0, 0);
  const b = M.addJoint(m, 3, 0);
  assert.equal(a.label, 'A');
  assert.equal(b.label, 'B');
  assert.throws(() => M.addJoint(m, 3, 0), M.ModelError);
  // A deleted label is reused
  M.removeJoint(m, a.id);
  assert.equal(M.addJoint(m, 0, 4).label, 'A');
});

test('addJoint cleans floating-point noise', () => {
  const m = M.createModel();
  const j = M.addJoint(m, 0.1 + 0.2, 0);
  assert.equal(j.x, 0.3);
});

test('members: no duplicates in either direction, no self-connection', () => {
  const m = M.createModel();
  const a = M.addJoint(m, 0, 0);
  const b = M.addJoint(m, 4, 3);
  const ab = M.addMember(m, a.id, b.id);
  assert.equal(M.memberLabel(m, ab), 'AB');
  assert.equal(M.memberGeometry(m, ab).L, 5);
  assert.throws(() => M.addMember(m, b.id, a.id), M.ModelError);
  assert.throws(() => M.addMember(m, a.id, a.id), M.ModelError);
  assert.equal(ab.E, M.DEFAULT_SECTION.E);
});

test('member section must be physically valid', () => {
  const m = M.createModel();
  const a = M.addJoint(m, 0, 0);
  const b = M.addJoint(m, 1, 0);
  const ab = M.addMember(m, a.id, b.id);
  assert.throws(() => M.updateMember(m, ab.id, { A: 0 }), M.ModelError);
  assert.throws(() => M.updateMember(m, ab.id, { E: -5 }), M.ModelError);
  M.updateMember(m, ab.id, { A: 0.005 });
  assert.equal(ab.A, 0.005);
});

test('removing a joint removes its members, support and load', () => {
  const m = M.createModel();
  const a = M.addJoint(m, 0, 0);
  const b = M.addJoint(m, 3, 0);
  const c = M.addJoint(m, 0, 3);
  M.addMember(m, a.id, b.id);
  M.addMember(m, b.id, c.id);
  M.setSupport(m, b.id, 'pin');
  M.setLoad(m, b.id, 0, -10);
  M.removeJoint(m, b.id);
  assert.equal(m.joints.length, 2);
  assert.equal(m.members.length, 0);
  assert.equal(m.supports.length, 0);
  assert.equal(m.loads.length, 0);
});

test('supports and loads: set, replace, remove', () => {
  const m = M.createModel();
  const a = M.addJoint(m, 0, 0);
  M.setSupport(m, a.id, 'pin');
  M.setSupport(m, a.id, 'roller');
  assert.equal(m.supports.length, 1);
  assert.equal(m.supports[0].type, 'roller');
  M.setSupport(m, a.id, 'none');
  assert.equal(m.supports.length, 0);
  assert.throws(() => M.setSupport(m, a.id, 'magic'), M.ModelError);

  M.setLoad(m, a.id, 5, -10);
  M.setLoad(m, a.id, 0, -20);
  assert.deepEqual(
    m.loads.map(({ Fx, Fy }) => [Fx, Fy]),
    [[0, -20]],
  );
  M.setLoad(m, a.id, 0, 0);
  assert.equal(m.loads.length, 0);
});

test('moving a joint onto another joint is refused', () => {
  const m = M.createModel();
  const a = M.addJoint(m, 0, 0);
  M.addJoint(m, 1, 0);
  assert.throws(() => M.moveJoint(m, a.id, 1, 0), M.ModelError);
  M.moveJoint(m, a.id, 0, 2);
  assert.deepEqual([a.x, a.y], [0, 2]);
});

test('joint labels must be unique and non-empty', () => {
  const m = M.createModel();
  const a = M.addJoint(m, 0, 0);
  M.addJoint(m, 1, 0);
  assert.throws(() => M.renameJoint(m, a.id, 'B'), M.ModelError);
  assert.throws(() => M.renameJoint(m, a.id, '  '), M.ModelError);
  M.renameJoint(m, a.id, ' L0 ');
  assert.equal(a.label, 'L0');
});

test('determinacy: m + r vs 2j', () => {
  const pratt = example('pratt-truss.json');
  let d = M.trussDeterminacy(pratt);
  assert.equal(d.status, 'determinate');
  assert.deepEqual([d.m, d.r, d.j], [13, 3, 8]);

  // Add a redundant diagonal → indeterminate to degree 1
  const extra = structuredClone(pratt);
  M.addMember(extra, 'n2', 'n7');
  d = M.trussDeterminacy(extra);
  assert.equal(d.status, 'indeterminate');
  assert.equal(d.degree, 1);

  // Remove a diagonal → mechanism
  const short = structuredClone(pratt);
  M.removeMember(short, 'm12');
  assert.equal(M.trussDeterminacy(short).status, 'unstable');

  // Two rollers only → cannot resist horizontal load
  const rollers = structuredClone(pratt);
  M.setSupport(rollers, 'n1', 'roller');
  assert.equal(M.trussDeterminacy(rollers).status, 'unstable');

  assert.equal(M.trussDeterminacy(M.createModel()).status, 'empty');
});

test('every bundled example loads and is statically determinate', () => {
  const files = readdirSync(new URL('../examples/', import.meta.url)).filter((f) => f.endsWith('.json'));
  assert.ok(files.length >= 3);
  for (const file of files) {
    const model = example(file);
    assert.equal(M.trussDeterminacy(model).status, 'determinate', file);
    for (const member of model.members) assert.ok(member.E > 0 && member.A > 0, `${file} ${member.id}`);
  }
});

test('serialize → deserialize round-trips exactly', () => {
  const m = example('warren-truss.json');
  const again = M.deserialize(M.serialize(m));
  assert.deepEqual(again, m);
});

test('deserialize rejects broken files with a clear message', () => {
  assert.throws(() => M.deserialize('{not json'), /valid JSON/);
  assert.throws(() => M.deserialize('[]'), M.ModelError);
  const bad = { joints: [{ id: 'n1', x: 0, y: 0 }], members: [{ id: 'm1', i: 'n1', j: 'n9' }] };
  assert.throws(() => M.deserialize(JSON.stringify(bad)), /existing joints/);
  const overlap = { joints: [{ id: 'n1', x: 0, y: 0 }, { id: 'n2', x: 0, y: 0 }] };
  assert.throws(() => M.deserialize(JSON.stringify(overlap)), /share the position/);
});

test('number input formatting and parsing', () => {
  assert.equal(fmtInput(200e6), '200e6');
  assert.equal(fmtInput(8e-5), '80e-6');
  assert.equal(fmtInput(0.002), '0.002');
  assert.equal(fmtInput(-10), '-10');
  assert.equal(parseNumber('200e6'), 200e6);
  assert.equal(parseNumber(' -4.5 '), -4.5);
  assert.equal(parseNumber('2 x 10^8'), 2e8);
  assert.ok(Number.isNaN(parseNumber('')));
  assert.ok(Number.isNaN(parseNumber('12abc')));
});
