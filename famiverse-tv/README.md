# FAMIVERSE TV — application Android TV

Écran de veille familial pour les box Android TV. Projet à part de FAMIVERSE : il ne fait que **lire** les données du Pi et ne modifie jamais rien.
Cahier des charges validé par Papa le 10 décembre 2026 (voir `FAMIVERSE TV.md` à la racine).

## Ce que fait l'application

- **Écran de veille** (« DreamService » d'Android) : Android le lance tout seul après le délai réglé sur la box (15 minutes), jamais pendant une vidéo.
  **N'importe quelle touche** de la télécommande le ferme aussitôt.
- **Diaporama** : moitié écrans FAMIVERSE, moitié photos. Ordre du cahier des charges : message des parents, anniversaire du jour, « Bonnes vacances ! »,
  objectif atteint, nouveau niveau, nouveaux badges, « Encore un petit effort ! » (20 XP ou moins du niveau suivant), vue familiale, chaque enfant
  (niveau, XP, pièces, badges, dernières réussites), offres (prix spécial, jours restants, stock), anniversaires à venir, comptes à rebours.
- **Jamais de classement** entre les enfants. Jamais d'oublis, de pénalités ni d'humeur.
- **Style** : violet, bleu profond, turquoise, cartes « verre » ; plus sombre le soir ; **mode calme** la nuit (moins de lumière, pas d'animation,
  écrans deux fois plus longs, ni message ni offres).
- **Horloge et date** toujours visibles, à la place choisie par les parents. Rappel du coucher 30 minutes avant.
- **Langue** : alterner français / arabe (par défaut), ou une seule langue.
- **Secours** : le dernier affichage et les photos restent sur la box. Si le Pi ne répond plus (même après un redémarrage de la box),
  la télé continue d'afficher ce qu'elle avait, avec un petit point rouge en bas.
- Tous les réglages se font dans FAMIVERSE : **Accueil → 📺 Télé** (rien à régler sur la box à part l'adresse ; le couplage se fait en scannant un QR code).

## Installer sur une box (à faire par Papa, à la maison)

1. Copier `dist/famiverse-tv-1.1.0.apk` sur une clé USB, ou l'envoyer avec l'application « Send files to TV ».
   Pour une box qui a déjà la version 1.0.0 : installer la 1.1.0 **par-dessus** (même clé de signature) ; la box reste reliée.
2. Sur la box : autoriser l'installation d'applications inconnues pour le gestionnaire de fichiers utilisé, puis ouvrir l'APK.
3. Ouvrir **FAMIVERSE TV** (dans la liste des applications). Adresse du Pi : `http://192.168.1.222:8090` (déjà remplie).
4. **Couplage par QR code** (version 1.1.0, décision de Papa du 11 déc. 2026) : une box pas encore reliée affiche tout de suite un QR code
   (sinon : **Nouveau QR code**). Le scanner avec l'appareil photo du téléphone d'un parent → FAMIVERSE s'ouvre (se connecter si besoin)
   → nommer la box (« Salon ») → **Relier**. La box se relie toute seule en quelques secondes : « ✅ Reliée ».
   - Si le téléphone n'arrive pas à scanner : dans FAMIVERSE → **📺 Télé → Taper le code affiché à l'écran**, entrer les 6 caractères montrés sous le QR code.
   - Le QR code vaut 10 minutes ; ensuite la box en affiche un nouveau toute seule.
   - Le QR code ouvre l'adresse **https** du Pi (port 8443) : le téléphone doit accepter le certificat de FAMIVERSE (comme pour l'appli installée sur le téléphone).
   - Ancienne méthode, toujours possible : **📺 Télé → Relier une box** dans FAMIVERSE, puis taper ce code sur la box et **Relier et tester**.
5. **Réglages de l'écran de veille** → Écran de veille : **FAMIVERSE TV** ; « Démarrer après » : **15 minutes**.
6. **Voir l'écran maintenant** pour vérifier (une touche pour sortir).

### Mi Box S 3e génération (Google TV)

Google TV cache le choix de l'écran de veille. Il faut l'activer une fois depuis le PC (❓ à vérifier sur la box lors de l'essai) :

1. Sur la box : Paramètres → Système → À propos → cliquer 7 fois sur « Build Android TV OS » (mode développeur),
   puis Paramètres → Système → Options pour les développeurs → **Débogage USB / réseau** : activé.
2. Sur le PC (l'application « Platform Tools » d'Android est dans l'atelier Docker) :

```
adb connect <adresse de la box>
adb shell settings put secure screensaver_components com.famiverse.maison.tv/com.famiverse.tv.FamiverseDream
adb shell settings put secure screensaver_enabled 1
adb shell settings put system screen_off_timeout 900000
```

`900000` = 15 minutes en millisecondes.

## Construire l'APK (sur le PC, avec Docker seulement)

```
sh tools/build-apk.sh
```

- Construit l'atelier Docker la première fois (JDK 17, SDK Android 34, Gradle 8.7), lance les 10 tests de logique, puis produit `dist/famiverse-tv-<version>.apk`.
- **Clé de signature** : créée la première fois dans `signing/`. **À sauvegarder** (clé USB, coffre) : sans elle, impossible de mettre à jour
  l'application sur les box (il faudrait la désinstaller et la relier de nouveau). Ne jamais la publier.
- Captures des écrans (dessinées sur le PC, sans box) : `gradle testDebugUnitTest` dans l'atelier → `app/screenshots/`.

Pour une nouvelle version : augmenter `versionCode` et `versionName` dans `app/build.gradle.kts`, écrire ce qui change dans
`release-notes.txt` (une ou deux phrases, montrées sur la box), puis `sh tools/build-apk.sh`. Le script crée l'appli **et sa fiche**
(`dist/famiverse-tv-<version>.apk` et `.json`).

### Mises à jour depuis le Pi (à partir de la 1.1.0, décisions de Papa du 11 déc. 2026)
- À chaque « déploie », `deploy/deploy-pi.sh` dépose la dernière appli construite (et sa fiche) dans le dossier **`updates/tv`** des
  données du Pi (`/DATA/AppData/famiverse/data/updates/tv`). Plus tard, la tablette aura **`updates/tablet`**. Le Pi garde la dernière
  version et la précédente. Ce dossier n'est pas dans les sauvegardes : il se refait depuis le PC.
- Les parents reçoivent une notification (« Nouvelle version … disponible »). Dans **📺 Télé**, chaque box montre sa version :
  « ✅ à jour » ou « ⬆️ mise à jour … en attente ».
- Sur l'écran de veille : petit rappel discret en bas à droite (« Mise à jour … disponible : ouvrez FAMIVERSE TV »).
- En ouvrant l'appli FAMIVERSE TV : fenêtre **Mettre à jour / Plus tard**. « Plus tard » : reproposée à la prochaine ouverture.
- « Mettre à jour » : la box télécharge l'appli depuis le Pi, vérifie qu'elle est intacte (empreinte), puis Android demande
  **Installer**. Une appli Android ne peut pas se mettre à jour sans cette confirmation. La toute première fois, Android demande
  aussi d'autoriser FAMIVERSE TV à installer des applis. Sur certaines box, ce réglage est dans **Paramètres → Sécurité → Sources inconnues**.
- La box reste reliée après la mise à jour (même clé de signature).

## Communication avec FAMIVERSE (API)

Une seule adresse, en lecture seule, sur le réseau de la maison :

- `GET /api/tv/feed` avec l'en-tête `Authorization: TV <code>` → tout ce qu'il faut afficher (voir `famiverse/server/src/routes/tv.ts`, fonction `buildFeed`).
  - `401` : code inconnu ou box retirée par un parent → la télé affiche « pas encore reliée ».
  - Champs : `family`, `today`, `display` (langue, durée, horloge…), `dark`, `quiet`, `message`, `children` (niveau, XP, `coins` = `null` si cachées,
    `xpToNext`, `encourage`, `levelUp`, `onVacation`, badges, `successes`), `newBadges`, `offers`, `goalsReached`, `birthdays`, `countdowns`, `photos`.
- `GET /api/tv/photos/:id` (même en-tête) → photo de l'album télé.
- `GET /api/users/:id/photo?v=…` → photo de profil d'un enfant actif.

Le Pi ne garde qu'une empreinte (sha256) du code. Un parent peut retirer une box à tout moment (Accueil → 📺 Télé → Retirer).
Actualisation toutes les 5 minutes.

## Organisation du code

| Fichier | Rôle |
|---|---|
| `Feed.kt` | lecture de la réponse du Pi |
| `Slides.kt` | ordre du diaporama, langue, mode calme, coucher, textes FR/AR |
| `Repository.kt` | réseau, adresse et code, mémoire de secours, cache des photos |
| `TvController.kt` | actualisation, images en mémoire |
| `TvScreen.kt` | tous les écrans (Jetpack Compose) |
| `FamiverseDream.kt` | l'écran de veille Android |
| `MainActivity.kt` | réglage de la box à la télécommande (QR code, ancien code) |
| `Updater.kt` | mises à jour depuis le Pi : vérification, téléchargement, installation |
| `Pairing.kt` | couplage par QR code : demande au Pi, dessin du QR code, attente de la confirmation |
| `PreviewActivity.kt` | « Voir l'écran maintenant » |

L'aperçu des parents dans le navigateur (`famiverse/web/src/pages/Tv.tsx`) suit les mêmes règles : une modification de l'un doit être reportée dans l'autre.

## Recette (cahier des charges, § 15)

| Test | État |
|---|---|
| TV-01 Démarrage après 15 min | ⏸ à essayer sur les box (réglage d'Android) |
| TV-02 Une touche → sortie immédiate | ⏸ à essayer sur les box (écran de veille non interactif) |
| TV-03 / TV-04 Vue familiale, vues individuelles | ✅ tests + captures ; ⏸ sur les box |
| TV-05 XP synchronisés | ✅ tests serveur |
| TV-06 Encouragement à 20 XP | ✅ tests serveur et appli |
| TV-07 Message parental | ✅ (un seul message pour la famille, décision de Papa) |
| TV-08 / TV-09 Offre visible / expirée disparaît | ✅ tests serveur |
| TV-10 Google Photos | ⏸ reporté en V1.1 (décision de Papa) |
| TV-11 Album du Pi | ✅ tests serveur ; ⏸ sur les box |
| TV-12 Mode nuit | ✅ tests + captures ; ⏸ sur les box |
| TV-13 Coupure réseau | ✅ code (dernier affichage gardé) ; ⏸ à essayer en débranchant le Pi |
| TV-14 Télécommande | ⏸ sur les box |
| TV-15 Aucune modification depuis la TV | ✅ tests serveur (écriture avec un code télé → refusée) |
