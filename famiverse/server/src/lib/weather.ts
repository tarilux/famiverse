import fs from 'node:fs';
import path from 'node:path';

/**
 * Météo du tableau de la tablette (décisions de Papa : exception à « tout reste sur le Pi » du 10 déc. 2026 ; Casablanca, 15 déc. 2026).
 * Le Pi demande seulement la météo de la ville à Open-Meteo (gratuit, sans compte). Aucune donnée de la famille n'est envoyée.
 * Gardée 30 minutes ; si Internet ne répond plus, la dernière météo reste affichée 3 h au plus, puis disparaît.
 */
export const CITY = { fr: 'Casablanca', ar: 'الدار البيضاء', lat: 33.57, lon: -7.59, tz: 'Africa/Casablanca' };
export const FRESH_MS = 30 * 60_000;
export const KEEP_MS = 3 * 3600_000;
const RETRY_MS = 5 * 60_000;

export interface Weather { at: number; date: string; temp: number; code: number; isDay: boolean; min: number; max: number; rain: number | null }

export const weatherUrl = () => `https://api.open-meteo.com/v1/forecast?latitude=${CITY.lat}&longitude=${CITY.lon}`
  + '&current=temperature_2m,weather_code,is_day&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max'
  + `&forecast_days=1&timezone=${encodeURIComponent(CITY.tz)}`;

const num = (v: unknown): number => { if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error('météo illisible'); return v; };

/** Lecture stricte de la réponse : seuls des nombres et une date en sortent. */
export function parseWeather(body: unknown, at: number): Weather {
  const b = body as { current: Record<string, unknown>; daily: Record<string, unknown[]> };
  const date = String(b.daily.time[0]);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('météo illisible');
  const rain = b.daily.precipitation_probability_max?.[0];
  return {
    at, date, temp: Math.round(num(b.current.temperature_2m)), code: num(b.current.weather_code), isDay: b.current.is_day !== 0,
    min: Math.round(num(b.daily.temperature_2m_min[0])), max: Math.round(num(b.daily.temperature_2m_max[0])),
    rain: typeof rain === 'number' ? Math.round(rain) : null,
  };
}

export class WeatherService {
  private last: Weather | null = null;
  private triedAt = 0;
  private readonly file: string;
  constructor(dataDir: string, private readonly enabled: boolean, private readonly get: typeof fetch = fetch, private readonly warn: (e: unknown) => void = () => undefined) {
    this.file = path.join(dataDir, 'weather.json');
    try { this.last = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Weather; } catch { /* pas encore de météo */ }
  }

  /** Météo connue pour aujourd'hui (ou null), sans attendre Internet ; une nouvelle est demandée en arrière-plan si besoin. */
  current(today: string, now = Date.now()) {
    if (this.enabled && (!this.last || now - this.last.at > FRESH_MS || this.last.date !== today) && now - this.triedAt > RETRY_MS) void this.refresh(now);
    const w = this.last;
    return w && w.date === today && now - w.at <= KEEP_MS ? { ...w, city: { fr: CITY.fr, ar: CITY.ar } } : null;
  }

  async refresh(now = Date.now()): Promise<void> {
    this.triedAt = now;
    try {
      const r = await this.get(weatherUrl(), { signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      this.last = parseWeather(await r.json(), now);
      fs.writeFileSync(this.file, JSON.stringify(this.last));
    } catch (e) { this.warn(e); }
  }
}
