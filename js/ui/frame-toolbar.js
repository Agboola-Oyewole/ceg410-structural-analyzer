// Frames page: left tool rail + the options bar for the active tool.

import * as M from '../engine/model.js';
import { FRAME_SUPPORTS } from '../engine/frame.js';
import { fmtInput, parseNumber, esc } from '../core/format.js';
import { icons, supportGlyphs } from './icons.js';

export const FRAME_TOOLS = [
  { id: 'select', label: 'Select and move', key: 'V', icon: 'select' },
  { id: 'joint', label: 'Joint', key: 'J', icon: 'joint' },
  { id: 'member', label: 'Member', key: 'M', icon: 'member' },
  { id: 'support', label: 'Support', key: 'S', icon: 'support' },
  { id: 'load', label: 'Joint load', key: 'L', icon: 'load' },
  { id: 'point', label: 'Point load on a member', key: 'P', icon: 'pointLoad' },
  { id: 'udl', label: 'Distributed load on a member', key: 'U', icon: 'udl' },
  { id: 'delete', label: 'Delete', key: 'E', icon: 'delete' },
];

export function frameHint(tool, state, ui) {
  switch (tool) {
    case 'select':
      return 'Click to select · drag a joint to move it · drag empty space (or hold Space) to pan';
    case 'joint':
      return 'Click to place a joint. It snaps to the grid.';
    case 'member': {
      const start = ui.chainStart && M.jointById(state.model, ui.chainStart);
      return start
        ? `Drawing from ${start.label}: click the next point, or drag a new member (kept level or plumb) · Esc or right-click to finish.`
        : 'Drag from point to point to draw a member, or click point after point to chain members.';
    }
    case 'support':
      return `Click a joint to give it a ${FRAME_SUPPORTS[state.toolOptions.supportType].label.toLowerCase()} support.`;
    case 'load':
      return 'Click a joint to apply Fx, Fy and M there.';
    case 'point':
      return 'Click on a member to add the point load there.';
    case 'udl':
      return 'Click a member to load all of it, or drag along it to load part.';
    case 'delete':
      return 'Click any joint, member, support or load to delete it. ⌘Z undoes.';
    default:
      return '';
  }
}

