// Frames page (slope-deflection) entry point: store, canvas, tools, panel
// and files for continuous beams and frames.

import * as M from './engine/model.js';
import * as F from './engine/frame.js';
import { createStore } from './core/store.js';
import { localizeShortcut } from './core/platform.js';
import { fmt, fmtFixed, esc, slug } from './core/format.js';
import { createView, fitView, zoomAt, DEFAULT_SCALE, MIN_SCALE } from './render/viewport.js';
import { gridMarkup } from './render/canvas.js';
import { frameSceneMarkup, frameOverlayMarkup, frameDeflectionScale } from './render/frame-canvas.js';
import { createFrameEditor } from './ui/frame-editor.js';
import { createFramePanel } from './ui/frame-panel.js';
import { initMobile } from './ui/mobile.js';
import { createFrameToolbar, frameHint } from './ui/frame-toolbar.js';
import { createToaster } from './ui/toast.js';
import { icons } from './ui/icons.js';

const $ = (selector) => document.querySelector(selector);
const AUTOSAVE_KEY = 'ceg410:frame-autosave:v1';
const MAX_FILE_BYTES = 5_000_000;

export const FRAME_EXAMPLES = [
  // the worked examples in the CEG 410 note (slope-deflection chapter), then one extra
  { file: 'examples/frames/note-ex1-continuous-beam.json', title: 'Note Ex. 1: three-span beam', detail: 'pp. 42–52 · fixed ends · UDLs + point loads', thumb: 'M2 10h28M2 4v12M2 5 0 7M2 9 0 11M30 4v12M30 5l2 2M30 9l2 2M11 10l-2 4h4zM21 10l-2 4h4zM4 5h6v4M15 3v6M18 3v6M23 5h6v4' },
  { file: 'examples/frames/note-ex2-sinking-supports.json', title: 'Note Ex. 2: sinking supports', detail: 'pp. 54–61 · B, C sink · wall at D turns', thumb: 'M2 9h28M2 9 0 13h4zM12 12l-2 4h4zM21 11l-2 4h4zM30 4v12M12 9v3M21 9v2' },
  { file: 'examples/frames/note-ex3-loads-and-settlement.json', title: 'Note Ex. 3: loads + settlement', detail: 'pp. 62–65 · B sinks 10 mm', thumb: 'M2 10h28M2 4v12M30 4v12M12 13l-2 4h4zM17 10l-2 4h4zM4 5h12v4M24 3v6M12 10v3' },
  { file: 'examples/frames/note-ex4-frame-overhang.json', title: 'Note Ex. 4: frame with an overhang', detail: 'pp. 68–75 · no sway', thumb: 'M2 6h28M20 6v12M17 18h6M2 2v8M30 6v5M4 2h14v4M16 12h4' },
  { file: 'examples/frames/note-portal1-sway.json', title: 'Note portal 1: sway', detail: 'pp. 85–94 · unequal columns · pinned foot', thumb: 'M8 18V4h16v12M5 18h6M21 16h6M16 1v3' },
  { file: 'examples/frames/note-portal2-side-load.json', title: 'Note portal 2: side load + sway', detail: 'pp. 95–98 · fixed feet', thumb: 'M8 18V5h16v10M5 18h6M21 15h6M1 11h7M10 3h12v2' },
  { file: 'examples/frames/two-storey.json', title: 'Extra: two-storey frame', detail: 'Not in the note · two sways', thumb: 'M8 18V2h16v16M8 10h16M5 18h6M21 18h6M1 2h6M1 10h6' },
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
    return text ? F.deserializeFrame(text) : null;
  } catch {
    return null;
  }
}
const restored = restoreAutosave();
const store = createStore({
  model: restored ?? F.createFrame('Untitled frame'),
  view: createView(),
  settings: { grid: 0.5, snap: true, dims: true, diagram: 'M', deflected: true },
  toolOptions: { supportType: 'fixed', Fx: 10, Fy: 0, Mj: 0, P: 20, w1: 10, w2: 10, k: 1 },
  exists: (f, sel) => (sel.kind === 'joint' ? f.joints : sel.kind === 'member' ? f.members : f.memberLoads).some((o) => o.id === sel.id),
});
const ui = { cursor: null, world: null, snap: null, hoverJoint: null, memberHover: null, chainStart: null, drag: null, press: null, drawFrom: null, touch: false, spaceDown: false };
const size = { w: 0, h: 0 };

