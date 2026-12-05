// Wavefront heart model.
// A voxel heart (atria + ventricles + a Purkinje layer) is activated with a shortest-path (eikonal) solver,
// every cell gets an action potential, and the body-surface potentials are the sum of the cells' current
// dipoles seen from each electrode (infinite homogeneous volume conductor). Units: mm, ms, mV (scaled).
// Body frame: x = patient's left, y = up (head), z = anterior (chest).

export const H = 2.5; // voxel size, mm

const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]); return [a[0] / l, a[1] / l, a[2] / l]; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];

// heart frame: w = base -> apex, v = from LV centre towards the RV, u = w x v
export const W_AX = norm([0.5, -0.68, 0.53]);
const v0 = [-0.55, 0.05, 0.85];
export const V_AX = norm(sub(v0, W_AX.map((x) => x * dot(v0, W_AX))));
export const U_AX = cross(W_AX, V_AX);
const toBody = (u, v, w) => [U_AX[0] * u + V_AX[0] * v + W_AX[0] * w, U_AX[1] * u + V_AX[1] * v + W_AX[1] * w, U_AX[2] * u + V_AX[2] * v + W_AX[2] * w];
const toLocal = (p) => [dot(p, U_AX), dot(p, V_AX), dot(p, W_AX)];

// geometry (local frame, mm)
export const GEO = {
  base: -6, // ventricles are cut at w = base
  lvEndo: [23, 23, 60], lvEpi: [33, 33, 71],
  rvC: 19, rvEndo: [33, 30, 54], rvWall: 4.5,
  purkMinW: -2, // no Purkinje near the base
  ra: { c: toBody(6, 22, -34), r: 19, t: 3.2 },
  la: { c: toBody(-10, -14, -34), r: 18, t: 3.2 },
};

