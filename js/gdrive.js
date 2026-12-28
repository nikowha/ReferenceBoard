// Client Google Drive sans serveur : l'accès dure environ une heure, puis l'utilisateur
// touche « Reconnecter ». Portée drive.file : l'app ne voit que les fichiers qu'elle a créés.
//
// Drive repère les fichiers par identifiant, pas par chemin. Chaque fichier porte donc la
// propriétés privées rb (b2-board, b2-images, b2-thumbs, b2-dir) et b (identifiant du board) ;
// les dossiers ne servent qu'à la lisibilité.
// rev = « identifiant:md5 ».
import { GOOGLE_CLIENT_ID } from './config.js';
import { ls, lsSet, AuthError, ConflictError, NotFoundError, redirectUri, random, wait, folderName } from './cloudbase.js';

const API = 'https://www.googleapis.com/drive/v3', UP = 'https://www.googleapis.com/upload/drive/v3/files';
const SCOPE = 'https://www.googleapis.com/auth/drive.file', FOLDER = 'application/vnd.google-apps.folder';
const FIELDS = 'id,name,md5Checksum,size,trashed,createdTime,appProperties';

export const name = 'Google Drive';
export const clientId = () => ls('gClient') || GOOGLE_CLIENT_ID;
export const builtinKey = () => !!GOOGLE_CLIENT_ID;
export const setKey = (k) => lsSet('gClient', k || null);
export const validKey = (k) => /^[\w-]+\.apps\.googleusercontent\.com$/.test(k);
export const linked = () => !!ls('gLinked');
export const usable = () => linked() && Number(ls('gUntil')) > Date.now();
/** Accès expiré : l'appareil reste associé, il suffit de se reconnecter. */
export const lapse = () => { lsSet('gToken', null); lsSet('gUntil', null); };
export const forget = () => { lapse(); lsSet('gLinked', null); lsSet('gHint', null); reset(); };
export async function disconnect() { forget(); }

/** manual : la page de retour affiche un code à recopier (secours pour l'app installée). */
export async function authUrl(manual) {
  const state = random(16);
  lsSet('gState', manual ? null : state); lsSet('hash', location.hash);
  const p = new URLSearchParams({ client_id: clientId(), redirect_uri: redirectUri(), response_type: 'token', scope: SCOPE, state: 'g.' + state });
  if (ls('gHint')) p.set('login_hint', ls('gHint')); else p.set('prompt', 'select_account');
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + p;
}

