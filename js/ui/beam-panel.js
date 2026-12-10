// Beam page: right-hand panel. Properties (the beam, or the selected support
// or load), Results (reactions and extremes) and Working (the full sheet).
//
// As on the truss page, a view is rebuilt only when the selection or tab
// changes; otherwise inputs and outputs refresh in place.

import * as B from '../engine/beam.js';
import { buildBeamWorking } from '../engine/beam-working.js';
import { fmt, fmtFixed, fmtInput, parseNumber, esc } from '../core/format.js';
import { tex, rich, blocksHtml } from './math.js';
import { icons, supportGlyphs } from './icons.js';
import { MOD, SHIFT_MOD } from '../core/platform.js';

const TABS = [
  ['properties', 'Properties'],
  ['results', 'Results'],
  ['working', 'Working'],
];
const SUPPORTS = [
  ['pin', 'Pin'],
  ['roller', 'Roller'],
  ['fixed', 'Fixed'],
];
const SUPPORT_NOTES = {
  pin: 'Stops movement both ways; free to rotate. Reactions: H, V.',
  roller: 'Stops vertical movement only. Reaction: V.',
  fixed: 'Stops movement and rotation. Reactions: H, V, M.',
};
const SHEET_INTERVAL_MS = 180;

/** "10 kN at C", "4 kN/m over A–B", "15 kN·m ↻ at C". */
export function describeLoad(b, l) {
  const at = (x) => B.keyPoints(b).find((p) => Math.abs(p.x - x) < 1e-6)?.label ?? `${fmt(x)} m`;
  if (l.type === 'point') return `${fmt(Math.abs(l.P))} kN ${l.P >= 0 ? '↓' : '↑'} at ${at(l.x)}`;
  if (l.type === 'moment') return `${fmt(Math.abs(l.M))} kN·m ${l.M >= 0 ? '↻' : '↺'} at ${at(l.x)}`;
  const w = Math.abs(l.w1 - l.w2) < 1e-9 ? `${fmt(l.w1)} kN/m` : `${fmt(l.w1)}→${fmt(l.w2)} kN/m`;
  return `${w} over ${at(l.x1)}–${at(l.x2)}`;
}
const supportName = (b, s) => `${SUPPORTS.find(([t]) => t === s.type)[1]} at ${B.keyPoints(b).find((p) => Math.abs(p.x - s.x) < 1e-6)?.label ?? '?'}`;

