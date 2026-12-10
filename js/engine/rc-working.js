// Step-by-step working for the RC beam design (the Working tab on the Design
// page), written as a BS 8110 hand calculation: data → bending at midspan →
// bending over the support → bar spacing → shear links → deflection → summary.
//
// Blocks as on the other sheets (p, note, eq, result, check, fail, table, fig).

import { fmt } from '../core/format.js';
import { SUPPORT_TYPES, barArea, barsText } from './rc-beam.js';

const n = (v, dp = 3) => fmt(v, dp);
const mm = (v, dp = 1) => `${n(v, dp)}\\text{ mm}`;
const mm2 = (v) => `${n(v, 0)}\\text{ mm}^2`;
const Nmm2 = (v, dp = 2) => `${n(v, dp)}\\text{ N/mm}^2`;
const ok = (pass, tex) => ({ t: pass ? 'check' : 'fail', tex });
const sym = { le: '\\le', ge: '\\ge' };

function dataSection(r) {
  const m = r.input;
  const blocks = [
    { t: 'p', text: `A rectangular reinforced concrete beam designed to BS 8110-1:${m.edition}.` },
    {
      t: 'table',
      head: ['Quantity', 'Value'],
      align: ['l', 'r'],
      rows: [
        ['Width $b$', `${n(m.b)} mm`],
        ['Overall depth $h$', `${n(m.h)} mm`],
        ['Nominal cover $c$', `${n(m.cover)} mm`],
        ['Concrete $f_{cu}$', `${n(m.fcu)} N/mm²`],
        ['Main bars $f_y$', `${n(m.fy)} N/mm²`],
        ['Links $f_{yv}$', `${n(m.fyv)} N/mm²`],
        ['Aggregate size $h_{agg}$', `${n(m.agg)} mm`],
        ['Span $L$', `${n(m.L)} m, ${SUPPORT_TYPES[m.support].toLowerCase()}`],
        ...(m.Msag > 0 && m.support !== 'cantilever' ? [['Moment at midspan (sagging)', `${n(m.Msag, 2)} kN·m`]] : []),
        ...(m.Mhog > 0 ? [['Moment over the support (hogging)', `${n(m.Mhog, 2)} kN·m`]] : []),
        ['Shear at the support $V$', `${n(m.V, 2)} kN`],
      ],
    },
    { t: 'note', text: 'M and V are ultimate values, from factored loads (for example $1.4G_k + 1.6Q_k$).' },
  ];
  if (m.source?.title) blocks.push({ t: 'note', text: `Forces taken from the ${m.source.page === 'frame' ? 'Slope-deflection' : 'Beams'} page: “${m.source.title}”.` });
  blocks.push({
    t: 'p',
    text:
      m.edition === '1985'
        ? 'Partial factor for steel $\\gamma_m = 1.15$, so the design strength of the bars is $0.87f_y$ (BS 8110:1985).'
        : 'Partial factor for steel $\\gamma_m = 1.05$, so the design strength of the bars is $0.95f_y$ (BS 8110-1:1997, Table 2.2).',
  });
  return { id: 'data', title: 'Design data', blocks };
}

