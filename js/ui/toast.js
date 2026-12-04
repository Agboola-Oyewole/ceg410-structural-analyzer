import { icons } from './icons.js';
import { esc } from '../core/format.js';

const MAX_TOASTS = 3;

export function createToaster(container) {
  return function toast(message, type = 'info', timeout = type === 'error' ? 4000 : 2600) {
    while (container.children.length >= MAX_TOASTS) container.firstElementChild.remove();
    const el = document.createElement('div');
    el.className = `toast toast--${type}`;
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    const icon = type === 'error' ? icons.alert : type === 'success' ? icons.check : icons.info;
    el.innerHTML = `${icon}<span>${esc(message)}</span>`;
    container.append(el);
    setTimeout(() => {
      el.classList.add('is-leaving');
      setTimeout(() => el.remove(), 220);
    }, timeout);
  };
}
