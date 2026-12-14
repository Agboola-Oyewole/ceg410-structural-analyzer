// Phone and small-tablet layout, shared by the three pages:
//   • a page switcher (Truss / Beams / Slope-deflection) in the top bar;
//   • a "more" menu holding New, Open, Save and the light/dark switch;
//   • the panel as a bottom sheet: closed (just the tabs), half or full screen;
//   • two-finger pinch to zoom and pan the canvas (any touch screen);
//   • a bar under the drawing to edit or delete what's selected;
//   • the current tool's hint, worded for tapping, when a tool is picked.
// The desktop layout is unchanged: the CSS only uses these on narrow screens.

import { icons } from './icons.js';
import { zoomAt } from '../render/viewport.js';
import { touchHint } from '../core/touch.js';
import { esc } from '../core/format.js';

export const PHONE = window.matchMedia('(max-width: 860px)');

export function initMobile({ store, actions = null, pinch = true }) {
  const app = document.querySelector('.app');
  app.dataset.sheet = 'closed';
  pageSwitcher();
  moreMenu();
  bottomSheet(app);
  if (pinch) pinchZoom(store);
  if (actions?.deleteSelection) selectionBar(app, store, actions);
  if (document.querySelector('#canvas')) toolHint(store);
}

/** A native select (the phone's own picker) listing the pages in the top-bar nav. */
function pageSwitcher() {
  const nav = document.querySelector('.modules');
  if (!nav) return;
  const wrap = document.createElement('label');
  wrap.className = 'module-pick';
  const select = document.createElement('select');
  select.setAttribute('aria-label', 'Switch page');
  for (const el of nav.children) {
    const opt = document.createElement('option');
    const soon = el.querySelector('.soon');
    opt.textContent = el.firstChild.textContent.trim() + (soon ? ' (soon)' : '');
    opt.value = el.getAttribute('href') ?? '';
    opt.disabled = Boolean(soon);
    opt.selected = el.getAttribute('aria-current') === 'page';
    select.append(opt);
  }
  select.addEventListener('change', () => {
    if (select.value) location.href = select.value;
  });
  wrap.append(select);
  wrap.insertAdjacentHTML('beforeend', icons.chevronDown);
  nav.after(wrap);
}

/** New, Open, Save and the theme button go into a "⋯" menu on narrow screens. */
function moreMenu() {
  const bar = document.querySelector('.top-actions');
  const items = ['new', 'open', 'save', 'theme'].map((a) => bar.querySelector(`[data-action="${a}"]`)).filter(Boolean);
  if (!items.length) return;
  const wrap = document.createElement('div');
  wrap.className = 'more-wrap';
  wrap.innerHTML = `<button class="icon-btn more-btn" type="button" aria-label="More: new, open, save, theme" aria-haspopup="menu" aria-expanded="false">${icons.more}</button><div class="more-menu" role="menu"></div>`;
  const btn = wrap.querySelector('.more-btn');
  const menu = wrap.querySelector('.more-menu');
  items[0].before(wrap);
  menu.append(...items);
  const setOpen = (open) => {
    wrap.classList.toggle('is-open', open);
    btn.setAttribute('aria-expanded', String(open));
  };
  btn.addEventListener('click', () => setOpen(!wrap.classList.contains('is-open')));
  document.addEventListener('click', (e) => {
    if (!wrap.classList.contains('is-open')) return;
    if (e.target.closest('.more-btn')) return;
    // any choice in the menu, or a tap elsewhere, closes it
    setTimeout(() => setOpen(false));
  });
}

/**
 * On narrow screens the panel is a bottom sheet. Its tab row is always
 * showing; tapping a tab opens the sheet halfway (the canvas shrinks to the
 * part above it), the arrow makes it full screen, and tapping the open tab
 * again, the ✕, or swiping the grip down closes it.
 */
