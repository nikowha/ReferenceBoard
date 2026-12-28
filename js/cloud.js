// Cloud utilisé par cet appareil : Dropbox ou Google Drive, un seul à la fois.
import * as dropbox from './dropbox.js';
import * as gdrive from './gdrive.js';
import { ls, lsSet } from './cloudbase.js';
export { AuthError, ConflictError, NotFoundError, redirectUri } from './cloudbase.js';

export const providers = { dropbox, gdrive };
export const which = () => (ls('cloud') === 'gdrive' ? 'gdrive' : 'dropbox');
const p = () => providers[which()];
export const name = () => p().name;
export const connected = () => p().linked();
/** Accès encore valable (Google Drive demande de se reconnecter environ chaque heure). */
export const usable = () => p().usable();
export const lapse = () => p().lapse();
export const list = (path) => p().list(path);
export const download = (path) => p().download(path);
export const upload = (path, body, rev) => p().upload(path, body, rev);
export const remove = (path) => p().remove(path);
export const alive = (rev) => p().alive(rev);
export const disconnect = () => p().disconnect();

function use(id) {
  const old = which(); lsSet('cloud', id);
  if (old !== id) providers[old].forget();
}
export async function finish(id, code) { await providers[id].finish(code, true); use(id); }
/** null, { done } si la connexion a abouti, ou { code } à recopier dans l'app installée. */
export async function handleRedirect() {
  for (const id of ['gdrive', 'dropbox']) {
    const r = await providers[id].handleRedirect();
    if (r?.done) use(id);
    if (r) return r;
  }
  return null;
}
// Compte tout juste connecté, tant que les boards ne lui ont pas été rattachés.
export const newAccount = () => { const a = ls('pending'); return a && { switched: a !== ls('account'), known: !!ls('account') }; };
export const refuseAccount = () => { lsSet('pending', null); p().forget(); };
/** « Passer à… » a déjà tout ramené sur l'appareil : inutile de redemander à l'arrivée. */
export const prepared = (id) => lsSet('ready', id && id + ':' + Date.now());
export const isPrepared = () => { const [id, t] = (ls('ready') || '').split(':'); return id === which() && Date.now() - t < 3600e3; };
export const accountAdopted = () => { lsSet('account', ls('pending')); lsSet('pending', null); lsSet('ready', null); };
