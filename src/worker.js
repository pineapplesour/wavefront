// Runs the heart model off the main thread.
import { buildHeart, nearest, local, ELECTRODES, LEADS, GEO } from './sim.js';
import { compute, paceBeat, paceMatch, territories, BASE } from './model.js';

let cell = null;
const ser = (L) => LEADS.map((k) => L[k]);

self.onmessage = (ev) => {
  const m = ev.data;
  try {
    if (m.type === 'init') {
      const t0 = performance.now();
      cell = buildHeart();
      const terr = territories(cell);
      self.postMessage({ type: 'init', id: m.id, ms: Math.round(performance.now() - t0), geo: {
        N: cell.N, pos: cell.pos, type: cell.type, endo: Uint8Array.from(cell.endoL, (v, i) => v | (cell.endoR[i] << 1)), epi: cell.epi,
        landmarks: { sa: cell.sa, avn: cell.avn, lbb: cell.lbb, rbb: cell.rbb }, electrodes: ELECTRODES, terr, base: GEO.base,
      } });
      return;
    }
    if (m.type === 'compute') {
      const t0 = performance.now();
      const r = compute(cell, m.cfg);
      const v = r.show, a = r.atria;
      self.postMessage({ type: 'compute', id: m.id, ms: Math.round(performance.now() - t0),
        leads: ser(r.leads), beats: r.beats, P: r.P, measures: r.measures, tHis: r.tHis,
        vent: { t: v.t, apd: v.p.apd, kr: v.p.kr, amp: v.p.amp, off: v.p.off, tmin: v.tmin, conducted: v === r.vent }, showKind: r.showKind, showT0: r.showT0,
        atria: { t: a.t, apd: a.p.apd, kr: a.p.kr, amp: a.p.amp } });
      return;
    }
    if (m.type === 'pace') {
      const r = paceBeat(cell, m.cfg || {}, m.c);
      let match = null;
      if (m.target) { const T = {}; LEADS.forEach((k, i) => (T[k] = m.target[i])); match = paceMatch(T, r.leads); }
      self.postMessage({ type: 'pace', id: m.id, leads: ser(r.leads), match, t: r.beat.t, apd: r.beat.p.apd, kr: r.beat.p.kr, amp: r.beat.p.amp });
      return;
    }
    if (m.type === 'nearest') {
      self.postMessage({ type: 'nearest', id: m.id, c: nearest(cell, m.p, (c) => cell.type[c] <= 2) });
      return;
    }
    if (m.type === 'local') {
      self.postMessage({ type: 'local', id: m.id, p: local.toBody(...m.q) });
    }
  } catch (e) { self.postMessage({ type: 'error', id: m.id, error: String(e && e.stack || e) }); }
};
void BASE;