// electrodes (body frame, mm). The heart's LV base centre is the origin; the sternum is ~25 mm to the right.
const XM = -28;
export const ELECTRODES = {
  RA: [XM - 150, 110, -10], LA: [XM + 150, 110, -10], LL: [XM + 40, -230, -10],
  V1: [XM - 24, -30, 112], V2: [XM + 24, -30, 114], V3: [XM + 64, -48, 110],
  V4: [XM + 100, -64, 100], V5: [XM + 145, -64, 64], V6: [XM + 172, -64, 12],
};
// The chest electrodes sit 1.3x further from the heart centre than the layout above. With no torso or lungs in the
// model this distance is the one free amplitude knob; 1.3 brings a healthy heart inside adult limits
// (S in V1 + R in V5 under 3.5 mV, R in V5-V6 0.8 to 2.6 mV), which tools/validate.mjs checks.
const CHEST = 1.3, HC = [10, -30, 20];
for (const k of ['V1', 'V2', 'V3', 'V4', 'V5', 'V6']) ELECTRODES[k] = ELECTRODES[k].map((x, i) => HC[i] + (x - HC[i]) * CHEST);
export const ENAMES = Object.keys(ELECTRODES);
export const LEADS = ['I', 'II', 'III', 'aVR', 'aVL', 'aVF', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6'];

// tissue types
export const LV = 1, RV = 2, RA = 3, LA = 4;

function ell(q, r, cv = 0) { const a = q[0] / r[0], b = (q[1] - cv) / r[1], c = q[2] / r[2]; return a * a + b * b + c * c; }

// ---------------------------------------------------------------- build the voxel heart (once)
export function buildHeart() {
  const lo = [-95, -110, -90], hi = [95, 80, 95];
  const nx = Math.ceil((hi[0] - lo[0]) / H), ny = Math.ceil((hi[1] - lo[1]) / H), nz = Math.ceil((hi[2] - lo[2]) / H);
  const NV = nx * ny * nz;
  const type = new Uint8Array(NV), cav = new Uint8Array(NV); // cav: 1 LV cavity, 2 RV cavity, 3 atrial cavity
  const G = GEO, rvEpi = G.rvEndo.map((r) => r + G.rvWall);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const p = [lo[0] + (i + 0.5) * H, lo[1] + (j + 0.5) * H, lo[2] + (k + 0.5) * H];
    const q = toLocal(p), id = i + nx * (j + ny * k);
    if (q[2] >= G.base) {
      const eEpi = ell(q, G.lvEpi), eEndo = ell(q, G.lvEndo);
      if (eEndo <= 1) { cav[id] = 1; continue; }
      if (eEpi <= 1) { type[id] = LV; continue; }
      if (ell(q, G.rvEndo, G.rvC) <= 1) { cav[id] = 2; continue; }
      if (ell(q, rvEpi, G.rvC) <= 1) { type[id] = RV; continue; }
    }
  }
  // atria: spherical shells, kept clear of the ventricles (fibrous AV ring) by a gap
  const near = (i, j, k, rad) => { const r = Math.ceil(rad / H); for (let c = -r; c <= r; c++) for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) {
    const ii = i + a, jj = j + b, kk = k + c; if (ii < 0 || jj < 0 || kk < 0 || ii >= nx || jj >= ny || kk >= nz) continue;
    const t = type[ii + nx * (jj + ny * kk)], cv = cav[ii + nx * (jj + ny * kk)]; if (t === LV || t === RV || cv === 1 || cv === 2) return true; } return false; };
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const id = i + nx * (j + ny * k); if (type[id] || cav[id]) continue;
    const p = [lo[0] + (i + 0.5) * H, lo[1] + (j + 0.5) * H, lo[2] + (k + 0.5) * H];
    for (const [A, T] of [[G.ra, RA], [G.la, LA]]) {
      const d = Math.hypot(p[0] - A.c[0], p[1] - A.c[1], p[2] - A.c[2]);
      if (d <= A.r - A.t) { cav[id] = 3; break; }
      if (d <= A.r && toLocal(p)[2] < G.base - 3 && !near(i, j, k, 4)) { if (!type[id]) type[id] = T; }
    }
  }
  // compact cell list
  const idx = new Int32Array(NV).fill(-1); let N = 0;
  for (let id = 0; id < NV; id++) if (type[id]) idx[id] = N++;
  const cell = { N, nx, ny, nz, lo, idx, vox: new Int32Array(N), pos: new Float32Array(N * 3), loc: new Float32Array(N * 3), type: new Uint8Array(N),
    endoL: new Uint8Array(N), endoR: new Uint8Array(N), epi: new Uint8Array(N), depth: new Float32Array(N) };
  for (let id = 0; id < NV; id++) {
    const c = idx[id]; if (c < 0) continue;
    const i = id % nx, j = ((id / nx) | 0) % ny, k = (id / (nx * ny)) | 0;
    const p = [lo[0] + (i + 0.5) * H, lo[1] + (j + 0.5) * H, lo[2] + (k + 0.5) * H], q = toLocal(p);
    cell.vox[c] = id; cell.type[c] = type[id];
    cell.pos.set(p, c * 3); cell.loc.set(q, c * 3);
    for (const [a, b, cc] of FACE) {
      const ii = i + a, jj = j + b, kk = k + cc;
      const nid = ii + nx * (jj + ny * kk);
      const out = ii < 0 || jj < 0 || kk < 0 || ii >= nx || jj >= ny || kk >= nz;
      const cv = out ? 0 : cav[nid], t = out ? 0 : type[nid];
      if (cv === 1) cell.endoL[c] = 1; else if (cv === 2) cell.endoR[c] = 1; else if (!t && !cv) cell.epi[c] = 1;
    }
  }
  // neighbour lists (26-connectivity, same compartment: atria or ventricles)
  const nbStart = new Int32Array(N + 1), nb = [], nbD = [];
  for (let c = 0; c < N; c++) {
    nbStart[c] = nb.length; const id = cell.vox[c], i = id % nx, j = ((id / nx) | 0) % ny, k = (id / (nx * ny)) | 0;
    const vent = cell.type[c] <= RV;
    for (const [a, b, cc] of NB26) {
      const ii = i + a, jj = j + b, kk = k + cc; if (ii < 0 || jj < 0 || kk < 0 || ii >= nx || jj >= ny || kk >= nz) continue;
      const n = idx[ii + nx * (jj + ny * kk)]; if (n < 0) continue;
      if ((cell.type[n] <= RV) !== vent) continue;
      nb.push(n); nbD.push(H * Math.hypot(a, b, cc));
    }
  }
  nbStart[N] = nb.length;
  cell.nbStart = nbStart; cell.nb = Int32Array.from(nb); cell.nbD = Float32Array.from(nbD);
  // transmural depth for ventricles: 0 at endocardium, 1 at epicardium (two BFS)
  const dEndo = bfs(cell, (c) => cell.endoL[c] || cell.endoR[c]), dEpi = bfs(cell, (c) => cell.epi[c] && !cell.endoL[c] && !cell.endoR[c]);
  for (let c = 0; c < N; c++) { const a = dEndo[c], b = dEpi[c]; cell.depth[c] = isFinite(a + b) && a + b > 0 ? a / (a + b) : 0.5; }
  cell.weights = leadWeights(cell);
  // landmarks
  cell.sa = nearest(cell, add(GEO.ra.c, norm([-0.35, 1, 0.25]), GEO.ra.r - 1), (c) => cell.type[c] === RA);
  cell.avn = nearest(cell, toBody(4, 16, GEO.base - 12), (c) => cell.type[c] === RA);
  cell.lbb = nearest(cell, toBody(0, GEO.lvEndo[1], 22), (c) => cell.endoL[c]);
  cell.rbb = nearest(cell, toBody(4, GEO.lvEpi[1], 36), (c) => cell.endoR[c]);
  return cell;
}

