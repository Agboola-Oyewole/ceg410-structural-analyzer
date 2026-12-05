// Design page entry point: RC beam design to BS 8110. The model is the beam's
// section, materials, span, design forces and bar choices; the canvas draws
// the designed cross-sections; the panel has the inputs, results and working.

import * as D from './engine/rc-beam.js';
import { forcesFromBeam, forcesFromFrame } from './engine/rc-import.js';
import { deserializeBeam, analyzeBeam } from './engine/beam.js';
import { deserializeFrame, analyzeFrame } from './engine/frame.js';
import { createStore } from './core/store.js';
import { localizeShortcut } from './core/platform.js';
import { fmt, esc, slug } from './core/format.js';
import { designCanvasMarkup } from './render/design-canvas.js';
import { createDesignPanel } from './ui/design-panel.js';
import { initMobile } from './ui/mobile.js';
import { createToaster } from './ui/toast.js';
import { icons } from './ui/icons.js';

const $ = (selector) => document.querySelector(selector);
const AUTOSAVE_KEY = 'ceg410:design-autosave:v1';
const MAX_FILE_BYTES = 1_000_000;
const SOURCES = {
  beam: { key: 'ceg410:beam-autosave:v1', page: 'Beams', read: deserializeBeam, solve: analyzeBeam, forces: forcesFromBeam },
  frame: { key: 'ceg410:frame-autosave:v1', page: 'Slope-deflection', read: deserializeFrame, solve: analyzeFrame, forces: forcesFromFrame },
};

export const DESIGN_EXAMPLES = [
  { file: 'examples/design/simply-supported.json', title: 'Simply supported beam', detail: '300 × 500 · 6 m · M 150 kN·m, V 100 kN', thumb: 'M9 2h14v14H9zM12 13h1M15.5 13h1M19 13h1M11 4.5h10v9H11z' },
  { file: 'examples/design/doubly-reinforced.json', title: 'Doubly reinforced beam', detail: '230 × 450 · K > K′ · compression steel', thumb: 'M10 2h12v14H10zM13 5h1M18 5h1M13 13h1M15.5 13h1M18 13h1M12 4h8v10h-8z' },
  { file: 'examples/design/continuous.json', title: 'Continuous beam', detail: '300 × 550 · midspan and support', thumb: 'M2 9h28M2 9l-1 4h3zM16 9l-2 4h4zM30 9l-2 4h4zM4 6c4-4 8-4 11 1M17 7c3-5 7-5 11-1' },
  { file: 'examples/design/cantilever.json', title: 'Cantilever', detail: '250 × 450 · 2.5 m · top steel', thumb: 'M4 3v13M4 7h24v4H4M7 8h1M10 8h1M13 8h1M4 4 1 7M4 8 1 11M4 12 1 15' },
];

// ───────── static chrome ─────────

for (const el of document.querySelectorAll('[data-icon]')) el.outerHTML = icons[el.dataset.icon];
$('#brand-mark').innerHTML = icons.logo;
for (const el of document.querySelectorAll('[title]')) el.title = localizeShortcut(el.title);

const svg = $('#canvas');
const canvasWrap = $('#canvas-wrap');
const scene = $('#layer-scene');
const fileInput = $('#file-input');
const examplesMenu = $('#examples-menu');
const examplesBtn = $('[data-action="examples"]');
const themeBtn = $('[data-action="theme"]');
const toast = createToaster($('#toasts'));

// ───────── state ─────────

function restoreAutosave() {
  try {
    const text = localStorage.getItem(AUTOSAVE_KEY);
    return text ? D.deserializeDesign(text) : null;
  } catch {
    return null;
  }
}
const restored = restoreAutosave();
const store = createStore({ model: restored ?? D.createDesign('Untitled beam'), view: null, exists: () => false });
const size = { w: 0, h: 0 };

let cache = { rev: -1, value: null };
function getResult() {
  if (cache.rev !== store.revision) {
    let value;
    try {
      value = D.designBeam(store.state.model);
    } catch (err) {
      console.error(err);
      value = { ok: false, status: 'error', message: 'The design hit an unexpected problem.', input: store.state.model };
    }
    cache = { rev: store.revision, value };
  }
  return cache.value;
}

// ───────── rendering ─────────

let frame = 0;
function requestRender() {
  if (!frame) frame = requestAnimationFrame(flush);
}

function flush() {
  frame = 0;
  const r = getResult();
  svg.setAttribute('viewBox', `0 0 ${size.w || 1} ${size.h || 1}`);
  scene.innerHTML = designCanvasMarkup(r, size);
  panel.render();
  renderChrome(r);
}

const effectiveTheme = () => document.documentElement.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

let bannerHtml = '';
function renderChrome(r) {
  $('[data-action="undo"]').classList.toggle('is-inactive', !store.canUndo);
  $('[data-action="redo"]').classList.toggle('is-inactive', !store.canRedo);
  const dark = effectiveTheme() === 'dark';
  themeBtn.innerHTML = dark ? icons.sun : icons.moon;
  themeBtn.title = dark ? 'Switch to light mode' : 'Switch to dark mode';

  const failed = r.ok ? r.checks.filter((c) => !c.ok) : [];
  const b = !r.ok
    ? `${icons.alert}<span><b>Can't design yet.</b> ${esc(r.message)}</span>`
    : failed.length
      ? `${icons.alert}<span><b>Not adequate:</b> ${esc(failed.map((c) => c.label.toLowerCase()).join(', '))}. See Results.</span>`
      : '';
  if (b !== bannerHtml) $('#canvas-banner').innerHTML = bannerHtml = b;
  $('#canvas-banner').hidden = !b;
  $('#legend').innerHTML = '<span class="lg"><i class="lg-bar is-tension"></i>Tension bars</span><span class="lg"><i class="lg-bar"></i>Other bars</span><span class="lg"><i class="lg-link"></i>Links</span>';
  $('#status-hint').textContent = r.ok ? (r.design ? 'Adequate. Change any input and the design updates.' : 'Not adequate yet: see Results for what fails.') : 'Enter the beam in Properties.';
}

