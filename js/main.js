// App entry point: wires the store, canvas, tools, panel and file handling together.

import { createModel, bounds, removeJoint, removeMember, ModelError } from './engine/model.js';
import { createStore } from './core/store.js';
import { localizeShortcut } from './core/platform.js';
import { fmt, fmtFixed, esc } from './core/format.js';
import { analyzeTruss } from './engine/truss.js';
import { analyzeSection } from './engine/sections.js';
import { createView, fitView, zoomAt, DEFAULT_SCALE } from './render/viewport.js';
import { gridMarkup, sceneMarkup, overlayMarkup, deflectionScale } from './render/canvas.js';
import { createEditor } from './ui/editor.js';
import { createPanel } from './ui/panel.js';
import { initMobile } from './ui/mobile.js';
import { createToolbar, hintFor } from './ui/toolbar.js';
import { createToaster } from './ui/toast.js';
import { icons } from './ui/icons.js';
import * as files from './ui/fileio.js';

const $ = (selector) => document.querySelector(selector);

// ───────── static chrome ─────────

for (const el of document.querySelectorAll('[data-icon]')) el.outerHTML = icons[el.dataset.icon];
$('#brand-mark').innerHTML = icons.logo;
for (const el of document.querySelectorAll('[title]')) el.title = localizeShortcut(el.title);

const svg = $('#canvas');
const canvasWrap = $('#canvas-wrap');
const layers = { grid: $('#layer-grid'), scene: $('#layer-scene'), overlay: $('#layer-overlay') };
const fileInput = $('#file-input');
const examplesMenu = $('#examples-menu');
const examplesBtn = $('[data-action="examples"]');
const themeBtn = $('[data-action="theme"]');
const toast = createToaster($('#toasts'));

// ───────── state ─────────

const restored = files.restoreAutosave();
const store = createStore({ model: restored ?? createModel(), view: createView() });
const ui = { cursor: null, world: null, snap: null, hoverJoint: null, chainStart: null, drag: null, press: null, drawFrom: null, touch: false, spaceDown: false };
const size = { w: 0, h: 0 };
let autoView = null; // the last fitted view: kept fitted on resize until the user pans or zooms

// ───────── analysis (re-run only when the model changes) ─────────

let analysisCache = { rev: -1, value: null };
function getAnalysis() {
  if (analysisCache.rev !== store.revision) {
    let value;
    try {
      value = analyzeTruss(store.state.model);
    } catch (err) {
      console.error(err);
      value = { ok: false, status: 'error', message: 'The solver hit an unexpected problem with this structure.' };
    }
    analysisCache = { rev: store.revision, value };
  }
  return analysisCache.value;
}

let sectionCache = { key: '', value: null };
function getSection() {
  const { cut } = store.state;
  if (!cut) return null;
  const key = `${store.revision}|${cut.x1},${cut.y1},${cut.x2},${cut.y2},${cut.side}`;
  if (sectionCache.key !== key) sectionCache = { key, value: analyzeSection(getAnalysis(), cut, cut.side) };
  return sectionCache.value;
}

// ───────── rendering ─────────

let frame = 0;
let fullDirty = true;

function requestRender(part = 'all') {
  if (part === 'all') fullDirty = true;
  if (!frame) frame = requestAnimationFrame(flush);
}

function flush() {
  frame = 0;
  const state = store.state;
  if (fullDirty) {
    fullDirty = false;
    layers.grid.innerHTML = gridMarkup(state.view, size.w, size.h, state.settings.grid);
    const show = state.panelTab !== 'properties';
    layers.scene.innerHTML = sceneMarkup(state, show ? { analysis: getAnalysis(), section: getSection(), show, size } : {});
    panel.render();
    toolbar.render();
    renderChrome();
  }
  layers.overlay.innerHTML = overlayMarkup(state, ui);
  svg.setAttribute(
    'class',
    [`tool-${state.tool}`, state.panelTab !== 'properties' && 'show-results', ui.spaceDown && 'is-pan-ready', ui.drag?.type === 'pan' && 'is-panning'].filter(Boolean).join(' '),
  );
  $('#status-hint').textContent = localizeShortcut(hintFor(state.tool, state, ui));
  $('#status-coords').textContent = ui.world ? `x ${fmtFixed(ui.world[0])} m   y ${fmtFixed(ui.world[1])} m` : 'x —   y —';
}

function effectiveTheme() {
  return document.documentElement.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
}

function renderChrome() {
  const { model, view, settings, tool } = store.state;
  $('[data-action="undo"]').classList.toggle('is-inactive', !store.canUndo);
  $('[data-action="redo"]').classList.toggle('is-inactive', !store.canRedo);
  $('#zoom-level').textContent = `${Math.round((view.scale / DEFAULT_SCALE) * 100)}%`;
  $('#empty-state').hidden = model.joints.length > 0 || tool !== 'select';
  $('#snap-toggle').checked = settings.snap;
  $('#grid-select').value = String(settings.grid);
  const dark = effectiveTheme() === 'dark';
  themeBtn.innerHTML = dark ? icons.sun : icons.moon;
  themeBtn.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
  renderResultsChrome();
}

