import {
  MAX_SIDE, normalizeImage, loadImage, drawScaled, toBlob, freeCanvas, makeCanvas,
  detectQuad, insetQuad, fullQuad, orderQuad, isConvex, renderPage, FILTERS, sizeOf,
  refineCardQuad, cardOnPaper, PAPER,
} from './imaging.js';
import { buildPdf, fitInto, idSheetLayout, A4 } from './pdf.js';

const $ = id => document.getElementById(id);
const PREVIEW_SIDE = 1400;
const THUMB_SIDE = 240;

const state = {
  pages: [],          // { id, blob, w, h, quad, rot, filter, kind, previewUrl, thumbUrl, ver }
  screen: 'home',
  mode: 'doc',        // modo de la cámara: 'doc' | 'id'
  idStep: 0,          // 0 = anverso, 1 = reverso
  current: 0,         // página visible en revisión
  stream: null,
  busy: false,
};
let uid = 0;

// ======================================================================
// Navegación (con soporte del botón «atrás» del sistema)
// ======================================================================

let afterBack = null;

function show(name) {
  if (state.screen === 'camera' && name !== 'camera') stopStream();
  document.querySelectorAll('.screen').forEach(s => { s.hidden = s.id !== name; });
  state.screen = name;
  if (name === 'home') renderResume();
  if (name === 'review') renderCarousel();
  if (name === 'organize') renderOrganize();
  document.querySelector('meta[name="theme-color"]').content =
    (name === 'camera' || name === 'crop') ? '#000000' : getComputedStyle(document.body).backgroundColor;
}

function setBase(name) {
  history.replaceState({ screen: name }, '');
  show(name);
}

function openOverlay(name) {
  history.pushState({ screen: name }, '');
  show(name);
}

function goBack(then) {
  afterBack = then || null;
  history.back();
}

window.addEventListener('popstate', e => {
  closeSheetsUI();
  const target = e.state?.screen || 'home';
  if (target !== state.screen) show(target);
  const fn = afterBack; afterBack = null;
  if (fn) fn();
});

// ======================================================================
// Páginas
// ======================================================================

function addPage(p) {
  const page = { id: ++uid, rot: 0, ver: 0, previewUrl: '', thumbUrl: '', ...p };
  state.pages.push(page);
  schedulePreview(page);
  renderStack();
  return page;
}

function revokePage(p) {
  if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
  if (p.thumbUrl) URL.revokeObjectURL(p.thumbUrl);
}

let renderQueue = Promise.resolve();
function schedulePreview(page) {
  const v = ++page.ver;
  renderQueue = renderQueue.then(async () => {
    if (!state.pages.includes(page) || page.ver !== v) return;
    const c = await renderPage(page, PREVIEW_SIDE);
    const card = page.kind === 'id';
    const pBlob = await toBlob(c, card ? 'image/png' : 'image/jpeg', 0.85);
    const t = drawScaled(c, THUMB_SIDE);
    const tBlob = await toBlob(t, card ? 'image/png' : 'image/jpeg', 0.8);
    freeCanvas(c); freeCanvas(t);
    if (page.ver !== v) return;
    revokePage(page);
    page.previewUrl = URL.createObjectURL(pBlob);
    page.thumbUrl = URL.createObjectURL(tBlob);
    page.outW = c.width; page.outH = c.height;
    updatePageViews(page);
  }).catch(err => {
    console.error(err);
    toast('No se pudo procesar una página');
  });
  updatePageViews(page);
}

// Papel de cada tarjeta: en una racha de páginas DNI seguidas, pares = anverso, impares = reverso.
function idRoles() {
  const roles = new Map();
  let run = 0;
  for (const p of state.pages) {
    if (p.kind === 'id') { roles.set(p.id, run % 2 === 0 ? 'Anverso' : 'Reverso'); run++; }
    else run = 0;
  }
  return roles;
}

function updatePageViews(page) {
  const slide = document.querySelector(`.slide[data-id="${page.id}"]`);
  if (slide) fillSlide(slide, page);
  renderStack();
  if (state.screen === 'home') renderResume();
  if (state.screen === 'organize') renderOrganize();
}

// ======================================================================
// Inicio
// ======================================================================

function renderResume() {
  const n = state.pages.length;
  $('resume').hidden = n === 0;
  if (!n) return;
  $('resume-title').textContent = `Escaneo en curso · ${n} ${n === 1 ? 'página' : 'páginas'}`;
  const box = $('resume-thumbs');
  box.replaceChildren(...state.pages.slice(0, 3).map(p => {
    const im = new Image(); im.alt = ''; if (p.thumbUrl) im.src = p.thumbUrl; return im;
  }));
}