const FACE = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const NB26 = []; for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (a || b || c) NB26.push([a, b, c]);

function bfs(cell, seed) {
  const d = new Float32Array(cell.N).fill(Infinity), q = [];
  for (let c = 0; c < cell.N; c++) if (cell.type[c] <= RV && seed(c)) { d[c] = 0; q.push(c); }
  for (let h = 0; h < q.length; h++) { const c = q[h]; for (let e = cell.nbStart[c]; e < cell.nbStart[c + 1]; e++) { const n = cell.nb[e]; if (cell.type[n] > RV) continue; const nd = d[c] + cell.nbD[e]; if (nd < d[n] - 1e-6) { d[n] = nd; q.push(n); } } }
  return d;
}

export function nearest(cell, p, ok = () => true) {
  let best = -1, bd = Infinity;
  for (let c = 0; c < cell.N; c++) { if (!ok(c)) continue; const dx = cell.pos[c * 3] - p[0], dy = cell.pos[c * 3 + 1] - p[1], dz = cell.pos[c * 3 + 2] - p[2], d = dx * dx + dy * dy + dz * dz; if (d < bd) { bd = d; best = c; } }
  return best;
}

// Lead weights: phi_e = sum_j W[e][j] * Vm_j. The discrete gradient is linear in Vm, so -grad(Vm) . L_e is folded
// into one weight per cell and electrode. L_e(r) = (r_e - r) / |r_e - r|^3 (infinite homogeneous medium).
export function leadWeights(cell, dead = null) {
  const { N, nx, ny, nz, idx } = cell, E = ENAMES.length, Wt = new Float32Array(E * N), vol = H * H * H;
  const at = (i, j, k, vent) => { if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) return -1; const n = idx[i + nx * (j + ny * k)]; return n >= 0 && (cell.type[n] <= RV) === vent && !(dead && dead[n]) ? n : -1; };
  for (let c = 0; c < N; c++) {
    if (dead && dead[c]) continue; // scar: no membrane, no current
    const id = cell.vox[c], i = id % nx, j = ((id / nx) | 0) % ny, k = (id / (nx * ny)) | 0, vent = cell.type[c] <= RV;
    const px = cell.pos[c * 3], py = cell.pos[c * 3 + 1], pz = cell.pos[c * 3 + 2];
    const L = ENAMES.map((n) => { const e = ELECTRODES[n], d = [e[0] - px, e[1] - py, e[2] - pz], r = Math.hypot(d[0], d[1], d[2]); return d.map((x) => x / (r * r * r)); });
    for (let a = 0; a < 3; a++) {
      const o = [0, 0, 0]; o[a] = 1;
      const p = at(i + o[0], j + o[1], k + o[2], vent), m = at(i - o[0], j - o[1], k - o[2], vent);
      // gradient component a = sum coef * V
      let terms;
      if (p >= 0 && m >= 0) terms = [[p, 1 / (2 * H)], [m, -1 / (2 * H)]];
      else if (p >= 0) terms = [[p, 1 / H], [c, -1 / H]];
      else if (m >= 0) terms = [[c, 1 / H], [m, -1 / H]];
      else continue;
      for (let e = 0; e < E; e++) for (const [n, coef] of terms) Wt[e * N + n] -= coef * L[e][a] * vol;
    }
  }
  return Wt;
}

// ---------------------------------------------------------------- activation (Dijkstra / eikonal)
// opts: { sources:[{c,t}], speed(c) mm/ms, purk: Uint8Array (1 = Purkinje layer, 2 = Purkinje beyond a bundle-branch block: entered only from muscle, slower), vPurk, pmjIn (ms, myocardium -> Purkinje),
//         block: Uint8Array (1 = dead cell), comp: 'V' | 'A' }
export function activate(cell, o) {
  const N = cell.N, t = new Float32Array(N).fill(Infinity), heap = new Heap(N);
  for (const s of o.sources) if (s.c >= 0 && !(o.block && o.block[s.c]) && s.t < t[s.c]) { t[s.c] = s.t; heap.push(s.c, s.t); }
  const vp = o.vPurk || 2, vp2 = o.vPurkBlocked || vp * 0.45, pin = o.pmjIn ?? 0;
  while (heap.n) {
    const pv = heap.v[0], c = heap.pop(); const tc = t[c]; if (pv > tc) continue; // stale entry
    const pc = o.purk && o.purk[c], sc = pc === 1 ? vp : pc === 2 ? vp2 : o.speed(c);
    for (let e = cell.nbStart[c]; e < cell.nbStart[c + 1]; e++) {
      const n = cell.nb[e]; if (o.block && o.block[n]) continue;
      const pn = o.purk && o.purk[n];
      if (o.comp === 'V' ? cell.type[n] > RV : cell.type[n] <= RV) continue;
      const sn = pn === 1 ? vp : pn === 2 ? vp2 : o.speed(n);
      let dt = cell.nbD[e] * 0.5 * (1 / sc + 1 / sn);
      if (pn && !pc) dt += pin; // entering the Purkinje layer from muscle is slow (retrograde)
      const nt = Math.fround(tc + dt); // compare in float32, or rounding would re-queue the same cell forever
      if (nt < t[n]) { t[n] = nt; heap.push(n, nt); }
    }
  }
  return t;
}

