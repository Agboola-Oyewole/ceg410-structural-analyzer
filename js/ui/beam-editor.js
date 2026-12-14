// Pointer + keyboard interaction on the beam canvas: place supports and loads
// along the beam, drag them, stretch the span, pan and zoom.

import { toScreen, toWorld, zoomAt } from '../render/viewport.js';
import * as B from '../engine/beam.js';
import { keyPoints } from '../engine/beam.js';
import { TAP_SLOP, isTouch, pick } from '../core/touch.js';

const MAGNET = { mouse: 9, touch: 16 }; // snap onto an existing key point within this distance
const ITEM_REACH = { mouse: 0, touch: 26 }; // a finger picks the nearest support or load this close
const REACH_PX = 170; // clicks further than this from the beam pan instead

export const BEAM_TOOL_KEYS = { v: 'select', s: 'support', p: 'point', u: 'udl', m: 'moment', e: 'delete' };

export function createBeamEditor({ svg, store, ui, toast, requestRender, actions }) {
  const st = () => store.state;

  const localPoint = (e) => {
    const r = svg.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const hitTarget = (target) => {
    const el = target?.closest?.('[data-kind]');
    return el ? { kind: el.dataset.kind, id: el.dataset.id ?? null } : null;
  };
  const nearBeam = (sy) => Math.abs(sy - st().view.oy) <= REACH_PX;

  /** Cursor → position along the beam: existing key points first, then the grid. */
  function snapX(sx, { clamp = true, magnet = true, exclude = null } = {}) {
    const { view, settings, model } = st();
    const L = model.L;
    let x = toWorld(view, sx, 0)[0];
    if (magnet) {
      const others = exclude ? { L, supports: model.supports.filter((q) => q.id !== exclude), loads: model.loads.filter((q) => q.id !== exclude) } : model;
      const near = keyPoints(others).find((p) => Math.abs(toScreen(view, p.x, 0)[0] - sx) <= pick(MAGNET, ui.touch));
      if (near) return near.x;
    }
    x = settings.snap ? Math.round(x / settings.grid) * settings.grid : Math.round(x * 1000) / 1000;
    x = Math.round(x * 1e6) / 1e6 || 0;
    return clamp ? Math.min(L, Math.max(0, x)) : x;
  }

  function tryCommit(label, mutate) {
    try {
      return store.commit(label, mutate);
    } catch (err) {
      if (err instanceof B.BeamError) toast(err.message, 'error');
      else {
        console.error(err);
        toast('Something went wrong. The change was undone.', 'error');
      }
      return null;
    }
  }

  const select = (kind, id) => store.set({ selection: id ? { kind, id } : null });

  /** What a press picks. A finger gets the beam's end, or the nearest support or load, within its reach. */
  function pickAt(sx, sy, hit) {
    if (!ui.touch || (hit && hit.kind !== 'beam')) return hit;
    const { model, view } = st();
    const reach = ITEM_REACH.touch;
    const dy = sy - view.oy;
    if (Math.abs(dy) > 90) return hit;
    const [ex] = toScreen(view, model.L, 0);
    if (Math.hypot(sx - ex, dy) <= reach) return { kind: 'end', id: null };
    const X = (x) => toScreen(view, x, 0)[0];
    let best = null;
    let bestD = reach;
    // supports hang below the beam and loads stand above it: prefer the side pressed
    const consider = (kind, id, d, below) => {
      const score = d + (below === dy > 0 ? 0 : 12);
      if (score < bestD) [best, bestD] = [{ kind, id }, score];
    };
    for (const q of model.supports) consider('support', q.id, Math.abs(X(q.x) - sx), true);
    for (const l of model.loads) {
      const d = l.type === 'udl' ? Math.max(0, X(Math.min(l.x1, l.x2)) - sx, sx - X(Math.max(l.x1, l.x2))) : Math.abs(X(l.x) - sx);
      consider('load', l.id, d, false);
    }
    return best ?? hit;
  }

  function startPan(e, sx, sy) {
    const { view } = st();
    ui.drag = { type: 'pan', sx, sy, ox: view.ox, oy: view.oy, moved: false };
    svg.setPointerCapture(e.pointerId);
    requestRender();
  }

  // ───────── tools ─────────

  function onSelectDown(e, sx, sy, hit) {
    if (hit?.kind === 'support' || hit?.kind === 'load') {
      select(hit.kind, hit.id);
      const item = B.itemById(st().model, hit.id);
      const base = structuredClone(item);
      const x0 = toWorld(st().view, sx, 0)[0];
      ui.drag = {
        type: 'item',
        id: hit.id,
        sx,
        sy,
        x0,
        base,
        moved: false,
        xs: () => {
          const it = B.itemById(st().model, hit.id);
          return !it ? [] : it.type === 'udl' ? [it.x1, it.x2] : [it.x];
        },
      };
      svg.setPointerCapture(e.pointerId);
      store.beginLive(hit.kind === 'support' ? 'Move support' : 'Move load');
      return;
    }
    if (hit?.kind === 'end') {
      ui.drag = { type: 'end', sx, sy, base: structuredClone(st().model), moved: false };
      svg.setPointerCapture(e.pointerId);
      store.beginLive('Change span');
      return;
    }
    store.set({ selection: null });
    startPan(e, sx, sy);
  }

  function moveItem(d, sx) {
    const { model } = st();
    const it = B.itemById(model, d.id);
    if (!it) return;
    if (d.base.type === 'udl') {
      // keep the length; snap the start
      const len = d.base.x2 - d.base.x1;
      const dx = toWorld(st().view, sx, 0)[0] - d.x0;
      let x1 = snapX(toScreen(st().view, d.base.x1 + dx, 0)[0], { magnet: false });
      x1 = Math.min(Math.max(0, x1), model.L - len);
      store.liveUpdate(() => Object.assign(it, { x1, x2: Math.round((x1 + len) * 1e6) / 1e6 }));
      return;
    }
    const x = snapX(toScreen(st().view, d.base.x + (toWorld(st().view, sx, 0)[0] - d.x0), 0)[0], { exclude: d.id });
    const isSupport = d.base.type in B.BEAM_SUPPORTS;
    if (isSupport && model.supports.some((q) => q.id !== it.id && Math.abs(q.x - x) < 1e-6)) return; // one support per point
    store.liveUpdate(() => (it.x = x));
  }

  function stretch(d, sx) {
    const L = Math.max(st().settings.grid, snapX(sx, { clamp: false, magnet: false }));
    if (Math.abs(L - st().model.L) < 1e-9) return;
    store.liveUpdate((m) => {
      const fresh = structuredClone(d.base);
      B.setLength(fresh, L);
      Object.assign(m, fresh);
    });
  }

  // Supports, point loads and couples go where the pointer lifts, so a finger
  // can slide along the beam (the x = … tag above shows where) first.
  function onAddDown(e, sx, sy) {
    const { tool, toolOptions: o } = st();
    if (!nearBeam(sy)) return startPan(e, sx, sy);
    if (tool === 'point' && !o.P) return toast('Set P in the bar above first.');
    if (tool === 'moment' && !o.M) return toast('Set M in the bar above first.');
    if (tool === 'udl') return addAt(snapX(sx), e, sx, sy);
    ui.press = { id: e.pointerId };
    ui.beamX = snapX(sx);
    svg.setPointerCapture(e.pointerId);
    requestRender('overlay');
  }

  function endPress(e) {
    ui.press = null;
    try {
      svg.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    addAt(snapX(localPoint(e)[0]));
    if (ui.touch) ui.beamX = null; // a lifted finger leaves no hover
    requestRender();
  }

  function addAt(x, e, sx, sy) {
    const { tool, toolOptions: o } = st();
    if (tool === 'support') {
      const s = tryCommit('Add support', (m) => B.addSupport(m, x, o.supportType));
      if (s) select('support', s.id);
    } else if (tool === 'point') {
      const l = tryCommit('Add point load', (m) => B.addLoad(m, { type: 'point', x, P: o.P }));
      if (l) select('load', l.id);
    } else if (tool === 'moment') {
      const l = tryCommit('Add moment', (m) => B.addLoad(m, { type: 'moment', x, M: o.M }));
      if (l) select('load', l.id);
    } else if (tool === 'udl') {
      if (!o.w1 && !o.w2) return toast('Set w in the bar above first.');
      ui.drag = { type: 'udl', sx, sy, x1: x, x2: x };
      svg.setPointerCapture(e.pointerId);
      requestRender('overlay');
    }
  }

  function finishUdl(d) {
    const [x1, x2] = [Math.min(d.x1, d.x2), Math.max(d.x1, d.x2)];
    if (x2 - x1 < 1e-6) return toast('Drag along the beam to spread the load.');
    const { w1, w2 } = st().toolOptions;
    const l = tryCommit('Add distributed load', (m) => B.addLoad(m, { type: 'udl', x1, x2, w1, w2 }));
    if (l) select('load', l.id);
  }

  function onDeleteDown(hit) {
    if (hit?.kind !== 'support' && hit?.kind !== 'load') return;
    tryCommit(hit.kind === 'support' ? 'Delete support' : 'Delete load', (m) => B.removeItem(m, hit.id));
  }

  // ───────── pointer events ─────────

  svg.addEventListener('pointerdown', (e) => {
    if (e.button === 2) return;
    svg.focus({ preventScroll: true });
    ui.touch = isTouch(e);
    const [sx, sy] = localPoint(e);
    if (e.button === 1 || ui.spaceDown) {
      e.preventDefault();
      return startPan(e, sx, sy);
    }
    if (e.button !== 0 || ui.press || ui.drag) return;
    const hit = pickAt(sx, sy, hitTarget(e.target));
    const { tool } = st();
    if (tool === 'select') return onSelectDown(e, sx, sy, hit);
    if (tool === 'delete') return hit ? onDeleteDown(hit) : startPan(e, sx, sy);
    return onAddDown(e, sx, sy);
  });

  svg.addEventListener('pointermove', (e) => {
    const [sx, sy] = localPoint(e);
    const { view, tool } = st();
    ui.touch = isTouch(e);
    ui.cursor = { sx, sy };
    ui.world = toWorld(view, sx, sy);
    const d = ui.drag;

    if (ui.press) {
      if (ui.press.id === e.pointerId) {
        ui.beamX = snapX(sx);
        requestRender('overlay');
      }
      return;
    }
    if (d?.type === 'pan') {
      store.set({ view: { ...view, ox: d.ox + (sx - d.sx), oy: d.oy + (sy - d.sy) } });
      return;
    }
    if (d?.type === 'udl') {
      d.x2 = snapX(sx);
      ui.beamX = d.x2;
      requestRender('overlay');
      return;
    }
    if (d?.type === 'item' || d?.type === 'end') {
      ui.beamX = null;
      if (!d.moved && Math.hypot(sx - d.sx, sy - d.sy) < pick(TAP_SLOP, ui.touch)) return;
      d.moved = true;
      if (d.type === 'item') moveItem(d, sx);
      else stretch(d, sx);
      requestRender('overlay');
      return;
    }
    ui.beamX = ['support', 'point', 'udl', 'moment'].includes(tool) && nearBeam(sy) ? snapX(sx) : null;
    requestRender('overlay');
  });

  function endDrag(e) {
    const d = ui.drag;
    if (!d) return;
    ui.drag = null;
    try {
      svg.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    if (d.type === 'item' || d.type === 'end') store.endLive();
    if (d.type === 'udl') finishUdl(d);
    requestRender();
  }
  svg.addEventListener('pointerup', (e) => (ui.press?.id === e.pointerId ? endPress(e) : endDrag(e)));
  // a second finger (pinch) cancels the first: nothing is added
  svg.addEventListener('pointercancel', (e) => {
    if (ui.press?.id === e.pointerId) {
      ui.press = null;
      ui.beamX = null;
      return requestRender();
    }
    if (ui.drag?.type === 'udl') ui.drag = null; // nor is a half-dragged load
    endDrag(e);
  });

  svg.addEventListener('pointerleave', () => {
    if (ui.drag || ui.press) return;
    ui.cursor = null;
    ui.world = null;
    ui.beamX = null;
    requestRender('overlay');
  });

  svg.addEventListener('contextmenu', (e) => e.preventDefault());

  svg.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const [sx, sy] = localPoint(e);
      const { view } = st();
      const lineMode = e.deltaMode === 1;
      const mouseWheel = lineMode || (e.deltaX === 0 && Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 50);
      if (e.ctrlKey || e.metaKey || mouseWheel) {
        const dy = lineMode ? e.deltaY * 33 : e.deltaY;
        const sensitivity = e.ctrlKey && !mouseWheel ? 0.01 : 0.0015;
        store.set({ view: zoomAt(view, Math.exp(-dy * sensitivity), sx, view.oy) }); // keep the beam line still
      } else {
        store.set({ view: { ...view, ox: view.ox - e.deltaX, oy: view.oy - e.deltaY } });
      }
    },
    { passive: false },
  );

  // ───────── keyboard ─────────

  window.addEventListener('keydown', (e) => {
    const typing = e.target.closest?.('input, textarea, select, [contenteditable="true"]');
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.toLowerCase();
    if (typing) {
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    if (mod && key === 'z') {
      e.preventDefault();
      return e.shiftKey ? actions.redo() : actions.undo();
    }
    if (mod && key === 'y') {
      e.preventDefault();
      return actions.redo();
    }
    if (mod && key === 's') {
      e.preventDefault();
      return actions.save();
    }
    if (mod && key === 'o') {
      e.preventDefault();
      return actions.open();
    }
    if (mod || e.altKey) return;
    if (e.key === ' ') {
      e.preventDefault();
      if (!ui.spaceDown) {
        ui.spaceDown = true;
        requestRender();
      }
      return;
    }
    if (e.key === 'Escape') {
      ui.press = null;
      if (ui.drag?.type === 'udl') ui.drag = null;
      else if (st().selection) store.set({ selection: null });
      else if (st().tool !== 'select') actions.setTool('select');
      requestRender();
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      return actions.deleteSelection();
    }
    if (BEAM_TOOL_KEYS[key]) return actions.setTool(BEAM_TOOL_KEYS[key]);
    if (key === 'r') return actions.toggleResults();
    if (key === 'f') return actions.fit();
    if (key === 'g') return actions.toggleSnap();
    if (e.key === '=' || e.key === '+') return actions.zoomBy(1.25);
    if (e.key === '-' || e.key === '_') return actions.zoomBy(0.8);
    if (e.key === '0') return actions.resetZoom();
  });

  window.addEventListener('keyup', (e) => {
    if (e.key === ' ' && ui.spaceDown) {
      ui.spaceDown = false;
      requestRender();
    }
  });

  window.addEventListener('blur', () => {
    ui.spaceDown = false;
    if (ui.drag?.type === 'item' || ui.drag?.type === 'end') store.endLive();
    ui.drag = null;
    ui.press = null;
    requestRender();
  });
}
