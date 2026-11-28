import { WindState } from '../types/regatta';
import { normalize360, normalizeSigned180 } from './math';

export const BASE_TWD = 0; // Mean True Wind Direction (000° North)

/**
 * Deterministic oscillating + gently trending wind field from t = -45s to +780s.
 * Combines primary tactical oscillation (~170s period), secondary medium shift (~85s),
 * subtle persistent right shift (+4° over 13 minutes), and realistic TWS puffs/lulls.
 */
export function getWindAt(t: number): WindState {
  const clampedT = Math.max(-45, Math.min(820, t));

  // Primary oscillation (±7.5°) + secondary harmonic (±3.2°) + slow persistent trend (+4° by finish)
  const osc1 = 7.5 * Math.sin((clampedT + 22) * (2 * Math.PI / 175));
  const osc2 = 3.2 * Math.sin((clampedT - 10) * (2 * Math.PI / 88));
  const trend = 4.0 * Math.max(0, clampedT) / 780;

  const shift = osc1 + osc2 + trend;
  const twd = normalize360(BASE_TWD + shift);

  // TWS centered around 11.0 kts with smooth puff/lull waves (9.8 to 12.5 kts)
  const gust1 = 0.95 * Math.sin((clampedT + 15) * (2 * Math.PI / 110));
  const gust2 = 0.45 * Math.cos((clampedT - 5) * (2 * Math.PI / 47));
  const tws = Math.max(7.5, Math.min(15.0, 11.0 + gust1 + gust2));

  return {
    twd,
    baseTwd: BASE_TWD,
    shift: normalizeSigned180(twd - BASE_TWD),
    tws,
  };
}