document.querySelectorAll('[data-action]').forEach(btn => btn.addEventListener('click', () => {
  const a = btn.dataset.action;
  if (a === 'scan-doc') openCamera('doc');
  else if (a === 'scan-id') openCamera('id');
  else if (a === 'import') { pickTarget = 'gallery-home'; $('in-gallery').click(); }
}));
$('btn-resume').addEventListener('click', () => setBase('review'));
$('btn-clear').addEventListener('click', () => {
  const removed = state.pages.splice(0);
  renderResume();
  snack('Se ha borrado todo', () => { state.pages.push(...removed); renderResume(); }, () => removed.forEach(revokePage));
});

// ======================================================================
// Cámara
// ======================================================================

const video = $('video');

async function openCamera(mode) {
  setMode(mode);
  openOverlay('camera');
  renderStack();
  await startStream();
}

async function startStream() {
  $('cam-error').hidden = true;
  if (state.stream) return;
  if (!navigator.mediaDevices?.getUserMedia) { camError('unsupported'); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } },
    });
    if (state.screen !== 'camera') { stream.getTracks().forEach(t => t.stop()); return; }
    state.stream = stream;
    video.srcObject = stream;
    await video.play().catch(() => {});
  } catch (e) {
    camError(e && e.name);
  }
}

function stopStream() {
  if (state.stream) state.stream.getTracks().forEach(t => t.stop());
  state.stream = null;
  video.srcObject = null;
}

function camError(kind) {
  const msgs = {
    NotAllowedError: ['Sin permiso para la cámara', 'Activa el permiso de cámara para esta web en los ajustes del navegador, o usa la cámara del sistema.'],
    NotFoundError: ['No se encuentra ninguna cámara', 'Puedes elegir fotos de la galería.'],
    NotReadableError: ['La cámara está ocupada', 'Cierra otras apps que la estén usando y vuelve a intentarlo.'],
    unsupported: ['Este navegador no permite usar la cámara aquí', 'Usa la cámara del sistema o elige fotos de la galería.'],
  };
  const [t, m] = msgs[kind] || ['No se pudo abrir la cámara', 'Prueba con la cámara del sistema o con la galería.'];
  $('cam-error-title').textContent = t;
  $('cam-error-msg').textContent = m;
  $('cam-error').hidden = false;
}

function setMode(mode) {
  state.mode = mode;
  state.idStep = 0;
  const isId = mode === 'id';
  $('mode-doc').setAttribute('aria-selected', String(!isId));
  $('mode-id').setAttribute('aria-selected', String(isId));
  $('id-frame').hidden = !isId;
  $('doc-guide').hidden = isId;
  $('id-pill').hidden = !isId;
  updateIdPill(false);
  $('cam-hint').textContent = isId
    ? 'Evita reflejos: inclina un poco la tarjeta si brilla'
    : 'Encuadra el documento sobre un fondo oscuro';
}

function updateIdPill(animate) {
  const back = state.idStep === 1;
  $('id-pill-title').textContent = back ? 'Reverso' : 'Anverso';
  $('id-pill-sub').textContent = back ? 'Dale la vuelta a la tarjeta' : 'Coloca la cara con la foto dentro del marco';
  if (animate) {
    const pill = $('id-pill');
    pill.classList.remove('flip'); void pill.offsetWidth; pill.classList.add('flip');
  }
}

document.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));

// Rectángulo guía del DNI en coordenadas del fotograma (vídeo con object-fit: cover).
function guideQuad(frameW, frameH) {
  const vr = video.getBoundingClientRect();
  const fr = $('id-frame').getBoundingClientRect();
  const vw = video.videoWidth, vh = video.videoHeight;
  const s = Math.max(vr.width / vw, vr.height / vh);
  const ox = (vr.width - vw * s) / 2, oy = (vr.height - vh * s) / 2;
  const k = frameW / vw;
  const map = (x, y) => [
    Math.min(frameW, Math.max(0, ((x - vr.left - ox) / s) * k)),
    Math.min(frameH, Math.max(0, ((y - vr.top - oy) / s) * k)),
  ];
  return [map(fr.left, fr.top), map(fr.right, fr.top), map(fr.right, fr.bottom), map(fr.left, fr.bottom)];
}

async function capture() {
  if (state.busy || !video.videoWidth) return;
  state.busy = true;
  $('shutter').disabled = true;
  try {
    const c = drawScaled(video, MAX_SIDE);
    flash();
    if (navigator.vibrate) navigator.vibrate(30);
    const kind = state.mode === 'id' ? 'id' : 'doc';
    let quad;
    if (kind === 'id') {
      const guide = guideQuad(c.width, c.height);
      quad = refineCardQuad(c, guide) || guide;
    } else {
      quad = detectQuad(c) || insetQuad(c.width, c.height, 0.04);
    }
    flyThumb(c);
    const blob = await toBlob(c, 'image/jpeg', 0.92);
    const w = c.width, h = c.height;
    freeCanvas(c);
    addPage({ blob, w, h, quad, kind, filter: kind === 'id' ? 'original' : 'enhanced' });
    announce(`Página ${state.pages.length} capturada`);
    afterCapture(kind);
  } catch (e) {
    console.error(e);
    toast('No se pudo capturar la foto');
  } finally {
    state.busy = false;
    $('shutter').disabled = false;
  }
}

