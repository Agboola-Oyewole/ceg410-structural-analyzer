// A reinforced concrete beam cross-section: concrete, link, bars, dimensions
// and bar marks; and the strain / stress-block diagram used for bending.
// Pure strings, sizes in mm drawn at `scale` px per mm. Used on the Design
// page canvas and in its working sheet.

import { fmt, esc } from '../core/format.js';

const px = (n) => Math.round(n * 10) / 10;

const text = (x, y, str, cls = 'rc-text', anchor = 'middle') => `<text class="${cls}" x="${px(x)}" y="${px(y)}" text-anchor="${anchor}">${esc(str)}</text>`;

/** Dimension line with end ticks and a centred label (horizontal or vertical). */
function dim(x1, y1, x2, y2, label, side = 1) {
  const vertical = Math.abs(x2 - x1) < 1e-6;
  const t = 4;
  const ticks = vertical
    ? `M${px(x1 - t)} ${px(y1)}H${px(x1 + t)}M${px(x2 - t)} ${px(y2)}H${px(x2 + t)}`
    : `M${px(x1)} ${px(y1 - t)}V${px(y1 + t)}M${px(x2)} ${px(y2 - t)}V${px(y2 + t)}`;
  const [mx, my] = [(x1 + x2) / 2, (y1 + y2) / 2];
  const label$ = vertical
    ? `<text class="rc-dim-text" x="${px(mx + side * 6)}" y="${px(my)}" text-anchor="middle" transform="rotate(-90 ${px(mx + side * 6)} ${px(my)})" dy="${side > 0 ? '0.9em' : '-0.35em'}">${esc(label)}</text>`
    : `<text class="rc-dim-text" x="${px(mx)}" y="${px(my + (side > 0 ? 14 : -6))}" text-anchor="middle">${esc(label)}</text>`;
  return `<path class="rc-dim" d="M${px(x1)} ${px(y1)}L${px(x2)} ${px(y2)}${ticks}"/>${label$}`;
}

/** Bar centres across one layer, between the inside faces of the link. */
export function barXs(sec, bars) {
  const inner0 = sec.cover + sec.link + bars.phi / 2;
  const inner1 = sec.b - sec.cover - sec.link - bars.phi / 2;
  if (bars.n < 2) return [(inner0 + inner1) / 2];
  return Array.from({ length: bars.n }, (_, i) => inner0 + ((inner1 - inner0) * i) / (bars.n - 1));
}

/** Size in px of a section drawn at `scale` (with its dimensions and labels). */
export function sectionSize(sec, scale, { labels = true } = {}) {
  return { w: 46 + sec.b * scale + (labels ? 128 : 52), h: 30 + sec.h * scale + 40 };
}

/**
 * The section with its top-left drawing corner at (x0, y0) (the box from
 * sectionSize starts there). sec: { b, h, cover, link, top, bottom, tension,
 * mark, linkMark, sv, title, d }; top/bottom: { n, phi, nominal? }.
 */
