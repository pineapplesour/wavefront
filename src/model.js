// Turns a heart configuration into activation maps, a 10-second 12-lead ECG and measurements.
import { activate, signals, leadWeights, toLeads, nearest, local, GEO, LV, RV, RA, LA, LEADS, ENAMES } from './sim.js';

export const BASE = {
  rate: 72, // sinus rate, bpm
  avDelay: 95, // AV node + His delay, ms
  vAtria: 1.0, vMyo: 0.4, vPurk: 1.7, pmjIn: 18, // conduction velocities (mm/ms = m/s) and retrograde Purkinje entry delay
  apd: 255, kr: 16, apdTrans: 30, apdCoupling: 0.15, apdRV: 14, // APD (ms), repolarisation width, endo-epi APD difference, activation-recovery coupling
  lbb: true, rbb: true,
  atrialAmp: 1, rhythm: 'sinus', // sinus | wenckebach | mobitz2 | chb | bigeminy | trigeminy
  escape: 'junctional', escapeRate: 40,
  ectopic: -1, // ventricular cell index of a PVC / pacing focus
  pathway: null, // WPW accessory pathway site: 'leftLateral' | 'posteroseptal' | 'rightFree'
  ischemia: null, scar: null, // territory names: 'LAD' | 'RCA' | 'LCx'
  bbbSlow: 0.45, // Purkinje speed beyond a bundle-branch block (fraction)
  K: 4.2, // serum potassium, mmol/L
};

// mV calibration: chosen once so lead II R wave of the normal heart is about 1.2 mV
export const SCALE = 0.17;

const deg = (a) => (a * 180) / Math.PI;
function angleOf(v) { return Math.atan2(v[0], v[1]); } // local (u,v) angle, 0 = towards the RV (septum)
let TERR = null;
export function territories(cell) {
  if (TERR && TERR.cell === cell) return TERR.map;
  const dir = (b) => angleOf(local.toLocal(b));
  const ant = dir([0, 0, 1]), inf = dir([0, -1, 0]), lat = dir([1, 0, 0]);
  const ad = (a, b) => { let d = Math.abs(a - b) % (2 * Math.PI); return d > Math.PI ? 2 * Math.PI - d : d; };
  const map = { LAD: new Uint8Array(cell.N), RCA: new Uint8Array(cell.N), LCx: new Uint8Array(cell.N) };
  for (let c = 0; c < cell.N; c++) {
    const t = cell.type[c]; if (t !== LV && t !== RV) continue;
    const q = [cell.loc[c * 3], cell.loc[c * 3 + 1], cell.loc[c * 3 + 2]];
    if (t === RV) { // RV free wall: anterior part LAD-ish ignored, inferior part RCA
      if (ad(angleOf(q), inf) < 0.9 && q[2] < 45) map.RCA[c] = 1; continue; }
    const a = angleOf(q);
    if (ad(a, ant) < 1.25 && q[2] > 2) map.LAD[c] = 1;
    else if (ad(a, inf) < 0.95 && q[2] < 52) map.RCA[c] = 1;
    else if (ad(a, lat) < 0.85 && q[2] < 52) map.LCx[c] = 1;
  }
  TERR = { cell, map, angles: { ant: deg(ant), inf: deg(inf), lat: deg(lat) } };
  return map;
}

export const PATHWAYS = { leftLateral: 'lat', posteroseptal: 'postsept', rightFree: 'rvfree' };
function pathwayCells(cell, name) {
  const T = territories(cell); void T;
  const dir = (b) => { const l = local.toLocal(b); const a = Math.atan2(l[0], l[1]); return a; };
  let a;
  if (name === 'leftLateral') a = dir([1, 0, 0]);
  else if (name === 'posteroseptal') a = (dir([0, -1, 0]) + 0) / 2;
  else a = dir([-1, 0, 0.4]);
  const R = name === 'rightFree' ? 44 : name === 'posteroseptal' ? 30 : 33;
  const cv = name === 'rightFree' ? GEO.rvC : 0;
  const pv = local.toBody(R * Math.sin(a), cv + R * Math.cos(a), GEO.base + 1);
  const pa = local.toBody(R * Math.sin(a), cv + R * Math.cos(a), GEO.base - 10);
  return { v: nearest(cell, pv, (c) => cell.type[c] <= RV), a: nearest(cell, pa, (c) => cell.type[c] >= RA) };
}

