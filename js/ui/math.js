// Turns the engine's LaTeX strings and step blocks into HTML using KaTeX
// (vendored in /vendor/katex so the app works offline).

import katex from '../../vendor/katex/katex.mjs';
import { esc } from '../core/format.js';
import { figureHtml } from './figures.js';

const cache = new Map();
const CACHE_LIMIT = 4000;

/** Render LaTeX to HTML. Results are cached, so re-rendering an unchanged sheet is cheap. */
export function tex(src, display = false) {
  const key = (display ? 'D:' : 'I:') + src;
  let html = cache.get(key);
  if (html === undefined) {
    try {
      html = katex.renderToString(src, { displayMode: display, throwOnError: false, strict: 'ignore' });
    } catch {
      html = `<code>${esc(src)}</code>`;
    }
    if (cache.size >= CACHE_LIMIT) cache.clear();
    cache.set(key, html);
  }
  return html;
}

/**
 * A displayed equation. Rendered in KaTeX's inline mode (with \\displaystyle
 * so fractions stay full size) because inline maths can wrap after = and +
 * on a narrow panel, while display maths can't.
 */
export function equation(src) {
  return tex(`\\displaystyle ${src}`);
}

/** Plain text with $…$ inline maths. */
export function rich(text) {
  return String(text)
    .split(/(\$[^$]+\$)/g)
    .map((part) => (part.length > 1 && part.startsWith('$') && part.endsWith('$') ? tex(part.slice(1, -1)) : esc(part)))
    .join('');
}

function tableHtml(block) {
  const align = block.align ?? [];
  const cls = (i) => (align[i] === 'r' ? ' class="r"' : align[i] === 'c' ? ' class="c"' : '');
  const head = block.head.map((h, i) => `<th${cls(i)}>${rich(h)}</th>`).join('');
  const body = block.rows.map((row) => `<tr>${row.map((v, i) => `<td${cls(i)}>${rich(v)}</td>`).join('')}</tr>`).join('');
  return `<div class="w-table-wrap"><table class="w-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

/**
 * A matrix with its row/column labels, e.g. [K] with u₁ v₁ …, optionally
 * followed by column vectors ({d}, = {F}). Rows/columns in `strike` are
 * greyed out (removed by the supports).
 */
function matrixHtml(b) {
  const strike = new Set(b.strike ?? []);
  const vecs = b.vectors ?? [];
  const mid = Math.floor((b.rows.length - 1) / 2);
  const isZero = (v) => /^-?0(\.0+)?$/.test(String(v));
  const num = (v) => esc(String(v).replace(/^-/, '−'));
  const head =
    `<th></th>${b.cols.map((c, k) => `<th class="${strike.has(k) ? 'is-struck' : ''}">${tex(c)}</th>`).join('')}` +
    vecs.map((v) => `<th class="mx-op"></th><th class="mx-vh">${tex(v.head)}</th>`).join('');
  const body = b.cells
    .map((row, r) => {
      const cells = row
        .map((v, k) => {
          const cls = ['mx-c', k === 0 ? 'mx-l' : '', k === row.length - 1 ? 'mx-r' : '', strike.has(k) || strike.has(r) ? 'is-struck' : '', isZero(v) ? 'is-zero' : ''];
          return `<td class="${cls.filter(Boolean).join(' ')}">${num(v)}</td>`;
        })
        .join('');
      const extra = vecs.map((v) => `<td class="mx-op">${r === mid ? esc(v.before ?? '') : ''}</td><td class="mx-c mx-l mx-r mx-v">${rich(String(v.cells[r] ?? '').replace(/^-/, '−'))}</td>`).join('');
      return `<tr><th class="${strike.has(r) ? 'is-struck' : ''}">${tex(b.rows[r])}</th>${cells}${extra}</tr>`;
    })
    .join('');
  return `<div class="w-matrix-wrap">${b.title ? `<div class="mx-title">${rich(b.title)}</div>` : ''}<table class="w-matrix"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

/** Render the step blocks produced by the engine (see truss-working.js). */
export function blocksHtml(blocks) {
  return blocks
    .map((b) => {
      switch (b.t) {
        case 'p':
          return `<p class="w-p">${rich(b.text)}</p>`;
        case 'note':
          return `<p class="w-note">${rich(b.text)}</p>`;
        case 'eq':
          return `<div class="w-eq">${equation(b.tex)}</div>`;
        case 'result':
          return `<div class="w-eq w-result">${equation(b.tex)}</div>`;
        case 'check':
          return `<div class="w-eq w-check">${equation(b.tex)}</div>`;
        case 'fail':
          return `<div class="w-eq w-fail">${equation(b.tex)}</div>`;
        case 'table':
          return tableHtml(b);
        case 'matrix':
          return matrixHtml(b);
        case 'matrices':
          return `<div class="w-mgrid">${b.items.map(matrixHtml).join('')}</div>`;
        case 'fig':
          return figureHtml(b);
        default:
          return '';
      }
    })
    .join('');
}
