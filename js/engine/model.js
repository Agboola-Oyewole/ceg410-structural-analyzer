// The structural model: joints, members, supports and loads.
//
// Pure data + functions: no DOM, so it runs in the browser and in Node tests.
// Units throughout: force kN, length m, E kN/m², A m², I m⁴.
// Sign convention: x to the right, y upwards; Fx > 0 acts right, Fy > 0 acts up.

import { fileKind, wrongPageMessage } from './file-kind.js';

export const APP_ID = 'ceg410-structural-analyzer';
export const SCHEMA_VERSION = 1;

export class ModelError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ModelError';
  }
}

export const SUPPORT_TYPES = Object.freeze({
  pin: { label: 'Pin', reactions: ['Rx', 'Ry'], description: 'Restrains x and y movement' },
  roller: { label: 'Roller', reactions: ['Ry'], description: 'Restrains y movement only' },
  rollerX: { label: 'Roller (wall)', reactions: ['Rx'], description: 'Restrains x movement only' },
});

/** Default section: structural steel (E = 200 GPa), A = 2000 mm², I = 80×10⁶ mm⁴. */
export const DEFAULT_SECTION = Object.freeze({ E: 200e6, A: 0.002, I: 8e-5 });

const round6 = (v) => Math.round(v * 1e6) / 1e6 || 0;
const fmtCoord = (v) => String(round6(v));

// ───────────────────────── creation & lookup ─────────────────────────

export function createModel(title = 'Untitled truss') {
  return {
    app: APP_ID,
    version: SCHEMA_VERSION,
    meta: { title },
    units: { force: 'kN', length: 'm' },
    defaults: { ...DEFAULT_SECTION },
    joints: [],
    members: [],
    supports: [],
    loads: [],
  };
}

