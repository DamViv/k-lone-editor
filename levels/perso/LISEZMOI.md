# Niveaux écrits par l'éditeur PC

Ce dossier reçoit les niveaux enregistrés par l'éditeur PC (`npm run editor`, bouton « Enregistrer »), un fichier `<id>.json` par niveau, id `perso-…`. Versionné par git (choix de l'utilisateur, 20/12/2026).

- Format : exactement celui du jeu (`levels/*.json`) ; le texte se colle tel quel dans l'import du téléphone.
- Ces niveaux n'entrent PAS dans le jeu publié : l'APK n'embarque que `levels/*-NN.json` (sans sous-dossiers).
- L'éditeur n'écrit jamais un niveau invalide, ne remplace jamais un fichier sans confirmation et ne supprime rien. Supprimer un niveau : à la main.
- Voir docs/ETUDE-EDITEUR.md §7.4 et §7.5.
