// usage: node tools/dump.mjs '<cfg json>' out.json   -> leads of the first 2.5 s + measures
import { buildHeart } from '../src/sim.js';
import { compute } from '../src/model.js';
import fs from 'fs';
const t0 = Date.now(); const cell = buildHeart(); const t1 = Date.now();
const cfg = JSON.parse(process.argv[2] || '{}');
if (cfg.ectopicAt) { const { nearest, local } = await import('../src/sim.js'); cfg.ectopic = nearest(cell, local.toBody(...cfg.ectopicAt), (c) => cell.type[c] <= 2); }
const r = compute(cell, cfg); const t2 = Date.now();
const out = { measures: r.measures, N: cell.N, ms: { build: t1 - t0, compute: t2 - t1 }, leads: {} };
for (const k in r.leads) out.leads[k] = Array.from(r.leads[k].slice(0, 2600), (x) => +x.toFixed(6));
fs.writeFileSync(process.argv[3] || '/tmp/ecg.json', JSON.stringify(out));
console.log(JSON.stringify({ measures: r.measures, N: cell.N, ms: out.ms, counts: [...cell.type].reduce((a, t) => (a[t] = (a[t] || 0) + 1, a), {}) }));
