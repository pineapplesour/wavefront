// ECG paper drawing: the standard 12-lead layout (3 x 4, 2.5 s each, 25 mm/s, 10 mm/mV) plus a lead II rhythm strip.
export const LEADS = ['I', 'II', 'III', 'aVR', 'aVL', 'aVF', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6'];
const LAYOUT = [['I', 'aVR', 'V1', 'V4'], ['II', 'aVL', 'V2', 'V5'], ['III', 'aVF', 'V3', 'V6']];

function paper(ctx, w, h, mm) {
  ctx.fillStyle = '#fff7f7'; ctx.fillRect(0, 0, w, h);
  ctx.lineWidth = 1;
  for (let x = 0, i = 0; x <= w; x += mm, i++) { ctx.strokeStyle = i % 5 ? '#fbdada' : '#f4aeb0'; ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, h); ctx.stroke(); }
  for (let y = 0, i = 0; y <= h; y += mm, i++) { ctx.strokeStyle = i % 5 ? '#fbdada' : '#f4aeb0'; ctx.beginPath(); ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(w, Math.round(y) + 0.5); ctx.stroke(); }
}

function trace(ctx, data, i0, i1, x0, y0, pxPerMs, pxPerMv, color = '#191f28', width = 1.4) {
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineJoin = 'round'; ctx.beginPath();
  for (let i = i0; i < i1; i++) { const x = x0 + (i - i0) * pxPerMs, y = y0 - data[i] * pxPerMv; i === i0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
  ctx.stroke();
}

function calPulse(ctx, x, y, mm) { ctx.strokeStyle = '#191f28'; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + mm, y); ctx.lineTo(x + mm, y - 10 * mm); ctx.lineTo(x + 3 * mm, y - 10 * mm); ctx.lineTo(x + 3 * mm, y); ctx.lineTo(x + 4 * mm, y); ctx.stroke(); }

// leads: object name -> Float32Array (1 kHz, mV). opts.highlight: lead names to emphasise
export function draw12(canvas, leads, opts = {}) {
  const dpr = Math.min(2, window.devicePixelRatio || 1), cssW = canvas.clientWidth || 960;
  const mm = (cssW - 2) / (10 * 25 + 6); // 10 s at 25 mm/s plus calibration margin
  const rowH = 30 * mm, cssH = Math.round(rowH * 4 + 4 * mm);
  canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(cssH * dpr); canvas.style.height = cssH + 'px';
  const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  paper(ctx, cssW, cssH, mm);
  const x0 = 6 * mm, pxPerMs = (25 * mm) / 1000, pxPerMv = 10 * mm;
  ctx.font = `600 ${Math.max(11, 2.6 * mm)}px Pretendard Variable, system-ui, sans-serif`;
  for (let r = 0; r < 4; r++) {
    const yb = rowH * r + rowH * 0.62 + 2 * mm;
    calPulse(ctx, mm, yb, mm);
    if (r < 3) {
      for (let c = 0; c < 4; c++) {
        const name = LAYOUT[r][c], d = leads[name], i0 = c * 2500, i1 = Math.min(d.length, i0 + 2500);
        const hl = opts.highlight && opts.highlight.includes(name);
        trace(ctx, d, i0, i1, x0 + c * 62.5 * mm, yb, pxPerMs, pxPerMv, hl ? '#1b64da' : '#191f28', hl ? 1.8 : 1.3);
        ctx.fillStyle = hl ? '#1b64da' : '#4e5968'; ctx.fillText(name, x0 + c * 62.5 * mm + 1.2 * mm, rowH * r + 4.2 * mm);
        if (c) { ctx.strokeStyle = '#191f28'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x0 + c * 62.5 * mm, yb - 2 * mm); ctx.lineTo(x0 + c * 62.5 * mm, yb + 2 * mm); ctx.stroke(); }
      }
    } else {
      const d = leads.II; trace(ctx, d, 0, d.length, x0, yb, pxPerMs, pxPerMv, '#191f28', 1.3);
      ctx.fillStyle = '#4e5968'; ctx.fillText('II (rhythm)', x0 + 1.2 * mm, rowH * r + 4.2 * mm);
      if (opts.marks) for (const m of opts.marks) { ctx.fillStyle = m.color; ctx.beginPath(); ctx.arc(x0 + m.t * pxPerMs, rowH * r + rowH - 1.5 * mm, 2.2, 0, 7); ctx.fill(); }
    }
  }
  ctx.fillStyle = '#6b7684'; ctx.font = `500 ${Math.max(10, 2.2 * mm)}px Pretendard Variable, system-ui, sans-serif`;
  ctx.fillText('25 mm/s · 10 mm/mV · simulated', cssW - 52 * mm, cssH - 1.2 * mm);
  return { mm };
}

