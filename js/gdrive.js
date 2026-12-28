// Client Google Drive sans serveur : l'accès dure environ une heure, puis l'utilisateur
// touche « Reconnecter ». Portée drive.file : l'app ne voit que les fichiers qu'elle a créés.
//
// Drive repère les fichiers par identifiant, pas par chemin. Chaque fichier porte donc la
// propriété privée rb = boards | images | thumbs ; les dossiers ne servent qu'à la lisibilité.
// rev = « identifiant:md5 ».
import { GOOGLE_CLIENT_ID } from './config.js';
import { ls, lsSet, AuthError, ConflictError, NotFoundError, redirectUri, random, wait } from './cloudbase.js';

const API = 'https://www.googleapis.com/drive/v3', UP = 'https://www.googleapis.com/upload/drive/v3/files';
const SCOPE = 'https://www.googleapis.com/auth/drive.file', FOLDER = 'application/vnd.google-apps.folder';
const FIELDS = 'id,name,md5Checksum,size,trashed,createdTime';

export const name = 'Google Drive';
export const clientId = () => ls('gClient') || GOOGLE_CLIENT_ID;
export const builtinKey = () => !!GOOGLE_CLIENT_ID;
export const setKey = (k) => lsSet('gClient', k || null);
export const validKey = (k) => /^[\w-]+\.apps\.googleusercontent\.com$/.test(k);
export const linked = () => !!ls('gLinked');
export const usable = () => linked() && Number(ls('gUntil')) > Date.now();
/** Accès expiré : l'appareil reste associé, il suffit de se reconnecter. */
export const lapse = () => { lsSet('gToken', null); lsSet('gUntil', null); };
export const forget = () => { lapse(); lsSet('gLinked', null); lsSet('gHint', null); ids.clear(); folders.clear(); listed.clear(); };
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
  ids.clear(); folders.clear(); listed.clear();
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

// Identifiants connus : « images/xxx.jpg » -> fichier. Les images ne changent jamais.
const ids = new Map(), folders = new Map(), listed = new Map();
const split = (path) => path.slice(1).split('/');
const esc = (s) => s.replace(/['\\]/g, '\\$&');
/** Plusieurs fichiers de même nom (deux appareils en même temps) : le plus ancien fait foi partout. */
async function query(q) {
  const out = new Map(); let page = '';
  do {
    const p = new URLSearchParams({ q: q + ' and trashed=false', fields: `nextPageToken,files(${FIELDS})`, pageSize: 1000, orderBy: 'createdTime', spaces: 'drive' });
    if (page) p.set('pageToken', page);
    const r = await json(API + '/files?' + p);
    for (const f of r.files) if (!out.has(f.name)) out.set(f.name, f);
    page = r.nextPageToken;
  } while (page);
  return [...out.values()];
}
const tagged = (kind) => `appProperties has {key='rb' and value='${kind}'}`;
export async function list(path) {
  const kind = path.slice(1), l = await query(tagged(kind));
  for (const f of l) ids.set(kind + '/' + f.name, f);
  return l.map((f) => ({ name: f.name, rev: revOf(f) }));
}
async function find(path) {
  const [kind, file] = split(path), k = kind + '/' + file;
  if (kind !== 'boards') {
    if (ids.has(k)) return ids.get(k);
    if (!listed.has(kind)) listed.set(kind, list('/' + kind).catch((e) => { listed.delete(kind); throw e; }));
    await listed.get(kind); if (ids.has(k)) return ids.get(k);
  }
  const f = (await query(`${tagged(kind)} and name='${esc(file)}'`))[0];
  if (f) ids.set(k, f); return f;
}
const meta = (id) => json(`${API}/files/${id}?fields=${FIELDS}`);

export async function download(path) {
  if (path.startsWith('rev:')) return (await call(`${API}/files/${path.slice(4).split(':')[0]}?alt=media`)).blob();
  const f = await find(path); if (!f) throw new NotFoundError(path);
  try { return await (await call(`${API}/files/${f.id}?alt=media`)).blob(); }
  catch (e) { if (e instanceof NotFoundError) ids.delete(split(path).join('/')); throw e; }
}

/** Les listes de Drive peuvent avoir du retard : on demande le fichier lui-même
 *  avant de conclure qu'un board a été supprimé. */
export async function alive(rev) {
  try { return !(await meta(rev.split(':')[0])).trashed; } catch (e) { if (e instanceof NotFoundError) return false; throw e; }
}

function folder(kind) {
  if (!folders.has(kind)) folders.set(kind, (async () => {
    const tag = 'dossier-' + (kind || 'racine'), f = (await query(tagged(tag)))[0]; if (f) return f.id;
    const body = { name: kind || 'ReferenceBoard', mimeType: FOLDER, appProperties: { rb: tag } };
    if (kind) body.parents = [await folder('')];
    return (await json(API + '/files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).id;
  })().catch((e) => { folders.delete(kind); throw e; }));
  return folders.get(kind);
}

/** rev : n'écrit que si le fichier n'a pas changé ; null : création ; undefined : image, écrite une fois.
 *  Drive n'a pas d'écriture conditionnelle : on vérifie juste avant. Si deux appareils
 *  écrivent au même instant, chacun retrouve ses modifications à la synchro suivante,
 *  car la fusion repart de sa copie locale. */
export async function upload(path, body, rev, again = false) {
  const [kind, file] = split(path), blob = body instanceof Blob ? body : new Blob([body], { type: 'application/json' });
  if (rev) {
    const id = rev.split(':')[0]; let m = null;
    try { m = await meta(id); } catch (e) { if (!(e instanceof NotFoundError)) throw e; }
    if (!m || m.trashed) throw new ConflictError('Fichier supprimé', null);
    if (revOf(m) !== rev) throw new ConflictError('Fichier modifié', revOf(m));
    const f = await json(`${UP}/${id}?uploadType=media&fields=${FIELDS}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: blob });
    return { name: file, rev: revOf(f) };
  }
  const old = await find(path);
  if (old && rev === null) throw new ConflictError('Fichier déjà présent', revOf(old));
  if (old && Number(old.size) === blob.size && await alive(revOf(old))) return { name: file, rev: revOf(old) };
  const type = blob.type || 'application/octet-stream', head = JSON.stringify({ name: file, parents: [await folder(kind)], appProperties: { rb: kind } });
  let f;
  try { f = await create(blob, type, head); } catch (e) { if (!(e instanceof NotFoundError)) throw e; }
  if (!f || f.trashed) { // dossier supprimé dans Drive depuis l'ouverture de l'app
    folders.clear(); ids.clear(); listed.clear();
    if (again) throw new Error('Dossier ReferenceBoard introuvable dans Google Drive');
    return upload(path, body, rev, true);
  }
  ids.set(kind + '/' + file, f); return { name: file, rev: revOf(f) };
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
/** Mis à la corbeille de Drive, donc récupérable. */
export async function remove(path) {
  const [kind, file] = split(path);
  for (let k = 0; k < 5; k++) {
    const f = (await query(`${tagged(kind)} and name='${esc(file)}'`))[0]; if (!f) return;
    ids.delete(kind + '/' + file);
    await call(`${API}/files/${f.id}?fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"trashed":true}' });
  }
}
