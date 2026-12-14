// Builds the SVG markup for the drawing canvas: grid, structure, overlay.

import { toScreen } from './viewport.js';
import { jointById, memberGeometry, memberLabel, bounds } from '../engine/model.js';
import { supportMarkup, loadMarkup, reactionParts, supportSpace, plainArrow } from './symbols.js';
import { createPlacer, rect, lineBox } from './labels.js';
import { fmt, esc } from '../core/format.js';
import { wedgeBetween, fitInWedge, textWidth, boxesOverlap } from '../core/wedge.js';

const px = (n) => Math.round(n * 10) / 10;
const crisp = (n) => Math.round(n) + 0.5;

// ───────────────────────── grid ─────────────────────────

export function gridMarkup(view, width, height, base, { horizontal = true } = {}) {
  let minor = base;
  while (minor * view.scale < 10) minor *= 5;
  const major = minor * 5;
  const isMajor = (v) => Math.abs(v / major - Math.round(v / major)) < 1e-6;

  const x0 = -view.ox / view.scale;
  const x1 = (width - view.ox) / view.scale;
  const yTop = view.oy / view.scale;
  const yBottom = (view.oy - height) / view.scale;

  let dMinor = '';
  let dMajor = '';
  let labels = '';
  for (let i = Math.ceil(x0 / minor); i <= Math.floor(x1 / minor); i++) {
    const x = i * minor;
    const sx = crisp(view.ox + x * view.scale);
    if (isMajor(x)) {
      dMajor += `M${sx} 0V${height}`;
      if (x !== 0) labels += `<text class="ruler-label" x="${sx + 4}" y="${height - 8}">${fmt(x)}</text>`;
    } else dMinor += `M${sx} 0V${height}`;
  }
  for (let i = Math.ceil(yBottom / minor); horizontal && i <= Math.floor(yTop / minor); i++) {
    const y = i * minor;
    const sy = crisp(view.oy - y * view.scale);
    if (isMajor(y)) {
      dMajor += `M0 ${sy}H${width}`;
      if (y !== 0) labels += `<text class="ruler-label" x="6" y="${sy - 4}">${fmt(y)}</text>`;
    } else dMinor += `M0 ${sy}H${width}`;
  }

  const ax = crisp(view.ox);
  const ay = crisp(view.oy);
  let axes = '';
  if (horizontal && ay >= 0 && ay <= height) axes += `M0 ${ay}H${width}`;
  if (ax >= 0 && ax <= width) axes += `M${ax} 0V${height}`;
  const origin = horizontal && ax >= 0 && ax <= width && ay >= 0 && ay <= height ? `<text class="ruler-label" x="${ax + 4}" y="${ay + 13}">0</text>` : '';

  return `<path class="grid-minor" d="${dMinor}"/><path class="grid-major" d="${dMajor}"/><path class="axis" d="${axes}"/>${labels}${origin}`;
}

// ───────────────────────── structure ─────────────────────────

/**
 * Which screen side each load arrow goes on. The default is to push into the
 * joint from the side the force comes from. If that side is crowded by
 * members/supports and the other side is free, the arrow hangs off the joint
 * instead (e.g. a downward load on a bottom-chord joint is drawn below it).
 */
function loadSides(model, pos, load) {
  const p = pos.get(load.node);
  const occupied = { up: false, down: false, left: false, right: false };
  for (const m of model.members) {
    if (m.i !== load.node && m.j !== load.node) continue;
    const q = pos.get(m.i === load.node ? m.j : m.i);
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    const ux = (q[0] - p[0]) / L;
    const uy = (q[1] - p[1]) / L;
    if (uy < -0.3) occupied.up = true;
    if (uy > 0.3) occupied.down = true;
    if (ux < -0.3) occupied.left = true;
    if (ux > 0.3) occupied.right = true;
  }
  const support = model.supports.find((s) => s.node === load.node);
  if (support) occupied[support.type === 'rollerX' ? 'left' : 'down'] = true;

  const pick = (pushSide, busy) => (busy(pushSide) && !busy(-pushSide) ? -pushSide : pushSide);
  return {
    v: pick(load.Fy < 0 ? -1 : 1, (s) => (s < 0 ? occupied.up : occupied.down)),
    h: pick(load.Fx > 0 ? -1 : 1, (s) => (s < 0 ? occupied.left : occupied.right)),
  };
}

