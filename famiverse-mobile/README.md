# FAMIVERSE — appli mobile Android

Appli « coquille » pour les téléphones de la famille (décisions de Papa du 18 déc. 2026) : elle ouvre FAMIVERSE **d'abord par le
Wi-Fi de la maison** (adresse https du Pi, certificat de la maison), **sinon par Tailscale**. Si rien ne répond, elle explique pourquoi
(Tailscale pas installé, éteint, autre VPN allumé, maison injoignable) et réessaie toute seule. L'étude : `../appli-mobile-etude.md`.

- Construire et tester : `sh tools/build-apk.sh` (Docker) → `dist/famiverse-mobile-<version>.apk` et sa fiche `.json`.
- Captures des écrans d'avertissement : `gradle testDebugUnitTest` (même atelier Docker) → `app/screenshots/`.
- Nouvelle version : augmenter `versionCode` et `versionName` dans `app/build.gradle.kts`, réécrire `release-notes.txt`, construire,
  puis `bash deploy/deploy-pi.sh` depuis `famiverse/` (dépose l'appli dans `updates/mobile` du Pi ; page ☰ Plus → 📱 Appli Android).
- Le contenu vient du Pi (pages web de FAMIVERSE) : pas besoin d'une nouvelle appli pour le changer.
- **`signing/` contient la clé de signature, les adresses (Tailscale et maison) et les certificats publics de la maison : à garder, à sauvegarder, jamais publié.** Sans la clé,
  les téléphones refusent les mises à jour.
