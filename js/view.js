// Board infini : dessin sur canvas et gestes (souris, trackpad, doigt, stylet).
import * as G from './geom.js';
import * as S from './store.js';
import * as I from './images.js';
import { uid } from './model.js';

const cv = document.getElementById('board'), g = cv.getContext('2d');
const PAD = 14, TITLE = 26, BG = '#2b2b2c', INK = '#f2f2f0', SELECT = '#0a84ff';
const css = "600 13px system-ui, -apple-system, 'Segoe UI', sans-serif";

export const V = {
  rec: null, cam: { x: 0, y: 0, z: 1 }, sel: new Set(), group: null, edit: false, multi: false, // edit : redimensionner et tourner ; multi : mode sélection
   op: 'add', // op : 'add' ou 'remove', en mode sélection
  crop: null, // { id, box, start } pendant un recadrage
};
let W = 0, H = 0, dpr = 1, order = [], preview = null, marquee = null, raf = 0, moving = 0, spaceDown = false;
const removing = () => V.multi && V.op === 'remove';
const changed = () => { S.emit('selection'); redraw(); };

export const redraw = () => { raf ||= requestAnimationFrame(draw); };
I.setOnReady(redraw);
const items = () => V.rec?.doc.items || {};
const item = (id) => preview?.get(id) || items()[id];
export const selected = () => [...V.sel].map(item).filter(Boolean);
export const members = (gid) => Object.keys(items()).filter((id) => items()[id].g === gid);

export function openView(rec) {
  V.rec = rec; V.sel = new Set(); V.group = null; V.crop = null; V.multi = false; V.edit = false; preview = null; mode = null; pts.clear();
  refresh(); resize();
  let c; try { c = JSON.parse(localStorage.getItem('rb.cam.' + rec.id)); } catch { /* vue par défaut */ }
  if (c && [c.x, c.y, c.z].every(Number.isFinite) && c.z > 0) V.cam = c; else fit();
  changed();
}
export const closeView = () => { saveCam(); V.rec = null; };
const saveCam = () => { if (V.rec) try { localStorage.setItem('rb.cam.' + V.rec.id, JSON.stringify(V.cam)); } catch { /* sans gravité */ } };

/** À appeler quand le document change (édition, annulation, synchro). */
export function refresh() {
  if (!V.rec) return;
  order = Object.values(items()).sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1)).map((i) => i.id);
  for (const id of V.sel) if (!items()[id]) V.sel.delete(id);
  if (V.group && !V.rec.doc.groups[V.group]) V.group = null;
  if (V.crop && !items()[V.crop.id]) V.crop = null;
  changed();
}
export function resize() {
  const r = cv.getBoundingClientRect(); if (!r.width) return;
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  V.cam.x += (r.width - W) / 2 * (W ? 1 : 0); V.cam.y += (r.height - H) / 2 * (H ? 1 : 0);
  W = r.width; H = r.height; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); redraw();
}
new ResizeObserver(resize).observe(cv);

export const toWorld = (x, y) => ({ x: (x - V.cam.x) / V.cam.z, y: (y - V.cam.y) / V.cam.z });
const toScreen = (p) => ({ x: p.x * V.cam.z + V.cam.x, y: p.y * V.cam.z + V.cam.y });
export const center = () => toWorld(W / 2, H / 2);
function moved() { moving = performance.now(); clearTimeout(moved.t); moved.t = setTimeout(() => { moving = 0; saveCam(); redraw(); }, 160); redraw(); }
export function zoomAt(x, y, k) {
  const z = Math.min(64, Math.max(0.002, V.cam.z * k)), p = toWorld(x, y);
  V.cam = { z, x: x - p.x * z, y: y - p.y * z }; moved();
}
export function fit(list = Object.values(items())) {
  const b = G.bbox(list);
  if (!b) { V.cam = { x: W / 2, y: H / 2, z: 1 }; return moved(); }
  const m = Math.min(90, W * 0.1), z = Math.min(8, (W - 2 * m) / b.w, (H - 2 * m - 40) / b.h);
  V.cam = { z, x: W / 2 - (b.x + b.w / 2) * z, y: H / 2 - (b.y + b.h / 2) * z }; moved();
}

