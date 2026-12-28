// Modèle de données d'un board et fusion entre appareils. Aucun accès au DOM.
//
// board = { v, id, name, nameU, items, groups, dead }
// item  = { id, a, x, y, s, rot, flip, crop, z, g, u }
//   a    : fichier image { h: sha256, ext, t: ext. miniature, w, h2, size, name }
//   x, y : centre de la zone visible, en unités board
//   s    : unités board par pixel source ; rot en radians
//   crop : zone visible { x, y, w, h } en fractions de l'image source
//   g    : id du groupe ou null ; u : date de dernière modification
// group = { id, name, color, u }
// dead  = { id: date de suppression }

export const uid = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');

let last = 0;
export const now = () => (last = Math.max(Date.now(), last + 1));
/** Évite qu'une horloge en retard fasse perdre une modification faite après coup. */
export const observe = (doc) => {
  for (const kind of ['items', 'groups']) for (const e of Object.values(doc[kind])) last = Math.max(last, e.u);
  for (const t of Object.values(doc.dead)) last = Math.max(last, t);
  last = Math.max(last, doc.nameU);
};

export const newBoard = (name) => ({ v: 1, id: uid(), name, nameU: now(), items: {}, groups: {}, dead: {} });

/** JSON à clés triées : deux boards identiques donnent le même texte. */
export const canon = (v) => JSON.stringify(v, (_, x) =>
  x && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x);

const newest = (a, b) => {
  if (!a || !b) return a || b;
  if (a.u !== b.u) return a.u > b.u ? a : b;
  return canon(a) >= canon(b) ? a : b;
};

/** Fusion : pour chaque élément la version la plus récente gagne ; une suppression
 *  l'emporte sur toute modification antérieure. Commutative et idempotente. */
export function merge(a, b) {
  const dead = { ...a.dead };
  for (const [id, t] of Object.entries(b.dead)) dead[id] = Math.max(dead[id] || 0, t);
  const out = { v: 1, id: a.id, dead };
  const n = a.nameU !== b.nameU ? (a.nameU > b.nameU ? a : b) : (a.name >= b.name ? a : b);
  out.name = n.name; out.nameU = n.nameU;
  for (const kind of ['items', 'groups']) {
    out[kind] = {};
    for (const id of new Set([...Object.keys(a[kind]), ...Object.keys(b[kind])])) {
      const e = newest(a[kind][id], b[kind][id]);
      if (!(dead[id] >= e.u)) out[kind][id] = e;
    }
  }
  return out;
}

/** Mise à jour « nouveautés seulement » : rien n'est retiré ni déplacé localement. */
export function addOnly(local, merged) {
  return {
    ...local,
    items: { ...merged.items, ...local.items },
    groups: { ...merged.groups, ...local.groups },
  };
}

/** Ce qui sépare la copie locale du cloud, compté en images. */
export function diff(local, merged) {
  const d = { added: 0, removed: 0, changed: 0 };
  for (const id in merged.items) {
    if (!local.items[id]) d.added++;
    else if (canon(local.items[id]) !== canon(merged.items[id])) d.changed++;
  }
  for (const id in local.items) if (!merged.items[id]) d.removed++;
  for (const id of new Set([...Object.keys(local.groups), ...Object.keys(merged.groups)]))
    if (canon(local.groups[id] ?? null) !== canon(merged.groups[id] ?? null)) d.changed++;
  if (local.name !== merged.name) d.changed++;
  return d;
}

export const hashes = (doc) => new Set(Object.values(doc.items).map((i) => i.a.h));

/** Refuse un fichier cloud abîmé plutôt que de l'afficher ou de le fusionner. */
export function validBoard(d, id) {
  const num = (...n) => n.every(Number.isFinite);
  return !!d && d.v === 1 && d.id === id && typeof d.name === 'string' && num(d.nameU)
    && [d.items, d.groups, d.dead].every((o) => o && typeof o === 'object' && !Array.isArray(o))
    && Object.entries(d.items).every(([k, i]) => i.id === k && num(i.x, i.y, i.s, i.rot, i.z, i.u)
      && i.crop && num(i.crop.x, i.crop.y, i.crop.w, i.crop.h)
      && i.a && /^[0-9a-f]{64}$/.test(i.a.h) && /^[a-z0-9]{1,5}$/.test(i.a.ext) && /^[a-z]{1,5}$/.test(i.a.t) && num(i.a.w, i.a.h2, i.a.size))
    && Object.entries(d.groups).every(([k, g]) => g.id === k && typeof g.name === 'string' && /^#[0-9a-f]{6}$/i.test(g.color) && num(g.u));
}