/**
 * Where each joint's label goes (a screen-space unit vector): the direction
 * furthest from its members, support, loads and angle labels.
 */
function labelDirections(model, pos, sidesByLoad, angles) {
  const busy = new Map(model.joints.map((j) => [j.id, []]));
  const add = (id, a) => busy.get(id)?.push(a);
  for (const m of model.members) {
    const a = pos.get(m.i);
    const b = pos.get(m.j);
    if (!a || !b) continue;
    const t = Math.atan2(b[1] - a[1], b[0] - a[0]);
    add(m.i, t);
    add(m.j, t + Math.PI);
  }
  for (const s of model.supports) {
    if (s.type === 'rollerX') add(s.node, Math.PI);
    else for (const a of [Math.PI / 2, Math.PI / 2 - 0.6, Math.PI / 2 + 0.6]) add(s.node, a);
  }
  for (const l of model.loads) {
    const sides = sidesByLoad.get(l.id);
    if (!sides) continue;
    if (l.Fy) add(l.node, sides.v < 0 ? -Math.PI / 2 : Math.PI / 2);
    if (l.Fx) add(l.node, sides.h < 0 ? Math.PI : 0);
  }
  if (angles) for (const [id, list] of angles) for (const w of list) add(id, w.mid);
  const out = new Map();
  for (const [id, list] of busy) {
    let best = -0.75 * Math.PI;
    let bestGap = -1;
    for (let k = 0; k < 16; k++) {
      const c = -0.75 * Math.PI + (k * Math.PI) / 8; // from up-left round
      const gap = list.length ? Math.min(...list.map((a) => Math.abs(Math.atan2(Math.sin(a - c), Math.cos(a - c))))) : Math.PI;
      if (gap > bestGap + 1e-6) [best, bestGap] = [c, gap];
    }
    out.set(id, [Math.cos(best), Math.sin(best)]);
  }
  return out;
}

/**
 * The angles worth marking at each joint (screen space): between each pair of
 * neighbouring members when under 180°, or, at a joint with a single inclined
 * member, its slope from the horizontal. [{ a1, gap, mid, deg, len, ref? }]
 */
function jointAngles(model, pos) {
  const out = new Map();
  for (const j of model.joints) {
    const p = pos.get(j.id);
    const rays = [];
    for (const m of model.members) {
      if (m.i !== j.id && m.j !== j.id) continue;
      const q = pos.get(m.i === j.id ? m.j : m.i);
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (len > 1) rays.push({ a: Math.atan2(q[1] - p[1], q[0] - p[0]), len });
    }
    rays.sort((r, t) => r.a - t.a);
    const list = [];
    if (rays.length === 1) {
      const r = rays[0];
      const deg = (Math.atan2(Math.abs(Math.sin(r.a)), Math.abs(Math.cos(r.a))) * 180) / Math.PI;
      if (deg > 0.01 && deg < 89.99) {
        const ref = Math.cos(r.a) >= 0 ? 0 : Math.PI;
        list.push({ ...wedgeBetween(ref, r.a), deg, len: r.len, ref });
      }
    } else {
      rays.forEach((r, k) => {
        const t = rays[(k + 1) % rays.length];
        let gap = t.a - r.a;
        if (k === rays.length - 1) gap += 2 * Math.PI;
        if (gap > 1e-3 && gap < Math.PI - 1e-3) list.push({ a1: r.a, gap, mid: r.a + gap / 2, deg: (gap * 180) / Math.PI, len: Math.min(r.len, t.len) });
      });
    }
    out.set(j.id, list);
  }
  return out;
}

/**
 * Arc (or right-angle mark) and degrees for one wedge at screen point (x, y).
 * With `boxes` (labels already on the drawing), the degrees are left off when
 * there is no clear spot for them; the box used is added to the list.
 */