// ───────── autosave ─────────

let saveTimer = 0;
function setSaveState(name) {
  const [dot, text] = { pending: ['is-pending', 'Saving…'], saved: ['', 'Saved locally'], error: ['is-error', 'Not saved: browser storage is blocked'] }[name];
  $('#save-status').innerHTML = `<span class="save-dot ${dot}"></span><span>${text}</span>`;
}
store.subscribe((type) => {
  requestRender();
  if (type === 'model') {
    setSaveState('pending');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(AUTOSAVE_KEY, D.serializeDesign(store.state.model));
        setSaveState('saved');
      } catch {
        setSaveState('error');
      }
    }, 400);
  }
});

// ───────── actions ─────────

const actions = {
  setPanelTab(panelTab) {
    store.set({ panelTab });
  },
  undo() {
    if (!store.undo()) toast('Nothing to undo.');
  },
  redo() {
    if (!store.redo()) toast('Nothing to redo.');
  },
  newDesign() {
    store.replaceModel(D.createDesign('Untitled beam'), 'New design');
    store.set({ panelTab: 'properties' });
    toast(localizeShortcut('Started a new design. ⌘Z brings the old one back.'));
  },
  open() {
    fileInput.value = '';
    fileInput.click();
  },
  save() {
    const m = store.state.model;
    const filename = `${slug(m.meta.title || 'beam-design')}.json`;
    const url = URL.createObjectURL(new Blob([D.serializeDesign(m)], { type: 'application/json' }));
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
      if (!res.ok) throw new D.DesignError(`Couldn't load the example (${res.status}).`);
      store.replaceModel(D.deserializeDesign(await res.text()), `Load ${ex.title}`);
      toast(`Loaded ${ex.title}`, 'success');
    } catch (err) {
      toast(err instanceof D.DesignError ? err.message : "Couldn't load the example. Is the app running through npm start?", 'error');
    }
  },
  async openFile(file) {
    try {
      if (file.size > MAX_FILE_BYTES) throw new D.DesignError('That file is too large to be a design file.');
      const m = D.deserializeDesign(await file.text());
      store.replaceModel(m, 'Open file');
      toast(`Opened ${m.meta.title}`, 'success');
    } catch (err) {
      toast(err instanceof D.DesignError ? err.message : "Couldn't open that file.", 'error');
    }
  },
  /** Take M, V, the span and the support type from the Beams or Slope-deflection page. */
  importForces(from) {
    const src = SOURCES[from];
    let text = null;
    try {
      text = localStorage.getItem(src.key);
    } catch {
      /* storage blocked */
    }
    if (!text) return toast(`Nothing on the ${src.page} page yet. Draw and load a beam there first.`, 'error');
    let a;
    try {
      a = src.solve(src.read(text));
    } catch {
      return toast(`Couldn't read the structure on the ${src.page} page.`, 'error');
    }
    if (!a?.ok) return toast(`The ${src.page} page can't be solved yet: ${a?.message ?? ''}`, 'error');
    const f = src.forces(a);
    if (!f) return toast(`The structure on the ${src.page} page has no beams (horizontal members).`, 'error');
    if (!(f.Msag > 0) && !(f.Mhog > 0)) return toast(`The ${src.page} page has no bending moment yet. Add loads there first.`, 'error');
    store.commit(`Take forces from ${src.page}`, (m) => Object.assign(m, f));
    toast(`Took M = ${fmt(Math.max(f.Msag, f.Mhog), 2)} kN·m and V = ${fmt(f.V, 2)} kN from “${f.source.title}”. Its loads should be factored (ultimate).`, 'success');
  },
};

// ───────── components ─────────

const panel = createDesignPanel({ root: $('#panel'), store, toast, actions, result: getResult });
initMobile({ store, pinch: false });

// ───────── examples menu ─────────

examplesMenu.innerHTML =
  '<div class="menu-label">Worked examples</div>' +
  DESIGN_EXAMPLES.map(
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
    return actions.loadExample(DESIGN_EXAMPLES[Number(example.dataset.example)]);
  }
  const btn = e.target.closest('[data-action]');
  if (!btn || !btn.closest('.topbar')) return;
  switch (btn.dataset.action) {
    case 'new':
      return actions.newDesign();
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
  }
});

window.addEventListener('keydown', (e) => {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
  const typing = e.target.closest?.('input, select, textarea');
  const k = e.key.toLowerCase();
  if (k === 's') {
    e.preventDefault();
    actions.save();
  } else if (k === 'o') {
    e.preventDefault();
    actions.open();
  } else if (k === 'z' && !typing) {
    e.preventDefault();
    if (e.shiftKey) actions.redo();
    else actions.undo();
  } else if (k === 'y' && !typing) {
    e.preventDefault();
    actions.redo();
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

// ───────── sizing & first paint ─────────

let initialized = false;
new ResizeObserver(() => {
  size.w = canvasWrap.clientWidth;
  size.h = canvasWrap.clientHeight;
  if (!size.w || !size.h) return;
  if (!initialized) {
    initialized = true;
    if (restored) toast('Restored your last design.');
  }
  requestRender();
}).observe(canvasWrap);

requestRender();
