// Placing an angle label inside the angle it names.
//
// A "wedge" is the smaller angle between two directions leaving a point (in
// screen coordinates, y down). The label goes on the bisector, at the first
// distance where the whole text box clears both sides and the arc.

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * The wedge between screen angles a and b (radians), the short way round:
 * { a1, gap, mid } with the wedge running from a1 to a1 + gap (gap ≤ π).
 */
export function wedgeBetween(a, b) {
  const d = wrap(b - a);
  return d >= 0 ? { a1: a, gap: d, mid: a + d / 2 } : { a1: b, gap: -d, mid: b - d / 2 };
}

/**
 * Centre (relative to the wedge's point) for a w × h text box inside the wedge.
 * Starts just outside rMin and walks out to rMax; { x, y, fits } where fits is
 * false if the box never fitted (then it sits at rMin + h on the bisector).
 * ok(x, y), if given, must also accept the spot (e.g. no other label there).
 */
export function fitInWedge({ a1, gap, mid }, w, h, rMin, rMax, clear = 3, ok = null) {
  const a2 = a1 + gap;
  const [u1x, u1y, u2x, u2y] = [Math.cos(a1), Math.sin(a1), Math.cos(a2), Math.sin(a2)];
  const [cx, cy] = [Math.cos(mid), Math.sin(mid)];
  const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
  const fits = (x, y) =>
    corners.every(([kx, ky]) => {
      const qx = x + (kx * w) / 2;
      const qy = y + (ky * h) / 2;
      return u1x * qy - u1y * qx >= clear && qx * u2y - qy * u2x >= clear && Math.hypot(qx, qy) >= rMin;
    });
  for (let r = rMin; r <= rMax; r += 1.5) {
    const [x, y] = [r * cx, r * cy];
    if (fits(x, y) && (!ok || ok(x, y))) return { x, y, fits: true };
  }
  const r = rMin + h;
  return { x: r * cx, y: r * cy, fits: false };
}

/** Rough width of a label in px (UI font, digits and symbols). */
export const textWidth = (str, size) => String(str).length * size * 0.58;

/**
 * Do two (possibly rotated) label boxes overlap? Box: { cx, cy, hw, hh, ang }
 * with half-width hw along angle ang (radians) and half-height hh across it.
 */
export function boxesOverlap(a, b) {
  const [dx, dy] = [b.cx - a.cx, b.cy - a.cy];
  const reach = (r, t) => r.hw * Math.abs(Math.cos(r.ang - t)) + r.hh * Math.abs(Math.sin(r.ang - t));
  for (const t of [a.ang, a.ang + Math.PI / 2, b.ang, b.ang + Math.PI / 2]) {
    if (Math.abs(dx * Math.cos(t) + dy * Math.sin(t)) > reach(a, t) + reach(b, t)) return false;
  }
  return true;
}
