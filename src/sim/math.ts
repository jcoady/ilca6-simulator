export const KTS_TO_MPS = 0.514444;
export const MPS_TO_KTS = 1 / KTS_TO_MPS;

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function normalize360(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

export function normalizeSigned180(deg: number): number {
  let d = normalize360(deg);
  if (d > 180) d -= 360;
  return d;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function lerpAngle(aDeg: number, bDeg: number, t: number): number {
  const diff = normalizeSigned180(bDeg - aDeg);
  return normalize360(aDeg + diff * t);
}

/**
 * Signed True Wind Angle:
 * Positive = Starboard Tack (wind coming from starboard bow/side)
 * Negative = Port Tack (wind coming from port bow/side)
 */
export function getSignedTwa(twd: number, hdg: number): number {
  return normalizeSigned180(twd - hdg);
}

export function dist2D(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

export function bearingDeg(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  return normalize360(radToDeg(Math.atan2(dx, dy)));
}