let cache = { rev: -1, value: null };
function getAnalysis() {
  if (cache.rev !== store.revision) {
    let value;
    try {
      value = F.analyzeFrame(store.state.model);
    } catch (err) {
      console.error(err);
      value = { ok: false, status: 'error', message: 'The solver hit an unexpected problem with this frame.' };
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
    layers.grid.innerHTML = gridMarkup(state.view, size.w, size.h, state.settings.grid);
    layers.scene.innerHTML = frameSceneMarkup(state, { analysis: a, show, size });
    panel.render();
    toolbar.render();
    renderChrome(a, show);
  }
  layers.overlay.innerHTML = frameOverlayMarkup(state, ui);
  svg.setAttribute('class', [`tool-${state.tool}`, show && 'show-results', ui.spaceDown && 'is-pan-ready', ui.drag?.type === 'pan' && 'is-panning'].filter(Boolean).join(' '));
  $('#status-hint').textContent = localizeShortcut(frameHint(state.tool, state, ui));
  $('#status-coords').textContent = ui.world ? `x ${fmtFixed(ui.world[0])} m   y ${fmtFixed(ui.world[1])} m` : 'x —   y —';
}

const effectiveTheme = () => document.documentElement.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

let legendHtml = '';
let bannerHtml = '';
function renderChrome(a, show) {
  const { view, settings, model, tool } = store.state;
  $('[data-action="undo"]').classList.toggle('is-inactive', !store.canUndo);
  $('[data-action="redo"]').classList.toggle('is-inactive', !store.canRedo);
  $('#zoom-level').textContent = `${Math.round((view.scale / DEFAULT_SCALE) * 100)}%`;
  $('#empty-state').hidden = model.joints.length > 0 || tool !== 'select';
  $('#snap-toggle').checked = settings.snap;
  $('#grid-select').value = String(settings.grid);
  const dark = effectiveTheme() === 'dark';
  themeBtn.innerHTML = dark ? icons.sun : icons.moon;
  themeBtn.title = dark ? 'Switch to light mode' : 'Switch to dark mode';

  let html = '';
  if (show) {
    const what = settings.diagram ?? 'M';
    const k = settings.deflected !== false ? frameDeflectionScale(model, a) : null;
    html =
      (what === 'M' ? '<span class="lg"><i class="lg-pos"></i>BMD (tension side)</span>' : what === 'V' ? '<span class="lg"><i class="lg-pos"></i>V +</span><span class="lg"><i class="lg-neg"></i>V −</span>' : '') +
      '<span class="lg"><i class="lg-r"></i>Reaction</span>' +
      (k ? `<span class="lg"><i class="lg-d"></i>Deflected ×${fmt(k)}</span>` : '');
  }
  if (html !== legendHtml) $('#legend').innerHTML = legendHtml = html;
  $('#legend').hidden = !html;

  const bad = showing() && !a.ok && a.status !== 'empty';
  const b = bad ? `${icons.alert}<span><b>Can't solve yet.</b> ${esc(a.message)}</span>` : '';
  if (b !== bannerHtml) $('#canvas-banner').innerHTML = bannerHtml = b;
  $('#canvas-banner').hidden = !b;
}

// ───────── autosave ─────────

let saveTimer = 0;
function setSaveState(name) {
  const [dot, text] = { pending: ['is-pending', 'Saving…'], saved: ['', 'Saved locally'], error: ['is-error', 'Not saved: browser storage is blocked'] }[name];
  $('#save-status').innerHTML = `<span class="save-dot ${dot}"></span><span>${text}</span>`;
}
let lastShow = false;
let autoView = null; // the last fitted view: kept fitted on resize until the user pans or zooms
store.subscribe((type) => {
  // results on/off adds the reactions under the supports: re-frame
  const show = showing() && getAnalysis().ok;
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
        localStorage.setItem(AUTOSAVE_KEY, F.serializeFrame(store.state.model));
        setSaveState('saved');
      } catch {
        setSaveState('error');
      }
    }, 400);
  }
});

// ───────── view ─────────