function kEffects(K) {
  const s = Math.min(1, Math.max(0, (K - 5) / 3.2)), sev = Math.max(0, (K - 6.5) / 2);
  return { kr: 1 - 0.6 * s, disp: 1 + 0.45 * s, apd: -55 * s, vMyo: 1 - 0.45 * Math.min(1, sev), atr: 1 - 0.85 * Math.min(1, Math.max(0, (K - 6) / 2.3)), av: 40 * Math.min(1, sev) };
}

// ---------------------------------------------------------------- one beat
function atrialBeat(cell, cfg) {
  const ke = kEffects(cfg.K), vA = cfg.vAtria * (0.6 + 0.4 * ke.atr);
  const t = activate(cell, { comp: 'A', sources: [{ c: cell.sa, t: 0 }], speed: () => vA });
  const N = cell.N, p = params(N);
  for (let c = 0; c < N; c++) if (cell.type[c] >= RA) { p.t[c] = t[c]; p.apd[c] = 140; p.kr[c] = 12; p.amp[c] = 105 * ke.atr * cfg.atrialAmp; }
  return { t, p };
}

function params(N) { return { t: new Float32Array(N).fill(Infinity), apd: new Float32Array(N), kr: new Float32Array(N), amp: new Float32Array(N), off: new Float32Array(N) }; }

// kind: 'conducted' (needs atrial times + His time) | 'ectopic' (cell) | 'junctional'
function ventBeat(cell, cfg, kind, tHis, tA) {
  const N = cell.N, terr = territories(cell), ke = kEffects(cfg.K);
  const isch = cfg.ischemia ? terr[cfg.ischemia] : null;
  // healed infarct: dead muscle, but a thin layer of subendocardial Purkinje fibres survives
  let scar = null; if (cfg.scar) { scar = new Uint8Array(N); const T = terr[cfg.scar]; for (let c = 0; c < N; c++) scar[c] = T[c] && !cell.endoL[c] && !cell.endoR[c] ? 1 : 0; }
  const purk = new Uint8Array(N);
  for (let c = 0; c < N; c++) {
    if (cell.loc[c * 3 + 2] < GEO.purkMinW) continue;
    if (cell.endoL[c]) purk[c] = cfg.lbb ? 1 : 2;
    if (cell.endoR[c]) purk[c] = cfg.rbb ? 1 : 2;
  }
  const sources = [];
  if (kind === 'conducted' || kind === 'junctional') {
    if (cfg.lbb) sources.push({ c: cell.lbb, t: tHis + 10 });
    if (cfg.rbb) sources.push({ c: cell.rbb, t: tHis + 15 });
    if (!cfg.lbb && !cfg.rbb) sources.push({ c: cell.lbb, t: tHis + 60 }); // both branches blocked: slow breakthrough
    if (kind === 'conducted' && cfg.pathway) { const pw = pathwayCells(cell, cfg.pathway); sources.push({ c: pw.v, t: tA[pw.a] + 12 }); }
  } else sources.push({ c: kind.c, t: 0 });
  const vm = cfg.vMyo * ke.vMyo;
  const t = activate(cell, { comp: 'V', sources, purk, vPurk: cfg.vPurk * ke.vMyo, vPurkBlocked: cfg.vPurk * ke.vMyo * cfg.bbbSlow, pmjIn: cfg.pmjIn, block: scar,
    speed: (c) => (isch && isch[c] ? vm * 0.7 : vm) });
  let tmin = Infinity; for (let c = 0; c < N; c++) if (cell.type[c] <= RV && t[c] < tmin) tmin = t[c];
  const p = params(N);
  for (let c = 0; c < N; c++) {
    if (cell.type[c] > RV || !isFinite(t[c])) continue;
    p.t[c] = t[c];
    const rv = cell.type[c] === RV || cell.endoR[c];
    let apd = cfg.apd + ke.apd + (rv ? cfg.apdRV : 0) + ke.disp * ((rv ? 0.4 : 1) * cfg.apdTrans * (0.5 - cell.depth[c]) - cfg.apdCoupling * (t[c] - tmin));
    let amp = 105, off = 0;
    if (isch && isch[c]) { apd -= 40; amp = 75; off = 20; }
    p.apd[c] = Math.max(90, apd); p.kr[c] = cfg.kr * ke.kr; p.amp[c] = amp; p.off[c] = off;
  }
  let W = cell.weights;
  if (scar) { cell._w = cell._w || {}; W = cell._w[cfg.scar] || (cell._w[cfg.scar] = leadWeights(cell, scar)); }
  return { t, p, tmin, purk, sources, W };
}

