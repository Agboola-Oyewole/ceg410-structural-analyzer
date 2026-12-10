// Which page a saved file belongs on, so a file opened on the wrong page
// says where to open it instead.

const PAGES = { truss: 'Truss', beam: 'Beams', frame: 'Slope-deflection', 'rc-beam': 'Design' };

/** The kind of file: 'truss', 'beam', 'frame', 'rc-beam', or null if it isn't one of ours. */
export function fileKind(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (Object.hasOwn(PAGES, raw.kind)) return raw.kind;
  if (raw.kind === undefined && Array.isArray(raw.joints)) return 'truss'; // truss files carry no kind
  return null;
}

/** The message for a file this page (`here`) can't open. */
export function wrongPageMessage(raw, here) {
  const kind = fileKind(raw);
  if (kind && kind !== here) return `That file belongs on the ${PAGES[kind]} page. Open it there.`;
  return `That isn't a ${PAGES[here]} file saved by this app.`;
}
