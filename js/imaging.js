// Procesado de imagen 100 % local: carga, detección de bordes, perspectiva y filtros.
// Sin dependencias. Todo trabaja sobre canvas / ImageData.

export const MAX_SIDE = 3000;               // lado largo máximo que guardamos por página
export const ID_RATIO = 85.6 / 53.98;       // tarjeta ID-1 (DNI, carnet, tarjetas)

// ---------- utilidades de canvas ----------

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

export function freeCanvas(c) {
  if (c) { c.width = 0; c.height = 0; }
}

export function ctx2d(c) {
  return c.getContext('2d', { willReadFrequently: true });
}

export function toBlob(canvas, type = 'image/jpeg', quality = 0.9) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('No se pudo codificar la imagen'))), type, quality);
  });
}

// Carga un Blob/File como <img>. Los navegadores actuales aplican la orientación EXIF al dibujar.
export function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se pudo abrir la imagen')); };
    img.src = url;
  });
}

export function sizeOf(src) {
  return {
    w: src.naturalWidth || src.videoWidth || src.width,
    h: src.naturalHeight || src.videoHeight || src.height,
  };
}

// Dibuja una fuente (img, video o canvas) en un canvas limitado a maxSide.
export function drawScaled(src, maxSide = MAX_SIDE) {
  const { w, h } = sizeOf(src);
  const s = Math.min(1, maxSide / Math.max(w, h));
  const c = makeCanvas(w * s, h * s);
  const g = ctx2d(c);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

// Normaliza una foto importada: orientación EXIF aplicada, lado largo ≤ MAX_SIDE,
// recodificada a JPEG (esto elimina EXIF y GPS).
export async function normalizeImage(blob) {
  const img = await loadImage(blob);
  const c = drawScaled(img, MAX_SIDE);
  const out = { blob: await toBlob(c, 'image/jpeg', 0.92), w: c.width, h: c.height, canvas: c };
  return out;
}

// ---------- geometría ----------

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function insetQuad(w, h, f = 0.05) {
  const dx = w * f, dy = h * f;
  return [[dx, dy], [w - dx, dy], [w - dx, h - dy], [dx, h - dy]];
}

export function fullQuad(w, h) {
  return [[0, 0], [w, 0], [w, h], [0, h]];
}

export function quadArea(q) {
  let a = 0;
  for (let i = 0; i < 4; i++) {
    const [x1, y1] = q[i], [x2, y2] = q[(i + 1) % 4];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a) / 2;
}

export function isConvex(q) {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cr) < 1e-6) return false;
    const s = Math.sign(cr);
    if (sign === 0) sign = s; else if (s !== sign) return false;
  }
  return true;
}

function anglesOk(q, min = 40, max = 140) {
  for (let i = 0; i < 4; i++) {
    const p = q[(i + 3) % 4], c = q[i], n = q[(i + 1) % 4];
    const v1 = [p[0] - c[0], p[1] - c[1]], v2 = [n[0] - c[0], n[1] - c[1]];
    const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(...v1) * Math.hypot(...v2) || 1);
    const ang = Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI;
    if (ang < min || ang > max) return false;
  }
  return true;
}

// Ordena 4 puntos como: sup-izq, sup-der, inf-der, inf-izq
export function orderQuad(pts) {
  const cx = pts.reduce((s, p) => s + p[0], 0) / 4;
  const cy = pts.reduce((s, p) => s + p[1], 0) / 4;
  const sorted = [...pts].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  // empieza por el de menor x+y
  let k = 0;
  for (let i = 1; i < 4; i++) if (sorted[i][0] + sorted[i][1] < sorted[k][0] + sorted[k][1]) k = i;
  return [0, 1, 2, 3].map(i => sorted[(k + i) % 4]);
}

// Tamaño de salida del recorte
export function outputSize(quad, kind, maxSide) {
  const [tl, tr, br, bl] = quad;
  let w = Math.max(dist(tl, tr), dist(bl, br));
  let h = Math.max(dist(tl, bl), dist(tr, br));
  if (kind === 'id') {
    // proporción fija ID-1; orientación según el recorte
    const long = Math.max(w, h);
    if (w >= h) { w = long; h = long / ID_RATIO; } else { h = long; w = long / ID_RATIO; }
  }
  const s = Math.min(1, maxSide / Math.max(w, h));
  return { w: Math.max(8, Math.round(w * s)), h: Math.max(8, Math.round(h * s)) };
}

