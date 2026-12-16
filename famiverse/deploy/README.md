# FAMIVERSE sur le Raspberry Pi

> Guide complet pour la famille (utilisation, sauvegarde, restauration, dépannage) : **`GUIDE-FAMIVERSE.md`** à la racine du dossier du projet. Cette fiche-ci est l'aide-mémoire technique.

## Adresse
- Depuis la maison : **http://192.168.1.222:8090** (Wi-Fi de la maison uniquement).
- Sur téléphone : ouvrir l'adresse, puis « Ajouter à l'écran d'accueil » (Android : menu ⋮ ; iPhone : bouton Partager).

## Où sont les choses sur le Pi
| Quoi | Où |
|---|---|
| Données (base, photos, tickets, sauvegardes) | `/DATA/AppData/famiverse/data` |
| Sauvegardes | `/DATA/AppData/famiverse/data/backups` |
| Code installé | `/DATA/AppData/famiverse/app` (version précédente : `app.prev`) |
| Conteneur Docker | `famiverse` (port 8090), redémarre tout seul |

## Mettre à jour (depuis le PC, dans Git Bash)
```bash
cd "/c/FAMIVERSE CLD/famiverse"
bash deploy/deploy-pi.sh
```
Le script copie le code, **fait une sauvegarde vérifiée** (il s'arrête si elle échoue), reconstruit et relance FAMIVERSE, puis attend qu'il réponde. Les données ne sont jamais effacées.

## Secours (commandes à lancer sur le Pi, `ssh pi@192.168.1.222`)
| Besoin | Commande |
|---|---|
| Voir les profils | `docker exec famiverse node dist/cli.js list` |
| Code oublié (même celui de Papa) | `docker exec famiverse node dist/cli.js reset-pin Papa` → affiche un code provisoire à changer ensuite dans « Mon profil » |
| Sauvegarde immédiate | `docker exec famiverse node dist/cli.js backup` |
| Voir les messages de FAMIVERSE | `docker logs --tail 100 famiverse` |
| Redémarrer | `docker restart famiverse` |

## Revenir à la version précédente du code
```bash
cd /DATA/AppData/famiverse && mv app app.bad && mv app.prev app
cd app && docker compose -p famiverse -f docker-compose.yml -f deploy/docker-compose.pi.yml up -d --build
```
(Pour revenir à d'anciennes **données**, utiliser plutôt Administration → Sauvegardes → Restaurer.)

## Imprimante
WD8260 branchée en USB → `/dev/usb/lp0`. FAMIVERSE démarre même imprimante débranchée et la retrouve quand on la rebranche. État visible dans Centre d'impression et Administration.
