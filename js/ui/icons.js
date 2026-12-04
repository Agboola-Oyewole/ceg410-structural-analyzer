// Inline SVG icons (24×24, stroke-based) so the app has no icon-font dependency.

const icon = (body, extra = '') =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra}>${body}</svg>`;

export const icons = {
  logo: icon('<path d="M2.5 17.5h19"/><path d="M2.5 17.5 7 9.5h10l4.5 8"/><path d="M7 9.5l5 8 5-8M12 17.5v-8"/>', ' stroke-width="2"'),
  select: icon('<path d="M5 3.5 18.5 10l-6 1.8-2.3 6.2z"/><path d="m13 12.5 5 5"/>'),
  joint: icon('<circle cx="12" cy="12" r="3.5"/><path d="M12 3v3.5M12 17.5V21M3 12h3.5M17.5 12H21"/>'),
  member: icon('<circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="5.5" r="2.5"/><path d="m7.3 16.7 9.4-9.4"/>'),
  support: icon('<path d="M12 5 6 15h12z"/><path d="M4 19h16"/><path d="m7 19-1.5 2.5M11 19l-1.5 2.5M15 19l-1.5 2.5M19 19l-1.5 2.5"/>'),
  load: icon('<path d="M12 3v13"/><path d="m7 11.5 5 5 5-5"/><path d="M5 21h14"/>'),
  delete: icon('<path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="m5.5 7 1 12.5a1.5 1.5 0 0 0 1.5 1.5h8a1.5 1.5 0 0 0 1.5-1.5l1-12.5"/><path d="M9 7V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V7"/>'),
  undo: icon('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
  redo: icon('<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>'),
  fit: icon('<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>'),
  zoomIn: icon('<path d="M12 5v14M5 12h14"/>'),
  zoomOut: icon('<path d="M5 12h14"/>'),
  sun: icon('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/>'),
  moon: icon('<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/>'),
  filePlus: icon('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M12 11.5v6M9 14.5h6"/>'),
  folder: icon('<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h3.6l2 2.2h7.4A2.5 2.5 0 0 1 21 9.7v7.8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"/>'),
  download: icon('<path d="M12 4v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M5 20h14"/>'),
  book: icon('<path d="M4 19.5V5a2 2 0 0 1 2-2h14v14H6a2 2 0 0 0-2 2.5z"/><path d="M4 19.5A2 2 0 0 0 6 21h14v-4"/><path d="M8.5 7.5h7"/>'),
  chevronDown: icon('<path d="m6 9 6 6 6-6"/>'),
  chevronUp: icon('<path d="m6 15 6-6 6 6"/>'),
  more: icon('<circle cx="5" cy="12" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="19" cy="12" r="1.4"/>'),
  x: icon('<path d="M18 6 6 18M6 6l12 12"/>'),
  check: icon('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
  alert: icon('<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01"/>'),
  info: icon('<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.5v.01"/>'),
  section: icon('<circle cx="6" cy="6.5" r="2.5"/><circle cx="6" cy="17.5" r="2.5"/><path d="M8.2 7.8 20 16M8.2 16.2 20 8"/>'),
  results: icon('<path d="M3 18h18"/><path d="M3 18 8 8h8l5 10"/><path d="m8 8 4 10 4-10"/><path d="M8 8h8" stroke-width="3"/>'),
  sheet: icon('<path d="M6 3h9l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M8.5 11h7M8.5 14.5h7M8.5 18h4"/>'),
  flip: icon('<path d="M7 4 3 8l4 4"/><path d="M3 8h13a4 4 0 0 1 0 8h-3"/>'),
  arrowRight: icon('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  beam: icon('<path d="M3 11h18v3H3z"/><path d="M6 14 3.5 18h5zM18 14l-2.5 4h5z"/>'),
  udl: icon('<path d="M3 5h18"/><path d="M5 5v8M10 5v8M14 5v8M19 5v8"/><path d="m3.5 11.5 1.5 1.5 1.5-1.5M8.5 11.5l1.5 1.5 1.5-1.5M12.5 11.5l1.5 1.5 1.5-1.5M17.5 11.5l1.5 1.5 1.5-1.5"/><path d="M3 17h18"/>'),
  moment: icon('<path d="M4 15h16"/><path d="M7.5 9.5a5.5 5.5 0 0 1 9.5-1"/><path d="m17.5 4.5-.3 4.2-4.1-.6"/><circle cx="12" cy="15" r="1.2" fill="currentColor"/>'),
  structure: icon('<path d="M3 18h18"/><path d="M3 18 8 8h8l5 10"/><path d="m8 8 4 10 4-10"/>'),
  pointLoad: icon('<path d="M3 17h18"/><path d="M12 3.5V14"/><path d="m8.5 10.5 3.5 3.5 3.5-3.5"/>'),
  frame: icon('<path d="M5.5 20V6h13v14"/><path d="M3 20h5M16 20h5"/>'),
};

/** Tiny pictograms for the support-type pickers. */
export const supportGlyphs = {
  none: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><circle cx="12" cy="12" r="3"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M12 5 6.5 15h11z"/><path d="M4.5 15h15"/><path d="m7 15-1.5 3M11 15l-1.5 3M15 15l-1.5 3M19 15l-1.5 3"/></svg>',
  roller:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M12 4 7 12.5h10z"/><circle cx="9.5" cy="15" r="2"/><circle cx="14.5" cy="15" r="2"/><path d="M4.5 18.5h15"/></svg>',
  fixed:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M8 4v16"/><path d="M8 12h12"/><path d="m8 6-3 3M8 10.5l-3 3M8 15l-3 3"/></svg>',
  rollerX:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M20 12 11.5 7v10z"/><circle cx="9" cy="9.5" r="2"/><circle cx="9" cy="14.5" r="2"/><path d="M5.5 4.5v15"/></svg>',
};