function bendingSection(r, t, where) {
  const m = r.input;
  const gs = n(r.f.gs, 2);
  const face = where === 'sag' ? 'bottom' : 'top';
  const other = where === 'sag' ? 'top' : 'bottom';
  const M = where === 'sag' ? m.Msag : m.Mhog;
  const blocks = [
    {
      t: 'p',
      text: `${where === 'sag' ? 'The sagging moment puts the bottom in tension' : 'The hogging moment puts the top in tension'}. With ${r.mark}${t.phi} bars and ${r.links.mark}${m.link} links, the effective depth to the ${face} bars is`,
    },
    { t: 'eq', tex: `d = h - c - \\phi_{link} - \\tfrac{\\phi}{2} = ${n(m.h)} - ${n(m.cover)} - ${n(m.link)} - \\tfrac{${t.phi}}{2} = ${mm(t.d)}` },
    { t: 'eq', tex: `K = \\frac{M}{f_{cu} b d^2} = \\frac{${n(M, 2)} \\times 10^6}{${n(m.fcu)} \\times ${n(m.b)} \\times ${n(t.d, 1)}^2} = ${n(t.K, 4)}` },
  ];
  if (!t.comp) {
    blocks.push(ok(true, `K = ${n(t.K, 4)} \\le K' = 0.156`));
    blocks.push({ t: 'note', text: 'So the concrete carries the compression on its own: no compression steel (cl 3.4.4.4).' });
    blocks.push({ t: 'eq', tex: `z = d\\left[0.5 + \\sqrt{0.25 - \\frac{K}{0.9}}\\right] = ${n(t.d, 1)}\\left[0.5 + \\sqrt{0.25 - \\frac{${n(t.K, 4)}}{0.9}}\\right] = ${mm(t.zRaw)}` });
    if (t.zCapped) {
      blocks.push({ t: 'p', text: `That is more than $0.95d$, so take $z = 0.95d = ${mm(t.z)}$.` });
    } else {
      blocks.push(ok(true, `z = ${mm(t.zRaw)} \\le 0.95d = ${mm(0.95 * t.d)}`));
    }
    blocks.push({ t: 'eq', tex: `A_s = \\frac{M}{${gs} f_y z} = \\frac{${n(M, 2)} \\times 10^6}{${gs} \\times ${n(m.fy)} \\times ${n(t.z, 1)}} = ${mm2(t.As)}` });
  } else {
    const c = t.comp;
    blocks.push({ t: 'eq', tex: `K = ${n(t.K, 4)} > K' = 0.156` });
    blocks.push({ t: 'note', text: `The concrete can't carry the compression alone, so ${other} bars are designed as compression steel (cl 3.4.4.4).` });
    blocks.push({ t: 'eq', tex: `z = d\\left[0.5 + \\sqrt{0.25 - \\frac{K'}{0.9}}\\right] = ${n(t.d, 1)}\\left[0.5 + \\sqrt{0.25 - \\frac{0.156}{0.9}}\\right] = ${mm(t.z)}` });
    blocks.push({ t: 'eq', tex: `x = \\frac{d - z}{0.45} = \\frac{${n(t.d, 1)} - ${n(t.z, 1)}}{0.45} = ${mm(t.x)}` });
    blocks.push({ t: 'p', text: `Compression bars ${r.mark}${c.phi}, at` });
    blocks.push({ t: 'eq', tex: `d' = c + \\phi_{link} + \\tfrac{\\phi'}{2} = ${n(m.cover)} + ${n(m.link)} + \\tfrac{${c.phi}}{2} = ${mm(c.d2)}` });
    if (c.ratio <= c.limit) {
      blocks.push(ok(true, `\\frac{d'}{x} = \\frac{${n(c.d2, 1)}}{${n(t.x, 1)}} = ${n(c.ratio, 3)} \\le ${n(c.limit, 2)}`));
      blocks.push({ t: 'note', text: `So the compression bars yield: $f_{sc} = ${gs}f_y = ${Nmm2(c.fsc, 1)}$.` });
    } else {
      blocks.push({ t: 'eq', tex: `\\frac{d'}{x} = ${n(c.ratio, 3)} > ${n(c.limit, 2)}` });
      blocks.push({ t: 'p', text: "So the compression bars don't yield. From the strains:" });
      blocks.push({ t: 'eq', tex: `f_{sc} = 0.0035\\left(1 - \\frac{d'}{x}\\right)E_s = 0.0035 \\times (1 - ${n(c.ratio, 3)}) \\times 200\\,000 = ${Nmm2(c.fsc, 1)}` });
    }
    blocks.push({
      t: 'eq',
      tex: `A_s' = \\frac{(K - K') f_{cu} b d^2}{f_{sc}(d - d')} = \\frac{(${n(t.K, 4)} - 0.156) \\times ${n(m.fcu)} \\times ${n(m.b)} \\times ${n(t.d, 1)}^2}{${n(c.fsc, 1)} \\times (${n(t.d, 1)} - ${n(c.d2, 1)})} = ${mm2(c.AsReq)}`,
    });
    blocks.push({ t: 'eq', tex: `A_{s,min}' = 0.2\\%\\, bh = 0.002 \\times ${n(m.b)} \\times ${n(m.h)} = ${mm2(c.AsMin)}` });
    blocks.push({ t: 'result', tex: `\\text{Compression: ${barsText(c.bars, r.mark)}, } A_{s,prov}' = ${mm2(c.AsProv)} \\ge ${mm2(Math.max(c.AsReq, c.AsMin))}` });
    const factor = Math.abs(c.fsc - r.f.gs * m.fy) < 1e-6 ? `A_s'` : `A_s' \\frac{f_{sc}}{${gs}f_y}`;
    blocks.push({
      t: 'eq',
      tex: `A_s = \\frac{K' f_{cu} b d^2}{${gs} f_y z} + ${factor} = \\frac{0.156 \\times ${n(m.fcu)} \\times ${n(m.b)} \\times ${n(t.d, 1)}^2}{${gs} \\times ${n(m.fy)} \\times ${n(t.z, 1)}} + ${n((c.AsReq * c.fsc) / (r.f.gs * m.fy), 0)} = ${mm2(t.As)}`,
    });
  }
  const pct = m.fy < 300 ? '0.24' : '0.13';
  blocks.push({ t: 'eq', tex: `A_{s,min} = ${pct}\\%\\, bh = ${n(Number(pct) / 100, 4)} \\times ${n(m.b)} \\times ${n(m.h)} = ${mm2(t.AsMin)}` });
  if (t.AsMin > t.As) blocks.push({ t: 'note', text: 'The minimum governs (Table 3.25).' });
  blocks.push({ t: 'result', tex: `\\text{Provide ${barsText(t, r.mark)} (${face}): } A_{s,prov} = ${t.n} \\times \\tfrac{\\pi \\times ${t.phi}^2}{4} = ${mm2(t.area)} \\ge ${mm2(t.AsReq)}` });
  blocks.push(ok(t.area <= t.AsMax, `A_{s,prov} = ${mm2(t.area)} ${t.area <= t.AsMax ? sym.le : '>'} 4\\%\\, bh = ${mm2(t.AsMax)}`));
  if ((where === 'sag' ? m.bar : m.topBar) === 'auto') {
    blocks.push({ t: 'note', text: 'Bars on auto: these are the lightest T16 to T40 bars that fit in one layer and pass the spacing' + ((where === 'sag') !== (m.support === 'cantilever') ? ' and deflection checks.' : ' check.') });
  }
  blocks.push({ t: 'fig', kind: 'rc-block', b: m.b, h: m.h, d: t.d, x: t.x, z: t.z, tension: face, comp: t.comp ? { d2: t.comp.d2 } : null, caption: `Strains and the simplified stress block${where === 'hog' ? ' (drawn with the compression face up)' : ''}` });
  return { id: `bend-${where}`, title: where === 'sag' ? 'Bending at midspan' : 'Bending over the support', blocks };
}

