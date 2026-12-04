// Saving and opening structures: JSON download/upload, local autosave, bundled examples.

import { serialize, deserialize, ModelError } from '../engine/model.js';
import { slug } from '../core/format.js';

const AUTOSAVE_KEY = 'ceg410:autosave:v1';
const MAX_FILE_BYTES = 5_000_000;

export const EXAMPLES = [
  { file: 'examples/pratt-truss.json', title: 'Pratt truss', detail: '4 panels · 12 m span · 3 × 20 kN', thumb: 'M2 16h28M2 16l6-10h16l6 10M8 6v10M16 6v10M24 6v10M8 6l8 10 8-10' },
  { file: 'examples/warren-truss.json', title: 'Warren truss', detail: '3 panels · 12 m span · mixed loads', thumb: 'M2 16h28M5 6h22M2 16 5 6l6 10 5-10 5 10 6-10 3 10' },
  { file: 'examples/mau-three-bar-truss.json', title: 'Textbook truss (Mau §1.4)', detail: 'Matrix stiffness method · E 70 GPa · A 1430 mm²', thumb: 'M4 16 16 4l12 12H4' },
  { file: 'examples/roof-truss.json', title: 'Pratt roof truss', detail: '12 m span · 3 m rise · 3 × 10 kN', thumb: 'M2 16h28M2 16 16 4l14 12M9 10v6M16 4v12M23 10v6M9 10l7 6 7-6' },
];

export function restoreAutosave() {
  try {
    const text = localStorage.getItem(AUTOSAVE_KEY);
    return text ? deserialize(text) : null;
  } catch {
    return null;
  }
}

/** @returns {boolean} whether the save succeeded */
export function autosave(model) {
  try {
    localStorage.setItem(AUTOSAVE_KEY, serialize(model));
    return true;
  } catch {
    return false;
  }
}

export function downloadModel(model) {
  const filename = `${slug(model.meta.title || 'structure')}.json`;
  const blob = new Blob([serialize(model)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

export async function readModelFile(file) {
  if (file.size > MAX_FILE_BYTES) throw new ModelError('That file is too large to be a structure file.');
  return deserialize(await file.text());
}

export async function fetchExample(path) {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw new ModelError(`Couldn't load the example (${res.status}).`);
  return deserialize(await res.text());
}
