import { clamp } from './math';

// ILCA 6 (Laser Radial) Polar Speed Lookup Table (Speed in Knots)
// Peak upwind at ~42° TWA in 11 kts TWS = 5.10 kts
const TWS_AXIS = [6, 8, 10, 11, 12, 14, 16];
const TWA_AXIS = [0, 20, 30, 36, 40, 42, 45, 52, 60, 75, 90, 110, 125, 140, 150, 165, 180];

// Rows correspond to TWA_AXIS, columns correspond to TWS_AXIS
const POLAR_TABLE: number[][] = [
  //  6     8    10    11    12    14    16   <- TWS (kts)
  [0.30, 0.40, 0.45, 0.50, 0.52, 0.55, 0.58], //   0° (head to wind)
  [0.85, 1.05, 1.20, 1.28, 1.35, 1.45, 1.52], //  20° (in irons)
  [1.95, 2.50, 2.95, 3.15, 3.30, 3.55, 3.70], //  30° (pinching hard)
  [3.05, 3.85, 4.35, 4.58, 4.72, 4.92, 5.05], //  36°
  [3.42, 4.28, 4.78, 4.98, 5.12, 5.28, 5.38], //  40°
  [3.52, 4.40, 4.92, 5.10, 5.22, 5.36, 5.45], //  42° (peak upwind VMG ~5.1 kts @ 11 kts TWS)
  [3.60, 4.48, 4.98, 5.16, 5.28, 5.42, 5.52], //  45°
  [3.78, 4.66, 5.18, 5.36, 5.48, 5.65, 5.78], //  52°
  [3.92, 4.82, 5.36, 5.54, 5.68, 5.88, 6.04], //  60°
  [4.05, 4.98, 5.55, 5.75, 5.92, 6.18, 6.38], //  75°
  [4.12, 5.08, 5.68, 5.90, 6.10, 6.42, 6.72], //  90° (beam reach)
  [4.05, 5.05, 5.72, 5.98, 6.24, 6.68, 7.12], // 110°
  [3.88, 4.92, 5.64, 5.94, 6.22, 6.74, 7.28], // 125°
  [3.62, 4.65, 5.42, 5.74, 6.06, 6.62, 7.22], // 140°
  [3.38, 4.40, 5.18, 5.52, 5.86, 6.42, 7.02], // 150° (optimal downwind VMG ~148-152°)
  [3.08, 4.04, 4.82, 5.18, 5.52, 6.08, 6.65], // 165°
  [2.92, 3.85, 4.62, 4.96, 5.30, 5.84, 6.38], // 180° (dead downwind)
];

function findInterval(axis: number[], value: number): [number, number, number] {
  if (value <= axis[0]) return [0, 0, 0];
  const last = axis.length - 1;
  if (value >= axis[last]) return [last, last, 0];
  for (let i = 0; i < last; i++) {
    if (value >= axis[i] && value <= axis[i + 1]) {
      const span = axis[i + 1] - axis[i];
      return [i, i + 1, span > 0 ? (value - axis[i]) / span : 0];
    }
  }
  return [0, 0, 0];
}

export function getIlca6PolarSpeed(twaDegAbs: number, twsKts: number): number {
  const twa = clamp(Math.abs(twaDegAbs), 0, 180);
  const tws = clamp(twsKts, TWS_AXIS[0], TWS_AXIS[TWS_AXIS.length - 1]);

  const [r0, r1, rt] = findInterval(TWA_AXIS, twa);
  const [c0, c1, ct] = findInterval(TWS_AXIS, tws);

  const v00 = POLAR_TABLE[r0][c0];
  const v01 = POLAR_TABLE[r0][c1];
  const v10 = POLAR_TABLE[r1][c0];
  const v11 = POLAR_TABLE[r1][c1];

  const v0 = v00 + (v01 - v00) * ct;
  const v1 = v10 + (v11 - v10) * ct;
  return v0 + (v1 - v0) * rt;
}

export function getOptimalUpwindTwa(twsKts: number): number {
  // Around 42° in medium breeze, slightly wider in light air
  if (twsKts < 8) return 44;
  if (twsKts > 13) return 41;
  return 42;
}

export function getOptimalDownwindTwa(twsKts: number): number {
  // Optimal VMG downwind angle for ILCA 6
  if (twsKts < 9) return 144;
  if (twsKts > 13) return 154;
  return 149;
}
