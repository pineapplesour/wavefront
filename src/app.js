import { Heart3D } from './heart3d.js';
import { draw12, drawLive, drawBeatGrid, LEADS } from './ecg.js';
import { SCENARIOS, GROUPS, NORMALS } from './scenarios.js';
import { BASE } from './model.js';
import { renderAbout, drawAbout } from './about.js';

const $ = (s) => document.querySelector(s);
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
let seq = 0; const pending = new Map();
const call = (type, payload = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); worker.postMessage({ type, id, ...payload }); });
worker.onmessage = (e) => { const m = e.data, p = pending.get(m.id); if (!p) return; pending.delete(m.id); m.type === 'error' ? p.rej(new Error(m.error)) : p.res(m); };
const toObj = (arr) => { const o = {}; LEADS.forEach((k, i) => (o[k] = arr[i])); return o; };
const toast = (msg) => { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2600); };

const S = { view: 'explore', scn: SCENARIOS[0], tweak: {}, focus: -1, live: ['II', 'V1', 'V6'], t: -40, playing: true, speed: 0.1, beat: null, tEnd: 700, hold: 0 };
let geo, heart;

// ---------------------------------------------------------------- boot
(async function boot() {
  const g = await call('init'); geo = g.geo;
  $('#loading').remove();
  heart = new Heart3D($('#heart'), geo, { onPick });
  // default extra-beat origin: right ventricular outflow tract (the most common place for benign PVCs)
  const rvot = await call('local', { q: [-20, 45, 5] }); S.defaultFocus = (await call('nearest', { p: rvot.p })).c;
  const apex = await call('local', { q: [6, 0, 66] }); S.apexFocus = (await call('nearest', { p: apex.p })).c;
  const lat = await call('local', { q: [0, -33, 15] }); S.lvLat = (await call('nearest', { p: lat.p })).c;
  const h = await call('compute', { cfg: {} }); h.leadsObj = toObj(h.leads); S.healthy = h;
  buildScenarioList(); buildChips(); buildTweak();
  $('#about').innerHTML = renderAbout();
  const linked = readLink(location.hash);
  await select(linked ? S.scn : SCENARIOS[0]);
  requestAnimationFrame(loop);
  if (!linked && location.hash.length > 1) go(location.hash.slice(1));
})().catch((e) => { console.error(e); $('#loading') && ($('#loading').textContent = 'Could not start: ' + e.message); });

// ---------------------------------------------------------------- views
document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => go(b.dataset.view)));
function go(view) {
  if (!['explore', 'pace', 'name', 'about'].includes(view)) return;
  if (view !== 'explore') setPredict(false);
  S.view = view; if (!location.hash.startsWith('#' + view + '?')) history.replaceState(null, '', '#' + view);
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
  document.querySelectorAll('.view').forEach((v) => (v.hidden = v.dataset.view !== view));
  $('#hero').hidden = view !== 'explore';
  document.querySelector('.layout').hidden = view === 'about';
  if (view === 'pace') newPace();
  if (view === 'name' && !Q.cur) newQuiz();
  if (view === 'explore') select(S.scn, true);
  if (view === 'about') requestAnimationFrame(() => drawAbout($('#about')));
}

// ---------------------------------------------------------------- explore
function buildScenarioList() {
  const el = $('#scenarioList'); el.innerHTML = '';
  for (const g of GROUPS) {
    const d = document.createElement('div'); d.className = 'group'; d.innerHTML = `<div class="gtitle">${g.title}</div>`;
    for (const s of SCENARIOS.filter((x) => x.group === g.id)) {
      const b = document.createElement('button'); b.className = 'scn'; b.dataset.id = s.id;
      b.innerHTML = `<span class="ic">${s.emoji}</span><span><div class="t">${s.name}</div>${s.sub ? `<div class="s">${s.sub}</div>` : ''}</span>`;
      b.addEventListener('click', () => { S.tweak = {}; setPredict(false); showPrediction(''); select(s); });
      d.appendChild(b);
    }
    el.appendChild(d);
  }
}

function cfgFor(scn, tweak = S.tweak) {
  const cfg = { ...scn.cfg, ...tweak };
  if (scn.needsFocus) cfg.ectopic = S.focus >= 0 ? S.focus : scn.id === 'vescape' ? S.apexFocus : S.defaultFocus;
  return cfg;
}