// Homografía que lleva los 4 puntos src a los 4 puntos dst (resolviendo un sistema 8x8)
export function homography(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  // eliminación gaussiana con pivoteo parcial
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    const d = A[c][c] || 1e-12;
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / d;
      if (!f) continue;
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const h = b.map((v, i) => v / A[i][i]);
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

// Corrección de perspectiva con muestreo bilineal.
export function warp(src, quad, outW, outH) {
  const sw = src.width, sh = src.height, sd = src.data;
  const out = new ImageData(outW, outH);
  const od = out.data;
  const H = homography([[0, 0], [outW, 0], [outW, outH], [0, outH]], quad);
  const [a, b, c, d, e, f, g, h] = H;
  let o = 0;
  for (let y = 0; y < outH; y++) {
    const yy = y + 0.5;
    for (let x = 0; x < outW; x++) {
      const xx = x + 0.5;
      const den = g * xx + h * yy + 1;
      let sx = (a * xx + b * yy + c) / den - 0.5;
      let sy = (d * xx + e * yy + f) / den - 0.5;
      if (sx < 0) sx = 0; else if (sx > sw - 1.001) sx = sw - 1.001;
      if (sy < 0) sy = 0; else if (sy > sh - 1.001) sy = sh - 1.001;
      const x0 = sx | 0, y0 = sy | 0;
      const fx = sx - x0, fy = sy - y0;
      const i00 = (y0 * sw + x0) << 2, i10 = i00 + 4, i01 = i00 + (sw << 2), i11 = i01 + 4;
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      od[o] = sd[i00] * w00 + sd[i10] * w10 + sd[i01] * w01 + sd[i11] * w11;
      od[o + 1] = sd[i00 + 1] * w00 + sd[i10 + 1] * w10 + sd[i01 + 1] * w01 + sd[i11 + 1] * w11;
      od[o + 2] = sd[i00 + 2] * w00 + sd[i10 + 2] * w10 + sd[i01 + 2] * w01 + sd[i11 + 2] * w11;
      od[o + 3] = 255;
      o += 4;
    }
  }
  return out;
}

// ---------- detección automática del documento ----------

function grayOf(data, n) {
  const g = new Uint8ClampedArray(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29) >> 8;
  return g;
}

function boxBlur(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Uint8ClampedArray(w * h);
  const k = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = -r; x <= r; x++) s += src[y * w + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = s / k;
      s += src[y * w + Math.min(w - 1, x + r + 1)] - src[y * w + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s / k;
      s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

function otsu(values) {
  const hist = new Float64Array(256);
  for (let i = 0; i < values.length; i++) hist[values[i]]++;
  const total = values.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, t = 128;
  for (let i = 0; i < 256; i++) {
    wB += hist[i]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sumB += i * hist[i];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; t = i; }
  }
  return t;
}

function dilate(mask, w, h) {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let dy = -1; dy <= 1 && !v; dy++) {
        const yy = y + dy; if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx; if (xx < 0 || xx >= w) continue;
          if (mask[yy * w + xx]) { v = 1; break; }
        }
      }
      out[y * w + x] = v;
    }
  }
  return out;
}

