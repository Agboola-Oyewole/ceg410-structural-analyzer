// World (metres, y up) ↔ screen (CSS pixels, y down) transforms.
// view = { scale: px per metre, ox, oy: screen position of the world origin }

export const DEFAULT_SCALE = 60;
export const MIN_SCALE = 4;
export const MAX_SCALE = 1500;

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function createView() {
  return { scale: DEFAULT_SCALE, ox: 100, oy: 400 };
}

export const toScreen = (view, x, y) => [view.ox + x * view.scale, view.oy - y * view.scale];
export const toWorld = (view, sx, sy) => [(sx - view.ox) / view.scale, (view.oy - sy) / view.scale];

/** Zoom by `factor`, keeping the world point under (sx, sy) fixed. */
export function zoomAt(view, factor, sx, sy) {
  const scale = clamp(view.scale * factor, MIN_SCALE, MAX_SCALE);
  const [wx, wy] = toWorld(view, sx, sy);
  return { scale, ox: sx - wx * scale, oy: sy + wy * scale };
}

/** View that frames the model bounds (or a default origin when empty). */
export function fitView(bounds, width, height, { pad = Math.min(96, Math.max(36, Math.min(width, height) * 0.14)), maxScale = 160 } = {}) {
  if (!bounds) return { scale: DEFAULT_SCALE, ox: Math.min(120, width * 0.15), oy: height - Math.min(140, height * 0.25) };
  const bw = Math.max(bounds.maxX - bounds.minX, 1);
  const bh = Math.max(bounds.maxY - bounds.minY, 1);
  const scale = clamp(Math.min((width - 2 * pad) / bw, (height - 2 * pad) / bh), MIN_SCALE, maxScale);
  const cx = (bounds.minX + bounds.maxX) / 2;
  const cy = (bounds.minY + bounds.maxY) / 2;
  return { scale, ox: width / 2 - cx * scale, oy: height / 2 + cy * scale };
}
