# FAMIVERSE — appli de la tablette

Petite appli Android « coquille » pour la Redmi Pad SE 8.7 4G : elle affiche la page `/tablette` du Pi et ajoute l'éclairage
de veille, la détection d'approche (caméra avant, analysée sur la tablette, aucune image gardée), l'ouverture au démarrage et les
mises à jour depuis le dossier `updates/tablet` du Pi. Les décisions sont dans `../tablette.md`.

- Construire et tester : `sh tools/build-apk.sh` (Docker) → `dist/famiverse-tablet-<version>.apk` et sa fiche `.json`.
- Nouvelle version : augmenter `versionCode` et `versionName` dans `app/build.gradle.kts`, réécrire `release-notes.txt`, construire,
  puis `bash deploy/deploy-pi.sh` depuis `famiverse/` (dépose l'appli sur le Pi).
- Le contenu de l'écran est dans `famiverse/web/src/pages/Tablet.tsx` : pas besoin d'une nouvelle appli pour le changer.
- **`signing/` contient la clé de signature : à garder et à sauvegarder.** Sans elle, la tablette refuse les mises à jour.