function afterCapture(kind) {
  if (kind !== 'id') return;
  if (state.idStep === 0) {
    state.idStep = 1;
    updateIdPill(true);
  } else {
    state.idStep = 0;
    setTimeout(() => finishCamera(), 350);
  }
}

function finishCamera() {
  if (state.screen !== 'camera') return;
  goBack(() => { if (state.pages.length) { state.current = state.pages.length - 1; setBase('review'); } });
}

function flash() {
  const f = $('flash');
  f.classList.remove('go'); void f.offsetWidth; f.classList.add('go');
}

function flyThumb(canvas) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const t = drawScaled(canvas, 200);
  const img = new Image();
  img.src = t.toDataURL('image/jpeg', 0.6);
  freeCanvas(t);
  img.className = 'fly';
  const w = Math.min(window.innerWidth * 0.6, 260), h = w * canvas.height / canvas.width;
  Object.assign(img.style, { left: `${(window.innerWidth - w) / 2}px`, top: `${(window.innerHeight - h) / 2}px`, width: `${w}px`, height: `${h}px` });
  document.body.appendChild(img);
  const r = $('cam-stack').getBoundingClientRect();
  requestAnimationFrame(() => requestAnimationFrame(() => {
    Object.assign(img.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, opacity: '0.4' });
  }));
  setTimeout(() => { img.remove(); const b = $('cam-stack'); b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); }, 380);
}

function renderStack() {
  const n = state.pages.length;
  const imgs = state.pages.slice(-3).map(p => {
    const im = new Image(); im.alt = ''; if (p.thumbUrl) im.src = p.thumbUrl; return im;
  });
  $('stack-imgs').replaceChildren(...imgs);
  $('stack-badge').hidden = n === 0;
  $('stack-badge').textContent = String(n);
  $('cam-stack').disabled = n === 0;
  $('cam-stack').setAttribute('aria-label', `Ver ${n} ${n === 1 ? 'página' : 'páginas'}`);
  $('cam-done').hidden = n === 0;
}

$('shutter').addEventListener('click', capture);
$('cam-close').addEventListener('click', () => goBack(() => { if (state.pages.length) setBase('review'); }));
$('cam-done').addEventListener('click', finishCamera);
$('cam-stack').addEventListener('click', finishCamera);
$('cam-native').addEventListener('click', () => { pickTarget = 'native'; $('in-native').click(); });
$('err-native').addEventListener('click', () => { pickTarget = 'native'; $('in-native').click(); });
$('err-gallery').addEventListener('click', () => { pickTarget = 'gallery-cam'; $('in-gallery').click(); });
$('err-retry').addEventListener('click', () => { stopStream(); startStream(); });

document.addEventListener('keydown', e => {
  if (state.screen === 'camera' && (e.key === ' ' || e.key === 'Enter') && e.target === document.body) { e.preventDefault(); capture(); }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopStream();
  else if (state.screen === 'camera') startStream();
});

// ======================================================================
// Importar fotos (galería o cámara del sistema)
// ======================================================================

let pickTarget = 'gallery-home';

async function importFiles(files, kind) {
  let ok = 0;
  for (const f of files) {
    if (!f.type.startsWith('image/') && !/\.(jpe?g|png|webp|heic|heif|gif|bmp)$/i.test(f.name)) continue;
    try {
      const n = await normalizeImage(f);
      const quad = detectQuad(n.canvas) || (kind === 'id' ? insetQuad(n.w, n.h, 0.08) : insetQuad(n.w, n.h, 0.02));
      freeCanvas(n.canvas);
      addPage({ blob: n.blob, w: n.w, h: n.h, quad, kind, filter: kind === 'id' ? 'original' : 'enhanced' });
      ok++;
    } catch (e) {
      console.error(e);
      toast(`No se pudo abrir «${f.name}». Prueba con JPG o PNG.`);
    }
  }
  return ok;
}

$('in-gallery').addEventListener('change', async e => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  if (pickTarget === 'gallery-cam') {
    const kind = state.mode === 'id' ? 'id' : 'doc';
    const n = await importFiles(files, kind);
    if (n) finishCamera();
    return;
  }
  toast(files.length > 1 ? `Procesando ${files.length} fotos…` : 'Procesando la foto…');
  const before = state.pages.length;
  const n = await importFiles(files, 'doc');
  if (n) { state.current = before; setBase('review'); }
});

$('in-native').addEventListener('change', async e => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  const kind = state.mode === 'id' ? 'id' : 'doc';
  const n = await importFiles(files, kind);
  if (!n) return;
  announce(`Página ${state.pages.length} añadida`);
  if (kind === 'id') afterCapture('id');
});