// ---- groupes -----------------------------------------------------------------------------
/** Cadre à l'écran : enveloppe des images, marge et bandeau de titre à taille fixe. */
function frame(gid) {
  const b = G.bbox(members(gid).map(item)); if (!b) return null;
  const p = toScreen(b), pad = Math.min(PAD, Math.max(3, b.w * V.cam.z * 0.05));
  return { x: p.x - pad, y: p.y - pad, w: b.w * V.cam.z + 2 * pad, h: b.h * V.cam.z + 2 * pad, pad };
}
export const luminance = (hex) => [1, 3, 5].reduce((s, k, i) => s + parseInt(hex.substr(k, 2), 16) / 255 * [0.3, 0.59, 0.11][i], 0);
let frames = [];

// ---- dessin -------------------------------------------------------------------------------
function paint(c, i, k, allowHd, ratio) {
  const { w, h } = G.size(i);
  const bmp = I.bitmap(i.a, Math.max(i.a.w, i.a.h2) * i.s * k * ratio, allowHd);
  if (i.flip) c.scale(-1, 1);
  if (bmp) {
    const { crop: r } = i;
    c.drawImage(bmp, r.x * bmp.width, r.y * bmp.height, r.w * bmp.width, r.h * bmp.height, -w * k / 2, -h * k / 2, w * k, h * k);
  } else { c.fillStyle = '#3a3a3b'; c.fillRect(-w * k / 2, -h * k / 2, w * k, h * k); }
}
function draw() {
  raf = 0; if (!V.rec || !W) return;
  const { cam } = V, settled = !moving;
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = BG; g.fillRect(0, 0, W, H);
  I.beginFrame();
  frames = Object.values(V.rec.doc.groups).map((q) => ({ ...frame(q.id), q })).filter((f) => f.w);
  for (const f of frames) {
    g.fillStyle = f.q.color + '26'; g.fillRect(f.x, f.y, f.w, f.h);
    g.strokeStyle = f.q.color; g.lineWidth = V.group === f.q.id ? 4 : 2; g.strokeRect(f.x, f.y, f.w, f.h);
  }
  const screen = { x: -cam.x / cam.z, y: -cam.y / cam.z, w: W / cam.z, h: H / cam.z };
  for (const id of order) {
    let i = item(id); if (!i || !G.overlaps(G.bbox([i]), screen)) continue;
    if (V.crop?.id === id) continue;
    const p = toScreen(i);
    g.save(); g.translate(p.x, p.y); g.rotate(i.rot);
    if (V.crop) g.globalAlpha = 0.25;
    g.imageSmoothingQuality = settled ? 'high' : 'low'; paint(g, i, cam.z, settled, dpr); g.restore();
  }
  for (const f of frames) {
    g.font = css;
    const tw = g.measureText(f.q.name).width + 20; f.tw = Math.max(Math.min(tw, Math.max(f.w, 44)), 44);
    g.fillStyle = f.q.color; g.fillRect(f.x - 1, f.y - TITLE, f.tw, TITLE);
    g.save(); g.beginPath(); g.rect(f.x, f.y - TITLE, f.tw - 6, TITLE); g.clip();
    g.fillStyle = luminance(f.q.color) > 0.55 ? '#1b1b1c' : '#fff'; g.textBaseline = 'middle';
    g.fillText(f.q.name, f.x + 9, f.y - TITLE / 2 + 0.5); g.restore();
  }
  if (V.crop) drawCrop(); else drawSelection();
  if (marquee) {
    const a = toScreen(marquee.a), b = toScreen(marquee.b);
    g.fillStyle = '#ffffff1a'; g.strokeStyle = INK; g.lineWidth = 1;
    g.fillRect(a.x, a.y, b.x - a.x, b.y - a.y); g.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
  }
  I.endFrame(); S.emit('frame');
}
const poly = (q) => { g.beginPath(); q.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.closePath(); };
function outline(q, w = 1.5, color = INK) { poly(q); g.strokeStyle = '#000a'; g.lineWidth = w + 2; g.stroke(); g.strokeStyle = color; g.lineWidth = w; g.stroke(); }
function knob(p, round) {
  g.beginPath(); round ? g.arc(p.x, p.y, 6.5, 0, 7) : g.rect(p.x - 5, p.y - 5, 10, 10);
  g.fillStyle = INK; g.fill(); g.strokeStyle = '#1b1b1c'; g.lineWidth = 1.5; g.stroke();
}
function drawSelection() {
  const s = selected(); if (!s.length) return;
  g.lineJoin = 'round';
  for (const i of s) outline(G.corners(i).map(toScreen), 4, SELECT);
  const h = handles(); if (!h) return;
  if (s.length > 1) outline(h.quad);
  if (h.rot) { g.beginPath(); g.moveTo(h.top.x, h.top.y); g.lineTo(h.rot.x, h.rot.y); g.strokeStyle = INK; g.stroke(); knob(h.rot, true); h.quad.forEach((p) => knob(p)); }
}
function handles() {
  const s = selected(); if (!s.length || !V.edit) return null; // poignées et rotation : mode édition seulement
  const b = G.bbox(s);
  const q = (s.length === 1 ? G.corners(s[0]) : [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y }, { x: b.x + b.w, y: b.y + b.h }, { x: b.x, y: b.y + b.h }]).map(toScreen);
  const top = { x: (q[0].x + q[1].x) / 2, y: (q[0].y + q[1].y) / 2 }, c = { x: (q[0].x + q[2].x) / 2, y: (q[0].y + q[2].y) / 2 };
  const d = Math.hypot(top.x - c.x, top.y - c.y) || 1, wide = Math.hypot(q[1].x - q[0].x, q[1].y - q[0].y);
  if (Math.min(d * 2, wide) < 30) return { quad: q };
  const off = V.group ? 58 : 32;
  return { quad: q, top, c, rot: { x: top.x + (top.x - c.x) / d * off, y: top.y + (top.y - c.y) / d * off } };
}

