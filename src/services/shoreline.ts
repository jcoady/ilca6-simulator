import { buildCourse, BuildCourseOptions, getCourseClearancePoints } from '../sim/course';
import { latLonToMeters, metersToLatLon } from '../sim/math';
import {
  CourseConfig,
  CourseFormat,
  Point2D,
  SanPedroActiveArea,
  SanPedroAreaMode,
  ShippingZoneGeo,
  TargetRaceDuration,
  VilamouraAreaMode,
} from '../types/regatta';

export const SHORE_BUFFER_METERS = 1000;
export const DESIGNATED_RACING_AREA_SHORE_BUFFER_METERS = 40;
export const TSS_BUFFER_METERS = 250;
export const SAN_PEDRO_TSS_BUFFER_METERS = 60;
const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const OVERPASS_RADIUS_M = 12000;
const OVERPASS_TIMEOUT_MS = 10500;
const CACHE_REUSE_RADIUS_M = 2000;

/**
 * CBYC / LAYC Los Angeles Harbor RACING AREA 1 (Inner Harbor — inside San Pedro Breakwater)
 */
export const SAN_PEDRO_RACING_AREA_1 = {
  id: 1 as SanPedroActiveArea,
  label: 'RACING AREA 1',
  centerLat: 33.71,
  centerLon: -118.267,
  polygon: [
    { lat: 33.7142, lon: -118.2808 },
    { lat: 33.7142, lon: -118.26 },
    { lat: 33.7075, lon: -118.2533 },
    { lat: 33.705, lon: -118.2675 },
    { lat: 33.7075, lon: -118.2758 },
  ],
} as const;

/**
 * CBYC / LAYC Los Angeles Harbor RACING AREA 2 (Outer Harbor — outside San Pedro Breakwater)
 */
export const SAN_PEDRO_RACING_AREA_2 = {
  id: 2 as SanPedroActiveArea,
  label: 'RACING AREA 2',
  minLat: 33.6583,
  maxLat: 33.7,
  minLon: -118.2892,
  maxLon: -118.25,
  centerLat: 33.6915,
  centerLon: -118.2795,
  polygon: [
    { lat: 33.7, lon: -118.2892 },
    { lat: 33.7, lon: -118.25 },
    { lat: 33.6583, lon: -118.25 },
    { lat: 33.6583, lon: -118.2892 },
  ],
  subCircles: [
    { label: 'SF-2A', lat: 33.6915, lon: -118.2795, radiusM: 900 },
    { label: 'SF-2B', lat: 33.6915, lon: -118.26, radiusM: 900 },
  ],
} as const;

export const SAN_PEDRO_SF2A = {
  label: 'SF-2A',
  lat: 33.6915,
  lon: -118.2795,
  radiusM: 900,
} as const;

export const SAN_PEDRO_RACING_AREA = SAN_PEDRO_RACING_AREA_2;

export function isPointInSanPedroSf2a(
  lat: number,
  lon: number,
  marginM: number = 0
): boolean {
  const offset = latLonToMeters(lat, lon, SAN_PEDRO_SF2A.lat, SAN_PEDRO_SF2A.lon);
  return Math.hypot(offset.x, offset.y) <= Math.max(0, SAN_PEDRO_SF2A.radiusM - marginM);
}

export function isNearSanPedro(lat: number, lon: number): boolean {
  return lat >= 33.58 && lat <= 33.76 && lon >= -118.36 && lon <= -118.12;
}

export function isPointInGeoPolygon(
  lat: number,
  lon: number,
  poly: readonly { lat: number; lon: number }[]
): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].lon;
    const yi = poly[i].lat;
    const xj = poly[j].lon;
    const yj = poly[j].lat;
    const intersect =
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function detectSanPedroRacingArea(
  lat: number,
  lon: number
): SanPedroActiveArea | null {
  if (isPointInGeoPolygon(lat, lon, SAN_PEDRO_RACING_AREA_1.polygon)) {
    return 1;
  }
  if (isPointInGeoPolygon(lat, lon, SAN_PEDRO_RACING_AREA_2.polygon)) {
    return 2;
  }
  return null;
}

export function getSanPedroAreaCenter(area: SanPedroActiveArea): {
  lat: number;
  lon: number;
} {
  return area === 1
    ? {
        lat: SAN_PEDRO_RACING_AREA_1.centerLat,
        lon: SAN_PEDRO_RACING_AREA_1.centerLon,
      }
    : {
        lat: SAN_PEDRO_SF2A.lat,
        lon: SAN_PEDRO_SF2A.lon,
      };
}

export function resolveSanPedroActiveArea(params: {
  mode: SanPedroAreaMode;
  format: CourseFormat;
  targetDurationMinutes: TargetRaceDuration;
  windSpeedKts: number;
  currentSpeedKts: number;
}): SanPedroActiveArea {
  if (params.mode === 'area1') return 1;
  if (params.mode === 'area2') return 2;
  // Auto mode: Area 1 for LA28 Sprint / Short <20m OR light wind (<=7 kts) + strong outer current (>=0.5 kts)
  if (
    params.format === 'LA28_SPRINT' ||
    params.targetDurationMinutes === 15 ||
    (params.windSpeedKts <= 7 && params.currentSpeedKts >= 0.5)
  ) {
    return 1;
  }
  return 2;
}

export function isInSanPedroRacingArea(
  lat: number,
  lon: number
): boolean {
  return detectSanPedroRacingArea(lat, lon) !== null;
}

/**
 * 2027 ILCA 6 World Championships (Fortaleza, Brazil) — Iracema & Great Reef racing circles
 */
export const FORTALEZA_IRACEMA_AREA = {
  label: 'IRACEMA',
  subtitle: '2027 ILCA 6 WORLDS',
  lat: -3.701417,
  lon: -38.528033,
  radiusM: 1000,
} as const;

export const FORTALEZA_GREAT_REEF_AREA = {
  label: 'GREAT REEF',
  lat: -3.6958,
  lon: -38.5462,
  radiusM: 1000,
} as const;

export function isNearFortaleza(lat: number, lon: number): boolean {
  return lat >= -3.82 && lat <= -3.58 && lon >= -38.68 && lon <= -38.38;
}

export function isPointInFortalezaIracema(
  lat: number,
  lon: number,
  marginM: number = 0
): boolean {
  const offset = latLonToMeters(
    lat,
    lon,
    FORTALEZA_IRACEMA_AREA.lat,
    FORTALEZA_IRACEMA_AREA.lon
  );
  return (
    Math.hypot(offset.x, offset.y) <=
    Math.max(0, FORTALEZA_IRACEMA_AREA.radiusM - marginM)
  );
}

/**
 * 2026 Youth Sailing World Championships (Vilamoura, Portugal) — Addendum 2 Racing Areas (850m radius)
 */
export const VILAMOURA_RACING_AREAS: Record<
  VilamouraAreaMode,
  { id: VilamouraAreaMode; label: string; shortLabel: string; lat: number; lon: number; radiusM: number }
