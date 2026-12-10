// Design page: right-hand panel. Properties (the beam's section, materials,
// span, design forces and bar choices), Results (the reinforcement and every
// check) and Working (the BS 8110 calculation sheet).
//
// As on the other pages, a view is rebuilt only when the tab changes;
// otherwise inputs and outputs refresh in place.

import * as D from '../engine/rc-beam.js';
import { buildDesignWorking } from '../engine/rc-working.js';
import { fmt, fmtInput, parseNumber, esc } from '../core/format.js';
import { blocksHtml } from './math.js';
import { icons } from './icons.js';

const TABS = [
  ['properties', 'Properties'],
  ['results', 'Results'],
  ['working', 'Working'],
];
const SHEET_INTERVAL_MS = 180;

export function createDesignPanel({ root, store, toast, actions, result }) {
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
  const commit = (label, fn) => store.commit(label, fn);

  // ───────── template helpers ─────────

  /** A number field; `min`/`max` (and the engine's own checks) guard it. */
  function numberField(id, label, unit, { min = -Infinity, max = Infinity, hint, step } = {}) {
    fields.set(id, {
      type: 'number',
      get: () => model()[id],
      set: (v) => {
        if (v < min || v > max) {
          toast(`${label.replace(/<[^>]+>/g, '')}: use ${fmt(min)} to ${fmt(max)}${unit ? ` ${unit}` : ''}.`, 'error');
          return false;
        }
        commit(`Edit ${id}`, (m) => (m[id] = step ? Math.round(v / step) * step : v));
      },
    });
    if (hint) outputs.set(`${id}.hint`, hint);
    return `<label class="field"><span class="field-label">${label}</span><span class="field-input"><input type="text" inputmode="decimal" autocomplete="off" spellcheck="false" class="num${unit ? ' has-unit' : ''}" data-field="${id}">${unit ? `<span class="field-unit">${unit}</span>` : ''}</span>${hint ? `<span class="field-hint" data-out="${id}.hint"></span>` : ''}</label>`;
  }
  function selectField(id, label, options, { cls = '', parse = (v) => v } = {}) {
    fields.set(id, { type: 'select', get: () => String(model()[id]), set: (v) => commit(`Edit ${id}`, (m) => (m[id] = parse(v))) });
    return `<label class="field ${cls}"><span class="field-label">${label}</span><span class="field-input"><select data-field="${id}">${options.map(([v, text]) => `<option value="${v}">${esc(text)}</option>`).join('')}</select></span></label>`;
  }
  function out(id, fn, tag = 'div', cls = '') {
    outputs.set(id, fn);
    return `<${tag}${cls ? ` class="${cls}"` : ''} data-out="${id}"></${tag}>`;
  }
  const head = (icon, kind, titleOut) =>
    `<div class="panel-head"><span class="kind-icon">${icon}</span><div class="panel-head-text"><div class="panel-kind">${kind}</div>${out('title', titleOut, 'div', 'panel-title')}</div></div>`;
  const titleText = () => esc(model().meta.title || 'Untitled beam');
  const barOptions = (sizes) => [['auto', 'Auto'], ...sizes.map((s) => [String(s), `${D.barMark(model().fy)}${s}`])];
  const sizeOrAuto = (v) => (v === 'auto' ? 'auto' : Number(v));

  // ───────── properties ─────────

  function propertiesView() {
    return `
      ${head(icons.beam, 'RC beam · BS 8110', titleText)}
      <section class="section">
        <h3 class="section-title">Project</h3>
        <div class="field-grid">
          ${(() => {
            fields.set('title', { type: 'text', get: () => model().meta.title, set: (v) => commit('Rename', (m) => (m.meta.title = v || 'Untitled beam')) });
            return '<label class="field span-2"><span class="field-label">Title</span><span class="field-input"><input type="text" autocomplete="off" spellcheck="false" data-field="title"></span></label>';
          })()}
        </div>
      </section>
      <section class="section">
        <h3 class="section-title">Section</h3>
        <div class="field-grid">
          ${numberField('b', 'Width b', 'mm', { min: 100, max: 2000 })}
          ${numberField('h', 'Depth h', 'mm', { min: 150, max: 3000 })}
          ${numberField('cover', 'Cover c', 'mm', { min: 10, max: 100 })}
        </div>
        <p class="note">Nominal cover to the links.</p>
      </section>
      <section class="section">
        <h3 class="section-title">Materials</h3>
        <div class="field-grid">
          ${numberField('fcu', 'Concrete f<sub>cu</sub>', 'N/mm²', { min: 20, max: 60 })}
          ${numberField('agg', 'Aggregate', 'mm', { min: 5, max: 40 })}
          ${selectField('fy', 'Main bars f<sub>y</sub>', [['460', 'High yield, 460'], ['250', 'Mild steel, 250']], { parse: Number })}
          ${selectField('fyv', 'Links f<sub>yv</sub>', [['250', 'Mild steel, 250'], ['460', 'High yield, 460']], { parse: Number })}
          ${selectField('edition', 'Code', [['1997', 'BS 8110-1:1997 (0.95fy)'], ['1985', 'BS 8110:1985 (0.87fy)']], { cls: 'span-2' })}
        </div>
      </section>
      <section class="section">
        <h3 class="section-title">Span</h3>
        <div class="field-grid">
          ${numberField('L', 'Span L', 'm', { min: 0.5, max: 30 })}
        </div>
        ${out('support', () => `<div class="segmented full" role="group" aria-label="Support" style="margin-top:10px">${Object.entries(D.SUPPORT_TYPES).map(([k, label]) => `<button type="button" data-action="support" data-value="${k}" aria-pressed="${model().support === k}">${label}</button>`).join('')}</div>`)}
        <p class="note">Sets the basic span/depth ratio for deflection (Table 3.9).</p>
      </section>
      <section class="section">
        <h3 class="section-title">Design forces (ultimate)</h3>
        <div class="field-grid">
          ${numberField('Msag', 'M at midspan', 'kN·m', { min: 0, max: 1e5, hint: () => (model().support === 'cantilever' ? 'not used (cantilever)' : 'sagging') })}
          ${numberField('Mhog', 'M over support', 'kN·m', { min: 0, max: 1e5, hint: () => 'hogging' })}
          ${numberField('V', 'V at support', 'kN', { min: 0, max: 1e5 })}
        </div>
        <p class="note">Factored loads, e.g. 1.4G<sub>k</sub> + 1.6Q<sub>k</sub>.</p>
        <div class="btn-row">
          <button class="btn btn-outline btn-sm" data-action="import" data-value="beam" title="Use the largest M and V from the beam on the Beams page">${icons.beam} From Beams</button>
          <button class="btn btn-outline btn-sm" data-action="import" data-value="frame" title="Use the largest M and V in the beams on the Slope-deflection page">${icons.frame} From Slope-deflection</button>
        </div>
        ${out('source', () => {
          const s = model().source;
          return s ? `<p class="note">Taken from ${s.page === 'frame' ? 'Slope-deflection' : 'Beams'}: “${esc(s.title)}”.</p>` : '';
        })}
      </section>
      <section class="section">
        <h3 class="section-title">Bars</h3>
        <div class="field-grid">
          ${selectField('bar', 'Bottom bars', barOptions(D.MAIN_BARS), { parse: sizeOrAuto })}
          ${selectField('topBar', 'Top bars (support)', barOptions(D.MAIN_BARS), { parse: sizeOrAuto })}
          ${selectField('link', 'Links', D.LINK_SIZES.map((s) => [String(s), `${s} mm`]), { parse: Number })}
          ${numberField('legs', 'Link legs', '', { min: 2, max: 8, step: 1 })}
        </div>
        <p class="note">Auto picks the lightest bars that fit in one layer and pass the checks.</p>
      </section>`;
  }

  // ───────── results ─────────

  function statusHtml(r) {
    if (!r.ok) return `<div class="det det--danger"><span class="badge badge--danger">Can't design</span><p>${esc(r.message)}</p></div>`;
    const failed = r.checks.filter((c) => !c.ok);
    if (!failed.length) return '<div class="det"><span class="badge badge--success">Adequate</span><p>Every check passes.</p></div>';
    return `<div class="det det--danger"><span class="badge badge--danger">Not adequate</span><p>Fails: ${esc(failed.map((c) => c.label.toLowerCase()).join(', '))}.</p></div>`;
  }

  function scheduleHtml(r) {
    const rows = [];
    for (const s of r.sections) {
      const at = s.id === 'mid' ? 'midspan' : 'support';
      for (const [face, bars] of [
        ['Bottom', s.bottom],
        ['Top', s.top],
      ]) {
        const note = bars.nominal ? ' <span class="muted">nominal</span>' : bars.continued ? ' <span class="muted">from midspan</span>' : '';
        const tension = s.tension === face.toLowerCase();
        rows.push(`<tr><td>${face}, ${at}</td><td class="${tension ? 'is-tension' : ''}"><b>${D.barsText(bars, r.mark)}</b>${note}</td><td class="r num">${fmt(bars.n * D.barArea(bars.phi), 0)}</td></tr>`);
      }
    }
    rows.push(`<tr><td>Links</td><td><b>${r.links.mark}${r.links.phi} @ ${r.links.sv}</b> <span class="muted">${r.links.legs} legs</span></td><td></td></tr>`);
    return `<table class="rtable"><thead><tr><th>Where</th><th>Bars</th><th class="r">mm²</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
  }

  function checksHtml(r) {
    return `<table class="rtable checks"><tbody>${r.checks
      .map((c) => `<tr><td>${esc(c.label)}</td><td class="muted">${esc(c.text)}</td><td class="c">${c.ok ? `<span class="ok-mark">${icons.check}</span>` : `<span class="bad-mark">${icons.x}</span>`}</td></tr>`)
      .join('')}</tbody></table>`;
  }

  function resultsView() {
    return `
      ${head(icons.results, 'Results', titleText)}
      <section class="section">${out('status', () => statusHtml(result()))}</section>
      ${out('solved', () => {
        const r = result();
        if (!r.ok) return '';
        return `<section class="section"><h3 class="section-title">Reinforcement</h3>${scheduleHtml(r)}</section>
          <section class="section"><h3 class="section-title">Checks</h3>${checksHtml(r)}</section>`;
      })}
      <section class="section">
        <button class="btn btn-primary btn-sm btn-block" data-action="open-working">${icons.sheet} Show the full working</button>
      </section>`;
  }

  // ───────── working ─────────

  function sheetHtml() {
    const r = result();
    if (!r.ok) return `<div class="sheet-empty"><p>${esc(r.message)}</p><p>The calculation sheet fills in once the beam can be designed.</p></div>`;
    return buildDesignWorking(r)
      .sections.map((s, i) => `<section class="w-section" id="w-${s.id}"><h3 class="w-title"><span class="w-num">${i + 1}</span>${esc(s.title)}</h3>${blocksHtml(s.blocks)}</section>`)
      .join('');
  }
  function workingView() {
    return `
      ${head(icons.sheet, 'Calculation sheet', titleText)}
      <div class="sheet">${out('sheet', sheetHtml)}</div>`;
  }

  // ───────── render / refresh ─────────

  function render() {
    const { panelTab } = store.state;
    if (panelTab !== key) {
      key = panelTab;
      fields = new Map();
      outputs = new Map();
      lastHtml = new Map();
      body.innerHTML = panelTab === 'working' ? workingView() : panelTab === 'results' ? resultsView() : propertiesView();
      root.scrollTop = 0;
    }
    for (const tab of tabsEl.querySelectorAll('[data-tab]')) tab.setAttribute('aria-selected', String(tab.dataset.tab === panelTab));
    const r = result();
    tabsEl.querySelector('.tab-dot').className = `tab-dot${r.ok && r.design ? ' is-ok' : ' is-bad'}`;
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
  }

  function commitField(input) {
    const f = fields.get(input.dataset.field);
    if (!f) return;
    let value = input.value;
    if (f.type === 'number') {
      value = parseNumber(value);
      if (!Number.isFinite(value)) {
        input.classList.add('is-invalid');
        toast('Enter a number, for example 300 or 4.5.', 'error');
        return;
      }
    } else if (f.type === 'text') value = value.trim();
    if (String(value) === String(f.get())) return;
    if (f.set(value) === false) input.value = formatValue(f);
  }

  // ───────── events ─────────

  root.addEventListener('change', (e) => {
    const input = e.target.closest('[data-field]');
    if (input) commitField(input);
  });
  root.addEventListener('keydown', (e) => {
    const input = e.target.closest('input[data-field]');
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
    switch (btn.dataset.action) {
      case 'open-working':
        return actions.setPanelTab('working');
      case 'support':
        if (model().support !== btn.dataset.value) commit('Change support', (m) => (m.support = btn.dataset.value));
        return;
      case 'import':
        return actions.importForces(btn.dataset.value);
    }
  });

  return { render };
}