function spacingSection(r) {
  const m = r.input;
  const blocks = [{ t: 'p', text: 'Clear gaps between the tension bars, in one layer inside the links (cl 3.12.11).' }];
  for (const [t, label] of [
    [r.sag, 'Bottom bars at midspan'],
    [r.hog, 'Top bars over the support'],
  ]) {
    if (!t) continue;
    blocks.push({ t: 'p', text: `${label}: ${barsText(t, r.mark)}.` });
    blocks.push({ t: 'eq', tex: `s = \\frac{b - 2(c + \\phi_{link}) - n\\phi}{n - 1} = \\frac{${n(m.b)} - 2(${n(m.cover)} + ${n(m.link)}) - ${t.n} \\times ${t.phi}}{${t.n - 1}} = ${mm(t.clear)}` });
    blocks.push({ t: 'eq', tex: `s_{min} = \\max(\\phi,\\ h_{agg} + 5) = \\max(${t.phi},\\ ${n(m.agg + 5)}) = ${mm(t.min, 0)}` });
    blocks.push({ t: 'eq', tex: `f_s = \\frac{${r.f.fsk > 0.65 ? '2' : '5'}}{${r.f.fsk > 0.65 ? '3' : '8'}} f_y \\frac{A_{s,req}}{A_{s,prov}} = \\frac{${r.f.fsk > 0.65 ? '2' : '5'}}{${r.f.fsk > 0.65 ? '3' : '8'}} \\times ${n(m.fy)} \\times \\frac{${n(t.As, 0)}}{${n(t.area, 0)}} = ${Nmm2(t.fs, 1)}` });
    blocks.push({ t: 'eq', tex: `s_{max} = \\frac{47\\,000}{f_s} = \\frac{47\\,000}{${n(t.fs, 1)}} = ${mm(47000 / t.fs, 0)}${47000 / t.fs > 300 ? ' \\to 300\\text{ mm}' : ''}` });
    blocks.push(ok(t.spacingOk, `${n(t.min, 0)} ${t.clear >= t.min ? sym.le : '>'} s = ${n(t.clear, 1)} ${t.clear <= t.max ? sym.le : '>'} ${n(t.max, 0)}\\text{ mm}`));
  }
  if (m.h > 750) blocks.push({ t: 'note', text: 'h is over 750 mm: add side bars down the faces (cl 3.12.11.2.6).' });
  return { id: 'spacing', title: 'Bar spacing', blocks };
}