// ======================================================================
// Revisión
// ======================================================================

const carousel = $('carousel');

function fillSlide(slide, page) {
  const roles = idRoles();
  const tag = page.kind === 'id' ? `DNI · ${roles.get(page.id) || ''}` : '';
  const nodes = [];
  if (page.previewUrl) {
    const img = new Image();
    img.src = page.previewUrl;
    img.alt = `Página ${state.pages.indexOf(page) + 1}`;
    nodes.push(img);
  } else {
    const sp = document.createElement('div'); sp.className = 'spinner'; sp.setAttribute('aria-label', 'Procesando'); nodes.push(sp);
  }
  if (tag) { const t = document.createElement('span'); t.className = 'tag'; t.textContent = tag; nodes.push(t); }
  slide.replaceChildren(...nodes);
}

function renderCarousel() {
  if (!state.pages.length) { setBase('home'); return; }
  state.current = Math.min(Math.max(0, state.current), state.pages.length - 1);
  carousel.replaceChildren(...state.pages.map(p => {
    const s = document.createElement('div');
    s.className = 'slide'; s.dataset.id = p.id;
    fillSlide(s, p);
    return s;
  }));
  requestAnimationFrame(() => { carousel.scrollLeft = state.current * carousel.clientWidth; });
  updateCounter();
  const hasDoc = state.pages.some(p => p.kind === 'doc');
  $('btn-export').lastChild.textContent = hasDoc || state.pages.length > 1 ? 'Exportar PDF' : 'Exportar';
}

function updateCounter() {
  $('rev-counter').textContent = `${state.current + 1} / ${state.pages.length}`;
}

let scrollT;
carousel.addEventListener('scroll', () => {
  clearTimeout(scrollT);
  scrollT = setTimeout(() => {
    const i = Math.round(carousel.scrollLeft / Math.max(1, carousel.clientWidth));
    if (i !== state.current) { state.current = Math.min(i, state.pages.length - 1); updateCounter(); }
  }, 60);
});
carousel.addEventListener('keydown', e => {
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    e.preventDefault();
    state.current = Math.min(state.pages.length - 1, Math.max(0, state.current + (e.key === 'ArrowRight' ? 1 : -1)));
    carousel.scrollTo({ left: state.current * carousel.clientWidth, behavior: 'smooth' });
    updateCounter();
  }
});
window.addEventListener('resize', () => {
  if (state.screen === 'review') carousel.scrollLeft = state.current * carousel.clientWidth;
  if (state.screen === 'crop') layoutCrop();
});

const currentPage = () => state.pages[state.current];

$('rev-back').addEventListener('click', () => setBase('home'));
$('rev-organize').addEventListener('click', () => openOverlay('organize'));
$('t-rotate').addEventListener('click', () => {
  const p = currentPage(); if (!p) return;
  p.rot = (p.rot + 90) % 360;
  schedulePreview(p);
});
$('t-delete').addEventListener('click', () => {
  const p = currentPage(); if (!p) return;
  const idx = state.current;
  state.pages.splice(idx, 1);
  if (state.current >= state.pages.length) state.current = state.pages.length - 1;
  renderStack();
  if (state.pages.length) renderCarousel(); else setBase('home');
  snack('Página borrada', () => {
    state.pages.splice(Math.min(idx, state.pages.length), 0, p);
    state.current = idx;
    renderStack();
    setBase('review');
  }, () => revokePage(p));
});
$('t-add').addEventListener('click', () => {
  const last = state.pages[state.pages.length - 1];
  openCamera(last && last.kind === 'id' ? 'doc' : 'doc');
});
$('t-crop').addEventListener('click', () => { const p = currentPage(); if (p) openCrop(p); });
$('t-filter').addEventListener('click', () => { const p = currentPage(); if (p) openFilterSheet(p); });
$('btn-export').addEventListener('click', openExportSheet);

// ======================================================================
// Organizar
// ======================================================================

function renderOrganize() {
  const roles = idRoles();
  const list = $('org-list');
  list.replaceChildren(...state.pages.map((p, i) => {
    const li = document.createElement('li');
    li.className = 'org-item';
    const img = new Image(); img.alt = ''; if (p.thumbUrl) img.src = p.thumbUrl;
    const info = document.createElement('div'); info.className = 'grow';
    const strong = document.createElement('strong'); strong.textContent = `Página ${i + 1}`;
    const sub = document.createElement('span'); sub.className = 'muted';
    sub.textContent = p.kind === 'id' ? `DNI / tarjeta · ${roles.get(p.id)}` : 'Documento';
    info.append(strong, sub);
    const up = iconButton('i-up', `Mover la página ${i + 1} antes`, () => move(i, -1));
    const down = iconButton('i-down', `Mover la página ${i + 1} después`, () => move(i, 1));
    up.disabled = i === 0; down.disabled = i === state.pages.length - 1;
    li.append(img, info, up, down);
    return li;
  }));
}

