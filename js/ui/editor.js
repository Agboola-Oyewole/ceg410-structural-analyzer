// Pointer + keyboard interaction on the canvas: tools, snapping, dragging, panning, zooming.

import { toScreen, toWorld, zoomAt } from '../render/viewport.js';
import * as M from '../engine/model.js';

const SNAP_PX = 12;
const DRAG_THRESHOLD_PX = 3;

export const TOOL_KEYS = { v: 'select', j: 'joint', m: 'member', s: 'support', l: 'load', c: 'section', e: 'delete' };

export function createEditor({ svg, store, ui, toast, requestRender, actions }) {
  const st = () => store.state;

  function localPoint(e) {
    const r = svg.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  function hitTarget(target) {
    const el = target?.closest?.('[data-kind]');
    return el ? { kind: el.dataset.kind, id: el.dataset.id, joint: el.dataset.joint ?? null } : null;
  }

  function nearestJoint(sx, sy, excludeId = null) {
    const { model, view } = st();
    let best = null;
    let bestDist = SNAP_PX;
    for (const j of model.joints) {
      if (j.id === excludeId) continue;
      const [jx, jy] = toScreen(view, j.x, j.y);
      const d = Math.hypot(jx - sx, jy - sy);
      if (d <= bestDist) {
        bestDist = d;
        best = j;
      }
    }
    return best;
  }

  /** Cursor → world point, snapping to nearby joints first, then the grid. */
  function snapPoint(sx, sy, { joints = true, excludeId = null } = {}) {
    if (joints) {
      const j = nearestJoint(sx, sy, excludeId);
      if (j) return { x: j.x, y: j.y, joint: j };
    }
    const { view, settings } = st();
    let [x, y] = toWorld(view, sx, sy);
    if (settings.snap) {
      x = Math.round(x / settings.grid) * settings.grid;
      y = Math.round(y / settings.grid) * settings.grid;
    } else {
      x = Math.round(x * 1000) / 1000;
      y = Math.round(y * 1000) / 1000;
    }
    x = Math.round(x * 1e6) / 1e6 || 0;
    y = Math.round(y * 1e6) / 1e6 || 0;
    // A grid point that already holds a joint means that joint.
    if (joints) {
      const existing = M.findJointAt(st().model, x, y);
      if (existing && existing.id !== excludeId) return { x, y, joint: existing };
    }
    return { x, y, joint: null };
  }

  function tryCommit(label, mutate) {
    try {
      return store.commit(label, mutate);
    } catch (err) {
      if (err instanceof M.ModelError) toast(err.message, 'error');
      else {
        console.error(err);
        toast('Something went wrong. The change was undone.', 'error');
      }
      return null;
    }
  }

  const selectJoint = (id) => store.set({ selection: id ? { kind: 'joint', id } : null });

  // ───────── tool handlers ─────────

  function onSelectDown(e, sx, sy, hit) {
    if (hit?.kind === 'joint') {
      selectJoint(hit.id);
      ui.drag = { type: 'joint', id: hit.id, sx, sy, moved: false };
      svg.setPointerCapture(e.pointerId);
      store.beginLive('Move joint');
      return;
    }
    if (hit?.kind === 'member') return store.set({ selection: { kind: 'member', id: hit.id } });
    if (hit?.kind === 'support' || hit?.kind === 'load') return selectJoint(hit.joint);
    store.set({ selection: null });
    startPan(e, sx, sy);
  }

  function onJointToolDown(sx, sy) {
    const p = snapPoint(sx, sy);
    if (p.joint) return selectJoint(p.joint.id);
    const joint = tryCommit('Add joint', (m) => M.addJoint(m, p.x, p.y));
    if (joint) selectJoint(joint.id);
  }

  function onMemberToolDown(sx, sy) {
    const p = snapPoint(sx, sy);
    const start = ui.chainStart ? M.jointById(st().model, ui.chainStart) : null;

    if (!start) {
      const joint = p.joint ?? tryCommit('Add joint', (m) => M.addJoint(m, p.x, p.y));
      if (joint) ui.chainStart = joint.id;
      requestRender();
      return;
    }
    if (p.joint?.id === start.id) {
      ui.chainStart = null; // clicking the start joint again finishes the chain
      requestRender();
      return;
    }
    const result = tryCommit('Add member', (m) => {
      const end = p.joint ? M.jointById(m, p.joint.id) : M.addJoint(m, p.x, p.y);
      const member = M.addMember(m, start.id, end.id);
      return { end, member };
    });
    if (result) {
      ui.chainStart = result.end.id;
      store.set({ selection: { kind: 'member', id: result.member.id } });
    } else if (p.joint) {
      ui.chainStart = p.joint.id; // member existed already, keep drawing from there
      requestRender();
    }
  }

  function jointUnderCursor(sx, sy, hit) {
    if (hit?.kind === 'joint') return hit.id;
    if (hit?.joint) return hit.joint;
    return nearestJoint(sx, sy)?.id ?? null;
  }

  function onSupportDown(sx, sy, hit) {
    const jointId = jointUnderCursor(sx, sy, hit);
    if (!jointId) return toast('Click on a joint to add a support.');
    const type = st().toolOptions.supportType;
    if (tryCommit('Add support', (m) => M.setSupport(m, jointId, type)) !== null) selectJoint(jointId);
  }

  function onLoadDown(sx, sy, hit) {
    const jointId = jointUnderCursor(sx, sy, hit);
    if (!jointId) return toast('Click on a joint to apply the load.');
    const { Fx, Fy } = st().toolOptions;
    if (Fx === 0 && Fy === 0) return toast('Set Fx or Fy in the bar above first.');
    if (tryCommit('Add load', (m) => M.setLoad(m, jointId, Fx, Fy)) !== null) selectJoint(jointId);
  }

  const DELETE_LABELS = { joint: 'Delete joint', member: 'Delete member', support: 'Delete support', load: 'Delete load' };
  function onDeleteDown(hit) {
    if (!hit) return;
    tryCommit(DELETE_LABELS[hit.kind], (m) => M.removeEntity(m, hit.kind, hit.id));
  }

  // Section tool: drag to draw the cut; a plain click picks which side is the free body.
  function onSectionDown(e, sx, sy) {
    const [x, y] = toWorld(st().view, sx, sy);
    ui.drag = { type: 'cut', sx, sy, x1: x, y1: y, x2: x, y2: y, moved: false };
    svg.setPointerCapture(e.pointerId);
  }

  function finishCut(d) {
    if (d.moved) {
      const { panelTab } = st();
      store.set({ cut: { x1: d.x1, y1: d.y1, x2: d.x2, y2: d.y2, side: null }, panelTab: panelTab === 'properties' ? 'results' : panelTab });
      return;
    }
    const cut = st().cut;
    if (!cut) return toast('Drag a line across the truss to cut it.');
    const s = Math.sign((cut.x2 - cut.x1) * (d.y1 - cut.y1) - (cut.y2 - cut.y1) * (d.x1 - cut.x1));
    if (s) store.set({ cut: { ...cut, side: s } });
  }

  function startPan(e, sx, sy) {
    const { view } = st();
    ui.drag = { type: 'pan', sx, sy, ox: view.ox, oy: view.oy };
    svg.setPointerCapture(e.pointerId);
    requestRender();
  }

  // ───────── pointer events ─────────

  svg.addEventListener('pointerdown', (e) => {
    if (e.button === 2) return;
    svg.focus({ preventScroll: true });
    const [sx, sy] = localPoint(e);
    if (e.button === 1 || ui.spaceDown) {
      e.preventDefault();
      return startPan(e, sx, sy);
    }
    if (e.button !== 0) return;
    const hit = hitTarget(e.target);
    switch (st().tool) {
      case 'select':
        return onSelectDown(e, sx, sy, hit);
      case 'joint':
        return onJointToolDown(sx, sy);
      case 'member':
        return onMemberToolDown(sx, sy);
      case 'support':
        return onSupportDown(sx, sy, hit);
      case 'load':
        return onLoadDown(sx, sy, hit);
      case 'section':
        return onSectionDown(e, sx, sy);
      case 'delete':
        return onDeleteDown(hit);
    }
  });

  svg.addEventListener('pointermove', (e) => {
    const [sx, sy] = localPoint(e);
    const { view, tool } = st();
    ui.cursor = { sx, sy };
    ui.world = toWorld(view, sx, sy);
    const d = ui.drag;

    if (d?.type === 'pan') {
      store.set({ view: { ...view, ox: d.ox + (sx - d.sx), oy: d.oy + (sy - d.sy) } });
      return;
    }
    if (d?.type === 'cut') {
      if (!d.moved && Math.hypot(sx - d.sx, sy - d.sy) < 8) return;
      d.moved = true;
      [d.x2, d.y2] = toWorld(view, sx, sy);
      requestRender('overlay');
      return;
    }
    if (d?.type === 'joint') {
      if (!d.moved && Math.hypot(sx - d.sx, sy - d.sy) < DRAG_THRESHOLD_PX) return;
      d.moved = true;
      const p = snapPoint(sx, sy, { joints: false });
      try {
        store.liveUpdate((m) => M.moveJoint(m, d.id, p.x, p.y));
      } catch {
        /* would overlap another joint: stay at the last valid position */
      }
      return;
    }

    ui.snap = tool === 'joint' || tool === 'member' ? snapPoint(sx, sy) : null;
    ui.hoverJoint = tool === 'support' || tool === 'load' ? jointUnderCursor(sx, sy, hitTarget(e.target)) : null;
    if (ui.snap) ui.world = [ui.snap.x, ui.snap.y];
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
    if (d.type === 'joint') store.endLive();
    if (d.type === 'cut') finishCut(d);
    requestRender();
  }
  svg.addEventListener('pointerup', endDrag);
  svg.addEventListener('pointercancel', endDrag);

  svg.addEventListener('pointerleave', () => {
    if (ui.drag) return;
    ui.cursor = null;
    ui.world = null;
    ui.snap = null;
    ui.hoverJoint = null;
    requestRender('overlay');
  });

  svg.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (ui.chainStart) {
      ui.chainStart = null;
      requestRender();
    }
  });

  // Pinch / ctrl+wheel / mouse wheel zooms; two-finger trackpad scroll pans.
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
        store.set({ view: zoomAt(view, Math.exp(-dy * sensitivity), sx, sy) });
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
      if (ui.chainStart) ui.chainStart = null;
      else if (st().tool === 'section' && st().cut) store.set({ cut: null });
      else if (st().selection) store.set({ selection: null });
      else if (st().tool !== 'select') actions.setTool('select');
      requestRender();
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      return actions.deleteSelection();
    }
    if (TOOL_KEYS[key]) return actions.setTool(TOOL_KEYS[key]);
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
    if (ui.drag?.type === 'joint') store.endLive();
    ui.drag = null;
    requestRender();
  });
}