let legendHtml = '';
let bannerHtml = '';
function renderResultsChrome() {
  const { model, settings, panelTab } = store.state;
  const a = panelTab !== 'properties' ? getAnalysis() : null;
  const legend = $('#legend');
  const banner = $('#canvas-banner');

  let html = '';
  if (a?.ok) {
    const k = settings.deflected ? deflectionScale(model, a) : null;
    html =
      '<span class="lg"><i class="lg-t"></i>Tension</span><span class="lg"><i class="lg-c"></i>Compression</span><span class="lg"><i class="lg-z"></i>Zero force</span><span class="lg"><i class="lg-r"></i>Reaction</span>' +
      (k ? `<span class="lg"><i class="lg-d"></i>Deflected ×${fmt(k)}</span>` : '');
  }
  if (html !== legendHtml) {
    legendHtml = html;
    legend.innerHTML = html;
  }
  legend.hidden = !html;

  const bad = a && !a.ok && a.status !== 'empty';
  const b = bad ? `${icons.alert}<span><b>Can't solve yet.</b> ${esc(a.message)}</span>` : '';
  if (b !== bannerHtml) {
    bannerHtml = b;
    banner.innerHTML = b;
  }
  banner.hidden = !b;
}

// ───────── autosave ─────────

let saveTimer = 0;
function setSaveState(stateName) {
  const el = $('#save-status');
  const [dotClass, text] = {
    pending: ['is-pending', 'Saving…'],
    saved: ['', 'Saved locally'],
    error: ['is-error', 'Not saved: browser storage is blocked'],
  }[stateName];
  el.innerHTML = `<span class="save-dot ${dotClass}"></span><span>${text}</span>`;
}

store.subscribe((type) => {
  requestRender();
  if (type === 'model') {
    setSaveState('pending');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => setSaveState(files.autosave(store.state.model) ? 'saved' : 'error'), 400);
  }
});

// ───────── actions ─────────

function guard(fn) {
  try {
    fn();
  } catch (err) {
    if (err instanceof ModelError) toast(err.message, 'error');
    else throw err;
  }
}

function replaceModel(model, label) {
  ui.chainStart = null;
  store.state.cut = null;
  store.replaceModel(model, label);
  actions.fit();
}

const actions = {
  requestRender,
  setPanelTab(panelTab) {
    store.set({ panelTab });
  },
  toggleResults() {
    store.set({ panelTab: store.state.panelTab === 'properties' ? 'results' : 'properties' });
  },
  flipCut() {
    const { cut } = store.state;
    if (!cut) return;
    const side = getSection()?.side ?? cut.side ?? 1;
    store.set({ cut: { ...cut, side: -side } });
  },
  clearCut() {
    store.set({ cut: null });
  },
  setTool(tool) {
    Object.assign(ui, { chainStart: null, snap: null, hoverJoint: null, press: null, drawFrom: null });
    store.set({ tool });
  },
  undo() {
    if (!store.undo()) toast('Nothing to undo.');
  },
  redo() {
    if (!store.redo()) toast('Nothing to redo.');
  },
  deleteSelection() {
    const sel = store.state.selection;
    if (!sel) return;
    guard(() =>
      store.commit(sel.kind === 'joint' ? 'Delete joint' : 'Delete member', (m) => (sel.kind === 'joint' ? removeJoint(m, sel.id) : removeMember(m, sel.id))),
    );
  },
  fit() {
    if (!size.w || !size.h) return;
    autoView = fitView(bounds(store.state.model), size.w, size.h);
    store.set({ view: autoView });
  },
  zoomBy(factor) {
    store.set({ view: zoomAt(store.state.view, factor, size.w / 2, size.h / 2) });
  },
  resetZoom() {
    actions.zoomBy(DEFAULT_SCALE / store.state.view.scale);
  },
  toggleSnap() {
    const snap = !store.state.settings.snap;
    store.set({ settings: { ...store.state.settings, snap } });
    toast(snap ? 'Snap to grid on' : 'Snap to grid off');
  },
  newModel() {
    const hadWork = store.state.model.joints.length > 0;
    replaceModel(createModel(), 'New structure');
    store.set({ tool: 'select' });
    if (hadWork) toast(localizeShortcut('Started a new structure. ⌘Z brings the old one back.'));
  },
  open() {
    fileInput.value = '';
    fileInput.click();
  },
  save() {
    const name = files.downloadModel(store.state.model);
    toast(`Saved ${name}`, 'success');
  },
  async loadExample(example) {
    try {
      replaceModel(await files.fetchExample(example.file), `Load ${example.title}`);
      store.set({ tool: 'select' });
      toast(`Loaded ${example.title}`, 'success');
    } catch (err) {
      toast(err instanceof ModelError ? err.message : "Couldn't load the example. Is the app running through npm start?", 'error');
    }
  },
  async openFile(file) {
    try {
      const model = await files.readModelFile(file);
      replaceModel(model, 'Open file');
      toast(`Opened ${model.meta.title}`, 'success');
    } catch (err) {
      toast(err instanceof ModelError ? err.message : "Couldn't open that file.", 'error');
    }
  },
};

