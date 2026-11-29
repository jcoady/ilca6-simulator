import { buildCourse, BuildCourseOptions, getCourseClearancePoints } from '../sim/course';
import { latLonToMeters, metersToLatLon } from '../sim/math';
import { CourseConfig, Point2D } from '../types/regatta';

export const SHORE_BUFFER_METERS = 1000;
const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const OVERPASS_RADIUS_M = 10000;
const OVERPASS_TIMEOUT_MS = 9000;
const CACHE_REUSE_RADIUS_M = 2000;

export interface GeoPoint {
  lat: number;
  lon: number;
}

export interface ShorePolyline {
  isCoastline: boolean;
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
}

export interface ShorelineFetchResult {
  polylines: ShorePolyline[];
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
  nudgedMeters: number;
  beatSteppedDown: boolean;
}

interface CacheEntry {
  lat: number;
  lon: number;
  polylines: ShorePolyline[];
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
      return { polylines: entry.polylines, overpassOk: entry.overpassOk };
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
      const query = `[out:json][timeout:10];
(
  way["natural"="coastline"](around:${OVERPASS_RADIUS_M},${originLat.toFixed(5)},${originLon.toFixed(5)});
  way["man_made"~"^(pier|breakwater|groyne|quay)$"](around:${OVERPASS_RADIUS_M},${originLat.toFixed(5)},${originLon.toFixed(5)});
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
          tags?: { natural?: string; man_made?: string };
          geometry?: { lat: number; lon: number }[];
        }[];
      };

      const polylines: ShorePolyline[] = [];
      for (const el of json.elements ?? []) {
        if (
          el.type === 'way' &&
          Array.isArray(el.geometry) &&
          el.geometry.length >= 2
        ) {
          polylines.push({
            isCoastline: el.tags?.natural === 'coastline',
            points: el.geometry.map((g) => ({ lat: g.lat, lon: g.lon })),
          });
        }
      }

      shorelineCache.push({
        lat: originLat,
        lon: originLon,
        polylines,
        overpassOk: true,
      });

      return { polylines, overpassOk: true };
    } catch (err) {
      console.warn(
        '[Shoreline] Overpass fetch unavailable, falling back to MapLibre water check:',
        err instanceof Error ? err.message : err
      );
      return { polylines: [], overpassOk: false };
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
        });
      }
    }
  }
  return segments;
}

function pointToSegmentInfo(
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

/**
 * Uses OpenStreetMap's natural=coastline Right-Hand Rule (left of way = water, right = land).
 */
function isPointOnWaterSideCoastline(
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

  if (bestIdx < 0 || bestDist > 8500) return true;

  // If closest point is on a shared vertex, average the unit left normals of incident coastline segments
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
  // Left normal of A->B is (-dy, dx) pointing to water
  return (px - bestCx) * -dy + (py - bestCy) * dx >= 0;
}

function evaluateCandidateClearance(
  basePoints: Point2D[],
  dx: number,
  dy: number,
  segments: LocalSegment[],
  coastSegments: LocalSegment[],
  originLat: number,
  originLon: number,
  checkMapWater?: MapWaterChecker
): { minDist: number; onWater: boolean } {
  let minDist = Infinity;
  let onWater = true;

  for (let i = 0; i < basePoints.length; i++) {
    const px = basePoints[i].x + dx;
    const py = basePoints[i].y + dy;

    if (segments.length > 0) {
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

      if (coastSegments.length > 0 && !isPointOnWaterSideCoastline(px, py, coastSegments)) {
        onWater = false;
      }
    }

    if (checkMapWater) {
      const { lat, lon } = metersToLatLon(px, py, originLat, originLon);
      // If Overpass segments are unavailable, probe a 1,000m radius ring in MapLibre
      const ringRadius = segments.length === 0 ? SHORE_BUFFER_METERS : 0;
      const mapOk = checkMapWater(lat, lon, ringRadius);
      if (mapOk === false) {
        onWater = false;
        if (segments.length === 0) {
          minDist = Math.min(minDist, 0);
        }
      }
    }
  }

  return { minDist, onWater };
}

export function solveCourseWithShoreClearance(params: {
  courseOptions: BuildCourseOptions;
  originLat: number;
  originLon: number;
  polylines: ShorePolyline[];
  overpassOk?: boolean;
  checkMapWater?: MapWaterChecker;
}): SolvedCoursePlacement {
  const {
    courseOptions,
    originLat,
    originLon,
    polylines,
    overpassOk = false,
    checkMapWater,
  } = params;
  const segments = polylinesToLocalSegments(polylines, originLat, originLon);
  const coastSegments = segments.filter((s) => s.isCoastline);

  const initialCourse = buildCourse(courseOptions);

  if (segments.length === 0 && !checkMapWater) {
    const openOceanDist = overpassOk ? OVERPASS_RADIUS_M : null;
    return {
      course: {
        ...initialCourse,
        minShoreDistMeters: openOceanDist,
        shoreNudgedMeters: 0,
      },
      originLat,
      originLon,
      minShoreDistMeters: openOceanDist,
      nudgedMeters: 0,
      beatSteppedDown: false,
    };
  }

  // Beat lengths to test: full configured length first, then step down to 350m min if needed
  const beatLengths: number[] = [initialCourse.beatLength];
  for (let b = initialCourse.beatLength - 35; b > 350; b -= 35) {
    beatLengths.push(b);
  }
  if (initialCourse.beatLength > 350) {
    beatLengths.push(350);
  }

  let fallbackBest: {
    course: CourseConfig;
    dx: number;
    dy: number;
    minDist: number;
    onWater: boolean;
    beatSteppedDown: boolean;
  } | null = null;

  for (let bIdx = 0; bIdx < beatLengths.length; bIdx++) {
    const beatLen = beatLengths[bIdx];
    const candCourse =
      bIdx === 0
        ? initialCourse
        : buildCourse({ ...courseOptions, beatLengthOverride: beatLen });
    const basePoints = getCourseClearancePoints(candCourse);

    // 1. Check original anchor (dx = 0, dy = 0)
    const zeroEval = evaluateCandidateClearance(
      basePoints,
      0,
      0,
      segments,
      coastSegments,
      originLat,
      originLon,
      checkMapWater
    );

    const zeroClear =
      zeroEval.onWater &&
      (segments.length === 0 || zeroEval.minDist >= SHORE_BUFFER_METERS);

    if (zeroClear) {
      const reportedDist =
        segments.length > 0 && Number.isFinite(zeroEval.minDist)
          ? Math.round(zeroEval.minDist)
          : overpassOk
          ? OVERPASS_RADIUS_M
          : null;
      return {
        course: {
          ...candCourse,
          minShoreDistMeters: reportedDist,
          shoreNudgedMeters: 0,
        },
        originLat,
        originLon,
        minShoreDistMeters: reportedDist,
        nudgedMeters: 0,
        beatSteppedDown: bIdx > 0,
      };
    }

    if (
      !fallbackBest ||
      (zeroEval.onWater && !fallbackBest.onWater) ||
      (zeroEval.onWater === fallbackBest.onWater &&
        zeroEval.minDist > fallbackBest.minDist)
    ) {
      fallbackBest = {
        course: candCourse,
        dx: 0,
        dy: 0,
        minDist: zeroEval.minDist,
        onWater: zeroEval.onWater,
        beatSteppedDown: bIdx > 0,
      };
    }

    // 2. Expanding spiral search out to 6,000m in 200m steps across 16 angles
    for (let r = 200; r <= 6000; r += 200) {
      let bestAtRadius: {
        dx: number;
        dy: number;
        minDist: number;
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
          originLat,
          originLon,
          checkMapWater
        );

        if (
          !fallbackBest ||
          (evalRes.onWater && !fallbackBest.onWater) ||
          (evalRes.onWater === fallbackBest.onWater &&
            evalRes.minDist > fallbackBest.minDist)
        ) {
          fallbackBest = {
            course: candCourse,
            dx,
            dy,
            minDist: evalRes.minDist,
            onWater: evalRes.onWater,
            beatSteppedDown: bIdx > 0,
          };
        }

        const passes =
          evalRes.onWater &&
          (segments.length === 0 || evalRes.minDist >= SHORE_BUFFER_METERS);
        if (passes) {
          if (!bestAtRadius || evalRes.minDist > bestAtRadius.minDist) {
            bestAtRadius = { dx, dy, minDist: evalRes.minDist };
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
        return {
          course: {
            ...candCourse,
            minShoreDistMeters: reportedDist,
            shoreNudgedMeters: nudgedMeters,
          },
          originLat: Math.round(nudged.lat * 100000) / 100000,
          originLon: Math.round(nudged.lon * 100000) / 100000,
          minShoreDistMeters: reportedDist,
          nudgedMeters,
          beatSteppedDown: bIdx > 0,
        };
      }
    }
  }

  // Fallback: place at best offshore water spot found
  const best = fallbackBest ?? {
    course: initialCourse,
    dx: 0,
    dy: 0,
    minDist: Infinity,
    onWater: true,
    beatSteppedDown: false,
  };
  const nudged = metersToLatLon(best.dx, best.dy, originLat, originLon);
  const nudgedMeters = Math.round(Math.hypot(best.dx, best.dy));
  const reportedDist =
    segments.length > 0 && Number.isFinite(best.minDist)
      ? Math.round(best.minDist)
      : overpassOk && best.onWater
      ? OVERPASS_RADIUS_M
      : null;

  return {
    course: {
      ...best.course,
      minShoreDistMeters: reportedDist,
      shoreNudgedMeters: nudgedMeters,
    },
    originLat: Math.round(nudged.lat * 100000) / 100000,
    originLon: Math.round(nudged.lon * 100000) / 100000,
    minShoreDistMeters: reportedDist,
    nudgedMeters,
    beatSteppedDown: best.beatSteppedDown,
  };
}
