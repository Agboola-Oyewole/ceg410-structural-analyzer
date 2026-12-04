// Right-hand properties panel: model overview, or the selected joint / member.
//
// The panel is rebuilt only when the selection changes. On other updates the
// existing inputs are refreshed in place, so typing and Tab order aren't interrupted.

import * as M from '../engine/model.js';
import { fmt, fmtFixed, fmtInput, parseNumber, esc } from '../core/format.js';
import { icons, supportGlyphs } from './icons.js';
import { MOD, SHIFT_MOD } from '../core/platform.js';
import * as R from './results.js';

const SUPPORT_CHOICES = [
  ['none', 'None'],
  ['pin', 'Pin'],
  ['roller', 'Roller'],
  ['rollerX', 'Wall'],
];

const TABS = [
  ['properties', 'Properties'],
  ['results', 'Results'],
  ['working', 'Working'],
];

// The calculation sheet is the heaviest output; while dragging it redraws at most this often.
const SHEET_INTERVAL_MS = 180;

export function createPanel({ root, store, toast, actions, results }) {
  let key = null;
  let fields = new Map();
  let outputs = new Map();
  let lastHtml = new Map();
  let lastSheet = 0;
  let sheetTimer = 0;
  let lastSelKey = null;

  root.innerHTML = `<div class="panel-tabs" role="tablist" aria-label="Panel view">${TABS.map(
    ([id, label]) => `<button type="button" role="tab" class="panel-tab" data-tab="${id}" aria-selected="false">${label}${id === 'results' ? '<span class="tab-dot"></span>' : ''}</button>`,
  ).join('')}</div><div class="panel-body"></div>`;
  const tabsEl = root.querySelector('.panel-tabs');
  const body = root.querySelector('.panel-body');
  const appEl = root.closest('.app');

  const model = () => store.state.model;
  const analysis = () => results.analysis();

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

  // ───────── views ─────────

  function modelView() {
    const d = () => M.trussDeterminacy(model());
    return `
      ${head(icons.structure, 'Structure', () => esc(model().meta.title || 'Untitled'), false)}
      <section class="section">
        <h3 class="section-title">Project</h3>
        <div class="field-grid">
          ${textField('title', 'Title', {
            cls: 'span-2',
            get: () => model().meta.title,
            set: (v) => commit('Rename structure', (m) => (m.meta.title = v || 'Untitled truss')),
          })}
        </div>
      </section>
      <section class="section">
        <h3 class="section-title">Summary</h3>
        ${out('stats', () => {
          const x = d();
          const loads = model().loads.length;
          return `<div class="stats">${[
            [x.j, 'Joints (j)'],
            [x.m, 'Members (m)'],
            [x.r, 'Reactions (r)'],
            [loads, 'Loads'],
          ]
            .map(([n, l]) => `<div class="stat"><b>${n}</b><span>${l}</span></div>`)
            .join('')}</div>`;
        })}
      </section>
      <section class="section">
        <h3 class="section-title">Determinacy</h3>
        ${out('det', () => determinacyHtml(d()))}
      </section>
      <section class="section">
        <h3 class="section-title">Default section <span class="muted" style="text-transform:none;letter-spacing:0;font-weight:400">for new members</span></h3>
        <div class="field-grid">
          ${numberField('defE', 'E', 'kN/m²', {
            get: () => model().defaults.E,
            set: (v) => (v > 0 ? commit('Edit default E', (m) => (m.defaults.E = v)) : (toast('E must be greater than zero.', 'error'), false)),
            hint: () => `= ${fmt(model().defaults.E / 1e6)} GPa`,
          })}
          ${numberField('defA', 'A', 'm²', {
            get: () => model().defaults.A,
            set: (v) => (v > 0 ? commit('Edit default A', (m) => (m.defaults.A = v)) : (toast('A must be greater than zero.', 'error'), false)),
            hint: () => `= ${fmt(model().defaults.A * 1e6, 1)} mm²`,
          })}
        </div>
        <button class="btn btn-outline btn-sm btn-block" style="margin-top:10px" data-action="apply-defaults">Apply to all members</button>
      </section>
      <section class="section">
        <h3 class="section-title">Display</h3>
        <label class="check"><input type="checkbox" data-setting="jointLabels"> Joint labels</label>
        <label class="check"><input type="checkbox" data-setting="memberLabels"> Member labels</label>
        <label class="check"><input type="checkbox" data-setting="memberLengths"> Lengths (m)</label>
        <label class="check"><input type="checkbox" data-setting="angles"> Angles (°)</label>
      </section>
      <section class="section">
        <h3 class="section-title">Shortcuts</h3>
        <div class="shortcuts">
          <span>Select · Joint · Member</span><span><kbd>V</kbd> <kbd>J</kbd> <kbd>M</kbd></span>
          <span>Support · Load · Delete</span><span><kbd>S</kbd> <kbd>L</kbd> <kbd>E</kbd></span>
          <span>Section cut</span><span><kbd>C</kbd></span>
          <span>Show / hide results</span><span><kbd>R</kbd></span>
          <span>Pan</span><span><kbd>Space</kbd> + drag</span>
          <span>Fit to view</span><span><kbd>F</kbd></span>
          <span>Snap to grid</span><span><kbd>G</kbd></span>
          <span>Undo · Redo</span><span><kbd>${MOD}Z</kbd> <kbd>${SHIFT_MOD}Z</kbd></span>
          <span>Finish member chain</span><span><kbd>Esc</kbd></span>
        </div>
      </section>`;
  }

  function jointView(id) {
    const j = () => M.jointById(model(), id);
    const load = () => M.loadAt(model(), id);
    return `
      ${head(icons.joint, 'Joint', () => esc(j().label))}
      <section class="section">
        <h3 class="section-title">Position</h3>
        <div class="field-grid">
          ${textField('label', 'Label', { get: () => j().label, set: (v) => commit('Rename joint', (m) => M.renameJoint(m, id, v)) })}
          <div></div>
          ${numberField('x', 'x', 'm', { get: () => j().x, set: (v) => commit('Move joint', (m) => M.moveJoint(m, id, v, M.jointById(m, id).y)) })}
          ${numberField('y', 'y', 'm', { get: () => j().y, set: (v) => commit('Move joint', (m) => M.moveJoint(m, id, M.jointById(m, id).x, v)) })}
        </div>
      </section>
      <section class="section">
        <h3 class="section-title">Support</h3>
        ${out('support', () => {
          const type = M.supportAt(model(), id)?.type ?? 'none';
          return `<div class="segmented full" role="group" aria-label="Support type">${SUPPORT_CHOICES.map(
            ([value, label]) => `<button type="button" data-action="support" data-value="${value}" aria-pressed="${type === value}" title="${value === 'none' ? 'No support' : M.SUPPORT_TYPES[value].label}">${supportGlyphs[value]}${label}</button>`,
          ).join('')}</div>`;
        })}
        ${out(
          'support.note',
          () => {
            const s = M.supportAt(model(), id);
            return s ? `${M.SUPPORT_TYPES[s.type].description}. Reactions: ${M.SUPPORT_TYPES[s.type].reactions.join(', ')}.` : 'Free joint: no reactions.';
          },
          'p',
          'note',
        )}
      </section>
      <section class="section">
        <h3 class="section-title">Point load</h3>
        <div class="field-grid">
          ${numberField('Fx', 'Fx', 'kN', { get: () => load()?.Fx ?? 0, set: (v) => commit('Edit load', (m) => M.setLoad(m, id, v, M.loadAt(m, id)?.Fy ?? 0)) })}
          ${numberField('Fy', 'Fy', 'kN', { get: () => load()?.Fy ?? 0, set: (v) => commit('Edit load', (m) => M.setLoad(m, id, M.loadAt(m, id)?.Fx ?? 0, v)) })}
        </div>
        <p class="note">+Fx acts to the right, +Fy acts upward. A downward load is negative.</p>
      </section>
      <section class="section">
        <h3 class="section-title">Connected members</h3>
        ${out('members', () => {
          const list = M.membersAtJoint(model(), id);
          if (!list.length) return '<span class="muted">None yet. Use the Member tool (M) to connect this joint.</span>';
          return `<div class="chips">${list.map((mem) => `<button class="chip" data-action="select-member" data-value="${mem.id}">${esc(M.memberLabel(model(), mem))}</button>`).join('')}</div>`;
        })}
      </section>
      <section class="section">
        <button class="btn btn-danger btn-sm btn-block" data-action="delete">${icons.delete} Delete joint</button>
      </section>`;
  }

  function memberView(id) {
    const mem = () => M.memberById(model(), id);
    const geo = () => M.memberGeometry(model(), mem());
    return `
      ${head(icons.member, 'Member', () => esc(M.memberLabel(model(), mem())))}
      <section class="section">
        <h3 class="section-title">Geometry</h3>
        ${out('geometry', () => {
          const g = geo();
          return `<dl class="kv">
            <dt>From</dt><dd>${esc(g.a.label)} (${fmt(g.a.x)}, ${fmt(g.a.y)})</dd>
            <dt>To</dt><dd>${esc(g.b.label)} (${fmt(g.b.x)}, ${fmt(g.b.y)})</dd>
            <dt>Length L</dt><dd>${fmtFixed(g.L, 3)} m</dd>
            <dt>Angle θ</dt><dd>${fmtFixed(g.angleDeg, 2)}°</dd>
            <dt>cos θ</dt><dd>${fmtFixed(g.c, 4)}</dd>
            <dt>sin θ</dt><dd>${fmtFixed(g.s, 4)}</dd>
          </dl>`;
        })}
        <p class="note">θ is measured anticlockwise from +x, going from the first joint to the second.</p>
      </section>
      <section class="section">
        <h3 class="section-title">Section</h3>
        <div class="field-grid">
          ${numberField('E', 'E', 'kN/m²', {
            get: () => mem().E,
            set: (v) => commit('Edit E', (m) => M.updateMember(m, id, { E: v })),
            hint: () => `= ${fmt(mem().E / 1e6)} GPa`,
          })}
          ${numberField('A', 'A', 'm²', {
            get: () => mem().A,
            set: (v) => commit('Edit A', (m) => M.updateMember(m, id, { A: v })),
            hint: () => `= ${fmt(mem().A * 1e6, 1)} mm²`,
          })}
        </div>
        ${out('ea', () => `<dl class="kv" style="margin-top:8px"><dt>Axial stiffness EA/L</dt><dd>${fmtInput(Number(((mem().E * mem().A) / geo().L).toPrecision(5)))} kN/m</dd></dl>`)}
      </section>
      <section class="section">
        <h3 class="section-title">Joints</h3>
        ${out('ends', () => {
          const g = geo();
          return `<div class="chips"><button class="chip" data-action="select-joint" data-value="${g.a.id}">${esc(g.a.label)}</button><button class="chip" data-action="select-joint" data-value="${g.b.id}">${esc(g.b.label)}</button></div>`;
        })}
      </section>
      <section class="section">
        <button class="btn btn-danger btn-sm btn-block" data-action="delete">${icons.delete} Delete member</button>
      </section>`;
  }

  // ───────── results views ─────────

  function resultsModelView() {
    return `
      ${head(icons.results, 'Results', () => esc(model().meta.title || 'Untitled'), false)}
      <section class="section">${out('status', () => R.statusHtml(analysis()))}</section>
      ${out('cut', () => {
        const sec = results.section();
        return sec ? `<section class="section section--cut"><h3 class="section-title">Method of sections</h3>${R.sectionHtml(sec, analysis())}</section>` : '';
      })}
      ${out('solved', () => {
        const a = analysis();
        if (!a?.ok) return '';
        return `<section class="section"><h3 class="section-title">Support reactions</h3>${R.reactionsHtml(a)}</section>
          <section class="section"><h3 class="section-title">Member forces</h3>${R.memberTableHtml(a)}</section>
          <section class="section"><h3 class="section-title">Extremes</h3>${R.extremesHtml(a)}</section>`;
      })}
      <section class="section">
        <h3 class="section-title">Display</h3>
        <label class="check"><input type="checkbox" data-setting="forceLabels"> Force values on members</label>
        <label class="check"><input type="checkbox" data-setting="deflected"> Deflected shape (exaggerated)</label>
        <button class="btn btn-primary btn-sm btn-block" data-action="open-working" style="margin-top:12px">${icons.sheet} Show the full working</button>
        <p class="note">Tip: pick the Section tool (C) and drag across the truss to try the method of sections.</p>
      </section>`;
  }

  function resultsJointView(id) {
    const j = () => M.jointById(model(), id);
    return `
      ${head(icons.joint, 'Joint · results', () => esc(j().label))}
      ${out('joint-results', () => {
        const a = analysis();
        if (!a?.ok) return `<section class="section">${R.statusHtml(a)}</section>`;
        return `<section class="section"><h3 class="section-title">Free-body diagram</h3>${R.fbdSvg(a, id)}<p class="note">Tension pulls away from the joint, compression pushes into it.</p></section>
          <section class="section"><h3 class="section-title">Equilibrium of the joint</h3>${R.jointEquationsHtml(a, id)}</section>
          <section class="section"><h3 class="section-title">Members at this joint</h3>${R.jointMembersHtml(a, id)}</section>
          <section class="section">${R.jointStepHtml(a, id)}</section>`;
      })}`;
  }

  function resultsMemberView(id) {
    const mem = () => M.memberById(model(), id);
    return `
      ${head(icons.member, 'Member · results', () => esc(M.memberLabel(model(), mem())))}
      ${out('member-results', () => {
        const a = analysis();
        if (!a?.ok) return `<section class="section">${R.statusHtml(a)}</section>`;
        const g = M.memberGeometry(model(), mem());
        return `<section class="section"><h3 class="section-title">Axial force</h3>${R.memberResultHtml(a, id)}</section>
          <section class="section"><h3 class="section-title">Joints</h3><div class="chips"><button class="chip" data-action="select-joint" data-value="${g.a.id}">${esc(g.a.label)}</button><button class="chip" data-action="select-joint" data-value="${g.b.id}">${esc(g.b.label)}</button></div></section>`;
      })}`;
  }

  function workingView() {
    return `
      ${head(icons.sheet, 'Calculation sheet', () => esc(model().meta.title || 'Untitled'), false)}
      <div class="sheet">${out('sheet', () => R.workingHtml(analysis(), results.section()))}</div>`;
  }

  function determinacyHtml(d) {
    if (d.status === 'empty') return `<div class="det"><span class="badge badge--neutral">No structure yet</span><p>${esc(d.message)}</p></div>`;
    const badge = {
      determinate: ['success', 'Statically determinate'],
      indeterminate: ['warning', `Indeterminate (degree ${d.degree})`],
      unstable: ['danger', 'Unstable'],
    }[d.status];
    return `<div class="det">
      <div class="det-row"><span>m + r</span><span>${d.m} + ${d.r} = ${d.lhs}</span></div>
      <div class="det-row"><span>2j</span><span>2 × ${d.j} = ${d.rhs}</span></div>
      <span class="badge badge--${badge[0]}">${badge[1]}</span>
      <p>${esc(d.message)}</p>
    </div>`;
  }

  // ───────── render / refresh ─────────

  function render() {
    const { selection, panelTab } = store.state;
    let obj = null;
    if (selection?.kind === 'joint') obj = M.jointById(model(), selection.id);
    else if (selection?.kind === 'member') obj = M.memberById(model(), selection.id);
    const selKey = obj ? `${selection.kind}:${obj.id}` : 'model';
    const nextKey = panelTab === 'working' ? 'working' : `${panelTab}|${selKey}`;

    if (nextKey !== key) {
      key = nextKey;
      fields = new Map();
      outputs = new Map();
      lastHtml = new Map();
      if (panelTab === 'working') body.innerHTML = workingView();
      else if (panelTab === 'results') body.innerHTML = !obj ? resultsModelView() : selection.kind === 'joint' ? resultsJointView(obj.id) : resultsMemberView(obj.id);
      else body.innerHTML = !obj ? modelView() : selection.kind === 'joint' ? jointView(obj.id) : memberView(obj.id);
      root.scrollTop = 0;
    }

    for (const tab of tabsEl.querySelectorAll('[data-tab]')) tab.setAttribute('aria-selected', String(tab.dataset.tab === panelTab));
    const a = analysis();
    tabsEl.querySelector('.tab-dot').className = `tab-dot${a?.ok ? ' is-ok' : a && a.status !== 'empty' ? ' is-bad' : ''}`;
    if (appEl) appEl.dataset.panelTab = panelTab;

    refresh();

    if (panelTab === 'working') {
      const current = selection?.kind === 'joint' ? selection.id : null;
      let currentCard = null;
      for (const card of body.querySelectorAll('.w-card[data-joint]')) {
        const on = card.dataset.joint === current;
        card.classList.toggle('is-current', on);
        if (on) currentCard = card;
      }
      if (selKey !== lastSelKey && currentCard) scrollIntoPanel(currentCard);
    }
    lastSelKey = selKey;
  }

  /** Scroll only the panel (scrollIntoView would also shift the whole page). */
  function scrollIntoPanel(el) {
    const box = el.getBoundingClientRect();
    const view = root.getBoundingClientRect();
    const top = view.top + 96; // below the sticky tabs and header
    if (box.top < top || box.top > view.bottom - 80) root.scrollBy({ top: box.top - top, behavior: 'smooth' });
  }

  function formatValue(field) {
    const v = field.get();
    return field.type === 'number' ? fmtInput(v) : (v ?? '');
  }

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
    for (const box of root.querySelectorAll('[data-setting]')) {
      box.checked = Boolean(store.state.settings[box.dataset.setting]);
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
        toast('Enter a number, for example 4.5, -10 or 200e6.', 'error');
        return;
      }
    } else {
      value = value.trim();
    }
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
    const [, id] = (key ?? '').split('|')[1]?.split(':') ?? [];
    switch (btn.dataset.action) {
      case 'open-working':
        lastSelKey = null; // scroll to the selected joint's step once the sheet is drawn
        return actions.setPanelTab('working');
      case 'flip-cut':
        return actions.flipCut();
      case 'clear-cut':
        return actions.clearCut();
      case 'card':
        return store.set({ selection: { kind: 'joint', id: btn.dataset.value } });
      case 'deselect':
        return store.set({ selection: null });
      case 'delete':
        return actions.deleteSelection();
      case 'support':
        return commit('Set support', (m) => M.setSupport(m, id, btn.dataset.value));
      case 'select-member':
        return store.set({ selection: { kind: 'member', id: btn.dataset.value } });
      case 'select-joint':
        return store.set({ selection: { kind: 'joint', id: btn.dataset.value } });
      case 'apply-defaults': {
        const n = model().members.length;
        if (!n) return toast('There are no members yet.');
        commit('Apply section to all members', (m) => {
          for (const mem of m.members) Object.assign(mem, { E: m.defaults.E, A: m.defaults.A });
        });
        return toast(`Section applied to ${n} member${n === 1 ? '' : 's'}.`, 'success');
      }
    }
  });

  return { render };
}
