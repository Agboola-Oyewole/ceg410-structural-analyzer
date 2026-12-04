// Number and text formatting shared by the UI and renderers.

/** Round to `dp` decimals and drop trailing zeros: 3.500 → "3.5", -0 → "0". */
export function fmt(value, dp = 3) {
  if (!Number.isFinite(value)) return '–';
  const r = Number(value.toFixed(dp));
  return String(Object.is(r, -0) ? 0 : r);
}

/** Fixed decimals for aligned readouts: 3 → "3.00". */
export function fmtFixed(value, dp = 2) {
  if (!Number.isFinite(value)) return '–';
  const s = value.toFixed(dp);
  return /^-0\.?0*$/.test(s) ? s.slice(1) : s;
}

/**
 * Format a number for an editable input. Very large or small values use
 * engineering notation (exponent a multiple of 3): 2e8 → "200e6", 8e-5 → "80e-6".
 */
export function fmtInput(value) {
  if (!Number.isFinite(value)) return '';
  if (value === 0) return '0';
  const a = Math.abs(value);
  if (a >= 1e5 || a < 1e-3) {
    const exp = Math.floor(Math.log10(a) / 3) * 3;
    const mantissa = Number((value / 10 ** exp).toPrecision(6));
    return `${mantissa}e${exp}`;
  }
  return String(Number(value.toPrecision(10)));
}

/** Parse user input such as "4.5", "-10", "200e6", "2 x 10^8". Returns NaN if invalid. */
export function parseNumber(text) {
  const s = String(text)
    .trim()
    .replace(/\s+/g, '')
    .replace(/[×x]10\^?/i, 'e')
    .replace(/^\+/, '')
    .replace(/[−–]/g, '-');
  if (s === '' || !/^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return NaN;
  return Number(s);
}

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (text) => String(text).replace(/[&<>"']/g, (ch) => ENTITIES[ch]);

/** Filename-safe slug: "Pratt truss — 4 panels" → "pratt-truss-4-panels". */
export function slug(text) {
  return (
    String(text)
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/[\s_]+/g, '-')
      .replace(/-+/g, '-')
      .slice(0, 60) || 'structure'
  );
}
