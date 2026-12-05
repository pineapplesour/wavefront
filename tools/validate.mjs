// Checks that each broken heart produces the textbook ECG signature, using only the simulated signals.
// usage: node tools/validate.mjs [out.json]   (the site shows data/validation.json on the "How it works" page)
import { buildHeart, nearest, local } from '../src/sim.js';
import { compute } from '../src/model.js';
import fs from 'fs';

const cell = buildHeart();
const run = (cfg) => compute(cell, cfg);
const at = (q) => nearest(cell, local.toBody(...q), (c) => cell.type[c] <= 2);
const first = (r, kind = 'cond') => r.beats.find((b) => b.kind === kind);
const area = (r, lead, a, b) => { let s = 0; for (let i = Math.round(a); i < Math.round(b); i++) s += r.leads[lead][i]; return s / 1000; }; // mV·s
const val = (r, lead, t) => r.leads[lead][Math.round(t)];
const peak = (r, lead, a, b) => { let m = -1e9; for (let i = Math.round(a); i < Math.round(b); i++) m = Math.max(m, r.leads[lead][i]); return m; };
const trough = (r, lead, a, b) => { let m = 1e9; for (let i = Math.round(a); i < Math.round(b); i++) m = Math.min(m, r.leads[lead][i]); return m; };
const st = (r, lead, b = first(r)) => val(r, lead, b.t + r.measures.qrs + 60); // ST level 60 ms after the J point
const f = (x, d = 2) => (+x).toFixed(d);

const normal = run({});
const nb = first(normal), nQ = normal.measures.qrs;
const checks = [];
const check = (scenario, claim, ok, measured) => checks.push({ scenario, claim, pass: !!ok, measured });

// healthy
{ const m = normal.measures;
  check('Healthy heart', 'PR 120-200 ms', m.pr >= 120 && m.pr <= 200, `${m.pr} ms`);
  check('Healthy heart', 'QRS under 110 ms', m.qrs < 110, `${m.qrs} ms`);
  check('Healthy heart', 'QTc 350-450 ms', m.qtc >= 350 && m.qtc <= 450, `${m.qtc} ms`);
  check('Healthy heart', 'QRS axis -30° to +90°', m.axis >= -30 && m.axis <= 90, `${m.axis}°`);
  check('Healthy heart', 'P wave upright in II', peak(normal, 'II', nb.t - m.pr, nb.t - m.pr + 100) > 0.05, `${f(peak(normal, 'II', nb.t - m.pr, nb.t - m.pr + 100))} mV`);
  check('Healthy heart', 'QRS mostly negative in aVR and V1, positive in V6', area(normal, 'aVR', nb.t, nb.t + nQ) < 0 && area(normal, 'V1', nb.t, nb.t + nQ) < 0 && area(normal, 'V6', nb.t, nb.t + nQ) > 0,
    `aVR ${f(area(normal, 'aVR', nb.t, nb.t + nQ) * 1000, 0)}, V1 ${f(area(normal, 'V1', nb.t, nb.t + nQ) * 1000, 0)}, V6 ${f(area(normal, 'V6', nb.t, nb.t + nQ) * 1000, 0)} µV·s`);
  const pk = (l, sg) => (sg > 0 ? peak : trough)(normal, l, nb.t, nb.t + nQ);
  check('Healthy heart', 'Amplitudes in adult limits: S(V1)+R(V5) under 3.5 mV (no false LVH), R in II 0.5-2.0 mV, R in V5 0.8-2.6 mV', -pk('V1', -1) + pk('V5', 1) < 3.5 && pk('II', 1) > 0.5 && pk('II', 1) < 2.0 && pk('V5', 1) > 0.8 && pk('V5', 1) < 2.6,
    `S(V1)+R(V5) ${f(-pk('V1', -1) + pk('V5', 1))}, R(II) ${f(pk('II', 1))}, R(V5) ${f(pk('V5', 1))} mV`);
  { const tv = Math.max(...['V2', 'V3', 'V4'].map((l) => peak(normal, l, nb.t + nQ + 20, nb.t + m.qt)));
    check('Healthy heart', 'Precordial T waves 0.1-1.0 mV', tv > 0.1 && tv < 1.0, `tallest T in V2-V4 ${f(tv)} mV`); }
  check('Healthy heart', 'R/S transition between V2 and V5', area(normal, 'V2', nb.t, nb.t + nQ) < 0 && area(normal, 'V5', nb.t, nb.t + nQ) > 0, 'V2 negative, V5 positive');
  const tA = (l) => area(normal, l, nb.t + nQ + 60, nb.t + m.qt);
  check('Healthy heart', 'T upright in I, II, V4-V6 and inverted in aVR', tA('I') > 0 && tA('II') > 0 && tA('V4') > 0 && tA('V5') > 0 && tA('V6') > 0 && tA('aVR') < 0, `T area II ${f(tA('II') * 1000, 0)}, aVR ${f(tA('aVR') * 1000, 0)} µV·s`);
}
// 1st-degree AV block
{ const r = run({ avDelay: 220 });
  check('1st-degree AV block', 'PR over 200 ms, QRS unchanged', r.measures.pr > 200 && Math.abs(r.measures.qrs - nQ) <= 2, `PR ${r.measures.pr} ms, QRS ${r.measures.qrs} ms`); }
