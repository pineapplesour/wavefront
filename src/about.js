// "How it works" page. Validation results come from tools/validate.mjs (data/validation.json), embedded at build time below.
import V from '../data/validation.js';
import X from '../data/ptbxl.js';

const NAMES = { normal: 'Healthy heart', lbbb: 'Left bundle branch block', rbbb: 'Right bundle branch block', wpw: 'WPW', antstemi: 'Anterior STEMI', infstemi: 'Inferior STEMI', oldant: 'Old anterior infarct', oldinf: 'Old inferior infarct' };

export function renderAbout() {
  const rows = V.checks.map((c) => `<tr><td>${c.scenario}</td><td>${c.claim}</td><td>${c.measured}</td><td class="${c.pass ? 'pass' : 'fail'}">${c.pass ? 'PASS' : 'FAIL'}</td></tr>`).join('');
  return `
<h2>Why I built this</h2>
<p>Students learn the ECG as a list of patterns: "LBBB looks like this, an anterior STEMI looks like that". The link between what goes wrong inside the heart and the squiggle on the paper is usually missing, and it shows: a 2020 meta-analysis of 78 studies found that before training, medical students read ECGs correctly 42% of the time and residents 56% of the time (Cook, Oh and Pusic, <i>JAMA Internal Medicine</i> 2020). As a biomedical engineering student I wanted a tool where you can <b>cause</b> the pattern yourself and watch where it comes from.</p>

<h2>What the model does</h2>
<ol>
<li><b>A voxel heart.</b> About ${V.cells.toLocaleString()} cubes of 2.5 mm: two atria, a thick left ventricle, a thin right ventricle wrapped around the septum, and a one-cell-thick Purkinje layer on the inner walls. The atria and ventricles are separated by an insulating ring, so the only way down is the AV node (or an accessory pathway, if you add one).</li>
<li><b>Activation.</b> A shortest-path (eikonal) solver spreads the wave from the sinus node through the atria (1 m/s), waits at the AV node, then runs down the bundle branches into the Purkinje layer (1.7 m/s) and through muscle (0.4 m/s). Entering the Purkinje layer from muscle costs an extra 18 ms, which is why extra beats are wide.</li>
<li><b>Action potentials.</b> Each cell gets a simple action potential. Its length depends on depth in the wall (outer layers recover first), on how late the cell fired, and on the scenario (potassium, ischaemia, drugs).</li>
<li><b>The ECG.</b> Every cell with a voltage gradient acts as a small current dipole. The potential at each electrode is the sum of all dipoles seen from that electrode in an infinite, uniform body (lead field <code>(r_e - r)/|r_e - r|³</code>). Electrodes sit at standard chest and limb positions; the 12 leads are built exactly as an ECG machine does (Einthoven, Goldberger, Wilson central terminal). Because the gradient is a linear operator, it is folded into one weight per cell and electrode, which makes a 10-second 12-lead ECG take about 0.2 s in a Web Worker.</li>
<li><b>Breaking things.</b> A block removes a bundle branch's fast entry. Ischaemia raises the resting voltage and shortens the action potential in a coronary territory (the ST shift then appears on its own). Scar removes cells completely, so they make no current. Potassium shortens and steepens repolarisation and slows conduction. Nothing is drawn from a template: every wave comes from the cells.</li>
</ol>

<h2>Does it reproduce the textbook?</h2>
<p>An automated script (<code>tools/validate.mjs</code>) runs every scenario and checks the textbook signature using only the simulated signals. Current result: <b>${V.pass} of ${V.total} checks pass</b> (run ${V.generated}). Two checks were changed after the first run because the model did not do what I first claimed: anterior STEMI does not produce reciprocal ST depression in the inferior leads, and an old anterior scar shrinks the R waves in V3-V4 instead of removing them in V2. I rewrote those claims rather than tuning the model to pass, and the gaps are listed below.</p>
<table><tr><th>Scenario</th><th>Textbook claim</th><th>Measured in the simulation</th><th></th></tr>${rows}</table>

<h2>Compared with real patients</h2>
<p>Textbook checks are criteria I wrote myself, so I also compared the simulated beats with real ECGs from <b>PTB-XL</b> (PhysioNet; Wagner et al., <i>Scientific Data</i> 2020; CC BY 4.0). For each condition, up to 40 human-validated records were reduced to a median beat, and the class template is the median of those beats. The simulated beat is compared with every class template using the mean correlation of the 12 leads from 150 ms before to 450 ms after the QRS peak. Script: <code>tools/ptbxl_compare.py</code>.</p>
<p>The honest result is mixed. Breaking the heart moves the simulated ECG <b>towards</b> the real disease in <b>${X.moves_towards} of ${Object.keys(X.classes).length - 1}</b> conditions (the broken heart correlates better with the real disease than the healthy model does). But only <b>${X.own_closest} of ${Object.keys(X.classes).length}</b> simulated conditions are closer to their own real class than to every other class, and even the healthy heart reaches only r = ${X.classes.normal.r_own.toFixed(2)} against real normal ECGs (and ${X.matrix.normal.infstemi.toFixed(2)} against real inferior STEMI, so it is no closer to normal than to that): the simulated QRS is narrower and spikier and the T waves in the limb leads are taller than in patients. The WPW records in PTB-XL mix pathway locations while the model uses one left lateral pathway, and real old anterior infarcts lose their R waves in V1-V3 where the model only shrinks them in V3-V4.</p>
<table><tr><th>Simulated</th><th>Real PTB-XL class (records)</th><th>r with own class</th><th>r of healthy model with that class</th><th>Moves towards the disease?</th><th>Closest real class</th></tr>
${Object.entries(X.classes).map(([k, c]) => `<tr><td>${NAMES[k]}</td><td>${c.label} (${c.records})</td><td>${c.r_own.toFixed(2)}</td><td>${k === 'normal' ? '-' : c.r_healthy_sim.toFixed(2)}</td><td class="${k === 'normal' ? '' : c.moves_towards ? 'pass' : 'fail'}">${k === 'normal' ? '-' : c.moves_towards ? 'yes' : 'no'}</td><td>${c.own_is_closest ? 'own class' : NAMES[c.closest] + ' (' + X.matrix[k][c.closest].toFixed(2) + ')'}</td></tr>`).join('')}</table>
<div class="ptbgrid">${Object.keys(X.classes).map((k) => `<figure><canvas class="ptb" data-k="${k}"></canvas><figcaption>${NAMES[k]}: <span style="color:#f04452">real median</span> vs <span style="color:#191f28">simulated</span> (II, V1, V6)</figcaption></figure>`).join('')}</div>

<h2>The two games</h2>
<p><b>Find the origin</b> is pace mapping. A random spot in the ventricles fires an extra beat. You click where you think it started; your guess is simulated and its 12-lead QRS is compared with the mystery beat using the mean correlation across the 12 leads, similar to the score cardiologists use when they pace the real heart before an ablation (the model has no fibre direction, so its localisation is coarser than the real thing). <b>Name that ECG</b> shows a 10-second ECG from a hidden scenario and four choices; after you answer, the heart shows you what broke.</p>

<h2>Limits (please read)</h2>
<ul>
<li>This is a teaching model, not a diagnostic tool, and it has not been tested on patients or compared with patient ECGs.</li>
<li>The heart shape is made of ellipsoids and spheres, fibres are not modelled (conduction is the same in every direction), and the body is a uniform infinite medium with no lungs or torso boundary. Amplitudes are realistic in size but not exact.</li>
<li>Amplitudes: the chest electrodes' distance from the heart is the one free amplitude setting (there is no torso); it was chosen so the healthy heart meets adult limits, which the checks above test. Even so, the Q waves of the old inferior infarct (about 1.4 mV in III) are deeper than in most patients.</li>
<li>Some features are simplified or missing: the RBBB R′ in V1 is smaller than in most patients, atrial fibrillation and re-entry (which need a real reaction-diffusion model) are not included, and in the anterior STEMI the inferior leads stay flat instead of showing reciprocal depression.</li>
<li>The rhythm strips (Wenckebach, Mobitz II, complete block, bigeminy) are built by placing simulated beats on a timeline.</li>
</ul>

<h2>Built with</h2>
<p>Plain JavaScript modules, a Web Worker for the simulation, <a href="https://threejs.org">three.js</a> (MIT) for the 3D view, canvas for the ECG paper, Pretendard font. No server, no tracking; it runs fully in the browser. The idea of computing ECGs from a cell-level source model follows the long tradition of ECG simulators such as ECGSIM (van Oosterom and Oostendorp); all code here was written for GenHacks 2026. I built it with Claude Code (Anthropic) as an AI pair programmer: it wrote most of the code from my direction, and every model choice, tuning step and check is in the repository so you can verify it.</p>
`;
}

