// Beam page entry point: store, canvas, tools, panel and files for beams.

import * as B from './engine/beam.js';
import { createStore } from './core/store.js';
import { localizeShortcut } from './core/platform.js';
import { fmt, esc, slug } from './core/format.js';
import { createView, zoomAt, DEFAULT_SCALE, MIN_SCALE } from './render/viewport.js';
import { gridMarkup } from './render/canvas.js';
import { beamSceneMarkup, beamOverlayMarkup, beamLayout } from './render/beam-canvas.js';
import { createBeamEditor } from './ui/beam-editor.js';
import { createBeamPanel } from './ui/beam-panel.js';
import { initMobile } from './ui/mobile.js';
import { createBeamToolbar, beamHint } from './ui/beam-toolbar.js';
import { createToaster } from './ui/toast.js';
import { icons } from './ui/icons.js';

const $ = (selector) => document.querySelector(selector);
const AUTOSAVE_KEY = 'ceg410:beam-autosave:v1';
const MAX_FILE_BYTES = 5_000_000;

export const BEAM_EXAMPLES = [
  { file: 'examples/beams/simply-supported.json', title: 'Simply supported beam', detail: '8 m · 20 kN point load + 5 kN/m UDL', thumb: 'M3 9h26M8 3v5M18 4h11v4M18 4v4M23 4v4M29 4v4M3 9l-2 5h4zM29 9l-2 4h4' },
  { file: 'examples/beams/overhang.json', title: 'Overhanging beam', detail: '10 m · UDL on the span + 10 kN at the tip', thumb: 'M2 9h28M2 4h21v4M7 4v4M12 4v4M17 4v4M30 3v5M2 9 0 14h4zM23 9l-2 4h4' },
  { file: 'examples/beams/cantilever.json', title: 'Cantilever', detail: '4 m · triangular load + 10 kN at the tip', thumb: 'M4 10h24M4 4v12M4 9l24-5v5M28 3v6M4 5 1 8M4 9 1 12M4 13 1 16' },
  { file: 'examples/beams/propped-cantilever.json', title: 'Propped cantilever', detail: 'Indeterminate (degree 1) · 10 kN/m UDL', thumb: 'M4 10h24M4 4v12M4 5h24v4M10 5v4M16 5v4M22 5v4M4 13 1 16M28 10l-2 4h4' },
  { file: 'examples/beams/continuous.json', title: 'Two-span continuous beam', detail: 'Indeterminate (degree 1) · UDL + 15 kN·m couple', thumb: 'M2 10h28M2 5h28v4M2 10 0 15h4zM16 10l-2 4h4zM30 10l-2 4h4' },
];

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

function restoreAutosave() {
  try {
    const text = localStorage.getItem(AUTOSAVE_KEY);
    return text ? B.deserializeBeam(text) : null;
  } catch {
    return null;
  }
}
const restored = restoreAutosave();
const store = createStore({
  model: restored ?? B.createBeam('Untitled beam', 8),
  view: createView(),
  settings: { grid: 0.5, dims: true, sfd: true, bmd: true, deflected: true },
  toolOptions: { supportType: 'pin', P: 10, w1: 5, w2: 5, M: 10 },
  exists: (b, sel) => Boolean(B.itemById(b, sel.id)),
});
const ui = { cursor: null, world: null, beamX: null, drag: null, press: null, touch: false, spaceDown: false };
const size = { w: 0, h: 0 };
let autoView = null; // the last fitted view: kept fitted on resize until the user pans or zooms

let cache = { rev: -1, value: null };
function getAnalysis() {
  if (cache.rev !== store.revision) {
    let value;
    try {
      value = B.analyzeBeam(store.state.model);
    } catch (err) {
      console.error(err);
      value = { ok: false, status: 'error', message: 'The solver hit an unexpected problem with this beam.' };
    }
    cache = { rev: store.revision, value };
  }
  return cache.value;
}
const showing = () => store.state.panelTab !== 'properties';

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
  const a = getAnalysis();
  const show = showing() && a.ok;
  if (fullDirty) {
    fullDirty = false;
    layers.grid.innerHTML = gridMarkup(state.view, size.w, size.h, state.settings.grid, { horizontal: false });
    layers.scene.innerHTML = beamSceneMarkup(state, { analysis: a, show, room: room() });
    panel.render();
    toolbar.render();
    renderChrome(a, show);
  }
  layers.overlay.innerHTML = beamOverlayMarkup(state, ui, { show });
  svg.setAttribute('class', [`tool-${state.tool}`, show && 'show-results', ui.spaceDown && 'is-pan-ready', ui.drag?.type === 'pan' && 'is-panning', ui.drag?.type === 'item' && 'is-dragging', measuring() && 'is-measuring'].filter(Boolean).join(' '));
  $('#status-hint').textContent = localizeShortcut(beamHint(state.tool, state));
  const x = ui.beamX ?? (ui.world ? ui.world[0] : null);
  $('#status-coords').textContent = x !== null ? `x ${fmt(x, 3)} m` : 'x —';
}