// ───────── components ─────────

const panel = createPanel({ root: $('#panel'), store, toast, actions, results: { analysis: getAnalysis, section: getSection } });
initMobile({ store, actions });
const toolbar = createToolbar({ railEl: $('#toolbar'), optionsEl: $('#tool-options'), store, ui, actions, toast });
createEditor({ svg, store, ui, toast, requestRender, actions });

// ───────── examples menu ─────────

examplesMenu.innerHTML =
  '<div class="menu-label">Worked examples</div>' +
  files.EXAMPLES.map(
    (ex, i) =>
      `<button class="menu-item" type="button" role="menuitem" data-example="${i}"><span class="menu-thumb"><svg viewBox="0 0 32 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ex.thumb}"/></svg></span><span class="menu-item-text"><b>${ex.title}</b><span>${ex.detail}</span></span></button>`,
  ).join('');

function setMenuOpen(open) {
  examplesMenu.hidden = !open;
  examplesBtn.setAttribute('aria-expanded', String(open));
  if (open) examplesMenu.querySelector('.menu-item')?.focus();
}

examplesMenu.addEventListener('keydown', (e) => {
  const items = [...examplesMenu.querySelectorAll('.menu-item')];
  const i = items.indexOf(document.activeElement);
  if (e.key === 'Escape') {
    setMenuOpen(false);
    examplesBtn.focus();
  } else if (e.key === 'ArrowDown') {
    e.preventDefault();
    items[(i + 1) % items.length].focus();
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    items[(i - 1 + items.length) % items.length].focus();
  }
});

// ───────── chrome events ─────────

document.addEventListener('click', (e) => {
  if (!examplesMenu.hidden && !e.target.closest('.menu-wrap')) setMenuOpen(false);

  const example = e.target.closest('[data-example]');
  if (example) {
    setMenuOpen(false);
    return actions.loadExample(files.EXAMPLES[Number(example.dataset.example)]);
  }

  const module = e.target.closest('[data-module]');
  if (module && module.dataset.module !== 'truss') return toast(`The ${module.dataset.module} module is on the way.`);

  const btn = e.target.closest('[data-action]');
  if (!btn || !btn.closest('.topbar, .canvas-wrap') || btn.closest('#tool-options')) return;
  switch (btn.dataset.action) {
    case 'new':
      return actions.newModel();
    case 'open':
      return actions.open();
    case 'save':
      return actions.save();
    case 'examples':
      return setMenuOpen(examplesMenu.hidden);
    case 'undo':
      return actions.undo();
    case 'redo':
      return actions.redo();
    case 'theme': {
      const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      try {
        localStorage.setItem('ceg410:theme', next);
      } catch {
        /* preference just won't persist */
      }
      return requestRender();
    }
    case 'zoom-in':
      return actions.zoomBy(1.25);
    case 'zoom-out':
      return actions.zoomBy(0.8);
    case 'reset-zoom':
      return actions.resetZoom();
    case 'fit':
      return actions.fit();
    case 'start-drawing':
      return actions.setTool('member');
    case 'load-first-example':
      return setMenuOpen(true);
  }
});

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => requestRender());

fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (file) actions.openFile(file);
});

canvasWrap.addEventListener('dragover', (e) => {
  if ([...(e.dataTransfer?.types ?? [])].includes('Files')) e.preventDefault();
});
canvasWrap.addEventListener('drop', (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  e.preventDefault();
  actions.openFile(file);
});

$('#snap-toggle').addEventListener('change', (e) => store.set({ settings: { ...store.state.settings, snap: e.target.checked } }));
$('#grid-select').addEventListener('change', (e) => store.set({ settings: { ...store.state.settings, grid: Number(e.target.value) } }));

// ───────── sizing & first paint ─────────

let initialized = false;
new ResizeObserver(() => {
  const prev = { ...size };
  size.w = canvasWrap.clientWidth;
  size.h = canvasWrap.clientHeight;
  if (!size.w || !size.h) return;
  if (!initialized) {
    initialized = true;
    actions.fit();
    if (restored?.joints.length) toast('Restored your last structure.');
    return;
  }
  // Keep the middle of the drawing in the middle when the canvas changes size
  // (e.g. the panel widens for the calculation sheet).
  const { view } = store.state;
  if (view === autoView) return actions.fit();
  store.set({ view: { ...view, ox: view.ox + (size.w - prev.w) / 2, oy: view.oy + (size.h - prev.h) / 2 } });
}).observe(canvasWrap);

requestRender();
