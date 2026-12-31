// Point d'entrée : accueil, barre d'outils, dialogues, clavier, import.
import { OLD_HOST, NEW_URL } from './config.js';
import * as S from './store.js';
import * as Y from './sync.js';
import * as cloud from './cloud.js';
import * as I from './images.js';
import * as W from './view.js';
import { $, h, icon, toast, dialog, confirmBox, askText, bytes, plural } from './ui.js';

const { V } = W;
const COLORS = ['#e5484d', '#f2762e', '#f5c02c', '#5bb85d', '#2fb3a3', '#3f8efc', '#7c66dc', '#d857a8', '#a8795a', '#9a9a98'];
const mac = /Mac|iP/.test(navigator.platform), mod = mac ? '⌘' : 'Ctrl+';
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const fail = (e) => { console.error(e); toast(e?.name === 'QuotaExceededError' ? 'Stockage de l’appareil plein' : e?.message || 'Erreur inattendue'); };

// ---- navigation --------------------------------------------------------------------------
const go = (id) => { location.hash = id ? '#/b/' + id : ''; };
function route() {
  const rec = S.recs.get(/^#\/b\/([0-9a-f]{16})$/.exec(location.hash)?.[1]);
  if (V.rec && V.rec !== rec) W.closeView();
  $('home').hidden = !!rec; $('editor').hidden = !rec;
  document.title = rec ? `${rec.doc.name} – ReferenceBoard` : 'ReferenceBoard';
  if (rec) { if (V.rec !== rec) { W.openView(rec); Y.schedule(0); } bar(); tools(true); } else { $('tools').hidden = true; home(); }
}

// ---- accueil -------------------------------------------------------------------------------
const statusText = () => ({
  local: 'Sur cet appareil seulement', offline: 'Hors ligne', auth: 'Reconnecter ' + cloud.name(), error: 'Synchro en échec', ok: 'Synchronisé', idle: '',
  syncing: Y.status.tidying ? 'Rangement du cloud…' : Y.status.uploads ? `Envoi : ${plural(Y.status.uploads, 'image')}` : 'Synchro…',
}[Y.status.state]);
const offlineText = (rec) => {
  if (!rec.offline) return '';
  const d = Y.downloads.get(rec.id);
  if (d?.busy) return `HD ${d.done}/${d.total}`;
  if (d?.error || (d && d.done < d.total)) return 'HD incomplète';
  const n = rec.pending ? rec.pending.added + rec.pending.removed + rec.pending.changed : 0;
  return rec.gone ? 'Supprimé du cloud' : n ? `Hors ligne, ${plural(n, 'changement')}` : 'Hors ligne prêt';
};
const covers = new Map(); // id -> { doc, el }
function home() {
  if ($('home').hidden) return;
  const all = [...S.recs.values()].map((r) => ({ r, t: Math.max(r.doc.nameU, ...Object.values(r.doc.items).map((i) => i.u)) })).sort((a, b) => b.t - a.t);
  $('list').replaceChildren(...all.map(({ r, t }) => {
    let c = covers.get(r.id);
    if (c?.doc !== r.doc) { c = { doc: r.doc, el: h('canvas', { width: 480, height: 300 }) }; covers.set(r.id, c); W.cover(c.el, r.doc).catch(console.warn); }
    return h('div', { class: 'card' },
      h('button', { class: 'open', onclick: () => go(r.id) }, c.el, h('b', {}, r.doc.name),
        h('small', {}, [plural(Object.keys(r.doc.items).length, 'image'), new Date(t).toLocaleDateString('fr'), offlineText(r)].filter(Boolean).join(' · '))),
      h('button', { class: 'more', 'aria-label': 'Options de ' + r.doc.name, onclick: () => boardMenu(r) }, '⋯'));
  }), ...(all.length ? [] : [h('p', { class: 'none' }, 'Aucun board pour l’instant. Crées-en un, puis dépose, colle ou choisis tes images.')]));
  const n = $('notice'), k = !cloud.connected(), old = location.hostname === OLD_HOST;
  n.hidden = !k && !old;
  if (old) n.replaceChildren(h('span', {}, k && S.recs.size ? 'L’app a une nouvelle adresse. Connecte d’abord ton cloud ici pour y envoyer tes boards, puis ouvre la nouvelle.' : 'L’app a une nouvelle adresse. Quand cette page affiche « Synchronisé », continue sur la nouvelle : tes boards y reviendront en connectant le même cloud.'),
    k && S.recs.size > 0 ? h('button', { class: 'btn', onclick: settings }, 'Connecter un cloud') : '', h('a', { class: 'btn link', href: NEW_URL }, 'Nouvelle adresse'));
  else if (k) n.replaceChildren(h('span', {}, 'Tes boards restent sur cet appareil tant qu’aucun cloud n’est connecté.'), h('button', { class: 'btn', onclick: settings }, 'Connecter un cloud'));
  const s = $('home-status'); s.textContent = statusText(); s.className = 'status' + (Y.status.state === 'auth' ? ' lost' : Y.status.state === 'error' ? ' warn' : '');
}
async function newBoard() {
  const name = await askText('Nouveau board', 'Nom', '', 'Créer');
  if (name) go((await S.createBoard(name)).id);
}
const renameBoard = async (r) => { const n = await askText('Renommer le board', 'Nom', r.doc.name, 'Renommer'); if (n && S.recs.has(r.id)) { S.rename(r, n); route(); } };
const boardMenu = (r) => dialog(r.doc.name, (close) => h('div', { class: 'stack' },
  h('button', { class: 'btn', onclick: () => { close(); renameBoard(r); } }, 'Renommer'),
  h('button', { class: 'btn', onclick: () => { close(); offline(r); } }, 'Mode hors ligne…'),
  h('button', { class: 'btn', onclick: async () => {
    close();
    if (await confirmBox('Supprimer « ' + r.doc.name + ' » ?', cloud.connected() ? `Le board sera supprimé de ${cloud.name()} et des autres appareils. Son dossier et ses images vont à la corbeille du cloud.` : 'Ce board n’existe que sur cet appareil. Cette suppression est définitive.', 'Supprimer')) { await S.deleteBoard(r); home(); }
  } }, 'Supprimer…')));

// ---- barre du board ---------------------------------------------------------------------------
const tb = (name, label, title, fn, o = {}) => h('button', { title, 'aria-label': title, onclick: fn, disabled: o.disabled, 'aria-pressed': o.pressed }, icon(name), label && h('span', { class: 'l' }, label));
function bar() {
  const r = V.rec; if (!r) return;
  const lost = Y.status.state === 'auth', off = offlineText(r);
  const st = h('button', { class: 'status' + (lost ? ' lost' : Y.status.state === 'error' ? ' warn' : ''), title: Y.status.message || 'Cloud', onclick: lost && cloud.connected() ? reconnect : settings }, statusText() || 'Cloud');
  $('bar').replaceChildren(...[
    tb('back', '', 'Tous les boards', () => go()),
    tb('side', 'Groupes', sideOpen() ? 'Replier la liste des groupes' : 'Afficher la liste des groupes', () => setSide(!sideOpen()), { pressed: String(sideOpen()) }),
    h('button', { class: 'name', title: 'Renommer', onclick: () => renameBoard(r) }, h('span', {}, r.doc.name)),
    lost && st, // bien visible : la synchro est en pause
    tb('undo', '', `Annuler (${mod}Z)`, () => S.undo(r), { disabled: !S.canUndo(r) }),
    tb('redo', '', `Rétablir (${mod}${mac ? '⇧Z' : 'Y'})`, () => S.undo(r, true), { disabled: !S.canRedo(r) }),
    h('span', { class: 'grow' }),
    tb('add', 'Images', 'Ajouter des images', () => $('files').click()),
    tb('paste', 'Coller', `Coller une image (${mod}V)`, paste),
    tb('fit', 'Tout voir', 'Cadrer la sélection ou tout le board (F)', fitView),
    h('button', { title: 'Mode hors ligne', onclick: () => offline(r) }, icon('offline'), h('span', {}, off || 'Hors ligne')),
    !lost && st].filter(Boolean));
  side();
  const e = $('empty'); e.hidden = Object.keys(r.doc.items).length > 0;
  if (!e.hidden && !e.firstChild) e.append(h('p', {}, I.touchDevice ? 'Ajoute des images depuis tes photos ou tes fichiers, ou colle une image copiée.' : 'Dépose des images ici, colle-les, ou choisis des fichiers.'), h('button', { class: 'btn main', onclick: () => $('files').click() }, 'Ajouter des images'));
}
// Panneau des groupes : ouvert par défaut sur grand écran, l'état est retenu par appareil.
const narrow = () => innerWidth < 700;
let sideState; try { sideState = localStorage.getItem('rb.side'); } catch { /* état par défaut */ }
const sideOpen = () => (sideState ? sideState === '1' : innerWidth >= 1000);
function setSide(v) { sideState = v ? '1' : '0'; try { localStorage.setItem('rb.side', sideState); } catch { /* sans gravité */ } bar(); }
let sideKey = '', focused = null;
function side() {
  const el = $('side'), { items, groups } = V.rec.doc; el.hidden = !sideOpen(); if (el.hidden) return;
  const count = {}; for (const i of Object.values(items)) if (i.g) count[i.g] = (count[i.g] || 0) + 1;
  const list = Object.values(groups).filter((q) => count[q.id]).sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true }));
  const key = JSON.stringify([V.rec.id, focused, list.map((q) => [q.id, q.name, q.color, count[q.id]])]);
  if (key === sideKey) return; sideKey = key;
  el.replaceChildren(h('h2', {}, 'Groupes'), ...(list.length ? list.map((q) => {
    const dot = h('i', {}); dot.style.background = q.color;
    return h('button', { title: 'Voir ' + q.name, 'aria-current': q.id === focused ? 'true' : null, onclick: () => showGroup(q.id) }, dot, h('span', {}, q.name), h('small', { 'aria-label': plural(count[q.id], 'image') }, count[q.id]));
  }) : [h('p', {}, 'Aucun groupe. Sélectionne des images, puis touche « Grouper ».')]));
}
/** Cadre la vue sur le groupe sans toucher à la sélection en cours. */
function showGroup(gid) {
  focused = gid; if (V.crop) W.endCrop(true);
  if (narrow()) setSide(false); else side();
  W.resize(); W.fit(W.members(gid).map((id) => V.rec.doc.items[id]));
}
const fitView = () => { const s = W.selected(); W.fit(s.length ? s : undefined); };

