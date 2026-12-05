// 3D view: every voxel of the model heart is a small cube coloured by its membrane voltage at the current time.
import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { apValue, H } from './sim.js';

const REST = new THREE.Color('#cfd8e3'), REST_A = new THREE.Color('#e3d9cf'), HOT = new THREE.Color('#f04452'), WARM = new THREE.Color('#ffb4a8');
const SCAR = new THREE.Color('#5b6470'), ISCH = new THREE.Color('#b7a6e6');

export class Heart3D {
  constructor(el, geo, { onPick } = {}) {
    this.el = el; this.geo = geo; this.onPick = onPick;
    const N = geo.N;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.localClippingEnabled = true;
    el.appendChild(this.renderer.domElement);
    this.scene = new THREE.Scene(); this.scene.background = new THREE.Color('#ffffff');
    this.camera = new THREE.PerspectiveCamera(34, 1, 10, 3000);
    // centre of the heart
    let cx = 0, cy = 0, cz = 0; for (let c = 0; c < N; c++) { cx += geo.pos[c * 3]; cy += geo.pos[c * 3 + 1]; cz += geo.pos[c * 3 + 2]; }
    this.center = new THREE.Vector3(cx / N, cy / N, cz / N);
    this.center.y -= 18; this.center.x += 12;
    this.viewDir = new THREE.Vector3(-60, 50, 300); this.camera.position.copy(this.center).add(this.viewDir);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.copy(this.center); this.controls.enableDamping = true; this.controls.enablePan = false;
    this.controls.minDistance = 160; this.controls.maxDistance = 600;
    this.controls.addEventListener('change', () => this.render());
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8892a0, 2.2));
    const dl = new THREE.DirectionalLight(0xffffff, 1.6); dl.position.set(-150, 220, 300); this.scene.add(dl);
    // instanced voxels
    this.clip = new THREE.Plane(new THREE.Vector3(0, 0, -1), this.center.z + 4);
    const mat = new THREE.MeshLambertMaterial({ clippingPlanes: [] });
    const box = new THREE.BoxGeometry(H * 0.96, H * 0.96, H * 0.96);
    this.mesh = new THREE.InstancedMesh(box, mat, N);
    const m4 = new THREE.Matrix4();
    for (let c = 0; c < N; c++) { m4.makeTranslation(geo.pos[c * 3], geo.pos[c * 3 + 1], geo.pos[c * 3 + 2]); this.mesh.setMatrixAt(c, m4); this.mesh.setColorAt(c, REST); }
    this.scene.add(this.mesh);
    this.color = new THREE.Color();
    // focus marker (PVC origin / guess)
    this.marker = new THREE.Mesh(new THREE.SphereGeometry(4.2, 20, 14), new THREE.MeshBasicMaterial({ color: '#3182f6' })); this.marker.visible = false; this.scene.add(this.marker);
    this.marker2 = new THREE.Mesh(new THREE.SphereGeometry(4.2, 20, 14), new THREE.MeshBasicMaterial({ color: '#03b26c' })); this.marker2.visible = false; this.scene.add(this.marker2);
    // chest electrodes
    this.labels = [];
    for (const n of ['V1', 'V2', 'V3', 'V4', 'V5', 'V6']) {
      const p = geo.electrodes[n], s = new THREE.Mesh(new THREE.SphereGeometry(3, 12, 10), new THREE.MeshBasicMaterial({ color: '#8b95a1' }));
      s.position.set(p[0], p[1], p[2]); this.scene.add(s);
      const lab = document.createElement('div'); lab.className = 'elabel'; lab.textContent = n; el.appendChild(lab); this.labels.push({ lab, v: s.position, s });
    }
    // chamber names at the centroid of each chamber's cells
    for (const [t, n] of [[1, 'LV'], [2, 'RV'], [3, 'RA'], [4, 'LA']]) {
      let x = 0, y = 0, z = 0, k = 0; for (let c = 0; c < geo.N; c++) if (geo.type[c] === t) { x += geo.pos[c * 3]; y += geo.pos[c * 3 + 1]; z += geo.pos[c * 3 + 2]; k++; }
      if (!k) continue; const lab = document.createElement('div'); lab.className = 'elabel cl'; lab.textContent = n; lab.title = { LV: 'left ventricle', RV: 'right ventricle', RA: 'right atrium', LA: 'left atrium' }[n]; el.appendChild(lab);
      this.labels.push({ lab, v: new THREE.Vector3(x / k, y / k, z / k), s: null });
    }
    this.ray = new THREE.Raycaster();
    let down = null;
    this.renderer.domElement.addEventListener('pointerdown', (e) => (down = [e.clientX, e.clientY]));
    this.renderer.domElement.addEventListener('pointerup', (e) => { if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5) this.pick(e); down = null; });
    new ResizeObserver(() => this.resize()).observe(el);
    this.state = null; this.mask = {}; this.resize();
  }

  resize() { const w = this.el.clientWidth, h = this.el.clientHeight; if (!w || !h) return; this.renderer.setSize(w, h, false); this.renderer.domElement.style.width = w + 'px'; this.renderer.domElement.style.height = h + 'px'; this.camera.aspect = w / h;
    if (!this._fitted || this._lastAspect !== this.camera.aspect) { const k = w / h < 1.15 ? Math.pow(1.15 / (w / h), 0.9) : 1; this.camera.position.copy(this.center).add(this.viewDir.clone().multiplyScalar(k)); this._fitted = true; this._lastAspect = this.camera.aspect; }
    this.camera.updateProjectionMatrix(); this.render(); }
  setCut(on) { this.mesh.material.clippingPlanes = on ? [this.clip] : []; this.mesh.material.needsUpdate = true; this.render(); }
  setFocus(c, which = 1) { const m = which === 1 ? this.marker : this.marker2; if (c == null || c < 0) { m.visible = false; } else { const p = this.geo.pos; m.position.set(p[c * 3], p[c * 3 + 1], p[c * 3 + 2]); m.visible = true; } this.render(); }
  highlightLead(name) { for (const l of this.labels) { if (!l.s) continue; const on = l.lab.textContent === name; l.lab.classList.toggle('on', on); l.s.material.color.set(on ? '#3182f6' : '#8b95a1'); } this.render(); }

  pick(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(v, this.camera);
    const hits = this.ray.intersectObject(this.mesh).filter((h) => !this.mesh.material.clippingPlanes.length || this.clip.distanceToPoint(h.point) >= 0);
    if (hits.length && this.onPick) this.onPick(hits[0].instanceId, this.geo.type[hits[0].instanceId]);
  }

  // st: { vent:{t,apd,kr,amp,off}, atria:{t,apd,kr,amp}|null, vOffset (ms: ventricular times are shifted by this), dead: mask, isch: mask }
  setState(st) { this.state = st; }
  setTime(t) {
    const st = this.state; if (!st) return;
    const { N, type } = this.geo, V = st.vent, A = st.atria, col = this.color;
    for (let c = 0; c < N; c++) {
      let f = 0, base = REST;
      if (type[c] >= 3) { base = REST_A; if (A && isFinite(A.t[c])) f = apValue(t - A.t[c], A.apd[c], A.kr[c], 105, 0) / 105; }
      else if (st.dead && st.dead[c]) { this.mesh.setColorAt(c, SCAR); continue; }
      else {
        if (st.isch && st.isch[c]) base = ISCH;
        if (isFinite(V.t[c])) f = (apValue(t - V.t[c] - (st.vOffset || 0), V.apd[c], V.kr[c], V.amp[c], 0)) / 105;
      }
      if (f <= 0.02) col.copy(base);
      else { const tau = t - (type[c] >= 3 ? A.t[c] : V.t[c] + (st.vOffset || 0)); col.copy(base).lerp(tau < 40 ? HOT : WARM, Math.min(1, f * 1.15)); }
      this.mesh.setColorAt(c, col);
    }
    this.mesh.instanceColor.needsUpdate = true; this.render();
  }

  render() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = 0; this.controls.update(); this.renderer.render(this.scene, this.camera);
      const w = this.el.clientWidth, h = this.el.clientHeight, v = new THREE.Vector3();
      for (const l of this.labels) { v.copy(l.v).project(this.camera); l.lab.style.transform = `translate(${((v.x + 1) / 2) * w + 6}px, ${((1 - v.y) / 2) * h - 18}px)`; }
    });
  }
}
