// Beam page: left tool rail + the options bar for the active tool.

import * as B from '../engine/beam.js';
import { fmtInput, parseNumber } from '../core/format.js';
import { icons, supportGlyphs } from './icons.js';

export const BEAM_TOOLS = [
  { id: 'select', label: 'Select and move', key: 'V', icon: 'select' },
  { id: 'support', label: 'Support', key: 'S', icon: 'support' },
  { id: 'point', label: 'Point load', key: 'P', icon: 'load' },
  { id: 'udl', label: 'Distributed load', key: 'U', icon: 'udl' },
  { id: 'moment', label: 'Moment', key: 'M', icon: 'moment' },
  { id: 'delete', label: 'Delete', key: 'E', icon: 'delete' },
];

const SUPPORT_LABELS = { pin: 'Pin', roller: 'Roller', fixed: 'Fixed' };

export function beamHint(tool, state) {
  switch (tool) {
    case 'select':
      return 'Drag supports and loads along the beam · drag the right end to change the span · drag empty space to pan';
    case 'support':
      return `Click on the beam to add a ${SUPPORT_LABELS[state.toolOptions.supportType].toLowerCase()} support.`;
    case 'point':
      return 'Click on the beam to add the point load.';
    case 'udl':
      return 'Drag along the beam from where the load starts to where it ends.';
    case 'moment':
      return 'Click on the beam to add the couple.';
    case 'delete':
      return 'Click a support or load to delete it. ⌘Z undoes.';
    default:
      return '';
  }
}

export function createBeamToolbar({ railEl, optionsEl, store, actions, toast }) {
  railEl.innerHTML =
    BEAM_TOOLS.map(
      (t) =>
        `<button class="tool" type="button" data-tool="${t.id}" aria-pressed="false" aria-label="${t.label} (${t.key})" data-tip="${t.label}  ·  ${t.key}">${icons[t.icon]}<span class="tool-key">${t.key}</span></button>`,
    ).join('') + `<span class="toolbar-sep"></span><button class="tool" type="button" data-action="fit" aria-label="Fit to view (F)" data-tip="Fit to view  ·  F">${icons.fit}</button>`;

  railEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.tool) actions.setTool(btn.dataset.tool);
    else if (btn.dataset.action === 'fit') actions.fit();
  });

  const num = (opt, label, unit, aria) =>
    `<label class="mini-field">${label} <input type="text" class="num" inputmode="decimal" data-opt="${opt}" aria-label="${aria}"><em>${unit}</em></label>`;

  function optionsMarkup(tool) {
    const o = store.state.toolOptions;
    switch (tool) {
      case 'select':
        return `<span class="opt-title">Beam</span><span class="opt-sep"></span>${num('L', 'Span L', 'm', 'Span in metres')}<span>Drag the right end to stretch it</span>`;
      case 'support':
        return `<span class="opt-title">Support</span><span class="opt-sep"></span><div class="segmented" role="group" aria-label="Support type">${Object.keys(SUPPORT_LABELS)
          .map((t) => `<button type="button" data-opt-support="${t}" aria-pressed="${o.supportType === t}">${supportGlyphs[t]}${SUPPORT_LABELS[t]}</button>`)
          .join('')}</div>`;
      case 'point':
        return `<span class="opt-title">Point load</span><span class="opt-sep"></span>${num('P', 'P', 'kN', 'P in kN')}<span>+ acts downward</span>`;
      case 'udl':
        return `<span class="opt-title">Distributed load</span><span class="opt-sep"></span>${num('w1', 'w<sub>start</sub>', 'kN/m', 'Intensity at the start in kN/m')}${num('w2', 'w<sub>end</sub>', 'kN/m', 'Intensity at the end in kN/m')}<span>+ down · equal = uniform</span>`;
      case 'moment':
        return `<span class="opt-title">Moment</span><span class="opt-sep"></span>${num('M', 'M', 'kN·m', 'M in kN·m')}<span>+ clockwise</span>`;
      case 'delete':
        return `<span class="opt-title">Delete</span><span>Click a support or load to remove it.</span>`;
      default:
        return '';
    }
  }

  let optionsKey = null;
  function render() {
    const { tool, toolOptions, model } = store.state;
    for (const btn of railEl.querySelectorAll('[data-tool]')) btn.setAttribute('aria-pressed', String(btn.dataset.tool === tool));
    if (optionsKey !== tool) {
      optionsKey = tool;
      optionsEl.innerHTML = optionsMarkup(tool);
    }
    for (const btn of optionsEl.querySelectorAll('[data-opt-support]')) btn.setAttribute('aria-pressed', String(btn.dataset.optSupport === toolOptions.supportType));
    for (const input of optionsEl.querySelectorAll('[data-opt]')) {
      if (input === document.activeElement) continue;
      input.value = fmtInput(input.dataset.opt === 'L' ? model.L : toolOptions[input.dataset.opt]);
    }
  }

  function setOption(input) {
    const v = parseNumber(input.value);
    const opt = input.dataset.opt;
    if (!Number.isFinite(v) || (opt === 'L' && !(v > 0))) {
      input.classList.add('is-invalid');
      return toast(opt === 'L' ? 'The span must be a number above zero, in metres.' : 'Enter a number, for example 10 or -5.', 'error');
    }
    input.classList.remove('is-invalid');
    if (opt === 'L') {
      if (Math.abs(v - store.state.model.L) > 1e-9) store.commit('Change span', (m) => B.setLength(m, v));
      actions.fit();
      return;
    }
    store.set({ toolOptions: { ...store.state.toolOptions, [opt]: v } });
  }

  optionsEl.addEventListener('click', (e) => {
    const support = e.target.closest('[data-opt-support]');
    if (support) store.set({ toolOptions: { ...store.state.toolOptions, supportType: support.dataset.optSupport } });
  });
  optionsEl.addEventListener('change', (e) => {
    const input = e.target.closest('[data-opt]');
    if (input) setOption(input);
  });
  optionsEl.addEventListener('keydown', (e) => {
    const input = e.target.closest('[data-opt]');
    if (!input || e.key !== 'Enter') return;
    e.preventDefault();
    setOption(input);
    input.select();
  });

  return { render };
}