// Mode sélection : bouton toujours visible sur le board.
const setPick = (v) => { if (V.crop) W.endCrop(true); V.multi = v; V.edit = false; V.op = 'add'; W.redraw(); tools(true); };
// Mode édition : hors de ce mode, une image ne peut qu'être déplacée.
const setEdit = (v) => { if (V.crop) W.endCrop(true); V.edit = v; V.multi = false; W.redraw(); tools(true); };
const setOp = (op) => { V.op = op; W.redraw(); picker(); };
function picker() {
  const el = $('pick'), all = Object.keys(V.rec?.doc.items || {}), n = V.sel.size;
  el.hidden = !all.length || !!V.crop; el.classList.toggle('on', V.multi);
  el.classList.toggle('edit', V.edit);
  if (V.edit) return el.replaceChildren(h('span', {}, n ? 'Mode édition' : 'Édition : touche une image'),
    h('button', { class: 'end', title: 'Quitter le mode édition (E)', onclick: () => setEdit(false) }, 'Terminer'));
  if (!V.multi) return el.replaceChildren(h('button', { title: 'Redimensionner, tourner, recadrer (E)', onclick: () => setEdit(true) }, icon('edit'), 'Éditer'), h('button', { title: 'Sélectionner plusieurs images (S)', onclick: () => setPick(true) }, icon('multi'), 'Sélectionner'));
  const op = (id, label, title) => h('button', { title, 'aria-pressed': String(V.op === id), onclick: () => setOp(id) }, label);
  el.replaceChildren(h('div', {}, h('span', { class: 'grow' }, n ? plural(n, 'sélectionnée') : 'Touche ou trace un cadre'),
    h('button', { onclick: () => W.select(n === all.length ? [] : all) }, n === all.length ? 'Aucune' : 'Tout'),
    h('button', { class: 'end', title: 'Quitter le mode sélection (Échap)', onclick: () => setPick(false) }, 'Terminer')),
    h('div', { class: 'ops', role: 'group', 'aria-label': 'Effet de la sélection' }, op('add', '+ Add', 'Ajouter à la sélection'), op('remove', '− Remove', 'Enlever de la sélection')));
}

