// Left tool rail + the floating options bar for the active tool.

import * as M from '../engine/model.js';
import { fmtInput, parseNumber, esc } from '../core/format.js';
import { icons, supportGlyphs } from './icons.js';

export const TOOLS = [
  { id: 'select', label: 'Select and move', key: 'V' },
  { id: 'joint', label: 'Joint', key: 'J' },
  { id: 'member', label: 'Member', key: 'M' },
  { id: 'support', label: 'Support', key: 'S' },
  { id: 'load', label: 'Load', key: 'L' },
  { id: 'section', label: 'Section cut', key: 'C' },
  { id: 'delete', label: 'Delete', key: 'E' },
];

export function hintFor(tool, state, ui) {
  switch (tool) {
    case 'select':
      return 'Click to select · drag a joint to move it · drag empty space (or hold Space) to pan';
    case 'joint':
      return 'Click to place a joint. It snaps to the grid, or type exact coordinates above.';
    case 'member': {
      const start = ui.chainStart && M.jointById(state.model, ui.chainStart);
      return start
        ? `Drawing from joint ${start.label}. Click the next point, or drag a new member · Esc or right-click to finish.`
        : 'Drag from point to point to draw a member, or click point after point to chain members. Joints are added for you.';
    }
    case 'support':
      return `Click a joint to give it a ${M.SUPPORT_TYPES[state.toolOptions.supportType].label.toLowerCase()} support.`;
    case 'load':
      return 'Click a joint to apply the load. Edit an existing load in the panel on the right.';
    case 'section':
      return state.cut
        ? 'Click either side of the cut to choose the free body · drag again for a new cut · Esc clears it'
        : 'Drag a line across the truss through at most 3 members (method of sections).';
    case 'delete':
      return 'Click any joint, member, support or load to delete it. ⌘Z undoes.';
    default:
      return '';
  }
}

export function createToolbar({ railEl, optionsEl, store, ui, actions, toast }) {
  railEl.innerHTML =
    TOOLS.map(
      (t) =>
        `<button class="tool" type="button" data-tool="${t.id}" aria-pressed="false" aria-label="${t.label} (${t.key})" data-tip="${t.label}  ·  ${t.key}">${icons[t.id]}<span class="tool-key">${t.key}</span></button>`,
    ).join('') + `<span class="toolbar-sep"></span><button class="tool" type="button" data-action="fit" aria-label="Fit to view (F)" data-tip="Fit to view  ·  F">${icons.fit}</button>`;

  railEl.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.tool) actions.setTool(btn.dataset.tool);
    else if (btn.dataset.action === 'fit') actions.fit();
  });

  let optionsKey = null;

  function optionsMarkup(tool) {
    const o = store.state.toolOptions;
    switch (tool) {
      case 'select':
        return `<span class="opt-title">Select</span><span>Drag joints to reshape · click members to edit their section</span>`;
      case 'joint':
        return `<span class="opt-title">Joint</span><span class="opt-sep"></span>
          <label class="mini-field">x <input type="text" class="num" inputmode="decimal" data-opt="jx" value="0" aria-label="x coordinate"><em>m</em></label>
          <label class="mini-field">y <input type="text" class="num" inputmode="decimal" data-opt="jy" value="0" aria-label="y coordinate"><em>m</em></label>
          <button class="btn btn-outline btn-sm" type="button" data-opt-action="add-joint">Add joint</button>`;
      case 'member':
        return `<span class="opt-title">Member</span><span class="opt-sep"></span><span data-opt-out="chain"></span>`;
      case 'support':
        return `<span class="opt-title">Support</span><span class="opt-sep"></span><div class="segmented" role="group" aria-label="Support type">${['pin', 'roller', 'rollerX']
          .map((t) => `<button type="button" data-opt-support="${t}" aria-pressed="${o.supportType === t}">${supportGlyphs[t]}${M.SUPPORT_TYPES[t].label}</button>`)
          .join('')}</div>`;
      case 'load':
        return `<span class="opt-title">Load</span><span class="opt-sep"></span>
          <label class="mini-field">F<sub>x</sub> <input type="text" class="num" inputmode="decimal" data-opt="Fx" aria-label="Fx in kN"><em>kN</em></label>
          <label class="mini-field">F<sub>y</sub> <input type="text" class="num" inputmode="decimal" data-opt="Fy" aria-label="Fy in kN"><em>kN</em></label>
          <span>+ right / up</span>`;
      case 'section':
        return `<span class="opt-title">Section</span><span class="opt-sep"></span><span>Drag across the truss · click a side to keep it</span>
          <button class="btn btn-outline btn-sm" type="button" data-opt-action="flip-cut">${icons.flip} Other side</button>
          <button class="btn btn-outline btn-sm" type="button" data-opt-action="clear-cut">Clear</button>`;
      case 'delete':
        return `<span class="opt-title">Delete</span><span>Click an item to remove it. Deleting a joint removes its members too.</span>`;
      default:
        return '';
    }
  }

  function render() {
    const { tool, toolOptions } = store.state;
    for (const btn of railEl.querySelectorAll('[data-tool]')) btn.setAttribute('aria-pressed', String(btn.dataset.tool === tool));

    if (optionsKey !== tool) {
      optionsKey = tool;
      optionsEl.innerHTML = optionsMarkup(tool);
    }
    for (const btn of optionsEl.querySelectorAll('[data-opt-support]')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.optSupport === toolOptions.supportType));
    }
    for (const input of optionsEl.querySelectorAll('[data-opt="Fx"], [data-opt="Fy"]')) {
      if (input !== document.activeElement) input.value = fmtInput(toolOptions[input.dataset.opt]);
    }
    for (const btn of optionsEl.querySelectorAll('[data-opt-action="flip-cut"], [data-opt-action="clear-cut"]')) btn.disabled = !store.state.cut;
    const chain = optionsEl.querySelector('[data-opt-out="chain"]');
    if (chain) {
      const start = ui.chainStart && M.jointById(store.state.model, ui.chainStart);
      const html = start
        ? `Drawing from <b>${esc(start.label)}</b> <button class="btn btn-outline btn-sm" type="button" data-opt-action="finish">Finish (Esc)</button>`
        : 'Drag from point to point';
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

  function setForce(input) {
    const v = parseNumber(input.value);
    if (!Number.isFinite(v)) {
      input.classList.add('is-invalid');
      return toast('Enter a number in kN, for example -10.', 'error');
    }
    input.classList.remove('is-invalid');
    store.set({ toolOptions: { ...store.state.toolOptions, [input.dataset.opt]: v } });
  }

  optionsEl.addEventListener('click', (e) => {
    const support = e.target.closest('[data-opt-support]');
    if (support) return store.set({ toolOptions: { ...store.state.toolOptions, supportType: support.dataset.optSupport } });
    const action = e.target.closest('[data-opt-action]')?.dataset.optAction;
    if (action === 'add-joint') addJointFromInputs();
    if (action === 'flip-cut') actions.flipCut();
    if (action === 'clear-cut') actions.clearCut();
    if (action === 'finish') {
      ui.chainStart = null;
      render();
      actions.requestRender();
    }
  });

  optionsEl.addEventListener('change', (e) => {
    const input = e.target.closest('[data-opt="Fx"], [data-opt="Fy"]');
    if (input) setForce(input);
  });

  optionsEl.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const input = e.target.closest('[data-opt]');
    if (!input) return;
    e.preventDefault();
    if (input.dataset.opt === 'jx' || input.dataset.opt === 'jy') addJointFromInputs();
    else setForce(input);
  });

  return { render };
}