> = {
  charlie: {
    id: 'charlie',
    label: 'Course Charlie',
    shortLabel: 'Charlie',
    lat: 37.057,
    lon: -8.14,
    radiusM: 850,
  },
  alpha: {
    id: 'alpha',
    label: 'Course Alpha',
    shortLabel: 'Alpha',
    lat: 37.055,
    lon: -8.12,
    radiusM: 850,
  },
  bravo: {
    id: 'bravo',
    label: 'Course Bravo',
    shortLabel: 'Bravo',
    lat: 37.052,
    lon: -8.096,
    radiusM: 850,
  },
};

export function isNearVilamoura(lat: number, lon: number): boolean {
  return lat >= 36.96 && lat <= 37.14 && lon >= -8.28 && lon <= -7.96;
}

export function getVilamouraAreaCenter(mode: VilamouraAreaMode): {
  lat: number;
  lon: number;
  radiusM: number;
  label: string;
} {
  return VILAMOURA_RACING_AREAS[mode];
}

export function detectVilamouraArea(
  lat: number,
  lon: number
): VilamouraAreaMode | null {
  if (!isNearVilamoura(lat, lon)) return null;
  let best: VilamouraAreaMode = 'charlie';
  let bestDist = Infinity;
  for (const key of ['charlie', 'alpha', 'bravo'] as const) {
    const c = VILAMOURA_RACING_AREAS[key];
    const off = latLonToMeters(lat, lon, c.lat, c.lon);
    const d = Math.hypot(off.x, off.y);
    if (d < bestDist) {
      bestDist = d;
      best = key;
    }
  }
  return best;
}

export function isPointInVilamouraCircle(
  lat: number,
  lon: number,
  mode: VilamouraAreaMode,
  marginM: number = 0
): boolean {
  const c = VILAMOURA_RACING_AREAS[mode];
  const off = latLonToMeters(lat, lon, c.lat, c.lon);
  return Math.hypot(off.x, off.y) <= Math.max(0, c.radiusM - marginM);
}

const TSS_SEAMARK_TYPES = new Set([
  'separation_lane',
  'separation_zone',
  'separation_boundary',
  'separation_line',
  'fairway',
  'precautionary_area',
  'deep_water_route',
]);

/**
 * Designated Los Angeles Harbor Shipping Channel corridor
 * (Main Channel -> Pier 400 -> Angels Gate -> SSE outer approach past 33.6700° N)
 */
export const BUILTIN_SHIPPING_ZONES: ShippingZoneGeo[] = [
  {
    id: 'la-inner-shipping-channel',
    label: 'SHIPPING CHANNEL',
    kind: 'polygon',
    points: [
      { lat: 33.732, lon: -118.2735 },
      { lat: 33.7335, lon: -118.2685 },
      { lat: 33.7195, lon: -118.2605 },
      { lat: 33.712, lon: -118.245 },
      { lat: 33.707, lon: -118.2505 },
      { lat: 33.7155, lon: -118.266 },
    ],
  },
  {
    id: 'la-pier400-east-channel',
    label: 'SHIPPING CHANNEL',
    kind: 'polygon',
    points: [
      { lat: 33.7195, lon: -118.2605 },
      { lat: 33.7175, lon: -118.248 },
      { lat: 33.7145, lon: -118.2485 },
      { lat: 33.7155, lon: -118.261 },
    ],
  },
  {
    id: 'la-outer-shipping-channel',
    label: 'SHIPPING CHANNEL',
    kind: 'polygon',
    points: [
      { lat: 33.7115, lon: -118.245 },
      { lat: 33.7075, lon: -118.2505 },
      { lat: 33.68, lon: -118.2435 },
      { lat: 33.662, lon: -118.2389 },
      { lat: 33.662, lon: -118.2274 },
      { lat: 33.682, lon: -118.2345 },
    ],
  },
];

export function filterShippingZonesForVenue(
  zones: ShippingZoneGeo[],
  originLat: number,
  originLon: number
): ShippingZoneGeo[] {
  const nearSanPedro =
    originLat >= 33.58 &&
    originLat <= 33.76 &&
    originLon >= -118.36 &&
    originLon <= -118.12;
  if (!nearSanPedro) return zones;

  // In San Pedro / LA Harbor, use ONLY the designated Shipping Channel polygons
  // so broad OSM precautionary_area tags do not block the official Racing Area.
  return zones.filter((z) => !z.id.startsWith('osm-'));
}

export interface GeoPoint {
  lat: number;
  lon: number;
}

export interface ShorePolyline {
  isCoastline: boolean;
  isStructure?: boolean;
  isClosedLand?: boolean;
  points: GeoPoint[];
}

export interface LocalSegment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  isCoastline: boolean;
  isStructure?: boolean;
}

interface LocalShippingZone {
  kind: 'polygon' | 'polyline';
  points: Point2D[];
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  segments: LocalSegment[];
}

export interface ShorelineFetchResult {
  polylines: ShorePolyline[];
  shippingZones: ShippingZoneGeo[];
  overpassOk: boolean;
}

export type MapWaterChecker = (
  lat: number,
  lon: number,
  ringRadiusM?: number
) => boolean | null;

export interface SolvedCoursePlacement {
  course: CourseConfig;
  originLat: number;
  originLon: number;
  minShoreDistMeters: number | null;
  minTssDistMeters: number | null;
  outsideTss: boolean;
  inSanPedroRacingArea: boolean;
  sanPedroAreaNumber: SanPedroActiveArea | null;
  inSf2ACircle: boolean;
  inIracemaCircle: boolean;
  inVilamouraCircle: boolean;
  vilamouraArea: VilamouraAreaMode | null;
  insideRacingAreaBox: boolean;
  nudgedMeters: number;
  beatSteppedDown: boolean;
}

interface CacheEntry {
  lat: number;
  lon: number;
  polylines: ShorePolyline[];
  shippingZones: ShippingZoneGeo[];
  overpassOk: boolean;
}

const shorelineCache: CacheEntry[] = [];
const inFlightFetches = new Map<string, Promise<ShorelineFetchResult>>();

function findCachedPolylines(
  lat: number,
  lon: number
): ShorelineFetchResult | null {
  for (const entry of shorelineCache) {
    const offset = latLonToMeters(lat, lon, entry.lat, entry.lon);
    if (Math.hypot(offset.x, offset.y) <= CACHE_REUSE_RADIUS_M) {
      return {
        polylines: entry.polylines,
        shippingZones: entry.shippingZones,
        overpassOk: entry.overpassOk,
      };
    }
  }
  return null;
}

export function getCachedShorelinePolylines(
  lat: number,
  lon: number
): ShorelineFetchResult | null {
  return findCachedPolylines(lat, lon);
}

function isClosedGeoRing(pts: GeoPoint[]): boolean {
  if (pts.length < 4) return false;
  const first = pts[0];
  const last = pts[pts.length - 1];
  return (
    Math.abs(first.lat - last.lat) < 1e-6 &&
    Math.abs(first.lon - last.lon) < 1e-6
  );
}

