# FAMIVERSE

L'application de la maison : missions et habitudes des enfants, pièces et récompenses, agenda, repas et courses. Elle tourne chez vous, sur un Raspberry Pi ou un ordinateur, en **français** et en **arabe**.

*FAMIVERSE is a self-hosted family app (chores, rewards, calendar, meals) in French and Arabic. Quick start: install Docker, then run `docker compose up -d --build` in the `famiverse/` folder and open http://localhost:8090.*

| Enfant | Boutique | Parent | Repas |
|---|---|---|---|
| ![Accueil d'un enfant](docs/captures/enfant.png) | ![Boutique](docs/captures/boutique.png) | ![Accueil d'un parent](docs/captures/parent.png) | ![Repas](docs/captures/repas.png) |

*Captures faites avec une famille de démonstration.*

## Ce que fait FAMIVERSE
- **Enfants** : missions du jour, habitudes, pièces, niveaux, badges et boutique de récompenses.
- **Parents** : validation des missions, agenda, menus, recettes, liste de courses, messages, documents.
- **Écrans de la maison** : écran de veille pour Android TV et tableau du jour pour une tablette Android.
- **Impression** : tickets sur une imprimante thermique USB (facultatif).
- **Données** : elles restent chez vous. Seule la météo de la tablette interroge un service extérieur (Open-Meteo), si une tablette est reliée.

## Essayer en quelques minutes
Il faut [Docker](https://docs.docker.com/get-started/get-docker/) (Docker Desktop sur Windows et Mac) et Git.

```bash
git clone https://github.com/tarilux/famiverse.git famiverse
cd famiverse/famiverse
docker compose up -d --build
```

1. La première construction prend plusieurs minutes.
2. Ouvrez **http://localhost:8090**.
3. Créez votre famille, le premier parent et son code PIN, puis ajoutez un enfant et une mission.

Sans imprimante, les tickets sont enregistrés sous forme d'images : rien à régler.

### L'ouvrir depuis un téléphone
Le téléphone doit être sur le même Wi-Fi. Ouvrez `http://ADRESSE-DE-L-ORDINATEUR:8090` (par exemple `http://192.168.1.50:8090`).

### Arrêter ou tout effacer
```bash
docker compose down        # arrêter, en gardant les données
docker compose down -v     # arrêter et effacer toutes les données de l'essai
```

## Réglages facultatifs
Créez un fichier `.env` dans le dossier `famiverse/` :

| Réglage | Rôle | Par défaut |
|---|---|---|
| `FAMIVERSE_PORT` | port de l'application | `8090` |
| `FAMIVERSE_HTTPS_PORT` | port sécurisé (certificat de la maison) | `8443` |
| `FAMIVERSE_TLS_HOSTS` | adresses inscrites dans le certificat | `localhost,127.0.0.1` |
| `FAMIVERSE_DATA` | dossier des données ; il doit appartenir à l'utilisateur 1000 sous Linux | volume Docker |
| `FAMIVERSE_PRINTER` | imprimante, par exemple `/dev/usb/lp0` (à rendre accessible au conteneur) | images |

## Le contenu du dépôt
| Dossier | Contenu |
|---|---|
| [`famiverse/`](famiverse) | serveur (Node.js, SQLite) et interface web (React) |
| [`famiverse-tv/`](famiverse-tv) | écran de veille Android TV (Kotlin) |
| [`famiverse-tablet/`](famiverse-tablet) | appli de la tablette (Kotlin) |

Les applis Android ne sont pas fournies prêtes à installer. Pour les construire avec Docker, lancez `sh tools/build-apk.sh` dans leur dossier. Une clé de signature personnelle est créée la première fois, dans `signing/` : gardez-la et ne la publiez pas.

Le dossier `famiverse/deploy/` montre une installation sur Raspberry Pi. Les adresses y sont des exemples, à remplacer par les vôtres.

![Écran de veille de la télé](docs/captures/tele.png)

## Signaler un problème
Ouvrez une [*issue*](../../issues) en indiquant ce que vous avez fait, ce que vous attendiez et ce qui s'est passé. **N'y mettez pas** de prénoms, de photos d'enfants, de codes PIN ni de sauvegardes : tout le monde peut les lire.

## Sécurité
FAMIVERSE est prévu pour le réseau de la maison. **Ne l'ouvrez pas directement sur Internet** : pour y accéder dehors, passez par un réseau privé (VPN).

## Licence
[MIT](LICENSE). Projet familial, fourni sans garantie.