// Componente conexa más grande (4-vecinos) dentro de `mask`; devuelve sus 4 extremos.
function largestComponentQuad(mask, w, h) {
  const label = new Int32Array(w * h);
  const stack = new Int32Array(w * h);
  let best = null, bestArea = 0, cur = 0;
  for (let start = 0; start < w * h; start++) {
    if (!mask[start] || label[start]) continue;
    cur++;
    let sp = 0, area = 0;
    stack[sp++] = start; label[start] = cur;
    let tl = start, tr = start, br = start, bl = start;
    let vtl = Infinity, vtr = -Infinity, vbr = -Infinity, vbl = Infinity;
    while (sp) {
      const p = stack[--sp];
      area++;
      const x = p % w, y = (p / w) | 0;
      const s = x + y, d = x - y;
      if (s < vtl) { vtl = s; tl = p; }
      if (s > vbr) { vbr = s; br = p; }
      if (d > vtr) { vtr = d; tr = p; }
      if (d < vbl) { vbl = d; bl = p; }
      if (x > 0 && mask[p - 1] && !label[p - 1]) { label[p - 1] = cur; stack[sp++] = p - 1; }
      if (x < w - 1 && mask[p + 1] && !label[p + 1]) { label[p + 1] = cur; stack[sp++] = p + 1; }
      if (y > 0 && mask[p - w] && !label[p - w]) { label[p - w] = cur; stack[sp++] = p - w; }
      if (y < h - 1 && mask[p + w] && !label[p + w]) { label[p + w] = cur; stack[sp++] = p + w; }
    }
    if (area > bestArea) {
      bestArea = area;
      const pt = p => [(p % w) + 0.5, ((p / w) | 0) + 0.5];
      best = { quad: [pt(tl), pt(tr), pt(br), pt(bl)], area };
    }
  }
  return best;
}

function validate(cand, w, h) {
  if (!cand) return null;
  const q = cand.quad;
  const qa = quadArea(q);
  const total = w * h;
  if (qa < total * 0.15) return null;                  // demasiado pequeño
  if (qa > total * 0.985) return null;                 // es toda la imagen: no hay borde
  if (!isConvex(q) || !anglesOk(q)) return null;
  const fill = cand.area / qa;                         // ¿la mancha es realmente un cuadrilátero?
  if (fill < 0.82 || fill > 1.12) return null;
  return { quad: q, score: fill };
}

// Devuelve el cuadrilátero del documento en coordenadas de `src` o null.
export function detectQuad(src) {
  const { w: W, h: H } = sizeOf(src);
  const s = 512 / Math.max(W, H);
  const c = makeCanvas(W * s, H * s);
  const g = ctx2d(c);
  g.drawImage(src, 0, 0, c.width, c.height);
  const w = c.width, h = c.height, n = w * h;
  const data = g.getImageData(0, 0, w, h).data;
  freeCanvas(c);

  const gray = boxBlur(grayOf(data, n), w, h, 2);
  const cands = [];

  // Estrategia 1: bordes (Sobel por canal de color + Otsu) y relleno del fondo desde los bordes de la imagen.
  // Usar el color detecta bordes entre zonas de brillo parecido (p. ej. franja azul del DNI sobre mesa oscura).
  {
    const chans = [0, 1, 2].map(ch => {
      const a = new Uint8ClampedArray(n);
      for (let i = 0, j = ch; i < n; i++, j += 4) a[i] = data[j];
      return boxBlur(a, w, h, 2);
    });
    const mag = new Uint8ClampedArray(n);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        let best = 0;
        for (const gray of chans) {
          const gx = -gray[i - w - 1] - 2 * gray[i - 1] - gray[i + w - 1] + gray[i - w + 1] + 2 * gray[i + 1] + gray[i + w + 1];
          const gy = -gray[i - w - 1] - 2 * gray[i - w] - gray[i - w + 1] + gray[i + w - 1] + 2 * gray[i + w] + gray[i + w + 1];
          const m = gx * gx + gy * gy;
          if (m > best) best = m;
        }
        mag[i] = Math.min(255, Math.sqrt(best) / 4);
      }
    }
    const t = Math.max(12, otsu(mag));
    let edges = new Uint8Array(n);
    for (let i = 0; i < n; i++) edges[i] = mag[i] > t ? 1 : 0;
    edges = dilate(edges, w, h);
    // fondo = píxeles sin borde conectados con el marco de la imagen
    const bg = new Uint8Array(n);
    const stack = new Int32Array(n);
    let sp = 0;
    const push = p => { if (!edges[p] && !bg[p]) { bg[p] = 1; stack[sp++] = p; } };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (sp) {
      const p = stack[--sp], x = p % w;
      if (x > 0) push(p - 1);
      if (x < w - 1) push(p + 1);
      if (p >= w) push(p - w);
      if (p < n - w) push(p + w);
    }
    const doc = new Uint8Array(n);
    for (let i = 0; i < n; i++) doc[i] = bg[i] ? 0 : 1;
    const v = validate(largestComponentQuad(doc, w, h), w, h);
    if (v) cands.push(v);
  }

  // Estrategia 2: el papel suele ser más claro que la mesa (umbral de Otsu en gris).
  {
    const t = otsu(gray);
    const bright = new Uint8Array(n);
    for (let i = 0; i < n; i++) bright[i] = gray[i] > t ? 1 : 0;
    const v = validate(largestComponentQuad(bright, w, h), w, h);
    if (v) cands.push(v);
  }

  if (!cands.length) return null;
  cands.sort((a, b) => Math.abs(1 - a.score) - Math.abs(1 - b.score));
  // El borde detectado (dilatado) cae un par de píxeles por fuera del papel: lo metemos hacia dentro.
  const q = cands[0].quad;
  const cx = q.reduce((t, p) => t + p[0], 0) / 4, cy = q.reduce((t, p) => t + p[1], 0) / 4;
  const shrink = 3.5;
  const inner = q.map(([x, y]) => {
    const dx = cx - x, dy = cy - y, l = Math.hypot(dx, dy) || 1;
    return [x + (dx / l) * shrink, y + (dy / l) * shrink];
  });
  return inner.map(([x, y]) => [
    Math.min(W, Math.max(0, x / s)),
    Math.min(H, Math.max(0, y / s)),
  ]);
}