let computeSeq = 0;
async function select(scn, keep = false) {
  S.scn = scn;
  document.querySelectorAll('.scn').forEach((b) => b.classList.toggle('on', b.dataset.id === scn.id));
  const cfg = cfgFor(scn), my = ++computeSeq;
  const r = await call('compute', { cfg });
  if (my !== computeSeq) return;
  r.leadsObj = toObj(r.leads); r.cfg = cfg; S.result = r;
  heart.setFocus(scn.needsFocus ? cfg.ectopic : -1); heart.setFocus(-1, 2);
  showBeat(r, { title: scn.name });
  draw12($('#ecg12'), r.leadsObj, { highlight: S.live, marks: r.beats.map((b) => ({ t: b.t, color: b.kind === 'ect' ? '#f04452' : b.kind === 'junc' ? '#fe9800' : '#3182f6' })) });
  $('#ecgHint').textContent = `10 seconds, computed in your browser in ${r.ms} ms from ${geo.N.toLocaleString()} cells. Dots under the rhythm strip mark each ventricular beat.`;
  renderMeasures(r.measures); renderExplain(scn, r); syncTweak(cfg);
  if (!keep) { S.t = -40; S.playing = true; }
}

// put one beat of a result into the 3D heart and the live trace
function showBeat(r, { title, ghost = null, focusText } = {}) {
  const v = r.vent; let tEnd = 0;
  for (let c = 0; c < v.t.length; c++) if (isFinite(v.t[c])) tEnd = Math.max(tEnd, v.t[c] + v.apd[c] + 3 * v.kr[c]);
  tEnd = Math.min(Math.round(tEnd + 40), 900);
  const masks = maskFor(r.cfg || {});
  heart.setState({ vent: v, atria: r.showKind === 'cond' || !r.showKind ? r.atria : null, dead: masks.dead, isch: masks.isch });
  const beat = {}, t0 = Math.round((r.showT0 ?? 0) - 40), len = tEnd + 40;
  for (const k of LEADS) { const src = r.leadsObj[k]; const a = new Float32Array(len); for (let i = 0; i < len; i++) a[i] = src[t0 + i] || 0; beat[k] = a; }
  S.beat = beat; S.ghost = ghost; S.tEnd = tEnd; S.ref = null;
  if (S.healthy && !ghost && r !== S.healthy && r.showKind === 'cond') { // healthy beat aligned at the start of the P wave
    const hb = S.healthy, h0 = Math.round(hb.showT0 - 40); S.ref = {}; for (const k of LEADS) { const a = new Float32Array(len); for (let i = 0; i < len; i++) a[i] = hb.leadsObj[k][h0 + i] || 0; S.ref[k] = a; } }
  else if (S.healthy && !ghost && r !== S.healthy && r.showKind) { // extra or escape beat: align the healthy QRS with this beat's first ventricular cell
    const hb = S.healthy, off = Math.round(hb.beats[0].t - (r.vent.tmin || 0) - 40); S.ref = {}; for (const k of LEADS) { const a = new Float32Array(len); for (let i = 0; i < len; i++) a[i] = hb.leadsObj[k][off + i] || 0; S.ref[k] = a; } }
  $('#scrub').max = tEnd; $('#heartTitle').textContent = title;
  $('#heartHint').textContent = focusText || (r.showKind === 'ect' ? 'Showing the extra beat. Click the ventricles to move where it starts.' : r.showKind === 'junc' ? 'Showing the backup (escape) beat.' : 'Drag to rotate. Red = cells that just fired.');
  heart.setTime(S.t);
}

function maskFor(cfg) {
  const out = { dead: null, isch: null };
  if (cfg.scar) { const T = geo.terr[cfg.scar]; out.dead = Uint8Array.from(T, (v, i) => (v && !geo.endo[i] ? 1 : 0)); }
  if (cfg.ischemia) out.isch = geo.terr[cfg.ischemia];
  return out;
}

