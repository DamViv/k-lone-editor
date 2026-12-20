# K-LONE

Jeu de plateformes 2D néon où la mort est une ressource : chaque robot détruit laisse une carcasse qui sert de marche, de poids ou de bouclier pour le suivant. Plusieurs robots, stations d'impression, fil, boucles d'enregistrement, gravité inversée, portails.

- Tout est dessiné par le code (Canvas 2D) : aucune image, police ni son externe.
- JavaScript natif en modules ES, sans framework (seule dépendance : Capacitor, pour Android).
- Simulation déterministe (pas de temps fixe à 60 Hz, nombres entiers), ce qui permet de rejouer exactement une partie.
- Application Android emballée avec [Capacitor](https://capacitorjs.com/).

## Lancer le jeu

Il faut [Node.js](https://nodejs.org/) 22 ou plus récent.

```sh
npm ci          # installer les outils (une fois)
npm run dev     # jeu sur http://localhost:5173 (et sur l'adresse « Network » depuis un téléphone du même Wi-Fi)
npm test        # tests du moteur
npm run build   # version web dans dist/
```

Clavier : ← → ou A D pour courir, espace, ↑ ou W pour sauter, X pour se sacrifier, R pour recommencer ; boutons tactiles sur téléphone.

## Éditeur de niveaux

Les niveaux sont des fichiers JSON (ceux du jeu sont dans `levels/`). L'éditeur pour ordinateur est en construction : il sait aujourd'hui créer un niveau vide, ouvrir un fichier ou coller un texte, enregistrer, copier le texte et dire si le niveau est valide.

```sh
npm run editor         # ouvre l'éditeur dans le navigateur (serveur de développement)
npm run editor:build   # version autonome : UNE page, dist-editor/index.html, qui s'ouvre même sans serveur
```

Le jeu contient aussi un éditeur tactile (`src/editor/`).

## Organisation du code

- `src/core/` : simulation pure (aucun accès au DOM, à l'horloge ni au hasard non seedé).
- `src/render/` : dessin, qui lit l'état sans le modifier.
- `src/platform/` : entrées, boucle de jeu, audio, sauvegarde, interface.
- `src/editor/` : éditeur de niveaux.
- `levels/` : niveaux ; chacun porte une solution rejouée par les tests.
- `tools/` : solveur, outils d'écriture des niveaux et de contrôle.
- `tests/` : tests (`node --test`).
- `android/` : projet Android (Capacitor), sans clé de signature.

## Android

Avec Android Studio et son SDK installés :

```sh
npm run android:sync   # construit le jeu et le copie dans android/
npm run android:open   # ouvre le projet dans Android Studio
```

`npm run apk:debug` produit un APK de test. La signature d'une version publiable n'est pas fournie : chacun utilise sa propre clé.

## Licence

Voir [NOTICE](NOTICE), qui fait foi :

- le **code** est sous licence PolyForm Noncommercial 1.0.0 : voir [LICENSE](LICENSE) ;
- les **niveaux** (dossier `levels/`), le **nom** « K-LONE » et ses **visuels** (icône, écran de démarrage) restent réservés à l'auteur et ne sont fournis que pour faire tourner et tester le jeu ;
- les niveaux créés par un utilisateur avec l'éditeur lui appartiennent ;
- l'auteur ne prend pas de contributions de code de tiers.
