// Design forces for the Design page, read from the other pages' analyses:
// the largest sagging and hogging moments, the largest shear, the span and
// how the beam is supported. Pure functions of a solved analysis.

const r2 = (v) => Math.round(v * 100) / 100;

/** From a solved beam (js/engine/beam.js). */
export function forcesFromBeam(a) {
  const e = a.extremes;
  const sup = [...a.beam.supports].sort((p, q) => p.x - q.x);
  let support = 'simple';
  let L = a.L;
  if (sup.length === 1) {
    support = 'cantilever';
    L = Math.max(sup[0].x, a.L - sup[0].x);
  } else if (sup.length > 1) {
    L = Math.max(...sup.slice(1).map((s, i) => s.x - sup[i].x));
    // continuous over interior supports, or built in at both ends
    if (sup.length > 2 || sup.every((s) => s.type === 'fixed')) support = 'continuous';
  }
  return {
    Msag: r2(Math.max(0, e.Mmax.M)),
    Mhog: r2(Math.max(0, -e.Mmin.M)),
    V: r2(Math.abs(e.Vabs.V)),
    L: r2(L),
    support,
    source: { page: 'beam', title: a.beam.meta?.title ?? 'Untitled beam' },
  };
}

/** From a solved frame or continuous beam (js/engine/frame.js): its horizontal members. */
export function forcesFromFrame(a) {
  const beams = a.members.filter((m) => m.horizontal);
  if (!beams.length) return null;
  let [Msag, Mhog, V, L] = [0, 0, 0, 0];
  for (const m of beams) {
    Msag = Math.max(Msag, m.extremes.Mmax.M);
    Mhog = Math.max(Mhog, -m.extremes.Mmin.M);
    V = Math.max(V, Math.abs(m.extremes.Vabs.V));
    L = Math.max(L, m.L);
  }
  const spans = beams.filter((m) => !m.tip);
  let support = 'continuous';
  if (!spans.length) support = 'cantilever';
  else if (spans.length === 1 && a.members.length === beams.length) {
    // one span on its own: continuous only if built in at both ends
    const fixed = (j) => a.model.supports.some((s) => s.node === j.id && s.type === 'fixed');
    if (!(fixed(spans[0].i) && fixed(spans[0].j))) support = 'simple';
  }
  if (spans.length) L = Math.max(...spans.map((m) => m.L));
  return {
    Msag: r2(Math.max(0, Msag)),
    Mhog: r2(Math.max(0, Mhog)),
    V: r2(V),
    L: r2(L),
    support,
    source: { page: 'frame', title: a.model.meta?.title ?? 'Untitled frame' },
  };
}
