# ReferenceBoard

Board infini d'images de référence, dans l'esprit de PureRef. PWA pour Windows 11, Linux, Mac et iPad. Les images et les boards sont stockés dans **ton** Dropbox ou **ton** Google Drive ; aucun serveur intermédiaire.

## Mise en route (une fois)

1. **Héberger l'app** : sur GitHub, *Settings → Pages → Deploy from a branch → `main` / `(root)`*. L'app arrive sur `https://nikowha.github.io/ReferenceBoard/` (ancienne adresse ; l'actuelle est <https://referenceboard.neekau.workers.dev/>).
   **Ou sur Cloudflare** (gratuit, utile si `github.io` est bloqué) : *Workers & Pages → Create application → Import a repository*, choisis `ReferenceBoard`, garde le nom `referenceboard` et laisse la commande de build vide. La configuration est dans `wrangler.jsonc` ; seuls les fichiers de l'app sont mis en ligne (`.assetsignore`). N'active pas *Web Analytics* : son script modifierait la page et empêcherait le mode hors ligne.
2. **Créer l'app Dropbox** : [dropbox.com/developers/apps](https://www.dropbox.com/developers/apps) → *Create app* → *Scoped access* → **App folder**.
   - Onglet *Permissions* : coche `files.content.read` et `files.content.write`, puis *Submit*.
   - Onglet *Settings* → *Redirect URIs* : ajoute l'adresse exacte affichée dans les Réglages de ReferenceBoard.
   - Copie la **App key**. L'*App secret* ne sert pas : ne le mets nulle part.
   **Ou Google Drive** (accès à renouveler d'un toucher environ toutes les heures) :
   - [console.cloud.google.com](https://console.cloud.google.com/projectcreate) : crée un projet, puis active [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com).
   - [Écran d'autorisation](https://console.cloud.google.com/auth/overview) : type *Externe*, puis *Audience → Publier l'application*. Sinon, ajoute ton adresse comme utilisateur test.
   - [Clients](https://console.cloud.google.com/auth/clients) → *Application Web*. Origine JavaScript : `https://nikowha.github.io`. URI de redirection : `https://nikowha.github.io/ReferenceBoard/`.
   - Copie l'**ID client**. Le *code secret* ne sert pas : ne le mets nulle part.
3. **Connecter** : dans l'app, *Réglages* → colle la clé → *Se connecter à Dropbox*. Pour ne pas la recoller sur chaque appareil, écris-la dans `js/config.js` (elle est publique par nature), puis `npm run release`.
4. **Installer** : Chrome ou Edge, icône d'installation dans la barre d'adresse ; Safari sur Mac, *Fichier → Ajouter au Dock* ; iPad, *Partager → Sur l'écran d'accueil*. Sur iPad, connecte Dropbox **après** l'installation. Si le retour de Dropbox échoue, utilise *Se connecter avec un code*.

## Utilisation

| Action | Souris / clavier | Tactile |
|---|---|---|
| Se déplacer | clic molette, clic droit ou Espace + glisser | glisser hors sélection, ou à deux doigts |
| Zoomer | molette, pincer le trackpad | pincer |
| Sélectionner plusieurs images | tracer un cadre, Maj + clic, ou bouton *Sélectionner* | bouton *Sélectionner*, puis toucher les images une à une ou tracer un cadre ; *Add* ajoute, *Remove* enlève |
| Déplacer un groupe | glisser son titre ou sa bordure | idem |
| Redimensionner, tourner, recadrer | bouton *Éditer* (`E`), puis poignées | idem |
| Aller à un groupe | bouton *Groupes*, puis son nom dans la liste à gauche | idem |
| Voir une image de près | double-clic | double toucher |

Raccourcis : `S` mode sélection, `E` mode édition, `G` grouper ; en mode édition : `C` recadrer, `R` tourner de 90°, `H` miroir, `L` ranger ; `F` cadrer, `Suppr`, `Ctrl/⌘ + Z / Y / D / A`.

## Choix faits

- **Groupes** : créés à la main. Donner un nom déjà utilisé ajoute les images au groupe existant. Le cadre suit ses images ; sa couleur se choisit dans une palette ou librement.
- **Images** : miniature de 512 px à l'affichage, HD téléchargée quand le zoom la rend utile. Recadrage et rotation ne modifient jamais le fichier d'origine.
- **Hors ligne** : le board complet est téléchargé en HD et ne change plus tout seul. Tes modifications partent quand même vers le cloud. Deux mises à jour possibles :
  - *Ajouter les nouveautés* : rien n'est retiré ni déplacé sur l'appareil ;
  - *Tout resynchroniser* : copie identique au cloud, suppressions comprises.
- **Conflits** : fusion image par image, la modification la plus récente gagne.
- **Google Drive** : portée `drive.file`, l'app ne voit que les fichiers qu'elle a créés. Un seul cloud à la fois par appareil ; *Réglages → Passer à…* transfère tout.
- **Rangement du cloud** : un dossier par board, `Nom du board [identifiant]`, avec `board.json`, `images/` et `thumbs/`. Renommer le board renomme son dossier. Ne rien renommer ni déplacer à la main.
- **Authentification** : OAuth PKCE de Dropbox, sans secret. L'app ne voit que son dossier `Applications/<nom de l'app>`.

## Limites connues

- iPad : Safari peut effacer après 7 jours sans visite les données d'un site **non installé**. Installe l'app.
- 145 Mo par image au maximum. Les GIF s'affichent sans animation. HEIC et TIFF sont convertis en JPEG si l'appareil sait les lire.
- Supprimer une image d'un board ne supprime pas son fichier dans le cloud ; supprimer le board met tout son dossier à la corbeille.
- Une seule fenêtre active par navigateur : la dernière ouverte prend la main, l'autre se met en pause.

## Développement

Aucune compilation. `npm start` puis <http://localhost:8080>. Après une modification : `npm run release`, `npm test`, `npm run test:e2e`.