/** Live distances are on screen (hovering an add tool, dragging an item or a UDL). */
const measuring = () =>
  (ui.beamX !== null && ui.beamX !== undefined && ['support', 'point', 'udl', 'moment'].includes(store.state.tool)) || ui.drag?.type === 'udl' || (ui.drag?.type === 'item' && ui.drag.moved);

const effectiveTheme = () => document.documentElement.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

let legendHtml = '';
let bannerHtml = '';
function renderChrome(a, show) {
  const { view, settings } = store.state;
  $('[data-action="undo"]').classList.toggle('is-inactive', !store.canUndo);
  $('[data-action="redo"]').classList.toggle('is-inactive', !store.canRedo);
  $('#zoom-level').textContent = `${Math.round((view.scale / fitScale()) * 100)}%`;
  $('#snap-toggle').checked = settings.snap;
  $('#grid-select').value = String(settings.grid);
  const dark = effectiveTheme() === 'dark';
  themeBtn.innerHTML = dark ? icons.sun : icons.moon;
  themeBtn.title = dark ? 'Switch to light mode' : 'Switch to dark mode';

  const legend = $('#legend');
  const html = show ? '<span class="lg"><i class="lg-r"></i>Reaction</span><span class="lg"><i class="lg-pos"></i>Positive</span><span class="lg"><i class="lg-neg"></i>Negative</span>' : '';
  if (html !== legendHtml) legend.innerHTML = legendHtml = html;
  legend.hidden = !html;

  const banner = $('#canvas-banner');
  const bad = showing() && !a.ok;
  const b = bad ? `${icons.alert}<span><b>Can't solve yet.</b> ${esc(a.message)}</span>` : '';
  if (b !== bannerHtml) banner.innerHTML = bannerHtml = b;
  banner.hidden = !b;
}

// ───────── autosave ─────────

let saveTimer = 0;
function setSaveState(name) {
  const [dot, text] = { pending: ['is-pending', 'Saving…'], saved: ['', 'Saved locally'], error: ['is-error', 'Not saved: browser storage is blocked'] }[name];
  $('#save-status').innerHTML = `<span class="save-dot ${dot}"></span><span>${text}</span>`;
}
let lastShow = false;
store.subscribe((type) => {
  // results on/off moves things under the beam: re-frame
  const show = showing();
  if (show !== lastShow) {
    lastShow = show;
    actions.fit();
  }
  requestRender();
  if (type === 'model') {
    setSaveState('pending');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(AUTOSAVE_KEY, B.serializeBeam(store.state.model));
        setSaveState('saved');
      } catch {
        setSaveState('error');
      }
    }, 400);
  }
});

// ───────── view ─────────

/** Scale that fits the span across the canvas. */
function fitScale() {
  const L = store.state.model.L || 8;
  const side = Math.min(90, Math.max(36, size.w * 0.12));
  return Math.max(MIN_SCALE, Math.min(160, (size.w - 2 * side) / L || DEFAULT_SCALE));
}
const ABOVE = 128; // room above the beam line for loads, clear of the options bar
/** Space under the beam line for the diagrams, clear of the legend and zoom buttons. */
const room = () => size.h - ABOVE - 64;
function fittedView() {
  const L = store.state.model.L || 8;
  const scale = fitScale();
  const show = showing() && getAnalysis().ok;
  const lay = beamLayout(show, store.state.settings, room());
  const above = ABOVE;
  const contentH = above + lay.bottom;
  const oy = contentH < size.h ? (size.h - contentH) / 2 + above : above;
  return { scale, ox: (size.w - L * scale) / 2, oy: show ? oy : Math.max(above, size.h * 0.45) };
}