let sig = '';
function tools(force) {
  picker();
  const s = V.rec ? W.selected() : [], t = $('tools');
  const key = [V.edit, V.crop?.id, V.group, s.length, s.some((i) => i.g), s.some((i) => i.rot)].join();
  if (key === sig && !force) return; sig = key;
  t.hidden = !s.length;
  const b = (n, label, title, fn) => h('button', { title, onclick: fn }, icon(n), label);
  if (V.crop) return t.replaceChildren(b('no', 'Annuler', 'Annuler (Échap)', () => W.endCrop(false)), b('full', 'Image entière', 'Enlever le recadrage', W.resetCrop), b('ok', 'Valider', 'Valider (Entrée)', () => W.endCrop(true)));
  t.replaceChildren(...[
    V.group ? b('group', 'Nom et couleur', 'Modifier le groupe', () => groupBox(V.group)) : b('group', 'Grouper', 'Grouper (G)', () => groupBox()),
    s.some((i) => i.g) && b('ungroup', V.group ? 'Dégrouper' : 'Sortir', V.group ? 'Retirer le cadre, garder les images' : 'Sortir du groupe', W.ungroup),
    V.edit && s.length === 1 && !V.group && b('crop', 'Recadrer', 'Recadrer (C)', () => W.startCrop(s[0].id)),
    V.edit && b('rotate', 'Tourner', 'Tourner de 90° (R)', () => W.rotate90()),
    V.edit && s.some((i) => i.rot) && b('level', 'Redresser', 'Remettre droit', W.straighten),
    V.edit && b('flip', 'Miroir', 'Miroir horizontal (H)', W.mirror),
    V.edit && s.length > 1 && b('grid', 'Ranger', 'Ranger en lignes (L)', W.arrange),
    b('front', 'Devant', 'Premier plan', () => W.raise(true)), b('behind', 'Derrière', 'Arrière-plan', () => W.raise(false)),
    b('copy', 'Dupliquer', `Dupliquer (${mod}D)`, W.duplicate), b('trash', 'Supprimer', 'Supprimer (Suppr)', W.removeSelection),
  ].filter(Boolean));
}