function flag(key, v) { const n = NORMALS[key]; if (v == null) return ''; return v < n.lo ? 'low' : v > n.hi ? 'high' : ''; }
function renderMeasures(m) {
  if (m.hr == null) { $('#measures').innerHTML = ''; return; }
  const items = [['hr', m.hr], ['pr', m.pr], ['qrs', m.qrs], ['qtc', m.qtc], ['axis', m.axis]];
  $('#measures').innerHTML = items.map(([k, v]) => { const n = NORMALS[k], f = flag(k, v);
    return `<div class="m ${f ? 'bad' : ''}"><div class="k">${n.name}</div><div class="v">${v == null ? '-' : v}<small>${v == null ? '' : n.unit}</small></div><div class="r">${f === 'high' ? (k === 'axis' ? 'right axis' : k === 'hr' ? 'fast' : 'long') : f === 'low' ? (k === 'axis' ? 'left axis' : k === 'hr' ? 'slow' : 'short') : 'normal'} · ${n.lo} to ${n.hi}</div></div>`; }).join('');
}

function renderExplain(scn, r) {
  const m = r.measures, lines = [];
  const say = (k, v, txt) => { const f = flag(k, v); lines.push(`<li class="${f ? '' : 'x'}">${txt}${f ? ` <b style="display:inline;color:var(--red)">(${f === 'high' ? (k === 'axis' ? 'right axis deviation' : k === 'hr' ? 'fast' : 'long') : k === 'axis' ? 'left axis deviation' : k === 'hr' ? 'slow' : 'short'})</b>` : ''}</li>`); };
  say('hr', m.hr, `Ventricular rate ${m.hr} bpm`);
  if (m.pr != null) say('pr', m.pr, `PR ${m.pr} ms (atria start to first ventricular cell)`); else lines.push('<li>No fixed PR: atria and ventricles beat independently</li>');
  say('qrs', m.qrs, `QRS ${m.qrs} ms (time to activate every ventricular cell)`);
  say('qtc', m.qtc, `QT ${m.qt} ms, QTc ${m.qtc} ms`);
  say('axis', m.axis, `QRS axis ${m.axis}°`);
  const k = r.cfg.K ?? BASE.K;
  $('#explain').innerHTML = `<h3>${scn.emoji} ${scn.name}</h3><div class="sub">${scn.sub || 'Normal sinus rhythm'}</div>
    <div class="blk"><b>What we changed in the heart</b><p>${scn.did}</p></div>
    <div class="blk hideable"><b>What to look for on the ECG</b><p>${scn.see}</p></div>
    ${scn.id === 'hyperk' ? `<div class="blk kslider"><label for="kInline">Serum potassium: <span id="kv">${k.toFixed(1)}</span> mmol/L</label><input id="kInline" type="range" min="3.5" max="9" step="0.1" value="${k}" style="width:100%;accent-color:#3182f6"></div>` : ''}
    <div class="blk hideable"><b>What the simulation measured</b><ul class="found">${lines.join('')}</ul></div>
    <div class="row"><button class="ghostbtn share" id="shareBtn">🔗 Copy a link to this exact heart</button><button class="ghostbtn share" id="sharePredict">📝 Copy as a "predict the ECG" exercise</button></div><div class="hint">The exercise link hides the ECG until the student has made a prediction.</div>`;
  $('#sharePredict').addEventListener('click', async () => { const u = shareLink(true); try { await navigator.clipboard.writeText(u); toast('Exercise link copied. The ECG stays hidden until the student presses "Show the ECG".'); } catch { prompt('Copy this link:', u); } });
  $('#shareBtn').addEventListener('click', async () => { const u = shareLink(); try { await navigator.clipboard.writeText(u); toast('Link copied. Anyone who opens it gets this heart.'); } catch { prompt('Copy this link:', u); } history.replaceState(null, '', u.slice(u.indexOf('#'))); });
  const ki = $('#kInline'); if (ki) ki.addEventListener('input', () => { $('#kv').textContent = (+ki.value).toFixed(1); S.tweak.K = +ki.value; debounced(); });
}