// ---- recadrage --------------------------------------------------------------------------------
export function startCrop(id) {
  const i = items()[id]; if (!i) return;
  V.sel = new Set([id]); V.group = null; V.crop = { id, box: { ...i.crop } }; changed();
}
export function endCrop(ok) {
  const c = V.crop; V.crop = null;
  const i = c && items()[c.id];
  if (ok && i && JSON.stringify(i.crop) !== JSON.stringify(c.box)) S.apply(V.rec, [['items', c.id, G.withCrop(i, c.box)]]);
  changed();
}
export function resetCrop() { V.crop.box = { ...G.FULL }; redraw(); }
const cropped = () => G.withCrop(items()[V.crop.id], V.crop.box);
const cropHandles = () => {
  const i = cropped(), { w, h } = G.size(i), out = [];
  for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, -1], [1, 0], [0, 1], [-1, 0]]) {
    const p = G.rotate(a * w / 2, b * h / 2, i.rot); out.push({ hx: a, hy: b, ...toScreen({ x: p.x + i.x, y: p.y + i.y }) });
  }
  return out;
};
function drawCrop() {
  const full = G.withCrop(items()[V.crop.id], G.FULL), c = cropped();
  for (const [i, alpha] of [[full, 0.3], [c, 1]]) {
    const p = toScreen(i); g.save(); g.translate(p.x, p.y); g.rotate(i.rot); g.globalAlpha = alpha; paint(g, i, V.cam.z, !moving, dpr); g.restore();
  }
  outline(G.corners(c).map(toScreen)); cropHandles().forEach((p) => knob(p));
}