// Wenckebach
{ const r = run({ rhythm: 'wenckebach' }); const pr = r.beats.map((b) => b.pr).slice(0, 4);
  check('Mobitz I (Wenckebach)', 'PR lengthens beat by beat, then a P wave is not followed by a QRS', pr[0] < pr[1] && pr[1] < pr[2] && r.P.length > r.beats.length, `PR ${pr.slice(0, 3).join(' → ')} ms, ${r.P.length} P waves, ${r.beats.length} QRS`); }
// Mobitz II
{ const r = run({ rhythm: 'mobitz2' }); const pr = [...new Set(r.beats.map((b) => b.pr))];
  check('Mobitz II', 'Fixed PR with dropped beats', pr.length === 1 && r.P.length > r.beats.length, `PR ${pr.join(', ')} ms, ${r.P.length} P / ${r.beats.length} QRS`); }
// complete heart block
{ const r = run({ rhythm: 'chb' });
  check('Complete heart block', 'Atrial rate and ventricular rate differ (AV dissociation)', Math.abs(r.P.length - r.beats.length) >= 4, `${r.P.length} P waves vs ${r.beats.length} QRS in 10 s`);
  check('Complete heart block', 'Junctional escape QRS stays narrow', r.measures.qrs < 110, `${r.measures.qrs} ms`); }
// LBBB
{ const r = run({ lbb: false }), b = first(r), q = r.measures.qrs;
  check('Left bundle branch block', 'QRS 120 ms or more', q >= 120, `${q} ms`);
  check('Left bundle branch block', 'V1 mostly negative, V6 and I mostly positive', area(r, 'V1', b.t, b.t + q) < 0 && area(r, 'V6', b.t, b.t + q) > 0 && area(r, 'I', b.t, b.t + q) > 0, 'V1 QS/rS, V6 broad R');
  check('Left bundle branch block', 'No septal q wave in V6', trough(r, 'V6', b.t, b.t + 20) > -0.1, `first 20 ms min ${f(trough(r, 'V6', b.t, b.t + 20))} mV`);
  { const qa = area(r, 'V6', b.t, b.t + q), ta = area(r, 'V6', b.t + q, b.t + r.measures.qt); // ST-T area vs QRS area
    check('Left bundle branch block', 'ST-T in V6 discordant (opposite) to the QRS', qa * ta < 0, `QRS area ${f(qa * 1000, 0)}, ST-T area ${f(ta * 1000, 0)} µV·s`); } }
// RBBB
{ const r = run({ rbb: false }), b = first(r), q = r.measures.qrs;
  check('Right bundle branch block', 'QRS 120 ms or more', q >= 120, `${q} ms`);
  check('Right bundle branch block', 'Late positive wave in V1 (R′) and late S in I', area(r, 'V1', b.t + q - 50, b.t + q) > 0 && area(r, 'I', b.t + q - 50, b.t + q) < 0, `last 50 ms: V1 ${f(area(r, 'V1', b.t + q - 50, b.t + q) * 1000, 0)}, I ${f(area(r, 'I', b.t + q - 50, b.t + q) * 1000, 0)} µV·s`); }
// WPW
{ const r = run({ pathway: 'leftLateral' }), b = first(r);
  check('WPW (left lateral pathway)', 'Short PR (under 120 ms) and wide QRS (over 110 ms)', r.measures.pr < 120 && r.measures.qrs > 110, `PR ${r.measures.pr} ms, QRS ${r.measures.qrs} ms`);
  check('WPW (left lateral pathway)', 'Delta wave negative in I and aVL, V1 positive', area(r, 'I', b.t, b.t + 30) < 0 && area(r, 'aVL', b.t, b.t + 30) < 0 && area(r, 'V1', b.t, b.t + r.measures.qrs) > 0, 'first 30 ms of QRS'); }
// STEMIs
{ const r = run({ ischemia: 'LAD' }); const v = ['V2', 'V3', 'V4'].map((l) => st(r, l)), n = ['V2', 'V3', 'V4'].map((l) => st(normal, l));
  check('Anterior STEMI', 'ST elevation of 0.1 mV or more (vs healthy) in V2-V4, none over 1 mV', v.every((x, i) => x - n[i] >= 0.1 && x - n[i] < 1), v.map((x, i) => `${['V2', 'V3', 'V4'][i]} +${f(x - n[i])}`).join(', ') + ' mV');
  check('Anterior STEMI', 'Inferior leads (II, III, aVF) stay under 0.1 mV of ST change', ['II', 'III', 'aVF'].every((l) => Math.abs(st(r, l) - st(normal, l)) < 0.1), ['II', 'III', 'aVF'].map((l) => `${l} ${f(st(r, l) - st(normal, l))}`).join(', ') + ' mV'); }
{ const r = run({ ischemia: 'RCA' }); const d = (l) => st(r, l) - st(normal, l);
  check('Inferior STEMI', 'ST elevation in III and aVF', d('III') > 0.05 && d('aVF') > 0.05, `III +${f(d('III'))}, aVF +${f(d('aVF'))} mV`);
  check('Inferior STEMI', 'Reciprocal ST depression in aVL', d('aVL') < -0.05, `aVL ${f(d('aVL'))} mV`); }
{ const r = run({ ischemia: 'LCx' }); const d = (l) => st(r, l) - st(normal, l);
  check('Lateral STEMI', 'ST elevation in I and aVL, depression in III', d('I') > 0.05 && d('aVL') > 0.05 && d('III') < -0.05, `I +${f(d('I'))}, aVL +${f(d('aVL'))}, III ${f(d('III'))} mV`); }
