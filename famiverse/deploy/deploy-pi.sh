#!/usr/bin/env bash
# FAMIVERSE — installation / mise à jour sur le Raspberry Pi, depuis le PC (Git Bash).
#   bash deploy/deploy-pi.sh
# 1) copie le code sur le Pi ; 2) si FAMIVERSE tourne déjà : sauvegarde vérifiée, sinon on s'arrête ;
# 3) construit l'image sur le Pi et relance FAMIVERSE ; 4) attend qu'il réponde.
# Les données (/DATA/AppData/famiverse/data) ne sont jamais effacées.
set -euo pipefail
PI="${PI:-pi@192.168.1.222}"
APP=/DATA/AppData/famiverse
SSH=(ssh -o BatchMode=yes -o PasswordAuthentication=no -o ConnectTimeout=10 "$PI")
cd "$(dirname "$0")/.."

echo "→ Copie du code vers le Raspberry Pi…"
tar --exclude=node_modules --exclude=dist --exclude='data-*' --exclude='*.tsbuildinfo' -czf - \
  Dockerfile .dockerignore docker-compose.yml deploy db server web \
  | "${SSH[@]}" "set -e; mkdir -p $APP/data; rm -rf $APP/app.new; mkdir $APP/app.new; tar -xzf - -C $APP/app.new"

"${SSH[@]}" bash -s <<REMOTE
set -euo pipefail
cd $APP
if [ -n "\$(docker ps -q --filter name=^famiverse\$)" ]; then
  echo "→ Sauvegarde avant mise à jour…"
  docker exec famiverse node dist/cli.js backup
fi
rm -rf app.prev; [ -d app ] && mv app app.prev; mv app.new app
cat > app/.env <<ENV
FAMIVERSE_DATA=$APP/data
FAMIVERSE_CONTAINER=famiverse
FAMIVERSE_PORT=8090
FAMIVERSE_PRINTER=/dev/usb/lp0
FAMIVERSE_BACKUP_EXTERNAL=/backup-external
FAMIVERSE_HTTPS_PORT=8443
FAMIVERSE_TLS_HOSTS=192.168.1.222,monpi,monpi.local
ENV
cd app
echo "→ Construction et démarrage (quelques minutes la première fois)…"
docker compose -p famiverse -f docker-compose.yml -f deploy/docker-compose.pi.yml up -d --build
for i in \$(seq 1 40); do
  s=\$(docker inspect --format '{{.State.Health.Status}}' famiverse 2>/dev/null || echo absent)
  [ "\$s" = healthy ] && { echo "✓ FAMIVERSE répond : http://192.168.1.222:8090 et https://192.168.1.222:8443"; ok=1; break; }
  sleep 3
done
[ "\${ok:-}" = 1 ] || { echo "✗ FAMIVERSE ne répond pas encore. Derniers messages :"; docker logs --tail 40 famiverse; exit 1; }
REMOTE

# Applis des écrans (décision de Papa du 11 déc. 2026) : la dernière version construite sur le PC est déposée dans le dossier
# updates/<tv|tablet|mobile> du Pi (données de FAMIVERSE) ; les écrans la proposent à l'ouverture. Le Pi garde la dernière et la précédente.
publish_app() { # $1 = dossier du projet de l'appli sur le PC, $2 = tv ou tablet
  local src="../$1/dist" json apk name
  [ -d "$src" ] || return 0
  json=$(ls "$src"/*.json 2>/dev/null | sort -V | tail -1); [ -n "$json" ] || return 0
  apk="${json%.json}.apk"; [ -f "$apk" ] || { echo "✗ $apk manquant"; return 1; }
  name=$(basename "${json%.json}")
  if "${SSH[@]}" "docker exec famiverse test -f /data/updates/$2/$name.apk"; then echo "✓ Appli $2 déjà sur le Pi : $name"; return 0; fi
  echo "→ Dépôt de l'appli $2 sur le Pi : $name…"
  "${SSH[@]}" "docker exec famiverse mkdir -p /data/updates/$2"
  "${SSH[@]}" "docker exec -i famiverse sh -c 'cat > /data/updates/$2/.tmp-$name.apk'" < "$apk"
  "${SSH[@]}" "docker exec -i famiverse sh -c 'cat > /data/updates/$2/.tmp-$name.json'" < "$json"
  # L'appli d'abord, la fiche ensuite : le Pi ne propose une version que quand les deux sont là.
  "${SSH[@]}" "docker exec famiverse sh -c 'cd /data/updates/$2 && mv .tmp-$name.apk $name.apk && mv .tmp-$name.json $name.json'"
  echo "✓ Appli $2 $name déposée (proposée aux écrans à la prochaine ouverture ; notification aux parents dans la minute)."
}
# publish_app famiverse-tv tv   # FAMIVERSE TV arrêtée par Papa le 20 déc. 2026 (« jusqu'à nouvel ordre »)
publish_app famiverse-tablet tablet
publish_app famiverse-mobile mobile
