// Writes one simulated beat per scenario (12 leads, 1 kHz, mV) for tools/ptbxl_compare.py
// usage: node tools/export_beats.mjs out.json
import { buildHeart } from '../src/sim.js';
import { compute } from '../src/model.js';
import { SCENARIOS } from '../src/scenarios.js';
import fs from 'fs';
const cell = buildHeart(), out = {};
for (const id of ['normal', 'lbbb', 'rbbb', 'wpw', 'antstemi', 'infstemi', 'oldant', 'oldinf']) {
  const s = SCENARIOS.find((x) => x.id === id), r = compute(cell, { ...JSON.parse(process.env.WF_BASE || '{}'), ...s.cfg }), b = r.beats[1]; // second beat: the first starts too close to t = 0
  const t0 = Math.round(b.t) - 400, beat = {};
  for (const k in r.leads) beat[k] = Array.from(r.leads[k].slice(t0, t0 + 1200), (v) => +v.toFixed(4));
  out[id] = { onset_ms: 400, leads: beat };
}
fs.writeFileSync(process.argv[2], JSON.stringify(out));
console.log('wrote', Object.keys(out).join(', '));