function angleMark(x, y, w, cls = '', boxes = null) {
  const R = Math.min(22, w.len * 0.3);
  if (R < 9) return '';
  let out = '';
  const a2 = w.a1 + w.gap;
  if (w.ref !== undefined) {
    out += `<line class="angle-ref${cls}" x1="${px(x)}" y1="${px(y)}" x2="${px(x + Math.cos(w.ref) * (R + 18))}" y2="${px(y)}"/>`;
  }
  if (Math.abs(w.deg - 90) < 0.05) {
    const k = Math.min(9, R * 0.5);
    const [ux, uy, vx, vy] = [Math.cos(w.a1) * k, Math.sin(w.a1) * k, Math.cos(a2) * k, Math.sin(a2) * k];
    return `${out}<path class="angle-arc${cls}" d="M${px(x + ux)} ${px(y + uy)}L${px(x + ux + vx)} ${px(y + uy + vy)}L${px(x + vx)} ${px(y + vy)}"/>`;
  }
  out += `<path class="angle-arc${cls}" d="M${px(x + R * Math.cos(w.a1))} ${px(y + R * Math.sin(w.a1))}A${px(R)} ${px(R)} 0 0 1 ${px(x + R * Math.cos(a2))} ${px(y + R * Math.sin(a2))}"/>`;
  const label = `${fmt(w.deg, 2)}°`;
  const [tw, th] = [textWidth(label, 10.5), 11];
  const box = (bx, by) => ({ cx: x + bx, cy: y + by, hw: tw / 2 + 1, hh: th / 2, ang: 0 });
  const clearOf = boxes ? (bx, by) => !boxes.some((b) => boxesOverlap(box(bx, by), b)) : null;
  const f = fitInWedge(w, tw, th, R + 2, Math.max(R + 4, w.len * 0.55), 3, clearOf);
  if (boxes && !f.fits) return out; // no room at this zoom: the arc alone
  boxes?.push(box(f.x, f.y));
  out += `<text class="angle-label${cls}" x="${px(x + f.x)}" y="${px(y + f.y)}" text-anchor="middle" dominant-baseline="central">${label}</text>`;
  return out;
}

/** Exaggeration for the deflected shape: the largest movement is drawn as ~8% of the truss size. */
export function deflectionScale(model, analysis) {
  const b = bounds(model);
  const max = analysis?.maxDisp?.value;
  if (!b || !(max > 0)) return null;
  const span = Math.max(b.maxX - b.minX, b.maxY - b.minY, 1);
  const raw = (0.08 * span) / max;
  const p = 10 ** Math.floor(Math.log10(raw));
  const nice = [5, 2, 1].map((k) => k * p).find((v) => v <= raw) ?? p;
  return nice;
}

function forceText(r) {
  if (r.nature === 'zero') return '0';
  return `${fmt(r.N, 2)} ${r.nature === 'tension' ? 'T' : 'C'}`;
}

/**
 * The structure. With `results` (a solved analysis and results mode on),
 * members are coloured by tension / compression, line weight follows the
 * force, and reactions, the deflected shape and the section cut are drawn.
 */
