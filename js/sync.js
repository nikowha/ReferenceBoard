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
  status.uploads = 0;
  for (const k of await db.keys('kv')) if (String(k).startsWith('del:')) {
    const id = k.slice(4); await cloud.removeBoard(id); await cloud.dropOld(id); await db.del('kv', k);
  }
  let remote = await cloud.boards();
  const held = new Set(); // boards encore dans l'ancien rangement : ils ne sont pas supprimés, seulement en attente
  let bad = null;
  const old = await cloud.oldBoards();
  if (old.size) { bad = await tidy(old, remote, held); remote = await cloud.boards(); }
  for (const id of new Set([...S.recs.keys(), ...remote.keys()])) {
    if (held.has(id)) continue;
    try { await syncBoard(id, remote.get(id)); } catch (e) {
      if (e instanceof cloud.AuthError || noNetwork(e)) throw e;
      bad = e; // un board en échec ne bloque pas les autres
    }
  }
  if (bad) throw bad;
}

const lostHd = new Set();
/** Envoie les images de doc qui ne sont pas encore dans le dossier cloud du board. */
async function sendFiles(rec, doc) {
  const up = rec.up ||= {}, todo = new Map();
  for (const { a } of Object.values(doc.items)) if (!up[a.h]) todo.set(a.h, a);
  if (!todo.size) return;
  status.uploads += todo.size; S.emit('status');
  try {
    await pool([...todo.values()], 3, async (a) => {
      let [t, f] = await Promise.all([db.getFile('thumbs', a.h), db.getFile('hd', a.h)]);
      if (!f && !await cloud.hasFile(rec.id, 'images', S.hdFile(a))) { // peut-être dans le dossier d'un autre board
        f = await S.hd(a).catch((e) => { if (e instanceof cloud.AuthError || noNetwork(e)) throw e; return null; });
        t ||= f && await S.thumb(a).catch(() => null);
        if (!f && !lostHd.has(a.h)) { lostHd.add(a.h); S.emit('error', new Error(`« ${a.name} » : HD introuvable, réimporte cette image.`)); }
      }
      if (f) await cloud.writeFile(rec.id, doc.name, 'images', S.hdFile(a), f);
      if (t) await cloud.writeFile(rec.id, doc.name, 'thumbs', S.thumbFile(a), t);
      if (f) { up[a.h] = 1; await db.del('queue', a.h); }
      status.uploads--; S.emit('status');
    });
  } finally { status.uploads = 0; await S.saveNow(rec); }
}

/** Ancien rangement (images communes à tous les boards) : un dossier par board. Sans danger
 *  si c'est interrompu ou fait par deux appareils à la fois : l'ancien fichier du board
 *  n'est retiré qu'une fois le nouveau écrit. */
async function tidy(old, remote, held) {
  status.tidying = true; S.emit('status');
  try {
    const docs = new Map(), uses = {}; let bad = null;
    for (const [id, rev] of old) try { docs.set(id, await fetchDoc(id, rev)); } catch (e) {
      if (e instanceof cloud.AuthError || noNetwork(e)) throw e;
      bad = e; held.add(id); // laissé en place, et les images copiées plutôt que déplacées
    }
    const assets = (d) => [...new Map(Object.values(d.items).map((i) => [i.a.h, i.a])).values()];
    const files = (d) => assets(d).flatMap((a) => [{ kind: 'images', file: S.hdFile(a) }, { kind: 'thumbs', file: S.thumbFile(a) }]);
    for (const d of docs.values()) for (const f of files(d)) uses[f.kind + f.file] = (uses[f.kind + f.file] || 0) + 1;
    for (const [id, doc] of docs) try {
      const need = [];
      for (const f of files(doc)) {
        const copy = --uses[f.kind + f.file] > 0 || !!bad; // la dernière utilisation déplace, les autres copient
        if (!await cloud.hasFile(id, f.kind, f.file)) need.push({ ...f, copy });
      }
      await cloud.bringOld(id, doc.name, need);
      for (const a of assets(doc)) for (const [kind, file, store] of [['images', S.hdFile(a), 'hd'], ['thumbs', S.thumbFile(a), 'thumbs']])
        if (!await cloud.hasFile(id, kind, file)) { const b = await db.getFile(store, a.h); if (b) await cloud.writeFile(id, doc.name, kind, file, b); }
      for (const f of files(doc)) if (cloud.hasOld(f.kind, f.file) && !await cloud.hasFile(id, f.kind, f.file)) throw new Error('Rangement du cloud incomplet, nouvel essai bientôt');
      let rev = remote.get(id) || null;
      for (let k = 0; ; k++) try {
        const merged = rev ? M.merge(await fetchDoc(id, rev), doc) : doc;
        await cloud.writeBoard(id, merged.name, JSON.stringify(merged), rev); break;
      } catch (e) {
        if (!(e instanceof cloud.ConflictError) || k > 3) throw e;
        rev = (e.rev !== undefined ? e.rev : (await cloud.boards()).get(id)) || null;
      }
      await cloud.dropOld(id);
    } catch (e) {
      if (e instanceof cloud.AuthError || noNetwork(e)) throw e;
      bad = e; held.add(id);
    }
    if (!bad) await cloud.sweepOld();
    return bad;
  } finally { status.tidying = false; }
}

