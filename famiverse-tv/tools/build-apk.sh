#!/bin/sh
# Construit l'APK de FAMIVERSE TV dans Docker et lance les tests. Depuis le dossier famiverse-tv :  sh tools/build-apk.sh
# Résultat : dist/famiverse-tv-<version>.apk
set -e
cd "$(dirname "$0")/.."
docker image inspect famiverse-tv-build >/dev/null 2>&1 || docker build -t famiverse-tv-build -f tools/Dockerfile.build tools
MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W 2>/dev/null || pwd):/src" -v famiverse-tv-gradle:/root/.gradle famiverse-tv-build sh -c '
  set -e
  # Clé de signature créée une seule fois. À GARDER : sans elle, impossible de mettre à jour l application sur les box.
  if [ ! -f signing/keystore.properties ]; then
    mkdir -p signing
    PASS=$(head -c 18 /dev/urandom | base64 | tr -dc A-Za-z0-9)
    keytool -genkeypair -v -keystore signing/famiverse-tv.jks -alias famiverse-tv -keyalg RSA -keysize 2048 -validity 10000 \
      -storepass "$PASS" -keypass "$PASS" -dname "CN=FAMIVERSE TV, O=Famille, C=MA" >/dev/null 2>&1
    printf "storeFile=signing/famiverse-tv.jks\nstorePassword=%s\nkeyAlias=famiverse-tv\nkeyPassword=%s\n" "$PASS" "$PASS" > signing/keystore.properties
  fi
  gradle --no-daemon -q testReleaseUnitTest assembleRelease
  V=$(grep versionName app/build.gradle.kts | sed "s/.*\"\(.*\)\".*/\1/")
  mkdir -p dist && cp app/build/outputs/apk/release/app-release.apk dist/famiverse-tv-$V.apk
  # Fiche de la version, déposée sur le Pi avec l appli (dossier updates/tv) par deploy-pi.sh
  C=$(grep "versionCode =" app/build.gradle.kts | sed "s/[^0-9]//g")
  N=$(tr -d "\r" < release-notes.txt | head -c 480 | sed "s/\\\\/\\\\\\\\/g; s/\"/\\\\\"/g" | tr "\n" " ")
  printf "{\"versionCode\": %s, \"versionName\": \"%s\", \"notes\": \"%s\"}\n" "$C" "$V" "$N" > dist/famiverse-tv-$V.json
  apksigner verify dist/famiverse-tv-$V.apk && ls -la dist
'
