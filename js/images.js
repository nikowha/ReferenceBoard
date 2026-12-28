// Import d'images et cache de bitmaps à plusieurs tailles.
import * as db from './db.js';
import * as S from './store.js';

const THUMB = 512, MAX_FILE = 145e6; // limite Dropbox d'un envoi simple : 150 Mo
export const touchDevice = navigator.maxTouchPoints > 1 && !matchMedia('(any-pointer: fine) and (hover: hover)').matches || /iPad/.test(navigator.userAgent)
  || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

async function decode(blob) {
  try { return await createImageBitmap(blob); } catch {
    const img = new Image(); img.src = URL.createObjectURL(blob);
    try { await img.decode(); return canvas(img, img.naturalWidth, img.naturalHeight); } finally { URL.revokeObjectURL(img.src); }
  }
}
function canvas(bmp, w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, w, h); return c;
}
const toBlob = (c, type, q) => new Promise((ok, ko) => c.toBlob((b) => (b ? ok(b) : ko(new Error('Image trop grande'))), type, q));
const EXT = Object.fromEntries(Object.entries(S.MIME).map(([e, m]) => [m, e]));

/** Enregistre un fichier et renvoie sa fiche { h, ext, t, w, h2, size, name }. */
export async function ingest(file) {
  if (file.size > MAX_FILE) throw new Error('dépasse 145 Mo');
  const bmp = await decode(file).catch(() => { throw new Error('format non lisible sur cet appareil'); });
  try {
    let blob = file, ext = EXT[file.type];
    if (!ext) { // HEIC, TIFF, SVG… : converti pour rester lisible partout
      const svg = file.type.includes('svg');
      blob = await toBlob(canvas(bmp, bmp.width, bmp.height), svg ? 'image/png' : 'image/jpeg', 0.95);
      ext = svg ? 'png' : 'jpg';
    }
    const buf = await blob.arrayBuffer();
    const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const k = Math.min(1, THUMB / Math.max(bmp.width, bmp.height));
    const c = canvas(bmp, Math.max(1, Math.round(bmp.width * k)), Math.max(1, Math.round(bmp.height * k)));
    let th = await toBlob(c, 'image/webp', 0.82);
    // Safari n'écrit pas le WebP et rend du PNG : JPEG si la source n'a pas de transparence.
    if (th.type !== 'image/webp' && ext === 'jpg') th = await toBlob(c, 'image/jpeg', 0.82);
    const a = { h, ext, t: EXT[th.type] || 'png', w: bmp.width, h2: bmp.height, size: blob.size, name: file.name || 'image' };
    await db.putNew(a, new Blob([buf], { type: S.MIME[ext] }), th);
    return a;
  } finally { bmp.close?.(); }
}

// ---- bitmaps affichés ----------------------------------------------------------------
// Niveaux 128 et 512 px tirés de la miniature, puis 1024, 2048… tirés de la HD.
const cache = new Map(), failed = new Map(), busy = new Set();
const BUDGET = touchDevice ? 180e6 : 700e6, MAX_PIXELS = touchDevice ? 24e6 : 64e6;
let bytes = 0, frame = 0, wanted = new Map(), previous = [], onReady = () => {};
export const setOnReady = (f) => { onReady = f; };
export const loadingHd = () => [...busy].some((k) => +k.split('@')[1] > THUMB);

export function levelFor(a, px) {
  const max = Math.max(a.w, a.h2);
  if (px <= 128) return 128;
  if (px <= THUMB || max <= THUMB) return THUMB;
  const cap = max * Math.min(1, Math.sqrt(MAX_PIXELS / (a.w * a.h2)));
  let l = 1024; while (l < px && l < cap) l *= 2;
  return l;
}
/** Meilleur bitmap disponible tout de suite ; demande le bon niveau s'il manque. */
export function bitmap(a, px, allowHd) {
  const want = levelFor(a, px); let best = null;
  const levels = cache.get(a.h);
  if (levels) for (const e of levels.values())
    if (!best || (best.level < want ? e.level > best.level : e.level >= want && e.level < best.level)) best = e;
  if (best) best.used = frame;
  if (!best) ask(a, 128); // quelque chose à l'écran au plus vite
  if (best?.level !== want && (!best || best.level < want)) {
    if (want <= THUMB || allowHd) ask(a, want);
    if (want > THUMB && !levels?.has(THUMB)) ask(a, THUMB);
  }
  return best?.bmp || null;
}
function ask(a, level) {
  const k = a.h + '@' + level;
  if (!busy.has(k) && !(failed.get(k) > Date.now())) wanted.set(k, { k, a, level });
}
export const beginFrame = () => { frame++; wanted = new Map(); };
export function endFrame() { previous = [...wanted.values()].sort((x, y) => x.level - y.level); pump(); }
function pump() {
  while (busy.size < 5 && previous.length) {
    const job = previous.shift(); if (busy.has(job.k)) continue;
    busy.add(job.k);
    loadLevel(job).catch((e) => { failed.set(job.k, Date.now() + 15000); console.warn(e); })
      .finally(() => { busy.delete(job.k); onReady(); pump(); });
  }
}
export const retry = () => { failed.clear(); onReady(); };

async function loadLevel({ k, a, level }) {
  const blob = level <= THUMB ? await S.thumb(a) || await db.getFile('hd', a.h) : await S.hd(a);
  if (!blob) { failed.set(k, Date.now() + 15000); return; }
  const max = Math.max(a.w, a.h2), cap = max * Math.min(1, Math.sqrt(MAX_PIXELS / (a.w * a.h2)));
  const z = Math.min(level, cap) / max;
  const w = Math.max(1, Math.round(a.w * z)), h = Math.max(1, Math.round(a.h2 * z));
  let bmp;
  if (z >= 1) bmp = await decode(blob);
  else try { bmp = await createImageBitmap(blob, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' }); } catch {
    const full = await decode(blob); bmp = canvas(full, w, h); full.close?.(); // ancien Safari
  }
  if (!cache.has(a.h)) cache.set(a.h, new Map());
  const e = { h: a.h, level, bmp, bytes: bmp.width * bmp.height * 4, used: frame };
  cache.get(a.h).set(level, e); bytes += e.bytes;
  if (bytes > BUDGET) {
    const old = [...cache.values()].flatMap((m) => [...m.values()]).filter((x) => x.used < frame && x !== e).sort((x, y) => x.used - y.used);
    for (const x of old) {
      if (bytes < BUDGET * 0.8) break;
      x.bmp.close?.(); bytes -= x.bytes; cache.get(x.h).delete(x.level);
    }
  }
}
