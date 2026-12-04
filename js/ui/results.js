// Results views for the right-hand panel: the summary, a joint's free-body
// diagram, a member's details, and the full calculation sheet.
// Each function returns an HTML string; the panel decides when to redraw.

import * as T from '../engine/tex.js';
import { jointBalance } from '../engine/truss-working.js';
import { fmt, fmtFixed, esc } from '../core/format.js';
import { tex, rich, blocksHtml, equation } from './math.js';
import { icons } from './icons.js';

const NATURE = {
  tension: { short: 'T', word: 'Tension' },
  compression: { short: 'C', word: 'Compression' },
  zero: { short: '0', word: 'Zero force' },
};

const pill = (nature) => `<span class="pill pill--${nature}">${NATURE[nature].word}</span>`;

function reactionArrow(r) {
  if (r.value === 0) return '<span class="muted">–</span>';
  if (r.dir === 'x') return r.value > 0 ? '→' : '←';
  return r.value > 0 ? '↑' : '↓';
}

// ───────────────────────── summary ─────────────────────────

export function statusHtml(a) {
  if (!a || a.status === 'empty') {
    return `<div class="det"><span class="badge badge--neutral">Nothing to solve yet</span><p>Draw a truss and add supports and loads. Results appear here and update as you edit.</p></div>`;
  }
  if (!a.ok) {
    return `<div class="det det--danger"><span class="badge badge--danger">Can't solve</span><p>${esc(a.message)}</p></div>`;
  }
  const determinate = a.method === 'statics';
  return `<div class="det"><span class="badge badge--${determinate ? 'success' : 'warning'}">${
    determinate ? 'Solved · statically determinate' : `Solved · indeterminate (degree ${a.determinacy.degree})`
  }</span><p>${
    determinate
      ? 'Reactions from overall equilibrium, member forces by the method of joints, cross-checked with the stiffness method.'
      : 'Statics alone is not enough here, so the direct stiffness method (equilibrium plus compatibility) gives the forces.'
  }</p></div>`;
}

export function reactionsHtml(a) {
  if (!a.reactions.length) return '<span class="muted">No supports.</span>';
  const rows = a.reactions
    .map(
      (r) =>
        `<tr data-action="select-joint" data-value="${r.node}"><td>${tex(T.reaction(r.joint.label, r.dir))}</td><td class="r num">${fmtFixed(r.value, 2)}</td><td class="c arrow">${reactionArrow(r)}</td></tr>`,
    )
    .join('');
  return `<table class="rtable"><thead><tr><th>Reaction</th><th class="r">kN</th><th class="c">Acts</th></tr></thead><tbody>${rows}</tbody></table>`;
}

export function memberTableHtml(a) {
  const rows = a.truss.members
    .map((m) => {
      const r = a.members.get(m.id);
      return `<tr data-action="select-member" data-value="${m.id}"><td><span class="dot dot--${r.nature}"></span>${esc(m.label)}</td><td class="r num">${fmtFixed(r.N, 2)}</td><td class="c"><span class="tc tc--${r.nature}" title="${NATURE[r.nature].word}">${NATURE[r.nature].short}</span></td></tr>`;
    })
    .join('');
  return `<table class="rtable"><thead><tr><th>Member</th><th class="r">Force (kN)</th><th class="c">T/C</th></tr></thead><tbody>${rows}</tbody></table><p class="note">Tension positive. Click a row to see the member.</p>`;
}

export function extremesHtml(a) {
  let maxT = null;
  let maxC = null;
  for (const m of a.truss.members) {
    const N = a.members.get(m.id).N;
    if (N > 0 && (!maxT || N > maxT.N)) maxT = { m, N };
    if (N < 0 && (!maxC || N < maxC.N)) maxC = { m, N };
  }
  const row = (label, item) =>
    `<dt>${label}</dt><dd>${item ? `<button class="link" data-action="select-member" data-value="${item.m.id}">${esc(item.m.label)}</button> ${fmtFixed(item.N, 2)} kN` : '–'}</dd>`;
  const d = a.maxDisp;
  return `<dl class="kv">${row('Largest tension', maxT)}${row('Largest compression', maxC)}<dt>Largest deflection</dt><dd>${
    d.joint ? `${fmtFixed(d.value * 1000, 3)} mm at <button class="link" data-action="select-joint" data-value="${d.joint.id}">${esc(d.joint.label)}</button>` : '–'
  }</dd></dl>`;
}

// ───────────────────────── method of sections ─────────────────────────

export function sectionHtml(sec, a) {
  if (!sec) return '';
  const actions = `<div class="row-actions">${
    sec.free.size ? `<button class="btn btn-outline btn-sm" data-action="flip-cut">${icons.flip} Other side</button>` : ''
  }<button class="btn btn-outline btn-sm" data-action="clear-cut">${icons.x} Clear cut</button></div>`;
  if (!sec.unknowns) {
    return `<p class="w-note">${esc(sec.message)}</p>${actions}`;
  }
  const t = a.truss;
  const free = [...sec.free].map((id) => t.jointOf(id).label).join(', ');
  return `<p class="note" style="margin-top:0">Free body: joint${sec.free.size === 1 ? '' : 's'} <b>${esc(free)}</b></p>${blocksHtml(sec.blocks)}${actions}`;
}