/** Frame the structure, leaving room for loads above and reactions below. */
function fittedView() {
  const b = M.bounds(store.state.model);
  if (!b) return fitView(null, size.w, size.h);
  const show = showing() && getAnalysis().ok;
  // room for loads above and reactions below; less on a small screen
  const [top, bottom, side] = (show ? [140, 150, 150] : [140, 100, 120]).map((v, i) => Math.min(v, i === 2 ? Math.max(48, size.w * 0.15) : Math.max(84, size.h * 0.21)));
  const [bw, bh] = [Math.max(b.maxX - b.minX, 1), Math.max(b.maxY - b.minY, 1)];
  const scale = Math.min(120, Math.max(MIN_SCALE, Math.min((size.w - 2 * side) / bw, (size.h - top - bottom) / bh)));
  const avail = size.h - top - bottom;
  return { scale, ox: size.w / 2 - ((b.minX + b.maxX) / 2) * scale, oy: top + Math.max(0, (avail - (b.maxY - b.minY) * scale) / 2) + b.maxY * scale };
}

// ───────── actions ─────────

function replaceModel(model, label) {
  ui.chainStart = null;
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
  setTool(tool) {
    Object.assign(ui, { chainStart: null, snap: null, hoverJoint: null, memberHover: null, press: null, drawFrom: null });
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
    const label = { joint: 'Delete joint', member: 'Delete member', mload: 'Delete load' }[sel.kind];
    try {
      store.commit(label, (m) => F.removeEntity(m, sel.kind, sel.id));
    } catch (err) {
      if (err instanceof M.ModelError) toast(err.message, 'error');
      else throw err;
    }
  },
  fit() {
    if (!size.w || !size.h) return;
    autoView = fittedView();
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
  newFrame() {
    const had = store.state.model.joints.length > 0;
    replaceModel(F.createFrame('Untitled frame'), 'New frame');
    store.set({ tool: 'member', panelTab: 'properties' });
    if (had) toast(localizeShortcut('Started a new frame. ⌘Z brings the old one back.'));
  },
  open() {
    fileInput.value = '';
    fileInput.click();
  },
  save() {
    const f = store.state.model;
    const filename = `${slug(f.meta.title || 'frame')}.json`;
    const url = URL.createObjectURL(new Blob([F.serializeFrame(f)], { type: 'application/json' }));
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
      if (!res.ok) throw new M.ModelError(`Couldn't load the example (${res.status}).`);
      replaceModel(F.deserializeFrame(await res.text()), `Load ${ex.title}`);
      store.set({ tool: 'select' });
      toast(`Loaded ${ex.title}`, 'success');
    } catch (err) {
      toast(err instanceof M.ModelError ? err.message : "Couldn't load the example. Is the app running through npm start?", 'error');
    }
  },
  async openFile(file) {
    try {
      if (file.size > MAX_FILE_BYTES) throw new M.ModelError('That file is too large to be a frame file.');
      const f = F.deserializeFrame(await file.text());
      replaceModel(f, 'Open file');
      toast(`Opened ${f.meta.title}`, 'success');
    } catch (err) {
      toast(err instanceof M.ModelError ? err.message : "Couldn't open that file.", 'error');
    }
  },
};

// ───────── components ─────────

const panel = createFramePanel({ root: $('#panel'), store, toast, actions, analysis: getAnalysis });
initMobile({ store, actions });
const toolbar = createFrameToolbar({ railEl: $('#toolbar'), optionsEl: $('#tool-options'), store, ui, actions, toast });
createFrameEditor({ svg, store, ui, toast, requestRender, actions });

// ───────── examples menu ─────────

examplesMenu.innerHTML =
  '<div class="menu-label">Worked examples</div>' +
  FRAME_EXAMPLES.map(
    (ex, i) =>
      `<button class="menu-item" type="button" role="menuitem" data-example="${i}"><span class="menu-thumb"><svg viewBox="0 0 32 20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ex.thumb}"/></svg></span><span class="menu-item-text"><b>${ex.title}</b><span>${ex.detail}</span></span></button>`,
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
    return actions.loadExample(FRAME_EXAMPLES[Number(example.dataset.example)]);
  }
  const module = e.target.closest('button[data-module]');
  if (module) return toast(`The ${module.dataset.module} module is on the way.`);

  const btn = e.target.closest('[data-action]');
  if (!btn || !btn.closest('.topbar, .canvas-wrap') || btn.closest('#tool-options')) return;
  switch (btn.dataset.action) {
    case 'new':
      return actions.newFrame();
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
    if (restored?.joints.length) toast('Restored your last frame.');
    return;
  }
  const { view } = store.state;
  if (view === autoView) return actions.fit();
  store.set({ view: { ...view, ox: view.ox + (size.w - prev.w) / 2, oy: view.oy + (size.h - prev.h) / 2 } });
}).observe(canvasWrap);

requestRender();