function bottomSheet(app) {
  const panel = document.querySelector('#panel');
  const tabs = panel?.querySelector('.panel-tabs');
  if (!tabs) return;
  const ORDER = ['closed', 'half', 'full'];
  const set = (state) => {
    app.dataset.sheet = state;
    size.innerHTML = state === 'full' ? icons.chevronDown : icons.chevronUp;
    size.setAttribute('aria-label', state === 'full' ? 'Make the panel smaller' : 'Make the panel full screen');
    if (state === 'closed') panel.scrollTop = 0;
  };
  const step = (dir) => set(ORDER[Math.max(0, Math.min(2, ORDER.indexOf(app.dataset.sheet) + dir))]);

  const grip = document.createElement('div');
  grip.className = 'sheet-grip';
  grip.setAttribute('aria-hidden', 'true');
  tabs.prepend(grip);
  const size = document.createElement('button');
  size.type = 'button';
  size.className = 'sheet-btn';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'sheet-btn sheet-close';
  close.setAttribute('aria-label', 'Close the panel');
  close.innerHTML = icons.x;
  tabs.append(size, close);
  set('closed');

  size.addEventListener('click', () => set(app.dataset.sheet === 'full' ? 'half' : 'full'));
  close.addEventListener('click', () => set('closed'));
  // swipe the grip (or the tab row) up or down
  let drag = null;
  let swipedAt = -1e9;
  tabs.addEventListener('pointerdown', (e) => {
    if (!PHONE.matches || e.target.closest('.sheet-btn')) return;
    drag = { y: e.clientY, id: e.pointerId };
  });
  tabs.addEventListener('pointerup', (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const dy = e.clientY - drag.y;
    drag = null;
    if (Math.abs(dy) < 28) return;
    swipedAt = performance.now();
    step(dy < 0 ? 1 : -1);
  });
  // runs before the panel's own tab handler, so we still see which tab was open
  tabs.addEventListener(
    'click',
    (e) => {
      if (!PHONE.matches) return;
      // a swipe that ends on a tab is not also a tap on it
      if (performance.now() - swipedAt < 400) return e.stopPropagation();
      const tab = e.target.closest('[data-tab]');
      if (!tab) return;
      if (app.dataset.sheet === 'closed') set('half');
      else if (tab.getAttribute('aria-selected') === 'true') set('closed');
    },
    true,
  );
  tabs.addEventListener('pointercancel', () => (drag = null));
  PHONE.addEventListener('change', () => set('closed'));
}

/**
 * Two fingers on the canvas: pinch to zoom, move to pan. Once a pinch starts
 * the wrapper holds both fingers, so they stay tracked when they slide onto
 * the toolbar or the panel (or the shape under them is redrawn), and the
 * finger left after a pinch pans. Whatever the first finger did before the
 * second landed (select, add, delete) is taken back.
 */
function pinchZoom(store) {
  const wrap = document.querySelector('#canvas-wrap');
  const svg = document.querySelector('#canvas');
  if (!wrap || !svg) return;
  const fingers = new Map(); // pointerId → [x, y] on the canvas
  let start = null; // the view and the fingers when they last changed, while a pinch is on
  let first = null; // what the first finger found: { at, selection, depth }
  const UNDO_WITHIN = 400; // ms: a second finger this soon means a pinch, not an edit

  const local = (e) => {
    const r = svg.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const shape = () => {
    const [a, b] = [...fingers.values()];
    if (!b) return { d: 0, mx: a[0], my: a[1] };
    return { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, mx: (a[0] + b[0]) / 2, my: (a[1] + b[1]) / 2 };
  };
  const rebase = () => {
    start = fingers.size ? { view: store.state.view, ...shape() } : null;
  };
  const hold = (id) => {
    try {
      wrap.setPointerCapture(id);
    } catch {
      /* already lifted */
    }
  };

  // a touch that begins with no other finger down: forget any finger whose lift was missed
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType !== 'touch' || !e.isPrimary || !e.isTrusted) return;
      fingers.clear();
      start = null;
    },
    true,
  );

  // capture on the wrapper runs before the editor's own listeners on the svg
  wrap.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType !== 'touch' || !e.isTrusted || !svg.contains(e.target)) return; // not a finger on a button
      if (!fingers.size) first = { at: e.timeStamp, selection: store.state.selection, depth: store.depth };
      fingers.set(e.pointerId, local(e));
      if (fingers.size === 1 && !start) return; // one finger: the editor's
      e.stopPropagation();
      if (!start) {
        // the pinch begins: take the first finger back from the editor (ends its pan, drag or press)…
        const [id] = fingers.keys();
        svg.dispatchEvent(new PointerEvent('pointercancel', { pointerId: id, pointerType: 'touch', bubbles: true }));
        // …and undo what it did on landing
        if (first && e.timeStamp - first.at < UNDO_WITHIN) {
          store.rollback(first.depth);
          if (store.state.selection !== first.selection) store.set({ selection: first.selection });
        }
      }
      for (const id of fingers.keys()) hold(id);
      rebase();
    },
    true,
  );

  const apply = () => {
    const now = shape();
    const v = start.d && now.d ? zoomAt(start.view, now.d / start.d, start.mx, start.my) : start.view;
    store.set({ view: { ...v, ox: v.ox + now.mx - start.mx, oy: v.oy + now.my - start.my } });
  };
  window.addEventListener(
    'pointermove',
    (e) => {
      if (!fingers.has(e.pointerId) || !e.isTrusted) return;
      fingers.set(e.pointerId, local(e));
      if (!start) return;
      e.stopPropagation();
      apply();
    },
    true,
  );
  const lift = (e) => {
    if (!fingers.has(e.pointerId) || !e.isTrusted) return;
    fingers.delete(e.pointerId);
    if (!start) return;
    e.stopPropagation();
    rebase(); // the finger left carries on as a pan
  };
  window.addEventListener('pointerup', lift, true);
  window.addEventListener('pointercancel', lift, true);

  // Safari: never zoom the page itself, even when a finger is on a button
  wrap.addEventListener('gesturestart', (e) => e.preventDefault());
  wrap.addEventListener('gesturechange', (e) => e.preventDefault());
}