/** Retour de Google (#access_token=…). null : rien à traiter ; { code } : ouvert hors de l'app. */
export async function handleRedirect() {
  const q = new URLSearchParams(location.hash.slice(1));
  if (!q.get('state')?.startsWith('g.')) return null;
  const expected = ls('gState'), mine = expected && q.get('state') === 'g.' + expected;
  history.replaceState(null, '', location.pathname + (mine ? ls('hash') || '' : '')); // le jeton quitte l'adresse aussitôt
  if (q.get('error')) throw new AuthError(q.get('error') === 'access_denied' ? 'Connexion annulée' : 'Google a refusé la connexion : ' + q.get('error'));
  const code = q.get('access_token') + '~' + (Date.now() + Number(q.get('expires_in')) * 1000);
  if (!mine) return { code };
  lsSet('gState', null); await finish(code); return { done: true };
}
export async function finish(code) {
  const [token, until] = code.trim().split('~');
  if (!token || !(Number(until) > Date.now())) throw new AuthError('Code expiré ou incomplet, relance la connexion');
  const r = await fetch(API + '/about?fields=user(emailAddress,permissionId)', { headers: { Authorization: 'Bearer ' + token } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw explain(r.status, j);
  reset();
  lsSet('pending', 'g:' + j.user.permissionId); lsSet('gHint', j.user.emailAddress);
  lsSet('gToken', token); lsSet('gUntil', Number(until) - 60000); lsSet('gLinked', '1');
}

function explain(status, j) {
  const reason = j?.error?.errors?.[0]?.reason || '';
  if (status === 401) return new AuthError('Accès à Google Drive expiré');
  if (status === 404) return new NotFoundError('Fichier absent de Google Drive');
  if (reason === 'storageQuotaExceeded') return new Error('Google Drive est plein');
  if (reason === 'accessNotConfigured') return new Error('Active « Google Drive API » dans ton projet Google Cloud');
  if (reason === 'insufficientPermissions') return new AuthError('Autorisation Google Drive refusée, reconnecte-toi et accepte l’accès');
  return new Error(`Google Drive ${status} ${reason || j?.error?.message || ''}`.trim());
}
async function call(url, o = {}, tries = 0) {
  if (!usable()) throw new AuthError('Accès à Google Drive expiré');
  const r = await fetch(url, { ...o, headers: { Authorization: 'Bearer ' + ls('gToken'), ...o.headers } });
  if (r.ok) return r;
  const j = await r.json().catch(() => null);
  const slow = r.status === 429 || r.status >= 500 || /ateLimitExceeded/.test(j?.error?.errors?.[0]?.reason);
  if (slow && tries < 5) { await wait(1000 * 2 ** tries + Math.random() * 500); return call(url, o, tries + 1); }
  throw explain(r.status, j);
}
const json = async (url, o) => (await call(url, o)).json();
const revOf = (f) => f.id + ':' + f.md5Checksum;

// Fichiers connus : « board/genre/nom » -> fichier. Les images ne changent jamais.
const ids = new Map(), folders = new Map(), listed = new Map();
function reset() { ids.clear(); folders.clear(); listed.clear(); }
const esc = (s) => s.replace(/['\\]/g, '\\$&');
const prop = (key, value) => `appProperties has {key='${key}' and value='${value}'}`;
const keyOf = (f) => (f.appProperties?.b || '') + '/' + f.name;
/** Plusieurs fichiers de même nom (deux appareils en même temps) : le plus ancien fait foi partout. */
async function query(q, every = false) {
  const out = new Map(); let page = '';
  do {
    const p = new URLSearchParams({ q: q + ' and trashed=false', fields: `nextPageToken,files(${FIELDS})`, pageSize: 1000, orderBy: 'createdTime', spaces: 'drive' });
    if (page) p.set('pageToken', page);
    const r = await json(API + '/files?' + p);
    for (const f of r.files) { const k = every ? f.id : keyOf(f); if (!out.has(k)) out.set(k, f); }
    page = r.nextPageToken;
  } while (page);
  return [...out.values()];
}
const meta = (id) => json(`${API}/files/${id}?fields=${FIELDS}`);
const patch = (id, body, extra = '') => json(`${API}/files/${id}?fields=${FIELDS}${extra}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export async function boards() {
  const out = new Map();
  for (const f of await query(prop('rb', 'b2-board'))) if (/^[0-9a-f]{16}$/.test(f.appProperties?.b)) out.set(f.appProperties.b, revOf(f));
  return out;
}
export const readBoard = async (rev) => (await call(`${API}/files/${rev.split(':')[0]}?alt=media`)).blob();
/** Les listes de Drive peuvent avoir du retard : on demande le fichier lui-même
 *  avant de conclure qu'un board a été supprimé. */
export async function alive(rev) {
  try { return !(await meta(rev.split(':')[0])).trashed; } catch (e) { if (e instanceof NotFoundError) return false; throw e; }
}
async function find(id, kind, file) {
  const k = `${id}/${kind}/${file}`, tag = prop('rb', 'b2-' + kind);
  if (!listed.has(kind)) listed.set(kind, query(tag).then((l) => { for (const f of l) ids.set(`${f.appProperties?.b}/${kind}/${f.name}`, f); }).catch((e) => { listed.delete(kind); throw e; }));
  await listed.get(kind); if (ids.has(k)) return ids.get(k);
  const f = (await query(`${tag} and ${prop('b', id)} and name='${esc(file)}'`))[0];
  if (f) ids.set(k, f); return f;
}
export const hasFile = async (id, kind, file) => !!await find(id, kind, file);
export async function readFile(id, kind, file) {
  const f = await find(id, kind, file); if (!f) throw new NotFoundError(file);
  try { return await (await call(`${API}/files/${f.id}?alt=media`)).blob(); }
  catch (e) { if (e instanceof NotFoundError) ids.delete(`${id}/${kind}/${file}`); throw e; }
}

const once = (k, fn) => { if (!folders.has(k)) folders.set(k, fn().catch((e) => { folders.delete(k); throw e; })); return folders.get(k); };
const mkdir = async (name, parent, appProperties) => json(`${API}/files?fields=id,name`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, mimeType: FOLDER, appProperties, ...(parent ? { parents: [parent] } : {}) }) });
const root = () => once('', async () => (await query(prop('rb', 'dossier-racine')))[0] || mkdir('ReferenceBoard', null, { rb: 'dossier-racine' }));
/** Dossier d'un board (sub = '') ou son sous-dossier images / thumbs. */
const folder = (id, name, sub = '') => once(id + '/' + sub, async () => {
  const old = (await query(`${prop('rb', 'b2-dir')} and ${prop('b', id)} and ${prop('d', sub || '-')}`))[0]; if (old) return old;
  return mkdir(sub || folderName(id, name), (sub ? await folder(id, name) : await root()).id, { rb: 'b2-dir', b: id, d: sub || '-' });
});
export async function rename(id, name) {
  const f = await folder(id, name), to = folderName(id, name);
  if (f.name !== to) { await patch(f.id, { name: to }); f.name = to; }
}

/** Crée un fichier dans le dossier du board. */
async function put(id, name, kind, file, blob, again = false) {
  const type = blob.type || 'application/octet-stream', dir = kind === 'board' ? '' : kind; let f;
  try { f = await create(blob, type, JSON.stringify({ name: file, parents: [(await folder(id, name, dir)).id], appProperties: { rb: 'b2-' + kind, b: id } })); }
  catch (e) { if (!(e instanceof NotFoundError)) throw e; }
  if (f && !f.trashed) return f;
  reset(); // dossier supprimé dans Drive depuis l'ouverture de l'app
  if (again) throw new Error('Dossier du board introuvable dans Google Drive');
  return put(id, name, kind, file, blob, true);
}
async function create(blob, type, head) {
  if (blob.size < 4e6) {
    const cut = 'rb' + random(12);
    return json(`${UP}?uploadType=multipart&fields=${FIELDS}`, {
      method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + cut },
      body: new Blob([`--${cut}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${head}\r\n--${cut}\r\nContent-Type: ${type}\r\n\r\n`, blob, `\r\n--${cut}--`]),
    });
  }
  const r = await call(`${UP}?uploadType=resumable&fields=${FIELDS}`, { method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': type }, body: head });
  const to = r.headers.get('Location'); if (!to?.startsWith('https://www.googleapis.com/')) throw new Error('Envoi refusé par Google Drive');
  return json(to, { method: 'PUT', headers: { 'Content-Type': type }, body: blob });
}
export async function writeFile(id, name, kind, file, blob) {
  const old = await find(id, kind, file);
  if (old && Number(old.size) === blob.size && await alive(revOf(old))) return;
  ids.set(`${id}/${kind}/${file}`, await put(id, name, kind, file, blob));
}
/** rev : n'écrit que si le fichier n'a pas changé ; null : création.
 *  Drive n'a pas d'écriture conditionnelle : on vérifie juste avant. Si deux appareils
 *  écrivent au même instant, chacun retrouve ses modifications à la synchro suivante,
 *  car la fusion repart de sa copie locale. */
export async function writeBoard(id, name, text, rev) {
  const blob = new Blob([text], { type: 'application/json' });
  if (!rev) {
    const old = (await query(`${prop('rb', 'b2-board')} and ${prop('b', id)}`))[0];
    if (old) throw new ConflictError('Fichier déjà présent', revOf(old));
    return revOf(await put(id, name, 'board', 'board.json', blob));
  }
  const file = rev.split(':')[0]; let m = null;
  try { m = await meta(file); } catch (e) { if (!(e instanceof NotFoundError)) throw e; }
  if (!m || m.trashed) throw new ConflictError('Fichier supprimé', null);
  if (revOf(m) !== rev) throw new ConflictError('Fichier modifié', revOf(m));
  return revOf(await json(`${UP}/${file}?uploadType=media&fields=${FIELDS}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: blob }));
}
/** Mis à la corbeille de Drive, donc récupérable. */
export async function removeBoard(id) {
  for (const kind of ['b2-board', 'b2-dir']) for (const f of await query(`${prop('rb', kind)} and ${prop('b', id)}`, true)) {
    try { await patch(f.id, { trashed: true }); } catch (e) { if (!(e instanceof NotFoundError)) throw e; }
  }
  for (const m of [ids, folders]) for (const k of [...m.keys()]) if (k.startsWith(id + '/')) m.delete(k);
}

// ---- ancien rangement : dossiers boards, images et thumbs communs à tous les boards
const old = new Map();
export async function oldBoards() {
  const out = new Map();
  for (const f of await query(prop('rb', 'boards'))) { const id = /^([0-9a-f]{16})\.json$/.exec(f.name)?.[1]; if (id) out.set(id, revOf(f)); }
  old.clear();
  if (out.size) for (const kind of ['images', 'thumbs']) for (const f of await query(prop('rb', kind))) old.set(kind + '/' + f.name, f);
  return out;
}
/** files = [{ kind, file, copy }] ; déplacés côté Drive, sans repasser par l'appareil. */
export async function bringOld(id, name, files) {
  for (const kind of ['images', 'thumbs']) {
    const to = (await folder(id, name, kind)).id, appProperties = { rb: 'b2-' + kind, b: id }, todo = files.filter((f) => f.kind === kind && old.has(kind + '/' + f.file));
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let f; (f = todo.shift());) {
        const src = old.get(kind + '/' + f.file); let n;
        try {
          if (f.copy) n = await json(`${API}/files/${src.id}/copy?fields=${FIELDS}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: f.file, parents: [to], appProperties }) });
          else {
            const from = (await json(`${API}/files/${src.id}?fields=parents`)).parents || [];
            n = await patch(src.id, { appProperties }, `&addParents=${to}` + (from.length ? `&removeParents=${from.join(',')}` : ''));
          }
          ids.set(`${id}/${kind}/${f.file}`, n); if (!f.copy) old.delete(kind + '/' + f.file);
        } catch (e) { if (!(e instanceof NotFoundError)) throw e; old.delete(kind + '/' + f.file); }
      }
    }));
  }
}
export const hasOld = (kind, file) => old.has(kind + '/' + file);
export async function dropOld(id) {
  for (const f of await query(`${prop('rb', 'boards')} and name='${id}.json'`, true)) await patch(f.id, { trashed: true });
}
/** Retire les anciens dossiers une fois vides. Un fichier restant n'est effacé que si le même
 *  (nom = empreinte du contenu) est déjà rangé dans le dossier d'un board. */
export async function sweepOld() {
  const kept = new Set([...ids.keys()].map((k) => k.slice(k.indexOf('/') + 1)));
  for (const [k, f] of [...old]) if (kept.has(k)) { await patch(f.id, { trashed: true }); old.delete(k); }
  for (const kind of ['boards', 'images', 'thumbs']) {
    if ((await query(prop('rb', kind))).length) continue;
    for (const f of await query(prop('rb', 'dossier-' + kind), true)) await patch(f.id, { trashed: true });
  }
}