export function createFrameToolbar({ railEl, optionsEl, store, ui, actions, toast }) {
  railEl.innerHTML =
    FRAME_TOOLS.map(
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
        return `<span class="opt-title">Select</span><span>Drag joints to reshape · click a member or load to edit it</span>`;
      case 'joint':
        return `<span class="opt-title">Joint</span><span class="opt-sep"></span>${num('jx', 'x', 'm', 'x coordinate')}${num('jy', 'y', 'm', 'y coordinate')}<button class="btn btn-outline btn-sm" type="button" data-opt-action="add-joint">Add joint</button>`;
      case 'member':
        return `<span class="opt-title">Member</span><span class="opt-sep"></span>${num('k', 'I ×', '', 'Second moment of area as a multiple of I')}<span data-opt-out="chain"></span>`;
      case 'support':
        return `<span class="opt-title">Support</span><span class="opt-sep"></span><div class="segmented" role="group" aria-label="Support type">${Object.entries(FRAME_SUPPORTS)
          .map(([t, s]) => `<button type="button" data-opt-support="${t}" aria-pressed="${o.supportType === t}">${supportGlyphs[t]}${s.label}</button>`)
          .join('')}</div>`;
      case 'load':
        return `<span class="opt-title">Joint load</span><span class="opt-sep"></span>${num('Fx', 'F<sub>x</sub>', 'kN', 'Fx in kN')}${num('Fy', 'F<sub>y</sub>', 'kN', 'Fy in kN')}${num('Mj', 'M', 'kN·m', 'M in kN·m')}<span>+ right, up, clockwise</span>`;
      case 'point':
        return `<span class="opt-title">Point load</span><span class="opt-sep"></span>${num('P', 'P', 'kN', 'P in kN')}<span>+ down on beams, → on columns</span>`;
      case 'udl':
        return `<span class="opt-title">Distributed load</span><span class="opt-sep"></span>${num('w1', 'w<sub>start</sub>', 'kN/m', 'Intensity at the start in kN/m')}${num('w2', 'w<sub>end</sub>', 'kN/m', 'Intensity at the end in kN/m')}<span>+ down / → · equal = uniform</span>`;
      case 'delete':
        return `<span class="opt-title">Delete</span><span>Click an item to remove it. Deleting a joint removes its members too.</span>`;
      default:
        return '';
    }
  }

  let optionsKey = null;
  function render() {
    const { tool, toolOptions } = store.state;
    for (const btn of railEl.querySelectorAll('[data-tool]')) btn.setAttribute('aria-pressed', String(btn.dataset.tool === tool));
    if (optionsKey !== tool) {
      optionsKey = tool;
      optionsEl.innerHTML = optionsMarkup(tool);
      for (const input of optionsEl.querySelectorAll('[data-opt="jx"], [data-opt="jy"]')) input.value = '0';
    }
    for (const btn of optionsEl.querySelectorAll('[data-opt-support]')) btn.setAttribute('aria-pressed', String(btn.dataset.optSupport === toolOptions.supportType));
    for (const input of optionsEl.querySelectorAll('[data-opt]')) {
      if (input === document.activeElement || input.dataset.opt === 'jx' || input.dataset.opt === 'jy') continue;
      input.value = fmtInput(toolOptions[input.dataset.opt]);
    }
    const chain = optionsEl.querySelector('[data-opt-out="chain"]');
    if (chain) {
      const start = ui.chainStart && M.jointById(store.state.model, ui.chainStart);
      const html = start ? `Drawing from <b>${esc(start.label)}</b> <button class="btn btn-outline btn-sm" type="button" data-opt-action="finish">Finish (Esc)</button>` : 'Drag from point to point';
      if (chain.dataset.html !== html) {
        chain.innerHTML = html;
        chain.dataset.html = html;
      }
    }
  }

  function addJointFromInputs() {
    const x = parseNumber(optionsEl.querySelector('[data-opt="jx"]').value);
    const y = parseNumber(optionsEl.querySelector('[data-opt="jy"]').value);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return toast('Enter numeric x and y coordinates.', 'error');
    try {
      const joint = store.commit('Add joint', (m) => M.addJoint(m, x, y));
      store.set({ selection: { kind: 'joint', id: joint.id } });
      toast(`Joint ${joint.label} added at (${x}, ${y}).`, 'success');
    } catch (err) {
      if (err instanceof M.ModelError) toast(err.message, 'error');
      else throw err;
    }
  }

  function setOption(input) {
    const v = parseNumber(input.value);
    const opt = input.dataset.opt;
    if (!Number.isFinite(v) || (opt === 'k' && !(v > 0))) {
      input.classList.add('is-invalid');
      return toast(opt === 'k' ? 'I must be a multiple above zero, for example 2.' : 'Enter a number, for example 10 or -5.', 'error');
    }
    input.classList.remove('is-invalid');
    store.set({ toolOptions: { ...store.state.toolOptions, [opt]: v } });
  }

  optionsEl.addEventListener('click', (e) => {
    const support = e.target.closest('[data-opt-support]');
    if (support) return store.set({ toolOptions: { ...store.state.toolOptions, supportType: support.dataset.optSupport } });
    const action = e.target.closest('[data-opt-action]')?.dataset.optAction;
    if (action === 'add-joint') addJointFromInputs();
    if (action === 'finish') {
      ui.chainStart = null;
      render();
      actions.requestRender();
    }
  });
  optionsEl.addEventListener('change', (e) => {
    const input = e.target.closest('[data-opt]');
    if (input && input.dataset.opt !== 'jx' && input.dataset.opt !== 'jy') setOption(input);
  });
  optionsEl.addEventListener('keydown', (e) => {
    const input = e.target.closest('[data-opt]');
    if (!input || e.key !== 'Enter') return;
    e.preventDefault();
    if (input.dataset.opt === 'jx' || input.dataset.opt === 'jy') addJointFromInputs();
    else {
      setOption(input);
      input.select();
    }
  });

  return { render };
}