function nextId(list, prefix) {
  let max = 0;
  for (const item of list) {
    const m = /(\d+)$/.exec(item.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}${max + 1}`;
}

/** 0 → "A", 25 → "Z", 26 → "AA", 27 → "AB" … */
export function labelFromIndex(index) {
  let n = index + 1;
  let label = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    label = String.fromCharCode(65 + r) + label;
    n = Math.floor((n - 1) / 26);
  }
  return label;
}

export function nextJointLabel(model) {
  const used = new Set(model.joints.map((j) => j.label));
  for (let i = 0; ; i++) {
    const label = labelFromIndex(i);
    if (!used.has(label)) return label;
  }
}

export const jointById = (model, id) => model.joints.find((j) => j.id === id) ?? null;
export const memberById = (model, id) => model.members.find((m) => m.id === id) ?? null;
export const supportAt = (model, jointId) => model.supports.find((s) => s.node === jointId) ?? null;
export const loadAt = (model, jointId) => model.loads.find((l) => l.node === jointId) ?? null;

export function findJointAt(model, x, y, tol = 1e-6) {
  return model.joints.find((j) => Math.abs(j.x - x) <= tol && Math.abs(j.y - y) <= tol) ?? null;
}

export function membersAtJoint(model, jointId) {
  return model.members.filter((m) => m.i === jointId || m.j === jointId);
}

function requireJoint(model, id) {
  const joint = jointById(model, id);
  if (!joint) throw new ModelError('That joint no longer exists.');
  return joint;
}

function requireFinite(...values) {
  for (const v of values) {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new ModelError('Enter a valid number.');
  }
}

// ───────────────────────── joints ─────────────────────────

export function addJoint(model, x, y, label) {
  requireFinite(x, y);
  x = round6(x);
  y = round6(y);
  const existing = findJointAt(model, x, y);
  if (existing) throw new ModelError(`Joint ${existing.label} is already at (${fmtCoord(x)}, ${fmtCoord(y)}).`);
  const joint = { id: nextId(model.joints, 'n'), label: label ?? nextJointLabel(model), x, y };
  if (model.joints.some((j) => j.label === joint.label)) throw new ModelError(`Label ${joint.label} is already used.`);
  model.joints.push(joint);
  return joint;
}

export function moveJoint(model, id, x, y) {
  requireFinite(x, y);
  const joint = requireJoint(model, id);
  x = round6(x);
  y = round6(y);
  const other = findJointAt(model, x, y);
  if (other && other.id !== id) throw new ModelError(`Joint ${other.label} is already at (${fmtCoord(x)}, ${fmtCoord(y)}).`);
  joint.x = x;
  joint.y = y;
  return joint;
}

export function renameJoint(model, id, label) {
  const joint = requireJoint(model, id);
  const clean = String(label ?? '').trim();
  if (!clean) throw new ModelError('A joint needs a label.');
  if (clean.length > 8) throw new ModelError('Keep joint labels to 8 characters or fewer.');
  if (model.joints.some((j) => j.id !== id && j.label === clean)) throw new ModelError(`Label ${clean} is already used.`);
  joint.label = clean;
  return joint;
}

export function removeJoint(model, id) {
  requireJoint(model, id);
  model.joints = model.joints.filter((j) => j.id !== id);
  model.members = model.members.filter((m) => m.i !== id && m.j !== id);
  model.supports = model.supports.filter((s) => s.node !== id);
  model.loads = model.loads.filter((l) => l.node !== id);
}

// ───────────────────────── members ─────────────────────────

export function addMember(model, i, j, props = {}) {
  if (i === j) throw new ModelError('A member must connect two different joints.');
  const a = requireJoint(model, i);
  const b = requireJoint(model, j);
  const duplicate = model.members.some((m) => (m.i === i && m.j === j) || (m.i === j && m.j === i));
  if (duplicate) throw new ModelError(`Member ${a.label}${b.label} already exists.`);
  const member = {
    id: nextId(model.members, 'm'),
    i,
    j,
    E: props.E ?? model.defaults.E,
    A: props.A ?? model.defaults.A,
    I: props.I ?? model.defaults.I,
  };
  checkSection(member);
  model.members.push(member);
  return member;
}

function checkSection({ E, A, I }) {
  requireFinite(E, A, I);
  if (E <= 0) throw new ModelError('Elastic modulus E must be greater than zero.');
  if (A <= 0) throw new ModelError('Area A must be greater than zero.');
  if (I < 0) throw new ModelError('Second moment of area I cannot be negative.');
}

export function updateMember(model, id, patch) {
  const member = memberById(model, id);
  if (!member) throw new ModelError('That member no longer exists.');
  const next = { ...member, ...patch };
  checkSection(next);
  Object.assign(member, { E: next.E, A: next.A, I: next.I });
  return member;
}

export function removeMember(model, id) {
  if (!memberById(model, id)) throw new ModelError('That member no longer exists.');
  model.members = model.members.filter((m) => m.id !== id);
}

export function memberGeometry(model, member) {
  const a = jointById(model, member.i);
  const b = jointById(model, member.j);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const L = Math.hypot(dx, dy);
  return { a, b, dx, dy, L, c: dx / L, s: dy / L, angleDeg: (Math.atan2(dy, dx) * 180) / Math.PI };
}

export function memberLabel(model, member) {
  return `${jointById(model, member.i)?.label ?? '?'}${jointById(model, member.j)?.label ?? '?'}`;
}

// ───────────────────────── supports & loads ─────────────────────────

/** Set (or with type "none"/null, remove) the support at a joint. */
export function setSupport(model, jointId, type) {
  requireJoint(model, jointId);
  if (type == null || type === 'none') {
    model.supports = model.supports.filter((s) => s.node !== jointId);
    return null;
  }
  if (!SUPPORT_TYPES[type]) throw new ModelError(`Unknown support type "${type}".`);
  const existing = supportAt(model, jointId);
  if (existing) {
    existing.type = type;
    return existing;
  }
  const support = { id: nextId(model.supports, 's'), node: jointId, type };
  model.supports.push(support);
  return support;
}

/** Set the point load at a joint (kN). A zero load removes it. */
export function setLoad(model, jointId, Fx, Fy) {
  requireJoint(model, jointId);
  requireFinite(Fx, Fy);
  Fx = round6(Fx);
  Fy = round6(Fy);
  if (Fx === 0 && Fy === 0) {
    model.loads = model.loads.filter((l) => l.node !== jointId);
    return null;
  }
  const existing = loadAt(model, jointId);
  if (existing) {
    existing.Fx = Fx;
    existing.Fy = Fy;
    return existing;
  }
  const load = { id: nextId(model.loads, 'l'), node: jointId, Fx, Fy };
  model.loads.push(load);
  return load;
}

export function removeEntity(model, kind, id) {
  switch (kind) {
    case 'joint':
      return removeJoint(model, id);
    case 'member':
      return removeMember(model, id);
    case 'support':
      model.supports = model.supports.filter((s) => s.id !== id);
      return;
    case 'load':
      model.loads = model.loads.filter((l) => l.id !== id);
      return;
    default:
      throw new ModelError(`Can't delete a ${kind}.`);
  }
}

