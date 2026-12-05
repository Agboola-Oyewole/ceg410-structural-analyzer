// Design page canvas: the beam's cross-sections (midspan and/or support)
// with their bars, links and dimensions, at one scale, fitted to the canvas:
// side by side on a wide canvas, stacked on a tall one. Pure strings.

import { sectionMarkup, sectionSize } from './rc-section.js';
import { sectionData } from '../engine/rc-working.js';

const PAD = 28;

/** The sections to draw: the design's, or the bare concrete when it can't be designed. */
function sectionsOf(r) {
  if (r?.ok) return r.sections.map((s) => sectionData(r, s));
  const m = r?.input;
  if (!(m?.b > 0 && m?.h > 0)) return [];
  return [{ b: m.b, h: m.h, cover: m.cover > 0 ? m.cover : 25, link: m.link > 0 ? m.link : 8, title: 'Section' }];
}

export function designCanvasMarkup(r, { w, h }) {
  const list = sectionsOf(r);
  if (!list.length || !(w > 0 && h > 0)) return '';
  const across = w >= h * 1.05 || list.length === 1;
  // size at 1 px/mm, then scale to fit (labels and dimensions keep their pixel size)
  const fixedW = (s) => sectionSize(s, 0).w;
  const fixedH = (s) => sectionSize(s, 0).h;
  const gap = 24;
  let scale;
  if (across) {
    const room = w - 2 * PAD - gap * (list.length - 1) - list.reduce((a, s) => a + fixedW(s), 0);
    scale = Math.min(room / list.reduce((a, s) => a + s.b, 0), (h - 2 * PAD - Math.max(...list.map(fixedH))) / Math.max(...list.map((s) => s.h)));
  } else {
    const room = h - 2 * PAD - gap * (list.length - 1) - list.reduce((a, s) => a + fixedH(s), 0);
    scale = Math.min(room / list.reduce((a, s) => a + s.h, 0), (w - 2 * PAD - Math.max(...list.map(fixedW))) / Math.max(...list.map((s) => s.b)));
  }
  scale = Math.max(0.12, Math.min(scale, 1.2));
  const sizes = list.map((s) => sectionSize(s, scale));
  const totalW = across ? sizes.reduce((a, s) => a + s.w, 0) + gap * (list.length - 1) : Math.max(...sizes.map((s) => s.w));
  const totalH = across ? Math.max(...sizes.map((s) => s.h)) : sizes.reduce((a, s) => a + s.h, 0) + gap * (list.length - 1);
  let x = (w - totalW) / 2;
  let y = (h - totalH) / 2;
  let out = '';
  list.forEach((s, i) => {
    const sz = sizes[i];
    if (across) {
      out += sectionMarkup(s, x, y + (totalH - sz.h) / 2, scale);
      x += sz.w + gap;
    } else {
      out += sectionMarkup(s, x + (totalW - sz.w) / 2, y, scale);
      y += sz.h + gap;
    }
  });
  return `<g class="rc-canvas">${out}</g>`;
}
