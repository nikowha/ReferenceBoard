// Client Dropbox minimal : OAuth PKCE (sans secret ni serveur) et fichiers.
// L'app n'a accès qu'à son propre dossier : Applications/<nom de l'app>/
import { DROPBOX_APP_KEY } from './config.js';
import { ls, lsSet, AuthError, ConflictError, NotFoundError, redirectUri, b64, random, wait, folderName, folderId } from './cloudbase.js';

const API = 'https://api.dropboxapi.com', CONTENT = 'https://content.dropboxapi.com';
let access = null, accessUntil = 0, refreshing = null;

export const appKey = () => ls('appKey') || DROPBOX_APP_KEY;
export const builtinKey = () => !!DROPBOX_APP_KEY;
export const setKey = (k) => lsSet('appKey', k || null);
export const validKey = (k) => /^[a-z0-9]{10,40}$/i.test(k);
export const name = 'Dropbox';
export const linked = () => !!ls('refresh');
export const usable = linked;


/** Adresse de connexion. manual : Dropbox affiche un code à recopier (secours iPad). */
export async function authUrl(manual) {
  const verifier = random(48), state = random(16);
  lsSet('verifier', verifier); lsSet('state', manual ? null : state); lsSet('hash', location.hash);
  const p = new URLSearchParams({
    client_id: appKey(), response_type: 'code', token_access_type: 'offline', code_challenge_method: 'S256',
    code_challenge: b64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))),
  });
  if (!manual) { p.set('redirect_uri', redirectUri()); p.set('state', state); }
  return 'https://www.dropbox.com/oauth2/authorize?' + p;
}

async function token(params) {
  const r = await fetch(API + '/oauth2/token', { method: 'POST', body: new URLSearchParams({ client_id: appKey(), ...params }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 400 || r.status === 401) throw new AuthError(j.error_description || 'Connexion refusée par Dropbox');
    throw new Error('Dropbox ' + r.status);
  }
  access = j.access_token; accessUntil = Date.now() + (j.expires_in - 120) * 1000;
  if (j.refresh_token) lsSet('refresh', j.refresh_token);
  if (j.account_id && params.grant_type === 'authorization_code') lsSet('pending', j.account_id);
}

export async function finish(code, manual) {
  const code_verifier = ls('verifier');
  if (!code_verifier) throw new AuthError('Relance la connexion');
  await token({ grant_type: 'authorization_code', code: code.trim(), code_verifier, ...(manual ? {} : { redirect_uri: redirectUri() }) });
  lsSet('verifier', null); lsSet('state', null); reset();
}

/** À appeler au démarrage : traite le retour de Dropbox (?code=…). null : rien à traiter. */
export async function handleRedirect() {
  const q = new URLSearchParams(location.search);
  if (!q.has('code') && !q.has('error')) return null;
  const expected = ls('state'), hash = ls('hash') || '';
  history.replaceState(null, '', location.pathname + hash);
  if (q.has('error')) throw new AuthError('Connexion annulée');
  if (!expected || q.get('state') !== expected) throw new AuthError('Retour de connexion inattendu, relance la connexion');
  await finish(q.get('code'), false);
  return { done: true };
}

export async function disconnect() {
  try { await call(API + '/2/auth/token/revoke', {}); } catch { /* hors ligne : on oublie le jeton local */ }
  forget();
}
export function forget() { lsSet('refresh', null); access = null; accessUntil = 0; reset(); }
export const lapse = forget;

async function bearer() {
  if (access && Date.now() < accessUntil) return access;
  const refresh_token = ls('refresh');
  if (!refresh_token) throw new AuthError('Dropbox non connecté');
  await (refreshing ??= token({ grant_type: 'refresh_token', refresh_token }).finally(() => { refreshing = null; }));
  return access;
}

async function call(url, headers, body, tries = 0) {
  const r = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + await bearer(), ...headers }, body });
  if (r.ok) return r;
  if (r.status === 401) {
    access = null;
    if (tries < 1) return call(url, headers, body, tries + 1);
    throw new AuthError('Session Dropbox expirée');
  }
  if ((r.status === 429 || r.status >= 500) && tries < 4) {
    await wait((Number(r.headers.get('Retry-After')) || 2 ** tries) * 1000);
    return call(url, headers, body, tries + 1);
  }
  const text = await r.text();
  if (r.status === 409) {
    if (text.includes('not_found')) throw new NotFoundError(text);
    if (text.includes('insufficient_space')) throw new Error('Dropbox est plein');
    if (text.includes('conflict')) throw new ConflictError(text);
  }
  throw new Error(`Dropbox ${r.status} ${text.slice(0, 160)}`);
}
const rpc = async (path, arg) => (await call(API + '/2/' + path, { 'Content-Type': 'application/json' }, JSON.stringify(arg))).json();

// Les en-têtes HTTP n'acceptent que l'ASCII : les accents des noms de boards sont échappés.
const header = (o) => JSON.stringify(o).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));

