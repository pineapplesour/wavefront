import test from 'node:test';
import assert from 'node:assert/strict';
import { buildHeart, activate } from '../src/sim.js';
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
