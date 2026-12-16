import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { buildApp, type AppContext } from './app.js';
import { loadConfig } from './config.js';
import { ensureTls, parseHosts } from './lib/tls.js';

const config = loadConfig();

// Un seul moteur d'application, deux portes : HTTP (port habituel) et HTTPS (certificat de la maison).
let handler: http.RequestListener | null = null;
const app = await buildApp(config, {
  serverFactory: (h) => { handler = h as http.RequestListener; return http.createServer(handler); },
});
const ctx = (app as unknown as { famiverse: AppContext }).famiverse;
let secure: https.Server | null = null;

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    app.log.info({ sig }, 'arrêt demandé');
    secure?.close();
    await app.close();
    process.exit(0);
  });
}

await app.listen({ port: config.port, host: config.host });
app.log.info(`FAMIVERSE démarré sur le port ${config.port} (données : ${config.dataDir})`);

if (config.httpsPort) {
  const dir = path.join(config.dataDir, 'tls');
  try {
    const hosts = parseHosts(config.tlsHosts);
    const first = ensureTls(dir, hosts);
    ctx.tls = first.material;
    if (first.renewed) app.log.info({ renewed: first.renewed, hosts, until: first.material.notAfter }, 'certificat HTTPS créé');
    secure = https.createServer({ key: first.material.key, cert: first.material.cert }, handler!);
    secure.on('tlsClientError', () => { /* appareil sans le certificat de la maison : rien à journaliser */ });
    await new Promise<void>((ok, ko) => { secure!.once('error', ko); secure!.listen(config.httpsPort!, config.host, () => ok()); });
    app.log.info(`HTTPS actif sur le port ${config.httpsPort} (${hosts.join(', ')}), certificat valable jusqu'au ${first.material.notAfter.slice(0, 10)}`);

    // Deux fois par jour : renouvellement automatique si le certificat approche de sa fin.
    const timer = setInterval(() => {
      try {
        const r = ensureTls(dir, hosts);
        if (r.renewed) {
          secure!.setSecureContext({ key: r.material.key, cert: r.material.cert });
          ctx.tls = r.material;
          app.log.info({ renewed: r.renewed, until: r.material.notAfter }, 'certificat HTTPS renouvelé');
        }
      } catch (e) { app.log.error(e, 'renouvellement du certificat HTTPS'); }
    }, 12 * 3600_000);
    timer.unref();
  } catch (e) {
    // Le HTTPS ne doit jamais empêcher FAMIVERSE de fonctionner en HTTP.
    ctx.tls = null;
    secure = null;
    app.log.error(e, 'HTTPS indisponible : FAMIVERSE reste accessible en HTTP');
  }
}
