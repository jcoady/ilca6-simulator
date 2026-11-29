import { VenueConfig, WeatherConfig } from '../types/regatta';

export interface GeocodingResult {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  country?: string;
  admin1?: string;
}

export interface FetchedWeatherSummary {
  weather: WeatherConfig;
  source: 'open-meteo-archive' | 'open-meteo-forecast' | 'offline-fallback';
  marineAvailable: boolean;
  note?: string;
}

export const DEFAULT_VENUE: VenueConfig = {
  name: 'San Pedro 2026-07-23 (LA28 Venue)',
  originLat: 33.6917,
  originLon: -118.2667,
  date: '2026-07-23',
  hour: 16,
  minute: 54,
};

export const SAN_PEDRO_2026_VENUE: VenueConfig = {
  name: 'San Pedro 2026-07-23 (LA28 Venue)',
  originLat: 33.6917,
  originLon: -118.2667,
  date: '2026-07-23',
  hour: 16,
  minute: 54,
};

export const SAN_PEDRO_OFFLINE_FALLBACK: WeatherConfig = {
  windDir: 260,
  windSpeedKts: 12.5,
  gustsKts: 15.0,
  oscillationDeg: 7.5,
  currentSpeedKts: 0.25,
  currentDirDeg: 105,
  waveHeightM: 0.6,
};

export const PALMA_2026_VENUE: VenueConfig = {
  name: 'Palma, Mallorca (Princesa Sofía)',
  originLat: 39.5,
  originLon: 2.685,
  date: '2026-04-02',
  hour: 13,
  minute: 30,
};

export const PALMA_OFFLINE_FALLBACK: WeatherConfig = {
  windDir: 215,
  windSpeedKts: 13.0,
  gustsKts: 16.0,
  oscillationDeg: 7.5,
  currentSpeedKts: 0.15,
  currentDirDeg: 140,
  waveHeightM: 0.5,
};

export interface ConditionPreset {
  id: string;
  label: string;
  weather: WeatherConfig;
}

export const CONDITION_PRESETS: ConditionPreset[] = [
  {
    id: 'sea-breeze',
    label: 'Sea Breeze',
    weather: {
      windDir: 245,
      windSpeedKts: 13.5,
      gustsKts: 16.5,
      oscillationDeg: 8.0,
      currentSpeedKts: 0.2,
      currentDirDeg: 95,
      waveHeightM: 0.7,
    },
  },
  {
    id: 'shifty-offshore',
    label: 'Shifty Offshore',
    weather: {
      windDir: 35,
      windSpeedKts: 10.5,
      gustsKts: 15.5,
      oscillationDeg: 14.0,
      currentSpeedKts: 0.1,
      currentDirDeg: 180,
      waveHeightM: 0.3,
    },
  },
  {
    id: 'light-air',
    label: 'Light Air (6 kts)',
    weather: {
      windDir: 190,
      windSpeedKts: 6.0,
      gustsKts: 7.5,
      oscillationDeg: 10.0,
      currentSpeedKts: 0.15,
      currentDirDeg: 270,
      waveHeightM: 0.2,
    },
  },
  {
    id: 'heavy-air',
    label: 'Heavy Air (20 kts)',
    weather: {
      windDir: 275,
      windSpeedKts: 20.0,
      gustsKts: 25.0,
      oscillationDeg: 6.0,
      currentSpeedKts: 0.4,
      currentDirDeg: 110,
      waveHeightM: 1.4,
    },
  },
];

export async function searchLocations(query: string): Promise<GeocodingResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
    trimmed
  )}&count=5&language=en&format=json`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Geocoding error (${res.status})`);
  }
  const data = (await res.json()) as { results?: GeocodingResult[] };
  return data.results ?? [];
}

function isMoreThan5DaysPast(dateStr: string): boolean {
  const target = new Date(`${dateStr}T12:00:00Z`);
  if (Number.isNaN(target.getTime())) return false;
  const now = new Date();
  const diffDays = (now.getTime() - target.getTime()) / (1000 * 60 * 60 * 24);
  return diffDays > 5;
}

function convertCurrentToKnots(val: number, unit?: string): number {
  if (!Number.isFinite(val)) return 0;
  if (unit === 'km/h') return val * 0.539957;
  if (unit === 'kn') return val;
  // Open-Meteo marine ocean_current_velocity defaults to m/s
  return val * 1.943844;
}

function interpolateAngleDeg(a: number, b: number, t: number): number {
  const diff = ((((b - a) % 360) + 540) % 360) - 180;
  return (((a + diff * t) % 360) + 360) % 360;
}