async function fetchDoc(id, rev) {
  let d; try { d = JSON.parse(await (await cloud.readBoard(rev)).text()); } catch (e) { if (!(e instanceof SyntaxError)) throw e; }
  if (!M.validBoard(d, id)) throw new Error('Fichier de board illisible dans le cloud : ' + id);
  return d;
}

/** Les images partent toujours avant le board : celles d'un board lu dans le cloud y sont déjà. */
const sentBy = (doc) => Object.fromEntries([...M.hashes(doc)].map((h) => [h, 1]));
async function syncBoard(id, rev, tries = 0) {
  let rec = S.recs.get(id);
  if (!rec) {
    if (await db.get('kv', 'del:' + id)) return; // supprimé ici pendant la synchro
    const doc = await fetchDoc(id, rev);
    rec = { id, doc, rev, up: sentBy(doc), dirty: 0, offline: false, pending: null, gone: false };
    S.recs.set(id, rec); await S.saveNow(rec); M.observe(doc); S.emit('boards'); return;
  }
  if (!rev && rec.rev && !rec.dirty) { // supprimé depuis un autre appareil
    if (await cloud.alive(rec.rev)) return;
    if (!rec.offline) return S.dropLocal(id);
    if (!rec.gone) { rec.gone = true; await S.saveNow(rec); S.emit('doc', rec); }
    return;
  }
  if (rev && rec.rev === rev && !rec.dirty && !rec.reread) return;
  if (!rev && rec.rev && await cloud.alive(rec.rev)) rev = rec.rev; // liste du cloud en retard
  if (!rev && rec.rev) { rec.rev = null; rec.up = {}; } // supprimé ailleurs mais modifié ici : on le recrée en entier

  const sent = rec.dirty;
  // rev inchangée sur un board en ligne : le cloud est déjà contenu dans la copie locale.
  const theirs = rev && (rec.offline || rec.reread || rec.rev !== rev) ? await fetchDoc(id, rev) : null;
  if (theirs) rec.up = { ...rec.up, ...sentBy(theirs) };
  const merged = theirs ? M.merge(rec.doc, theirs) : rec.doc;
  if (!theirs || M.canon(merged) !== M.canon(theirs)) {
    await sendFiles(rec, merged); // d'abord les images : aucun appareil ne voit une image sans fichier
    try { rev = await cloud.writeBoard(id, merged.name, JSON.stringify(merged), rev ?? null); } catch (e) {
      if (!(e instanceof cloud.ConflictError) || tries > 4) throw e;
      const now = e.rev !== undefined ? e.rev : (await cloud.boards()).get(id);
      return syncBoard(id, now ?? undefined, tries + 1);
    }
  }
  // Le nom du dossier n'est qu'un confort : un échec ici ne bloque pas la synchro.
  await cloud.rename(id, merged.name).catch((e) => { if (e instanceof cloud.AuthError || noNetwork(e)) throw e; console.warn(e); });
  if (!S.recs.has(id)) return;
  rec.rev = rev; rec.dirty -= sent; rec.gone = false; rec.reread = false;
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
  rec.pending = null; rec.reread = true; await S.saveNow(rec);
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