// A single beat, a few leads stacked, drawn up to time t (ms from the beat window start).
export function drawLive(canvas, beat, names, t, opts = {}) {
  const dpr = Math.min(2, window.devicePixelRatio || 1), cssW = canvas.clientWidth || 480, cssH = canvas.clientHeight || 300;
  canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(cssH * dpr);
  const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const len = beat[names[0]].length, pxPerMs = (cssW - 64) / len, mm = pxPerMs * 40; // 1 mm = 40 ms
  paper(ctx, cssW, cssH, mm);
  const rowH = cssH / names.length;
  let amax = 0.6; for (const n of names) { const d = beat[n]; for (let i = 0; i < d.length; i++) amax = Math.max(amax, Math.abs(d[i]), opts.ghost ? Math.abs(opts.ghost[n][i] || 0) : 0, opts.ref ? Math.abs(opts.ref[n][i] || 0) : 0); }
  const pxPerMv = Math.min(10 * mm, (rowH * 0.46) / amax);
  ctx.font = '700 13px Pretendard Variable, system-ui, sans-serif';
  names.forEach((n, r) => {
    const yb = rowH * r + rowH * 0.6, d = beat[n];
    if (opts.ref) { ctx.setLineDash([5, 4]); trace(ctx, opts.ref[n], 0, Math.min(len, opts.ref[n].length), 48, yb, pxPerMs, pxPerMv, 'rgba(49,130,246,.7)', 1.6); ctx.setLineDash([]); }
    if (opts.ghost) trace(ctx, opts.ghost[n], 0, len, 48, yb, pxPerMs, pxPerMv, 'rgba(240,68,82,.55)', 2.2);
    trace(ctx, d, 0, len, 48, yb, pxPerMs, pxPerMv, 'rgba(25,31,40,.13)', 1.2);
    const k = Math.max(1, Math.min(len, Math.round(t)));
    trace(ctx, d, 0, k, 48, yb, pxPerMs, pxPerMv, '#191f28', 2);
    if (t > 0 && t < len) { ctx.fillStyle = '#3182f6'; ctx.beginPath(); ctx.arc(48 + k * pxPerMs, yb - d[k - 1] * pxPerMv, 4.5, 0, 7); ctx.fill(); }
    ctx.fillStyle = '#333d4b'; ctx.fillText(n, 10, yb + 4);
  });
  if (opts.label) { ctx.fillStyle = '#6b7684'; ctx.font = '500 12px Pretendard Variable, system-ui, sans-serif'; ctx.fillText(opts.label, cssW - ctx.measureText(opts.label).width - 10, cssH - 8); }
  return { pxPerMs, x0: 48 };
}

// Pace-map view: 12 single-beat panels (3 x 4), the target in red and the guess in black.
export function drawBeatGrid(canvas, target, guess, ms = 500) {
  const dpr = Math.min(2, window.devicePixelRatio || 1), cssW = canvas.clientWidth || 640, cssH = canvas.clientHeight || 420;
  canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(cssH * dpr);
  const ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const pw = cssW / 4, ph = cssH / 3, pxPerMs = (pw - 16) / ms, mm = pxPerMs * 40;
  paper(ctx, cssW, cssH, mm);
  let amax = 0.5; for (const k of LEADS) for (let i = 0; i < ms; i++) amax = Math.max(amax, Math.abs(target[k][i]));
  const pxPerMv = Math.min(10 * mm, (ph * 0.46) / amax);
  ctx.font = '700 13px Pretendard Variable, system-ui, sans-serif';
  LAYOUT.forEach((row, r) => row.forEach((n, c) => {
    const x0 = c * pw + 8, yb = r * ph + ph * 0.55;
    trace(ctx, target[n], 0, ms, x0, yb, pxPerMs, pxPerMv, 'rgba(240,68,82,.8)', 2.6);
    if (guess) trace(ctx, guess[n], 0, ms, x0, yb, pxPerMs, pxPerMv, '#191f28', 1.5);
    ctx.fillStyle = '#333d4b'; ctx.fillText(n, x0 + 2, r * ph + 18);
    ctx.strokeStyle = '#e5e8eb'; ctx.lineWidth = 1; ctx.strokeRect(c * pw + 0.5, r * ph + 0.5, pw - 1, ph - 1);
  }));
}
