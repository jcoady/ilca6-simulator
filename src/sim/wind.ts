import { CurrentState, Point2D, TideState, WeatherConfig, WindState } from '../types/regatta';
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

/**
 * Interpolates time-varying ocean current speed, direction (TOWARD / set),
 * tide height, and tide state across the race timeline.
 * Direction convention: 0° = flowing North, 90° = flowing East (NO +180°).
 */
export function getCurrentAt(
  t: number,
  weather: WeatherConfig = DEFAULT_WEATHER_CONFIG
): CurrentState {
  let speedKts = weather.currentSpeedKts ?? 0;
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
    speedKts = lerp(s0.currentSpeedKts, s1.currentSpeedKts, frac);
    dirDeg = lerpAngle(s0.currentDirDeg, s1.currentDirDeg, frac);

    if (s0.seaLevelHeightM !== null && s1.seaLevelHeightM !== null) {
      tideHeightM = lerp(s0.seaLevelHeightM, s1.seaLevelHeightM, frac);
      const slope = s1.seaLevelHeightM - s0.seaLevelHeightM;
      tideState = slope > 0.03 ? 'RISING' : slope < -0.03 ? 'FALLING' : 'SLACK';
    } else if (s0.seaLevelHeightM !== null) {
      tideHeightM = s0.seaLevelHeightM;
    }
  }

  const mps = Math.max(0, speedKts) * KTS_TO_MPS;
  const rad = degToRad(dirDeg);
  return {
    speedKts,
    dirDeg: normalize360(dirDeg),
    cx: mps * Math.sin(rad),
    cy: mps * Math.cos(rad),
    tideHeightM,
    tideState,
    source,
  };
}

/**
 * Returns ocean current drift vector (cx, cy) in meters/sec (East, North).
 * Current direction is the direction water flows TOWARD (set).
 */
export function getCurrentVectorMps(
  weather: WeatherConfig = DEFAULT_WEATHER_CONFIG,
  t: number = 0
): Point2D {
  const cur = getCurrentAt(t, weather);
  return { x: cur.cx, y: cur.cy };
}
