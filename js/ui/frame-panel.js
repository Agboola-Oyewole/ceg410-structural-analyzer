// Frames page: right-hand panel. Properties (the frame, or the selected
// joint, member or member load), Results (unknowns, end moments, reactions)
// and Working (the slope-deflection sheet).
//
// A view is rebuilt only when the selection or tab changes; otherwise inputs
// and outputs refresh in place.

import * as M from '../engine/model.js';
import * as F from '../engine/frame.js';
import { buildFrameWorking } from '../engine/frame-working.js';
import { fmt, fmtFixed, fmtInput, parseNumber, esc } from '../core/format.js';
import { tex, rich, blocksHtml } from './math.js';
import { icons, supportGlyphs } from './icons.js';
import { MOD, SHIFT_MOD } from '../core/platform.js';

const TABS = [
  ['properties', 'Properties'],
  ['results', 'Results'],
  ['working', 'Working'],
];
const SUPPORT_CHOICES = [['none', 'None'], ...Object.entries(F.FRAME_SUPPORTS).map(([t, s]) => [t, s.label])];
const SHEET_INTERVAL_MS = 180;
const nm = (s) => `\\mathrm{${String(s).replace(/[\\{}$&#^_%~]/g, '')}}`;

/** "30 kN ↓ at 2 m on BC", "10 kN/m on BC". */
export function describeMemberLoad(model, l) {
  const m = M.memberById(model, l.member);
  if (!m) return '';
  const ax = F.memberAxis(model, m);
  const name = `${ax.start.label}${ax.end.label}`;
  const arrow = (v) => (ax.horizontal ? (v >= 0 ? '↓' : '↑') : ax.vertical ? (v >= 0 ? '→' : '←') : '');
  if (l.type === 'point') return `${fmt(Math.abs(l.P))} kN ${arrow(l.P)} at ${fmt(l.a)} m on ${name}`;
  const w = Math.abs(l.w1 - l.w2) < 1e-9 ? `${fmt(Math.abs(l.w1))} kN/m ${arrow(l.w1)}` : `${fmt(l.w1)}→${fmt(l.w2)} kN/m`;
  const full = l.x1 < 1e-9 && Math.abs(l.x2 - ax.L) < 1e-9;
  return `${w} on ${name}${full ? '' : ` (${fmt(l.x1)}–${fmt(l.x2)} m)`}`;
}

