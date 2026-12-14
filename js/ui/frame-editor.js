// Frames page: pointer + keyboard on the canvas. Like the truss editor
// (joints, members, supports, joint loads), plus loads on members: click a
// member for a point load or a full-length distributed load, or drag along
// it for part of it.

import { toScreen, toWorld, zoomAt } from '../render/viewport.js';
import * as M from '../engine/model.js';
import * as F from '../engine/frame.js';
import { JOINT_REACH, MEMBER_REACH, TAP_SLOP, DRAW_SLOP, isTouch, pick } from '../core/touch.js';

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
    let bestDist = pick(JOINT_REACH, ui.touch);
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
    let bestD = pick(MEMBER_REACH, ui.touch);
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

  /** What a press picks. A finger gets the nearest joint, then member, within its reach. */
  function pickAt(sx, sy, hit) {
    if (!ui.touch || (hit && hit.kind !== 'member')) return hit;
    const j = nearestJoint(sx, sy);
    if (j) return { kind: 'joint', id: j.id, joint: null };
    if (hit) return hit;
    const at = memberAt(sx, sy, null);
    return at ? { kind: 'member', id: at.member, joint: null } : null;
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

  // Joint, Member and Point load tools act when the pointer lifts, so a
  // finger can slide to the right spot first. Dragging with the Member tool
  // draws one member from where the press began to where it ends.
  function startPress(e, sx, sy, extra = {}) {
    ui.press = { id: e.pointerId, sx, sy, moved: false, ...extra };
    if (st().tool !== 'point') ui.snap = snapPoint(sx, sy, { from: chainJoint() });
    svg.setPointerCapture(e.pointerId);
    requestRender('overlay');
  }

  const chainJoint = () => (ui.chainStart ? M.jointById(st().model, ui.chainStart) : null);

  /** Where a member drawn by this press starts: the chain's end joint, or the point pressed. */
  function pressStart(pr) {
    const down = snapPoint(pr.sx, pr.sy);
    const chain = chainJoint();
    return chain && down.joint?.id === chain.id ? { chain, down } : { chain: null, down };
  }

  function movePress(pr, sx, sy) {
    const { tool } = st();
    if (!pr.moved && Math.hypot(sx - pr.sx, sy - pr.sy) >= pick(DRAW_SLOP, ui.touch)) pr.moved = true;
    if (tool === 'point') {
      ui.memberHover = memberAt(sx, sy, { kind: 'member', id: pr.member }); // slide along the member pressed
    } else if (tool === 'member' && pr.moved) {
      const { chain, down } = pressStart(pr);
      ui.drawFrom = chain ? null : { x: down.x, y: down.y };
      ui.snap = snapPoint(sx, sy, { from: chain ?? down });
    } else if (tool === 'member') {
      ui.snap = snapPoint(pr.sx, pr.sy, { from: chainJoint() });
    } else {
      ui.snap = snapPoint(sx, sy);
    }
    if (ui.snap) ui.world = [ui.snap.x, ui.snap.y];
    requestRender('overlay');
  }

  function endPress(e) {
    const pr = ui.press;
    ui.press = null;
    ui.drawFrom = null;
    try {
      svg.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    const [sx, sy] = localPoint(e);
    const { tool } = st();
    if (tool === 'joint') placeJoint(snapPoint(sx, sy));
    else if (tool === 'point') addPointLoad(memberAt(sx, sy, { kind: 'member', id: pr.member }));
    else if (pr.moved) drawMember(pr, sx, sy);
    else chainTo(snapPoint(pr.sx, pr.sy, { from: chainJoint() }));
    if (ui.touch) Object.assign(ui, { snap: null, memberHover: null }); // a lifted finger leaves no hover
    requestRender();
  }

  function cancelPress() {
    Object.assign(ui, { press: null, drawFrom: null, snap: null, memberHover: null });
    requestRender();
  }

  function placeJoint(p) {
    if (p.joint) return selectJoint(p.joint.id);
    const joint = tryCommit('Add joint', (m) => M.addJoint(m, p.x, p.y));
    if (joint) selectJoint(joint.id);
  }

  /** A press dragged from one point to another: one member between them. */
  function drawMember(pr, sx, sy) {
    const { chain, down } = pressStart(pr);
    const from = chain ?? down;
    const end = snapPoint(sx, sy, { from });
    if (Math.abs(end.x - from.x) < 1e-9 && Math.abs(end.y - from.y) < 1e-9) return chainTo(snapPoint(pr.sx, pr.sy, { from: chainJoint() }));
    const k = st().toolOptions.k;
    const result = tryCommit('Add member', (m) => {
      const a = chain ? M.jointById(m, chain.id) : down.joint ? M.jointById(m, down.joint.id) : M.addJoint(m, down.x, down.y);
      const b = end.joint ? M.jointById(m, end.joint.id) : M.addJoint(m, end.x, end.y);
      return { end: b, member: F.addMember(m, a.id, b.id, { k }) };
    });
    if (result) {
      ui.chainStart = result.end.id;
      store.set({ selection: { kind: 'member', id: result.member.id } });
      const ax = F.memberAxis(st().model, result.member);
      if (!ax.horizontal && !ax.vertical) toast('Slope-deflection here takes horizontal and vertical members only.', 'error');
    }
  }

  /** A tap (or click) with the Member tool: start a chain, extend it, or finish it. */
  function chainTo(p) {
    const start = chainJoint();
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

  function onSupportDown(e, sx, sy, hit) {
    const jointId = jointUnderCursor(sx, sy, hit);
    if (!jointId) return startPan(e, sx, sy, 'Click on a joint to add a support.');
    const type = st().toolOptions.supportType;
    if (tryCommit('Add support', (m) => F.setSupport(m, jointId, type)) !== null) selectJoint(jointId);
  }

  function onLoadDown(e, sx, sy, hit) {
    const jointId = jointUnderCursor(sx, sy, hit);
    if (!jointId) return startPan(e, sx, sy, 'Click on a joint to apply the load. For a load on a member, use P or U.');
    const { Fx, Fy, Mj } = st().toolOptions;
    if (!Fx && !Fy && !Mj) return toast('Set Fx, Fy or M in the bar above first.');
    if (tryCommit('Add load', (m) => F.setJointLoad(m, jointId, Fx, Fy, Mj)) !== null) selectJoint(jointId);
  }

  function onPointDown(e, sx, sy, hit) {
    const at = memberAt(sx, sy, hit);
    if (!at) return startPan(e, sx, sy, 'Click on a member to add the point load.');
    if (!st().toolOptions.P) return toast('Set P in the bar above first.');
    ui.memberHover = at;
    startPress(e, sx, sy, { member: at.member });
  }

  function addPointLoad(at) {
    if (!at) return;
    const P = st().toolOptions.P;
    const l = tryCommit('Add point load', (m) => F.addMemberLoad(m, at.member, { type: 'point', a: at.a, P }));
    if (l) store.set({ selection: { kind: 'mload', id: l.id } });
  }

  function onUdlDown(e, sx, sy, hit) {
    const at = memberAt(sx, sy, hit);
    if (!at) return startPan(e, sx, sy, 'Click a member for a load along all of it, or drag along it for part.');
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
  function onDeleteDown(e, sx, sy, hit) {
    if (!hit) return startPan(e, sx, sy);
    tryCommit(DELETE_LABELS[hit.kind], (m) => F.removeEntity(m, hit.kind, hit.id));
  }

  /** Drag empty space to pan. A tap that misses (no pan) shows `miss`. */
  function startPan(e, sx, sy, miss = null) {
    const { view } = st();
    ui.drag = { type: 'pan', sx, sy, ox: view.ox, oy: view.oy, moved: false, miss };
    svg.setPointerCapture(e.pointerId);
    requestRender();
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
    switch (st().tool) {
      case 'select':
        return onSelectDown(e, sx, sy, hit);
      case 'joint':
      case 'member':
        return startPress(e, sx, sy);
      case 'support':
        return onSupportDown(e, sx, sy, hit);
      case 'load':
        return onLoadDown(e, sx, sy, hit);
      case 'point':
        return onPointDown(e, sx, sy, hit);
      case 'udl':
        return onUdlDown(e, sx, sy, hit);
      case 'delete':
        return onDeleteDown(e, sx, sy, hit);
    }
  });

  svg.addEventListener('pointermove', (e) => {
    const [sx, sy] = localPoint(e);
    const { view, tool, model } = st();
    ui.touch = isTouch(e);
    ui.cursor = { sx, sy };
    ui.world = toWorld(view, sx, sy);
    const d = ui.drag;

    if (ui.press) {
      if (ui.press.id === e.pointerId) movePress(ui.press, sx, sy);
      return;
    }
    if (d?.type === 'pan') {
      if (Math.hypot(sx - d.sx, sy - d.sy) >= pick(TAP_SLOP, ui.touch)) d.moved = true;
      store.set({ view: { ...view, ox: d.ox + (sx - d.sx), oy: d.oy + (sy - d.sy) } });
      return;
    }
    if (d?.type === 'joint') {
      if (!d.moved && Math.hypot(sx - d.sx, sy - d.sy) < pick(TAP_SLOP, ui.touch)) return;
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
        if (Math.hypot(sx - d.sx, sy - d.sy) > pick(DRAW_SLOP, ui.touch)) d.moved = true;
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
    if (d.type === 'pan' && !d.moved && d.miss && e.type === 'pointerup') toast(ui.touch ? d.miss.replace('Click', 'Tap') : d.miss);
    requestRender();
  }
  svg.addEventListener('pointerup', (e) => (ui.press?.id === e.pointerId ? endPress(e) : endDrag(e)));
  // a second finger (pinch) cancels the first: nothing is added
  svg.addEventListener('pointercancel', (e) => {
    if (ui.press?.id === e.pointerId) return cancelPress();
    if (ui.drag?.type === 'udl') ui.drag = null; // nor is a half-dragged load
    endDrag(e);
  });

  svg.addEventListener('pointerleave', () => {
    if (ui.drag || ui.press) return;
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
      if (ui.press) cancelPress();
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
    ui.press = null;
    ui.drawFrom = null;
    requestRender();
  });
}
