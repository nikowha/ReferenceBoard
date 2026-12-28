// Ce que les clouds partagent : réglages par appareil, erreurs, adresse de retour.
export const ls = (k) => { try { return localStorage.getItem('rb.' + k); } catch { return null; } };
export const lsSet = (k, v) => { try { v == null ? localStorage.removeItem('rb.' + k) : localStorage.setItem('rb.' + k, v); } catch { /* stockage bloqué */ } };

export class AuthError extends Error {}
/** rev : version actuelle du fichier dans le cloud, si elle est connue. */
export class ConflictError extends Error { constructor(m, rev) { super(m); this.rev = rev; } }
export class NotFoundError extends Error {}

export const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, '');
export const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const random = (n) => b64(crypto.getRandomValues(new Uint8Array(n)));
export const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

// Rangement : un dossier par board, « Nom du board [identifiant] », qui contient
// board.json, images/ et thumbs/. L'identifiant entre crochets fait foi, le nom est pour l'humain.
export const folderName = (id, name) => {
  const clean = Array.from(name.normalize('NFC').replace(/[\/\\:*?"<>|[\]\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 60).join('').replace(/[. ]+$/, '');
  return `${clean || 'Board'} [${id}]`;
};
export const folderId = (name) => / \[([0-9a-f]{16})\]$/.exec(name)?.[1];