// ---------- filtros ----------

export const FILTERS = [
  { id: 'enhanced', label: 'Mejorado' },
  { id: 'original', label: 'Original' },
  { id: 'gray', label: 'Grises' },
  { id: 'bw', label: 'B/N' },
];

// Estima la iluminación del papel: máximo por bloques + desenfoque, a baja resolución.
function backgroundMap(lum, w, h) {
  const bs = Math.max(8, Math.round(Math.max(w, h) / 48));
  const sw = Math.ceil(w / bs), sh = Math.ceil(h / bs);
  const small = new Uint8ClampedArray(sw * sh);
  for (let by = 0; by < sh; by++) {
    for (let bx = 0; bx < sw; bx++) {
      let m = 0;
      const y1 = Math.min(h, (by + 1) * bs), x1 = Math.min(w, (bx + 1) * bs);
      for (let y = by * bs; y < y1; y += 2) {
        const row = y * w;
        for (let x = bx * bs; x < x1; x += 2) if (lum[row + x] > m) m = lum[row + x];
      }
      small[by * sw + bx] = m;
    }
  }
  const blurred = boxBlur(small, sw, sh, 2);
  return { map: blurred, sw, sh, bs };
}

function sampleBg(bg, x, y) {
  const { map, sw, sh, bs } = bg;
  let fx = x / bs - 0.5, fy = y / bs - 0.5;
  if (fx < 0) fx = 0; if (fy < 0) fy = 0;
  if (fx > sw - 1) fx = sw - 1; if (fy > sh - 1) fy = sh - 1;
  const x0 = fx | 0, y0 = fy | 0, x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1);
  const ax = fx - x0, ay = fy - y0;
  return (map[y0 * sw + x0] * (1 - ax) + map[y0 * sw + x1] * ax) * (1 - ay) +
         (map[y1 * sw + x0] * (1 - ax) + map[y1 * sw + x1] * ax) * ay;
}

function luminance(d, n) {
  const lum = new Uint8ClampedArray(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) lum[i] = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8;
  return lum;
}

// Divide por el fondo (quita sombras y amarillea menos) y estira contraste.
function normalizeLight(img) {
  const { width: w, height: h, data: d } = img;
  const n = w * h;
  const lum = luminance(d, n);
  const bg = backgroundMap(lum, w, h);
  for (let y = 0; y < h; y++) {
    // factor por fila calculado cada `step` píxeles para ir rápido
    for (let x = 0; x < w; x += 4) {
      const b = Math.max(40, sampleBg(bg, x, y));
      const k = Math.min(3, 245 / b);
      const xe = Math.min(w, x + 4);
      for (let xx = x; xx < xe; xx++) {
        const j = (y * w + xx) << 2;
        d[j] = d[j] * k; d[j + 1] = d[j + 1] * k; d[j + 2] = d[j + 2] * k;
      }
    }
  }
  return luminance(d, n);
}