// ---- groupes -------------------------------------------------------------------------------------
function groupBox(gid) {
  const groups = Object.values(V.rec.doc.groups), g = V.rec.doc.groups[gid];
  let color = g?.color || COLORS.find((c) => !groups.some((q) => q.color === c)) || COLORS[groups.length % COLORS.length];
  return dialog(g ? 'Modifier le groupe' : `Grouper ${plural(W.selected().length, 'image')}`, (close) => {
    const name = h('input', { type: 'text', value: g?.name || '', maxlength: 60, autocomplete: 'off', autofocus: true });
    const custom = h('input', { type: 'color', value: color, 'aria-label': 'Autre couleur', oninput: () => pick(custom.value) });
    const sw = COLORS.map((c) => { const b = h('button', { role: 'radio', 'aria-label': 'Couleur ' + c, onclick: () => pick(c) }); b.style.background = c; b.dataset.c = c; return b; });
    const pick = (c) => { color = c; custom.value = c; for (const b of sw) b.setAttribute('aria-checked', b.dataset.c === c); };
    pick(color);
    const save = () => { const n = name.value.trim(); if (!n) return name.focus(); close(); g ? W.editGroup(gid, n, color) : W.groupSelection(n, color); };
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
    return [h('label', {}, 'Nom', name),
      !g && groups.length > 0 && h('div', {}, 'Ou ajouter à un groupe existant', h('div', { class: 'swatches' }, groups.map((q) => {
        const b = h('button', { class: 'btn', onclick: () => { close(); W.groupSelection(q.name, q.color); } }, q.name);
        b.style.cssText = `width:auto;padding:0 12px;background:${q.color};color:${W.luminance(q.color) > 0.55 ? '#1b1b1c' : '#fff'}`; return b;
      })), h('br')),
      h('div', {}, 'Couleur du cadre', h('div', { class: 'swatches', role: 'radiogroup' }, sw, custom)),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => close() }, 'Annuler'), h('button', { class: 'btn main', onclick: save }, g ? 'Enregistrer' : 'Grouper'))];
  });
}