// ---------------------------------------------------------------- rhythm: 10 s, 1 kHz
export const DUR = 10000;
export function compute(cell, cfgIn) {
  const cfg = { ...BASE, ...cfgIn }, ke = kEffects(cfg.K);
  const av = cfg.avDelay + ke.av;
  const A = atrialBeat(cell, cfg);
  const tHis = A.t[cell.avn] + av;
  const aSig = signals(cell, A.p, 0, 400, 'A');
  const V = ventBeat(cell, cfg, 'conducted', tHis, A.t);
  const vSig = signals(cell, V.p, 0, 1100, 'V', V.W);
  const extra = {};
  const getEctopic = () => extra.ect || (extra.ect = (() => { const b = ventBeat(cell, cfg, { c: cfg.ectopic }); return { b, s: signals(cell, b.p, 0, 900, 'V', b.W) }; })());
  const getJunct = () => extra.j || (extra.j = (() => { const b = ventBeat(cell, { ...cfg, pathway: null }, 'junctional', 0); return { b, s: signals(cell, b.p, 0, 900, 'V', b.W) }; })());

  // event list
  const RR = 60000 / cfg.rate, P = [], Q = []; // P: atrial onsets; Q: {t, tpl, shift}
  const start = 180;
  let n = 0;
  if (cfg.rhythm === 'chb') {
    for (let tp = start; tp < DUR; tp += RR) P.push(tp);
    const RRv = 60000 / cfg.escapeRate;
    for (let tq = start + 420; tq < DUR; tq += RRv) Q.push(cfg.escape === 'ventricular' && cfg.ectopic >= 0 ? { t: tq, kind: 'ect' } : { t: tq, kind: 'junc' });
  } else {
    for (let tp = start; tp < DUR; tp += RR, n++) {
      if (cfg.rhythm === 'bigeminy' && n % 2 === 1 && cfg.ectopic >= 0) { Q.push({ t: tp - RR + RR * 0.62 + V.tmin, kind: 'ect' }); continue; }
      if (cfg.rhythm === 'trigeminy' && n % 3 === 2 && cfg.ectopic >= 0) { Q.push({ t: tp - RR + RR * 0.62 + V.tmin, kind: 'ect' }); continue; }
      P.push(tp);
      if (cfg.rhythm === 'wenckebach') { const k = n % 4; if (k === 3) continue; Q.push({ t: tp, kind: 'cond', shift: [0, 110, 160][k] }); continue; }
      if (cfg.rhythm === 'mobitz2') { if (n % 3 === 2) continue; }
      Q.push({ t: tp, kind: 'cond', shift: 0 });
    }
  }
  // superpose
  const phi = ENAMES.map(() => new Float32Array(DUR));
  const addSig = (s, t0) => { const len = s.phi[0].length; for (let e = 0; e < ENAMES.length; e++) { const src = s.phi[e], dst = phi[e]; for (let i = 0; i < len; i++) { const k = Math.round(t0) + i; if (k >= 0 && k < DUR) dst[k] += src[i]; } } };
  for (const tp of P) addSig(aSig, tp);
  const beats = [];
  for (const q of Q) {
    if (q.kind === 'cond') { addSig(vSig, q.t + (q.shift || 0)); beats.push({ t: q.t + (q.shift || 0) + V.tmin, kind: 'cond', pr: Math.round(V.tmin + (q.shift || 0)) }); }
    else if (q.kind === 'ect') { const e = getEctopic(); addSig(e.s, q.t); beats.push({ t: q.t, kind: 'ect' }); }
    else { const j = getJunct(); addSig(j.s, q.t - j.b.tmin); beats.push({ t: q.t, kind: 'junc' }); }
  }
  const leads = toLeads(phi);
  for (const k of LEADS) { const a = leads[k]; for (let i = 0; i < DUR; i++) a[i] *= SCALE; }
  // representative beat for the 3D view (the first ventricular beat kind of interest)
  // the beat shown in 3D: the conducted beat, or the ectopic / escape beat when that is the point of the scenario
  let show = V, showKind = 'cond', showT0 = P[0];
  if (cfg.rhythm === 'chb') {
    const ect = cfg.escape === 'ventricular' && cfg.ectopic >= 0; show = ect ? getEctopic().b : getJunct().b; showKind = ect ? 'ect' : 'junc';
    const q = Q[0]; showT0 = ect ? q.t : q.t - show.tmin;
  } else if ((cfg.rhythm === 'bigeminy' || cfg.rhythm === 'trigeminy') && cfg.ectopic >= 0) {
    show = getEctopic().b; showKind = 'ect'; showT0 = Q.find((q) => q.kind === 'ect').t;
  }
  return { cfg, leads, P, beats, atria: A, vent: V, show, showKind, showT0, measures: measure(cell, cfg, A, V, leads, beats, extra), tHis };
}