function stretch(img, lum, lowPct = 0.02, highPct = 0.98, sat = 1.15) {
  const { data: d } = img;
  const n = lum.length;
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) hist[lum[i]]++;
  let acc = 0, lo = 0, hi = 255;
  for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= n * lowPct) { lo = i; break; } }
  acc = 0;
  for (let i = 255; i >= 0; i--) { acc += hist[i]; if (acc >= n * (1 - highPct)) { hi = i; break; } }
  if (hi - lo < 30) { lo = Math.max(0, hi - 30); }
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) lut[i] = ((i - lo) * 255) / (hi - lo);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const L = lum[i];
    let r = L + (d[j] - L) * sat, g = L + (d[j + 1] - L) * sat, b = L + (d[j + 2] - L) * sat;
    d[j] = lut[r < 0 ? 0 : r > 255 ? 255 : r | 0];
    d[j + 1] = lut[g < 0 ? 0 : g > 255 ? 255 : g | 0];
    d[j + 2] = lut[b < 0 ? 0 : b > 255 ? 255 : b | 0];
  }
}

// Umbral adaptativo de Bradley con imagen integral.
function bradley(img, lum, tPct = 15) {
  const { width: w, height: h, data: d } = img;
  const integral = new Uint32Array(w * h);
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += lum[y * w + x];
      integral[y * w + x] = row + (y ? integral[(y - 1) * w + x] : 0);
    }
  }
  const s2 = Math.max(8, Math.round(w / 16));
  const f = (100 - tPct) / 100;
  for (let y = 0; y < h; y++) {
    const y1 = Math.max(0, y - s2), y2 = Math.min(h - 1, y + s2);
    for (let x = 0; x < w; x++) {
      const x1 = Math.max(0, x - s2), x2 = Math.min(w - 1, x + s2);
      const count = (x2 - x1 + 1) * (y2 - y1 + 1);
      const A = (y1 > 0 && x1 > 0) ? integral[(y1 - 1) * w + x1 - 1] : 0;
      const B = y1 > 0 ? integral[(y1 - 1) * w + x2] : 0;
      const C = x1 > 0 ? integral[y2 * w + x1 - 1] : 0;
      const sum = integral[y2 * w + x2] - B - C + A;
      const i = y * w + x, j = i << 2;
      const v = lum[i] * count <= sum * f ? 0 : 255;
      d[j] = d[j + 1] = d[j + 2] = v;
    }
  }
}

export function applyFilter(img, filter) {
  const n = img.width * img.height;
  if (filter === 'original') return img;
  if (filter === 'gray') {
    const d = img.data;
    for (let j = 0; j < n * 4; j += 4) {
      const L = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8;
      d[j] = d[j + 1] = d[j + 2] = L;
    }
    return img;
  }
  const lum = normalizeLight(img);
  if (filter === 'enhanced') { stretch(img, lum); return img; }
  if (filter === 'bw') { bradley(img, lum); return img; }
  return img;
}

// ---------- marca de agua (se "quema" en los píxeles) ----------

