// Diagrams for the calculation sheet, as plain data (the UI draws them:
// js/ui/figures.js). Each is a step block { t: 'fig', kind, … }.
//
//   structureFig  the truss (or part of it) with supports, loads, reactions,
//                 dimension lines (m) and member angles (°); optional
//                 overlays: member forces, degrees of freedom, the displaced
//                 shape, a section cut.
//   jointFig      free-body diagram of one joint: every bar at its true angle
//                 with its length, the loads and the reactions.
//   barFig        one bar with its Δx, Δy, L and angle θ.
//
// Coordinates are in metres, y upwards; forces in kN. Labels are plain text
// where "_" starts a subscript ("V_A", "F_AB").

const deg = (ux, uy) => (Math.atan2(Math.abs(uy), Math.abs(ux)) * 180) / Math.PI;
const rLabel = (r) => `${r.dir === 'x' ? 'H' : 'V'}_${r.joint.label}`;

/** Unit vector along member m, pointing away from the given end joint. */
export const dirFrom = (m, jointId) => (m.i === jointId ? [m.c, m.s] : [-m.c, -m.s]);

/**
 * The whole truss.
 * opts.reactions: null (draw the supports), 'symbols' (unknown reactions:
 *   H_A, V_A …) or a Map reactionId → value (kN).
 * opts.memberInfo(m) → { style?, value? }   style: 'zero' | 'ghost' | 'cut' | 'tension' | 'compression'
 * opts.jointShown(j) → boolean              hide loads/supports on joints not shown in full
 */
export function structureFig(t, opts = {}) {
  const idx = (id) => t.index.get(id);
  const shown = opts.jointShown ?? (() => true);
  const fig = {
    t: 'fig',
    kind: 'structure',
    caption: opts.caption ?? '',
    joints: t.joints.map((j) => ({ label: j.label, x: j.x, y: j.y, faint: !shown(j) })),
    members: t.members.map((m) => ({ a: idx(m.i), b: idx(m.j), label: m.label, ...(opts.memberInfo?.(m) ?? {}) })),
    supports: [],
    loads: [],
    reactions: [],
    dims: opts.dims ?? true,
    angles: opts.angles ?? true,
  };
  for (const s of t.model.supports) {
    const j = t.joints.find((jj) => jj.id === s.node);
    if (j && shown(j)) fig.supports.push({ j: idx(j.id), type: s.type, faint: !!opts.reactions });
  }
  if (opts.loads ?? true) {
    for (const j of t.joints) {
      const l = t.loadAt.get(j.id);
      if (l && (l.Fx || l.Fy) && shown(j)) fig.loads.push({ j: idx(j.id), Fx: l.Fx, Fy: l.Fy });
    }
  }
  if (opts.reactions) {
    for (const r of t.reactions) {
      if (!shown(r.joint)) continue;
      const value = opts.reactions === 'symbols' ? null : opts.reactions.get(r.id);
      if (value === 0) continue;
      fig.reactions.push({ j: idx(r.node), dir: r.dir, label: rLabel(r), value: value ?? null });
    }
  }
  if (opts.dofs) fig.dofs = t.joints.map((j, k) => ({ j: k, fixed: [opts.dofs.has(2 * k), opts.dofs.has(2 * k + 1)] }));
  if (opts.displaced) {
    fig.displaced = t.joints.map((j, k) => ({ j: k, u: opts.displaced[2 * k], v: opts.displaced[2 * k + 1] })); // m
  }
  if (opts.cut) fig.cut = opts.cut;
  return fig;
}

/**
 * Free-body diagram of one joint for the method of joints.
 * known(key) → value | undefined, with keys "m:<memberId>" and "r:<reactionId>".
 * Bar forces are drawn as tension (pulling away from the joint), the way the
 * equations treat them; a negative value means compression.
 */
export function jointFig(t, joint, known, skip = new Set()) {
  const rays = t.membersAt(joint.id).map((m) => {
    const [ux, uy] = dirFrom(m, joint.id);
    const zero = skip.has(m.id);
    const v = zero ? 0 : known(`m:${m.id}`);
    return { ux, uy, deg: deg(ux, uy), L: m.L, label: `F_${m.label}`, value: v ?? null, zero };
  });
  const l = t.loadAt.get(joint.id);
  return {
    t: 'fig',
    kind: 'joint',
    label: joint.label,
    caption: `Free-body diagram of joint ${joint.label}`,
    rays,
    loads: l && (l.Fx || l.Fy) ? [{ Fx: l.Fx, Fy: l.Fy }] : [],
    reactions: t.reactionsAt(joint.id).map((r) => ({ dir: r.dir, label: rLabel(r), value: known(`r:${r.id}`) ?? null })),
  };
}

/** One bar drawn with its right-angled triangle: Δx, Δy, L and θ. */
export function barFig(m, caption = '') {
  return {
    t: 'fig',
    kind: 'bar',
    caption,
    label: m.label,
    a: { label: m.a.label, x: m.a.x, y: m.a.y },
    b: { label: m.b.label, x: m.b.x, y: m.b.y },
  };
}