// overlays: real class median (red) vs simulated (black), leads II, V1, V6, 100 Hz, -250..+450 ms
export function drawAbout(root) {
  for (const cv of root.querySelectorAll('canvas.ptb')) {
    const b = X.beats[cv.dataset.k], dpr = Math.min(2, devicePixelRatio || 1), w = cv.clientWidth || 260, h = 150;
    cv.width = w * dpr; cv.height = h * dpr; cv.style.height = h + 'px'; const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = '#fff7f7'; c.fillRect(0, 0, w, h);
    const leads = [1, 6, 11], cw = w / 3; let amax = 0.3;
    for (const L of leads) for (const row of [...b.sim, ...b.real]) amax = Math.max(amax, Math.abs(row[L]));
    leads.forEach((L, j) => {
      for (const [src, col, lw] of [[b.real, 'rgba(240,68,82,.85)', 2.2], [b.sim, '#191f28', 1.4]]) {
        c.strokeStyle = col; c.lineWidth = lw; c.beginPath();
        src.forEach((row, i) => { const x = j * cw + 6 + (i / (src.length - 1)) * (cw - 12), y = h * 0.55 - (row[L] / amax) * h * 0.4; i ? c.lineTo(x, y) : c.moveTo(x, y); }); c.stroke();
      }
      c.fillStyle = '#4e5968'; c.font = '700 12px Pretendard Variable, system-ui'; c.fillText(['II', 'V1', 'V6'][j], j * cw + 8, 16);
    });
  }
}