const KIND_NAMES = { joint: 'Joint', member: 'Member', support: 'Support', load: 'Load', mload: 'Load' };

/**
 * With the sheet closed, a tap that selects something shows a bar under the
 * drawing: its name, Edit (opens Properties) and Delete.
 */
function selectionBar(app, store, actions) {
  const wrap = document.querySelector('#canvas-wrap');
  const panel = document.querySelector('#panel');
  if (!wrap || !panel) return;
  const bar = document.createElement('div');
  bar.className = 'sel-bar';
  bar.hidden = true;
  bar.innerHTML =
    '<span class="sel-bar-text"></span>' +
    '<button type="button" class="btn btn-outline btn-sm" data-sel="edit">Edit</button>' +
    `<button type="button" class="btn btn-danger btn-sm" data-sel="delete">${icons.delete}<span>Delete</span></button>` +
    `<button type="button" class="icon-btn" data-sel="close" aria-label="Deselect">${icons.x}</button>`;
  wrap.append(bar);
  const text = bar.querySelector('.sel-bar-text');

  // the panel's own heading names the selection ("Joint D", "Point load 20 kN ↓ at B");
  // a selection's heading is the one with a close button
  const name = (sel) => {
    const head = panel.querySelector('.panel-body .panel-head:has([data-action="deselect"])');
    const kind = head?.querySelector('.panel-kind')?.textContent.replace(/\s*·\s*results$/i, '').trim();
    const title = head?.querySelector('.panel-title')?.textContent.trim();
    if (kind && title) return [kind, title];
    const model = store.state.model;
    const label = (model.joints ?? []).concat(model.members ?? []).find((o) => o.id === sel.id)?.label ?? '';
    return [KIND_NAMES[sel.kind] ?? 'Selected', label];
  };
  const update = () => {
    const sel = store.state.selection;
    const show = Boolean(PHONE.matches && sel && app.dataset.sheet === 'closed');
    bar.hidden = !show;
    if (!show) return;
    const [kind, title] = name(sel);
    text.innerHTML = `<b>${esc(kind)}</b> ${esc(title)}`;
  };
  let frame = 0;
  const schedule = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(update); // after the panel has drawn the new selection
  };
  store.subscribe(schedule);
  new MutationObserver(schedule).observe(app, { attributes: true, attributeFilter: ['data-sheet'] });
  PHONE.addEventListener('change', schedule);
  bar.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-sel]');
    if (!btn) return;
    if (btn.dataset.sel === 'edit') {
      store.set({ panelTab: 'properties' });
      panel.querySelector('[data-tab="properties"]')?.click(); // opens the sheet
    } else if (btn.dataset.sel === 'delete') actions.deleteSelection();
    else store.set({ selection: null });
  });
}

/** When a tool is picked on a phone, its hint (there is no status bar) shows for a few seconds. */
function toolHint(store) {
  const wrap = document.querySelector('#canvas-wrap');
  const source = document.querySelector('#status-hint');
  if (!wrap || !source) return;
  const pill = document.createElement('div');
  pill.className = 'tool-hint';
  pill.hidden = true;
  pill.setAttribute('role', 'status');
  wrap.append(pill);
  let tool = store.state.tool;
  let timer = 0;
  const hide = () => {
    clearTimeout(timer);
    pill.hidden = true;
  };
  store.subscribe(() => {
    if (store.state.tool === tool) return;
    tool = store.state.tool;
    if (!PHONE.matches) return;
    requestAnimationFrame(() => {
      const text = touchHint(source.textContent);
      if (!text) return hide();
      pill.textContent = text;
      pill.hidden = false;
      clearTimeout(timer);
      timer = setTimeout(hide, 5000);
    });
  });
  document.querySelector('#canvas').addEventListener('pointerdown', hide);
}