function shearSection(r) {
  const m = r.input;
  const s = r.shear;
  const gs = n(r.f.gs, 2);
  const blocks = [
    { t: 'p', text: `At the support the ${s.face} bars are in tension: $d = ${mm(s.d)}$, $A_s = ${mm2(s.As)}$ (assumed to run on to the support).` },
    { t: 'eq', tex: `v = \\frac{V}{b d} = \\frac{${n(m.V, 2)} \\times 10^3}{${n(m.b)} \\times ${n(s.d, 1)}} = ${Nmm2(s.v)}` },
    ok(s.vOk, `v = ${n(s.v, 2)} ${s.vOk ? sym.le : '>'} \\min(0.8\\sqrt{f_{cu}},\\ 5) = ${Nmm2(s.vmax)}`),
  ];
  if (!s.vOk) {
    blocks.push({ t: 'note', text: 'The section is too small for this shear whatever the links: make b or h larger (cl 3.4.5.2).' });
    return { id: 'shear', title: 'Shear', blocks };
  }
  blocks.push({ t: 'p', text: 'Concrete shear stress, Table 3.8:' });
  blocks.push({
    t: 'eq',
    tex: `v_c = \\frac{0.79}{\\gamma_m}\\left(\\frac{100A_s}{bd}\\right)^{1/3}\\left(\\frac{400}{d}\\right)^{1/4}\\left(\\frac{f_{cu}}{25}\\right)^{1/3}`,
  });
  blocks.push({ t: 'eq', tex: `\\frac{100A_s}{bd} = \\frac{100 \\times ${n(s.As, 0)}}{${n(m.b)} \\times ${n(s.d, 1)}} = ${n((100 * s.As) / (m.b * s.d), 3)}${(100 * s.As) / (m.b * s.d) > 3 ? ' \\to 3' : ''}` });
  blocks.push({ t: 'eq', tex: `\\frac{400}{d} = \\frac{400}{${n(s.d, 1)}} = ${n(400 / s.d, 3)}${400 / s.d < 1 ? ' \\to 1' : ''}` });
  blocks.push({ t: 'eq', tex: `v_c = \\frac{0.79}{1.25} \\times ${n(s.p, 3)}^{1/3} \\times ${n(s.depth ** 4, 3)}^{1/4} \\times \\left(\\frac{${n(Math.min(m.fcu, 40))}}{25}\\right)^{1/3} = ${Nmm2(s.vc, 3)}` });
  if (m.fcu > 40) blocks.push({ t: 'note', text: 'fcu is taken as 40 at most here (Table 3.8, note 3).' });
  const half = 0.5 * s.vc;
  if (s.range === 'design') {
    blocks.push({ t: 'p', text: `$v > v_c + 0.4 = ${Nmm2(s.vc + 0.4)}$, so the links are designed for the excess shear (Table 3.7):` });
    blocks.push({ t: 'eq', tex: `\\frac{A_{sv}}{s_v} \\ge \\frac{b(v - v_c)}{${gs} f_{yv}} = \\frac{${n(m.b)} \\times (${n(s.v, 3)} - ${n(s.vc, 3)})}{${gs} \\times ${n(m.fyv)}} = ${n(s.need, 4)}\\text{ mm}^2\\text{/mm}` });
  } else {
    blocks.push({
      t: 'p',
      text:
        s.range === 'minimum'
          ? `$0.5v_c = ${Nmm2(half)} \\le v < v_c + 0.4 = ${Nmm2(s.vc + 0.4)}$: minimum links (Table 3.7).`
          : `$v < 0.5v_c = ${Nmm2(half)}$: nominal links, sized as the minimum links (Table 3.7).`,
    });
    blocks.push({ t: 'eq', tex: `\\frac{A_{sv}}{s_v} \\ge \\frac{0.4b}{${gs} f_{yv}} = \\frac{0.4 \\times ${n(m.b)}}{${gs} \\times ${n(m.fyv)}} = ${n(s.need, 4)}\\text{ mm}^2\\text{/mm}` });
  }
  blocks.push({ t: 'p', text: `${r.links.mark}${m.link} links with ${m.legs} legs:` });
  blocks.push({ t: 'eq', tex: `A_{sv} = ${m.legs} \\times \\frac{\\pi \\times ${m.link}^2}{4} = ${mm2(s.Asv)}` });
  blocks.push({ t: 'eq', tex: `s_v \\le \\frac{A_{sv}}{${n(s.need, 4)}} = \\frac{${n(s.Asv, 1)}}{${n(s.need, 4)}} = ${mm(s.svReq, 0)}` });
  blocks.push({ t: 'eq', tex: `s_v \\le 0.75d = 0.75 \\times ${n(s.d, 1)} = ${mm(s.svMax, 0)}\\quad\\text{(cl 3.4.5.5)}` });
  blocks.push({ t: s.svOk ? 'result' : 'fail', tex: `\\text{Provide ${r.links.mark}${m.link} links at ${s.sv} mm centres}` });
  if (!s.svOk) blocks.push({ t: 'note', text: 'That spacing is too tight to fix and concrete. Use larger links, more legs, or a bigger section.' });
  else blocks.push(ok(s.capacity >= s.v - 1e-9, `v_c + \\frac{A_{sv}\\,${gs} f_{yv}}{b\\,s_v} = ${n(s.vc, 3)} + ${n(s.vs, 3)} = ${Nmm2(s.capacity, 3)} \\ge v = ${Nmm2(s.v, 3)}`));
  blocks.push({ t: 'note', text: 'This spacing suits the support, where V is largest. It may be relaxed towards midspan, where the shear is lower.' });
  return { id: 'shear', title: 'Shear', blocks };
}