export function createBeamPanel({ root, store, toast, actions, analysis }) {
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
  const beam = () => store.state.model;

  function commit(label, fn) {
    try {
      store.commit(label, fn);
      return true;
    } catch (err) {
      if (err instanceof B.BeamError) {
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

  /** x along the beam: must stay on it. */
  const position = (label, apply) => (v) => {
    if (v < 0 || v > beam().L + 1e-9) {
      toast(`Keep it on the beam: 0 to ${fmt(beam().L)} m.`, 'error');
      return false;
    }
    return commit(label, (b) => apply(b, v));
  };

  // ───────── properties ─────────

  function beamView() {
    return `
      ${head(icons.beam, 'Beam', () => esc(beam().meta.title || 'Untitled beam'), false)}
      <section class="section">
        <h3 class="section-title">Project</h3>
        <div class="field-grid">
          ${textField('title', 'Title', { cls: 'span-2', get: () => beam().meta.title, set: (v) => commit('Rename beam', (b) => (b.meta.title = v || 'Untitled beam')) })}
        </div>
      </section>
      <section class="section">
        <h3 class="section-title">Span and section</h3>
        <div class="field-grid">
          ${numberField('L', 'Span L', 'm', {
            get: () => beam().L,
            set: (v) => (v > 0 ? commit('Change span', (b) => B.setLength(b, v)) && (actions.fit(), true) : (toast('The span must be above zero.', 'error'), false)),
          })}
          <div></div>
          ${numberField('E', 'E', 'kN/m²', {
            get: () => beam().E,
            set: (v) => (v > 0 ? commit('Edit E', (b) => (b.E = v)) : (toast('E must be above zero.', 'error'), false)),
            hint: () => `= ${fmt(beam().E / 1e6)} GPa`,
          })}
          ${numberField('I', 'I', 'm⁴', {
            get: () => beam().I,
            set: (v) => (v > 0 ? commit('Edit I', (b) => (b.I = v)) : (toast('I must be above zero.', 'error'), false)),
            hint: () => `= ${fmt(beam().I * 1e6, 3)} × 10⁶ mm⁴`,
          })}
        </div>
        ${out('ei', () => `<dl class="kv" style="margin-top:8px"><dt>Flexural stiffness EI</dt><dd>${fmt(B.beamEI(beam()), 1)} kN·m²</dd></dl>`)}
        <p class="note">EI only changes the deflection.</p>
      </section>
      <section class="section">
        <h3 class="section-title">Determinacy</h3>
        ${out('det', () => determinacyHtml(B.beamDeterminacy(beam())))}
      </section>
      <section class="section">
        <h3 class="section-title">Supports</h3>
        ${out('supports', () => {
          const b = beam();
          if (!b.supports.length) return '<span class="muted">None yet. Pick the Support tool (S) and click on the beam.</span>';
          return `<div class="chips">${[...b.supports]
            .sort((p, q) => p.x - q.x)
            .map((s) => `<button class="chip" data-action="select" data-kind="support" data-value="${s.id}">${esc(supportName(b, s))}</button>`)
            .join('')}</div>`;
        })}
      </section>
      <section class="section">
        <h3 class="section-title">Loads</h3>
        ${out('loads', () => {
          const b = beam();
          if (!b.loads.length) return '<span class="muted">None yet. Use P, U or M to add a point load, a distributed load or a moment.</span>';
          return `<div class="chips">${b.loads.map((l) => `<button class="chip" data-action="select" data-kind="load" data-value="${l.id}">${esc(describeLoad(b, l))}</button>`).join('')}</div>`;
        })}
      </section>
      <section class="section">
        <h3 class="section-title">Display</h3>
        <label class="check"><input type="checkbox" data-setting="dims"> Dimensions (m)</label>
      </section>
      <section class="section">
        <h3 class="section-title">Shortcuts</h3>
        <div class="shortcuts">
          <span>Select · Support</span><span><kbd>V</kbd> <kbd>S</kbd></span>
          <span>Point · Distributed · Moment</span><span><kbd>P</kbd> <kbd>U</kbd> <kbd>M</kbd></span>
          <span>Delete</span><span><kbd>E</kbd></span>
          <span>Show / hide results</span><span><kbd>R</kbd></span>
          <span>Pan</span><span><kbd>Space</kbd> + drag</span>
          <span>Fit to view</span><span><kbd>F</kbd></span>
          <span>Snap to grid</span><span><kbd>G</kbd></span>
          <span>Undo · Redo</span><span><kbd>${MOD}Z</kbd> <kbd>${SHIFT_MOD}Z</kbd></span>
        </div>
      </section>`;
  }

  function supportView(id) {
    const s = () => B.itemById(beam(), id);
    return `
      ${head(icons.support, 'Support', () => esc(supportName(beam(), s())))}
      <section class="section">
        <h3 class="section-title">Position</h3>
        <div class="field-grid">
          ${numberField('x', 'x from the left end', 'm', {
            get: () => s().x,
            set: position('Move support', (b, v) => {
              if (b.supports.some((q) => q.id !== id && Math.abs(q.x - v) < 1e-6)) throw new B.BeamError(`There is already a support at ${fmt(v)} m.`);
              B.itemById(b, id).x = v;
            }),
          })}
        </div>
      </section>
      <section class="section">
        <h3 class="section-title">Type</h3>
        ${out('type', () => `<div class="segmented full" role="group" aria-label="Support type">${SUPPORTS.map(([t, label]) => `<button type="button" data-action="support-type" data-value="${t}" aria-pressed="${s().type === t}">${supportGlyphs[t]}${label}</button>`).join('')}</div>`)}
        ${out('type.note', () => SUPPORT_NOTES[s().type], 'p', 'note')}
      </section>
      <section class="section">
        <button class="btn btn-danger btn-sm btn-block" data-action="delete">${icons.delete} Delete support</button>
      </section>`;
  }

  function loadView(id) {
    const l = () => B.itemById(beam(), id);
    const kind = { point: 'Point load', udl: 'Distributed load', moment: 'Moment' }[l().type];
    let fieldsHtml = '';
    if (l().type === 'point') {
      fieldsHtml = `
        ${numberField('x', 'x', 'm', { get: () => l().x, set: position('Move load', (b, v) => (B.itemById(b, id).x = v)) })}
        ${numberField('P', 'P', 'kN', { get: () => l().P, set: (v) => commit('Edit load', (b) => (B.itemById(b, id).P = v)) })}`;
    } else if (l().type === 'moment') {
      fieldsHtml = `
        ${numberField('x', 'x', 'm', { get: () => l().x, set: position('Move moment', (b, v) => (B.itemById(b, id).x = v)) })}
        ${numberField('M', 'M', 'kN·m', { get: () => l().M, set: (v) => commit('Edit moment', (b) => (B.itemById(b, id).M = v)) })}`;
    } else {
      const ends = (which) => (b, v) => {
        const it = B.itemById(b, id);
        const [x1, x2] = which === 1 ? [v, it.x2] : [it.x1, v];
        if (Math.abs(x2 - x1) < 1e-6) throw new B.BeamError('A distributed load needs a length.');
        [it.x1, it.x2] = [Math.min(x1, x2), Math.max(x1, x2)];
      };
      fieldsHtml = `
        ${numberField('x1', 'Starts at x₁', 'm', { get: () => l().x1, set: position('Move load', ends(1)) })}
        ${numberField('x2', 'Ends at x₂', 'm', { get: () => l().x2, set: position('Move load', ends(2)) })}
        ${numberField('w1', 'w at x₁', 'kN/m', { get: () => l().w1, set: (v) => commit('Edit load', (b) => (B.itemById(b, id).w1 = v)) })}
        ${numberField('w2', 'w at x₂', 'kN/m', { get: () => l().w2, set: (v) => commit('Edit load', (b) => (B.itemById(b, id).w2 = v)) })}`;
    }
    const note = { point: '+P acts downward.', moment: '+M turns clockwise.', udl: '+w acts downward. Equal ends give a uniform load; different ends a linearly varying one.' }[l().type];
    return `
      ${head(l().type === 'udl' ? icons.udl : l().type === 'moment' ? icons.moment : icons.load, kind, () => esc(describeLoad(beam(), l())))}
      <section class="section">
        <h3 class="section-title">Value and position</h3>
        <div class="field-grid">${fieldsHtml}</div>
        <p class="note">${note}</p>
        ${
          l().type === 'udl'
            ? out('resultant', () => {
                const { W, xbar } = B.resultant(l());
                return `<dl class="kv" style="margin-top:8px"><dt>Length</dt><dd>${fmt(l().x2 - l().x1)} m</dd><dt>Resultant W (area)</dt><dd>${fmt(W)} kN</dd><dt>Acts at x̄ (centroid)</dt><dd>${fmt(xbar)} m</dd></dl>`;
              })
            : ''
        }
      </section>
      <section class="section">
        <button class="btn btn-danger btn-sm btn-block" data-action="delete">${icons.delete} Delete load</button>
      </section>`;
  }

  function determinacyHtml(d) {
    const badge = {
      determinate: ['success', 'Statically determinate'],
      indeterminate: ['warning', `Indeterminate (degree ${d.degree})`],
      unstable: ['danger', 'Unstable'],
    }[d.status];
    return `<div class="det">
      <div class="det-row"><span>Reactions r</span><span>${d.r}</span></div>
      <div class="det-row"><span>Equations</span><span>3</span></div>
      <span class="badge badge--${badge[0]}">${badge[1]}</span>
      <p>${esc(d.message)}</p>
    </div>`;
  }

  // ───────── results ─────────

  function statusHtml(a) {
    if (!a?.ok) return `<div class="det det--danger"><span class="badge badge--danger">Can't solve</span><p>${esc(a?.message ?? 'Draw a beam first.')}</p></div>`;
    const det = a.status === 'determinate';
    return `<div class="det"><span class="badge badge--${det ? 'success' : 'warning'}">${det ? 'Solved · statically determinate' : `Solved · indeterminate (degree ${a.determinacy.degree})`}</span><p>${
      det ? 'Reactions from ΣFy = 0 and ΣM = 0, then V and M by cutting each segment.' : 'Statics alone is not enough: the reactions come from the stiffness method, then V and M by cutting each segment.'
    }</p></div>`;
  }

  function reactionsHtml(a) {
    const rows = a.reactions
      .filter((r) => r.kind !== 'H')
      .map((r) => {
        const sym = tex(`${r.kind}_{\\mathrm{${r.label}}}`);
        const unit = r.kind === 'M' ? 'kN·m' : 'kN';
        const acts = r.kind === 'M' ? (Math.abs(r.value) < 1e-9 ? '–' : r.value > 0 ? '↻' : '↺') : Math.abs(r.value) < 1e-9 ? '–' : r.value > 0 ? '↑' : '↓';
        return `<tr data-action="select" data-kind="support" data-value="${r.support.id}"><td>${sym}</td><td class="r num">${fmtFixed(Math.abs(r.value), 2)} ${unit}</td><td class="c arrow">${acts}</td></tr>`;
      })
      .join('');
    return `<table class="rtable"><thead><tr><th>Reaction</th><th class="r">Value</th><th class="c">Acts</th></tr></thead><tbody>${rows}</tbody></table><p class="note">No horizontal loads, so every H = 0.</p>`;
  }

  function extremesHtml(a) {
    const e = a.extremes;
    const row = (q, v, unit, x) => `<tr><td>${q}</td><td class="r num">${v === null ? '–' : `${fmtFixed(v, 2)} ${unit}`}</td><td class="r num">${v === null ? '' : fmt(x, 3)}</td></tr>`;
    const cf = e.contraflexure.length ? e.contraflexure.map((x) => `${fmt(x, 3)} m`).join(', ') : 'none';
    return `<table class="rtable"><thead><tr><th>Quantity</th><th class="r">Value</th><th class="r">at x (m)</th></tr></thead><tbody>
      ${row('|V| max', Math.abs(e.Vabs.V), 'kN', e.Vabs.x)}
      ${row('M max (sagging)', e.Mmax.M > 1e-9 ? e.Mmax.M : null, 'kN·m', e.Mmax.x)}
      ${row('M min (hogging)', e.Mmin.M < -1e-9 ? e.Mmin.M : null, 'kN·m', e.Mmin.x)}
      ${row('Deflection max', e.deflection.v * 1000, 'mm', e.deflection.x)}
    </tbody></table><p class="note">Contraflexure (M = 0): ${cf}.</p>`;
  }

  function resultsView() {
    return `
      ${head(icons.results, 'Results', () => esc(beam().meta.title || 'Untitled beam'), false)}
      <section class="section">${out('status', () => statusHtml(analysis()))}</section>
      ${out('solved', () => {
        const a = analysis();
        if (!a?.ok) return '';
        return `<section class="section"><h3 class="section-title">Support reactions</h3>${reactionsHtml(a)}</section>
          <section class="section"><h3 class="section-title">Extremes</h3>${extremesHtml(a)}</section>`;
      })}
      <section class="section">
        <h3 class="section-title">Diagrams on the canvas</h3>
        <label class="check"><input type="checkbox" data-setting="sfd"> Shear force (SFD)</label>
        <label class="check"><input type="checkbox" data-setting="bmd"> Bending moment (BMD)</label>
        <label class="check"><input type="checkbox" data-setting="deflected"> Deflection</label>
        <p class="note">BMD drawn on the tension side: sagging below the line.</p>
        <button class="btn btn-primary btn-sm btn-block" data-action="open-working" style="margin-top:12px">${icons.sheet} Show the full working</button>
      </section>`;
  }

  // ───────── working ─────────

  function cardHtml(c) {
    return `<article class="w-card"><div class="w-card-head"><b>${esc(c.title)}</b><span>${rich(c.subtitle)}</span></div><div class="w-card-body">${blocksHtml(c.blocks)}</div></article>`;
  }
  function sheetHtml() {
    const a = analysis();
    if (!a?.ok) return `<div class="sheet-empty"><p>${esc(a?.message ?? 'Draw a beam first.')}</p><p>The calculation sheet fills in once the beam can be solved.</p></div>`;
    return buildBeamWorking(a)
      .sections.map(
        (s, i) =>
          `<section class="w-section" id="w-${s.id}"><h3 class="w-title"><span class="w-num">${i + 1}</span>${esc(s.title)}</h3>${blocksHtml(s.blocks)}${(s.cards ?? []).map(cardHtml).join('')}</section>`,
      )
      .join('');
  }
  function workingView() {
    return `
      ${head(icons.sheet, 'Calculation sheet', () => esc(beam().meta.title || 'Untitled beam'), false)}
      <div class="sheet">${out('sheet', sheetHtml)}</div>`;
  }

  // ───────── render / refresh ─────────

  function render() {
    const { selection, panelTab } = store.state;
    const obj = selection ? B.itemById(beam(), selection.id) : null;
    const selKey = obj ? `${selection.kind}:${obj.id}:${obj.type in B.BEAM_SUPPORTS ? 'support' : obj.type}` : 'beam';
    const nextKey = panelTab === 'properties' ? `properties|${selKey}` : panelTab;
    if (nextKey !== key) {
      key = nextKey;
      fields = new Map();
      outputs = new Map();
      lastHtml = new Map();
      if (panelTab === 'working') body.innerHTML = workingView();
      else if (panelTab === 'results') body.innerHTML = resultsView();
      else body.innerHTML = !obj ? beamView() : selection.kind === 'support' ? supportView(obj.id) : loadView(obj.id);
      root.scrollTop = 0;
    }
    for (const tab of tabsEl.querySelectorAll('[data-tab]')) tab.setAttribute('aria-selected', String(tab.dataset.tab === panelTab));
    const a = analysis();
    tabsEl.querySelector('.tab-dot').className = `tab-dot${a?.ok ? ' is-ok' : a ? ' is-bad' : ''}`;
    if (appEl) appEl.dataset.panelTab = panelTab;
    refresh();
  }

  const formatValue = (f) => (f.type === 'number' ? fmtInput(f.get()) : (f.get() ?? ''));

  function refresh() {
    for (const input of root.querySelectorAll('[data-field]')) {
      const f = fields.get(input.dataset.field);
      if (!f || input === document.activeElement) continue;
      input.value = formatValue(f);
      input.classList.remove('is-invalid');
    }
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
      case 'support-type':
        if (sel) commit('Change support', (b) => (B.itemById(b, sel.id).type = btn.dataset.value));
        return;
    }
  });

  return { render };
}
