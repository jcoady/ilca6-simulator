import { CurrentState, Point2D, TideState, WeatherConfig, WindState } from '../types/regatta';
import { CurrentSpatialGrid, sampleCurrentSpatialGrid } from './currentGrid';
import {
  clamp,
  degToRad,
  KTS_TO_MPS,
  lerp,
  lerpAngle,
  normalize360,
  normalizeSigned180,
} from './math';

export const BASE_TWD = 0; // Default Mean True Wind Direction (000° North)

export const DEFAULT_WEATHER_CONFIG: WeatherConfig = {
  windDir: 0,
  windSpeedKts: 11.0,
  gustsKts: 13.0,
  oscillationDeg: 10.5,
  currentSpeedKts: 0.35,
  currentDirDeg: 112,
  waveHeightM: 0.6,
  raceStartHourFloat: 16.9,
  tideHeightM: 1.28,
  tideState: 'RISING',
  currentSource: 'tidal-fallback',
};

/**
 * Deterministic oscillating + gently trending wind field from t = -45s to race end.
 * Uses (gusts - windSpeed) to scale puff/lull magnitude and directional variance.
 */
export function getWindAt(
  t: number,
  weather: WeatherConfig = DEFAULT_WEATHER_CONFIG
): WindState {
  const clampedT = Math.max(-60, Math.min(3600, t));
  const gustSpread = Math.max(0, weather.gustsKts - weather.windSpeedKts);

  // Directional oscillation scaled by configured oscillationDeg & gust spread
  const ampScale = (weather.oscillationDeg + gustSpread * 0.25) / 10.7;
  const osc1 = 7.5 * ampScale * Math.sin((clampedT + 22) * ((2 * Math.PI) / 175));
  const osc2 = 3.2 * ampScale * Math.sin((clampedT - 10) * ((2 * Math.PI) / 88));
  const trend = (4.0 * Math.max(0, clampedT)) / 780;

  const shift = osc1 + osc2 + trend;
  const twd = normalize360(weather.windDir + shift);

  // TWS centered on weather.windSpeedKts with puff/lull amplitude driven by (gusts - windSpeed)
  const puffAmp = Math.max(0.65, gustSpread * 0.55);
  const gust1 = puffAmp * 0.68 * Math.sin((clampedT + 15) * ((2 * Math.PI) / 110));
  const gust2 = puffAmp * 0.32 * Math.cos((clampedT - 5) * ((2 * Math.PI) / 47));
  const tws = Math.max(3.5, Math.min(32.0, weather.windSpeedKts + gust1 + gust2));

  return {
    twd,
    baseTwd: weather.windDir,
    shift: normalizeSigned180(twd - weather.windDir),
    tws,
  };
}

export interface CurrentSpatialContext {
  sanPedroAreaNumber?: 1 | 2 | null;
  originLat?: number;
  originLon?: number;
  x?: number;
  y?: number;
  currentGrid?: CurrentSpatialGrid | null;
}

/**
 * Computes San Pedro inner-harbor (Area 1) vs outer-harbor (Area 2) current scaling.
 * - Area 1 (inside San Pedro Breakwater): attenuated to ~35% of outer ocean current
 *   (capped around ~0.10-0.25 kt sheltered basin flow, slightly stronger near Angels Gate).
 * - Area 2 (outer harbor): 100% of fetched offshore current with slight coastal friction
 *   (~15-18% weaker near the breakwater/beach vs the southern outer edge of RACING AREA 2).
 */
export function computeAreaCurrentScaling(
  rawSpeedKts: number,
  context?: CurrentSpatialContext
): {
  speedKts: number;
  scaleFactor: number;
  basinNote: string | null;
} {
  const area = context?.sanPedroAreaNumber ?? null;
  if (area === null || rawSpeedKts <= 0.005) {
    return {
      speedKts: Math.max(0, rawSpeedKts),
      scaleFactor: 1,
      basinNote:
        area === 1
          ? 'Sheltered Basin (~35% outer current)'
          : area === 2
          ? 'Outer Harbor (100% outer current)'
          : null,
    };
  }

  let lat = context?.originLat ?? (area === 1 ? 33.71 : 33.6915);
  let lon = context?.originLon ?? (area === 1 ? -118.267 : -118.2795);
  if (
    typeof context?.x === 'number' &&
    typeof context?.y === 'number' &&
    typeof context?.originLat === 'number' &&
    typeof context?.originLon === 'number'
  ) {
    const cosLat = Math.max(0.2, Math.cos(degToRad(context.originLat)));
    lat = context.originLat + context.y / 111111;
    lon = context.originLon + context.x / (111111 * cosLat);
  }

  if (area === 1) {
    // Eastward toward Angels Gate (-118.254) has slightly stronger tidal pull than western corner (-118.278)
    const eastFrac = clamp((lon - -118.278) / (-118.254 - -118.278), 0, 1);
    const localScale = 0.29 + 0.13 * eastFrac; // 0.29 west -> ~0.35 center -> 0.42 Angels Gate
    const localCap = 0.19 + 0.06 * eastFrac; // 0.19..0.25 kts realistic sheltered basin ceiling
    const scaled = Math.min(localCap, rawSpeedKts * localScale);
    const effScale = rawSpeedKts > 0 ? scaled / rawSpeedKts : 0.35;
    return {
      speedKts: scaled,
      scaleFactor: effScale,
      basinNote: 'Sheltered Basin (~35% outer current)',
    };
  }

  // Area 2 (Outer Harbor): 100% offshore at southern edge (<= 33.668°N),
  // ~16% coastal friction near breakwater/beach (>= 33.700°N)
  const northFrac = clamp((lat - 33.668) / (33.7 - 33.668), 0, 1);
  const scaleFactor = 1.0 - 0.16 * northFrac;
  return {
    speedKts: rawSpeedKts * scaleFactor,
    scaleFactor,
    basinNote: 'Outer Harbor (100% outer current)',
  };
}