class Heap {
  constructor(n) { this.k = new Int32Array(n * 8 + 16); this.v = new Float32Array(n * 8 + 16); this.n = 0; }
  push(k, v) { if (this.n >= this.k.length) { const k2 = new Int32Array(this.k.length * 2), v2 = new Float32Array(this.k.length * 2); k2.set(this.k); v2.set(this.v); this.k = k2; this.v = v2; }
    let i = this.n++; while (i > 0) { const p = (i - 1) >> 1; if (this.v[p] <= v) break; this.k[i] = this.k[p]; this.v[i] = this.v[p]; i = p; } this.k[i] = k; this.v[i] = v; }
  pop() { const top = this.k[0], k = this.k[--this.n], v = this.v[this.n]; let i = 0;
    for (;;) { let c = 2 * i + 1; if (c >= this.n) break; if (c + 1 < this.n && this.v[c + 1] < this.v[c]) c++; if (this.v[c] >= v) break; this.k[i] = this.k[c]; this.v[i] = this.v[c]; i = c; }
    this.k[i] = k; this.v[i] = v; return top; }
}

// ---------------------------------------------------------------- action potentials and electrode signals
const UP = 7; // upstroke smoothing (ms); wider than a real upstroke to hide the voxel grid
// Vm - Vrest(normal) at time tau after activation.
export function apValue(tau, apd, kr, amp, off) {
  if (!(tau > 0)) return off;
  const up = tau < UP ? 0.5 - 0.5 * Math.cos((Math.PI * tau) / UP) : 1;
  const plateau = 1 - 0.22 * Math.min(tau / apd, 1.2);
  const x = (tau - apd) / kr, rep = x > 30 ? 0 : 1 / (1 + Math.exp(x));
  return off + amp * up * plateau * rep;
}

// p: per-cell params { t (activation), apd, kr, amp, off } as typed arrays; returns Float32Array[E][T]
export function signals(cell, p, T0, T1, comp, Wt = cell.weights) {
  const E = ENAMES.length, N = cell.N, len = T1 - T0, out = ENAMES.map(() => new Float32Array(len));
  const list = [];
  for (let c = 0; c < N; c++) if ((comp === 'V') === (cell.type[c] <= RV)) list.push(c);
  const base = new Float64Array(E); // contribution of resting offsets (constant)
  for (const c of list) if (p.off[c]) for (let e = 0; e < E; e++) base[e] += Wt[e * N + c] * p.off[c];
  for (const c of list) {
    const ta = p.t[c]; if (!isFinite(ta)) continue;
    const apd = p.apd[c], kr = p.kr[c], amp = p.amp[c], off = p.off[c];
    const s = Math.max(T0, Math.floor(ta)), f = Math.min(T1, Math.ceil(ta + apd + 12 * kr));
    for (let tt = s; tt < f; tt++) {
      const v = apValue(tt - ta, apd, kr, amp, off) - off;
      if (v === 0) continue;
      const i = tt - T0;
      for (let e = 0; e < E; e++) out[e][i] += Wt[e * N + c] * v;
    }
  }
  return { phi: out, base };
}

export function toLeads(phi) {
  const g = (n) => phi[ENAMES.indexOf(n)], len = phi[0].length, L = {};
  for (const n of LEADS) L[n] = new Float32Array(len);
  const ra = g('RA'), la = g('LA'), ll = g('LL');
  for (let i = 0; i < len; i++) {
    const wct = (ra[i] + la[i] + ll[i]) / 3;
    L.I[i] = la[i] - ra[i]; L.II[i] = ll[i] - ra[i]; L.III[i] = ll[i] - la[i];
    L.aVR[i] = ra[i] - (la[i] + ll[i]) / 2; L.aVL[i] = la[i] - (ra[i] + ll[i]) / 2; L.aVF[i] = ll[i] - (ra[i] + la[i]) / 2;
    for (const v of ['V1', 'V2', 'V3', 'V4', 'V5', 'V6']) L[v][i] = g(v)[i] - wct;
  }
  return L;
}

export const local = { toBody, toLocal };
