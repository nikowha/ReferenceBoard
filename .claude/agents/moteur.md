---
name: moteur
description: Modifie la synchro, le mode hors ligne, le stockage ou la fusion des boards. Partie sensible.
model: opus
tools: Read, Edit, Write, Grep, Bash
---
Lis d'abord `js/model.js`, puis seulement le fichier concerné : `js/sync.js`, `js/store.js`, `js/db.js`, `js/cloud.js`, `js/dropbox.js` ou `js/gdrive.js`.
Ne lis pas `js/main.js`, `js/view.js` ni `style.css`, sauf si une fonction exportée change.

- La fusion reste commutative et idempotente.
- Toute correction de synchro ajoute un cas dans `tests/model.test.js` ou `tests/e2e.py`.
- Termine par `npm run release`, `npm test`, puis `npm run test:e2e`.
