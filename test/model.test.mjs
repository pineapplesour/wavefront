import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHeart, activate, nearest, local, leadWeights } from '../src/sim.js';
import { compute, paceBeat, paceMatch } from '../src/model.js';

const cell = buildHeart();

test('heart has atria and both ventricles', () => {
  const n = [0, 0, 0, 0, 0]; for (const t of cell.type) n[t]++;
  assert.ok(n[1] > 4000 && n[2] > 1000 && n[3] > 400 && n[4] > 400, JSON.stringify(n));
});

test('activation reaches every ventricular cell, fast', () => {
  const t0 = performance.now();
  const t = activate(cell, { comp: 'V', sources: [{ c: cell.lbb, t: 0 }], speed: () => 0.4 });
  assert.ok(performance.now() - t0 < 500);
  for (let c = 0; c < cell.N; c++) if (cell.type[c] <= 2) assert.ok(isFinite(t[c]));
});

test('every textbook check passes', async () => {
  const v = (await import('../tools/validate.mjs')).default;
  assert.equal(v.pass, v.total, v.checks.filter((c) => !c.pass).map((c) => c.scenario + ': ' + c.claim).join('; '));
});

test('pace map of a beat with itself is a perfect match, a far spot is worse', () => {
  const a = paceBeat(cell, {}, cell.lbb).leads, b = paceBeat(cell, {}, cell.rbb).leads;
  assert.ok(paceMatch(a, a) > 0.999);
  assert.ok(paceMatch(a, b) < 0.95);
});

test('10 s ECG has 12 leads of 10,000 samples', () => {
  const r = compute(cell, {});
  assert.equal(Object.keys(r.leads).length, 12);
  assert.equal(r.leads.II.length, 10000);
});

const pos = (c) => [cell.pos[c * 3], cell.pos[c * 3 + 1], cell.pos[c * 3 + 2]];
const dist = (a, b) => Math.hypot(...pos(a).map((v, i) => v - pos(b)[i]));

test('pace map: guesses near the true origin match better than far ones', () => {
  const target = nearest(cell, local.toBody(0, -33, 15), (c) => cell.type[c] <= 2);
  const ref = paceBeat(cell, {}, target).leads;
  const near = [], far = [];
  for (let c = 0; c < cell.N && (near.length < 4 || far.length < 4); c++) {
    if (cell.type[c] > 2 || !(cell.epi[c] || cell.endoL[c] || cell.endoR[c])) continue; const d = dist(c, target);
    if (d > 3 && d < 10 && near.length < 4) near.push(c); else if (d > 45 && far.length < 4 && c % 5 === 0) far.push(c); continue;
    if (d < 10 && near.length < 4) near.push(c); else if (d > 45 && far.length < 4) far.push(c);
  }
  const avg = (cs) => cs.reduce((s, c) => s + paceMatch(ref, paceBeat(cell, {}, c).leads), 0) / cs.length;
  const mn = avg(near), mf = avg(far);
  assert.ok(near.length === 4 && far.length === 4);
  assert.ok(mn > 0.8 && mn > mf + 0.2, `near ${mn.toFixed(2)} far ${mf.toFixed(2)}`);
});

test('scar cells carry no lead weight, live cells do', () => {
  const dead = new Uint8Array(cell.N); let k = 0; for (let c = 0; c < cell.N && k < 300; c++) if (cell.type[c] === 1 && !cell.endoL[c]) { dead[c] = 1; k++; }
  const W = leadWeights(cell, dead), E = W.length / cell.N;
  let zero = true, live = 0; for (let c = 0; c < cell.N; c++) for (let e = 0; e < E; e++) { const w = W[e * cell.N + c]; if (dead[c] && w !== 0) zero = false; if (!dead[c] && w !== 0) live++; }
  assert.ok(zero, 'dead cell with a weight'); assert.ok(live > cell.N);
});

test('simulation is deterministic (same heart, same ECG)', () => {
  const a = compute(cell, { rhythm: 'sinus' }).leads.V2, b = compute(cell, { rhythm: 'sinus' }).leads.V2;
  for (let i = 0; i < a.length; i += 37) assert.equal(a[i], b[i]);
});