export function drawWatermark(canvas, text) {
  if (!text) return;
  const g = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  const size = Math.max(14, Math.round(Math.min(w, h) / 14));
  g.save();
  g.translate(w / 2, h / 2);
  g.rotate(-Math.atan2(h, w) * 0.8);
  g.font = `600 ${size}px -apple-system, "Segoe UI", Roboto, Arial, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = 'rgba(40, 60, 120, 0.33)';
  const diag = Math.hypot(w, h);
  const tw = g.measureText(text).width + size * 2;
  const lh = size * 3.2;
  for (let y = -diag / 2; y <= diag / 2; y += lh) {
    const off = (Math.round(y / lh) % 2) * tw / 2;
    for (let x = -diag / 2 - tw; x <= diag / 2 + tw; x += tw) g.fillText(text, x + off, y);
  }
  g.restore();
}

// ---------- render completo de una página ----------

// ---------- acabado de tarjetas (DNI) ----------

export const CARD_RADIUS = 3.18 / 85.6;     // radio de esquina ISO ID-1 relativo al ancho
export const PAPER = [244, 243, 239];       // tono de folio real (no blanco puro)

// Punto de un cuadrilátero en coordenadas (u, v) ∈ [0,1]² (interpolación bilineal).
function quadPoint(q, u, v) {
  const [tl, tr, br, bl] = q;
  const top = [tl[0] + (tr[0] - tl[0]) * u, tl[1] + (tr[1] - tl[1]) * u];
  const bot = [bl[0] + (br[0] - bl[0]) * u, bl[1] + (br[1] - bl[1]) * u];
  return [top[0] + (bot[0] - top[0]) * v, top[1] + (bot[1] - top[1]) * v];
}

// Recorta un margen fino hacia dentro para que no asome la mesa por los bordes.
export function trimQuad(q, e = 0.012) {
  return [quadPoint(q, e, e), quadPoint(q, 1 - e, e), quadPoint(q, 1 - e, 1 - e), quadPoint(q, e, 1 - e)];
}

// Afina el recorte del DNI buscando la tarjeta real cerca del marco guía.
export function refineCardQuad(src, guide) {
  const { w: W, h: H } = sizeOf(src);
  const xs = guide.map(p => p[0]), ys = guide.map(p => p[1]);
  const gw = Math.max(...xs) - Math.min(...xs), gh = Math.max(...ys) - Math.min(...ys);
  const x0 = Math.max(0, Math.min(...xs) - gw * 0.12), y0 = Math.max(0, Math.min(...ys) - gh * 0.18);
  const x1 = Math.min(W, Math.max(...xs) + gw * 0.12), y1 = Math.min(H, Math.max(...ys) + gh * 0.18);
  const sub = makeCanvas(x1 - x0, y1 - y0);
  sub.getContext('2d').drawImage(src, x0, y0, x1 - x0, y1 - y0, 0, 0, sub.width, sub.height);
  const q = detectQuad(sub);
  freeCanvas(sub);
  if (!q) return null;
  const abs = q.map(([x, y]) => [x + x0, y + y0]);
  const ratioArea = quadArea(abs) / quadArea(guide);
  const [tl, tr, br, bl] = abs;
  const aspect = Math.max(dist(tl, tr), dist(bl, br)) / Math.max(dist(tl, bl), dist(tr, br));
  if (ratioArea < 0.55 || ratioArea > 1.35) return null;
  if (Math.abs(aspect - ID_RATIO) / ID_RATIO > 0.22) return null;
  // En una tarjeta de esquinas redondeadas el punto extremo cae dentro de la esquina real:
  // lo sacamos en diagonal (r·(√2−1)) para recuperar la esquina "virtual" del rectángulo.
  const r = Math.max(dist(tl, tr), dist(bl, br)) * CARD_RADIUS;
  const cx = abs.reduce((t, p) => t + p[0], 0) / 4, cy = abs.reduce((t, p) => t + p[1], 0) / 4;
  return abs.map(([x, y]) => {
    const dx = x - cx, dy = y - cy, l = Math.hypot(dx, dy) || 1, o = r * (Math.SQRT2 - 1);
    return [Math.min(W, Math.max(0, x + (dx / l) * o)), Math.min(H, Math.max(0, y + (dy / l) * o))];
  });
}

function roundRectPath(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

// Devuelve la tarjeta con las esquinas redondeadas (esquinas transparentes).
export function roundCard(c) {
  const out = makeCanvas(c.width, c.height);
  const g = out.getContext('2d');
  const r = Math.max(c.width, c.height) * CARD_RADIUS;
  roundRectPath(g, 0, 0, c.width, c.height, r);
  g.clip();
  g.drawImage(c, 0, 0);
  freeCanvas(c);
  return out;
}

// Coloca la tarjeta sobre papel con una sombra suave, como en un escáner de verdad.
// Devuelve el canvas y el margen añadido por lado (en píxeles) para colocarla a tamaño real.
export function cardOnPaper(card, paper = PAPER) {
  const pad = Math.round(Math.max(card.width, card.height) * 0.04);
  const c = makeCanvas(card.width + pad * 2, card.height + pad * 2);
  const g = c.getContext('2d');
  g.fillStyle = `rgb(${paper.join(',')})`;
  g.fillRect(0, 0, c.width, c.height);
  const r = Math.max(card.width, card.height) * CARD_RADIUS;
  g.save();
  g.shadowColor = 'rgba(0,0,0,0.22)';
  g.shadowBlur = pad * 0.45;
  g.shadowOffsetY = pad * 0.12;
  roundRectPath(g, pad, pad, card.width, card.height, r);
  g.fillStyle = 'rgb(200,200,200)';
  g.fill();
  g.restore();
  g.drawImage(card, pad, pad);
  // canto fino de la tarjeta
  roundRectPath(g, pad + 0.5, pad + 0.5, card.width - 1, card.height - 1, r);
  g.strokeStyle = 'rgba(0,0,0,0.12)';
  g.lineWidth = 1;
  g.stroke();
  return { canvas: c, pad };
}

// Aspecto de fotocopia: grises con algo de contraste y blancos un poco apagados.
function photocopy(img) {
  const d = img.data;
  const lut = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    const s = t * t * (3 - 2 * t);                 // curva en S suave
    lut[i] = 14 + (0.65 * s + 0.35 * t) * 226;     // negros no puros, blancos ~240
  }
  for (let j = 0; j < d.length; j += 4) {
    const L = lut[(d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8];
    d[j] = d[j + 1] = d[j + 2] = L;
  }
}

// ---------- render completo de una página ----------

// page: { blob, w, h, quad, rot, filter, kind }
// opts.style: 'color' | 'bw' (solo tarjetas) · las tarjetas salen con esquinas redondeadas (transparentes)
export async function renderPage(page, maxSide, { watermark = '', style = 'color' } = {}) {
  const img = await loadImage(page.blob);
  const { w: W, h: H } = sizeOf(img);
  const isCard = page.kind === 'id';
  const quad = isCard ? trimQuad(page.quad) : page.quad;
  const target = outputSize(quad, page.kind, maxSide);
  // Reducimos la fuente antes de corregir la perspectiva si la salida es pequeña (más rápido).
  const [tl, tr, br, bl] = quad;
  const srcLong = Math.max(dist(tl, tr), dist(bl, br), dist(tl, bl), dist(tr, br));
  const k = Math.min(1, (Math.max(target.w, target.h) * 1.25) / srcLong);
  const sc = makeCanvas(W * k, H * k);
  const sg = ctx2d(sc);
  sg.imageSmoothingQuality = 'high';
  sg.drawImage(img, 0, 0, sc.width, sc.height);
  const kx = sc.width / W, ky = sc.height / H;
  const src = sg.getImageData(0, 0, sc.width, sc.height);
  freeCanvas(sc);
  const q = quad.map(([x, y]) => [x * kx, y * ky]);
  const out = warp(src, q, target.w, target.h);
  applyFilter(out, page.filter);
  if (isCard && style === 'bw') photocopy(out);

  const rot = ((page.rot % 360) + 360) % 360;
  const swap = rot === 90 || rot === 270;
  let c = makeCanvas(swap ? out.height : out.width, swap ? out.width : out.height);
  const g = c.getContext('2d');
  if (!rot) {
    g.putImageData(out, 0, 0);
  } else {
    const tmp = makeCanvas(out.width, out.height);
    tmp.getContext('2d').putImageData(out, 0, 0);
    g.translate(c.width / 2, c.height / 2);
    g.rotate(rot * Math.PI / 180);
    g.drawImage(tmp, -out.width / 2, -out.height / 2);
    g.setTransform(1, 0, 0, 1, 0, 0);
    freeCanvas(tmp);
  }
  if (watermark) drawWatermark(c, watermark);
  if (isCard) c = roundCard(c);
  return c;
}
