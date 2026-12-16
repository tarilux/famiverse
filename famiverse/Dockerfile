# FAMIVERSE — image unique (interface + serveur). Fonctionne sur ARM64 (Raspberry Pi 5) et x86_64.

FROM node:24-bookworm-slim AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY web/ ./
RUN npm run build

FROM node:24-bookworm-slim AS server
WORKDIR /src/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY server/ ./
RUN npm run build

# Polices pour les tickets imprimés (latin, arabe, emojis) : seuls les fichiers utiles sont gardés.
FROM node:24-bookworm-slim AS fonts
# Italique, police à empattements (serif) et machine à écrire (mono) : utilisées par l'éditeur de documents.
RUN apt-get update && apt-get install -y --no-install-recommends fonts-noto-core fonts-noto-mono fonts-noto-color-emoji \
 && mkdir /fonts && cd /usr/share/fonts/truetype/noto \
 && cp NotoSans-Regular.ttf NotoSans-Bold.ttf NotoSans-Italic.ttf NotoSans-BoldItalic.ttf \
       NotoSerif-Regular.ttf NotoSerif-Bold.ttf NotoSerif-Italic.ttf NotoSerif-BoldItalic.ttf NotoMono-Regular.ttf \
       NotoSansArabic-Regular.ttf NotoSansArabic-Bold.ttf NotoColorEmoji.ttf /fonts/

FROM node:24-bookworm-slim AS runtime
# openssl : fabrique et renouvelle le certificat HTTPS de la maison.
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production \
    PORT=8090 \
    HTTPS_PORT=8443 \
    DATA_DIR=/data \
    MIGRATIONS_DIR=/app/db/migrations \
    WEB_DIR=/app/web \
    TZ=Africa/Casablanca \
    FONTS_DIR=/usr/share/fonts/truetype/famiverse
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --no-fund --no-audit && npm cache clean --force
COPY --from=server /src/server/dist ./dist
COPY db/migrations /app/db/migrations
COPY --from=fonts /fonts /usr/share/fonts/truetype/famiverse
COPY --from=web /src/web/dist /app/web
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8090 8443
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/index.js"]
