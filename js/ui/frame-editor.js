// Frames page: pointer + keyboard on the canvas. Like the truss editor
// (joints, members, supports, joint loads), plus loads on members: click a
// member for a point load or a full-length distributed load, or drag along
// it for part of it.

import { toScreen, toWorld, zoomAt } from '../render/viewport.js';
import * as M from '../engine/model.js';
import * as F from '../engine/frame.js';

const SNAP_PX = 12;
const MEMBER_PX = 10;
const DRAG_THRESHOLD_PX = 3;

export const FRAME_TOOL_KEYS = { v: 'select', j: 'joint', m: 'member', s: 'support', l: 'load', p: 'point', u: 'udl', e: 'delete' };

export function createFrameEditor({ svg, store, ui, toast, requestRender, actions }) {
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
      if (d <= bestDist) [best, bestDist] = [j, d];
    }
    return best;
  }

  const gridRound = (v) => {
    const { settings } = st();
    const r = settings.snap ? Math.round(v / settings.grid) * settings.grid : Math.round(v * 1000) / 1000;
    return Math.round(r * 1e6) / 1e6 || 0;
  };

  /** Cursor → world point: a nearby joint, else the grid. From a start joint, kept horizontal or vertical. */
  function snapPoint(sx, sy, { joints = true, excludeId = null, from = null } = {}) {
    if (joints) {
      const j = nearestJoint(sx, sy, excludeId);
      if (j) return { x: j.x, y: j.y, joint: j };
    }
    let [x, y] = toWorld(st().view, sx, sy);
    x = gridRound(x);
    y = gridRound(y);
    if (from) {
      // members are horizontal or vertical: lock to the nearer axis
      if (Math.abs(x - from.x) >= Math.abs(y - from.y)) y = from.y;
      else x = from.x;
    }
    if (joints) {
      const existing = M.findJointAt(st().model, x, y);
      if (existing && existing.id !== excludeId) return { x, y, joint: existing };
    }
    return { x, y, joint: null };
  }

  /** The member under the cursor and the distance along it (from its left / bottom end), on the grid. */
  function memberAt(sx, sy, hit) {
    const { model, view } = st();
    let best = null;
    let bestD = MEMBER_PX;
    for (const m of model.members) {
      const ax = F.memberAxis(model, m);
      const [a, b] = [toScreen(view, ax.start.x, ax.start.y), toScreen(view, ax.end.x, ax.end.y)];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((sx - a[0]) * dx + (sy - a[1]) * dy) / l2));
      const d = Math.hypot(sx - (a[0] + t * dx), sy - (a[1] + t * dy));
      const preferred = hit?.kind === 'member' && hit.id === m.id;
      if (preferred || d < bestD) {
        bestD = preferred ? -1 : d;
        const a0 = Math.max(0, Math.min(ax.L, gridRound(t * ax.L)));
        best = { member: m.id, a: a0, L: ax.L };
      }
    }
    return best;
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

  // ───────── tools ─────────

  function onSelectDown(e, sx, sy, hit) {
    if (hit?.kind === 'joint') {
      selectJoint(hit.id);
      ui.drag = { type: 'joint', id: hit.id, sx, sy, moved: false };
      svg.setPointerCapture(e.pointerId);
      store.beginLive('Move joint');
      return;
    }
    if (hit?.kind === 'member' || hit?.kind === 'mload') return store.set({ selection: { kind: hit.kind, id: hit.id } });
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
    const start = ui.chainStart ? M.jointById(st().model, ui.chainStart) : null;
    const p = snapPoint(sx, sy, { from: start });
    if (!start) {
      const joint = p.joint ?? tryCommit('Add joint', (m) => M.addJoint(m, p.x, p.y));
      if (joint) ui.chainStart = joint.id;
      requestRender();
      return;
    }
    if (p.joint?.id === start.id) {
      ui.chainStart = null;
      requestRender();
      return;
    }
    const k = st().toolOptions.k;
    const result = tryCommit('Add member', (m) => {
      const end = p.joint ? M.jointById(m, p.joint.id) : M.addJoint(m, p.x, p.y);
      const member = F.addMember(m, start.id, end.id, { k });
      return { end, member };
    });
    if (result) {
      ui.chainStart = result.end.id;
      store.set({ selection: { kind: 'member', id: result.member.id } });
      const ax = F.memberAxis(st().model, result.member);
      if (!ax.horizontal && !ax.vertical) toast('Slope-deflection here takes horizontal and vertical members only.', 'error');
    } else if (p.joint) {
      ui.chainStart = p.joint.id;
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
    if (tryCommit('Add support', (m) => F.setSupport(m, jointId, type)) !== null) selectJoint(jointId);
  }

  function onLoadDown(sx, sy, hit) {
    const jointId = jointUnderCursor(sx, sy, hit);
    if (!jointId) return toast('Click on a joint to apply the load. For a load on a member, use P or U.');
    const { Fx, Fy, Mj } = st().toolOptions;
    if (!Fx && !Fy && !Mj) return toast('Set Fx, Fy or M in the bar above first.');
    if (tryCommit('Add load', (m) => F.setJointLoad(m, jointId, Fx, Fy, Mj)) !== null) selectJoint(jointId);
  }

  function onPointDown(sx, sy, hit) {
    const at = memberAt(sx, sy, hit);
    if (!at) return toast('Click on a member to add the point load.');
    const P = st().toolOptions.P;
    if (!P) return toast('Set P in the bar above first.');
    const l = tryCommit('Add point load', (m) => F.addMemberLoad(m, at.member, { type: 'point', a: at.a, P }));
    if (l) store.set({ selection: { kind: 'mload', id: l.id } });
  }

  function onUdlDown(e, sx, sy, hit) {
    const at = memberAt(sx, sy, hit);
    if (!at) return toast('Click a member for a load along all of it, or drag along it for part.');
    ui.drag = { type: 'udl', member: at.member, a0: at.a, a: at.a, sx, sy, moved: false };
    svg.setPointerCapture(e.pointerId);
    requestRender('overlay');
  }

  function finishUdl(d) {
    const { w1, w2 } = st().toolOptions;
    if (!w1 && !w2) return toast('Set w in the bar above first.');
    const L = F.memberAxis(st().model, M.memberById(st().model, d.member)).L;
    let [x1, x2] = d.moved ? [Math.min(d.a0, d.a), Math.max(d.a0, d.a)] : [0, L];
    if (x2 - x1 < 1e-6) [x1, x2] = [0, L];
    const l = tryCommit('Add distributed load', (m) => F.addMemberLoad(m, d.member, { type: 'udl', x1, x2, w1, w2 }));
    if (l) store.set({ selection: { kind: 'mload', id: l.id } });
  }

  const DELETE_LABELS = { joint: 'Delete joint', member: 'Delete member', support: 'Delete support', load: 'Delete load', mload: 'Delete load' };
  function onDeleteDown(hit) {
    if (!hit) return;
    tryCommit(DELETE_LABELS[hit.kind], (m) => F.removeEntity(m, hit.kind, hit.id));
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
      case 'point':
        return onPointDown(sx, sy, hit);
      case 'udl':
        return onUdlDown(e, sx, sy, hit);
      case 'delete':
        return onDeleteDown(hit);
    }
  });

  svg.addEventListener('pointermove', (e) => {
    const [sx, sy] = localPoint(e);
    const { view, tool, model } = st();
    ui.cursor = { sx, sy };
    ui.world = toWorld(view, sx, sy);
    const d = ui.drag;

    if (d?.type === 'pan') {
      store.set({ view: { ...view, ox: d.ox + (sx - d.sx), oy: d.oy + (sy - d.sy) } });
      return;
    }
    if (d?.type === 'joint') {
      if (!d.moved && Math.hypot(sx - d.sx, sy - d.sy) < DRAG_THRESHOLD_PX) return;
      d.moved = true;
      const p = snapPoint(sx, sy, { joints: false });
      try {
        store.liveUpdate((m) => F.moveJoint(m, d.id, p.x, p.y));
      } catch {
        /* would overlap another joint: stay put */
      }
      return;
    }
    if (d?.type === 'udl') {
      const m = M.memberById(model, d.member);
      if (m) {
        const ax = F.memberAxis(model, m);
        const [a, b] = [toScreen(view, ax.start.x, ax.start.y), toScreen(view, ax.end.x, ax.end.y)];
        const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
        const t = Math.max(0, Math.min(1, ((sx - a[0]) * dx + (sy - a[1]) * dy) / (dx * dx + dy * dy || 1)));
        d.a = Math.max(0, Math.min(ax.L, gridRound(t * ax.L)));
        if (Math.hypot(sx - d.sx, sy - d.sy) > 6) d.moved = true;
      }
      requestRender('overlay');
      return;
    }

    const start = tool === 'member' && ui.chainStart ? M.jointById(model, ui.chainStart) : null;
    ui.snap = tool === 'joint' || tool === 'member' ? snapPoint(sx, sy, { from: start }) : null;
    ui.hoverJoint = tool === 'support' || tool === 'load' ? jointUnderCursor(sx, sy, hitTarget(e.target)) : null;
    ui.memberHover = tool === 'point' || tool === 'udl' ? memberAt(sx, sy, hitTarget(e.target)) : null;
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
    if (d.type === 'udl') finishUdl(d);
    requestRender();
  }
  svg.addEventListener('pointerup', endDrag);
  svg.addEventListener('pointercancel', endDrag);

  svg.addEventListener('pointerleave', () => {
    if (ui.drag) return;
    Object.assign(ui, { cursor: null, world: null, snap: null, hoverJoint: null, memberHover: null });
    requestRender('overlay');
  });

  svg.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (ui.chainStart) {
      ui.chainStart = null;
      requestRender();
    }
  });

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
      else if (st().selection) store.set({ selection: null });
      else if (st().tool !== 'select') actions.setTool('select');
      requestRender();
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      return actions.deleteSelection();
    }
    if (FRAME_TOOL_KEYS[key]) return actions.setTool(FRAME_TOOL_KEYS[key]);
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