/**
 * Interpolates time-varying ocean current speed, direction (TOWARD / set),
 * tide height, and tide state across the race timeline, applying San Pedro
 * Area 1 sheltered attenuation vs Area 2 outer-harbor flow when active.
 * Direction convention: 0° = flowing North, 90° = flowing East (NO +180°).
 */
export function getCurrentAt(
  t: number,
  weather: WeatherConfig = DEFAULT_WEATHER_CONFIG,
  context?: CurrentSpatialContext
): CurrentState {
  let rawSpeedKts = weather.currentSpeedKts ?? 0;
  let dirDeg = weather.currentDirDeg ?? 90;
  let tideHeightM: number | null = weather.tideHeightM ?? null;
  let tideState: TideState = weather.tideState ?? 'SLACK';
  const source = weather.currentSource ?? 'manual';

  const samples = weather.hourlyMarine;
  if (
    samples &&
    samples.length >= 2 &&
    typeof weather.raceStartHourFloat === 'number'
  ) {
    const absHour = clamp(
      weather.raceStartHourFloat + t / 3600,
      0,
      samples.length - 1
    );
    const h0 = Math.min(samples.length - 2, Math.floor(absHour));
    const h1 = h0 + 1;
    const frac = clamp(absHour - h0, 0, 1);

    const s0 = samples[h0];
    const s1 = samples[h1];
    rawSpeedKts = lerp(s0.currentSpeedKts, s1.currentSpeedKts, frac);
    dirDeg = lerpAngle(s0.currentDirDeg, s1.currentDirDeg, frac);

    if (s0.seaLevelHeightM !== null && s1.seaLevelHeightM !== null) {
      tideHeightM = lerp(s0.seaLevelHeightM, s1.seaLevelHeightM, frac);
      const slope = s1.seaLevelHeightM - s0.seaLevelHeightM;
      tideState = slope > 0.03 ? 'RISING' : slope < -0.03 ? 'FALLING' : 'SLACK';
    } else if (s0.seaLevelHeightM !== null) {
      tideHeightM = s0.seaLevelHeightM;
    }
  }

  const areaScaled = computeAreaCurrentScaling(rawSpeedKts, context);
  let finalSpeedKts = areaScaled.speedKts;
  let finalDirDeg = normalize360(dirDeg);
  let finalScaleFactor = areaScaled.scaleFactor;

  if (
    context?.currentGrid &&
    context.currentGrid.hasShoreData &&
    typeof context.x === 'number' &&
    typeof context.y === 'number'
  ) {
    const gridSample = sampleCurrentSpatialGrid(
      context.currentGrid,
      context.x,
      context.y,
      rawSpeedKts,
      dirDeg
    );
    if (!gridSample.isWater) {
      finalSpeedKts = 0;
      finalScaleFactor = 0;
    } else {
      finalDirDeg = gridSample.dirDeg;
      if (context.sanPedroAreaNumber === 1) {
        // Keep San Pedro Area 1 inner-harbor cap (~0.10-0.25 kts) while honoring nearshore taper/deflection
        const innerCap = areaScaled.speedKts;
        finalSpeedKts = Math.min(innerCap, gridSample.speedKts);
        finalScaleFactor = rawSpeedKts > 0 ? finalSpeedKts / rawSpeedKts : 0;
      } else {
        finalSpeedKts = gridSample.speedKts;
        finalScaleFactor = gridSample.scaleFactor;
      }
    }
  }

  const mps = Math.max(0, finalSpeedKts) * KTS_TO_MPS;
  const rad = degToRad(finalDirDeg);
  return {
    speedKts: finalSpeedKts,
    dirDeg: finalDirDeg,
    cx: mps * Math.sin(rad),
    cy: mps * Math.cos(rad),
    tideHeightM,
    tideState,
    source,
    scaleFactor: finalScaleFactor,
    basinNote: areaScaled.basinNote,
  };
}

/**
 * Returns ocean current drift vector (cx, cy) in meters/sec (East, North).
 * Current direction is the direction water flows TOWARD (set).
 */
export function getCurrentVectorMps(
  weather: WeatherConfig = DEFAULT_WEATHER_CONFIG,
  t: number = 0,
  context?: CurrentSpatialContext
): Point2D {
  const cur = getCurrentAt(t, weather, context);
  return { x: cur.cx, y: cur.cy };
}