// ---- hors ligne ------------------------------------------------------------------------------------
async function offline(rec) {
  const info = await Y.missing(rec), est = await navigator.storage?.estimate?.() || {};
  const box = h('div', {});
  const paint = () => {
    if (!S.recs.has(rec.id)) return;
    const d = Y.downloads.get(rec.id), p = rec.pending || { added: 0, removed: 0, changed: 0 };
    const update = async (full) => {
      try {
        const r = await Y.updateOffline(rec, full);
        if (r === 'gone') {
          if (full && await confirmBox('Board supprimé du cloud', 'Supprimer aussi la copie de cet appareil ?', 'Supprimer la copie')) { await S.dropLocal(rec.id); go(); } else toast('Rien à ajouter : ce board n’existe plus dans le cloud.');
        } else toast(full ? 'Copie identique au cloud.' : 'Nouveaux éléments ajoutés.');
      } catch (e) { fail(e); } paint();
    };
    box.replaceChildren(...(rec.offline ? [
      h('p', { class: 'strong' }, d?.busy ? `Téléchargement HD : ${d.done} sur ${d.total}` : !d || (d.busy && !d.total) ? 'Vérification des fichiers…' : d.error || (d.done < d.total ? 'HD incomplète' : 'Toutes les images HD sont sur cet appareil.')),
      d?.busy && h('progress', { max: d.total || 1, value: d.done }),
      d?.error && h('button', { class: 'btn', onclick: () => Y.fetchAll(rec) }, 'Reprendre'),
      h('h3', {}, 'Mettre à jour depuis le cloud'),
      h('p', {}, rec.gone ? 'Ce board a été supprimé du cloud. Ta copie est conservée.' : p.added + p.removed + p.changed
        ? `Dans le cloud : ${[p.added && plural(p.added, 'nouvelle image', 'nouvelles images'), p.removed && plural(p.removed, 'image supprimée', 'images supprimées'), p.changed && plural(p.changed, 'élément modifié', 'éléments modifiés')].filter(Boolean).join(', ')}.`
        : 'Aucun changement connu dans le cloud.'),
      h('div', { class: 'stack' },
        h('button', { class: 'choice', onclick: () => update(false) }, h('b', {}, 'Ajouter les nouveautés'), h('span', {}, 'Ne retire et ne déplace rien sur cet appareil.')),
        h('button', { class: 'choice', onclick: () => update(true) }, h('b', {}, 'Tout resynchroniser'), h('span', {}, 'Copie identique au cloud, suppressions et déplacements compris.'))),
      h('h3', {}, 'Mode hors ligne'),
      h('button', { class: 'btn', onclick: async () => { await Y.setOffline(rec, false); paint(); } }, 'Désactiver et libérer la place'),
    ] : [
      h('p', {}, 'Télécharge toutes les images en HD sur cet appareil. Le board reste alors tel quel jusqu’à ce que tu choisisses de le mettre à jour.'),
      h('p', { class: 'strong' }, `À télécharger : ${bytes(info.bytes)}` + (est.quota ? `, place disponible : ${bytes(Math.max(0, est.quota - est.usage))}` : '')),
      I.touchDevice && !installed() && h('p', { class: 'strong' }, 'Sur iPad, ajoute d’abord l’app à l’écran d’accueil (Partager → Sur l’écran d’accueil). Dans un onglet Safari, les données peuvent être effacées après 7 jours sans visite.'),
      h('button', { class: 'btn main', onclick: async () => { Y.setOffline(rec, true).catch(fail); paint(); } }, 'Rendre disponible hors ligne'),
    ]).filter(Boolean));
  };
  const l = (e) => { if (!e.detail || e.detail === rec) paint(); };
  S.bus.addEventListener('download', l); S.bus.addEventListener('doc', l);
  await dialog(rec.doc.name, (close) => { paint(); return [box, h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => close() }, 'Fermer'))]; });
  S.bus.removeEventListener('download', l); S.bus.removeEventListener('doc', l);
}

