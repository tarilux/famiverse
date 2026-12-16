import fs from 'node:fs';

/**
 * Accès à distance (décision de Papa du 15 déc. 2026) : « tailscale serve », sur le Pi, transmet les pages à FAMIVERSE.
 * Toutes ces connexions arrivent de l'adresse interne du Pi (passerelle Docker) et portent la vraie adresse de l'appareil
 * dans « X-Forwarded-For ». On ne croit cet en-tête que s'il vient de cette passerelle : un appareil de la maison arrive
 * avec sa propre adresse et ne peut donc pas se faire passer pour un autre.
 */
export function defaultGateway(table: string): string | null {
  for (const line of table.split('\n').slice(1)) {
    const c = line.trim().split(/\s+/);
    if (c[1] === '00000000' && /^[0-9A-F]{8}$/i.test(c[2] ?? '') && c[2] !== '00000000') {
      return (c[2].match(/../g) as string[]).reverse().map((h) => parseInt(h, 16)).join('.');
    }
  }
  return null;
}

/** TRUSTED_PROXY : vide = personne ; « gateway » = la passerelle du conteneur ; sinon une adresse. */
export function trustedProxy(value: string | undefined): string | null {
  if (value !== 'gateway') return value || null;
  try { return defaultGateway(fs.readFileSync('/proc/net/route', 'utf8')); } catch { return null; }
}
