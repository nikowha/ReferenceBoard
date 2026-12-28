// Synchronisation avec le cloud et mode hors ligne.
import * as db from './db.js';
import * as M from './model.js';
import * as cloud from './cloud.js';
import * as S from './store.js';

/** Rattache les boards au compte qui vient d'être connecté, avant toute synchro. */
export async function adopt() {
  const a = cloud.newAccount(); if (!a) return;
  if (a.switched) await S.rebase();
  cloud.accountAdopted(); S.holdHd(false);
}
let blocked = false;
/** Change de compte sans qu'une synchro en cours ne mélange l'ancien et le nouveau. */
export async function exclusive(fn) {
  blocked = true;
  try { while (running) await running; return await fn(); } finally { blocked = false; }
}
/** Images HD citées par un board et absentes de cet appareil. */
export async function absent() {
  const all = new Map();
  for (const rec of S.recs.values()) for (const a of (await missing(rec)).list) all.set(a.h, a);
  return [...all.values()];
}
export const status = { state: 'idle', message: '', uploads: 0 };
const set = (state, message = '') => { status.state = state; status.message = message; S.emit('status'); };
const path = (id) => `/boards/${id}.json`;
let running = null, again = false, timer;

export const schedule = (ms = 2500) => { clearTimeout(timer); timer = setTimeout(() => sync(), ms); };

export function sync() {
  // Un compte tout juste connecté attend d'être accepté (adopt) avant toute synchro.
  if (!S.owned() || blocked || cloud.newAccount()) return Promise.resolve();
  if (running) { again = true; return running; }
  if (!cloud.connected()) { set('local'); return Promise.resolve(); }
  if (!navigator.onLine) { set('offline'); return Promise.resolve(); }
  if (!cloud.usable()) { lapsed(); return Promise.resolve(); }
  return running = (async () => {
    try {
      set('syncing'); await pass(); set('ok');
    } catch (e) { report(e); }
    finally {
      running = null;
      if (again) { again = false; schedule(300); }
    }
  })();
}
/** fetch sans réseau lève un TypeError, comme un vrai bug : on lit le message pour ne pas confondre. */
const noNetwork = (e) => !navigator.onLine || (e instanceof TypeError && /fetch|load failed|network|connection/i.test(e.message));
const lapsed = () => set('auth', `Accès à ${cloud.name()} expiré : reconnecte-toi. Tes modifications sont gardées ici.`);
function report(e) {
  if (e instanceof cloud.AuthError) { cloud.lapse(); lapsed(); }
  else if (noNetwork(e)) set('offline');
  else { console.error(e); set('error', e.message); schedule(30000); }
}

async function pass() {
  for (const k of await db.keys('kv')) if (String(k).startsWith('del:')) {
    await cloud.remove(path(k.slice(4))); await db.del('kv', k);
  }
  // Les images partent avant les boards : aucun appareil ne voit une image sans fichier.
  const queue = await db.all('queue'); status.uploads = queue.length; S.emit('status');
  await pool(queue, 3, async (q) => {
    const [t, f] = await Promise.all([db.getFile('thumbs', q.h), db.getFile('hd', q.h)]);
    if (f) await cloud.upload(S.hdPath(q), f);
    if (t) await cloud.upload(S.thumbPath(q), t);
    await db.del('queue', q.h); status.uploads--; S.emit('status');
  });
  const remote = new Map();
  for (const e of await cloud.list('/boards')) {
    const m = /^([0-9a-f]{16})\.json$/.exec(e.name); if (m) remote.set(m[1], e.rev);
  }
  let bad = null;
  for (const id of new Set([...S.recs.keys(), ...remote.keys()])) {
    try { await syncBoard(id, remote.get(id)); } catch (e) {
      if (e instanceof cloud.AuthError || noNetwork(e)) throw e;
      bad = e; // un board en échec ne bloque pas les autres
    }
  }
  if (bad) throw bad;
}

async function fetchDoc(id, rev) {
  let d; try { d = JSON.parse(await (await cloud.download('rev:' + rev)).text()); } catch (e) { if (!(e instanceof SyntaxError)) throw e; }
  if (!M.validBoard(d, id)) throw new Error('Fichier de board illisible dans le cloud : ' + id);
  return d;
}

async function syncBoard(id, rev, tries = 0) {
  let rec = S.recs.get(id);
  if (!rec) {
    if (await db.get('kv', 'del:' + id)) return; // supprimé ici pendant la synchro
    const doc = await fetchDoc(id, rev);
    rec = { id, doc, rev, dirty: 0, offline: false, pending: null, gone: false };
    S.recs.set(id, rec); await S.saveNow(rec); M.observe(doc); S.emit('boards'); return;
  }
  if (!rev && rec.rev && !rec.dirty) { // supprimé depuis un autre appareil
    if (await cloud.alive(rec.rev)) return;
    if (!rec.offline) return S.dropLocal(id);
    if (!rec.gone) { rec.gone = true; await S.saveNow(rec); S.emit('doc', rec); }
    return;
  }
  if (rev && rec.rev === rev && !rec.dirty) return;

  const sent = rec.dirty;
  // rev inchangée sur un board en ligne : le cloud est déjà contenu dans la copie locale.
  const theirs = rev && (rec.offline || rec.rev !== rev) ? await fetchDoc(id, rev) : null;
  const merged = theirs ? M.merge(rec.doc, theirs) : rec.doc;
  if (!theirs || M.canon(merged) !== M.canon(theirs)) {
    // Image importée pendant cette passe : le board attend que son fichier soit parti.
    const queued = new Set(await db.keys('queue'));
    if ([...M.hashes(merged)].some((h) => queued.has(h))) { again = true; return; }
    try { rev = (await cloud.upload(path(id), JSON.stringify(merged), rev ?? null)).rev; } catch (e) {
      if (!(e instanceof cloud.ConflictError) || tries > 4) throw e;
      const now = e.rev !== undefined ? e.rev : (await cloud.list('/boards')).find((x) => x.name === id + '.json')?.rev;
      if (now === null) rec.rev = null; // supprimé ailleurs, mais modifié ici : on le recrée
      return syncBoard(id, now ?? undefined, tries + 1);
    }
  }
  if (!S.recs.has(id)) return;
  rec.rev = rev; rec.dirty -= sent; rec.gone = false;
  if (rec.offline) { rec.pending = M.diff(rec.doc, merged); S.emit('doc', rec); }
  else {
    const doc = M.merge(rec.doc, merged); // garde ce qui a été modifié pendant l'échange
    if (M.canon(doc) !== M.canon(rec.doc)) S.setDoc(rec, doc);
  }
  await S.saveNow(rec);
}