export function createFramePanel({ root, store, toast, actions, analysis }) {
  let key = null;
  let fields = new Map();
  let outputs = new Map();
  let lastHtml = new Map();
  let lastSheet = 0;
  let sheetTimer = 0;

  root.innerHTML = `<div class="panel-tabs" role="tablist" aria-label="Panel view">${TABS.map(
    ([id, label]) => `<button type="button" role="tab" class="panel-tab" data-tab="${id}" aria-selected="false">${label}${id === 'results' ? '<span class="tab-dot"></span>' : ''}</button>`,
  ).join('')}</div><div class="panel-body"></div>`;
  const tabsEl = root.querySelector('.panel-tabs');
  const body = root.querySelector('.panel-body');
  const appEl = root.closest('.app');
  const model = () => store.state.model;

  function commit(label, fn) {
    try {
      store.commit(label, fn);
      return true;
    } catch (err) {
      if (err instanceof M.ModelError) {
        toast(err.message, 'error');
        return false;
      }
      throw err;
    }
  }

  // ───────── template helpers ─────────

  function numberField(id, label, unit, { get, set, hint }) {
    fields.set(id, { type: 'number', get, set });
    if (hint) outputs.set(`${id}.hint`, hint);
    return `<label class="field"><span class="field-label">${label}</span><span class="field-input"><input type="text" inputmode="decimal" autocomplete="off" spellcheck="false" class="num${unit ? ' has-unit' : ''}" data-field="${id}">${unit ? `<span class="field-unit">${unit}</span>` : ''}</span>${hint ? `<span class="field-hint" data-out="${id}.hint"></span>` : ''}</label>`;
  }
  function textField(id, label, { get, set, cls = '' }) {
    fields.set(id, { type: 'text', get, set });
    return `<label class="field ${cls}"><span class="field-label">${label}</span><span class="field-input"><input type="text" autocomplete="off" spellcheck="false" data-field="${id}"></span></label>`;
  }
  function out(id, fn, tag = 'div', cls = '') {
    outputs.set(id, fn);
    return `<${tag}${cls ? ` class="${cls}"` : ''} data-out="${id}"></${tag}>`;
  }
  const head = (icon, kind, titleOut, closable = true) =>
    `<div class="panel-head"><span class="kind-icon">${icon}</span><div class="panel-head-text"><div class="panel-kind">${kind}</div>${out('title', titleOut, 'div', 'panel-title')}</div>${closable ? `<button class="icon-btn" data-action="deselect" aria-label="Close" title="Close (Esc)">${icons.x}</button>` : ''}</div>`;
  const chip = (kind, id, text) => `<button class="chip" data-action="select" data-kind="${kind}" data-value="${id}">${esc(text)}</button>`;
  const memberName = (m) => {
    const ax = F.memberAxis(model(), m);
    return `${ax.start.label}${ax.end.label}`;
  };

  // ───────── properties: the frame ─────────

  function frameView() {
    return `
      ${head(icons.frame, 'Frame', () => esc(model().meta.title || 'Untitled frame'), false)}
      <section class="section">
        <h3 class="section-title">Project</h3>
        <div class="field-grid">
          ${textField('title', 'Title', { cls: 'span-2', get: () => model().meta.title, set: (v) => commit('Rename frame', (f) => (f.meta.title = v || 'Untitled frame')) })}
        </div>
      </section>
      <section class="section">
        <h3 class="section-title">Section</h3>
        <div class="field-grid">
          ${numberField('E', 'E', 'kN/m²', {
            get: () => model().E,
            set: (v) => (v > 0 ? commit('Edit E', (f) => (f.E = v)) : (toast('E must be above zero.', 'error'), false)),
            hint: () => `= ${fmt(model().E / 1e6)} GPa`,
          })}
          ${numberField('I', 'I (reference)', 'm⁴', {
            get: () => model().I,
            set: (v) => (v > 0 ? commit('Edit I', (f) => (f.I = v)) : (toast('I must be above zero.', 'error'), false)),
            hint: () => `= ${fmt(model().I * 1e6, 3)} × 10⁶ mm⁴`,
          })}
        </div>
        ${out('ei', () => `<dl class="kv" style="margin-top:8px"><dt>EI</dt><dd>${fmt(F.frameEI(model()), 1)} kN·m²</dd></dl>`)}
        <p class="note">Each member's I is a multiple of this (2I, 1.5I…). EI changes the rotations and sway, not the moments.</p>
      </section>
      <section class="section">
        <h3 class="section-title">Members</h3>
        ${out('members', () => {
          const f = model();
          if (!f.members.length) return '<span class="muted">None yet. Pick the Member tool (M) and click joint to joint.</span>';
          return `<div class="chips">${f.members.map((m) => chip('member', m.id, `${memberName(m)}${(m.k ?? 1) !== 1 ? ` · ${fmt(m.k)}I` : ''}`)).join('')}</div>`;
        })}
      </section>
      <section class="section">
        <h3 class="section-title">Supports</h3>
        ${out('supports', () => {
          const f = model();
          if (!f.supports.length) return '<span class="muted">None yet. Pick the Support tool (S) and click a joint.</span>';
          return `<div class="chips">${f.supports.map((s) => chip('joint', s.node, `${F.FRAME_SUPPORTS[s.type].label} at ${M.jointById(f, s.node).label}${s.settle ? ` · Δ ${fmt(s.settle * 1000)} mm` : ''}${s.type === 'fixed' && s.rotate ? ` · θ ${fmt(s.rotate, 4)} rad` : ''}`)).join('')}</div>`;
        })}
      </section>
      <section class="section">
        <h3 class="section-title">Loads</h3>
        ${out('loads', () => {
          const f = model();
          if (!f.loads.length && !f.memberLoads.length) return '<span class="muted">None yet. L for a joint load, P or U for a load on a member.</span>';
          const jl = f.loads.map((l) => chip('joint', l.node, `${jointLoadText(l)} at ${M.jointById(f, l.node).label}`));
          const ml = f.memberLoads.map((l) => chip('mload', l.id, describeMemberLoad(f, l)));
          return `<div class="chips">${[...jl, ...ml].join('')}</div>`;
        })}
      </section>
      <section class="section">
        <h3 class="section-title">Display</h3>
        <label class="check"><input type="checkbox" data-setting="dims"> Lengths (m) and I</label>
      </section>
      <section class="section">
        <h3 class="section-title">Shortcuts</h3>
        <div class="shortcuts">
          <span>Select · Joint · Member</span><span><kbd>V</kbd> <kbd>J</kbd> <kbd>M</kbd></span>
          <span>Support · Joint load</span><span><kbd>S</kbd> <kbd>L</kbd></span>
          <span>Point · Distributed on a member</span><span><kbd>P</kbd> <kbd>U</kbd></span>
          <span>Delete</span><span><kbd>E</kbd></span>
          <span>Show / hide results</span><span><kbd>R</kbd></span>
          <span>Pan</span><span><kbd>Space</kbd> + drag</span>
          <span>Fit to view</span><span><kbd>F</kbd></span>
          <span>Undo · Redo</span><span><kbd>${MOD}Z</kbd> <kbd>${SHIFT_MOD}Z</kbd></span>
        </div>
      </section>`;
  }

  const jointLoadText = (l) =>
    [l.Fx ? `${fmt(Math.abs(l.Fx))} kN ${l.Fx > 0 ? '→' : '←'}` : '', l.Fy ? `${fmt(Math.abs(l.Fy))} kN ${l.Fy > 0 ? '↑' : '↓'}` : '', l.M ? `${fmt(Math.abs(l.M))} kN·m ${l.M > 0 ? '↻' : '↺'}` : ''].filter(Boolean).join(', ');

  // ───────── properties: a joint ─────────

  function jointView(id) {
    const j = () => M.jointById(model(), id);
    const sup = () => F.supportAt(model(), id);
    const load = () => F.jointLoadAt(model(), id);
    const setLoad = (part) => (v) =>
      commit('Edit load', (f) => {
        const l = F.jointLoadAt(f, id) ?? { Fx: 0, Fy: 0, M: 0 };
        const next = { Fx: l.Fx, Fy: l.Fy, M: l.M, [part]: v };
        F.setJointLoad(f, id, next.Fx, next.Fy, next.M);
      });
    return `
      ${head(icons.joint, 'Joint', () => esc(j().label))}
      <section class="section">
        <h3 class="section-title">Position</h3>
        <div class="field-grid">
          ${textField('label', 'Label', { get: () => j().label, set: (v) => commit('Rename joint', (f) => M.renameJoint(f, id, v)) })}
          <div></div>
          ${numberField('x', 'x', 'm', { get: () => j().x, set: (v) => commit('Move joint', (f) => F.moveJoint(f, id, v, j().y)) })}
          ${numberField('y', 'y', 'm', { get: () => j().y, set: (v) => commit('Move joint', (f) => F.moveJoint(f, id, j().x, v)) })}
        </div>
      </section>
      <section class="section">
        <h3 class="section-title">Support</h3>
        ${out('support', () => `<div class="segmented full" role="group" aria-label="Support type">${SUPPORT_CHOICES.map(([t, label]) => `<button type="button" data-action="support-type" data-value="${t}" aria-pressed="${(sup()?.type ?? 'none') === t}">${supportGlyphs[t]}${label}</button>`).join('')}</div>`)}
        ${out('support.note', () => (sup() ? `${F.FRAME_SUPPORTS[sup().type].description}.` : 'A free joint: it can move and rotate.'), 'p', 'note')}
        ${out('settle', () =>
          sup()
            ? `<div class="field-grid" style="margin-top:10px"><label class="field"><span class="field-label">Settlement (↓ +)</span><span class="field-input"><input type="text" inputmode="decimal" autocomplete="off" class="num has-unit" data-field="settle"><span class="field-unit">mm</span></span></label>${
                sup().type === 'fixed' ? `<label class="field"><span class="field-label">Rotation (↻ +)</span><span class="field-input"><input type="text" inputmode="decimal" autocomplete="off" class="num has-unit" data-field="rotate"><span class="field-unit">rad</span></span></label>` : ''
              }</div>`
            : '',
        )}
      </section>
      <section class="section">
        <h3 class="section-title">Load on the joint</h3>
        <div class="field-grid">
          ${numberField('Fx', 'F<sub>x</sub> (→ +)', 'kN', { get: () => load()?.Fx ?? 0, set: setLoad('Fx') })}
          ${numberField('Fy', 'F<sub>y</sub> (↑ +)', 'kN', { get: () => load()?.Fy ?? 0, set: setLoad('Fy') })}
          ${numberField('Mj', 'M (↻ +)', 'kN·m', { get: () => load()?.M ?? 0, set: setLoad('M') })}
        </div>
      </section>
      <section class="section">
        <button class="btn btn-danger btn-sm btn-block" data-action="delete">${icons.delete} Delete joint</button>
      </section>`;
  }

  // ───────── properties: a member ─────────

  function memberView(id) {
    const m = () => M.memberById(model(), id);
    return `
      ${head(icons.member, 'Member', () => esc(memberName(m())))}
      <section class="section">
        <h3 class="section-title">Geometry and stiffness</h3>
        ${out('geom', () => {
          const ax = F.memberAxis(model(), m());
          const kind = ax.horizontal ? 'Beam (read left → right)' : ax.vertical ? 'Column (read bottom → top)' : 'Sloping: not supported here';
          return `<dl class="kv"><dt>Length</dt><dd>${fmt(ax.L, 3)} m</dd><dt>Type</dt><dd>${kind}</dd><dt>Stiffness k/L</dt><dd>${fmt((m().k ?? 1) / (ax.L || 1), 4)}</dd></dl>`;
        })}
        <div class="field-grid" style="margin-top:10px">
          ${numberField('k', 'I as a multiple', '× I', { get: () => m().k ?? 1, set: (v) => commit('Edit I', (f) => F.setMemberK(f, id, v)) })}
        </div>
      </section>
      <section class="section">
        <h3 class="section-title">Loads on this member</h3>
        ${out('mloads', () => {
          const list = model().memberLoads.filter((l) => l.member === id);
          if (!list.length) return '<span class="muted">None. Use P (point) or U (distributed) and click the member.</span>';
          return `<div class="chips">${list.map((l) => chip('mload', l.id, describeMemberLoad(model(), l))).join('')}</div>`;
        })}
        <p class="note">Positions are from the ${'left'} end of a beam, the bottom of a column. + acts down on a beam, → on a column.</p>
      </section>
      <section class="section">
        <button class="btn btn-danger btn-sm btn-block" data-action="delete">${icons.delete} Delete member</button>
      </section>`;
  }

  // ───────── properties: a member load ─────────

  function mloadView(id) {
    const l = () => F.memberLoadById(model(), id);
    const L = () => F.memberAxis(model(), M.memberById(model(), l().member)).L;
    const start = () => F.memberAxis(model(), M.memberById(model(), l().member)).start.label;
    const edit = (patch) => (v) =>
      commit('Edit load', (f) => {
        const q = F.memberLoadById(f, id);
        const next = { ...q, ...patch(v, q) };
        F.checkMemberLoad(next, F.memberAxis(f, M.memberById(f, q.member)).L);
        Object.assign(q, next);
      });
    const fieldsHtml =
      l().type === 'point'
        ? `${numberField('a', 'a', 'm', { get: () => l().a, set: edit((v) => ({ a: v })), hint: () => `from ${esc(start())}` })}
           ${numberField('P', 'P', 'kN', { get: () => l().P, set: edit((v) => ({ P: v })) })}`
        : `${numberField('x1', 'Starts at', 'm', { get: () => l().x1, set: edit((v) => ({ x1: v })), hint: () => `from ${esc(start())}` })}
           ${numberField('x2', 'Ends at', 'm', { get: () => l().x2, set: edit((v) => ({ x2: v })), hint: () => `member is ${fmt(L(), 3)} m` })}
           ${numberField('w1', 'w at start', 'kN/m', { get: () => l().w1, set: edit((v) => ({ w1: v })) })}
           ${numberField('w2', 'w at end', 'kN/m', { get: () => l().w2, set: edit((v) => ({ w2: v })) })}`;
    return `
      ${head(l().type === 'udl' ? icons.udl : icons.pointLoad, l().type === 'udl' ? 'Distributed load' : 'Point load', () => esc(describeMemberLoad(model(), l())))}
      <section class="section">
        <h3 class="section-title">Value and position</h3>
        <div class="field-grid">${fieldsHtml}</div>
        <p class="note">+ acts down on a beam, → on a column.${l().type === 'udl' ? ' Equal ends: uniform; different: linearly varying.' : ''}</p>
        ${
          l().type === 'udl'
            ? out('resultant', () => {
                const { W, Wa } = F.loadTotals([l()]);
                return `<dl class="kv" style="margin-top:8px"><dt>Resultant W</dt><dd>${fmt(W)} kN</dd><dt>Acts at</dt><dd>${fmt(W ? Wa / W : 0)} m from ${esc(start())}</dd></dl>`;
              })
            : ''
        }
      </section>
      <section class="section">
        <button class="btn btn-outline btn-sm btn-block" data-action="select" data-kind="member" data-value="${l().member}">Go to member ${esc(memberName(M.memberById(model(), l().member)))}</button>
        <button class="btn btn-danger btn-sm btn-block" style="margin-top:8px" data-action="delete">${icons.delete} Delete load</button>
      </section>`;
  }

  // ───────── results ─────────

  function statusHtml(a) {
    if (!a?.ok) return `<div class="det det--danger"><span class="badge badge--danger">Can't solve</span><p>${esc(a?.message ?? 'Draw the frame first.')}</p></div>`;
    const sway = a.unknowns.some((u) => u.kind === 'delta');
    return `<div class="det"><span class="badge badge--success">Solved · slope-deflection</span><p>${esc(a.message)} ${sway ? 'Sway included.' : 'No sway.'}</p></div>`;
  }

  function unknownsHtml(a) {
    if (!a.unknowns.length) return '<p class="note">No unknowns: nothing rotates or sways.</p>';
    const rows = a.unknowns
      .map((u) => {
        const sym = tex(u.kind === 'theta' ? `\\theta_{${nm(u.label)}}` : u.label ? `\\Delta_{${nm(u.label)}}` : '\\Delta');
        const val = u.kind === 'theta' ? `${fmtFixed(u.real * 1000, 4)} × 10⁻³ rad` : `${fmtFixed(u.real * 1000, 3)} mm`;
        const ei = `${fmt(u.value, 3)}`;
        return `<tr><td>${sym}</td><td class="r num">${ei}</td><td class="r num">${val}</td></tr>`;
      })
      .join('');
    return `<table class="rtable"><thead><tr><th>Unknown</th><th class="r">× EI</th><th class="r">Value</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  function momentsHtml(a) {
    const rows = a.members
      .map((m) => {
        const pair = (p, q) => tex(`M_{${nm(p.label + q.label)}}`);
        return `<tr data-action="select" data-kind="member" data-value="${m.id}"><td>${pair(m.i, m.j)}</td><td class="r num">${fmtFixed(m.M[0], 2)}</td><td>${pair(m.j, m.i)}</td><td class="r num">${fmtFixed(m.M[1], 2)}</td></tr>`;
      })
      .join('');
    return `<table class="rtable"><thead><tr><th>Near</th><th class="r">kN·m</th><th>Far</th><th class="r">kN·m</th></tr></thead><tbody>${rows}</tbody></table><p class="note">Clockwise + on the member end.</p>`;
  }

  function reactionsHtml(a) {
    const rows = a.reactions
      .map((r) => {
        const sym = tex(`${r.kind}_{${nm(r.joint.label)}}`);
        const unit = r.kind === 'M' ? 'kN·m' : 'kN';
        const zero = Math.abs(r.value) < 1e-9;
        const acts = zero ? '–' : r.kind === 'M' ? (r.value > 0 ? '↻' : '↺') : r.kind === 'H' ? (r.value > 0 ? '→' : '←') : r.value > 0 ? '↑' : '↓';
        return `<tr data-action="select" data-kind="joint" data-value="${r.joint.id}"><td>${sym}</td><td class="r num">${fmtFixed(Math.abs(r.value), 2)} ${unit}</td><td class="c arrow">${acts}</td></tr>`;
      })
      .join('');
    return `<table class="rtable"><thead><tr><th>Reaction</th><th class="r">Value</th><th class="c">Acts</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  function resultsView() {
    return `
      ${head(icons.results, 'Results', () => esc(model().meta.title || 'Untitled frame'), false)}
      <section class="section">${out('status', () => statusHtml(analysis()))}</section>
      ${out('solved', () => {
        const a = analysis();
        if (!a?.ok) return '';
        return `<section class="section"><h3 class="section-title">Rotations and sway</h3>${unknownsHtml(a)}</section>
          <section class="section"><h3 class="section-title">End moments</h3>${momentsHtml(a)}</section>
          <section class="section"><h3 class="section-title">Support reactions</h3>${reactionsHtml(a)}</section>`;
      })}
      <section class="section">
        <h3 class="section-title">On the canvas</h3>
        ${out('diagram', () => `<div class="segmented full" role="group" aria-label="Diagram">${[
          ['M', 'BMD'],
          ['V', 'SFD'],
          ['none', 'None'],
        ]
          .map(([v, label]) => `<button type="button" data-action="diagram" data-value="${v}" aria-pressed="${(store.state.settings.diagram ?? 'M') === v}">${label}</button>`)
          .join('')}</div>`)}
        <p class="note">BMD drawn on the tension side.</p>
        <label class="check"><input type="checkbox" data-setting="deflected"> Deflected shape</label>
        <button class="btn btn-primary btn-sm btn-block" data-action="open-working" style="margin-top:12px">${icons.sheet} Show the full working</button>
      </section>`;
  }

  // ───────── working ─────────

  function cardHtml(c) {
    return `<article class="w-card"><div class="w-card-head"><b>${esc(c.title)}</b><span>${rich(c.subtitle ?? '')}</span></div><div class="w-card-body">${blocksHtml(c.blocks)}</div></article>`;
  }
  function sheetHtml() {
    const a = analysis();
    if (!a?.ok) return `<div class="sheet-empty"><p>${esc(a?.message ?? 'Draw a frame first.')}</p><p>The calculation sheet fills in once the frame can be solved.</p></div>`;
    return buildFrameWorking(a)
      .sections.map(
        (s, i) =>
          `<section class="w-section" id="w-${s.id}"><h3 class="w-title"><span class="w-num">${i + 1}</span>${esc(s.title)}</h3>${blocksHtml(s.blocks)}${(s.cards ?? []).map(cardHtml).join('')}${blocksHtml(s.after ?? [])}</section>`,
      )
      .join('');
  }
  function workingView() {
    return `
      ${head(icons.sheet, 'Calculation sheet', () => esc(model().meta.title || 'Untitled frame'), false)}
      <div class="sheet">${out('sheet', sheetHtml)}</div>`;
  }

  // ───────── render / refresh ─────────

  function render() {
    const { selection, panelTab } = store.state;
    const f = model();
    const obj = !selection ? null : selection.kind === 'joint' ? M.jointById(f, selection.id) : selection.kind === 'member' ? M.memberById(f, selection.id) : F.memberLoadById(f, selection.id);
    const selKey = obj ? `${selection.kind}:${obj.id}:${obj.type ?? ''}` : 'frame';
    const nextKey = panelTab === 'properties' ? `properties|${selKey}` : panelTab;
    if (nextKey !== key) {
      key = nextKey;
      fields = new Map();
      outputs = new Map();
      lastHtml = new Map();
      if (panelTab === 'working') body.innerHTML = workingView();
      else if (panelTab === 'results') body.innerHTML = resultsView();
      else if (!obj) body.innerHTML = frameView();
      else if (selection.kind === 'joint') body.innerHTML = jointView(obj.id);
      else if (selection.kind === 'member') body.innerHTML = memberView(obj.id);
      else body.innerHTML = mloadView(obj.id);
      if (selection?.kind === 'joint' && panelTab === 'properties') {
        fields.set('settle', {
          type: 'number',
          get: () => (F.supportAt(model(), obj.id)?.settle ?? 0) * 1000,
          set: (v) => commit('Edit settlement', (q) => (F.supportAt(q, obj.id).settle = v / 1000)),
        });
        fields.set('rotate', {
          type: 'number',
          get: () => F.supportAt(model(), obj.id)?.rotate ?? 0,
          set: (v) => commit('Edit support rotation', (q) => F.setSupport(q, obj.id, 'fixed', undefined, v)),
        });
      }
      root.scrollTop = 0;
    }
    for (const tab of tabsEl.querySelectorAll('[data-tab]')) tab.setAttribute('aria-selected', String(tab.dataset.tab === panelTab));
    const a = analysis();
    tabsEl.querySelector('.tab-dot').className = `tab-dot${a?.ok ? ' is-ok' : a && a.status !== 'empty' ? ' is-bad' : ''}`;
    if (appEl) appEl.dataset.panelTab = panelTab;
    refresh();
  }

  const formatValue = (f) => (f.type === 'number' ? fmtInput(f.get()) : (f.get() ?? ''));

  function refresh() {
    for (const el of root.querySelectorAll('[data-out]')) {
      const fn = outputs.get(el.dataset.out);
      if (!fn) continue;
      if (el.dataset.out === 'sheet') {
        const wait = SHEET_INTERVAL_MS - (performance.now() - lastSheet);
        if (wait > 0 && lastHtml.has('sheet')) {
          clearTimeout(sheetTimer);
          sheetTimer = setTimeout(refresh, wait + 5);
          continue;
        }
        lastSheet = performance.now();
      }
      const html = fn();
      if (lastHtml.get(el.dataset.out) !== html) {
        el.innerHTML = html;
        lastHtml.set(el.dataset.out, html);
      }
    }
    for (const input of root.querySelectorAll('[data-field]')) {
      const f = fields.get(input.dataset.field);
      if (!f || input === document.activeElement) continue;
      input.value = formatValue(f);
      input.classList.remove('is-invalid');
    }
    for (const box of root.querySelectorAll('[data-setting]')) box.checked = store.state.settings[box.dataset.setting] !== false;
  }

  function commitField(input) {
    const f = fields.get(input.dataset.field);
    if (!f) return;
    let value = input.value;
    if (f.type === 'number') {
      value = parseNumber(value);
      if (!Number.isFinite(value)) {
        input.classList.add('is-invalid');
        toast('Enter a number, for example 4.5, -10 or 200e6.', 'error');
        return;
      }
    } else value = value.trim();
    if (value === f.get()) return;
    if (f.set(value) === false) input.value = formatValue(f);
  }

  // ───────── events ─────────

  root.addEventListener('change', (e) => {
    const input = e.target.closest('[data-field]');
    if (input) return commitField(input);
    const setting = e.target.closest('[data-setting]');
    if (setting) store.set({ settings: { ...store.state.settings, [setting.dataset.setting]: setting.checked } });
  });
  root.addEventListener('keydown', (e) => {
    const input = e.target.closest('[data-field]');
    if (!input) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      commitField(input);
      input.select();
    } else if (e.key === 'Escape') {
      const f = fields.get(input.dataset.field);
      if (f) input.value = formatValue(f);
      input.classList.remove('is-invalid');
    }
  });
  root.addEventListener('input', (e) => e.target.classList?.remove('is-invalid'));
  root.addEventListener('focusout', () => requestAnimationFrame(refresh));

  tabsEl.addEventListener('click', (e) => {
    const tab = e.target.closest('[data-tab]');
    if (tab) actions.setPanelTab(tab.dataset.tab);
  });
  tabsEl.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const ids = TABS.map(([id]) => id);
    const i = ids.indexOf(store.state.panelTab);
    const next = ids[(i + (e.key === 'ArrowRight' ? 1 : ids.length - 1)) % ids.length];
    actions.setPanelTab(next);
    tabsEl.querySelector(`[data-tab="${next}"]`)?.focus();
  });

  body.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const sel = store.state.selection;
    switch (btn.dataset.action) {
      case 'open-working':
        return actions.setPanelTab('working');
      case 'deselect':
        return store.set({ selection: null });
      case 'delete':
        return actions.deleteSelection();
      case 'select':
        return store.set({ selection: { kind: btn.dataset.kind, id: btn.dataset.value }, panelTab: 'properties' });
      case 'diagram':
        return store.set({ settings: { ...store.state.settings, diagram: btn.dataset.value } });
      case 'support-type':
        if (sel?.kind === 'joint') commit('Change support', (f) => F.setSupport(f, sel.id, btn.dataset.value));
        return;
    }
  });

  return { render };
}