// ───────────────────────── analysis helpers ─────────────────────────

export function reactionCount(model) {
  return model.supports.reduce((n, s) => n + (SUPPORT_TYPES[s.type]?.reactions.length ?? 0), 0);
}

/**
 * Static determinacy of a plane truss, compared using m + r against 2j.
 * This is the necessary condition from the course. Geometric stability
 * (e.g. all reactions parallel) is checked separately, and the solver
 * confirms it when the equations are solved.
 */
export function trussDeterminacy(model) {
  const j = model.joints.length;
  const m = model.members.length;
  const r = reactionCount(model);
  const lhs = m + r;
  const rhs = 2 * j;
  const base = { j, m, r, lhs, rhs, degree: 0 };

  if (j === 0) return { ...base, status: 'empty', message: 'Add joints and members to begin.' };

  const reactions = model.supports.flatMap((s) => SUPPORT_TYPES[s.type]?.reactions ?? []);
  if (r < 3) {
    return {
      ...base,
      status: 'unstable',
      message: `Only ${r} reaction component${r === 1 ? '' : 's'}. A plane truss needs at least 3 to be stable.`,
    };
  }
  if (!reactions.includes('Rx')) {
    return { ...base, status: 'unstable', message: 'No support resists horizontal movement. Use a pin somewhere.' };
  }
  if (!reactions.includes('Ry')) {
    return { ...base, status: 'unstable', message: 'No support resists vertical movement.' };
  }
  if (lhs < rhs) {
    return { ...base, status: 'unstable', degree: rhs - lhs, message: `m + r < 2j: the truss is a mechanism (${rhs - lhs} member${rhs - lhs === 1 ? '' : 's'} short).` };
  }
  if (lhs === rhs) {
    return { ...base, status: 'determinate', message: 'm + r = 2j: statically determinate, so statics alone gives every force.' };
  }
  return {
    ...base,
    status: 'indeterminate',
    degree: lhs - rhs,
    message: `m + r > 2j: statically indeterminate to degree ${lhs - rhs}. Compatibility is needed as well as statics.`,
  };
}

export function bounds(model) {
  if (!model.joints.length) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const { x, y } of model.joints) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}

// ───────────────────────── persistence ─────────────────────────

