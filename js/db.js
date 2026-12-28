// Stockage local (IndexedDB).
let dbp;
const open = () => dbp ??= new Promise((ok, ko) => {
  const r = indexedDB.open('referenceboard', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('boards', { keyPath: 'id' });
    for (const s of ['thumbs', 'hd', 'hdmeta', 'queue', 'kv']) r.result.createObjectStore(s);
  };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => ko(r.error);
});

async function run(stores, mode, fn) {
  const db = await open();
  return new Promise((ok, ko) => {
    const tx = db.transaction(stores, mode); let req;
    tx.oncomplete = () => ok(req?.result);
    tx.onerror = tx.onabort = () => ko(tx.error || req?.error || new Error('IndexedDB'));
    req = fn(tx);
  });
}
export const get = (s, k) => run([s], 'readonly', (t) => t.objectStore(s).get(k));
export const all = (s) => run([s], 'readonly', (t) => t.objectStore(s).getAll());
export const keys = (s) => run([s], 'readonly', (t) => t.objectStore(s).getAllKeys());
export const put = (s, v, k) => run([s], 'readwrite', (t) => (k === undefined ? t.objectStore(s).put(v) : t.objectStore(s).put(v, k)));
export const del = (s, k) => run([s], 'readwrite', (t) => t.objectStore(s).delete(k));

export const putHd = (h, blob) => run(['hd', 'hdmeta'], 'readwrite', (t) => {
  t.objectStore('hd').put(blob, h);
  return t.objectStore('hdmeta').put({ h, size: blob.size, at: Date.now() }, h);
});
/** Retire les HD choisies par pick(metas, enAttente) dans une seule transaction,
 *  pour ne jamais effacer une image réimportée entre la lecture et la suppression. */
export const trim = (pick) => run(['hd', 'hdmeta', 'queue'], 'readwrite', (t) => {
  const q = t.objectStore('queue').getAllKeys(), m = t.objectStore('hdmeta').getAll();
  m.onsuccess = () => { for (const h of pick(m.result, new Set(q.result))) { t.objectStore('hd').delete(h); t.objectStore('hdmeta').delete(h); } };
  return m;
});
/** Nouvelle image : HD, miniature et file d'envoi écrites ensemble ou pas du tout. */
export const putNew = (a, hd, thumb) => run(['hd', 'hdmeta', 'thumbs', 'queue'], 'readwrite', (t) => {
  t.objectStore('hd').put(hd, a.h);
  t.objectStore('hdmeta').put({ h: a.h, size: hd.size, at: Date.now() }, a.h);
  t.objectStore('thumbs').put(thumb, a.h);
  return t.objectStore('queue').put({ h: a.h, ext: a.ext, t: a.t }, a.h);
});
