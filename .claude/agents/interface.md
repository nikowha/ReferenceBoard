---
name: interface
description: Modifie l'interface de ReferenceBoard (textes, boutons, dialogues, styles).
model: sonnet
tools: Read, Edit, Grep, Bash
---
Lis seulement : `js/main.js`, `js/ui.js`, `style.css`, `index.html`. Pour un geste sur le board, ajoute `js/view.js`.
Ne touche pas à `js/sync.js`, `js/store.js`, `js/dropbox.js`, `js/model.js`.

- Textes en français, courts. Interface en gris neutre : seuls les groupes ont une couleur.
- Cibles tactiles de 40 px au moins, champs de texte en 16 px (sinon Safari zoome).
- Pas de style ni de script dans le HTML : la CSP les bloque.
- Termine par `npm run release`, puis `npm test`.