// ---- gestes ----------------------------------------------------------------------------------------
const pts = new Map(); let mode = null, start = null, lastTap = null;
const near = (p, x, y, r) => p && Math.hypot(p.x - x, p.y - y) <= r;
const itemAt = (p) => { for (let k = order.length; k--;) if (G.contains(item(order[k]), p)) return order[k]; return null; };
function groupAt(x, y) {
  for (let k = frames.length; k--;) {
    const f = frames[k];
    if (x >= f.x - 2 && x <= f.x + f.tw && y >= f.y - TITLE && y <= f.y + 2) return f.q.id;
  }
  for (let k = frames.length; k--;) { // bordure du cadre
    const f = frames[k], e = 7, inside = x > f.x + e && x < f.x + f.w - e && y > f.y + e && y < f.y + f.h - e;
    if (!inside && x > f.x - e && x < f.x + f.w + e && y > f.y - e && y < f.y + f.h + e) return f.q.id;
  }
  return null;
}
export function select(ids, gid = null) { V.sel = new Set(ids); V.group = gid; changed(); }
const xy = (e) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

cv.addEventListener('pointerdown', (e) => {
  if (!V.rec) return;
  document.activeElement?.blur?.(); e.preventDefault();
  try { cv.setPointerCapture(e.pointerId); } catch { /* pointeur déjà relâché */ }
  const p = xy(e), touch = e.pointerType !== 'mouse';
  pts.set(e.pointerId, p);
  if (pts.size === 2) { preview = null; marquee = null; mode = 'pinch'; start = pinch(); return redraw(); }
  if (pts.size > 2) return;
  const w = toWorld(p.x, p.y), R = touch ? 24 : 11;
  start = { p, w, touch, cam: { ...V.cam }, add: e.shiftKey || e.ctrlKey || e.metaKey || V.multi, moved: false, id: null, gid: null };
  mode = 'tap';
  if (e.button === 1 || e.button === 2 || spaceDown) { mode = 'pan'; return; }
  if (V.crop) {
    // Le plus proche l'emporte : au doigt, les zones des poignées se recouvrent.
    const h = cropHandles().map((q) => ({ q, d: Math.hypot(q.x - p.x, q.y - p.y) })).sort((a, b) => a.d - b.d)[0];
    if (h.d <= R) start.h = h.q; else if (G.contains(cropped(), w)) start.h = { hx: 0, hy: 0 };
    mode = start.h ? 'crop' : 'pan'; start.box = V.crop.box; return;
  }
  const h = handles();
  if (h?.rot) {
    const k = h.quad.findIndex((q) => near(q, p.x, p.y, R));
    const base = new Map(selected().map((i) => [i.id, i]));
    if (near(h.rot, p.x, p.y, R)) { Object.assign(start, { base, c: toWorld(h.c.x, h.c.y) }); mode = 'rotate'; return; }
    if (k >= 0) { Object.assign(start, { base, c: toWorld(h.quad[(k + 2) % 4].x, h.quad[(k + 2) % 4].y), q: toWorld(h.quad[k].x, h.quad[k].y) }); mode = 'scale'; return; }
  }
  start.id = itemAt(w); if (!start.id) start.gid = groupAt(p.x, p.y);
});

function begin() { // premier déplacement au-delà du seuil
  const { id, gid, touch, add } = start;
  if (V.multi) { mode = 'marquee'; start.keep = new Set(V.sel); } // en mode sélection, rien ne se déplace
  else if (gid) { if (V.group !== gid) select(members(gid), gid); mode = 'move'; }
  // Au doigt, glisser sur une image non sélectionnée déplace la vue, pas l'image.
  else if (id && (V.sel.has(id) || !touch)) { if (!V.sel.has(id)) select(add ? [...V.sel, id] : [id]); mode = 'move'; }
  else if (touch) mode = 'pan';
  else { mode = 'marquee'; start.keep = add ? new Set(V.sel) : new Set(); }
  if (mode === 'move') start.base = new Map(selected().map((i) => [i.id, i]));
}
const pinch = () => { const [a, b] = [...pts.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 }; };