export function serialize(model) {
  return JSON.stringify(model, null, 2);
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isStr = (v) => typeof v === 'string' && v.length > 0;

/** Returns a list of problems (empty if the object is a valid model). */
export function validateModel(obj) {
  const errors = [];
  if (!isObj(obj)) return ['The file does not contain a structure.'];
  if (obj.app !== undefined && obj.app !== APP_ID) errors.push('The file was made by a different app.');
  if (obj.version !== undefined && (!isNum(obj.version) || obj.version > SCHEMA_VERSION)) {
    errors.push('The file was made by a newer version of this app.');
  }
  if (!Array.isArray(obj.joints)) errors.push('Missing joints list.');
  for (const key of ['members', 'supports', 'loads']) {
    if (obj[key] !== undefined && !Array.isArray(obj[key])) errors.push(`"${key}" must be a list.`);
  }
  if (errors.length) return errors;

  const jointIds = new Set();
  const labels = new Set();
  const positions = new Set();
  for (const j of obj.joints) {
    if (!isObj(j) || !isStr(j.id) || !isNum(j.x) || !isNum(j.y)) {
      errors.push('Each joint needs an id and numeric x, y.');
      continue;
    }
    if (jointIds.has(j.id)) errors.push(`Duplicate joint id ${j.id}.`);
    jointIds.add(j.id);
    if (j.label !== undefined) {
      if (!isStr(j.label)) errors.push(`Joint ${j.id} has an invalid label.`);
      else if (labels.has(j.label)) errors.push(`Duplicate joint label ${j.label}.`);
      labels.add(j.label);
    }
    const key = `${round6(j.x)},${round6(j.y)}`;
    if (positions.has(key)) errors.push(`Two joints share the position (${key}).`);
    positions.add(key);
  }

  const memberIds = new Set();
  const pairs = new Set();
  for (const m of obj.members ?? []) {
    if (!isObj(m) || !isStr(m.id) || !jointIds.has(m.i) || !jointIds.has(m.j)) {
      errors.push('Each member needs an id and two existing joints (i, j).');
      continue;
    }
    if (memberIds.has(m.id)) errors.push(`Duplicate member id ${m.id}.`);
    memberIds.add(m.id);
    if (m.i === m.j) errors.push(`Member ${m.id} connects a joint to itself.`);
    const pair = [m.i, m.j].sort().join('|');
    if (pairs.has(pair)) errors.push(`Member ${m.id} duplicates another member.`);
    pairs.add(pair);
    for (const k of ['E', 'A']) if (m[k] !== undefined && (!isNum(m[k]) || m[k] <= 0)) errors.push(`Member ${m.id}: ${k} must be positive.`);
    if (m.I !== undefined && (!isNum(m.I) || m.I < 0)) errors.push(`Member ${m.id}: I cannot be negative.`);
  }

  const supported = new Set();
  for (const s of obj.supports ?? []) {
    if (!isObj(s) || !jointIds.has(s.node) || !SUPPORT_TYPES[s.type]) {
      errors.push('Each support needs an existing joint and a valid type.');
      continue;
    }
    if (supported.has(s.node)) errors.push('A joint has more than one support.');
    supported.add(s.node);
  }

  const loaded = new Set();
  for (const l of obj.loads ?? []) {
    if (!isObj(l) || !jointIds.has(l.node) || !isNum(l.Fx ?? 0) || !isNum(l.Fy ?? 0)) {
      errors.push('Each load needs an existing joint and numeric Fx, Fy.');
      continue;
    }
    if (loaded.has(l.node)) errors.push('A joint has more than one load.');
    loaded.add(l.node);
  }
  return errors;
}

/** Build a clean model from validated data, filling in defaults. */
export function normalizeModel(obj) {
  const model = createModel(isStr(obj.meta?.title) ? obj.meta.title : 'Untitled truss');
  if (isStr(obj.meta?.description)) model.meta.description = obj.meta.description;
  if (isObj(obj.defaults)) {
    for (const k of ['E', 'A', 'I']) if (isNum(obj.defaults[k]) && obj.defaults[k] > 0) model.defaults[k] = obj.defaults[k];
  }
  model.joints = obj.joints.map((j) => ({ id: j.id, label: j.label ?? j.id, x: round6(j.x), y: round6(j.y) }));
  model.members = (obj.members ?? []).map((m) => ({
    id: m.id,
    i: m.i,
    j: m.j,
    E: m.E ?? model.defaults.E,
    A: m.A ?? model.defaults.A,
    I: m.I ?? model.defaults.I,
  }));
  model.supports = (obj.supports ?? []).map((s, k) => ({ id: isStr(s.id) ? s.id : `s${k + 1}`, node: s.node, type: s.type }));
  model.loads = (obj.loads ?? [])
    .map((l, k) => ({ id: isStr(l.id) ? l.id : `l${k + 1}`, node: l.node, Fx: round6(l.Fx ?? 0), Fy: round6(l.Fy ?? 0) }))
    .filter((l) => l.Fx !== 0 || l.Fy !== 0);
  return model;
}

export function deserialize(text) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    throw new ModelError("This file isn't valid JSON.");
  }
  const kind = fileKind(obj);
  if (kind && kind !== 'truss') throw new ModelError(wrongPageMessage(obj, 'truss'));
  const errors = validateModel(obj);
  if (errors.length) throw new ModelError(`This isn't a valid structure file: ${errors[0]}`);
  return normalizeModel(obj);
}
