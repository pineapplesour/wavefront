# Wavefront: break a heart, watch the ECG change

**Live:** https://wavefront-ecg.pages.dev · **Demo video (2:44):** https://vimeo.com/1252909451 · GenHacks 2026, Healthcare & Environmental track

Wavefront is a 3D heart you can break in the browser. Block a bundle branch, starve a wall of oxygen, add an extra wire or move an extra beat, and a physics model computes the 12-lead ECG you would record. Every beat on the paper is computed from about 10,000 simulated heart cells (multi-beat rhythms place those simulated beats on a rule-based timeline).

![Wavefront](docs/screenshot.png)

**For:** medical and nursing students learning the 12-lead ECG, and teachers who send a broken-heart link as an exercise.

## Why

ECGs are taught as patterns to memorise, and the link between what goes wrong inside the heart and the squiggle on the paper is usually missing. A 2020 meta-analysis of 78 studies found that before training, medical students read ECGs correctly 42% of the time and residents 56% of the time (Cook DA, Oh S, Pusic MV. *JAMA Intern Med.* 2020;180(11):1461-1471). Wavefront lets a learner **cause** a pattern and see where it comes from.

## What you can do

- **Break the heart**: 16 scenarios in four groups (conduction: AV blocks, bundle branch blocks, WPW; muscle: anterior, inferior and lateral STEMI, old infarct scars; ions: hyperkalaemia with a potassium slider, long QT; extra beats: click anywhere on the ventricles to start a PVC there). Watch the wave spread in slow motion while the ECG is drawn at the same moment, and read what was changed and what was measured.
- **Find the origin** (pace mapping): a mystery extra beat starts somewhere. Click where you think it started; your guess is simulated and its 12-lead QRS is compared with the mystery beat (mean correlation across 12 leads), the way electrophysiologists pace-map before an ablation.
- **Name that ECG**: a 10-second ECG from a hidden scenario, four choices, then the heart shows you why.
- **Compare with healthy**: the healthy beat is overlaid (blue dashed) on the live trace.
- **Share a broken heart**: copy a link to the exact heart (scenario, extra-beat origin, sliders), e.g. `#explore?s=hyperk&K=8.2`. Add `&mode=predict` (or use the second share button) for a "predict the ECG" exercise: the ECG stays blurred until the student reveals it.
- **Tweak the physics**: heart rate, AV delay, Purkinje and muscle conduction speed, action potential length, potassium.

## How it works

1. **Voxel heart** (`src/sim.js`): 2.5 mm voxels; ellipsoidal left and right ventricles, spherical-shell atria separated by an insulating AV ring, a one-cell Purkinje layer on the endocardium.
2. **Activation**: shortest-path (eikonal) solver on the 26-neighbour voxel graph. Atria 1.0 m/s, Purkinje 1.7 m/s, muscle 0.4 m/s, 95 ms AV delay, 18 ms extra delay to enter the Purkinje layer from muscle.
3. **Action potentials**: per-cell analytic action potential; duration depends on wall depth, activation time, right vs left ventricle and the scenario (potassium, ischaemia, drugs).
4. **ECG**: each cell's voltage gradient is a current dipole; electrode potential = sum over cells of `-∇Vm · (r_e - r)/|r_e - r|³` (infinite homogeneous conductor). Because the discrete gradient is linear, it is folded into one weight per cell and electrode, so a 10-second 12-lead ECG takes about 0.2 s. Leads are formed exactly as an ECG machine does (Einthoven, Goldberger, Wilson central terminal).
5. **Breaking things** (each beat is simulated; multi-beat rhythms place simulated beats on a rule-based timeline): blocked bundle branch = no fast entry on that side; ischaemia = raised resting potential (-65 mV), lower plateau, shorter action potential in a coronary territory; scar = cells removed from the source; potassium = faster, steeper repolarisation and slower conduction.

The simulation runs in a Web Worker (`src/worker.js`); the 3D view uses three.js instanced cubes (`src/heart3d.js`); the ECG paper is canvas (`src/ecg.js`).

## Validation

`tools/validate.mjs` runs every scenario and checks the textbook signature using only the simulated signals (PR, QRS width, axis, R-wave progression, ST shifts, Q waves, T-wave height, delta wave, PVC morphology by origin). **36 of 36 checks pass** (including adult amplitude limits for the healthy heart); the table with measured values is on the site's *How it works* page and in `data/validation.json`.

**Compared with real patients (PTB-XL, PhysioNet, CC BY 4.0):** `tools/ptbxl_compare.py` builds median beats from up to 40 human-validated records per condition and correlates them with the simulated beats. Breaking the heart moves the ECG towards the real disease in 5 of 7 conditions, but only 3 of 8 simulated conditions are closer to their own real class than to every other class, and the healthy heart reaches r = 0.65 against real normal ECGs (and the same 0.65 against real inferior STEMI). The model gets the direction of change right more often than the exact shape. Full table on the *How it works* page. (PTB-XL files are downloaded to a cache folder you choose; they are not in this repository.)

```bash
npm test                       # 8 tests: solver, scar, determinism, pace map + all validation checks (Node 18+)
node tools/validate.mjs        # print the validation table
python3 -m http.server 8000    # then open http://localhost:8000
npm run deploy                 # build dist/ and deploy to Cloudflare Pages
```

## Limits

Teaching model only, not a diagnostic tool; the PTB-XL comparison above is a shape check against median beats, not a clinical validation. Not yet tested with students. Idealised geometry, isotropic conduction (no fibre direction), no torso boundary or lungs. Chest electrode distance is the one free amplitude setting (set so the healthy heart meets adult limits); old inferior infarct Q waves are deeper than in most patients. RBBB's R′ in V1 is smaller than in most patients; anterior STEMI shows no reciprocal inferior ST depression; LBBB's ST-T in V6 points the right way but is small (area -2 vs QRS +61 µV·s); atrial fibrillation and re-entry are not modelled (they need a reaction-diffusion model). Rhythm strips are built by placing simulated beats on a timeline.

## Credits

Built during GenHacks 2026 (December 2026) by Hyeongbin Park, biomedical engineering student at Yonsei University. three.js (MIT) for 3D, Pretendard font (OFL). I built this with Claude Code (Anthropic) as an AI pair programmer; it wrote most of the code under my direction, and the model choices, tuning and checks are all in this repository. The general idea of computing ECGs from a cell-level source model follows earlier ECG simulators such as ECGSIM (van Oosterom and Oostendorp).

MIT License.