function iconButton(icon, label, onClick) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'icon-btn'; b.setAttribute('aria-label', label);
  b.innerHTML = `<svg class="ico" aria-hidden="true"><use href="#${icon}"/></svg>`;
  b.addEventListener('click', onClick);
  return b;
}

function move(i, d) {
  const j = i + d;
  if (j < 0 || j >= state.pages.length) return;
  [state.pages[i], state.pages[j]] = [state.pages[j], state.pages[i]];
  state.current = j;
  renderOrganize();
  const btns = $('org-list').children[j]?.querySelectorAll('button');
  btns?.[d < 0 ? 0 : 1]?.focus();
  announce(`Página movida a la posición ${j + 1}`);
}

$('org-back').addEventListener('click', () => goBack());

// ======================================================================
// Recorte con corrección de perspectiva
// ======================================================================

const crop = { page: null, img: null, quad: null, scale: 1, ox: 0, oy: 0, active: -1 };
const cropCanvas = $('crop-canvas');
const handles = [...document.querySelectorAll('.handle')];
const loupe = $('loupe');

async function openCrop(page) {
  crop.page = page;
  crop.img = await loadImage(page.blob);
  crop.quad = page.quad.map(p => [...p]);
  openOverlay('crop');
  requestAnimationFrame(layoutCrop);
}

function layoutCrop() {
  if (!crop.img) return;
  const stage = $('crop-stage').getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cropCanvas.width = Math.round(stage.width * dpr);
  cropCanvas.height = Math.round(stage.height * dpr);
  const { w: W, h: H } = sizeOf(crop.img);
  const pad = 28;
  crop.scale = Math.min((stage.width - pad * 2) / W, (stage.height - pad * 2) / H);
  crop.ox = (stage.width - W * crop.scale) / 2;
  crop.oy = (stage.height - H * crop.scale) / 2;
  drawCrop();
}

const toScreen = ([x, y]) => [crop.ox + x * crop.scale, crop.oy + y * crop.scale];

function drawCrop() {
  const g = cropCanvas.getContext('2d');
  const dpr = cropCanvas.width / $('crop-stage').clientWidth;
  const { w: W, h: H } = sizeOf(crop.img);
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, cropCanvas.width, cropCanvas.height);
  g.drawImage(crop.img, crop.ox, crop.oy, W * crop.scale, H * crop.scale);
  const pts = crop.quad.map(toScreen);
  g.beginPath();
  g.rect(crop.ox, crop.oy, W * crop.scale, H * crop.scale);
  g.moveTo(...pts[0]); pts.slice(1).forEach(p => g.lineTo(...p)); g.closePath();
  g.fillStyle = 'rgba(0,0,0,.55)';
  g.fill('evenodd');
  g.beginPath();
  g.moveTo(...pts[0]); pts.slice(1).forEach(p => g.lineTo(...p)); g.closePath();
  g.lineWidth = 2; g.strokeStyle = '#4C8DFF'; g.stroke();
  handles.forEach((h, i) => {
    h.style.left = `${pts[i][0]}px`; h.style.top = `${pts[i][1]}px`;
    h.setAttribute('aria-valuetext', `x ${Math.round(crop.quad[i][0])}, y ${Math.round(crop.quad[i][1])}`);
  });
}

function drawLoupe(i) {
  const [hx, hy] = toScreen(crop.quad[i]);
  const stageW = $('crop-stage').clientWidth;
  const size = 96;
  let top = hy - 120 - size / 2;
  if (top < 4) top = hy + 72;
  let left = Math.min(stageW - size - 4, Math.max(4, hx - size / 2));
  loupe.style.left = `${left}px`; loupe.style.top = `${top}px`;
  loupe.hidden = false;
  const g = loupe.getContext('2d');
  const zoom = 2.5;
  const r = (size / 2) / (crop.scale * zoom); // radio en px de la imagen
  const [cx, cy] = crop.quad[i];
  g.fillStyle = '#000'; g.fillRect(0, 0, loupe.width, loupe.height);
  g.drawImage(crop.img, cx - r, cy - r, 2 * r, 2 * r, 0, 0, loupe.width, loupe.height);
  // líneas del recorte dentro de la lupa
  const k = loupe.width / (2 * r);
  const lp = p => [(p[0] - (cx - r)) * k, (p[1] - (cy - r)) * k];
  const prev = lp(crop.quad[(i + 3) % 4]), cur = lp(crop.quad[i]), next = lp(crop.quad[(i + 1) % 4]);
  g.strokeStyle = '#4C8DFF'; g.lineWidth = 3;
  g.beginPath(); g.moveTo(...prev); g.lineTo(...cur); g.lineTo(...next); g.stroke();
  g.strokeStyle = '#fff'; g.lineWidth = 2;
  const m = loupe.width / 2;
  g.beginPath(); g.moveTo(m - 14, m); g.lineTo(m + 14, m); g.moveTo(m, m - 14); g.lineTo(m, m + 14); g.stroke();
}