export async function fetchOpenMeteoConditions(
  lat: number,
  lon: number,
  dateStr: string,
  hour: number,
  fallbackWeather: WeatherConfig = SAN_PEDRO_OFFLINE_FALLBACK,
  minute: number = 0
): Promise<FetchedWeatherSummary> {
  const useArchive = isMoreThan5DaysPast(dateStr);
  const baseUrl = useArchive
    ? 'https://archive-api.open-meteo.com/v1/archive'
    : 'https://api.open-meteo.com/v1/forecast';

  const weatherUrl =
    `${baseUrl}?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
    `&start_date=${dateStr}&end_date=${dateStr}` +
    `&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m&wind_speed_unit=kn&timezone=auto`;

  try {
    const weatherRes = await fetch(weatherUrl);
    if (!weatherRes.ok) {
      throw new Error(`Weather API ${weatherRes.status}`);
    }
    const weatherJson = (await weatherRes.json()) as {
      hourly?: {
        time?: string[];
        wind_speed_10m?: (number | null)[];
        wind_direction_10m?: (number | null)[];
        wind_gusts_10m?: (number | null)[];
      };
    };

    const idx = Math.max(0, Math.min(23, Math.floor(hour)));
    const nextIdx = Math.min(23, idx + 1);
    const frac = idx < 23 ? Math.max(0, Math.min(1, minute / 60)) : 0;

    const windSpeed0 = weatherJson.hourly?.wind_speed_10m?.[idx];
    const windDir0 = weatherJson.hourly?.wind_direction_10m?.[idx];
    const gusts0 = weatherJson.hourly?.wind_gusts_10m?.[idx];

    if (typeof windSpeed0 !== 'number' || typeof windDir0 !== 'number') {
      throw new Error('Hourly wind data unavailable for selected date/hour');
    }

    const windSpeed1 = weatherJson.hourly?.wind_speed_10m?.[nextIdx];
    const windDir1 = weatherJson.hourly?.wind_direction_10m?.[nextIdx];
    const gusts1 = weatherJson.hourly?.wind_gusts_10m?.[nextIdx];

    const windSpeedRaw =
      typeof windSpeed1 === 'number' && frac > 0
        ? windSpeed0 + (windSpeed1 - windSpeed0) * frac
        : windSpeed0;
    const windDirRaw =
      typeof windDir1 === 'number' && frac > 0
        ? interpolateAngleDeg(windDir0, windDir1, frac)
        : windDir0;
    const gustsRaw =
      typeof gusts0 === 'number'
        ? typeof gusts1 === 'number' && frac > 0
          ? gusts0 + (gusts1 - gusts0) * frac
          : gusts0
        : null;

    const windSpeedKts = Math.round(windSpeedRaw * 10) / 10;
    const windDir = Math.round(((windDirRaw % 360) + 360) % 360);
    const gustsKts =
      typeof gustsRaw === 'number'
        ? Math.max(windSpeedKts, Math.round(gustsRaw * 10) / 10)
        : Math.round((windSpeedKts + 2.5) * 10) / 10;

    // Fetch Marine current & wave height gracefully inside try/catch
    let currentSpeedKts = 0.0;
    let currentDirDeg = 90;
    let waveHeightM: number | null = null;
    let marineAvailable = false;

    try {
      const marineUrl =
        `https://marine-api.open-meteo.com/v1/marine?latitude=${lat.toFixed(
          4
        )}&longitude=${lon.toFixed(4)}` +
        `&start_date=${dateStr}&end_date=${dateStr}` +
        `&hourly=ocean_current_velocity,ocean_current_direction,wave_height&timezone=auto`;

      const marineRes = await fetch(marineUrl);
      if (marineRes.ok) {
        const marineJson = (await marineRes.json()) as {
          hourly_units?: { ocean_current_velocity?: string };
          hourly?: {
            ocean_current_velocity?: (number | null)[];
            ocean_current_direction?: (number | null)[];
            wave_height?: (number | null)[];
          };
        };

        const vel0 = marineJson.hourly?.ocean_current_velocity?.[idx];
        const vel1 = marineJson.hourly?.ocean_current_velocity?.[nextIdx];
        const dir0 = marineJson.hourly?.ocean_current_direction?.[idx];
        const dir1 = marineJson.hourly?.ocean_current_direction?.[nextIdx];
        const wave0 = marineJson.hourly?.wave_height?.[idx];
        const wave1 = marineJson.hourly?.wave_height?.[nextIdx];

        if (typeof vel0 === 'number') {
          const velRaw =
            typeof vel1 === 'number' && frac > 0
              ? vel0 + (vel1 - vel0) * frac
              : vel0;
          currentSpeedKts =
            Math.round(
              convertCurrentToKnots(
                velRaw,
                marineJson.hourly_units?.ocean_current_velocity
              ) * 100
            ) / 100;
          marineAvailable = true;
        }
        if (typeof dir0 === 'number') {
          const dirRaw =
            typeof dir1 === 'number' && frac > 0
              ? interpolateAngleDeg(dir0, dir1, frac)
              : dir0;
          currentDirDeg = Math.round(((dirRaw % 360) + 360) % 360);
        }
        if (typeof wave0 === 'number') {
          const waveRaw =
            typeof wave1 === 'number' && frac > 0
              ? wave0 + (wave1 - wave0) * frac
              : wave0;
          waveHeightM = Math.round(waveRaw * 100) / 100;
          marineAvailable = true;
        }
      }
    } catch {
      // Gracefully default current to 0.0 kts if marine data unavailable
      currentSpeedKts = 0.0;
      waveHeightM = null;
    }

    const gustSpread = Math.max(0, gustsKts - windSpeedKts);
    const oscillationDeg = Math.round(Math.min(16, Math.max(6, 7 + gustSpread * 0.6)) * 10) / 10;

    return {
      weather: {
        windDir,
        windSpeedKts,
        gustsKts,
        oscillationDeg,
        currentSpeedKts,
        currentDirDeg,
        waveHeightM,
      },
      source: useArchive ? 'open-meteo-archive' : 'open-meteo-forecast',
      marineAvailable,
    };
  } catch (err) {
    return {
      weather: { ...fallbackWeather },
      source: 'offline-fallback',
      marineAvailable: false,
      note:
        err instanceof Error
          ? `Using fallback conditions (${err.message})`
          : 'Using fallback conditions (offline)',
    };
  }
}