export async function fetchShorelinePolylines(
  originLat: number,
  originLon: number
): Promise<ShorelineFetchResult> {
  const cached = findCachedPolylines(originLat, originLon);
  if (cached) return cached;

  const key = `${originLat.toFixed(3)},${originLon.toFixed(3)}`;
  const existing = inFlightFetches.get(key);
  if (existing) return existing;

  const promise = (async (): Promise<ShorelineFetchResult> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), OVERPASS_TIMEOUT_MS);

    try {
      const query = `[out:json][timeout:12];
(
  nwr["natural"~"^(coastline|land|rock|reef|shoal|beach|cliff)$"](around:${OVERPASS_RADIUS_M},${originLat.toFixed(5)},${originLon.toFixed(5)});
  nwr["man_made"~"^(breakwater|pier|groyne|jetty|mole|quay|embankment|dyke)$"](around:${OVERPASS_RADIUS_M},${originLat.toFixed(5)},${originLon.toFixed(5)});
  nwr["seamark:type"~"^(breakwater|groin|rock|obstruction|wreck)$"](around:${OVERPASS_RADIUS_M},${originLat.toFixed(5)},${originLon.toFixed(5)});
  nwr["seamark:type"~"^(separation_lane|separation_zone|separation_boundary|separation_line|fairway|precautionary_area|deep_water_route)$"](around:${OVERPASS_RADIUS_M},${originLat.toFixed(5)},${originLon.toFixed(5)});
);
out geom;`;

      const res = await fetch(OVERPASS_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new Error(`Overpass API ${res.status}`);
      }

      const json = (await res.json()) as {
        elements?: {
          type?: string;
          id?: number;
          lat?: number;
          lon?: number;
          tags?: {
            name?: string;
            natural?: string;
            man_made?: string;
            'seamark:type'?: string;
          };
          geometry?: { lat: number; lon: number }[];
          members?: {
            type?: string;
            lat?: number;
            lon?: number;
            geometry?: { lat: number; lon: number }[];
          }[];
        }[];
      };

      const polylines: ShorePolyline[] = [];
      const shippingZones: ShippingZoneGeo[] = [];

      for (const el of json.elements ?? []) {
        const seamarkType = el.tags?.['seamark:type'] ?? '';
        const isTss = TSS_SEAMARK_TYPES.has(seamarkType);

        if (isTss) {
          const zoneLabel =
            el.tags?.name ||
            `SHIPPING LANE / TSS (${seamarkType.replace(/_/g, ' ').toUpperCase()})`;

          if (
            el.type === 'way' &&
            Array.isArray(el.geometry) &&
            el.geometry.length >= 2
          ) {
            const pts = el.geometry.map((g) => ({ lat: g.lat, lon: g.lon }));
            const closed = isClosedGeoRing(pts);
            shippingZones.push({
              id: `osm-way-${el.id ?? shippingZones.length}`,
              label: zoneLabel,
              kind: closed ? 'polygon' : 'polyline',
              points: closed ? pts.slice(0, -1) : pts,
            });
          } else if (el.type === 'relation' && Array.isArray(el.members)) {
            el.members.forEach((m, mIdx) => {
              if (
                m.type === 'way' &&
                Array.isArray(m.geometry) &&
                m.geometry.length >= 2
              ) {
                const pts = m.geometry.map((g) => ({ lat: g.lat, lon: g.lon }));
                const closed = isClosedGeoRing(pts);
                shippingZones.push({
                  id: `osm-rel-${el.id ?? 'r'}-${mIdx}`,
                  label: zoneLabel,
                  kind: closed ? 'polygon' : 'polyline',
                  points: closed ? pts.slice(0, -1) : pts,
                });
              }
            });
          }
          continue;
        }

        const isCoast = el.tags?.natural === 'coastline';
        const isStructure = Boolean(
          el.tags?.man_made ||
            seamarkType === 'breakwater' ||
            seamarkType === 'groin' ||
            seamarkType === 'rock' ||
            seamarkType === 'obstruction'
        );
        const isLandArea =
          el.tags?.natural === 'land' ||
          el.tags?.natural === 'rock' ||
          el.tags?.natural === 'beach' ||
          el.tags?.man_made === 'pier' ||
          el.tags?.man_made === 'breakwater' ||
          el.tags?.man_made === 'quay';

        if (
          el.type === 'node' &&
          typeof el.lat === 'number' &&
          typeof el.lon === 'number'
        ) {
          polylines.push({
            isCoastline: false,
            isStructure,
            points: [{ lat: el.lat, lon: el.lon }],
          });
        } else if (
          el.type === 'way' &&
          Array.isArray(el.geometry) &&
          el.geometry.length >= 2
        ) {
          const pts = el.geometry.map((g) => ({ lat: g.lat, lon: g.lon }));
          const closedLand = isLandArea && isClosedGeoRing(pts);
          polylines.push({
            isCoastline: isCoast,
            isStructure,
            isClosedLand: closedLand,
            points: pts,
          });
        } else if (el.type === 'relation' && Array.isArray(el.members)) {
          for (const m of el.members) {
            if (
              m.type === 'way' &&
              Array.isArray(m.geometry) &&
              m.geometry.length >= 2
            ) {
              const pts = m.geometry.map((g) => ({ lat: g.lat, lon: g.lon }));
              const closedLand = isLandArea && isClosedGeoRing(pts);
              polylines.push({
                isCoastline: isCoast,
                isStructure,
                isClosedLand: closedLand,
                points: pts,
              });
            } else if (
              m.type === 'node' &&
              typeof m.lat === 'number' &&
              typeof m.lon === 'number'
            ) {
              polylines.push({
                isCoastline: false,
                isStructure,
                points: [{ lat: m.lat, lon: m.lon }],
              });
            }
          }
        }
      }

      shorelineCache.push({
        lat: originLat,
        lon: originLon,
        polylines,
        shippingZones,
        overpassOk: true,
      });

      return { polylines, shippingZones, overpassOk: true };
    } catch (err) {
      console.warn(
        '[Shoreline] Overpass fetch unavailable, falling back to MapLibre & built-in TSS zones:',
        err instanceof Error ? err.message : err
      );
      return { polylines: [], shippingZones: [], overpassOk: false };
    } finally {
      clearTimeout(timer);
      inFlightFetches.delete(key);
    }
  })();

  inFlightFetches.set(key, promise);
  return promise;
}

export function polylinesToLocalSegments(
  polylines: ShorePolyline[],
  originLat: number,
  originLon: number
): LocalSegment[] {
  const segments: LocalSegment[] = [];
  for (const poly of polylines) {
    if (poly.points.length === 1) {
      const p = latLonToMeters(
        poly.points[0].lat,
        poly.points[0].lon,
        originLat,
        originLon
      );
      segments.push({
        ax: p.x,
        ay: p.y,
        bx: p.x,
        by: p.y,
        minX: p.x,
        maxX: p.x,
        minY: p.y,
        maxY: p.y,
        isCoastline: false,
        isStructure: poly.isStructure,
      });
      continue;
    }

    for (let i = 0; i < poly.points.length - 1; i++) {
      const a = latLonToMeters(
        poly.points[i].lat,
        poly.points[i].lon,
        originLat,
        originLon
      );
      const b = latLonToMeters(
        poly.points[i + 1].lat,
        poly.points[i + 1].lon,
        originLat,
        originLon
      );
      if (Math.hypot(b.x - a.x, b.y - a.y) > 0.05) {
        segments.push({
          ax: a.x,
          ay: a.y,
          bx: b.x,
          by: b.y,
          minX: Math.min(a.x, b.x),
          maxX: Math.max(a.x, b.x),
          minY: Math.min(a.y, b.y),
          maxY: Math.max(a.y, b.y),
          isCoastline: poly.isCoastline,
          isStructure: poly.isStructure,
        });
      }
    }
  }
  return segments;
}