function moveHandle(i, sx, sy) {
  const { w: W, h: H } = sizeOf(crop.img);
  crop.quad[i] = [
    Math.min(W, Math.max(0, (sx - crop.ox) / crop.scale)),
    Math.min(H, Math.max(0, (sy - crop.oy) / crop.scale)),
  ];
  drawCrop();
}

handles.forEach((h, i) => {
  let dx = 0, dy = 0;
  h.addEventListener('pointerdown', e => {
    e.preventDefault();
    h.setPointerCapture(e.pointerId);
    const st = $('crop-stage').getBoundingClientRect();
    const [px, py] = toScreen(crop.quad[i]);
    dx = px - (e.clientX - st.left); dy = py - (e.clientY - st.top);
    crop.active = i; h.classList.add('active');
    drawLoupe(i);
  });
  h.addEventListener('pointermove', e => {
    if (crop.active !== i) return;
    const st = $('crop-stage').getBoundingClientRect();
    moveHandle(i, e.clientX - st.left + dx, e.clientY - st.top + dy);
    drawLoupe(i);
  });
  const end = () => { crop.active = -1; h.classList.remove('active'); loupe.hidden = true; };
  h.addEventListener('pointerup', end);
  h.addEventListener('pointercancel', end);
  h.addEventListener('keydown', e => {
    const step = e.shiftKey ? 10 : 1;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!d) return;
    e.preventDefault();
    const [px, py] = toScreen(crop.quad[i]);
    moveHandle(i, px + d[0], py + d[1]);
  });
  h.addEventListener('blur', () => { loupe.hidden = true; });
});

function applyCrop() {
  const q = orderQuad(crop.quad);
  if (!isConvex(q)) { toast('Las esquinas se cruzan: colócalas en las cuatro esquinas del documento'); return; }
  crop.page.quad = q;
  schedulePreview(crop.page);
  crop.img = null;
  goBack();
}

$('crop-apply').addEventListener('click', applyCrop);
$('crop-apply-top').addEventListener('click', applyCrop);
$('crop-cancel').addEventListener('click', () => { crop.img = null; goBack(); });
$('crop-full').addEventListener('click', () => { const { w, h } = sizeOf(crop.img); crop.quad = fullQuad(w, h); drawCrop(); });
$('crop-auto').addEventListener('click', () => {
  const q = detectQuad(crop.img);
  if (q) { crop.quad = q; drawCrop(); announce('Bordes detectados'); }
  else toast('No he encontrado el borde. Ajusta las esquinas a mano.');
});

// ======================================================================
// Hojas inferiores
// ======================================================================

function openSheet(id) {
  history.pushState({ screen: state.screen, sheet: id }, '');
  $('scrim').hidden = false;
  $(id).hidden = false;
  const first = $(id).querySelector('button, input');
  first?.focus({ preventScroll: true });
}
function closeSheetsUI() {
  $('scrim').hidden = true;
  document.querySelectorAll('.sheet').forEach(s => { s.hidden = true; });
}
function closeSheet() {
  if (history.state?.sheet) history.back(); else closeSheetsUI();
}
$('scrim').addEventListener('click', closeSheet);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('scrim').hidden) closeSheet(); });

// ---------- filtros ----------

let filterPage = null;
let filterThumbJob = 0;

async function openFilterSheet(page) {
  filterPage = page;
  $('filter-all').checked = false;
  const row = $('filter-row');
  row.replaceChildren(...FILTERS.map(f => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'filter-opt'; b.setAttribute('role', 'radio'); b.dataset.f = f.id;
    b.setAttribute('aria-checked', String(page.filter === f.id));
    const th = document.createElement('span'); th.className = 'fthumb';
    const sp = document.createElement('span'); sp.className = 'spinner'; th.append(sp);
    const lb = document.createElement('span'); lb.textContent = f.label;
    b.append(th, lb);
    b.addEventListener('click', () => chooseFilter(f.id));
    return b;
  }));
  openSheet('sheet-filter');
  const job = ++filterThumbJob;
  for (const f of FILTERS) {
    if (job !== filterThumbJob) return;
    try {
      const c = await renderPage({ ...page, filter: f.id }, THUMB_SIDE);
      const url = c.toDataURL('image/jpeg', 0.8);
      freeCanvas(c);
      const th = row.querySelector(`[data-f="${f.id}"] .fthumb`);
      if (th) { const im = new Image(); im.alt = ''; im.src = url; th.replaceChildren(im); }
    } catch (e) { console.error(e); }
  }
}