function shareLink(predict = false) {
  const q = new URLSearchParams({ s: S.scn.id }); if (predict) q.set('mode', 'predict'); if (S.scn.needsFocus && S.focus >= 0) q.set('f', S.focus);
  for (const [k, v] of Object.entries(S.tweak)) q.set(k, v);
  return location.origin + location.pathname + '#explore?' + q.toString();
}
function readLink(hash) {
  const i = hash.indexOf('?'); if (i < 0) return false; const q = new URLSearchParams(hash.slice(i + 1));
  const scn = SCENARIOS.find((x) => x.id === q.get('s')); if (!scn) return false;
  S.tweak = {}; for (const k of ['rate', 'avDelay', 'vPurk', 'vMyo', 'apd', 'K']) if (q.has(k) && isFinite(+q.get(k))) S.tweak[k] = +q.get(k);
  if (q.has('f') && Number.isInteger(+q.get('f')) && +q.get('f') >= 0 && +q.get('f') < geo.N && geo.type[+q.get('f')] <= 2) S.focus = +q.get('f');
  S.scn = scn; if (q.get('mode') === 'predict') setPredict(true); return true;
}
function showPrediction(t) { let p = $('#myPred'); if (!t) { if (p) p.remove(); return; } if (!p) { p = document.createElement('div'); p.id = 'myPred'; p.className = 'mypred'; $('#measures').after(p); } p.textContent = 'Your prediction: ' + t; }
// "predict the ECG" exercise: the heart and what was changed stay visible, every ECG view is blurred until the student reveals it
function setPredict(on) {
  document.body.classList.toggle('predict', on); let b = $('#predictBar');
  if (on && !b) {
    b = document.createElement('section'); b.id = 'predictBar'; b.className = 'card predictbar';
    b.innerHTML = '<div><div class="eyebrow">Exercise: predict the ECG</div><div class="hint">Read what was changed in this heart and watch the wave spread. Before you look: what will V1, V6 and the rhythm strip show? Write it down, then reveal.</div><textarea id="predictText" placeholder="My prediction: QRS width, V1 and V6, ST and T waves, rhythm"></textarea></div><button class="btn" id="predictShow">Show the ECG</button>';
    $('#hero').after(b); $('#predictShow').addEventListener('click', () => { const t = $('#predictText').value.trim(); setPredict(false); showPrediction(t); toast('Compare the ECG with your prediction.'); });
  }
  if (b) b.hidden = !on;
}

