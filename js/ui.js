// Petits outils d'interface : éléments, icônes, dialogues, messages.
export const $ = (id) => document.getElementById(id);
export function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v; else if (k === 'value') e.value = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat().filter((x) => x != null && x !== false)); return e;
}
const P = {
  side: 'M4 4h16v16H4zM10 4v16', edit: 'M4 20l1-5L16 4l4 4L9 19zM14 6l4 4', back: 'M15 5l-7 7 7 7', undo: 'M9 7L4 12l5 5M4 12h10a6 6 0 0 1 6 6', redo: 'M15 7l5 5-5 5M20 12H10a6 6 0 0 0-6 6',
  add: 'M12 5v14M5 12h14', paste: 'M9 4h6v3H9zM9 5H6v15h12V5h-3', fit: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  multi: 'M4 4h10v10H4zM17 9h3v11H9v-3', offline: 'M12 4v10M8 10l4 4 4-4M5 19h14', group: 'M4 8V4h6l1 4M4 8h16v12H4z',
  ungroup: 'M4 8h16v12H4zM9 14h6', crop: 'M7 3v14h14M3 7h14v14', rotate: 'M19 12a7 7 0 1 1-2-5M19 3v5h-5', level: 'M3 12h18M7 8v8M17 8v8',
  flip: 'M12 4v16M9 7L4 17h5zM15 7l5 10h-5z', grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  front: 'M12 19V6M7 11l5-5 5 5M5 3h14', behind: 'M12 5v13M7 13l5 5 5-5M5 21h14', copy: 'M8 8h12v12H8zM16 8V4H4v12h4',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', ok: 'M5 13l4 4L19 7', no: 'M6 6l12 12M18 6L6 18', full: 'M4 4h16v16H4z',
};
export function icon(n) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS(s.namespaceURI, 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', P[n]); s.append(p); return s;
}

let timer;
export function toast(text, action, label) {
  const t = $('toast'); clearTimeout(timer);
  t.replaceChildren(h('span', {}, text), ...(action ? [h('button', { onclick: () => { t.hidden = true; action(); } }, label)] : []));
  t.hidden = false; if (!action) timer = setTimeout(() => { t.hidden = true; }, 4500);
}

let settle = null;
/** Ouvre un dialogue ; build(close) renvoie son contenu. Résout avec la valeur passée à close. */
export function dialog(title, build) {
  const d = $('dlg');
  if (!d.showModal) { // iPadOS avant 15.4 : <dialog> n'existe pas
    d.close = () => { d.removeAttribute('open'); d.onclose?.(); };
    Object.defineProperty(d, 'open', { configurable: true, get: () => d.hasAttribute('open') });
    d.classList.add('old');
  }
  if (d.open) d.close();
  settle?.(); // un dialogue remplacé se termine sans réponse
  return new Promise((ok) => {
    const done = settle = (v) => { if (settle === done) settle = null; ok(v); };
    const close = (v) => { done(v); d.close(); };
    d.replaceChildren(h('h2', {}, title), ...[build(close)].flat().filter(Boolean));
    // L'événement « close » arrive en différé : celui du dialogue précédent est ignoré.
    d.onclose = () => { if (!d.open) done(); };
    d.onclick = (e) => { if (e.target === d) { const r = d.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close(); } };
    if (d.showModal) d.showModal(); else d.setAttribute('open', '');
  });
}
export const confirmBox = (title, text, yes) => dialog(title, (close) => [
  h('p', {}, text), h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => close(false) }, 'Annuler'), h('button', { class: 'btn main', onclick: () => close(true) }, yes)),
]);
export const askText = (title, label, value, yes) => dialog(title, (close) => {
  const i = h('input', { type: 'text', value, maxlength: 80, autofocus: true, autocomplete: 'off' });
  const go = () => i.value.trim() && close(i.value.trim());
  i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
  queueMicrotask(() => i.select());
  return [h('label', {}, label, i), h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => close() }, 'Annuler'), h('button', { class: 'btn main', onclick: go }, yes))];
});
export const bytes = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1).replace('.', ',') + ' Go' : n >= 1e6 ? Math.round(n / 1e6) + ' Mo' : Math.ceil(n / 1e3) + ' Ko');
export const plural = (n, s, p = s + 's') => `${n} ${n > 1 ? p : s}`;
