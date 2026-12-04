// LaTeX building blocks for the step-by-step working.
//
// The engine writes every equation as a LaTeX string (rendered in the
// browser by KaTeX). Keeping the notation here means it can be changed in one
// place to match the lecture notes.

import { fmt } from '../core/format.js';

const TEX_SPECIAL = /[\\{}$&#^_%~]/g;
const TEX_ESCAPE = {
  '\\': '\\backslash{}',
  '{': '\\{',
  '}': '\\}',
  $: '\\$',
  '&': '\\&',
  '#': '\\#',
  '^': '\\hat{}',
  _: '\\_',
  '%': '\\%',
  '~': '\\sim{}',
};

/** A joint label set upright (roman), safe for any user-entered text. */
export function name(label) {
  const safe = String(label)
    .replace(TEX_SPECIAL, (ch) => TEX_ESCAPE[ch])
    .replace(/ /g, '\\ ');
  return `\\mathrm{${safe}}`;
}

/** Member force symbol, e.g. F_AB. */
export const force = (memberLabel) => `F_{${name(memberLabel)}}`;

/** Reaction symbol: H_A (horizontal) and V_A (vertical). */
export const reaction = (jointLabel, dir) => `${dir === 'x' ? 'H' : 'V'}_{${name(jointLabel)}}`;

/** Number for display. Default 2 decimals, trailing zeros dropped. */
export const num = (v, dp = 2) => fmt(v, dp);

/** A number that will be multiplied: negative values go in brackets. */
export const paren = (v, dp = 2) => (Number(fmt(v, dp)) < 0 ? `(${fmt(v, dp)})` : fmt(v, dp));

export const deg = (v) => `${fmt(v, 2)}^\\circ`;

export const kN = (v, dp = 2) => `${fmt(v, dp)}\\text{ kN}`;

export const text = (s) => `\\text{${String(s).replace(TEX_SPECIAL, (ch) => TEX_ESCAPE[ch])}}`;

/** Tension / compression tag for a member force. */
export function nature(N, tol) {
  if (Math.abs(N) <= tol) return '\\text{(zero)}';
  return N > 0 ? '\\text{(T)}' : '\\text{(C)}';
}

/** Arrow showing which way a positive or negative reaction acts. */
export function reactionArrow(value, dir, tol) {
  if (Math.abs(value) <= tol) return '';
  if (dir === 'x') return value > 0 ? '\\rightarrow' : '\\leftarrow';
  return value > 0 ? '\\uparrow' : '\\downarrow';
}

/**
 * Join signed terms into "a + b − c". Each term is { sign: ±1, body }.
 * An empty list gives "0".
 */
export function sum(terms) {
  if (!terms.length) return '0';
  return terms
    .map((t, i) => {
      if (i === 0) return t.sign < 0 ? `-${t.body}` : t.body;
      return `${t.sign < 0 ? ' - ' : ' + '}${t.body}`;
    })
    .join('');
}

/** Coefficient × symbol with 1 and −1 written without the number: 0.7071F, −F. */
export function coefTerm(coef, symbol, dp = 4) {
  const c = Number(fmt(coef, dp));
  if (c === 1) return { sign: 1, body: symbol };
  if (c === -1) return { sign: -1, body: symbol };
  return { sign: c < 0 ? -1 : 1, body: `${fmt(Math.abs(c), dp)}\\,${symbol}` };
}

export const CHECK = '\\;\\checkmark';