// ---- réglages ------------------------------------------------------------------------------------------
async function settings() {
  const est = await navigator.storage?.estimate?.() || {}, kept = await navigator.storage?.persisted?.(), on = cloud.connected();
  return dialog('Réglages', (close) => {
    const other = cloud.which() === 'gdrive' ? 'dropbox' : 'gdrive', out = [h('h3', {}, on ? cloud.name() : 'Cloud')];
    if (on) out.push(h('p', { class: 'strong' }, statusText() || 'Connecté'), Y.status.message && h('p', {}, Y.status.message),
      h('div', { class: 'stack' },
        cloud.usable() ? h('button', { class: 'btn', onclick: () => { close(); I.retry(); Y.schedule(0); } }, 'Synchroniser maintenant') : h('button', { class: 'btn main', onclick: () => { close(); reconnect(); } }, 'Reconnecter ' + cloud.name()),
        h('button', { class: 'btn', onclick: () => { close(); switchCloud(other); } }, 'Passer à ' + cloud.providers[other].name + '…'),
        h('button', { class: 'btn', onclick: async () => { close(); await cloud.disconnect(); await Y.sync(); route(); } }, 'Déconnecter cet appareil')));
    else out.push(h('p', {}, 'Choisis où garder tes boards et tes images. Utilise le même cloud sur tous tes appareils.'), h('div', { class: 'stack' },
      h('button', { class: 'choice', onclick: () => { close(); connectBox('dropbox'); } }, h('b', {}, 'Dropbox'), h('span', {}, 'Une seule connexion par appareil, puis tout est automatique.')),
      h('button', { class: 'choice', onclick: () => { close(); connectBox('gdrive'); } }, h('b', {}, 'Google Drive'), h('span', {}, 'À reconnecter environ toutes les heures d’utilisation.'))));
    out.push(h('h3', {}, 'Stockage de cet appareil'), h('p', {}, est.quota ? `${bytes(est.usage)} utilisés sur ${bytes(est.quota)} possibles. ` : '', kept ? 'Le stockage est protégé contre l’effacement automatique.' : 'Le navigateur peut effacer ces données s’il manque de place. Installer l’app réduit ce risque.'),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => close() }, 'Fermer')));
    return out.filter(Boolean);
  });
}
const HELP = {
  dropbox: { url: 'https://www.dropbox.com/developers/apps', site: 'dropbox.com/developers/apps', what: 'Crée une app avec l’accès « App folder », puis colle sa clé « App key ».', label: 'Clé d’app (App key)' },
  gdrive: { url: 'https://console.cloud.google.com/auth/clients', site: 'console.cloud.google.com', what: 'Crée un client OAuth de type « Application Web », puis colle son « ID client ».', label: 'ID client Google' },
};
const leave = async (id) => { await S.flush(); location.href = await cloud.providers[id].authUrl(false); };
const reconnect = () => leave(cloud.which()).catch(fail);
function connectBox(id) {
  const p = cloud.providers[id], t = HELP[id], built = p.builtinKey();
  return dialog('Connecter ' + p.name, (close) => {
    const key = h('input', { type: 'text', value: (id === 'gdrive' ? p.clientId() : p.appKey()), autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: 120 });
    const need = () => { const k = key.value.trim(); if (built) return true; if (!p.validKey(k)) { toast(`Colle d’abord : ${t.label}.`); key.focus(); return false; } p.setKey(k); return true; };
    return [!built && h('p', {}, 'Va sur ', h('a', { href: t.url, target: '_blank', rel: 'noopener' }, t.site), '. ' + t.what + ' Adresse de redirection à y déclarer :'),
      !built && h('p', {}, h('code', {}, cloud.redirectUri())),
      h('label', { hidden: built }, t.label, key),
      h('div', { class: 'stack' }, h('button', { class: 'btn main', onclick: () => { if (need()) leave(id).catch(fail); } }, 'Se connecter à ' + p.name),
        h('button', { class: 'btn', onclick: () => { if (need()) { close(); codeBox(id).catch(fail); } } }, 'Se connecter avec un code')),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => close() }, 'Annuler'))].filter(Boolean);
  });
}
async function codeBox(id) {
  const p = cloud.providers[id], url = await p.authUrl(true);
  return dialog('Connexion avec un code', (close) => {
    const code = h('input', { type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    return [h('p', {}, '1. ', h('a', { href: url, target: '_blank', rel: 'noopener' }, `Ouvre ${p.name} et autorise l’app`), '. 2. Copie le code affiché et colle-le ici.'), h('label', {}, 'Code', code),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => close() }, 'Annuler'), h('button', { class: 'btn main', onclick: async () => {
        try { const ok = await Y.exclusive(async () => { await cloud.finish(id, code.value); return acceptAccount(); }); if (ok) { $('dlg').close(); toast(p.name + ' connecté.'); } route(); I.retry(); await Y.sync(); Y.resumeDownloads(); } catch (e) { fail(e); }
      } }, 'Connecter'))];
  });
}
/** Compte différent du précédent : les boards d'ici y seront copiés, donc on demande d'abord. */
async function acceptAccount() {
  const a = cloud.newAccount();
  if (a?.switched && !cloud.isPrepared() && [...S.recs.values()].some((r) => r.rev)) {
    const n = (await Y.absent()).length;
    if ((a.known || n) && !await confirmBox('Compte différent', `Tu es maintenant sur un autre compte (${cloud.name()}). Les boards de cet appareil y seront copiés.`
      + (n ? ` Attention : ${plural(n, 'image HD n’est pas', 'images HD ne sont pas')} sur cet appareil et y manqueront. Pour tout transférer, annule, reviens à l’ancien compte et utilise « Passer à… » dans Réglages.` : ''), 'Copier ici')) { cloud.refuseAccount(); return false; }
  }
  await Y.adopt(); return true;
}
/** Retour de Google dans une autre fenêtre que l'app : le code passe par le presse-papiers. */
const showCode = (code) => dialog('Code de connexion', (close) => {
  const i = h('input', { type: 'text', value: code, readonly: true });
  return [h('p', {}, 'Si tu viens de l’app installée, copie ce code et colle-le dans « Se connecter avec un code ». Il donne accès aux fichiers de l’app pendant une heure : ne l’envoie à personne.'), h('label', {}, 'Code', i),
    h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => close() }, 'Fermer'), h('button', { class: 'btn main', onclick: async () => {
      try { await navigator.clipboard.writeText(code); toast('Code copié. Reviens dans l’app.'); } catch { i.select(); toast('Copie le texte sélectionné.'); }
    } }, 'Copier'))];
});
async function switchCloud(id) {
  const p = cloud.providers[id], from = cloud.name();
  if (!await confirmBox(`Passer à ${p.name} ?`, `L’app télécharge d’abord toutes tes images HD ici, puis les enverra vers ${p.name}. Les boards hors ligne sont mis à jour. Rien n’est supprimé de ${from}. Garde l’app ouverte pendant l’opération, puis fais le même changement sur tes autres appareils.`, 'Continuer')) return;
  let ready = false, closed = false;
  const box = h('p', { class: 'strong' }, 'Préparation…'), bar = h('progress', { max: 1, value: 0 });
  dialog(`Passer à ${p.name}`, () => [box, bar]).then(() => { closed = !ready; });
  try {
    const lost = await Y.gather((n, all) => { if (closed) throw new Error('Changement de cloud annulé.'); box.textContent = all ? `Images récupérées : ${n} sur ${all}` : 'Tout est déjà sur cet appareil.'; bar.max = all || 1; bar.value = all ? n : 1; });
    if (closed) throw new Error('Changement de cloud annulé.');
    ready = true;
    if (lost.length && !await confirmBox('Images introuvables', `${plural(lost.length, 'image manque', 'images manquent')} déjà dans ${from} : ${lost.slice(0, 3).join(', ')}${lost.length > 3 ? '…' : ''}. Continuer sans ?`, 'Continuer')) return S.holdHd(false);
    cloud.prepared(id); connectBox(id);
  } catch (e) { if (!closed) $('dlg').close(); S.holdHd(false); fail(e); }
}