cv.addEventListener('pointermove', (e) => {
  if (!V.rec) return;
  const p = xy(e);
  if (!pts.has(e.pointerId)) { cursor(p); return; }
  pts.set(e.pointerId, p);
  if (mode === 'pinch') {
    if (pts.size < 2) return;
    const n = pinch(); V.cam.x += n.x - start.x; V.cam.y += n.y - start.y; zoomAt(n.x, n.y, n.d / start.d); start = n; return;
  }
  if (!mode || !start) return;
  if (!start.moved) { if (Math.hypot(p.x - start.p.x, p.y - start.p.y) < (start.touch ? 7 : 3)) return; start.moved = true; if (mode === 'tap') begin(); }
  const w = toWorld(p.x, p.y), dx = w.x - start.w.x, dy = w.y - start.w.y, each = (f) => { preview = new Map([...start.base].map(([id, i]) => [id, f(i)])); };
  if (mode === 'pan') { V.cam.x = start.cam.x + p.x - start.p.x; V.cam.y = start.cam.y + p.y - start.p.y; moved(); }
  else if (mode === 'move') each((i) => ({ ...i, x: i.x + dx, y: i.y + dy }));
  else if (mode === 'scale') {
    const c = start.c, ax = start.q.x - c.x, ay = start.q.y - c.y;
    const f = Math.max(0.02, ((start.q.x + dx - c.x) * ax + (start.q.y + dy - c.y) * ay) / (ax * ax + ay * ay));
    each((i) => ({ ...i, s: i.s * f, x: c.x + (i.x - c.x) * f, y: c.y + (i.y - c.y) * f }));
  } else if (mode === 'rotate') {
    const c = start.c, one = start.base.size === 1 ? [...start.base.values()][0].rot : 0;
    let r = Math.atan2(w.y - c.y, w.x - c.x) - Math.atan2(start.w.y - c.y, start.w.x - c.x);
    const step = e.shiftKey ? Math.PI / 12 : Math.PI / 2, to = Math.round((one + r) / step) * step;
    if (e.shiftKey || Math.abs(one + r - to) < 0.035) r = to - one; // aimanté aux angles droits
    each((i) => turned(i, r, c));
  } else if (mode === 'marquee') {
    marquee = { a: start.w, b: w };
    const b = { x: Math.min(w.x, start.w.x), y: Math.min(w.y, start.w.y), w: Math.abs(dx), h: Math.abs(dy) };
    const hit = order.filter((id) => G.overlaps(G.bbox([items()[id]]), b));
    if (removing()) { const out = new Set(hit); select([...start.keep].filter((id) => !out.has(id))); }
    else select([...start.keep, ...hit]);
  } else if (mode === 'crop') {
    const i = items()[V.crop.id], d = G.rotate(dx, dy, -i.rot);
    V.crop.box = G.dragCrop(start.box, start.h.hx, start.h.hy, d.x / (i.a.w * i.s), d.y / (i.a.h2 * i.s), i.flip);
  }
  redraw();
});

function up(e) {
  if (!pts.delete(e.pointerId)) return;
  if (mode === 'pinch') { if (!pts.size) mode = null; return; }
  if (pts.size) return;
  const m = mode, s = start, done = preview; mode = null; start = null; marquee = null; preview = null;
  if (e.type === 'pointercancel') return redraw();
  if (done) S.apply(V.rec, [...done].map(([id, i]) => ['items', id, i]));
  else if (m === 'tap' && !s.moved) tap(s);
  redraw();
}
cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);