// Contenu du dossier de l'app, tenu à jour par différences : clé = chemin en minuscules.
let tree = new Map(), cursor = null;
function reset() { tree = new Map(); cursor = null; }
function note(e) {
  if (e['.tag'] === 'deleted') { for (const k of [...tree.keys()]) if (k === e.path_lower || k.startsWith(e.path_lower + '/')) tree.delete(k); }
  else if (e['.tag'] !== 'folder') tree.set(e.path_lower, { path: e.path_display, rev: e.rev, size: e.size });
}
async function refresh() {
  try {
    let r = cursor ? await rpc('files/list_folder/continue', { cursor }) : await rpc('files/list_folder', { path: '', recursive: true, limit: 2000 });
    for (;;) { r.entries.forEach(note); cursor = r.cursor; if (!r.has_more) break; r = await rpc('files/list_folder/continue', { cursor }); }
  } catch (e) {
    if (cursor && /reset/.test(e.message)) { reset(); return refresh(); }
    throw e;
  }
}
/** Dossiers d'un board : un seul en temps normal, celui de board.json d'abord. */
function folders(id) {
  const main = new Set(), rest = new Set();
  for (const f of tree.values()) {
    const [, top, file] = f.path.split('/');
    if (folderId(top) === id) (file === 'board.json' ? main : rest).add(top);
  }
  return [...new Set([...[...main].sort(), ...rest])];
}
const at = (id, rest) => { for (const f of folders(id)) { const e = tree.get(`/${f}/${rest}`.toLowerCase()); if (e) return e; } return null; };
const read = async (path) => (await call(CONTENT + '/2/files/download', { 'Dropbox-API-Arg': header({ path }) })).blob();
async function write(path, body, mode) {
  const arg = { path, mode, mute: true, autorename: false, strict_conflict: mode !== 'overwrite' };
  const e = await (await call(CONTENT + '/2/files/upload', { 'Dropbox-API-Arg': header(arg), 'Content-Type': 'application/octet-stream' }, body)).json();
  note({ ...e, '.tag': 'file' }); return e.rev;
}
const erase = async (path) => {
  try { await rpc('files/delete_v2', { path }); } catch (e) { if (!(e instanceof NotFoundError)) throw e; }
  note({ '.tag': 'deleted', path_lower: path.toLowerCase() });
};

export async function boards() {
  await refresh();
  const out = new Map();
  for (const k of [...tree.keys()].sort()) {
    const id = /^\/[^/]+ \[([0-9a-f]{16})\]\/board\.json$/.exec(k)?.[1];
    if (id && !out.has(id)) out.set(id, tree.get(k).rev);
  }
  return out;
}
export const readBoard = (rev) => read('rev:' + rev);
/** rev : n'écrit que si le fichier n'a pas changé ; null : création. */
export const writeBoard = (id, name, body, rev) => write(`/${folders(id)[0] || folderName(id, name)}/board.json`, body, rev ? { '.tag': 'update', update: rev } : 'add');
/** Les listes de Dropbox sont à jour : un fichier absent est bien supprimé. */
export const alive = async () => false;
export async function writeFile(id, name, kind, file, blob) {
  if (at(id, `${kind}/${file}`)?.size === blob.size) return;
  await write(`/${folders(id)[0] || folderName(id, name)}/${kind}/${file}`, blob, 'overwrite');
}
export async function readFile(id, kind, file) {
  if (!at(id, `${kind}/${file}`)) await refresh();
  const e = at(id, `${kind}/${file}`); if (!e) throw new NotFoundError(file);
  return read(e.path);
}
export const hasFile = async (id, kind, file) => !!at(id, `${kind}/${file}`);
export async function rename(id, name) {
  const from = folders(id)[0], to = folderName(id, name);
  if (!from || from.normalize('NFC').toLowerCase() === to.toLowerCase()) return; // Dropbox ignore la casse
  await rpc('files/move_v2', { from_path: '/' + from, to_path: '/' + to, autorename: false }); await refresh();
}
export async function removeBoard(id) { await refresh(); for (const f of folders(id)) await erase('/' + f); }

// ---- ancien rangement : /boards, /images et /thumbs communs à tous les boards
export async function oldBoards() {
  const out = new Map();
  for (const [k, e] of tree) { const id = /^\/boards\/([0-9a-f]{16})\.json$/.exec(k)?.[1]; if (id) out.set(id, e.rev); }
  return out;
}
/** files = [{ kind, file, copy }] ; déplacés côté Dropbox, sans repasser par l'appareil. */
export async function bringOld(id, name, files) {
  const dir = '/' + (folders(id)[0] || folderName(id, name));
  for (const copy of [true, false]) {
    const all = files.filter((f) => f.copy === copy && tree.has(`/${f.kind}/${f.file}`)).map((f) => ({ from_path: `/${f.kind}/${f.file}`, to_path: `${dir}/${f.kind}/${f.file}` }));
    for (let k = 0; k < all.length; k += 500) {
      const job = 'files/' + (copy ? 'copy' : 'move') + '_batch';
      let r = await rpc(job + '_v2', { entries: all.slice(k, k + 500), autorename: false });
      const async_job_id = r.async_job_id;
      while (async_job_id && r['.tag'] !== 'complete') {
        if (r['.tag'] === 'failed') throw new Error('Rangement refusé par Dropbox');
        await wait(700); r = await rpc(job + '/check_v2', { async_job_id });
      }
    }
  }
  await refresh();
}
export const hasOld = (kind, file) => tree.has(`/${kind}/${file}`);
export const dropOld = (id) => (tree.has(`/boards/${id}.json`) ? erase(`/boards/${id}.json`) : null);
/** Retire les anciens dossiers une fois vides. Un fichier restant n'est effacé que si le même
 *  (nom = empreinte du contenu) est déjà rangé dans le dossier d'un board. */
export async function sweepOld() {
  await refresh();
  const kept = new Set([...tree.keys()].map((k) => /^\/[^/]+ \[[0-9a-f]{16}\]\/((?:images|thumbs)\/[^/]+)$/.exec(k)?.[1]));
  for (const k of [...tree.keys()]) if (/^\/(images|thumbs)\//.test(k) && kept.has(k.slice(1))) await erase(k);
  for (const d of ['/boards', '/images', '/thumbs']) if (![...tree.keys()].some((k) => k.startsWith(d + '/'))) await erase(d);
}