// ───────────────────────── joint ─────────────────────────

const px = (n) => Math.round(n * 10) / 10;

function arrowSvg(x1, y1, x2, y2, cls) {
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const H = 9;
  const W = 4.5;
  const bx = x2 - H * Math.cos(ang);
  const by = y2 - H * Math.sin(ang);
  const nx = -Math.sin(ang) * W;
  const ny = Math.cos(ang) * W;
  return `<g class="${cls}"><line x1="${px(x1)}" y1="${px(y1)}" x2="${px(bx)}" y2="${px(by)}"/><path d="M${px(x2)} ${px(y2)}L${px(bx + nx)} ${px(by + ny)}L${px(bx - nx)} ${px(by - ny)}Z"/></g>`;
}

function labelSvg(x, y, dx, dy, lines, cls) {
  const anchor = dx > 0.35 ? 'start' : dx < -0.35 ? 'end' : 'middle';
  const top = dy > 0.35 ? y + 4 : dy < -0.35 ? y - 14 * (lines.length - 1) - 2 : y - 6 * (lines.length - 1) + 4;
  return `<text class="fbd-label ${cls}" x="${px(x)}" y="${px(top)}" text-anchor="${anchor}">${lines
    .map((l, i) => `<tspan x="${px(x)}" dy="${i ? 14 : 0}"${i === 0 ? ' class="fbd-name"' : ''}>${esc(l)}</tspan>`)
    .join('')}</text>`;
}

/** Free-body diagram of one joint: member forces, loads and reactions. */
export function fbdSvg(a, jointId) {
  const b = jointBalance(a.truss, a, jointId);
  const W = 288;
  const H = 240;
  const cx = W / 2;
  const cy = H / 2;
  const R0 = 9;
  const R1 = 70;
  const memberDirs = b.forces.filter((f) => f.kind === 'member').map((f) => [f.ux, -f.uy]);
  const busy = (dx, dy) => memberDirs.some(([mx, my]) => mx * dx + my * dy > 0.9);
  const taken = [];
  let svg = '';

  for (const f of b.forces) {
    const dx = f.ux;
    const dy = -f.uy;
    if (f.kind === 'member') {
      const near = [cx + dx * R0, cy + dy * R0];
      const far = [cx + dx * R1, cy + dy * R1];
      if (f.nature === 'zero') svg += `<line class="fbd-zero" x1="${px(near[0])}" y1="${px(near[1])}" x2="${px(far[0])}" y2="${px(far[1])}"/>`;
      else if (f.nature === 'tension') svg += arrowSvg(near[0], near[1], far[0], far[1], 'fbd-arrow fbd-tension');
      else svg += arrowSvg(far[0], far[1], cx + dx * (R0 + 1), cy + dy * (R0 + 1), 'fbd-arrow fbd-compression');
      svg += labelSvg(cx + dx * (R1 + 12), cy + dy * (R1 + 12), dx, dy, [f.member.label, `${fmt(f.value, 2)} kN`], `fbd-${f.nature}`);
      taken.push([dx, dy]);
    } else {
      // Push into the joint from the side the force comes from, unless a member is there.
      const hang = busy(-dx, -dy) && !busy(dx, dy);
      const L = 56;
      const [x1, y1, x2, y2] = hang
        ? [cx + dx * R0, cy + dy * R0, cx + dx * L, cy + dy * L]
        : [cx - dx * L, cy - dy * L, cx - dx * (R0 + 1), cy - dy * (R0 + 1)];
      const cls = f.kind === 'load' ? 'fbd-load' : 'fbd-reaction';
      svg += arrowSvg(x1, y1, x2, y2, `fbd-arrow ${cls}`);
      const s = hang ? 1 : -1;
      const name = f.kind === 'load' ? 'Load' : f.reaction.dir === 'x' ? `H${f.reaction.joint.label}` : `V${f.reaction.joint.label}`;
      svg += labelSvg(cx + s * dx * (L + 10), cy + s * dy * (L + 10), s * dx, s * dy, [name, `${fmt(f.value, 2)} kN`], cls);
      taken.push([s * dx, s * dy]);
    }
  }

  // Joint label goes in the emptiest direction.
  let lx = 0;
  let ly = 0;
  for (const [x, y] of taken) {
    lx -= x;
    ly -= y;
  }
  const len = Math.hypot(lx, ly);
  const [ux, uy] = len < 0.3 ? [-0.7, -0.7] : [lx / len, ly / len];
  svg += `<circle class="fbd-joint" cx="${cx}" cy="${cy}" r="5"/><text class="fbd-joint-label" x="${px(cx + ux * 22)}" y="${px(cy + uy * 22 + 4)}" text-anchor="middle">${esc(b.joint.label)}</text>`;

  return `<svg class="fbd" viewBox="0 0 ${W} ${H}" role="img" aria-label="Free-body diagram of joint ${esc(b.joint.label)}">${svg}</svg>`;
}