function tap({ p, id, gid, add }) {
  const t = performance.now(), dbl = lastTap && t - lastTap.t < 350 && near(lastTap.p, p.x, p.y, 24) && lastTap.id === (id || gid);
  lastTap = { t, p, id: id || gid };
  if (V.multi) { // Add / Remove : l'action est explicite, pas de bascule
    const n = new Set(V.sel);
    for (const k of gid ? members(gid) : id ? [id] : []) V.op === 'remove' ? n.delete(k) : n.add(k);
    return select(n);
  }
  if (gid && add) { // ajoute ou retire tout le groupe
    const m = members(gid), n = new Set(V.sel), full = m.every((k) => n.has(k));
    for (const k of m) full ? n.delete(k) : n.add(k);
    return select(n);
  }
  if (gid) { select(members(gid), gid); if (dbl) S.emit('editgroup', gid); return; }
  if (id && dbl && !add) { select([id]); return fit([items()[id]]); }
  if (id && add) { const n = new Set(V.sel); n.has(id) ? n.delete(id) : n.add(id); return select(n); }
  if (id) return select([id]);
  if (!add) select([]);
}
function cursor(p) {
  let c = 'default'; const h = V.crop ? null : handles();
  if (spaceDown) c = 'grab';
  else if (V.crop) c = cropHandles().some((q) => near(q, p.x, p.y, 11)) ? 'crosshair' : 'move';
  else if (h?.rot && near(h.rot, p.x, p.y, 11)) c = 'grab';
  else if (h?.rot && h.quad.some((q) => near(q, p.x, p.y, 11))) c = 'nwse-resize';
  else if (!itemAt(toWorld(p.x, p.y)) && groupAt(p.x, p.y)) c = 'move';
  cv.style.cursor = c;
}
cv.addEventListener('contextmenu', (e) => e.preventDefault());