async function pool(list, n, fn) {
  let i = 0, err = null;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < list.length && !err) try { await fn(list[i++]); } catch (e) { err ??= e; }
  }));
  if (err) throw err;
}

// ---- hors ligne ------------------------------------------------------------------------
export const downloads = new Map(); // id -> { done, total, error }

export async function setOffline(rec, yes) {
  rec.offline = yes; downloads.delete(rec.id);
  if (yes) { await S.saveNow(rec); return fetchAll(rec); }
  // Retour en ligne : la copie redevient le miroir du cloud.
  rec.pending = null; rec.rev = rec.rev && 'a-relire'; await S.saveNow(rec);
  S.emit('doc', rec); await S.trimHd(0); schedule(0);
}

export async function missing(rec) {
  const thumbs = new Set(await db.keys('thumbs')), have = new Set((await db.keys('hd')).filter((h) => thumbs.has(h))), seen = new Set(), out = [];
  for (const { a } of Object.values(rec.doc.items)) if (!seen.has(a.h)) { seen.add(a.h); if (!have.has(a.h)) out.push(a); }
  return { list: out, total: seen.size, bytes: out.reduce((s, a) => s + a.size, 0) };
}

/** Télécharge toutes les HD manquantes ; reprend là où elle s'était arrêtée. */
export function fetchAll(rec) {
  const now = downloads.get(rec.id);
  if (now?.busy) { now.again = true; return now.promise; } // la liste a pu changer : on repassera
  const p = { busy: true, done: 0, total: 0, error: '' };
  downloads.set(rec.id, p); return p.promise = download(rec, p);
}
async function download(rec, p) {
  try {
    const m = await missing(rec);
    p.done = m.total - m.list.length; p.total = m.total; S.emit('download', rec);
    navigator.storage?.persist?.().catch(() => {});
    if (m.list.length && !(cloud.usable() && navigator.onLine)) throw new TypeError();
    const { quota = Infinity, usage = 0 } = await navigator.storage?.estimate?.() ?? {};
    if (m.bytes > quota - usage) throw new Error('Pas assez de place sur cet appareil');
    await pool(m.list, 3, async (a) => {
      if (!rec.offline || !S.recs.has(rec.id)) return;
      if (!await S.hd(a) || !await S.thumb(a)) throw new TypeError();
      p.done++; S.emit('download', rec);
    });
  } catch (e) {
    p.error = e instanceof TypeError ? 'Connexion interrompue, le téléchargement reprendra'
      : e?.name === 'QuotaExceededError' ? 'Stockage de l’appareil plein'
      : e instanceof cloud.NotFoundError ? 'Une image manque dans le cloud' : e.message;
  }
  p.busy = false; S.emit('download', rec);
  if (p.again && rec.offline && S.recs.has(rec.id) && downloads.get(rec.id) === p) return fetchAll(rec);
}

export function resumeDownloads() {
  for (const r of S.recs.values()) if (r.offline) fetchAll(r);
}

/** full = false : ajoute seulement les nouveaux éléments.
 *  full = true  : copie identique au cloud, suppressions et déplacements compris.
 *  Les modifications locales pas encore envoyées sont conservées dans les deux cas. */
export async function updateOffline(rec, full) {
  if (!cloud.usable() || !navigator.onLine) throw new Error('Connexion au cloud nécessaire');
  await (running || null); await sync();
  if (['auth', 'error', 'offline'].includes(status.state)) throw new Error(status.message || 'Cloud injoignable');
  if (rec.gone) return 'gone';
  const merged = M.merge(rec.doc, await fetchDoc(rec.id, rec.rev));
  S.setDoc(rec, full ? merged : M.addOnly(rec.doc, merged));
  rec.pending = M.diff(rec.doc, merged);
  await S.saveNow(rec); S.emit('doc', rec);
  await fetchAll(rec);
  if (full) await S.trimHd();
  return 'ok';
}

/** Avant de changer de cloud : tout ramener sur l'appareil, qui renverra tout au nouveau. */
export async function gather(progress) {
  S.holdHd(true);
  for (const rec of [...S.recs.values()]) if (rec.offline && !rec.gone) await updateOffline(rec, true);
  await sync(); await sync();
  if (status.state !== 'ok') throw new Error(status.message || 'La synchro doit réussir avant de changer de cloud');
  const all = await absent(), lost = []; let done = 0; progress(0, all.length);
  await pool(all, 3, async (a) => {
    try { if (!await S.hd(a) || !await S.thumb(a)) throw new Error('Téléchargement interrompu, réessaie'); }
    catch (e) { if (!(e instanceof cloud.NotFoundError)) throw e; lost.push(a.name); }
    progress(++done, all.length);
  });
  return lost; // déjà absentes de l'ancien cloud
}
