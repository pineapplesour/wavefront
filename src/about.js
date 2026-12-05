// "How it works" page. Validation results come from tools/validate.mjs (data/validation.json), embedded at build time below.
import V from '../data/validation.js';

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

<h2>The two games</h2>
<p><b>Find the origin</b> is pace mapping. A random spot in the ventricles fires an extra beat. You click where you think it started; your guess is simulated and its 12-lead QRS is compared with the mystery beat using the mean correlation across the 12 leads, the same kind of score cardiologists use when they pace the heart before an ablation. <b>Name that ECG</b> shows a 10-second ECG from a hidden scenario and four choices; after you answer, the heart shows you what broke.</p>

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