function chooseFilter(id) {
  const targets = $('filter-all').checked ? state.pages : [filterPage];
  targets.forEach(p => { if (p.filter !== id) { p.filter = id; schedulePreview(p); } });
  $('filter-row').querySelectorAll('.filter-opt').forEach(b => b.setAttribute('aria-checked', String(b.dataset.f === id)));
}
$('filter-all').addEventListener('change', () => {
  if ($('filter-all').checked) chooseFilter(filterPage.filter);
});
$('filter-done').addEventListener('click', closeSheet);

// ---------- exportar ----------

const ex = { format: 'pdf', size: 'a4', quality: 'high', idStyle: 'color', files: null };

function today(sep = '-') {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return sep === '/' ? `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}` : `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function watermarkText() {
  if (!$('ex-wm').checked) return '';
  const to = $('ex-wm-to').value.trim();
  return to ? `Copia para ${to} · ${today('/')}` : `Copia · ${today('/')}`;
}

function setSeg(groupId, value) {
  $(groupId).querySelectorAll('[data-v]').forEach(b => b.setAttribute('aria-checked', String(b.dataset.v === value)));
}

function refreshExportUI() {
  const hasId = state.pages.some(p => p.kind === 'id');
  const hasDoc = state.pages.some(p => p.kind === 'doc');
  $('ex-size-field').hidden = ex.format !== 'pdf' || !hasDoc;
  $('ex-id-note').hidden = !(hasId && ex.format === 'pdf');
  $('ex-idstyle-field').hidden = !hasId;
  $('wm-fields').hidden = !$('ex-wm').checked;
  $('wm-preview').textContent = $('ex-wm').checked ? `Se verá: «${watermarkText()}»` : '';
  resetExportResult();
}

function resetExportResult() {
  ex.files = null;
  $('ex-result').hidden = true;
  $('ex-progress').hidden = true;
  $('ex-go').hidden = false;
  $('ex-go').disabled = false;
}

function openExportSheet() {
  if (!state.pages.length) return;
  const allId = state.pages.every(p => p.kind === 'id');
  if (!$('ex-name').dataset.touched) $('ex-name').value = `${allId ? 'DNI' : 'Escaneo'}_${today()}`;
  refreshExportUI();
  openSheet('sheet-export');
}

for (const [group, key] of [['ex-format', 'format'], ['ex-size', 'size'], ['ex-quality', 'quality'], ['ex-idstyle', 'idStyle']]) {
  $(group).addEventListener('click', e => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    ex[key] = b.dataset.v; setSeg(group, ex[key]); refreshExportUI();
  });
}
$('ex-wm').addEventListener('change', refreshExportUI);
$('ex-wm-to').addEventListener('input', refreshExportUI);
$('ex-name').addEventListener('input', () => { $('ex-name').dataset.touched = '1'; resetExportResult(); });

function safeName(s) {
  return (s || 'Escaneo').normalize('NFC').replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().replace(/\s+/g, '_') || 'Escaneo';
}

function progress(done, total, label) {
  $('ex-progress').hidden = false;
  $('ex-bar').style.width = `${Math.round((done / total) * 100)}%`;
  $('ex-progress-text').textContent = label;
}

async function canvasToBytes(c, q) {
  const blob = await toBlob(c, 'image/jpeg', q);
  return new Uint8Array(await blob.arrayBuffer());
}

const QUALITY = {
  high: { doc: 2339, id: 1300, q: 0.85 },     // A4 a ~200 ppp · tarjeta a ~385 ppp
  medium: { doc: 1754, id: 1011, q: 0.72 },   // A4 a ~150 ppp · tarjeta a 300 ppp
};

async function exportFiles() {
  const Q = QUALITY[ex.quality];
  const wm = watermarkText();
  const name = safeName($('ex-name').value);
  const pages = [...state.pages];
  const total = pages.length;
  let done = 0;
  const render = async p => {
    progress(done, total, `Procesando página ${done + 1} de ${total}…`);
    let c = await renderPage(p, p.kind === 'id' ? Q.id : Q.doc, { watermark: wm, style: ex.idStyle });
    let pad = 0;
    if (p.kind === 'id') { const r = cardOnPaper(c, PAPER); freeCanvas(c); c = r.canvas; pad = r.pad; }
    done++;
    c.cardPad = pad;
    return c;
  };

  if (ex.format === 'jpg') {
    const files = [];
    for (let i = 0; i < pages.length; i++) {
      const c = await render(pages[i]);
      const blob = await toBlob(c, 'image/jpeg', Q.q);
      freeCanvas(c);
      files.push(new File([blob], pages.length > 1 ? `${name}-${i + 1}.jpg` : `${name}.jpg`, { type: 'image/jpeg' }));
    }
    return files;
  }

  // PDF: las tarjetas DNI seguidas se agrupan de dos en dos en una hoja A4 a tamaño real.
  const sheets = [];
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    if (p.kind === 'id') {
      const group = [p];
      if (pages[i + 1]?.kind === 'id') group.push(pages[++i]);
      const cards = [];
      for (const g of group) {
        const c = await render(g);
        const pad = c.cardPad;
        cards.push({ bytes: await canvasToBytes(c, 0.9), pxW: c.width, pxH: c.height, cw: c.width - 2 * pad, ch: c.height - 2 * pad, pad });
        freeCanvas(c);
      }
      // la tarjeta (sin el margen de papel) mide 85,6 × 53,98 mm exactos
      const places = idSheetLayout(cards.map(c => ({ pxW: c.cw, pxH: c.ch })));
      sheets.push({
        w: A4.w, h: A4.h, bg: PAPER,
        images: cards.map((c, k) => {
          const pl = places[k], sx = pl.dw / c.cw, sy = pl.dh / c.ch;
          return { bytes: c.bytes, pxW: c.pxW, pxH: c.pxH, x: pl.x - c.pad * sx, y: pl.y - c.pad * sy, dw: c.pxW * sx, dh: c.pxH * sy };
        }),
      });
    } else {
      const c = await render(p);
      const im = { bytes: await canvasToBytes(c, Q.q), pxW: c.width, pxH: c.height };
      freeCanvas(c);
      let pw, ph;
      if (ex.size === 'a4') {
        const land = im.pxW > im.pxH;
        pw = land ? A4.h : A4.w; ph = land ? A4.w : A4.h;
      } else {
        const s = A4.h / Math.max(im.pxW, im.pxH);
        pw = im.pxW * s; ph = im.pxH * s;
      }
      sheets.push({ w: pw, h: ph, images: [{ ...im, ...fitInto(im.pxW, im.pxH, pw, ph, 0) }] });
    }
  }
  progress(total, total, 'Creando PDF…');
  const pdf = buildPdf(sheets);
  return [new File([pdf], `${name}.pdf`, { type: 'application/pdf' })];
}

function fmtSize(bytes) {
  return bytes > 1e6 ? `${(bytes / 1e6).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

$('ex-go').addEventListener('click', async () => {
  $('ex-go').disabled = true;
  try {
    const files = await exportFiles();
    ex.files = files;
    const totalBytes = files.reduce((s, f) => s + f.size, 0);
    $('ex-file-name').textContent = files.length > 1 ? `${files.length} imágenes JPG` : files[0].name;
    const pagesTxt = ex.format === 'pdf' ? '' : '';
    $('ex-file-size').textContent = `${fmtSize(totalBytes)}${pagesTxt}`;
    const canShare = !!(navigator.canShare && navigator.canShare({ files }));
    $('ex-share').hidden = !canShare;
    $('ex-progress').hidden = true;
    $('ex-go').hidden = true;
    $('ex-result').hidden = false;
    (canShare ? $('ex-share') : $('ex-download')).focus();
  } catch (e) {
    console.error(e);
    $('ex-progress').hidden = true;
    $('ex-go').disabled = false;
    toast('No se pudo crear el archivo. Prueba con calidad Media.');
  }
});

$('ex-share').addEventListener('click', async () => {
  if (!ex.files) return;
  try {
    await navigator.share({ files: ex.files, title: ex.files[0].name });
  } catch (e) {
    if (e.name !== 'AbortError') { console.error(e); toast('No se pudo compartir. Usa «Guardar».'); }
  }
});

$('ex-download').addEventListener('click', () => {
  if (!ex.files) return;
  ex.files.forEach((f, i) => setTimeout(() => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(f);
    a.download = f.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }, i * 400));
});

// ======================================================================
// Avisos
// ======================================================================

let snackTimer = null, snackExpire = null;

function snack(text, undo, expire) {
  if (snackExpire) { snackExpire(); snackExpire = null; }
  clearTimeout(snackTimer);
  $('snack-text').textContent = text;
  $('snack-action').hidden = !undo;
  $('snackbar').hidden = false;
  $('snack-action').onclick = () => {
    clearTimeout(snackTimer);
    $('snackbar').hidden = true;
    snackExpire = null;
    undo?.();
  };
  snackExpire = expire || null;
  snackTimer = setTimeout(() => {
    $('snackbar').hidden = true;
    if (snackExpire) { snackExpire(); snackExpire = null; }
  }, undo ? 5000 : 3000);
}
const toast = text => snack(text);
const announce = text => { $('cam-live').textContent = ''; setTimeout(() => { $('cam-live').textContent = text; }, 30); };

// ======================================================================
// Arranque
// ======================================================================

window.addEventListener('beforeunload', e => {
  if (state.pages.length) { e.preventDefault(); e.returnValue = ''; }
});

history.replaceState({ screen: 'home' }, '');
show('home');

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW', err));
}

// Exponer para pruebas automatizadas (no afecta al uso normal)
window.__scanner = { state, addPage, exportFiles, ex, makeCanvas };
