# ReferenceBoard

PWA sans étape de compilation (modules ES), hébergée par GitHub Pages depuis `main`. Textes en français.

- `js/model.js`, `js/geom.js` : données et géométrie pures, testées par Node.
- `js/store.js`, `js/db.js` : état local et IndexedDB. `js/sync.js` : synchro et hors ligne. `js/cloud.js` choisit entre `js/dropbox.js` et `js/gdrive.js` (même interface).
- `js/view.js`, `js/images.js` : canvas, gestes, bitmaps. `js/main.js`, `js/ui.js` : interface.

Après toute modification : `npm run release` (version du service worker), puis `npm test`.

## Agents (`.claude/agents/`)
- `testeur` (Haiku) : lancer les tests. `interface` (Sonnet) : UI et textes.
- `relecteur` (Sonnet) : relire avant de publier. `moteur` (Opus) : synchro, stockage, fusion.

Donner à chaque agent la liste des fichiers utiles, pas tout le dépôt.