let wheelKind = null, wheelT = 0;
cv.addEventListener('wheel', (e) => {
  e.preventDefault(); if (!V.rec) return;
  const p = xy(e), t = performance.now();
  // Molette = zoom ; deux doigts sur trackpad = déplacement ; pincement = zoom (ctrlKey).
  if (t - wheelT > 200) wheelKind = e.deltaMode || (!e.deltaX && Math.abs(e.wheelDeltaY || 0) >= 120 && e.wheelDeltaY % 120 === 0) ? 'zoom' : 'pan';
  wheelT = t;
  const unit = e.deltaMode === 1 ? 33 : 1;
  if (e.ctrlKey || e.metaKey) zoomAt(p.x, p.y, Math.exp(-Math.max(-60, Math.min(60, e.deltaY * unit)) * 0.01));
  else if (wheelKind === 'zoom') zoomAt(p.x, p.y, Math.exp(-Math.max(-200, Math.min(200, e.deltaY * unit)) * 0.0018));
  else { V.cam.x -= e.deltaX; V.cam.y -= e.deltaY; moved(); }
}, { passive: false });
// Pincement au trackpad dans Safari sur Mac ; sur iPad les doigts passent par les pointeurs.
let gs = 1;
document.addEventListener('gesturestart', (e) => { e.preventDefault(); gs = e.scale; });
document.addEventListener('gesturechange', (e) => {
  e.preventDefault(); if (I.touchDevice || !V.rec) return;
  const p = xy(e); zoomAt(p.x, p.y, e.scale / gs); gs = e.scale;
});
// L'interface ne zoome jamais, ni au pincement ni avec Ctrl + molette.
document.addEventListener('gestureend', (e) => e.preventDefault());
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1 && e.cancelable) e.preventDefault(); }, { passive: false });
document.addEventListener('wheel', (e) => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
export const setSpace = (v) => { spaceDown = v; cv.style.cursor = v ? 'grab' : 'default'; };

// ---- actions ------------------------------------------------------------------------------------------
const turned = (i, r, c) => { const p = G.rotate(i.x - c.x, i.y - c.y, r); return { ...i, x: c.x + p.x, y: c.y + p.y, rot: Math.atan2(Math.sin(i.rot + r), Math.cos(i.rot + r)) }; };
const mid = (s) => { const b = G.bbox(s); return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; };
const applyAll = (f) => { const s = selected(); if (s.length) S.apply(V.rec, s.map((i) => ['items', i.id, f(i, mid(s))])); };

export const rotate90 = (dir = 1) => applyAll((i, c) => turned(i, dir * Math.PI / 2, c));
export const straighten = () => applyAll((i) => ({ ...i, rot: 0 }));
export const mirror = () => applyAll((i, c) => ({ ...i, flip: !i.flip, rot: -i.rot, x: 2 * c.x - i.x }));
export const removeSelection = () => S.apply(V.rec, [...V.sel].map((id) => ['items', id, null]));
export const raise = (front) => {
  const all = Object.values(items()).map((i) => i.z), s = selected().sort((a, b) => a.z - b.z);
  const base = front ? Math.max(...all) + 1 : Math.min(...all) - s.length;
  S.apply(V.rec, s.map((i, k) => ['items', i.id, { ...i, z: base + k }]));
};
export function duplicate() {
  const s = selected(); if (!s.length) return;
  const b = G.bbox(s), top = Math.max(...Object.values(items()).map((i) => i.z));
  const n = s.map((i, k) => ({ ...i, id: uid(), x: i.x + b.w * 0.08, y: i.y + b.h * 0.08, z: top + 1 + k }));
  S.apply(V.rec, n.map((i) => ['items', i.id, i])); select(n.map((i) => i.id));
}
export function arrange() {
  const s = selected(); if (s.length < 2) return;
  s.sort((a, b) => a.a.name.localeCompare(b.a.name, 'fr', { numeric: true }));
  S.apply(V.rec, G.pack(s, mid(s)).map((i) => ['items', i.id, i]));
}
/** Un nom déjà utilisé rejoint le groupe existant : les images se regroupent par nom. */
export function groupSelection(name, color) {
  const s = selected(); if (!s.length) return;
  const old = Object.values(V.rec.doc.groups).find((q) => q.name.toLowerCase() === name.toLowerCase());
  const q = old ? { ...old, color } : { id: uid(), name, color };
  S.apply(V.rec, [...s.map((i) => ['items', i.id, { ...i, g: q.id }]), ['groups', q.id, q]]);
  select(members(q.id), q.id);
}
/** Renommer vers un nom existant fusionne les deux groupes. */
export function editGroup(gid, name, color) {
  const other = Object.values(V.rec.doc.groups).find((q) => q.id !== gid && q.name.toLowerCase() === name.toLowerCase());
  if (other) { select(members(gid)); return groupSelection(name, color); }
  S.apply(V.rec, [['groups', gid, { ...V.rec.doc.groups[gid], name, color }]]);
}
export function ungroup() {
  const s = selected().filter((i) => i.g); if (!s.length) return;
  S.apply(V.rec, s.map((i) => ['items', i.id, { ...i, g: null }]));
  V.group = null; changed();
}
export function addImages(assets, at) {
  let z = Math.max(0, ...Object.values(items()).map((i) => i.z));
  const n = assets.map((a) => ({ id: uid(), a, x: 0, y: 0, s: 400 / a.h2, rot: 0, flip: false, crop: { ...G.FULL }, z: ++z, g: null }));
  const empty = !order.length, placed = G.pack(n, at || center());
  S.apply(V.rec, placed.map((i) => ['items', i.id, i])); select(placed.map((i) => i.id));
  if (empty) fit();
}

/** Aperçu d'un board pour la page d'accueil. */
export async function cover(c, doc) {
  const its = Object.values(doc.items).sort((a, b) => a.z - b.z), b = G.bbox(its); if (!b) return;
  const x = c.getContext('2d'), z = Math.min(c.width * 0.9 / b.w, c.height * 0.9 / b.h);
  for (const i of its.slice(-150)) {
    const t = await S.thumb(i.a).catch(() => null); if (!t) continue;
    const bmp = await createImageBitmap(t).catch(() => null); if (!bmp) continue;
    const { w, h } = G.size(i), r = i.crop;
    x.save(); x.translate((i.x - b.x - b.w / 2) * z + c.width / 2, (i.y - b.y - b.h / 2) * z + c.height / 2); x.rotate(i.rot); if (i.flip) x.scale(-1, 1);
    x.drawImage(bmp, r.x * bmp.width, r.y * bmp.height, r.w * bmp.width, r.h * bmp.height, -w * z / 2, -h * z / 2, w * z, h * z);
    x.restore(); bmp.close();
  }
}
