import { Point2D } from '../types/regatta';

export const KTS_TO_MPS = 0.514444;
export const MPS_TO_KTS = 1 / KTS_TO_MPS;
export const EARTH_RADIUS_M = 6371008.8;
export const METERS_PER_DEG_LAT = (2 * Math.PI * EARTH_RADIUS_M) / 360;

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

/**
 * Rotates a point from course-local coordinates (cx = right/starboard, cy = upwind)
 * into world coordinates (wx = East, wy = North) for a given upwind course axis (deg True).
 */
export function courseToWorld(cx: number, cy: number, axisDeg: number): Point2D {
  const rad = degToRad(axisDeg);
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  return {
    x: cx * cosA + cy * sinA,
    y: -cx * sinA + cy * cosA,
  };
}

/**
 * Rotates a point from world coordinates (wx = East, wy = North)
 * into course-local coordinates (cx = right/starboard, cy = upwind) for a given upwind course axis.
 */
export function worldToCourse(wx: number, wy: number, axisDeg: number): Point2D {
  const rad = degToRad(axisDeg);
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  return {
    x: wx * cosA - wy * sinA,
    y: wx * sinA + wy * cosA,
  };
}

/**
 * Equirectangular local projection: converts world meters (East, North) relative to (originLat, originLon)
 * into geographic [lat, lon].
 */
export function metersToLatLon(
  wx: number,
  wy: number,
  originLat: number,
  originLon: number
): { lat: number; lon: number } {
  const lat = originLat + wy / METERS_PER_DEG_LAT;
  const cosLat = Math.max(0.1, Math.cos(degToRad(originLat)));
  const lon = originLon + wx / (METERS_PER_DEG_LAT * cosLat);
  return { lat, lon };
}

/**
 * Converts geographic [lat, lon] back to world meters (East, North) relative to (originLat, originLon).
 */
export function latLonToMeters(
  lat: number,
  lon: number,
  originLat: number,
  originLon: number
): Point2D {
  const cosLat = Math.max(0.1, Math.cos(degToRad(originLat)));
  return {
    x: (lon - originLon) * METERS_PER_DEG_LAT * cosLat,
    y: (lat - originLat) * METERS_PER_DEG_LAT,
  };
}

/**
 * Computes MapLibre GL zoom level so pixelsPerMeter matches canvas cam.zoom (512px tile world size: 40075016.686 / 512 = 78271.517).
 */
export function canvasZoomToMapLibreZoom(camZoom: number, originLat: number): number {
  const cosLat = Math.max(0.1, Math.cos(degToRad(originLat)));
  return Math.log2(78271.517 * cosLat * camZoom);
}