export function jointEquationsHtml(a, jointId) {
  const b = jointBalance(a.truss, a, jointId);
  if (!b.lines.length) return '<span class="muted">No forces act on this joint.</span>';
  return b.lines.map((l) => `<div class="w-eq w-pair"><div>${equation(l.symbolic)}</div><div class="w-cont">${equation(l.numeric)}</div></div>`).join('');
}

export function jointMembersHtml(a, jointId) {
  const t = a.truss;
  const list = t.membersAt(jointId);
  if (!list.length) return '<span class="muted">No members.</span>';
  return `<div class="chips">${list
    .map((m) => {
      const r = a.members.get(m.id);
      return `<button class="chip chip--${r.nature}" data-action="select-member" data-value="${m.id}">${esc(m.label)} · ${fmtFixed(r.N, 2)}</button>`;
    })
    .join('')}</div>`;
}

export function jointStepHtml(a, jointId) {
  const card = a.working.sections.flatMap((s) => s.cards ?? []).find((c) => c.joint === jointId);
  const reaction = a.reactions.filter((r) => r.node === jointId);
  let html = '';
  if (reaction.length) {
    html += `<dl class="kv">${reaction
      .map((r) => `<dt>${tex(T.reaction(r.joint.label, r.dir))}</dt><dd>${fmtFixed(r.value, 2)} kN ${reactionArrow(r)}</dd>`)
      .join('')}</dl>`;
  }
  if (card) {
    html += `<p class="note">${rich(`Step in the method of joints. ${card.subtitle}.`)}</p><button class="btn btn-outline btn-sm btn-block" data-action="open-working" style="margin-top:8px">${icons.sheet} Show this step in the working</button>`;
  } else if (a.method === 'statics') {
    html += '<p class="note">This joint wasn’t needed to find any force, so it serves as an equilibrium check.</p>';
  }
  return html;
}

// ───────────────────────── member ─────────────────────────

export function memberResultHtml(a, memberId) {
  const t = a.truss;
  const m = t.memberById.get(memberId);
  const r = a.members.get(memberId);
  const at = a.working.solvedAt.get(memberId);
  const found =
    at === 'inspection'
      ? 'Inspection (zero-force rule)'
      : at
        ? `Method of joints, joint ${esc(t.jointOf(at).label)}`
        : a.method === 'statics'
          ? 'Simultaneous solution'
          : 'Direct stiffness method';
  return `<div class="bigval"><b class="is-${r.nature}">${fmtFixed(r.N, 2)}</b><span>kN</span>${pill(r.nature)}</div>
    <dl class="kv" style="margin-top:12px">
      <dt>Length L</dt><dd>${fmtFixed(m.L, 3)} m</dd>
      <dt>Area A</dt><dd>${fmt(m.A * 1e6, 1)} mm²</dd>
      <dt>Modulus E</dt><dd>${fmt(m.E / 1e6, 1)} GPa</dd>
      <dt>Stress σ = N/A</dt><dd>${fmtFixed(r.stress / 1000, 2)} MPa</dd>
      <dt>Strain ε = σ/E</dt><dd>${fmt((r.stress / m.E) * 1e6, 1)} µε</dd>
      <dt>Change in length δ = NL/EA</dt><dd>${fmtFixed(r.elongation * 1000, 3)} mm</dd>
      <dt>Found by</dt><dd class="text">${found}</dd>
    </dl>`;
}

// ───────────────────────── calculation sheet ─────────────────────────

function cardHtml(c) {
  const head = c.joint
    ? `<button class="w-card-head" data-action="card" data-value="${c.joint}"><b>${esc(c.title)}</b><span>${rich(c.subtitle)}</span></button>`
    : `<div class="w-card-head"><b>${esc(c.title)}</b><span>${rich(c.subtitle)}</span></div>`;
  return `<article class="w-card"${c.joint ? ` data-joint="${c.joint}"` : ''}>${head}<div class="w-card-body">${blocksHtml(c.blocks)}</div></article>`;
}

export function workingHtml(a, sec) {
  if (!a || a.status === 'empty' || !a.working) {
    return '<div class="sheet-empty"><p>The calculation sheet fills in once there is a truss to analyse.</p></div>';
  }
  const sections = [...a.working.sections];
  if (sec?.unknowns && sec.blocks.length) sections.push({ id: 'section-cut', title: 'Method of sections (your cut)', blocks: sec.blocks });
  return sections
    .map(
      (s, i) =>
        `<section class="w-section" id="w-${s.id}"><h3 class="w-title"><span class="w-num">${i + 1}</span>${esc(s.title)}</h3>${blocksHtml(s.blocks)}${(s.cards ?? []).map(cardHtml).join('')}</section>`,
    )
    .join('');
}
