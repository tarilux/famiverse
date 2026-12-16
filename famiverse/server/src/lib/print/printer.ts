import fs from 'node:fs';
import path from 'node:path';

/**
 * Accès à l'imprimante.
 * - chemin de périphérique (ex. /dev/usb/lp0) : imprimante USB réelle ;
 * - « file:<dossier> » : simulation (les tickets sont écrits dans des fichiers .bin) — pour les essais sans imprimante ;
 * - « none » : impression désactivée.
 */
export type PrinterState = 'ready' | 'absent' | 'simulated' | 'disabled';

export interface Printer {
  readonly target: string;
  state(): PrinterState;
  write(data: Buffer): Promise<void>;
}

const WRITE_TIMEOUT_MS = 30_000;

export function createPrinter(target: string): Printer {
  if (target === 'none' || !target) {
    return { target: 'none', state: () => 'disabled', write: async () => { throw new Error('printer.disabled'); } };
  }
  if (target.startsWith('file:')) {
    const dir = target.slice(5);
    let n = 0;
    return {
      target,
      state: () => 'simulated',
      write: async (data) => {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, `ticket-${Date.now()}-${++n}.bin`), data);
      },
    };
  }
  return {
    target,
    state: () => {
      try { fs.accessSync(target, fs.constants.W_OK); return 'ready'; } catch { return 'absent'; }
    },
    write: (data) => new Promise<void>((resolve, reject) => {
      // Une imprimante éteinte ou sans papier peut bloquer l'écriture : on abandonne après un délai.
      const timer = setTimeout(() => reject(new Error('printer.timeout')), WRITE_TIMEOUT_MS);
      fs.writeFile(target, data, (err) => {
        clearTimeout(timer);
        if (err) reject(new Error(err.code === 'ENOENT' || err.code === 'ENODEV' ? 'printer.absent' : `printer.io:${err.code ?? 'unknown'}`));
        else resolve();
      });
    }),
  };
}