export function sectionMarkup(sec, x0, y0, scale, { labels = true } = {}) {
  const ox = x0 + 46;
  const oy = y0 + 30;
  const X = (x) => ox + x * scale;
  const Y = (y) => oy + y * scale;
  const { b, h, cover: c, link } = sec;
  let out = '';
  if (sec.title) out += text(X(b / 2), y0 + 14, sec.title, 'rc-title');
  out += `<rect class="rc-concrete" x="${px(X(0))}" y="${px(Y(0))}" width="${px(b * scale)}" height="${px(h * scale)}"/>`;
  // link, drawn on its centreline
  const lw = Math.max(1.4, link * scale);
  const li = c + link / 2;
  out += `<rect class="rc-link" x="${px(X(li))}" y="${px(Y(li))}" width="${px((b - 2 * li) * scale)}" height="${px((h - 2 * li) * scale)}" rx="${px(Math.max(2, 2 * link * scale))}" style="stroke-width:${px(lw)}px"/>`;
  const layerY = { top: c + link, bottom: h - c - link };
  const row = (bars, face) => {
    const y = face === 'top' ? layerY.top + bars.phi / 2 : layerY.bottom - bars.phi / 2;
    const cls = `rc-bar${sec.tension === face ? ' is-tension' : bars.nominal ? ' is-nominal' : ''}`;
    return barXs(sec, bars)
      .map((x) => `<circle class="${cls}" cx="${px(X(x))}" cy="${px(Y(y))}" r="${px(Math.max(2.2, (bars.phi / 2) * scale))}"/>`)
      .join('');
  };
  if (sec.top) out += row(sec.top, 'top');
  if (sec.bottom) out += row(sec.bottom, 'bottom');

  // dimensions: b under the section, h on its left
  out += dim(X(0), Y(h) + 16, X(b), Y(h) + 16, `${fmt(b)}`);
  out += dim(X(0) - 18, Y(0), X(0) - 18, Y(h), `${fmt(h)}`, -1);

  if (labels) {
    const lx = X(b) + 14;
    const callout = (y, str, cls) => `<path class="rc-leader" d="M${px(X(b) - 2)} ${px(y)}H${px(lx - 3)}"/>${text(lx, y + 4, str, cls, 'start')}`;
    const mark = (bars) => `${bars.n}${sec.mark}${bars.phi}${bars.nominal ? ' (nominal)' : ''}`;
    if (sec.top) out += callout(Y(layerY.top + sec.top.phi / 2), mark(sec.top), sec.tension === 'top' ? 'rc-mark is-tension' : 'rc-mark');
    if (sec.bottom) out += callout(Y(layerY.bottom - sec.bottom.phi / 2), mark(sec.bottom), sec.tension === 'bottom' ? 'rc-mark is-tension' : 'rc-mark');
    if (sec.sv) out += text(lx, Y(h / 2) + 4, `${sec.linkMark}${link} @ ${sec.sv}`, 'rc-mark is-link', 'start');
    if (sec.d) out += text(lx, Y(h / 2) + 19, `d = ${fmt(sec.d, 1)}`, 'rc-dim-text', 'start');
  }
  return out;
}

/** A whole section as an <svg> (working-sheet figure), about `height` px tall. */
export function sectionSvg(sec, { height = 190, labels = true } = {}) {
  const scale = height / sec.h;
  const { w, h } = sectionSize(sec, scale, { labels });
  return `<svg class="f-svg rc-svg" viewBox="0 0 ${px(w)} ${px(h)}" style="max-width:${px(w)}px" role="img" aria-label="${esc(sec.title ?? 'Section')}">${sectionMarkup(sec, 0, 0, scale, { labels })}</svg>`;
}

/** Several sections side by side at one scale (working-sheet figure). */
export function sectionsSvg(list, { height = 170 } = {}) {
  const hMax = Math.max(...list.map((s) => s.h));
  const scale = height / hMax;
  let x = 0;
  let H = 0;
  let out = '';
  for (const s of list) {
    const size = sectionSize(s, scale);
    out += sectionMarkup(s, x, 0, scale);
    x += size.w + 12;
    H = Math.max(H, size.h);
  }
  const W = x - 12;
  return `<svg class="f-svg rc-svg" viewBox="0 0 ${px(W)} ${px(H)}" style="max-width:${px(W)}px" role="img" aria-label="Cross-sections">${out}</svg>`;
}

/**
 * Strain and stress block for bending (BS 8110 simplified block: 0.45 fcu
 * over 0.9x). f: { b, h, d, x, z, tension: 'top'|'bottom', comp?: { d2 } }.
 * Drawn with the compression face up; for hogging the labels say so.
 */
