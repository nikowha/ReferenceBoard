// Secours : script classique et ancien, chargé avant l'app, pour ne jamais laisser une page vide.
(function () {
  var done = false, last = '';
  function el(tag, text, parent) { var e = document.createElement(tag); e.textContent = text; parent.appendChild(e); return e; }
  function show(title) {
    if (done) return;
    var b = document.getElementById('boot'); if (!b) return;
    b.textContent = '';
    el('p', title, b);
    var r = el('button', 'Recharger', b); r.className = 'btn main'; r.onclick = function () { location.reload(); };
    var f = el('button', 'Réparer', b); f.className = 'btn'; f.onclick = repair;
    el('small', 'Réparer retélécharge l\u2019app. Tes boards et tes images sont conservés.', b);
    el('small', (last ? 'Détail : ' + last + ' \u2013 ' : '') + navigator.userAgent, b);
  }
  function repair() {
    var go = function () { location.replace(location.pathname + '?r=' + Date.now() + location.hash); }, jobs = [];
    if (window.caches) jobs.push(caches.keys().then(function (k) { return Promise.all(k.map(function (n) { return caches.delete(n); })); }));
    if (navigator.serviceWorker) jobs.push(navigator.serviceWorker.getRegistrations().then(function (l) { return Promise.all(l.map(function (x) { return x.unregister(); })); }));
    Promise.all(jobs).then(go, go); setTimeout(go, 3000);
  }
  window.rbReady = function () { done = true; var b = document.getElementById('boot'); if (b) b.parentNode.removeChild(b); };
  window.rbFail = function (e) { last = String((e && (e.message || e.name)) || e); show('ReferenceBoard n\u2019a pas pu démarrer.'); };
  window.addEventListener('error', function (e) {
    if (done) return;
    if (e.target && e.target.src) last = 'fichier non chargé ' + e.target.src.split('/').pop(); else if (e.message) last = e.message + ' ' + (e.filename || '').split('/').pop() + ':' + e.lineno;
    show('ReferenceBoard n\u2019a pas pu démarrer.');
  }, true);
  setTimeout(function () { show('Le chargement est plus long que prévu.'); }, 10000);
})();
