// Client Dropbox minimal : OAuth PKCE (sans secret ni serveur) et fichiers.
// L'app n'a accès qu'à son propre dossier : Applications/<nom de l'app>/
import { DROPBOX_APP_KEY } from './config.js';
import { ls, lsSet, AuthError, ConflictError, NotFoundError, redirectUri, b64, random, wait } from './cloudbase.js';

const API = 'https://api.dropboxapi.com', CONTENT = 'https://content.dropboxapi.com';
let access = null, accessUntil = 0, refreshing = null;

export const appKey = () => ls('appKey') || DROPBOX_APP_KEY;
export const builtinKey = () => !!DROPBOX_APP_KEY;
export const setKey = (k) => lsSet('appKey', k || null);
export const validKey = (k) => /^[a-z0-9]{10,40}$/i.test(k);
export const name = 'Dropbox';
export const linked = () => !!ls('refresh');
export const usable = linked;
/** Les listes de Dropbox sont à jour : un fichier absent est bien supprimé. */
export const alive = async () => false;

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
  lsSet('verifier', null); lsSet('state', null);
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
export function forget() { lsSet('refresh', null); access = null; accessUntil = 0; }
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

export async function list(path) {
  try {
    let r = await rpc('files/list_folder', { path, limit: 2000 });
    const out = [...r.entries];
    while (r.has_more) { r = await rpc('files/list_folder/continue', { cursor: r.cursor }); out.push(...r.entries); }
    return out.filter((e) => e['.tag'] === 'file');
  } catch (e) { if (e instanceof NotFoundError) return []; throw e; }
}
export const download = async (path) => (await call(CONTENT + '/2/files/download', { 'Dropbox-API-Arg': JSON.stringify({ path }) })).blob();
/** rev : n'écrit que si le fichier n'a pas changé ; null : création ; undefined : écrase. */
export async function upload(path, body, rev) {
  const mode = rev === undefined ? 'overwrite' : rev === null ? 'add' : { '.tag': 'update', update: rev };
  const arg = { path, mode, mute: true, autorename: false, strict_conflict: rev !== undefined };
  return (await call(CONTENT + '/2/files/upload', { 'Dropbox-API-Arg': JSON.stringify(arg), 'Content-Type': 'application/octet-stream' }, body)).json();
}
export async function remove(path) {
  try { await rpc('files/delete_v2', { path }); } catch (e) { if (!(e instanceof NotFoundError)) throw e; }
}
