// SVG symbols drawn at a fixed screen size: supports and load arrows.

import { fmt } from '../core/format.js';

const px = (n) => Math.round(n * 10) / 10;

function hatch(y) {
  let d = '';
  for (let x = -13; x <= 17; x += 6) d += `M${x} ${y}l-5 6`;
  return `<path class="support-hatch" d="${d}"/>`;
}

const SUPPORT_BODY = {
  pin: `<rect class="hit" x="-18" y="2" width="36" height="26"/><path class="support-shape" d="M0 0L-11 18H11Z"/><path class="support-ground" d="M-17 18H17"/>${hatch(18)}`,
  roller: `<rect class="hit" x="-18" y="2" width="36" height="32"/><path class="support-shape" d="M0 0L-11 15H11Z"/><circle class="support-shape" cx="-6" cy="19.5" r="3.5"/><circle class="support-shape" cx="6" cy="19.5" r="3.5"/><path class="support-ground" d="M-17 24H17"/>${hatch(24)}`,
};
SUPPORT_BODY.rollerX = SUPPORT_BODY.roller;

/** Support drawn with its apex on the joint. Roller (wall) is rotated so the wall is on the left. */
export function supportMarkup(support, [x, y]) {
  const rotate = support.type === 'rollerX' ? ' rotate(90)' : '';
  return `<g class="support" data-kind="support" data-id="${support.id}" data-joint="${support.node}" transform="translate(${px(x)} ${px(y)})${rotate}">${SUPPORT_BODY[support.type] ?? ''}</g>`;
}

function arrow(x1, y1, x2, y2) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const H = 10;
  const W = 5;
  const bx = x2 - H * Math.cos(a);
  const by = y2 - H * Math.sin(a);
  const nx = -Math.sin(a) * W;
  const ny = Math.cos(a) * W;
  return (
    `<line class="hit" x1="${px(x1)}" y1="${px(y1)}" x2="${px(x2)}" y2="${px(y2)}"/>` +
    `<line class="load-line" x1="${px(x1)}" y1="${px(y1)}" x2="${px(bx)}" y2="${px(by)}"/>` +
    `<path class="load-head" d="M${px(x2)} ${px(y2)}L${px(bx + nx)} ${px(by + ny)}L${px(bx - nx)} ${px(by - ny)}Z"/>`
  );
}

const GAP = 8;
const LEN = 50;

/**
 * Point load at a joint. Each component is drawn on a screen side
 * (`sides.v`: −1 above / +1 below, `sides.h`: −1 left / +1 right): either
 * pushing into the joint, or hanging off it when the push side is crowded by members.
 */
export function loadMarkup(load, [x, y], sides) {
  let out = '';
  if (load.Fy) {
    const s = sides.v;
    const pushing = (load.Fy < 0 ? 1 : -1) === -s; // force points from the arrow's side towards the joint
    const near = y + s * GAP;
    const far = y + s * (GAP + LEN);
    out += pushing ? arrow(x, far, x, near) : arrow(x, near, x, far);
    out += `<text class="load-label" x="${px(x)}" y="${px(far + (s < 0 ? -7 : 15))}" text-anchor="middle">${fmt(Math.abs(load.Fy))} kN</text>`;
  }
  if (load.Fx) {
    const s = sides.h;
    const pushing = (load.Fx > 0 ? 1 : -1) === -s;
    const near = x + s * GAP;
    const far = x + s * (GAP + LEN);
    out += pushing ? arrow(far, y, near, y) : arrow(near, y, far, y);
    out += `<text class="load-label" x="${px((near + far) / 2)}" y="${px(y - 9)}" text-anchor="middle">${fmt(Math.abs(load.Fx))} kN</text>`;
  }
  return `<g class="load" data-kind="load" data-id="${load.id}" data-joint="${load.node}">${out}</g>`;
}

/** An arrow with no hit area (results overlays: reactions, cut forces). */
export function plainArrow(x1, y1, x2, y2, cls, head = 9) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const W = head / 2;
  const bx = x2 - head * Math.cos(a);
  const by = y2 - head * Math.sin(a);
  const nx = -Math.sin(a) * W;
  const ny = Math.cos(a) * W;
  return `<g class="${cls}"><line x1="${px(x1)}" y1="${px(y1)}" x2="${px(bx)}" y2="${px(by)}"/><path d="M${px(x2)} ${px(y2)}L${px(bx + nx)} ${px(by + ny)}L${px(bx - nx)} ${px(by - ny)}Z"/></g>`;
}

const sub = (main, s) => `${main}<tspan class="sub" dy="3">${s}</tspan><tspan dy="-3"> </tspan>`;

/**
 * Support reaction drawn next to its support symbol, pointing the way it
 * actually acts, e.g. "V_A = 30 kN" under a pin with an upward arrow.
 */
export function reactionMarkup(reaction, [x, y], label) {
  const v = reaction.value;
  const text = `${sub(reaction.dir === 'x' ? 'H' : 'V', label)}= ${fmt(Math.abs(v), 2)} kN`;
  if (reaction.dir === 'y') {
    const near = y + 40;
    const far = y + 84;
    const arrowEl = v > 0 ? plainArrow(x, far, x, near, 'reaction-arrow') : plainArrow(x, near, x, far, 'reaction-arrow');
    return `${arrowEl}<text class="reaction-label" x="${px(x + 9)}" y="${px(far - 4)}">${text}</text>`;
  }
  // Horizontal: level with the support's base (pin) or beyond the wall (rollerX), label underneath.
  const wall = reaction.type === 'rollerX';
  const yy = wall ? y : y + 14;
  const near = x - (wall ? 46 : 20);
  const far = near - 50;
  const arrowEl = v > 0 ? plainArrow(far, yy, near, yy, 'reaction-arrow') : plainArrow(near, yy, far, yy, 'reaction-arrow');
  return `${arrowEl}<text class="reaction-label" x="${px((near + far) / 2)}" y="${px(yy + 18)}" text-anchor="middle">${text}</text>`;
}