function shippingZonesToLocal(
  zones: ShippingZoneGeo[],
  originLat: number,
  originLon: number
): LocalShippingZone[] {
  const local: LocalShippingZone[] = [];

  for (const z of zones) {
    if (z.points.length < 2) continue;
    const pts = z.points.map((p) =>
      latLonToMeters(p.lat, p.lon, originLat, originLon)
    );
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }

    // Skip built-in zones far from this venue (> 60 km away)
    if (
      maxX < -60000 ||
      minX > 60000 ||
      maxY < -60000 ||
      minY > 60000
    ) {
      continue;
    }

    const segments: LocalSegment[] = [];
    const edgeCount = z.kind === 'polygon' ? pts.length : pts.length - 1;
    for (let i = 0; i < edgeCount; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      if (Math.hypot(b.x - a.x, b.y - a.y) > 0.05) {
        segments.push({
          ax: a.x,
          ay: a.y,
          bx: b.x,
          by: b.y,
          minX: Math.min(a.x, b.x),
          maxX: Math.max(a.x, b.x),
          minY: Math.min(a.y, b.y),
          maxY: Math.max(a.y, b.y),
          isCoastline: false,
        });
      }
    }

    local.push({
      kind: z.kind,
      points: pts,
      minX,
      maxX,
      minY,
      maxY,
      segments,
    });
  }

  return local;
}

export function pointToSegmentInfo(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): { dist: number; cx: number; cy: number; t: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) {
    return { dist: Math.hypot(px - ax, py - ay), cx: ax, cy: ay, t: 0 };
  }
  const rawT = ((px - ax) * dx + (py - ay) * dy) / lenSq;
  const t = Math.max(0, Math.min(1, rawT));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return { dist: Math.hypot(px - cx, py - cy), cx, cy, t };
}