export function sceneMarkup(state, results = {}) {
  const { model, view, selection, settings, cut } = state;
  const { analysis, section, show, size } = results;
  const solved = Boolean(show && analysis?.ok);
  const pos = new Map(model.joints.map((j) => [j.id, toScreen(view, j.x, j.y)]));
  const isSel = (kind, id) => selection?.kind === kind && selection.id === id;
  const free = solved && section?.free?.size ? section.free : null;
  const cutSet = new Set(solved ? (section?.cutMembers ?? []) : []);
  const weight = (N) => 2 + (6 * Math.abs(N)) / (analysis.maxAbsN || 1);
  // reaction labels keep clear of everything else on the drawing and of its edges
  const placer = createPlacer({ width: size?.w || Infinity, height: size?.h || Infinity });

  let members = '';
  let memberLabels = '';
  const labelBoxes = []; // where the member texts sit, so angle labels can keep clear
  for (const m of model.members) {
    const a = pos.get(m.i);
    const b = pos.get(m.j);
    if (!a || !b) continue;
    const coords = `x1="${px(a[0])}" y1="${px(a[1])}" x2="${px(b[0])}" y2="${px(b[1])}"`;
    const r = solved ? analysis.members.get(m.id) : null;
    let cls = 'member';
    if (isSel('member', m.id)) cls += ' is-selected';
    if (r) cls += ` is-${r.nature}`;
    if (free && !free.has(m.i) && !free.has(m.j)) cls += ' is-faded';
    if (cutSet.has(m.id)) cls += ' is-cut';
    const style = r && r.nature !== 'zero' ? ` style="stroke-width:${px(weight(r.N))}px"` : '';
    const halo = isSel('member', m.id) ? `<line class="member-halo" ${coords}/>` : '';
    members += `<g class="${cls}" data-kind="member" data-id="${m.id}"><line class="hit" ${coords}/>${halo}<line class="member-line" ${coords}${style}/></g>`;
    placer.block(lineBox(a, b, r && r.nature !== 'zero' ? weight(r.N) / 2 : 2));

    const parts = [];
    if (settings.memberLabels) parts.push(memberLabel(model, m));
    if (r && settings.forceLabels) parts.push(forceText(r));
    const lengthText = settings.memberLengths ? `${fmt(memberGeometry(model, m).L, 3)} m` : '';
    if (parts.length || lengthText) {
      let nx = -(b[1] - a[1]);
      let ny = b[0] - a[0];
      const L = Math.hypot(nx, ny) || 1;
      nx /= L;
      ny /= L;
      if (ny > 0 || (ny === 0 && nx > 0)) {
        nx = -nx;
        ny = -ny;
      }
      const off = r ? 8 + weight(r.N) / 2 : 10;
      // Run the text along the member, kept upright.
      let angle = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
      if (angle > 90) angle -= 180;
      if (angle <= -90) angle += 180;
      const faded = free && !free.has(m.i) && !free.has(m.j) ? ' is-faded' : '';
      const along = (cls, side, str) => {
        const mx = (a[0] + b[0]) / 2 + nx * off * side;
        const my = (a[1] + b[1]) / 2 + ny * off * side;
        labelBoxes.push({ cx: mx, cy: my, hw: textWidth(str, 11) / 2 + 2, hh: 7, ang: (angle * Math.PI) / 180 });
        return `<text class="${cls}" x="${px(mx)}" y="${px(my)}" transform="rotate(${px(angle)} ${px(mx)} ${px(my)})" text-anchor="middle" dominant-baseline="central">${esc(str)}</text>`;
      };
      if (parts.length) memberLabels += along(r ? `member-label force-label is-${r.nature}${faded}` : 'member-label', 1, parts.join(' · '));
      // the length goes on the other side of the bar from the name / force
      if (lengthText) memberLabels += along(`member-length${faded}`, parts.length ? -1 : 1, lengthText);
    }
  }

  let supports = '';
  for (const s of model.supports) {
    const p = pos.get(s.node);
    if (p) {
      supports += supportMarkup(s, p);
      placer.block(supportSpace(s, p));
    }
  }

  let deflected = '';
  if (solved && settings.deflected) {
    const k = deflectionScale(model, analysis);
    if (k) {
      const dpos = new Map(
        model.joints.map((j) => {
          const d = analysis.displacements.get(j.id);
          return [j.id, toScreen(view, j.x + d.u * k, j.y + d.v * k)];
        }),
      );
      let d = '';
      for (const m of model.members) {
        const a = dpos.get(m.i);
        const b = dpos.get(m.j);
        d += `M${px(a[0])} ${px(a[1])}L${px(b[0])} ${px(b[1])}`;
      }
      deflected = `<path class="deflected" d="${d}"/>${[...dpos.values()].map(([x, y]) => `<circle class="deflected-joint" cx="${px(x)}" cy="${px(y)}" r="2.5"/>`).join('')}`;
    }
  }

  let loads = '';
  const sidesByLoad = new Map();
  for (const l of model.loads) {
    const p = pos.get(l.node);
    if (!p) continue;
    const sides = loadSides(model, pos, l);
    sidesByLoad.set(l.id, sides);
    const markup = loadMarkup(l, p, sides, placer);
    loads += free && !free.has(l.node) ? `<g class="is-faded">${markup}</g>` : markup;
  }

  const angles = settings.angles ? jointAngles(model, pos) : null;
  let angleMarks = '';
  if (angles) {
    for (const [id, list] of angles) {
      const fade = free && !free.has(id) ? ' is-faded' : '';
      const [x, y] = pos.get(id);
      for (const w of list) angleMarks += angleMark(x, y, w, fade, labelBoxes);
    }
  }
  const dirs = settings.jointLabels ? labelDirections(model, pos, sidesByLoad, angles) : null;
  let joints = '';
  let jointLabels = '';
  for (const j of model.joints) {
    const [x, y] = pos.get(j.id);
    const sel = isSel('joint', j.id);
    const fade = free && !free.has(j.id) ? ' is-faded' : '';
    joints +=
      `<g class="joint${sel ? ' is-selected' : ''}${fade}" data-kind="joint" data-id="${j.id}">` +
      (sel ? `<circle class="joint-halo" cx="${px(x)}" cy="${px(y)}" r="10"/>` : '') +
      `<circle class="hit" cx="${px(x)}" cy="${px(y)}" r="12"/><circle class="joint-dot" cx="${px(x)}" cy="${px(y)}" r="4.5"/></g>`;
    if (dirs) {
      const [dx, dy] = dirs.get(j.id);
      jointLabels += `<text class="joint-label${fade}" x="${px(x + dx * 17)}" y="${px(y + dy * 17)}" text-anchor="middle" dominant-baseline="central">${esc(j.label)}</text>`;
      const hw = textWidth(j.label, 12.5) / 2 + 3;
      placer.block(rect(x + dx * 17 - hw, y + dy * 17 - 8, x + dx * 17 + hw, y + dy * 17 + 8));
    }
    placer.block(rect(x - 6, y - 6, x + 6, y + 6));
  }
  placer.block(...labelBoxes);

  // reactions: every arrow first, then their labels in the free spots
  let reactions = '';
  if (solved) {
    const parts = [];
    for (const r of analysis.reactions) {
      const p = pos.get(r.node);
      if (!p || r.value === 0) continue;
      const part = reactionParts(r, p, esc(r.joint.label), size?.w || Infinity);
      placer.block(part.box);
      parts.push({ ...part, faded: free && !free.has(r.node) });
    }
    for (const { arrow, html, at, faded } of parts) {
      const c = placer.place(html, 11.5, at);
      const markup = `${arrow}<text class="reaction-label" x="${px(c.x)}" y="${px(c.y)}"${c.anchor === 'start' ? '' : ` text-anchor="${c.anchor}"`}>${html}</text>`;
      reactions += faded ? `<g class="is-faded">${markup}</g>` : markup;
    }
  }

  const cutLayer = cut ? cutMarkup(view, cut, solved ? section : null) : '';

  return deflected + angleMarks + members + supports + reactions + loads + cutLayer + joints + memberLabels + jointLabels;
}