// ---- import -----------------------------------------------------------------------------------------------
let importing = false;
async function add(files, at) {
  const rec = V.rec, list = [...files].filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|avif|bmp|heic|heif|tiff?|svg)$/i.test(f.name));
  if (!rec) return;
  if (!list.length) return toast('Aucune image dans ce contenu.');
  if (importing) return toast('Un import est déjà en cours.');
  importing = true; if (V.crop) W.endCrop(true);
  const ok = [], bad = [];
  try {
    for (const [k, f] of list.entries()) {
      if (list.length > 3) toast(`Import ${k + 1} sur ${list.length}…`);
      try { ok.push(await I.ingest(f)); } catch (e) { bad.push(`${f.name} : ${e.name === 'QuotaExceededError' ? 'stockage plein' : e.message}`); }
    }
  } finally { importing = false; }
  if (ok.length && V.rec === rec) W.addImages(ok, at);
  if (bad.length) toast(`${plural(bad.length, 'image refusée', 'images refusées')}. ${bad[0]}`); else if (list.length > 3) toast(`${plural(ok.length, 'image ajoutée', 'images ajoutées')}.`);
}
async function paste() {
  try {
    const files = [];
    for (const it of await navigator.clipboard.read()) { const t = it.types.find((x) => x.startsWith('image/')); if (t) files.push(new File([await it.getType(t)], 'image collée', { type: t })); }
    files.length ? add(files) : toast('Le presse-papiers ne contient pas d’image.');
  } catch { toast(I.touchDevice ? 'Collage refusé par le navigateur.' : `Utilise ${mod}V pour coller.`); }
}
$('files').addEventListener('change', (e) => { const f = [...e.target.files]; e.target.value = ''; add(f); });
document.addEventListener('paste', (e) => { if (V.rec && !$('dlg').open && e.clipboardData.files.length) { e.preventDefault(); add(e.clipboardData.files); } });
let depth = 0; const drop = (v) => document.body.classList.toggle('drop', v && !!V.rec);
document.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; drop(true); });
document.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; drop(false); } });
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault(); depth = 0; drop(false); if (!V.rec) return;
  const r = $('board').getBoundingClientRect();
  if (e.dataTransfer.files.length) add(e.dataTransfer.files, W.toWorld(e.clientX - r.left, e.clientY - r.top));
  else toast('Ce site ne transmet pas l’image. Fais « Copier l’image », puis colle-la ici.');
});

