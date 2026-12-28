// État local : boards en mémoire + IndexedDB, historique d'annulation, fichiers images.
import * as db from './db.js';
import * as M from './model.js';
import * as cloud from './cloud.js';

export const bus = new EventTarget();
export const emit = (type, detail) => bus.dispatchEvent(new CustomEvent(type, { detail }));
export const on = (type, fn) => bus.addEventListener(type, (e) => fn(e.detail));

// rec = { id, doc, rev, dirty, offline, pending, gone }
//   dirty : nombre de modifications pas encore envoyées
//   up : images dont le fichier est dans le dossier cloud de ce board { sha256: 1 }
//   pending : écart avec le cloud pour un board hors ligne ; gone : supprimé du cloud
export const recs = new Map();
const timers = new Map(), histories = new Map();

// Une seule fenêtre écrit : la dernière ouverte prend la main, les autres se mettent en pause.
const me = M.uid(); let lost = false;
export const claim = () => { try { localStorage.setItem('rb.owner', me); } catch { /* stockage bloqué */ } };
export function owned() {
  if (!lost) try { lost = localStorage.getItem('rb.owner') !== me; if (lost) emit('lost'); } catch { /* idem */ }
  return !lost;
}

export async function load() {
  for (const r of await db.all('boards')) { recs.set(r.id, r); M.observe(r.doc); }
}
export async function saveNow(rec) {
  clearTimeout(timers.get(rec.id)); timers.delete(rec.id);
  if (recs.has(rec.id) && owned()) await db.put('boards', rec);
}
export function save(rec) {
  clearTimeout(timers.get(rec.id));
  timers.set(rec.id, setTimeout(() => saveNow(rec).catch((e) => emit('error', e)), 250));
}
export const flush = () => Promise.all([...timers.keys()].map((id) => recs.has(id) && saveNow(recs.get(id))));

export async function createBoard(name) {
  const rec = { id: '', doc: M.newBoard(name), rev: null, dirty: 1, offline: false, pending: null, gone: false };
  rec.id = rec.doc.id; recs.set(rec.id, rec);
  await saveNow(rec); emit('edited', rec); return rec;
}
export async function dropLocal(id) {
  clearTimeout(timers.get(id)); timers.delete(id);
  recs.delete(id); histories.delete(id); await db.del('boards', id); emit('boards');
}
export async function deleteBoard(rec) {
  // Rappel gardé jusqu'à ce que le cloud soit joignable.
  // Même sans rev : un premier envoi est peut-être en cours.
  if (!rec.gone) await db.put('kv', true, 'del:' + rec.id);
  await dropLocal(rec.id); emit('edited');
}
export const setDoc = (rec, doc) => { rec.doc = doc; M.observe(doc); emit('doc', rec); };

// ---- modifications et annulation -------------------------------------------------
const hist = (rec) => { let h = histories.get(rec.id); if (!h) histories.set(rec.id, h = { undo: [], redo: [] }); return h; };
export const canUndo = (rec) => hist(rec).undo.length > 0;
export const canRedo = (rec) => hist(rec).redo.length > 0;

/** changes = [[ 'items'|'groups', id, nouvelleValeur|null ], …] */
function write(rec, changes) {
  const u = M.now(), d = rec.doc, back = [];
  const next = { ...d, items: { ...d.items }, groups: { ...d.groups }, dead: { ...d.dead } };
  for (const [kind, id, v] of changes) {
    back.unshift([kind, id, next[kind][id] || null]);
    if (v) next[kind][id] = { ...v, u };
    else { delete next[kind][id]; next.dead[id] = u - 0; }
  }
  // Un groupe vide n'a plus de cadre : il disparaît.
  const used = new Set(Object.values(next.items).map((i) => i.g));
  for (const id in next.groups) if (!used.has(id)) {
    back.unshift(['groups', id, next.groups[id]]); delete next.groups[id]; next.dead[id] = u;
  }
  rec.doc = next; touch(rec); return back;
}
function touch(rec) { rec.dirty++; save(rec); emit('doc', rec); emit('edited', rec); }

