# FAMIVERSE — Modèle de données (Phase 2)

Base : **SQLite** (un fichier `famiverse.db` dans le volume `/data`). Migrations numérotées dans `famiverse/db/migrations/`, appliquées une seule fois chacune, dans l'ordre.

## Les grandes familles de données

| Domaine | Tables | Rôle |
|---|---|---|
| Famille et comptes | `family`, `user`, `user_permission`, `age_band` | parents et enfants (un seul tableau, avec un rôle), plusieurs parents possibles, permissions par enfant |
| Sécurité | `session`, `login_attempt` | sessions (seul le hash du jeton est stocké), limitation des tentatives de code |
| Missions | `category`, `mission_template`, `task`, `task_assignee`, `task_exception`, `occurrence`, `occurrence_event` | **modèle** → **tâche planifiée** (récurrence, enfants) → **occurrence** (un enfant, un jour, valeurs figées) → historique des statuts |
| Monnaies | `ledger_entry`, `child_balance` | registre des mouvements XP/pièces ; soldes recalculés automatiquement |
| Progression | `level`, `badge`, `child_badge` | niveaux par seuil d'XP cumulés (extensible au-delà de 10), badges automatiques ou manuels |
| Récompenses | `reward`, `reward_request` | catalogue et demandes (prix figé à la demande) |
| Communication | `notification`, `message`, `message_recipient` | cloche, lu/non lu, messages à un ou à tous les enfants, expiration |
| Impression | `print_job` | file d'attente, historique, réimpression, annulation |
| Calendrier | `calendar_off_period` | vacances scolaires et jours fériés **saisis par le parent** |
| Documents | `document` | listes, documents simples, certificats, imprimables |
| Automatismes | `scheduled_job`, `job_run` | impression de 16 h 15, sauvegardes, génération des occurrences, badges |
| Sauvegardes | `backup` | versions, empreinte SHA-256, date de vérification |
| Divers | `setting`, `audit_log` | réglages, journal d'activité |

## Règles garanties par la base elle-même (même en cas de bug de l'application)

1. **Aucun solde négatif** (XP ou pièces) : un débit trop grand est refusé.
2. **Registre en ajout seul** : un mouvement d'XP ou de pièces ne peut être ni modifié ni effacé ; on ajoute un mouvement correctif.
3. Un **ajustement parental** exige un parent et un motif.
4. Une occurrence ne peut **rapporter qu'une fois** chaque monnaie.
5. Une **occurrence validée est figée** : modifier ensuite la mission ne change pas les gains passés.
6. Une **demande de récompense acceptée** est obligatoirement liée à son débit ; une décision est définitive.
7. **Pas de suppression d'utilisateur** : archivage seulement, l'historique reste.
8. **Journal d'activité** non modifiable.
9. Pas deux fois la même tâche pour le même enfant le même jour.
10. Textes traduisibles stockés en français et en arabe (`{"fr": …, "ar": …}`).

Les contrôles de **droits** (un enfant ne voit que ses données, ne valide pas ses missions, etc.) sont faits par le serveur (phase 3).

## Choix et remarques à connaître

- **Âge** : la tranche est calculée à partir de la date de naissance ; le parent peut choisir un autre profil de maturité (`age_band_override`). L'âge **ne bloque jamais** l'attribution d'une mission.
- **Bibliothèque de missions** : le cahier des charges utilise des âges (3–5, 6–9, 10+) qui ne correspondent pas exactement aux 5 tranches ; ils sont enregistrés comme simples suggestions d'âge.
- **Badge « 100 missions accomplies »** : il apparaît à la fois dans « Régularité » et dans « Missions ». Il n'a été créé qu'une fois, dans « Missions ».
- **Badges « 10 missions collectives » et « 5 projets familiaux »** : les missions collectives relèvent de la V1.1. En V1, ces badges sont attribués manuellement par le parent.
- **Impression automatique** : enregistrée mais **désactivée** tant que le calendrier scolaire et les jours fériés n'ont pas été saisis.
- **Traductions arabes** des missions, récompenses et badges : proposées, à relire par la famille.
- **Évolutions V1.1** (délégation, note sur 20, pénalités, campagnes) : non développées. Le registre (`source_type`) et les occurrences (statuts `excused`, `cancelled`, `missed`) permettront de les ajouter sans casser l'existant.

## Tests

`python -I famiverse/db/tests/test_schema.py`. Résultat du 3 déc. 2026 : **15/15 réussis**.


## Migration 0004

Le total « pièces gagnées depuis le début » (`coins_earned_total`) diminue quand un ajout de pièces est annulé par un mouvement correctif. Un retrait ou une dépense ne le diminue pas. Les totaux existants sont recalculés à partir du registre.

## Migration 0005

Les tâches créées depuis un modèle de la bibliothèque reprennent ses étiquettes (rangement, éducatif, entraide…), utilisées par les badges. Les tâches existantes sans étiquette sont complétées.

## Migration 0006

Chaque famille reçoit sa propre copie du catalogue initial de récompenses (modifiable). Le catalogue de base (`family_id` vide) reste le modèle, copié aussi à la création d'une nouvelle famille.

## Journal d'activité (module Historique)

Aucune nouvelle table : la page « Historique » lit `audit_log` (ajout seul, jamais modifié). L'enfant concerné par une ligne est retrouvé à partir de `entity_type` / `entity_id` (profil, occurrence, demande de récompense, mouvement du registre, destinataires d'un message, enfants assignés à une tâche). Deux actions automatiques y sont désormais écrites, sans auteur (`actor_id` NULL) : `badge.unlock` (badge débloqué automatiquement) et `level.up` (nouveau niveau). Les connexions réussies (`auth.login`) restent dans la table mais ne sont pas affichées.

## Impression (module Impression)

Aucune migration : les tables prévues dès le départ sont utilisées.
- `print_job` : un ticket par ligne (file d'attente et historique). `rendered_path` = image PNG noir et blanc dans `/data/prints/` — c'est elle qui est montrée en aperçu et envoyée à l'imprimante ; une réimpression (`origin = 'reprint'`, `reprint_of`) réutilise la même image.
- `setting` (clé `printer`) : réglages par famille (`marginSideMm`, `marginBottomMm`, `density`, `feedLines`, `autoCut`).
- `scheduled_job` (`auto_print`) : activation, heure, jours, exclusion des vacances scolaires / jours fériés. `job_run` : un passage par famille et par jour (`details.familyId`, `details.date`, `reason` si rien n'a été imprimé).
- `calendar_off_period` : vacances scolaires, jours fériés, jours off, saisis par les parents (avec la source).
- Journal : `print.request`, `print.test`, `print.cancel`, `print.reprint`, `print.auto` (sans auteur), `print.settings`, `print.auto_config`, `calendar.create`, `calendar.delete`.

## Sauvegardes (module Sauvegardes)

Aucune migration. Les archives sont dans `/data/backups/` (`famiverse-AAAAMMJJ-HHMM-<type>.tar.gz`), chacune avec un fichier `.json` (type, date, auteur, taille, SHA-256, résultat de la restauration d'essai, copie externe). Le journal est `/data/backups/journal.jsonl`. Ces informations sont volontairement **hors de la base** : une restauration remplace la base, elle ne doit pas effacer la trace des sauvegardes. La table `backup` prévue au départ n'est donc pas utilisée. `scheduled_job` (`backup`) garde l'heure et le nombre de versions automatiques. Une restauration est préparée dans `/data/restore-pending/` et appliquée au démarrage, avant l'ouverture de la base ; les données remplacées vont dans `/data/restore-previous/`.