export function isPointInPolygon(px: number, py: number, poly: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;

    const intersect =
      yi > py !== yj > py &&
      px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Uses OpenStreetMap's natural=coastline Right-Hand Rule (left of way = water, right = land).
 */
export function isPointOnWaterSideCoastline(
  px: number,
  py: number,
  coastSegments: LocalSegment[]
): boolean {
  if (coastSegments.length === 0) return true;

  let bestDist = Infinity;
  let bestCx = 0;
  let bestCy = 0;
  let bestT = 0;
  let bestIdx = -1;

  for (let i = 0; i < coastSegments.length; i++) {
    const seg = coastSegments[i];
    if (
      px < seg.minX - bestDist ||
      px > seg.maxX + bestDist ||
      py < seg.minY - bestDist ||
      py > seg.maxY + bestDist
    ) {
      continue;
    }
    const info = pointToSegmentInfo(px, py, seg.ax, seg.ay, seg.bx, seg.by);
    if (info.dist < bestDist) {
      bestDist = info.dist;
      bestCx = info.cx;
      bestCy = info.cy;
      bestT = info.t;
      bestIdx = i;
    }
  }

  if (bestIdx < 0 || bestDist > 10500) return true;

  if (bestT <= 0.001 || bestT >= 0.999) {
    let nxSum = 0;
    let nySum = 0;
    for (let i = 0; i < coastSegments.length; i++) {
      const s = coastSegments[i];
      const matchesA = Math.hypot(s.ax - bestCx, s.ay - bestCy) < 0.2;
      const matchesB = Math.hypot(s.bx - bestCx, s.by - bestCy) < 0.2;
      if (matchesA || matchesB) {
        const dx = s.bx - s.ax;
        const dy = s.by - s.ay;
        const len = Math.hypot(dx, dy);
        if (len > 0) {
          nxSum += -dy / len;
          nySum += dx / len;
        }
      }
    }
    if (Math.hypot(nxSum, nySum) > 1e-5) {
      return (px - bestCx) * nxSum + (py - bestCy) * nySum >= 0;
    }
  }

  const seg = coastSegments[bestIdx];
  const dx = seg.bx - seg.ax;
  const dy = seg.by - seg.ay;
  return (px - bestCx) * -dy + (py - bestCy) * dx >= 0;
}

interface LocalRacingAreaPoly {
  points: Point2D[];
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  centerX: number;
  centerY: number;
}

interface LocalCircleConstraint {
  centerX: number;
  centerY: number;
  radiusM: number;
}

function evaluateCandidateClearance(
  basePoints: Point2D[],
  dx: number,
  dy: number,
  segments: LocalSegment[],
  coastSegments: LocalSegment[],
  shippingZones: LocalShippingZone[],
  originLat: number,
  originLon: number,
  shoreBufferMeters: number,
  tssBufferMeters: number,
  racingAreaPoly?: LocalRacingAreaPoly,
  checkMapWater?: MapWaterChecker,
  circleConstraint?: LocalCircleConstraint
): {
  minDist: number;
  onWater: boolean;
  minTssDist: number;
  outsideTss: boolean;
  insideBox: boolean;
} {
  let minDist = Infinity;
  let onWater = true;
  let minTssDist = Infinity;
  let outsideTss = true;
  let insideBox = true;

  if (racingAreaPoly) {
    for (let i = 0; i < basePoints.length; i++) {
      const px = basePoints[i].x + dx;
      const py = basePoints[i].y + dy;
      if (
        px < racingAreaPoly.minX ||
        px > racingAreaPoly.maxX ||
        py < racingAreaPoly.minY ||
        py > racingAreaPoly.maxY ||
        !isPointInPolygon(px, py, racingAreaPoly.points)
      ) {
        insideBox = false;
        break;
      }
    }
  }

  if (insideBox && circleConstraint) {
    for (let i = 0; i < basePoints.length; i++) {
      const px = basePoints[i].x + dx;
      const py = basePoints[i].y + dy;
      if (
        Math.hypot(px - circleConstraint.centerX, py - circleConstraint.centerY) >
        circleConstraint.radiusM
      ) {
        insideBox = false;
        break;
      }
    }
  }

  if (segments.length > 0) {
    for (let i = 0; i < basePoints.length; i++) {
      const px = basePoints[i].x + dx;
      const py = basePoints[i].y + dy;

      let ptMin = Infinity;
      for (let j = 0; j < segments.length; j++) {
        const seg = segments[j];
        if (
          px < seg.minX - ptMin ||
          px > seg.maxX + ptMin ||
          py < seg.minY - ptMin ||
          py > seg.maxY + ptMin
        ) {
          continue;
        }
        const info = pointToSegmentInfo(px, py, seg.ax, seg.ay, seg.bx, seg.by);
        if (info.dist < ptMin) {
          ptMin = info.dist;
        }
      }
      if (ptMin < minDist) {
        minDist = ptMin;
      }

      if (
        coastSegments.length > 0 &&
        !isPointOnWaterSideCoastline(px, py, coastSegments)
      ) {
        onWater = false;
      }
    }
  }

  // Shipping Channel / TSS exclusion check
  if (shippingZones.length > 0) {
    for (let i = 0; i < basePoints.length; i++) {
      const px = basePoints[i].x + dx;
      const py = basePoints[i].y + dy;

      for (let z = 0; z < shippingZones.length; z++) {
        const zone = shippingZones[z];
        if (
          px < zone.minX - minTssDist ||
          px > zone.maxX + minTssDist ||
          py < zone.minY - minTssDist ||
          py > zone.maxY + minTssDist
        ) {
          continue;
        }

        if (
          zone.kind === 'polygon' &&
          px >= zone.minX &&
          px <= zone.maxX &&
          py >= zone.minY &&
          py <= zone.maxY &&
          isPointInPolygon(px, py, zone.points)
        ) {
          outsideTss = false;
          minTssDist = 0;
          break;
        }

        for (let s = 0; s < zone.segments.length; s++) {
          const seg = zone.segments[s];
          if (
            px < seg.minX - minTssDist ||
            px > seg.maxX + minTssDist ||
            py < seg.minY - minTssDist ||
            py > seg.maxY + minTssDist
          ) {
            continue;
          }
          const info = pointToSegmentInfo(px, py, seg.ax, seg.ay, seg.bx, seg.by);
          if (info.dist < minTssDist) {
            minTssDist = info.dist;
          }
        }
      }

      if (!outsideTss) break;
    }

    if (minTssDist <= tssBufferMeters) {
      outsideTss = false;
    }
  }

  // Backup / fallback check against MapLibre's rendered water vs land/pier/breakwater features
  if (
    checkMapWater &&
    outsideTss &&
    insideBox &&
    (segments.length === 0 || (onWater && minDist >= shoreBufferMeters))
  ) {
    for (let i = 0; i < basePoints.length; i++) {
      const px = basePoints[i].x + dx;
      const py = basePoints[i].y + dy;
      const { lat, lon } = metersToLatLon(px, py, originLat, originLon);
      const centerOk = checkMapWater(lat, lon, 0);
      if (centerOk === false) {
        onWater = false;
        if (segments.length === 0) {
          minDist = Math.min(minDist, 0);
        }
        break;
      }
      const ringOk = checkMapWater(lat, lon, shoreBufferMeters);
      if (ringOk === false) {
        onWater = false;
        if (segments.length === 0) {
          minDist = Math.min(minDist, 0);
        }
        break;
      }
    }
  }

  return { minDist, onWater, minTssDist, outsideTss, insideBox };
}

function isBetterFallback(
  cand: {
    insideBox: boolean;
    onWater: boolean;
    outsideTss: boolean;
    minDist: number;
    minTssDist: number;
  },
  cur: {
    insideBox: boolean;
    onWater: boolean;
    outsideTss: boolean;
    minDist: number;
    minTssDist: number;
  }
): boolean {
  const candValidAll = cand.insideBox && cand.onWater && cand.outsideTss;
  const curValidAll = cur.insideBox && cur.onWater && cur.outsideTss;
  if (candValidAll !== curValidAll) return candValidAll;
  if (cand.insideBox !== cur.insideBox) return cand.insideBox;
  if (cand.onWater !== cur.onWater) return cand.onWater;
  if (cand.outsideTss !== cur.outsideTss) return cand.outsideTss;
  return cand.minDist > cur.minDist;
}

export function solveCourseWithShoreClearance(params: {
  courseOptions: BuildCourseOptions;
  originLat: number;
  originLon: number;
  polylines: ShorePolyline[];
  shippingZones?: ShippingZoneGeo[];
  overpassOk?: boolean;
  checkMapWater?: MapWaterChecker;
  designatedArea?: SanPedroActiveArea | null;
  constrainToSf2a?: boolean;
  constrainToIracema?: boolean;
  vilamouraArea?: VilamouraAreaMode | null;
  constrainToVilamoura?: boolean;
}): SolvedCoursePlacement {
  const {
    courseOptions,
    originLat,
    originLon,
    polylines,
    shippingZones = BUILTIN_SHIPPING_ZONES,
    overpassOk = false,
    checkMapWater,
    designatedArea,
    constrainToSf2a,
    constrainToIracema,
    vilamouraArea,
    constrainToVilamoura,
  } = params;

  const activeAreaNum: SanPedroActiveArea | null =
    designatedArea === 1 || designatedArea === 2
      ? designatedArea
      : detectSanPedroRacingArea(originLat, originLon);
  const useIracemaConstraint =
    activeAreaNum === null &&
    isNearFortaleza(originLat, originLon) &&
    (constrainToIracema ?? isPointInFortalezaIracema(originLat, originLon));
  const resolvedVilamouraArea: VilamouraAreaMode | null =
    activeAreaNum === null && !useIracemaConstraint && isNearVilamoura(originLat, originLon)
      ? vilamouraArea ?? detectVilamouraArea(originLat, originLon) ?? 'charlie'
      : null;
  const useVilamouraConstraint =
    resolvedVilamouraArea !== null && (constrainToVilamoura ?? true);
  const inDesignatedArea = activeAreaNum !== null;
  const hasShoreOverride = inDesignatedArea || useIracemaConstraint || useVilamouraConstraint;

  // Inside a designated Racing Area (San Pedro Area 1/2, Fortaleza Iracema, or Vilamoura Charlie/Alpha/Bravo),
  // override the 1,000m shore/breakwater rule so the solver keeps the course inside the official racing circle
  // while staying on water (>= 40m from shore/groynes/breakwaters).
  const shoreBuffer = hasShoreOverride
    ? DESIGNATED_RACING_AREA_SHORE_BUFFER_METERS
    : SHORE_BUFFER_METERS;
  const tssBuffer = inDesignatedArea
    ? SAN_PEDRO_TSS_BUFFER_METERS
    : TSS_BUFFER_METERS;

  const filteredZones = filterShippingZonesForVenue(
    shippingZones,
    originLat,
    originLon
  );
  const segments = polylinesToLocalSegments(polylines, originLat, originLon);
  const coastSegments = segments.filter((s) => s.isCoastline);
  const localShipping = shippingZonesToLocal(
    filteredZones,
    originLat,
    originLon
  );

  const racingAreaPoly: LocalRacingAreaPoly | undefined = inDesignatedArea
    ? (() => {
        const geoPoly =
          activeAreaNum === 1
            ? SAN_PEDRO_RACING_AREA_1.polygon
            : SAN_PEDRO_RACING_AREA_2.polygon;
        const pts = geoPoly.map((p) =>
          latLonToMeters(p.lat, p.lon, originLat, originLon)
        );
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        let sumX = 0;
        let sumY = 0;
        for (const p of pts) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
          sumX += p.x;
          sumY += p.y;
        }
        return {
          points: pts,
          minX,
          maxX,
          minY,
          maxY,
          centerX: sumX / pts.length,
          centerY: sumY / pts.length,
        };
      })()
    : undefined;

  const sf2aLocalCenter = latLonToMeters(
    SAN_PEDRO_SF2A.lat,
    SAN_PEDRO_SF2A.lon,
    originLat,
    originLon
  );
  const useSf2aConstraint =
    activeAreaNum === 2 &&
    (constrainToSf2a ?? isPointInSanPedroSf2a(originLat, originLon));
  const sf2aCircle: LocalCircleConstraint | undefined = useSf2aConstraint
    ? {
        centerX: sf2aLocalCenter.x,
        centerY: sf2aLocalCenter.y,
        radiusM: SAN_PEDRO_SF2A.radiusM - 10,
      }
    : undefined;

  const checkInSf2aCircle = (pts: Point2D[], dx: number, dy: number): boolean => {
    if (activeAreaNum !== 2) return false;
    for (let i = 0; i < pts.length; i++) {
      const px = pts[i].x + dx;
      const py = pts[i].y + dy;
      if (
        Math.hypot(px - sf2aLocalCenter.x, py - sf2aLocalCenter.y) >
        SAN_PEDRO_SF2A.radiusM
      ) {
        return false;
      }
    }
    return true;
  };

  const iracemaLocalCenter = latLonToMeters(
    FORTALEZA_IRACEMA_AREA.lat,
    FORTALEZA_IRACEMA_AREA.lon,
    originLat,
    originLon
  );
  const vilamouraGeo = resolvedVilamouraArea
    ? VILAMOURA_RACING_AREAS[resolvedVilamouraArea]
    : null;
  const vilamouraLocalCenter = vilamouraGeo
    ? latLonToMeters(vilamouraGeo.lat, vilamouraGeo.lon, originLat, originLon)
    : null;

  const activeCircleConstraint: LocalCircleConstraint | undefined = useSf2aConstraint
    ? sf2aCircle
    : useIracemaConstraint
    ? {
        centerX: iracemaLocalCenter.x,
        centerY: iracemaLocalCenter.y,
        radiusM: FORTALEZA_IRACEMA_AREA.radiusM - 10,
      }
    : useVilamouraConstraint && vilamouraGeo && vilamouraLocalCenter
    ? {
        centerX: vilamouraLocalCenter.x,
        centerY: vilamouraLocalCenter.y,
        radiusM: vilamouraGeo.radiusM - 10,
      }
    : undefined;

  const checkInIracemaCircle = (pts: Point2D[], dx: number, dy: number): boolean => {
    if (!isNearFortaleza(originLat, originLon)) return false;
    for (let i = 0; i < pts.length; i++) {
      const px = pts[i].x + dx;
      const py = pts[i].y + dy;
      if (
        Math.hypot(px - iracemaLocalCenter.x, py - iracemaLocalCenter.y) >
        FORTALEZA_IRACEMA_AREA.radiusM
      ) {
        return false;
      }
    }
    return true;
  };

  const checkInVilamouraCircle = (pts: Point2D[], dx: number, dy: number): boolean => {
    if (!vilamouraGeo || !vilamouraLocalCenter) return false;
    for (let i = 0; i < pts.length; i++) {
      const px = pts[i].x + dx;
      const py = pts[i].y + dy;
      if (
        Math.hypot(px - vilamouraLocalCenter.x, py - vilamouraLocalCenter.y) >
        vilamouraGeo.radiusM
      ) {
        return false;
      }
    }
    return true;
  };

  const initialCourse = buildCourse({
    ...courseOptions,
    originLat,
    originLon,
    sanPedroAreaNumber: activeAreaNum,
    constrainToSf2a: useSf2aConstraint,
    constrainToIracema: useIracemaConstraint,
    constrainToVilamoura: useVilamouraConstraint,
    vilamouraArea: resolvedVilamouraArea,
  });

  if (
    !hasShoreOverride &&
    segments.length === 0 &&
    localShipping.length === 0 &&
    !checkMapWater
  ) {
    const openOceanDist = overpassOk ? OVERPASS_RADIUS_M : null;
    return {
      course: {
        ...initialCourse,
        minShoreDistMeters: openOceanDist,
        minTssDistMeters: null,
        outsideTss: true,
        inSanPedroRacingArea: false,
        sanPedroAreaNumber: null,
        inSf2ACircle: false,
        inIracemaCircle: false,
        inVilamouraCircle: false,
        vilamouraArea: null,
        insideRacingAreaBox: true,
        shoreNudgedMeters: 0,
      },
      originLat,
      originLon,
      minShoreDistMeters: openOceanDist,
      minTssDistMeters: null,
      outsideTss: true,
      inSanPedroRacingArea: false,
      sanPedroAreaNumber: null,
      inSf2ACircle: false,
      inIracemaCircle: false,
      inVilamouraCircle: false,
      vilamouraArea: null,
      insideRacingAreaBox: true,
      nudgedMeters: 0,
      beatSteppedDown: false,
    };
  }

  // Beat lengths to test: full configured length first, then step down if needed
  // Inside Area 1 (Inner Harbor), allow stepping down to 250m so courses fit cleanly inside the basin
  const minBeatFloor = activeAreaNum === 1 ? 250 : 350;
  const beatLengths: number[] = [initialCourse.beatLength];
  for (let b = initialCourse.beatLength - 50; b > minBeatFloor; b -= 50) {
    beatLengths.push(b);
  }
  if (initialCourse.beatLength > minBeatFloor) {
    beatLengths.push(minBeatFloor);
  }

  let fallbackBest: {
    course: CourseConfig;
    dx: number;
    dy: number;
    minDist: number;
    minTssDist: number;
    onWater: boolean;
    outsideTss: boolean;
    insideBox: boolean;
    beatSteppedDown: boolean;
  } | null = null;

  for (let bIdx = 0; bIdx < beatLengths.length; bIdx++) {
    const beatLen = beatLengths[bIdx];
    const candCourse =
      bIdx === 0
        ? initialCourse
        : buildCourse({
            ...courseOptions,
            beatLengthOverride: beatLen,
            originLat,
            originLon,
            sanPedroAreaNumber: activeAreaNum,
            constrainToSf2a: useSf2aConstraint,
            constrainToIracema: useIracemaConstraint,
            constrainToVilamoura: useVilamouraConstraint,
            vilamouraArea: resolvedVilamouraArea,
          });
    const basePoints = getCourseClearancePoints(candCourse);

    const isLockedCircleCenter =
      (Boolean(sf2aCircle) && Math.hypot(sf2aLocalCenter.x, sf2aLocalCenter.y) < 5) ||
      (useIracemaConstraint && Math.hypot(iracemaLocalCenter.x, iracemaLocalCenter.y) < 5);

    // 1. Check original anchor (dx = 0, dy = 0)
    const zeroEval = evaluateCandidateClearance(
      basePoints,
      0,
      0,
      segments,
      coastSegments,
      localShipping,
      originLat,
      originLon,
      shoreBuffer,
      tssBuffer,
      racingAreaPoly,
      isLockedCircleCenter ? undefined : checkMapWater,
      activeCircleConstraint
    );

    const zeroClear =
      zeroEval.insideBox &&
      zeroEval.onWater &&
      zeroEval.outsideTss &&
      (segments.length === 0 || zeroEval.minDist >= shoreBuffer);

    if (zeroClear) {
      const reportedDist =
        segments.length > 0 && Number.isFinite(zeroEval.minDist)
          ? Math.round(zeroEval.minDist)
          : overpassOk
          ? OVERPASS_RADIUS_M
          : null;
      const reportedTssDist = Number.isFinite(zeroEval.minTssDist)
        ? Math.round(zeroEval.minTssDist)
        : null;
      const inSf2A = checkInSf2aCircle(basePoints, 0, 0);
      const inIracema = checkInIracemaCircle(basePoints, 0, 0);
      const inVilamoura = checkInVilamouraCircle(basePoints, 0, 0);
      return {
        course: {
          ...candCourse,
          minShoreDistMeters: reportedDist,
          minTssDistMeters: reportedTssDist,
          outsideTss: true,
          inSanPedroRacingArea: inDesignatedArea,
          sanPedroAreaNumber: activeAreaNum,
          inSf2ACircle: inSf2A,
          inIracemaCircle: inIracema,
          inVilamouraCircle: inVilamoura,
          vilamouraArea: resolvedVilamouraArea,
          insideRacingAreaBox: true,
          shoreNudgedMeters: 0,
        },
        originLat,
        originLon,
        minShoreDistMeters: reportedDist,
        minTssDistMeters: reportedTssDist,
        outsideTss: true,
        inSanPedroRacingArea: inDesignatedArea,
        sanPedroAreaNumber: activeAreaNum,
        inSf2ACircle: inSf2A,
        inIracemaCircle: inIracema,
        inVilamouraCircle: inVilamoura,
        vilamouraArea: resolvedVilamouraArea,
        insideRacingAreaBox: true,
        nudgedMeters: 0,
        beatSteppedDown: bIdx > 0,
      };
    }

    if (!fallbackBest || isBetterFallback(zeroEval, fallbackBest)) {
      fallbackBest = {
        course: candCourse,
        dx: 0,
        dy: 0,
        minDist: zeroEval.minDist,
        minTssDist: zeroEval.minTssDist,
        onWater: zeroEval.onWater,
        outsideTss: zeroEval.outsideTss,
        insideBox: zeroEval.insideBox,
        beatSteppedDown: bIdx > 0,
      };
    }

    if (isLockedCircleCenter) {
      if (beatLen > minBeatFloor) {
        continue;
      }
      break;
    }

    if (inDesignatedArea && racingAreaPoly) {

      // Constrained search strictly inside the active San Pedro Racing Area polygon (and SF-2A circle when active)
      let cMinX = Infinity;
      let cMaxX = -Infinity;
      let cMinY = Infinity;
      let cMaxY = -Infinity;
      for (const p of basePoints) {
        if (p.x < cMinX) cMinX = p.x;
        if (p.x > cMaxX) cMaxX = p.x;
        if (p.y < cMinY) cMinY = p.y;
        if (p.y > cMaxY) cMaxY = p.y;
      }
      const cMidX = (cMinX + cMaxX) * 0.5;
      const cMidY = (cMinY + cMaxY) * 0.5;

      const inset = 12;
      const boundMinX = sf2aCircle
        ? sf2aCircle.centerX - sf2aCircle.radiusM
        : racingAreaPoly.minX + inset;
      const boundMaxX = sf2aCircle
        ? sf2aCircle.centerX + sf2aCircle.radiusM
        : racingAreaPoly.maxX - inset;
      const boundMinY = sf2aCircle
        ? sf2aCircle.centerY - sf2aCircle.radiusM
        : racingAreaPoly.minY + inset;
      const boundMaxY = sf2aCircle
        ? sf2aCircle.centerY + sf2aCircle.radiusM
        : racingAreaPoly.maxY - inset;
      const boundCenterX = sf2aCircle
        ? sf2aCircle.centerX
        : racingAreaPoly.centerX;
      const boundCenterY = sf2aCircle
        ? sf2aCircle.centerY
        : racingAreaPoly.centerY;

      const dxMin = boundMinX - cMinX;
      const dxMax = boundMaxX - cMaxX;
      const dyMin = boundMinY - cMinY;
      const dyMax = boundMaxY - cMaxY;

      if (dxMin <= dxMax && dyMin <= dyMax) {
        const idealDx = boundCenterX - cMidX;
        const idealDy = boundCenterY - cMidY;
        const candidates: { dx: number; dy: number; distCenter: number }[] = [
          { dx: idealDx, dy: idealDy, distCenter: 0 },
        ];
        const steps = 12;
        for (let ix = 0; ix <= steps; ix++) {
          const dx = dxMin + ((dxMax - dxMin) * ix) / steps;
          for (let iy = 0; iy <= steps; iy++) {
            const dy = dyMin + ((dyMax - dyMin) * iy) / steps;
            candidates.push({
              dx,
              dy,
              distCenter: Math.hypot(dx - idealDx, dy - idealDy),
            });
          }
        }
        candidates.sort((a, b) => a.distCenter - b.distCenter);

        let bestInside: {
          dx: number;
          dy: number;
          minDist: number;
          minTssDist: number;
        } | null = null;

        for (const cand of candidates) {
          const evalRes = evaluateCandidateClearance(
            basePoints,
            cand.dx,
            cand.dy,
            segments,
            coastSegments,
            localShipping,
            originLat,
            originLon,
            shoreBuffer,
            tssBuffer,
            racingAreaPoly,
            checkMapWater,
            sf2aCircle
          );

          if (!fallbackBest || isBetterFallback(evalRes, fallbackBest)) {
            fallbackBest = {
              course: candCourse,
              dx: cand.dx,
              dy: cand.dy,
              minDist: evalRes.minDist,
              minTssDist: evalRes.minTssDist,
              onWater: evalRes.onWater,
              outsideTss: evalRes.outsideTss,
              insideBox: evalRes.insideBox,
              beatSteppedDown: bIdx > 0,
            };
          }

          const passes =
            evalRes.insideBox &&
            evalRes.onWater &&
            evalRes.outsideTss &&
            (segments.length === 0 || evalRes.minDist >= shoreBuffer);

          if (passes) {
            bestInside = {
              dx: cand.dx,
              dy: cand.dy,
              minDist: evalRes.minDist,
              minTssDist: evalRes.minTssDist,
            };
            break;
          }
        }

        if (bestInside) {
          const nudged = metersToLatLon(
            bestInside.dx,
            bestInside.dy,
            originLat,
            originLon
          );
          const nudgedLat = Math.round(nudged.lat * 100000) / 100000;
          const nudgedLon = Math.round(nudged.lon * 100000) / 100000;
          const nudgedMeters = Math.round(
            Math.hypot(bestInside.dx, bestInside.dy)
          );
          const reportedDist =
            segments.length > 0 && Number.isFinite(bestInside.minDist)
              ? Math.round(bestInside.minDist)
              : overpassOk
              ? OVERPASS_RADIUS_M
              : null;
          const reportedTssDist = Number.isFinite(bestInside.minTssDist)
            ? Math.round(bestInside.minTssDist)
            : null;
          const inSf2A = checkInSf2aCircle(
            basePoints,
            bestInside.dx,
            bestInside.dy
          );
          return {
            course: {
              ...candCourse,
              originLat: nudgedLat,
              originLon: nudgedLon,
              minShoreDistMeters: reportedDist,
              minTssDistMeters: reportedTssDist,
              outsideTss: true,
              inSanPedroRacingArea: true,
              sanPedroAreaNumber: activeAreaNum,
              inSf2ACircle: inSf2A,
              inIracemaCircle: false,
              inVilamouraCircle: false,
              vilamouraArea: null,
              insideRacingAreaBox: true,
              shoreNudgedMeters: nudgedMeters,
            },
            originLat: nudgedLat,
            originLon: nudgedLon,
            minShoreDistMeters: reportedDist,
            minTssDistMeters: reportedTssDist,
            outsideTss: true,
            inSanPedroRacingArea: true,
            sanPedroAreaNumber: activeAreaNum,
            inSf2ACircle: inSf2A,
            inIracemaCircle: false,
            inVilamouraCircle: false,
            vilamouraArea: null,
            insideRacingAreaBox: true,
            nudgedMeters,
            beatSteppedDown: bIdx > 0,
          };
        }
      }
      // If this beat length didn't fit inside the designated Racing Area polygon/circle, step down beat length
      continue;
    }

    // 2. Generic venues: Expanding spiral search out to 8,000m in 200m steps across 16 angles
    for (let r = 200; r <= 8000; r += 200) {
      let bestAtRadius: {
        dx: number;
        dy: number;
        minDist: number;
        minTssDist: number;
      } | null = null;

      for (let k = 0; k < 16; k++) {
        const angle = (k * Math.PI * 2) / 16;
        const dx = r * Math.sin(angle);
        const dy = r * Math.cos(angle);
        const evalRes = evaluateCandidateClearance(
          basePoints,
          dx,
          dy,
          segments,
          coastSegments,
          localShipping,
          originLat,
          originLon,
          shoreBuffer,
          tssBuffer,
          undefined,
          checkMapWater
        );

        if (!fallbackBest || isBetterFallback(evalRes, fallbackBest)) {
          fallbackBest = {
            course: candCourse,
            dx,
            dy,
            minDist: evalRes.minDist,
            minTssDist: evalRes.minTssDist,
            onWater: evalRes.onWater,
            outsideTss: evalRes.outsideTss,
            insideBox: true,
            beatSteppedDown: bIdx > 0,
          };
        }

        const passes =
          evalRes.onWater &&
          evalRes.outsideTss &&
          (segments.length === 0 || evalRes.minDist > shoreBuffer + 0.5);
        if (passes) {
          if (!bestAtRadius || evalRes.minDist > bestAtRadius.minDist) {
            bestAtRadius = {
              dx,
              dy,
              minDist: evalRes.minDist,
              minTssDist: evalRes.minTssDist,
            };
          }
        }
      }

      if (bestAtRadius) {
        const nudged = metersToLatLon(
          bestAtRadius.dx,
          bestAtRadius.dy,
          originLat,
          originLon
        );
        const nudgedMeters = Math.round(
          Math.hypot(bestAtRadius.dx, bestAtRadius.dy)
        );
        const reportedDist =
          segments.length > 0 && Number.isFinite(bestAtRadius.minDist)
            ? Math.round(bestAtRadius.minDist)
            : overpassOk
            ? OVERPASS_RADIUS_M
            : null;
        const reportedTssDist = Number.isFinite(bestAtRadius.minTssDist)
          ? Math.round(bestAtRadius.minTssDist)
          : null;
        return {
          course: {
            ...candCourse,
            minShoreDistMeters: reportedDist,
            minTssDistMeters: reportedTssDist,
            outsideTss: true,
            inSanPedroRacingArea: false,
            sanPedroAreaNumber: null,
            inSf2ACircle: false,
            inIracemaCircle: false,
            inVilamouraCircle: false,
            vilamouraArea: null,
            insideRacingAreaBox: true,
            shoreNudgedMeters: nudgedMeters,
          },
          originLat: Math.round(nudged.lat * 100000) / 100000,
          originLon: Math.round(nudged.lon * 100000) / 100000,
          minShoreDistMeters: reportedDist,
          minTssDistMeters: reportedTssDist,
          outsideTss: true,
          inSanPedroRacingArea: false,
          sanPedroAreaNumber: null,
          inSf2ACircle: false,
          inIracemaCircle: false,
          inVilamouraCircle: false,
          vilamouraArea: null,
          insideRacingAreaBox: true,
          nudgedMeters,
          beatSteppedDown: bIdx > 0,
        };
      }
    }
  }

  // Fallback: place at best spot found
  const best = fallbackBest ?? {
    course: initialCourse,
    dx: 0,
    dy: 0,
    minDist: Infinity,
    minTssDist: Infinity,
    onWater: true,
    outsideTss: true,
    insideBox: true,
    beatSteppedDown: false,
  };
  const nudgedMeters = Math.round(Math.hypot(best.dx, best.dy));
  const outLat =
    nudgedMeters === 0
      ? originLat
      : Math.round(metersToLatLon(best.dx, best.dy, originLat, originLon).lat * 100000) /
        100000;
  const outLon =
    nudgedMeters === 0
      ? originLon
      : Math.round(metersToLatLon(best.dx, best.dy, originLat, originLon).lon * 100000) /
        100000;
  const reportedDist =
    segments.length > 0 && Number.isFinite(best.minDist)
      ? Math.round(best.minDist)
      : overpassOk && best.onWater
      ? OVERPASS_RADIUS_M
      : null;
  const reportedTssDist = Number.isFinite(best.minTssDist)
    ? Math.round(best.minTssDist)
    : null;
  const bestPts = getCourseClearancePoints(best.course);
  const fallbackInSf2A = checkInSf2aCircle(bestPts, best.dx, best.dy);
  const fallbackInIracema = checkInIracemaCircle(bestPts, best.dx, best.dy);
  const fallbackInVilamoura = checkInVilamouraCircle(bestPts, best.dx, best.dy);

  return {
    course: {
      ...best.course,
      minShoreDistMeters: reportedDist,
      minTssDistMeters: reportedTssDist,
      outsideTss: best.outsideTss,
      inSanPedroRacingArea: inDesignatedArea,
      sanPedroAreaNumber: activeAreaNum,
      inSf2ACircle: fallbackInSf2A,
      inIracemaCircle: fallbackInIracema,
      inVilamouraCircle: fallbackInVilamoura,
      vilamouraArea: resolvedVilamouraArea,
      insideRacingAreaBox: best.insideBox,
      shoreNudgedMeters: nudgedMeters,
    },
    originLat: outLat,
    originLon: outLon,
    minShoreDistMeters: reportedDist,
    minTssDistMeters: reportedTssDist,
    outsideTss: best.outsideTss,
    inSanPedroRacingArea: inDesignatedArea,
    sanPedroAreaNumber: activeAreaNum,
    inSf2ACircle: fallbackInSf2A,
    inIracemaCircle: fallbackInIracema,
    inVilamouraCircle: fallbackInVilamoura,
    vilamouraArea: resolvedVilamouraArea,
    insideRacingAreaBox: best.insideBox,
    nudgedMeters,
    beatSteppedDown: best.beatSteppedDown,
  };
}