// ---------------------------------------------------------------- lead chips + live trace
function buildChips() {
  const el = $('#leadChips'); el.innerHTML = LEADS.map((k) => `<button class="chip" data-l="${k}">${k}</button>`).join('');
  el.addEventListener('click', (e) => { const l = e.target.dataset.l; if (!l) return;
    const i = S.live.indexOf(l); if (i >= 0) { if (S.live.length > 1) S.live.splice(i, 1); } else { S.live.push(l); if (S.live.length > 3) S.live.shift(); }
    syncChips(); heart.highlightLead(l);
    if (S.result && S.view === 'explore') draw12($('#ecg12'), S.result.leadsObj, { highlight: S.live, marks: S.result.beats.map((b) => ({ t: b.t, color: b.kind === 'ect' ? '#f04452' : b.kind === 'junc' ? '#fe9800' : '#3182f6' })) }); });
  syncChips();
}
function syncChips() { document.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', S.live.includes(c.dataset.l))); }

let last = performance.now();
function loop(now) {
  const dt = Math.min(64, now - last); last = now;
  if (S.playing && S.beat) {
    if (S.hold > 0) { S.hold -= dt; if (S.hold <= 0) S.t = -40; }
    else { S.t += dt * S.speed; if (S.t >= S.tEnd) { S.t = S.tEnd; S.hold = 900; } }
    paint();
  }
  requestAnimationFrame(loop);
}
function paint() {
  if (!S.beat) return;
  heart.setTime(S.t);
  const ref = S.ref && $('#cmp').checked && S.scn.id !== 'normal' && S.view !== 'pace' ? S.ref : null;
  drawLive($('#live'), S.beat, S.live, S.t + 40, { ghost: S.ghost, ref, label: S.ghost ? 'red = mystery beat' : ref ? 'blue dashed = healthy heart' : '' });
  $('#scrub').value = Math.max(0, S.t); $('#time').textContent = Math.round(Math.max(0, S.t)) + ' ms';
}
$('#play').addEventListener('click', () => { S.playing = !S.playing; $('#play').textContent = S.playing ? '❚❚' : '▶'; if (S.playing && S.t >= S.tEnd) S.t = -40; });
$('#scrub').addEventListener('input', (e) => { S.playing = false; $('#play').textContent = '▶'; S.t = +e.target.value; paint(); });
$('#speed').addEventListener('change', (e) => (S.speed = +e.target.value));
$('#cut').addEventListener('change', (e) => heart.setCut(e.target.checked));
$('#cmp').addEventListener('change', paint);
new ResizeObserver(() => { paint(); if (S.result && S.view === 'explore') draw12($('#ecg12'), S.result.leadsObj, { highlight: S.live }); }).observe(document.body);

// ---------------------------------------------------------------- tweak the physics
const TW = [
  ['rate', 'Sinus rate', 30, 160, 1, 'bpm'], ['avDelay', 'AV node delay', 30, 320, 5, 'ms'], ['vPurk', 'Purkinje speed', 0.4, 4, 0.1, 'm/s'],
  ['vMyo', 'Muscle speed', 0.15, 0.9, 0.05, 'm/s'], ['apd', 'Action potential length', 160, 440, 5, 'ms'], ['K', 'Potassium', 3.5, 9, 0.1, 'mmol/L'],
];
function buildTweak() {
  $('#tweak').innerHTML = TW.map(([k, n, lo, hi, st, u]) => `<div><label for="tw_${k}">${n} <span id="twv_${k}"></span></label><input type="range" id="tw_${k}" min="${lo}" max="${hi}" step="${st}"><input type="hidden" value="${u}"></div>`).join('') + '<button class="ghostbtn reset" id="twReset">Back to this scenario\'s values</button>';
  for (const [k, , , , , u] of TW) $('#tw_' + k).addEventListener('input', (e) => { S.tweak[k] = +e.target.value; $('#twv_' + k).textContent = `${e.target.value} ${u}`; debounced(); });
  $('#twReset').addEventListener('click', () => { S.tweak = {}; select(S.scn); });
  $('#tweakBtn').addEventListener('click', () => { const t = $('#tweak'); t.hidden = !t.hidden; $('#tweakBtn').textContent = t.hidden ? 'Tweak the physics' : 'Hide the sliders'; });
}
function syncTweak(cfg) { for (const [k, , , , , u] of TW) { const v = cfg[k] ?? BASE[k]; $('#tw_' + k).value = v; $('#twv_' + k).textContent = `${v} ${u}`; } }
let deb = 0; function debounced() { clearTimeout(deb); deb = setTimeout(() => select(S.scn, true), 110); }

// ---------------------------------------------------------------- picking on the heart
async function onPick(c, type) {
  if (S.view === 'pace') return paceGuess(c, type);
  if (S.view !== 'explore') return;
  if (type >= 3) { toast('That is the atria. Click the ventricles (the big lower part).'); return; }
  S.focus = c;
  if (!S.scn.needsFocus) { S.tweak = {}; await select(SCENARIOS.find((s) => s.id === 'pvc')); toast('Extra beats now start where you clicked.'); }
  else await select(S.scn);
}

// ---------------------------------------------------------------- pace mapping game
const P = { target: -1, tleads: null, guesses: [], revealed: false };
async function newPace(fixed) {
  const cand = []; for (let c = 0; c < geo.N; c++) if (geo.type[c] <= 2 && (geo.endo[c] || geo.epi[c])) cand.push(c);
  P.target = Number.isInteger(fixed) ? fixed : cand[Math.floor(Math.random() * cand.length)]; P.guesses = []; P.revealed = false; P.tleads = null;
  const r = await call('pace', { c: P.target }); P.tleads = toObj(r.leads);
  heart.setFocus(-1); heart.setFocus(-1, 2); heart.setState(null);
  S.beat = null; drawBeatGrid($('#paceEcg'), P.tleads, null);
  $('#paceScore').textContent = '-'; $('#paceMsg').textContent = 'Click the heart where you think this beat started.'; $('#guesses').innerHTML = '';
  $('#heartTitle').textContent = 'Where did the mystery beat start?'; $('#heartHint').textContent = 'Click a spot on the ventricles. Tick "Cut open" to reach the septum and the inside walls.';
  heart.setState({ vent: { t: new Float32Array(geo.N).fill(Infinity), apd: new Float32Array(geo.N), kr: new Float32Array(geo.N), amp: new Float32Array(geo.N) }, atria: null }); heart.setTime(0);
  drawLive($('#live'), P.tleads, S.live, 0, { label: 'mystery beat' }); renderMeasures({});
}
async function paceGuess(c, type) {
  if (type >= 3) { toast('Extra beats in this game start in the ventricles.'); return; }
  if (!P.tleads) return;
  const r = await call('pace', { c, target: LEADS.map((k) => P.tleads[k]) });
  const L = toObj(r.leads), pct = Math.round(r.match * 100); // mean correlation over 12 leads, -100..100
  const d = dist(c, P.target); P.guesses.push({ c, pct, d });
  heart.setFocus(c);
  drawBeatGrid($('#paceEcg'), P.tleads, L);
  S.result = { vent: { t: r.t, apd: r.apd, kr: r.kr, amp: r.amp }, atria: null, showKind: 'ect', showT0: 40, leadsObj: Object.fromEntries(LEADS.map((k) => { const a = new Float32Array(1000); a.set(L[k], 40); return [k, a]; })), cfg: {} };
  const ghost = Object.fromEntries(LEADS.map((k) => { const a = new Float32Array(1000); a.set(P.tleads[k].subarray(0, 600), 40); return [k, a]; }));
  showBeat(S.result, { title: `Guess ${P.guesses.length}: ${pct}% match${pct <= -30 ? ' (opposite shape)' : ''}`, ghost, focusText: 'Your guess, simulated. Black = your beat, red = the mystery beat.' });
  S.t = -40; S.playing = true;
  const best = Math.max(...P.guesses.map((g) => g.pct));
  $('#paceScore').textContent = best + '%';
  const sgn = (L2, k) => { let a = 0; for (let i = 0; i < 160; i++) a += L2[k][i]; return a > 0; };
  $('#paceMsg').innerHTML = pct >= 95 ? '<b style="color:#03b26c">Excellent match.</b> At this level a real pace map would point to the ablation target.' : pct >= 85 ? 'Close. Fine-tune by a centimetre or two.' : pct >= 60 ? 'Same neighbourhood? Compare V1 and the inferior leads.' : pct <= -30 ? 'Opposite shape: your beat points the other way in most leads. Try the other ventricle or the other end of the heart.' : ['V1', 'aVF', 'I'].every((k) => sgn(L, k) === sgn(P.tleads, k)) ? 'V1, aVF and I point the same way, but the shapes differ. Try moving a few centimetres along the same wall.' : 'Far off. Check whether V1 is positive (left ventricle) or negative (right).';
  const agree = ['V1', 'aVF', 'I'].map((k) => `${k} ${sgn(L, k) === sgn(P.tleads, k) ? '✓' : '✗'}`).join(' · ');
  P.guesses[P.guesses.length - 1].agree = agree;
  $('#guesses').innerHTML = P.guesses.map((g) => `<li>${g.pct}% match <span class="hint">(${g.agree})</span>${P.revealed ? ` · ${Math.round(g.d)} mm away` : ''}</li>`).join('');
}
function dist(a, b) { const p = geo.pos; return Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]); }
$('#newPace').addEventListener('click', () => newPace());
$('#paceReveal').addEventListener('click', () => { P.revealed = true; heart.setFocus(P.target, 2); $('#paceMsg').innerHTML = 'The green dot is where the mystery beat started.' + (P.guesses.length ? ` Your closest guess was ${Math.round(Math.min(...P.guesses.map((g) => g.d)))} mm away.` : ''); $('#guesses').innerHTML = P.guesses.map((g) => `<li>${g.pct}% match <span class="hint">(${g.agree})</span> · ${Math.round(g.d)} mm away</li>`).join(''); });
$('#paceHint').addEventListener('click', () => {
  const area = (k, a = 0, b = 160) => { let s = 0; for (let i = a; i < b; i++) s += P.tleads[k][i]; return s; };
  const lv = area('V1') > 0, sup = area('aVF') > 0, lat = area('I') < 0;
  $('#paceMsg').innerHTML = `Hint: V1 is ${lv ? '<b>positive</b>, so the wave travels towards the front-right chest: it probably starts in the <b>left</b> ventricle' : '<b>negative</b>, so the wave travels away from V1: it probably starts in the <b>right</b> ventricle or the septum'}. aVF is ${sup ? '<b>positive</b>: the wave travels downwards, so it starts <b>high</b>, near the valves' : '<b>negative</b>: the wave travels upwards, so it starts <b>low</b>, towards the apex or the bottom wall'}.${lat ? ' Lead I is negative: it starts on the <b>left side</b> wall and travels right.' : ''}`;
});