function deflectionSection(r) {
  const m = r.input;
  const t = r.deflFace;
  const D = t.deflection;
  const at = m.support === 'cantilever' ? 'over the support' : 'at midspan';
  const blocks = [
    { t: 'p', text: `Span / effective depth check (cl 3.4.6), with the steel ${at}. Basic ratio for a ${SUPPORT_TYPES[m.support].toLowerCase()} rectangular beam: ${D.basic} (Table 3.9).` },
    { t: 'eq', tex: `\\frac{M}{bd^2} = \\frac{${n(t.M, 2)} \\times 10^6}{${n(m.b)} \\times ${n(t.d, 1)}^2} = ${n(D.Mbd2, 3)}` },
    { t: 'eq', tex: `f_s = \\frac{${r.f.fsk > 0.65 ? '2' : '5'}}{${r.f.fsk > 0.65 ? '3' : '8'}} f_y \\frac{A_{s,req}}{A_{s,prov}} = ${Nmm2(t.fs, 1)}` },
    {
      t: 'eq',
      tex: `\\text{MF}_t = 0.55 + \\frac{477 - f_s}{120\\left(0.9 + \\frac{M}{bd^2}\\right)} = 0.55 + \\frac{477 - ${n(t.fs, 1)}}{120(0.9 + ${n(D.Mbd2, 3)})} = ${n(D.mt.raw, 3)}${D.mt.raw > 2 ? ' \\to 2.0' : ''}`,
    },
    { t: 'note', text: 'Table 3.10; at most 2.0.' },
  ];
  if (D.rho > 0) {
    blocks.push({ t: 'eq', tex: `\\frac{100A_s'}{bd} = \\frac{100 \\times ${n(t.comp.AsProv, 0)}}{${n(m.b)} \\times ${n(t.d, 1)}} = ${n(D.rho, 3)}` });
    blocks.push({ t: 'eq', tex: `\\text{MF}_c = 1 + \\frac{${n(D.rho, 3)}}{3 + ${n(D.rho, 3)}} = ${n(D.mc.raw, 3)}${D.mc.raw > 1.5 ? ' \\to 1.5' : ''}\\quad\\text{(Table 3.11)}` });
  } else {
    blocks.push({ t: 'note', text: 'No compression steel is counted (the top bars are nominal), so $\\text{MF}_c = 1$.' });
  }
  let allowed = `${D.basic} \\times ${n(D.mt.value, 3)}${D.rho > 0 ? ` \\times ${n(D.mc.value, 3)}` : ''}`;
  if (D.longSpan < 1) {
    blocks.push({ t: 'note', text: `The span is over 10 m, so the ratio is multiplied by $10/L = ${n(D.longSpan, 3)}$.` });
    allowed += ` \\times ${n(D.longSpan, 3)}`;
  }
  blocks.push({ t: 'eq', tex: `\\left(\\frac{L}{d}\\right)_{allowed} = ${allowed} = ${n(D.allowed, 2)}` });
  blocks.push({ t: 'eq', tex: `\\left(\\frac{L}{d}\\right)_{actual} = \\frac{${n(m.L * 1000, 0)}}{${n(t.d, 1)}} = ${n(D.actual, 2)}` });
  blocks.push(ok(D.ok, `${n(D.actual, 2)} ${D.ok ? sym.le : '>'} ${n(D.allowed, 2)}`));
  if (!D.ok) blocks.push({ t: 'note', text: 'Deflection fails: make the beam deeper, or add tension steel (it lowers fs).' });
  return { id: 'deflection', title: 'Deflection', blocks };
}