/** The section line, plus the unknown cut forces (assumed tension) on the free body. */
function cutMarkup(view, cut, section) {
  const [x1, y1] = toScreen(view, cut.x1, cut.y1);
  const [x2, y2] = toScreen(view, cut.x2, cut.y2);
  let out = `<line class="cut-line" x1="${px(x1)}" y1="${px(y1)}" x2="${px(x2)}" y2="${px(y2)}"/><circle class="cut-end" cx="${px(x1)}" cy="${px(y1)}" r="3.5"/><circle class="cut-end" cx="${px(x2)}" cy="${px(y2)}" r="3.5"/>`;
  for (const k of section?.unknowns ?? []) {
    const [px0, py0] = toScreen(view, k.point.x, k.point.y);
    const dx = k.u[0];
    const dy = -k.u[1];
    out += plainArrow(px0 + dx * 3, py0 + dy * 3, px0 + dx * 36, py0 + dy * 36, 'cut-arrow', 8);
    out += `<text class="cut-label" x="${px(px0 + dx * 48)}" y="${px(py0 + dy * 48)}" text-anchor="middle" dominant-baseline="central">${esc(k.member.label)}</text>`;
  }
  return `<g class="cut">${out}</g>`;
}

// ───────────────────────── overlay (previews) ─────────────────────────

/** The (x, y) of a point next to it: above a finger, which would hide it, else below right. */
function coordTag(x, y, p, touch) {
  const text = `(${fmt(p.x)}, ${fmt(p.y)})`;
  return touch
    ? `<text class="coord-tag is-touch" x="${px(x)}" y="${px(y - 40)}" text-anchor="middle">${text}</text>`
    : `<text class="coord-tag" x="${px(x + 12)}" y="${px(y + 20)}">${text}</text>`;
}

