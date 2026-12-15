import { metersToLatLon } from '../sim/math';
import {
  CurrentSource,
  HourlyMarineSample,
  TideState,
  VenueConfig,
  WeatherConfig,
} from '../types/regatta';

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
  currentSource: CurrentSource;
  note?: string;
}

export const DEFAULT_VENUE: VenueConfig = {
  name: 'San Pedro 2026-07-23 (LA28 Venue)',
  originLat: 33.6915,
  originLon: -118.2795,
  date: '2026-07-23',
  hour: 16,
  minute: 54,
};

export const SAN_PEDRO_2026_VENUE: VenueConfig = {
  name: 'San Pedro 2026-07-23 (LA28 Venue)',
  originLat: 33.6915,
  originLon: -118.2795,
  date: '2026-07-23',
  hour: 16,
  minute: 54,
};

function addDaysToDateStr(dateStr: string, days: number): string {
  const dt = new Date(`${dateStr}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return dateStr;
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export function deriveTideState(
  samples: HourlyMarineSample[],
  hourFloat: number
): TideState {
  if (samples.length < 2) return 'SLACK';
  const h0 = Math.max(0, Math.min(samples.length - 2, Math.floor(hourFloat)));
  const h1 = h0 + 1;
  const z0 = samples[h0]?.seaLevelHeightM;
  const z1 = samples[h1]?.seaLevelHeightM;
  if (typeof z0 !== 'number' || typeof z1 !== 'number') return 'SLACK';
  const slope = z1 - z0; // meters per hour
  if (slope > 0.03) return 'RISING';
  if (slope < -0.03) return 'FALLING';
  return 'SLACK';
}

export function synthesizeCoastalTidalSamples(
  lat: number,
  lon: number,
  dateStr: string
): HourlyMarineSample[] {
  const dateHash = dateStr
    .split('')
    .reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) % 100000, 7);
  const phaseOffset =
    ((Math.abs(lat) * 3.7 + Math.abs(lon) * 2.3 + dateHash * 0.01) %
      (Math.PI * 2));
  const floodDir = Math.round(((105 + (lon * 17 + lat * 11)) % 360 + 360) % 360);
  const ebbDir = (floodDir + 180) % 360;
  const maxDrift = 0.34 + (Math.abs(Math.sin(lat * 0.25 + lon * 0.15)) * 0.24); // 0.34..0.58 kts

  const samples: HourlyMarineSample[] = [];
  const M2_PERIOD_HR = 12.42;

  for (let h = 0; h < 36; h++) {
    const theta = (h / M2_PERIOD_HR) * Math.PI * 2 + phaseOffset;
    const seaLevelHeightM = Math.round((1.15 + 0.62 * Math.sin(theta)) * 100) / 100;
    const flowSign = Math.cos(theta); // >0 rising/flood, <0 falling/ebb
    const speed = Math.round(Math.max(0.05, Math.abs(flowSign) * maxDrift) * 100) / 100;
    const dir = flowSign >= 0 ? floodDir : ebbDir;
    samples.push({
      hourIndex: h,
      currentSpeedKts: speed,
      currentDirDeg: dir,
      seaLevelHeightM,
    });
  }
  return samples;
}

function buildFallbackMarineForWeather(
  lat: number,
  lon: number,
  dateStr: string,
  hour: number,
  minute: number,
  baseWeather: WeatherConfig
): WeatherConfig {
  const samples = synthesizeCoastalTidalSamples(lat, lon, dateStr);
  const hourFloat = Math.max(0, Math.min(24, hour + minute / 60));
  const idx = Math.floor(hourFloat);
  const nextIdx = Math.min(samples.length - 1, idx + 1);
  const frac = hourFloat - idx;
  const s0 = samples[idx];
  const s1 = samples[nextIdx];
  const speed =
    Math.round((s0.currentSpeedKts + (s1.currentSpeedKts - s0.currentSpeedKts) * frac) * 100) /
    100;
  const dir = Math.round(interpolateAngleDeg(s0.currentDirDeg, s1.currentDirDeg, frac));
  const tideHeightM =
    s0.seaLevelHeightM !== null && s1.seaLevelHeightM !== null
      ? Math.round((s0.seaLevelHeightM + (s1.seaLevelHeightM - s0.seaLevelHeightM) * frac) * 100) /
        100
      : s0.seaLevelHeightM;

  return {
    ...baseWeather,
    currentSpeedKts: speed,
    currentDirDeg: dir,
    raceStartHourFloat: hourFloat,
    hourlyMarine: samples,
    tideHeightM,
    tideState: deriveTideState(samples, hourFloat),
    currentSource: 'tidal-fallback',
  };
}

export const SAN_PEDRO_OFFLINE_FALLBACK: WeatherConfig = {
  windDir: 260,
  windSpeedKts: 12.5,
  gustsKts: 15.0,
  oscillationDeg: 7.5,
  currentSpeedKts: 0.35,
  currentDirDeg: 112,
  waveHeightM: 0.6,
  raceStartHourFloat: 16.9,
  hourlyMarine: synthesizeCoastalTidalSamples(33.6915, -118.2795, '2026-07-23'),
  tideHeightM: 1.28,
  tideState: 'RISING',
  currentSource: 'tidal-fallback',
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
  currentSpeedKts: 0.22,
  currentDirDeg: 140,
  waveHeightM: 0.5,
  raceStartHourFloat: 13.5,
  hourlyMarine: synthesizeCoastalTidalSamples(39.5, 2.685, '2026-04-02'),
  tideHeightM: 0.32,
  tideState: 'SLACK',
  currentSource: 'tidal-fallback',
};

export const FORTALEZA_2026_VENUE: VenueConfig = {
  name: 'Fortaleza, Brazil (2027 Worlds • Iracema)',
  originLat: -3.701417,
  originLon: -38.528033,
  date: '2026-11-08',
  hour: 14,
  minute: 0,
};

export const FORTALEZA_OFFLINE_FALLBACK: WeatherConfig = {
  windDir: 115,
  windSpeedKts: 16.0,
  gustsKts: 19.5,
  oscillationDeg: 6.5,
  currentSpeedKts: 0.85,
  currentDirDeg: 295,
  waveHeightM: 1.1,
  raceStartHourFloat: 14.0,
  hourlyMarine: synthesizeCoastalTidalSamples(-3.701417, -38.528033, '2026-11-08'),
  tideHeightM: 1.85,
  tideState: 'RISING',
  currentSource: 'tidal-fallback',
};

export const VILAMOURA_2026_VENUE: VenueConfig = {
  name: 'Vilamoura, Portugal (2026 Youth Worlds)',
  originLat: 37.057,
  originLon: -8.14,
  date: '2026-12-14',
  hour: 13,
  minute: 0,
};

export const VILAMOURA_OFFLINE_FALLBACK: WeatherConfig = {
  windDir: 285,
  windSpeedKts: 12.0,
  gustsKts: 15.0,
  oscillationDeg: 7.0,
  currentSpeedKts: 0.35,
  currentDirDeg: 105,
  waveHeightM: 0.7,
  raceStartHourFloat: 13.0,
  hourlyMarine: synthesizeCoastalTidalSamples(37.057, -8.14, '2026-12-14'),
  tideHeightM: 1.95,
  tideState: 'RISING',
  currentSource: 'tidal-fallback',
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
      tideHeightM: null,
      tideState: 'SLACK',
      currentSource: 'manual',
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
      tideHeightM: null,
      tideState: 'SLACK',
      currentSource: 'manual',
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
      tideHeightM: null,
      tideState: 'SLACK',
      currentSource: 'manual',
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
      tideHeightM: null,
      tideState: 'SLACK',
      currentSource: 'manual',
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

interface MarineProbeResult {
  samples: HourlyMarineSample[];
  waveHeightM: number | null;
  hasCurrents: boolean;
}

async function queryMarinePoint(
  lat: number,
  lon: number,
  dateStr: string,
  endDateStr: string,
  hourIdx: number,
  nextHourIdx: number,
  frac: number
): Promise<MarineProbeResult | null> {
  const marineUrl =
    `https://marine-api.open-meteo.com/v1/marine?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}` +
    `&start_date=${dateStr}&end_date=${endDateStr}` +
    `&hourly=ocean_current_velocity,ocean_current_direction,sea_level_height_msl,wave_height&wind_speed_unit=kn&timezone=auto`;

  const res = await fetch(marineUrl);
  if (!res.ok) return null;

  const json = (await res.json()) as {
    hourly_units?: { ocean_current_velocity?: string };
    hourly?: {
      ocean_current_velocity?: (number | null)[];
      ocean_current_direction?: (number | null)[];
      sea_level_height_msl?: (number | null)[];
      wave_height?: (number | null)[];
    };
  };

  const velArr = json.hourly?.ocean_current_velocity ?? [];
  const dirArr = json.hourly?.ocean_current_direction ?? [];
  const seaArr = json.hourly?.sea_level_height_msl ?? [];
  const waveArr = json.hourly?.wave_height ?? [];
  const unit = json.hourly_units?.ocean_current_velocity;

  const velAtRace = velArr[hourIdx];
  const hasCurrents = typeof velAtRace === 'number' && Number.isFinite(velAtRace);
  if (!hasCurrents) {
    // Still check if at least one adjacent hour is valid; if null at race start, trigger seaward probe
    return null;
  }

  const count = Math.min(36, Math.max(velArr.length, dirArr.length, seaArr.length));
  const samples: HourlyMarineSample[] = [];
  let lastValidVel = velAtRace;
  let lastValidDir =
    typeof dirArr[hourIdx] === 'number' ? (dirArr[hourIdx] as number) : 90;

  for (let h = 0; h < count; h++) {
    const rawV = velArr[h];
    const rawD = dirArr[h];
    const rawSea = seaArr[h];

    const v = typeof rawV === 'number' && Number.isFinite(rawV) ? rawV : lastValidVel;
    const d = typeof rawD === 'number' && Number.isFinite(rawD) ? rawD : lastValidDir;
    lastValidVel = v;
    lastValidDir = d;

    samples.push({
      hourIndex: h,
      currentSpeedKts: Math.round(convertCurrentToKnots(v, unit) * 100) / 100,
      currentDirDeg: Math.round(((d % 360) + 360) % 360),
      seaLevelHeightM:
        typeof rawSea === 'number' && Number.isFinite(rawSea)
          ? Math.round(rawSea * 100) / 100
          : null,
    });
  }

  const wave0 = waveArr[hourIdx];
  const wave1 = waveArr[nextHourIdx];
  let waveHeightM: number | null = null;
  if (typeof wave0 === 'number') {
    const waveRaw =
      typeof wave1 === 'number' && frac > 0 ? wave0 + (wave1 - wave0) * frac : wave0;
    waveHeightM = Math.round(waveRaw * 100) / 100;
  }

  return { samples, waveHeightM, hasCurrents: true };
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

  const hourFloat = Math.max(0, Math.min(23.99, hour + minute / 60));
  const idx = Math.max(0, Math.min(23, Math.floor(hour)));
  const nextIdx = Math.min(23, idx + 1);
  const frac = idx < 23 ? Math.max(0, Math.min(1, minute / 60)) : 0;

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

    // Fetch Open-Meteo Marine (with ~4 km seaward probe fallback if grid cell near shore is null)
    let hourlyMarine: HourlyMarineSample[] | undefined;
    let currentSpeedKts = 0;
    let currentDirDeg = 90;
    let tideHeightM: number | null = null;
    let tideState: TideState = 'SLACK';
    let waveHeightM: number | null = null;
    let marineAvailable = false;
    let currentSource: CurrentSource = 'tidal-fallback';

    const endDateStr = addDaysToDateStr(dateStr, 1);

    try {
      let marineResult = await queryMarinePoint(
        lat,
        lon,
        dateStr,
        endDateStr,
        idx,
        idx + 1,
        frac
      );

      // Retry seaward probe ~4 km offshore if coastal grid point returned null
      if (!marineResult) {
        const probeBearingsDeg = [205, 165, 245, 125, 285, 85, 25, 325];
        for (const brg of probeBearingsDeg) {
          const rad = (brg * Math.PI) / 180;
          const probe = metersToLatLon(
            4200 * Math.sin(rad),
            4200 * Math.cos(rad),
            lat,
            lon
          );
          marineResult = await queryMarinePoint(
            probe.lat,
            probe.lon,
            dateStr,
            endDateStr,
            idx,
            idx + 1,
            frac
          );
          if (marineResult) break;
        }
      }

      if (marineResult && marineResult.samples.length > idx) {
        hourlyMarine = marineResult.samples;
        const s0 = marineResult.samples[idx];
        const s1 = marineResult.samples[Math.min(marineResult.samples.length - 1, idx + 1)];
        currentSpeedKts =
          Math.round(
            (s0.currentSpeedKts + (s1.currentSpeedKts - s0.currentSpeedKts) * frac) *
              100
          ) / 100;
        currentDirDeg = Math.round(
          interpolateAngleDeg(s0.currentDirDeg, s1.currentDirDeg, frac)
        );
        if (s0.seaLevelHeightM !== null && s1.seaLevelHeightM !== null) {
          tideHeightM =
            Math.round(
              (s0.seaLevelHeightM + (s1.seaLevelHeightM - s0.seaLevelHeightM) * frac) *
                100
            ) / 100;
        } else {
          tideHeightM = s0.seaLevelHeightM;
        }
        tideState = deriveTideState(marineResult.samples, hourFloat);
        waveHeightM = marineResult.waveHeightM;
        marineAvailable = true;
        currentSource = 'open-meteo-marine';
      }
    } catch {
      marineAvailable = false;
    }

    const gustSpread = Math.max(0, gustsKts - windSpeedKts);
    const oscillationDeg =
      Math.round(Math.min(16, Math.max(6, 7 + gustSpread * 0.6)) * 10) / 10;

    let weatherConfig: WeatherConfig = {
      windDir,
      windSpeedKts,
      gustsKts,
      oscillationDeg,
      currentSpeedKts,
      currentDirDeg,
      waveHeightM,
      raceStartHourFloat: hourFloat,
      hourlyMarine,
      tideHeightM,
      tideState,
      currentSource,
    };

    if (!marineAvailable) {
      weatherConfig = buildFallbackMarineForWeather(
        lat,
        lon,
        dateStr,
        hour,
        minute,
        weatherConfig
      );
    }

    return {
      weather: weatherConfig,
      source: useArchive ? 'open-meteo-archive' : 'open-meteo-forecast',
      marineAvailable,
      currentSource: weatherConfig.currentSource ?? 'tidal-fallback',
    };
  } catch (err) {
    const fallbackWithTide = fallbackWeather.hourlyMarine
      ? {
          ...fallbackWeather,
          raceStartHourFloat: hourFloat,
          currentSource: 'tidal-fallback' as CurrentSource,
        }
      : buildFallbackMarineForWeather(
          lat,
          lon,
          dateStr,
          hour,
          minute,
          fallbackWeather
        );

    return {
      weather: fallbackWithTide,
      source: 'offline-fallback',
      marineAvailable: false,
      currentSource: 'tidal-fallback',
      note:
        err instanceof Error
          ? `Using fallback conditions (${err.message})`
          : 'Using fallback conditions (offline)',
    };
  }
}