// ---------------------------------------------------------------- name that ECG
const Q = { cur: null, right: 0, n: 0 };
async function newQuiz() {
  const pool = SCENARIOS.filter((s) => !s.needsFocus);
  let s; do s = pool[Math.floor(Math.random() * pool.length)]; while (Q.cur && s.id === Q.cur.id);
  Q.cur = s; Q.answered = false;
  const r = await call('compute', { cfg: cfgFor(s, {}) }); r.leadsObj = toObj(r.leads); r.cfg = cfgFor(s, {}); Q.r = r;
  draw12($('#quizEcg'), r.leadsObj, {});
  const others = pool.filter((x) => x.id !== s.id).sort(() => Math.random() - 0.5).slice(0, 3);
  const opts = [s, ...others].sort(() => Math.random() - 0.5);
  $('#choices').innerHTML = opts.map((o) => `<button class="choice" data-id="${o.id}">${o.sub || o.name}</button>`).join('');
  $('#quizFeedback').innerHTML = '';
  heart.setState(null); S.beat = null; heart.setFocus(-1); heart.setFocus(-1, 2);
  $('#heartTitle').textContent = 'Mystery heart'; $('#heartHint').textContent = 'Answer below to see what is broken.';
  heart.setState({ vent: { t: new Float32Array(geo.N).fill(Infinity), apd: new Float32Array(geo.N), kr: new Float32Array(geo.N), amp: new Float32Array(geo.N) }, atria: null }); heart.setTime(0);
  drawLive($('#live'), toObj(LEADS.map(() => new Float32Array(600))), S.live, 0, {}); renderMeasures({});
}
$('#choices').addEventListener('click', (e) => {
  const b = e.target.closest('.choice'); if (!b || Q.answered) return;
  Q.answered = true; Q.n++; const ok = b.dataset.id === Q.cur.id; if (ok) Q.right++;
  document.querySelectorAll('.choice').forEach((x) => x.classList.toggle('right', x.dataset.id === Q.cur.id));
  if (!ok) b.classList.add('wrong');
  $('#quizScore').textContent = `${Q.right} / ${Q.n}`;
  $('#quizFeedback').innerHTML = `<b>${ok ? 'Right.' : 'Not quite.'} It was ${Q.cur.sub || Q.cur.name}.</b> ${Q.cur.see} <div class="row" style="margin-top:10px"><button class="btn" id="nextQ">Next ECG</button><button class="ghostbtn" id="openQ">Open it in Break the heart</button></div>`;
  S.result = Q.r; showBeat(Q.r, { title: Q.cur.name }); renderMeasures(Q.r.measures); S.t = -40; S.playing = true;
  $('#nextQ').addEventListener('click', newQuiz);
  $('#openQ').addEventListener('click', () => { S.tweak = {}; S.scn = Q.cur; go('explore'); });
});

// test hook (used by e2e/smoke.py and the demo recorder): screen position of a cell, and a direct pick
window.__wf = { S, pace: P, quiz: Q, newPace, near: (c, lo, hi) => { for (let n = 0; n < geo.N; n++) if (geo.type[n] <= 2 && (geo.endo[n] || geo.epi[n])) { const d = dist(n, c); if (d >= lo && d <= hi) return n; } return c; }, get geo() { return geo; }, get heart() { return heart; }, pickCell: (c) => onPick(c, geo.type[c]),
  screenOf: (c) => { const r = heart.renderer.domElement.getBoundingClientRect(); const v = new heart.mesh.position.constructor(geo.pos[c * 3], geo.pos[c * 3 + 1], geo.pos[c * 3 + 2]).project(heart.camera); return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height]; } };