function measure(cell, cfg, A, V, leads, beats) {
  let aMax = 0; for (let c = 0; c < cell.N; c++) if (cell.type[c] >= RA && isFinite(A.t[c])) aMax = Math.max(aMax, A.t[c]);
  let vMin = Infinity, vMax = 0, qtEnd = 0;
  for (let c = 0; c < cell.N; c++) if (cell.type[c] <= RV && isFinite(V.t[c])) { vMin = Math.min(vMin, V.t[c]); vMax = Math.max(vMax, V.t[c]); qtEnd = Math.max(qtEnd, V.t[c] + V.p.apd[c] + 2.5 * V.p.kr[c]); }
  const vb = beats.filter((b) => b.kind !== 'ect');
  const rr = []; for (let i = 1; i < beats.length; i++) rr.push(beats[i].t - beats[i - 1].t);
  const meanRR = rr.length ? rr.reduce((a, b) => a + b, 0) / rr.length : 60000 / cfg.rate;
  const qrs = vMax - vMin + 8; // + upstroke smoothing
  const qt = qtEnd - vMin;
  // axis from net QRS area in I and aVF of the first conducted beat
  let axis = null; const b0 = vb.find((b) => b.kind === 'cond') || vb[0];
  if (b0) { const s = Math.round(b0.t) - 5, e = Math.round(b0.t + qrs); let a1 = 0, a2 = 0; for (let i = s; i < e && i < DUR; i++) { a1 += leads.I[i]; a2 += leads.aVF[i]; } axis = Math.round(deg(Math.atan2(a2, a1))); }
  const hr = Math.round(60000 / meanRR);
  return { hr, pr: cfg.rhythm === 'chb' ? null : Math.round(vMin), pDur: Math.round(aMax + 8), qrs: Math.round(qrs), qt: Math.round(qt), qtc: Math.round(qt / Math.sqrt(meanRR / 1000)), axis };
}

// ---------------------------------------------------------------- pace mapping
// One ventricular beat started at cell c (no atria), as 12 leads in mV, 0..600 ms after the stimulus.
export function paceBeat(cell, cfgIn, c) {
  const cfg = { ...BASE, ...cfgIn };
  const b = ventBeat(cell, cfg, { c });
  const s = signals(cell, b.p, 0, 600, 'V', b.W), L = toLeads(s.phi);
  for (const k of LEADS) { const a = L[k]; for (let i = 0; i < a.length; i++) a[i] *= SCALE; }
  return { leads: L, beat: b };
}

// Pace-map match: mean Pearson correlation over the 12 leads in the QRS window (0..qrsMs)
export function paceMatch(a, b, qrsMs = 180) {
  let sum = 0;
  for (const k of LEADS) {
    const x = a[k], y = b[k]; let mx = 0, my = 0; const n = Math.min(qrsMs, x.length, y.length);
    for (let i = 0; i < n; i++) { mx += x[i]; my += y[i]; } mx /= n; my /= n;
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < n; i++) { const dx = x[i] - mx, dy = y[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
    sum += sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
  }
  return sum / LEADS.length;
}
