// Touch input: a finger is far less precise than a mouse, so it gets a
// longer reach to joints and members, more slack before a tap turns into a
// drag, and hints worded for tapping. Pure: no DOM.

/** How close (px) a pointer must be to a joint to pick it. */
export const JOINT_REACH = { mouse: 12, touch: 26 };
/** How close (px) a pointer must be to a member to pick it. */
export const MEMBER_REACH = { mouse: 10, touch: 22 };
/** How far (px) a press may wander and still count as a tap. */
export const TAP_SLOP = { mouse: 3, touch: 8 };
/** How far (px) a press must travel to draw a member by dragging. */
export const DRAW_SLOP = { mouse: 6, touch: 12 };

export const isTouch = (e) => e?.pointerType === 'touch';
export const pick = (table, touch) => (touch ? table.touch : table.mouse);

/** Distance from point p to the segment a–b, all as [x, y]. */
export function segmentDistance(p, a, b) {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** A status-bar hint reworded for a touch screen: tap, not click; no keys. */
export function touchHint(text) {
  return String(text)
    .replace(/\s*·\s*Esc or right-click to finish\.?/i, ' · tap the last joint again to finish.')
    .replace(/\s*·\s*Esc clears it/i, '')
    .replace(/\s*\(or hold Space\)/i, '')
    .replace(/(⌘|Ctrl\+)Z undoes\./, 'Undo brings it back.')
    .replace(/\b([Cc])lick(ing|s)?\b/g, (_, c, end = '') => (c === 'C' ? 'T' : 't') + 'ap' + (end === 'ing' ? 'ping' : end));
}