// old infarcts
{ const r = run({ scar: 'LAD' }), b = first(r); const R = (x, l, bb) => peak(x, l, bb.t, bb.t + x.measures.qrs);
  check('Old anterior infarct', 'Poor R-wave progression: R in V3 and V4 under half of healthy', R(r, 'V3', b) < 0.5 * R(normal, 'V3', nb) && R(r, 'V4', b) < 0.5 * R(normal, 'V4', nb), `V3 R ${f(R(r, 'V3', b))} vs ${f(R(normal, 'V3', nb))}, V4 R ${f(R(r, 'V4', b))} vs ${f(R(normal, 'V4', nb))} mV`); }
{ const r = run({ scar: 'RCA' }), b = first(r);
  check('Old inferior infarct', 'Q waves of 0.2 mV or more in III and aVF', trough(r, 'III', b.t, b.t + 40) < -0.2 && trough(r, 'aVF', b.t, b.t + 40) < -0.2, `III ${f(trough(r, 'III', b.t, b.t + 40))}, aVF ${f(trough(r, 'aVF', b.t, b.t + 40))} mV`);
  check('Old inferior infarct', 'QRS axis moves left', r.measures.axis < normal.measures.axis - 20, `${normal.measures.axis}° → ${r.measures.axis}°`); }
// potassium
{ const r = run({ K: 7.8 }), b = first(r); const T = (x, bb) => peak(x, 'V3', bb.t + x.measures.qrs + 20, bb.t + x.measures.qt);
  const P = (x, bb) => peak(x, 'II', bb.t - x.measures.pr, bb.t - 10);
  check('Hyperkalaemia (K 7.8)', 'T wave in V3 at least 1.5x taller than healthy, and under 2 mV', T(r, b) > 1.5 * T(normal, nb) && T(r, b) < 2, `${f(T(normal, nb))} → ${f(T(r, b))} mV`);
  check('Hyperkalaemia (K 7.8)', 'P wave flatter, PR and QRS longer', P(r, b) < 0.6 * P(normal, nb) && r.measures.pr > normal.measures.pr && r.measures.qrs > nQ, `P ${f(P(normal, nb))} → ${f(P(r, b))} mV, QRS ${nQ} → ${r.measures.qrs} ms`); }
{ const r = run({ apd: 375 });
  check('Long QT', 'QTc over 470 ms', r.measures.qtc > 470, `${r.measures.qtc} ms`); }
// PVC origin
{ const rv = run({ rhythm: 'bigeminy', ectopic: at([-20, 45, 5]) }), e = first(rv, 'ect');
  const A = (l) => area(rv, l, e.t, e.t + 120);
  check('PVC from the RV outflow tract', 'Left-bundle-like (V1 negative) with inferior axis (II, III, aVF positive)', A('V1') < 0 && A('II') > 0 && A('III') > 0 && A('aVF') > 0, `V1 ${f(A('V1') * 1000, 0)}, aVF ${f(A('aVF') * 1000, 0)} µV·s`);
  const lv = run({ rhythm: 'bigeminy', ectopic: at([0, -33, 15]) }), e2 = first(lv, 'ect');
  check('PVC from the LV lateral wall', 'Right-bundle-like (V1 positive), lead I negative', area(lv, 'V1', e2.t, e2.t + 120) > 0 && area(lv, 'I', e2.t, e2.t + 120) < 0, `V1 ${f(area(lv, 'V1', e2.t, e2.t + 120) * 1000, 0)}, I ${f(area(lv, 'I', e2.t, e2.t + 120) * 1000, 0)} µV·s`); }

const out = { generated: new Date().toISOString().slice(0, 10), cells: cell.N, pass: checks.filter((c) => c.pass).length, total: checks.length, checks };
if (process.argv[2]) { fs.writeFileSync(process.argv[2], JSON.stringify(out, null, 1)); fs.writeFileSync(process.argv[2].replace(/\.json$/, '.js'), '// generated by tools/validate.mjs\nexport default ' + JSON.stringify(out, null, 1) + ';\n'); }
for (const c of checks) console.log(c.pass ? 'PASS' : 'FAIL', c.scenario, '-', c.claim, '|', c.measured);
console.log(`${out.pass}/${out.total} passed`);
export default out;