export function overlayMarkup(state, ui) {
  const { model, view, tool } = state;
  if (ui.drag?.type === 'pan') return '';
  let out = '';

  if (ui.drag?.type === 'cut') {
    const [x1, y1] = toScreen(view, ui.drag.x1, ui.drag.y1);
    const [x2, y2] = toScreen(view, ui.drag.x2, ui.drag.y2);
    out += `<line class="cut-line cut-draft" x1="${px(x1)}" y1="${px(y1)}" x2="${px(x2)}" y2="${px(y2)}"/>`;
  }

  if (tool === 'member' && (ui.chainStart || ui.drawFrom)) {
    const start = ui.drawFrom ?? jointById(model, ui.chainStart); // a drag starts where it was pressed
    if (start) {
      const [x1, y1] = toScreen(view, start.x, start.y);
      out += `<circle class="chain-start" cx="${px(x1)}" cy="${px(y1)}" r="10"/>`;
      if (ui.snap) {
        const [x2, y2] = toScreen(view, ui.snap.x, ui.snap.y);
        out += `<line class="rubber" x1="${px(x1)}" y1="${px(y1)}" x2="${px(x2)}" y2="${px(y2)}"/>`;
        const L = Math.hypot(ui.snap.x - start.x, ui.snap.y - start.y);
        if (L > 0) {
          // live length, and the slope from the horizontal at the start joint
          const len = Math.hypot(x2 - x1, y2 - y1);
          const deg = (Math.atan2(Math.abs(y2 - y1), Math.abs(x2 - x1)) * 180) / Math.PI;
          if (deg > 0.01 && deg < 89.99) {
            const ref = x2 >= x1 ? 0 : Math.PI;
            out += angleMark(x1, y1, { ...wedgeBetween(ref, Math.atan2(y2 - y1, x2 - x1)), deg, len: len * 1.4, ref }, ' is-live');
          }
          let [nx, ny] = [-(y2 - y1) / (len || 1), (x2 - x1) / (len || 1)];
          if (ny > 0) [nx, ny] = [-nx, -ny];
          out += `<text class="rubber-label" x="${px((x1 + x2) / 2 + nx * 12)}" y="${px((y1 + y2) / 2 + ny * 12)}" text-anchor="middle" dominant-baseline="central">${fmt(L, 3)} m</text>`;
        }
      }
    }
  }

  if ((tool === 'joint' || tool === 'member') && ui.snap) {
    const [x, y] = toScreen(view, ui.snap.x, ui.snap.y);
    if (ui.snap.joint) {
      out += `<circle class="snap-ring" cx="${px(x)}" cy="${px(y)}" r="10"/>`;
    } else {
      out += `<circle class="ghost-joint" cx="${px(x)}" cy="${px(y)}" r="4.5"/>`;
      out += `<path class="snap-cross" d="M${px(x - 11)} ${px(y)}h5M${px(x + 6)} ${px(y)}h5M${px(x)} ${px(y - 11)}v5M${px(x)} ${px(y + 6)}v5"/>`;
    }
    out += coordTag(x, y, ui.snap, ui.touch);
  }

  // moving a joint: where it is now
  if (ui.drag?.type === 'joint' && ui.drag.moved) {
    const j = jointById(model, ui.drag.id);
    if (j) out += coordTag(...toScreen(view, j.x, j.y), j, ui.touch);
  }

  if ((tool === 'support' || tool === 'load') && ui.hoverJoint) {
    const j = jointById(model, ui.hoverJoint);
    if (j) {
      const [x, y] = toScreen(view, j.x, j.y);
      out += `<circle class="hover-ring" cx="${px(x)}" cy="${px(y)}" r="11"/>`;
    }
  }

  if (ui.drag?.type === 'joint' && ui.drag.moved) {
    const j = jointById(model, ui.drag.id);
    if (j) {
      const [x, y] = toScreen(view, j.x, j.y);
      out += `<text class="coord-tag" x="${px(x + 12)}" y="${px(y + 22)}">(${fmt(j.x)}, ${fmt(j.y)})</text>`;
    }
  }
  return out;
}
