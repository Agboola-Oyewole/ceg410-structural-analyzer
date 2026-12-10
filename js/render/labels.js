// Result labels (reactions, support notes, diagram values) placed so they keep
// clear of each other, of joints, supports and arrows, and of the canvas
// edges. Each label gets a few candidate spots in order of preference and
// takes the first free one. Boxes are { cx, cy, hw, hh, ang } as in
// core/wedge.js, so rotated boxes (members, column labels) work too.

import { textWidth, boxesOverlap } from '../core/wedge.js';

const EDGE = 3;
const plain = (html) => String(html).replace(/<[^>]*>/g, '').replace(/&[a-z0-9#]+;/gi, 'x');

/** Axis-aligned box from its left, top, right and bottom edges. */
export const rect = (l, t, r, b) => ({ cx: (l + r) / 2, cy: (t + b) / 2, hw: Math.abs(r - l) / 2, hh: Math.abs(b - t) / 2, ang: 0 });

/** Box round a text line: x, y as in SVG (baseline), with its text-anchor. Marked as text. */
export function textBox(x, y, html, size, anchor = 'start', w = textWidth(plain(html), size)) {
  const l = anchor === 'end' ? x - w : anchor === 'middle' ? x - w / 2 : x;
  return { ...rect(l - 2, y - size * 0.85, l + w + 2, y + size * 0.3), text: true };
}

/** A thin box along a line (a member or an arrow). */
export function lineBox([x1, y1], [x2, y2], half = 2) {
  return { cx: (x1 + x2) / 2, cy: (y1 + y2) / 2, hw: Math.hypot(x2 - x1, y2 - y1) / 2 + half, hh: half, ang: Math.atan2(y2 - y1, x2 - x1) };
}

/**
 * A placer for one drawing. `block(box)` reserves space (a joint, a support,
 * an arrow). `place(html, size, candidates)` returns the first candidate
 * { x, y, anchor } whose text fits on screen without overlapping anything,
 * and reserves it. With `force` (default) a label always gets a spot: the
 * first on-screen candidate, else the first one slid back inside the canvas
 * (when it is partly on it). Without `force`, no free spot returns null.
 * With `crossLines` (for a small screen), a label with no free spot may
 * cross lines but never other text; failing that it returns null.
 */
export function createPlacer({ width = Infinity, height = Infinity } = {}) {
  const boxes = [];
  const inside = (b) => b.cx - b.hw >= EDGE && b.cx + b.hw <= width - EDGE && b.cy - b.hh >= EDGE && b.cy + b.hh <= height - EDGE;
  const free = (b) => !boxes.some((o) => boxesOverlap(b, o));
  return {
    block(...list) {
      for (const b of list) if (b) boxes.push(b);
    },
    free,
    place(html, size, candidates, { force = true, w, crossLines = false } = {}) {
      const box = (c) => textBox(c.x, c.y, html, size, c.anchor, w);
      for (const c of candidates) {
        const b = box(c);
        if (inside(b) && free(b)) {
          boxes.push(b);
          return c;
        }
      }
      if (crossLines) {
        const ok = (b) => inside(b) && !boxes.some((o) => o.text && boxesOverlap(b, o));
        const c = candidates.find((q) => ok(box(q)));
        if (c) boxes.push(box(c));
        return c ?? null;
      }
      if (!force) return null;
      let c = candidates.find((q) => inside(box(q)));
      if (!c) {
        c = { ...candidates[0] };
        const b = box(c);
        const [l, r] = [b.cx - b.hw, b.cx + b.hw];
        if (r > 0 && l < EDGE) c.x += EDGE - l;
        else if (l < width && r > width - EDGE) c.x -= r - (width - EDGE);
      }
      boxes.push(box(c));
      return c;
    },
  };
}