export function apply(rec, changes) {
  if (!changes.length) return;
  const h = hist(rec);
  h.undo.push(write(rec, changes)); h.redo = [];
  if (h.undo.length > 200) h.undo.shift();
  emit('history');
}
export function undo(rec, redo = false) {
  const h = hist(rec), c = (redo ? h.redo : h.undo).pop();
  if (!c) return;
  (redo ? h.undo : h.redo).push(write(rec, c)); emit('history');
}
export function rename(rec, name) {
  rec.doc = { ...rec.doc, name, nameU: M.now() }; touch(rec);
}

// ---- fichiers images ---------------------------------------------------------------
export const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', bmp: 'image/bmp' };
export const thumbFile = (a) => `${a.h}.${a.t}`;
export const hdFile = (a) => `${a.h}.${a.ext}`;
const HD_CACHE = 400e6; // HD consultées à la demande, hors boards hors ligne
const flying = new Map();
export const offlineHashes = () => {
  const s = new Set();
  for (const r of recs.values()) if (r.offline) for (const h of M.hashes(r.doc)) s.add(h);
  return s;
};

const once = (key, fn) => {
  if (!flying.has(key)) flying.set(key, fn().finally(() => flying.delete(key)));
  return flying.get(key);
};
/** Une image peut servir dans plusieurs boards : on cherche dans le dossier de chacun. */
async function fetchFile(kind, a) {
  const homes = [...recs.values()].filter((x) => M.hashes(x.doc).has(a.h)).sort((x, y) => !!y.up?.[a.h] - !!x.up?.[a.h]);
  let err = new cloud.NotFoundError(a.name);
  for (const x of homes) try { return await cloud.readFile(x.id, kind, kind === 'thumbs' ? thumbFile(a) : hdFile(a)); } catch (e) { if (!(e instanceof cloud.NotFoundError)) throw e; err = e; }
  throw err;
}
const reachable = () => cloud.usable() && navigator.onLine;
/** Renvoie le fichier local, sinon le télécharge et le garde ; null si injoignable. */
export const thumb = (a) => once('t' + a.h, async () => {
  const b = await db.getFile('thumbs', a.h);
  if (b || !reachable()) return b || null;
  const n = new Blob([await fetchFile('thumbs', a)], { type: MIME[a.t] });
  await db.putThumb(a.h, n); return n;
});
export const hd = (a) => once('h' + a.h, async () => {
  const b = await db.getFile('hd', a.h);
  if (b || !reachable()) return b || null;
  const n = new Blob([await fetchFile('images', a)], { type: MIME[a.ext] });
  if (a.size && n.size !== a.size) throw new Error('Image incomplète reçue du cloud');
  try { await db.putHd(a.h, n); trimSoon(); } catch (e) { if (holding || offlineHashes().has(a.h)) throw e; }
  return n;
});

let trimTimer, holding = false;
/** Pendant un changement de cloud, aucune HD ne doit être libérée. */
export const holdHd = (v) => { holding = v; };
const trimSoon = () => { clearTimeout(trimTimer); trimTimer = setTimeout(() => trimHd().catch(() => {}), 5000); };
/** Libère les HD les plus anciennes, jamais celles d'un board hors ligne ou à envoyer. */
export async function trimHd(max = HD_CACHE) {
  if (holding || !cloud.connected()) return; // sans cloud, l'appareil est l'unique copie
  const keep = offlineHashes();
  for (const r of recs.values()) for (const h of M.hashes(r.doc)) if (!r.up?.[h]) keep.add(h); // pas encore dans le cloud
  await db.trim((metas, queued) => {
    let sum = 0;
    return metas.filter((m) => !keep.has(m.h) && !queued.has(m.h)).sort((a, b) => b.at - a.at)
      .filter((m) => (sum += m.size) > max).map((m) => m.h);
  });
}

/** Autre compte ou autre cloud : son dossier ne connaît aucun board. Sans cela, ils
 *  passeraient pour supprimés ailleurs et seraient effacés ici. On renvoie tout. */
export async function rebase() {
  for (const k of await db.keys('kv')) if (String(k).startsWith('del:')) await db.del('kv', k);
  for (const rec of recs.values()) {
    Object.assign(rec, { rev: null, up: {}, dirty: rec.dirty + 1, pending: null, gone: false }); await saveNow(rec);
  }
}
