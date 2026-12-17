import { useEffect, useState } from 'react';
// Prénoms écrits en arabe : quand l'écran est en arabe, chaque prénom latin connu est remplacé par sa version arabe
// (réglée par un parent dans la fiche du profil). La correspondance vient de la liste publique des profils.
let map = new Map<string, string>();
const subs = new Set<() => void>();

export function setArabicNames(list: { firstName: string; firstNameAr?: string | null }[]): void {
  map = new Map(list.filter((p) => p.firstNameAr && p.firstNameAr.trim()).map((p) => [p.firstName.trim(), p.firstNameAr!.trim()]));
  subs.forEach((f) => f());
}

export function refreshNames(): Promise<void> {
  return fetch('/api/auth/profiles', { credentials: 'same-origin' })
    .then((r) => (r.ok ? r.json() : null))
    .then((j: { profiles?: { firstName: string; firstNameAr?: string | null }[] } | null) => { if (j?.profiles) setArabicNames(j.profiles); })
    .catch(() => undefined);
}

/** Le prénom tel qu'il doit s'afficher dans la langue donnée. */
export function nameIn(locale: string, name: string | null | undefined): string {
  if (!name) return name ?? '';
  return locale === 'ar' ? map.get(name.trim()) ?? name : name;
}

export function onNamesChange(f: () => void): () => void {
  subs.add(f);
  return () => { subs.delete(f); };
}

/** Pour les écrans hors de l'appli (tablette, télé) : charge les prénoms arabes et redessine quand ils arrivent. */
export function useArabicNames(): void {
  const [, setV] = useState(0);
  useEffect(() => { const off = onNamesChange(() => setV((v) => v + 1)); void refreshNames(); return off; }, []);
}