function summarySection(r) {
  const m = r.input;
  const rows = [];
  const row = (where, bars, note = '') => rows.push([where, `${barsText(bars, r.mark)}${note}`, `${n(bars.n * barArea(bars.phi), 0)} mm²`]);
  for (const s of r.sections) {
    const at = s.id === 'mid' ? 'midspan' : 'support';
    row(`Bottom, ${at}`, s.bottom, s.bottom.nominal ? ' (nominal)' : s.bottom.continued ? ' (from midspan)' : '');
    row(`Top, ${at}`, s.top, s.top.nominal ? ' (hangers)' : '');
  }
  const blocks = [
    { t: 'table', head: ['Position', 'Bars', 'Area'], align: ['l', 'l', 'r'], rows },
    { t: 'result', tex: `\\text{Links: ${r.links.mark}${m.link} at ${r.links.sv} mm, ${m.legs} legs}` },
    { t: 'fig', kind: 'rc-sections', sections: r.sections.map((s) => sectionData(r, s)), caption: 'Cross-sections (mm)' },
  ];
  const failed = r.checks.filter((c) => !c.ok);
  if (failed.length) blocks.push({ t: 'fail', tex: `\\text{Not adequate: } \\text{${failed.map((c) => c.label.toLowerCase()).join(', ')}}` });
  else blocks.push({ t: 'check', tex: '\\text{All checks pass: the section is adequate.}' });
  if (r.sections.some((s) => s.bottom.continued)) blocks.push({ t: 'note', text: 'At least half the midspan bottom bars run on into the support.' });
  return { id: 'summary', title: 'Summary', blocks };
}

/** Drawing data for one section (canvas and figures). */
export function sectionData(r, s) {
  const m = r.input;
  const t = s.id === 'mid' ? r.sag : r.hog;
  return { b: m.b, h: m.h, cover: m.cover, link: m.link, top: s.top, bottom: s.bottom, tension: s.tension, mark: r.mark, linkMark: r.links.mark, sv: r.links.sv, title: s.title, d: t?.d };
}

export function buildDesignWorking(r) {
  const sections = [dataSection(r)];
  if (r.sag) sections.push(bendingSection(r, r.sag, 'sag'));
  if (r.hog) sections.push(bendingSection(r, r.hog, 'hog'));
  sections.push(spacingSection(r), shearSection(r));
  if (r.deflFace) sections.push(deflectionSection(r));
  sections.push(summarySection(r));
  return { sections };
}