export function blockSvg(f) {
  const H = 170;
  const s = H / f.h;
  const top = 28;
  const Y = (y) => top + y * s;
  const secW = Math.max(36, Math.min(80, f.b * s));
  const x0 = 30;
  let out = '';
  // section
  out += `<rect class="rc-concrete" x="${x0}" y="${Y(0)}" width="${px(secW)}" height="${px(H)}"/>`;
  out += `<circle class="rc-bar is-tension" cx="${px(x0 + secW / 2)}" cy="${px(Y(f.d))}" r="4"/>`;
  if (f.comp) out += `<circle class="rc-bar" cx="${px(x0 + secW / 2)}" cy="${px(Y(f.comp.d2))}" r="3.5"/>`;
  out += `<path class="rc-na" d="M${x0 - 8} ${px(Y(f.x))}H${px(x0 + secW + 260)}"/>`;
  out += text(x0 - 10, Y(f.x) + 4, 'NA', 'rc-dim-text', 'end');
  out += text(x0 + secW / 2, top - 10, f.tension === 'top' ? 'section (upside down)' : 'section', 'rc-dim-text');
  // strain
  const sx = x0 + secW + 50;
  const eTop = 34;
  const eBot = (eTop * (f.d - f.x)) / f.x;
  out += `<path class="rc-strain" d="M${sx} ${Y(0)}H${px(sx + eTop)}L${px(sx - Math.min(eBot, 60))} ${px(Y(f.d))}H${sx}Z"/>`;
  out += `<path class="rc-axis" d="M${sx} ${Y(0) - 6}V${px(Y(f.h) + 6)}"/>`;
  out += text(sx + eTop + 4, Y(0) + 4, '0.0035', 'rc-dim-text', 'start');
  out += text(sx - Math.min(eBot, 60) - 4, Y(f.d) + 4, 'εs', 'rc-dim-text', 'end');
  out += text(sx, top - 10, 'strain', 'rc-dim-text');
  // stress block and forces
  const bx = sx + 110;
  const bw = 40;
  out += `<rect class="rc-block" x="${bx}" y="${Y(0)}" width="${bw}" height="${px(0.9 * f.x * s)}"/>`;
  out += text(bx + bw / 2, top - 10, 'stresses', 'rc-dim-text');
  out += text(bx + bw + 6, Y(0) + 12, '0.45fcu', 'rc-dim-text', 'start');
  out += text(bx + bw + 6, Y(0.9 * f.x) + 4, '0.9x', 'rc-dim-text', 'start');
  const yc = Y(0.45 * f.x);
  const ys = Y(f.d);
  const arrow = (x1, x2, y, cls) => {
    const dir = Math.sign(x2 - x1);
    return `<g class="${cls}"><line x1="${px(x1)}" y1="${px(y)}" x2="${px(x2 - dir * 7)}" y2="${px(y)}"/><path d="M${px(x2)} ${px(y)}L${px(x2 - dir * 8)} ${px(y - 4)}L${px(x2 - dir * 8)} ${px(y + 4)}Z"/></g>`;
  };
  out += arrow(bx + bw + 70, bx + bw / 2 + 4, yc, 'rc-force');
  out += text(bx + bw + 74, yc + 4, 'Fcc', 'rc-force-text', 'start');
  out += arrow(bx + bw / 2 - 4, bx + bw + 70, ys, 'rc-force is-tension');
  out += text(bx + bw + 74, ys + 4, 'Fst', 'rc-force-text', 'start');
  // lever arm
  const zx = bx - 14;
  out += dim(zx, yc, zx, ys, `z = ${fmt(f.z, 1)}`, -1);
  out += dim(x0 + secW + 14, Y(0), x0 + secW + 14, Y(f.x), `x = ${fmt(f.x, 1)}`, 1);
  const W = bx + bw + 110;
  const Ht = top + H + 16;
  return `<svg class="f-svg rc-svg" viewBox="0 0 ${W} ${Ht}" style="max-width:${W}px" role="img" aria-label="Strain and stress block">${out}</svg>`;
}