// ───────── actions ─────────

function replaceModel(b, label) {
  store.replaceModel(b, label);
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
  setTool(tool) {
    ui.beamX = null;
    ui.press = null;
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
    if (sel) store.commit(sel.kind === 'support' ? 'Delete support' : 'Delete load', (b) => B.removeItem(b, sel.id));
  },
  fit() {
    if (!size.w || !size.h) return;
    autoView = fittedView();
    store.set({ view: autoView });
  },
  zoomBy(factor) {
    store.set({ view: zoomAt(store.state.view, factor, size.w / 2, store.state.view.oy) });
  },
  resetZoom() {
    actions.fit();
  },
  toggleSnap() {
    const snap = !store.state.settings.snap;
    store.set({ settings: { ...store.state.settings, snap } });
    toast(snap ? 'Snap to grid on' : 'Snap to grid off');
  },
  newBeam() {
    const had = store.state.model.supports.length + store.state.model.loads.length > 0;
    replaceModel(B.createBeam('Untitled beam', 8), 'New beam');
    store.set({ tool: 'support', panelTab: 'properties' });
    if (had) toast(localizeShortcut('Started a new beam. ⌘Z brings the old one back.'));
  },
  open() {
    fileInput.value = '';
    fileInput.click();
  },
  save() {
    const b = store.state.model;
    const filename = `${slug(b.meta.title || 'beam')}.json`;
    const url = URL.createObjectURL(new Blob([B.serializeBeam(b)], { type: 'application/json' }));
    const link = Object.assign(document.createElement('a'), { href: url, download: filename });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(`Saved ${filename}`, 'success');
  },
  async loadExample(ex) {
    try {
      const res = await fetch(ex.file, { cache: 'no-cache' });
      if (!res.ok) throw new B.BeamError(`Couldn't load the example (${res.status}).`);
      replaceModel(B.deserializeBeam(await res.text()), `Load ${ex.title}`);
      store.set({ tool: 'select' });
      toast(`Loaded ${ex.title}`, 'success');
    } catch (err) {
      toast(err instanceof B.BeamError ? err.message : "Couldn't load the example. Is the app running through npm start?", 'error');
    }
  },
  async openFile(file) {
    try {
      if (file.size > MAX_FILE_BYTES) throw new B.BeamError('That file is too large to be a beam file.');
      const b = B.deserializeBeam(await file.text());
      replaceModel(b, 'Open file');
      toast(`Opened ${b.meta.title}`, 'success');
    } catch (err) {
      toast(err instanceof B.BeamError ? err.message : "Couldn't open that file.", 'error');
    }
  },
};

// ───────── components ─────────

const panel = createBeamPanel({ root: $('#panel'), store, toast, actions, analysis: getAnalysis });
initMobile({ store, actions });
const toolbar = createBeamToolbar({ railEl: $('#toolbar'), optionsEl: $('#tool-options'), store, actions, toast });
createBeamEditor({ svg, store, ui, toast, requestRender, actions });

// ───────── examples menu ─────────

examplesMenu.innerHTML =
  '<div class="menu-label">Worked examples</div>' +
  BEAM_EXAMPLES.map(
    (ex, i) =>
      `<button class="menu-item" type="button" role="menuitem" data-example="${i}"><span class="menu-thumb"><svg viewBox="0 0 32 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ex.thumb}"/></svg></span><span class="menu-item-text"><b>${ex.title}</b><span>${ex.detail}</span></span></button>`,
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
    return actions.loadExample(BEAM_EXAMPLES[Number(example.dataset.example)]);
  }
  const module = e.target.closest('button[data-module]');
  if (module) return toast(`The ${module.dataset.module} module is on the way.`);

  const btn = e.target.closest('[data-action]');
  if (!btn || !btn.closest('.topbar, .canvas-wrap') || btn.closest('#tool-options')) return;
  switch (btn.dataset.action) {
    case 'new':
      return actions.newBeam();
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
    case 'fit':
      return actions.fit();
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
    const b = store.state.model;
    if (restored && b.supports.length + b.loads.length) toast('Restored your last beam.');
    return;
  }
  const { view } = store.state;
  if (view === autoView) return actions.fit();
  store.set({ view: { ...view, ox: view.ox + (size.w - prev.w) / 2 } });
}).observe(canvasWrap);

requestRender();