const editing = (f) => () => (V.edit ? f() : V.sel.size && toast('Passe en mode édition pour modifier l’image.', () => setEdit(true), 'Éditer'));
// ---- clavier -------------------------------------------------------------------------------------------------
document.addEventListener('keydown', (e) => {
  if (!V.rec || $('dlg').open || /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  const k = e.key.toLowerCase(), m = e.ctrlKey || e.metaKey; let f;
  if (e.code === 'Space' && e.target.tagName !== 'BUTTON') f = () => W.setSpace(true);
  else if (V.crop) f = { escape: () => W.endCrop(false), enter: () => W.endCrop(true) }[k];
  else if (m) f = { z: () => S.undo(V.rec, e.shiftKey), y: () => S.undo(V.rec, true), a: () => W.select(Object.keys(V.rec.doc.items)), d: W.duplicate, 0: () => W.fit() }[k];
  else f = { delete: W.removeSelection, backspace: W.removeSelection, escape: () => (V.multi ? setPick(false) : V.edit && !V.sel.size ? setEdit(false) : W.select([])), e: () => setEdit(!V.edit), s: () => setPick(!V.multi), f: fitView, r: editing(() => W.rotate90(e.shiftKey ? -1 : 1)), h: editing(W.mirror), l: editing(W.arrange),
    c: editing(() => W.selected().length === 1 && W.startCrop(W.selected()[0].id)), g: () => W.selected().length && groupBox(V.group) }[k];
  if (f) { e.preventDefault(); f(); }
});
document.addEventListener('keyup', (e) => { if (e.code === 'Space') W.setSpace(false); });
window.addEventListener('blur', () => W.setSpace(false));

// ---- démarrage --------------------------------------------------------------------------------------------------
S.on('doc', (r) => { if (r === V.rec) { W.refresh(); bar(); } else home(); });
S.on('selection', () => tools());
S.on('history', bar); S.on('boards', route); S.on('status', () => { bar(); home(); });
S.on('download', () => { bar(); home(); }); S.on('editgroup', groupBox);
S.on('edited', () => Y.schedule()); S.on('error', fail);
window.addEventListener('hashchange', route);
$('new').onclick = () => newBoard().catch(fail); $('settings').onclick = settings; $('home-status').onclick = () => (Y.status.state === 'auth' && cloud.connected() ? reconnect() : settings());
document.addEventListener('visibilitychange', () => { if (!S.owned()) return; if (document.hidden) { S.flush().catch(fail); if (Y.status.state !== 'local') Y.sync(); } else Y.schedule(0); });
window.addEventListener('pagehide', () => S.flush().catch(() => {}));
window.addEventListener('online', () => { I.retry(); Y.schedule(0); Y.resumeDownloads(); });
window.addEventListener('offline', () => Y.sync());
setInterval(() => { if (!document.hidden) Y.sync(); }, 60000);

function paused() {
  if ($('dlg').open) $('dlg').close();
  document.body.append(h('div', { id: 'paused' }, h('p', {}, 'ReferenceBoard a été ouvert dans une autre fenêtre. Celle-ci est en pause.'), h('button', { class: 'btn main', onclick: () => location.reload() }, 'Continuer ici')));
}
S.on('lost', paused);
window.addEventListener('storage', (e) => { if (e.key === 'rb.owner') S.owned(); });
async function worker() {
  if (!('serviceWorker' in navigator)) return;
  const had = !!navigator.serviceWorker.controller, reg = await navigator.serviceWorker.register('sw.js');
  const offer = () => reg.waiting && had && toast('Nouvelle version prête.', async () => { await S.flush(); reg.waiting.postMessage('activer'); }, 'Recharger');
  offer(); reg.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', offer));
  if (had) navigator.serviceWorker.addEventListener('controllerchange', () => location.reload());
}
async function boot() {
  S.claim(); await S.load();
  let back = null; try { back = await cloud.handleRedirect(); } catch (e) { fail(e); }
  route(); window.rbReady?.();
  if (cloud.newAccount() && !await acceptAccount()) { back = null; route(); } if (back?.done) toast(cloud.name() + ' connecté.'); if (back?.code) showCode(back.code);
  worker().catch(console.warn);
  await Y.sync(); Y.resumeDownloads();
}
boot().catch((e) => { console.error(e); window.rbFail?.(e); });
