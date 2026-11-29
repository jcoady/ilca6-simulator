import { Point2D, WeatherConfig, WindState } from '../types/regatta';
import { degToRad, KTS_TO_MPS, normalize360, normalizeSigned180 } from './math';

export const BASE_TWD = 0; // Default Mean True Wind Direction (000° North)

export const DEFAULT_WEATHER_CONFIG: WeatherConfig = {
  windDir: 0,
  windSpeedKts: 11.0,
  gustsKts: 13.0,
  oscillationDeg: 10.5,
  currentSpeedKts: 0.0,
  currentDirDeg: 90,
  waveHeightM: null,
};

/**
 * Deterministic oscillating + gently trending wind field from t = -45s to race end.
 * Uses (gusts - windSpeed) to scale puff/lull magnitude and directional variance.
 */
export function getWindAt(
  t: number,
  weather: WeatherConfig = DEFAULT_WEATHER_CONFIG
): WindState {
  const clampedT = Math.max(-60, Math.min(1800, t));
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
 * Returns ocean current drift vector (cx, cy) in meters/sec (East, North).
 * Current direction is the direction water flows TOWARD (set).
 */
export function getCurrentVectorMps(
  weather: WeatherConfig = DEFAULT_WEATHER_CONFIG
): Point2D {
  if (!weather.currentSpeedKts || weather.currentSpeedKts <= 0) {
    return { x: 0, y: 0 };
  }
  const mps = weather.currentSpeedKts * KTS_TO_MPS;
  const rad = degToRad(weather.currentDirDeg);
  return {
    x: mps * Math.sin(rad),
    y: mps * Math.cos(rad),
  };
}
