import { Point2D } from '../types/regatta';
import {
  clamp,
  degToRad,
  latLonToMeters,
  normalize360,
  radToDeg,
} from './math';
import {
  isPointInPolygon,
  isPointOnWaterSideCoastline,
  LocalSegment,
  pointToSegmentInfo,
  polylinesToLocalSegments,
  ShorePolyline,
} from '../services/shoreline';

const GRID_HALF_SPAN_M = 4000;
const GRID_STEP_M = 80;
const GRID_SIZE = Math.round((GRID_HALF_SPAN_M * 2) / GRID_STEP_M) + 1; // 101 x 101

const HASH_CELL_M = 400;
const HASH_MIN_M = -4800;
const HASH_DIM = Math.ceil(9600 / HASH_CELL_M); // 24 x 24

export interface CurrentSpatialGrid {
  originLat: number;
  originLon: number;
  minCoord: number;
  maxCoord: number;
  stepM: number;
  size: number;
  hasShoreData: boolean;
  waterMask: Uint8Array;
  distShore: Float32Array;
  nearNx: Float32Array;
  nearNy: Float32Array;
  shelterByOctant: Float32Array;
  coastSegments: LocalSegment[];
}

export interface GridCurrentSample {
  isWater: boolean;
  distToShore: number;
  speedKts: number;
  dirDeg: number;
  scaleFactor: number;
}

function smoothstep01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

function rayHitsSegment(
  ox: number,
  oy: number,
  dx: number,
  dy: number,
  maxDist: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number | null {
  const sx = bx - ax;
  const sy = by - ay;
  const denom = dx * sy - dy * sx;
  if (Math.abs(denom) < 1e-7) return null;

  const qpx = ax - ox;
  const qpy = ay - oy;
  const t = (qpx * sy - qpy * sx) / denom;
  if (t < 15 || t > maxDist) return null;

  const u = (qpx * dy - qpy * dx) / denom;
  if (u < -0.02 || u > 1.02) return null;
  return t;
}

export function buildCurrentSpatialGrid(
  polylines: ShorePolyline[],
  originLat: number,
  originLon: number
): CurrentSpatialGrid {
  const size = GRID_SIZE;
  const count = size * size;
  const waterMask = new Uint8Array(count);
  const distShore = new Float32Array(count);
  const nearNx = new Float32Array(count);
  const nearNy = new Float32Array(count);
  const shelterByOctant = new Float32Array(count * 8);

  waterMask.fill(1);
  distShore.fill(5000);
  shelterByOctant.fill(1);

  const segments = polylinesToLocalSegments(polylines, originLat, originLon);
  const coastSegments = segments.filter((s) => s.isCoastline);

  if (segments.length === 0) {
    return {
      originLat,
      originLon,
      minCoord: -GRID_HALF_SPAN_M,
      maxCoord: GRID_HALF_SPAN_M,
      stepM: GRID_STEP_M,
      size,
      hasShoreData: false,
      waterMask,
      distShore,
      nearNx,
      nearNy,
      shelterByOctant,
      coastSegments,
    };
  }

  // Closed land/pier/breakwater polygons
  const closedLandPolys: {
    pts: Point2D[];
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  }[] = [];

  for (const poly of polylines) {
    if (!poly.isClosedLand || poly.points.length < 3) continue;
    const pts = poly.points.map((p) => latLonToMeters(p.lat, p.lon, originLat, originLon));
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
    if (
      maxX < -GRID_HALF_SPAN_M - 500 ||
      minX > GRID_HALF_SPAN_M + 500 ||
      maxY < -GRID_HALF_SPAN_M - 500 ||
      minY > GRID_HALF_SPAN_M + 500
    ) {
      continue;
    }
    closedLandPolys.push({ pts, minX, maxX, minY, maxY });
  }

  // Spatial hash for fast segment distance lookup
  const buckets: number[][] = Array.from({ length: HASH_DIM * HASH_DIM }, () => []);
  const relevantSegs: LocalSegment[] = [];
  const structureSegs: LocalSegment[] = [];
  let structMinX = Infinity;
  let structMaxX = -Infinity;
  let structMinY = Infinity;
  let structMaxY = -Infinity;

  for (const seg of segments) {
    if (
      seg.maxX < -GRID_HALF_SPAN_M - 1200 ||
      seg.minX > GRID_HALF_SPAN_M + 1200 ||
      seg.maxY < -GRID_HALF_SPAN_M - 1200 ||
      seg.minY > GRID_HALF_SPAN_M + 1200
    ) {
      continue;
    }
    const idx = relevantSegs.length;
    relevantSegs.push(seg);

    if (seg.isStructure && Math.hypot(seg.bx - seg.ax, seg.by - seg.ay) >= 12) {
      structureSegs.push(seg);
      if (seg.minX < structMinX) structMinX = seg.minX;
      if (seg.maxX > structMaxX) structMaxX = seg.maxX;
      if (seg.minY < structMinY) structMinY = seg.minY;
      if (seg.maxY > structMaxY) structMaxY = seg.maxY;
    }

    const bx0 = clamp(Math.floor((seg.minX - HASH_MIN_M) / HASH_CELL_M), 0, HASH_DIM - 1);
    const bx1 = clamp(Math.floor((seg.maxX - HASH_MIN_M) / HASH_CELL_M), 0, HASH_DIM - 1);
    const by0 = clamp(Math.floor((seg.minY - HASH_MIN_M) / HASH_CELL_M), 0, HASH_DIM - 1);
    const by1 = clamp(Math.floor((seg.maxY - HASH_MIN_M) / HASH_CELL_M), 0, HASH_DIM - 1);
    for (let bx = bx0; bx <= bx1; bx++) {
      for (let by = by0; by <= by1; by++) {
        buckets[by * HASH_DIM + bx].push(idx);
      }
    }
  }

  // Precompute octant upstream ray directions (where current comes FROM)
  const octantUpstream: { rx: number; ry: number }[] = [];
  for (let k = 0; k < 8; k++) {
    const flowRad = degToRad(k * 45);
    octantUpstream.push({
      rx: -Math.sin(flowRad),
      ry: -Math.cos(flowRad),
    });
  }

  const seenStamp = new Int32Array(relevantSegs.length);
  let stamp = 0;

  for (let iy = 0; iy < size; iy++) {
    const y = -GRID_HALF_SPAN_M + iy * GRID_STEP_M;
    const cyCell = clamp(Math.floor((y - HASH_MIN_M) / HASH_CELL_M), 0, HASH_DIM - 1);

    for (let ix = 0; ix < size; ix++) {
      const x = -GRID_HALF_SPAN_M + ix * GRID_STEP_M;
      const gIdx = iy * size + ix;
      const cxCell = clamp(Math.floor((x - HASH_MIN_M) / HASH_CELL_M), 0, HASH_DIM - 1);

      let bestDist = Infinity;
      let bestCx = x;
      let bestCy = y;

      // Search expanding rings in spatial hash (up to +-3 cells = 1,200m first)
      stamp++;
      const rSearch = 3;
      const x0 = Math.max(0, cxCell - rSearch);
      const x1 = Math.min(HASH_DIM - 1, cxCell + rSearch);
      const y0 = Math.max(0, cyCell - rSearch);
      const y1 = Math.min(HASH_DIM - 1, cyCell + rSearch);

      for (let by = y0; by <= y1; by++) {
        for (let bx = x0; bx <= x1; bx++) {
          const list = buckets[by * HASH_DIM + bx];
          for (let li = 0; li < list.length; li++) {
            const sIdx = list[li];
            if (seenStamp[sIdx] === stamp) continue;
            seenStamp[sIdx] = stamp;

            const seg = relevantSegs[sIdx];
            if (
              x < seg.minX - bestDist ||
              x > seg.maxX + bestDist ||
              y < seg.minY - bestDist ||
              y > seg.maxY + bestDist
            ) {
              continue;
            }
            const info = pointToSegmentInfo(x, y, seg.ax, seg.ay, seg.bx, seg.by);
            if (info.dist < bestDist) {
              bestDist = info.dist;
              bestCx = info.cx;
              bestCy = info.cy;
            }
          }
        }
      }

      if (!Number.isFinite(bestDist)) {
        bestDist = 3000;
      }

      distShore[gIdx] = bestDist;
      if (bestDist > 0.5 && bestDist < 1200) {
        const dx = bestCx - x;
        const dy = bestCy - y;
        const len = Math.hypot(dx, dy);
        if (len > 1e-4) {
          nearNx[gIdx] = dx / len;
          nearNy[gIdx] = dy / len;
        }
      }

      // Land & structure mask
      let onWater = bestDist >= 18;
      if (onWater && closedLandPolys.length > 0) {
        for (let pIdx = 0; pIdx < closedLandPolys.length; pIdx++) {
          const poly = closedLandPolys[pIdx];
          if (
            x >= poly.minX &&
            x <= poly.maxX &&
            y >= poly.minY &&
            y <= poly.maxY &&
            isPointInPolygon(x, y, poly.pts)
          ) {
            onWater = false;
            break;
          }
        }
      }
      if (onWater && coastSegments.length > 0) {
        if (!isPointOnWaterSideCoastline(x, y, coastSegments)) {
          onWater = false;
        }
      }
      waterMask[gIdx] = onWater ? 1 : 0;

      // Upstream breakwater / groyne lee shelter attenuation (within 1,800m of structures)
      if (
        onWater &&
        structureSegs.length > 0 &&
        x >= structMinX - 1800 &&
        x <= structMaxX + 1800 &&
        y >= structMinY - 1800 &&
        y <= structMaxY + 1800
      ) {
        const baseOct = gIdx * 8;
        for (let k = 0; k < 8; k++) {
          const { rx, ry } = octantUpstream[k];
          let minHit = Infinity;
          for (let s = 0; s < structureSegs.length; s++) {
            const seg = structureSegs[s];
            const hit = rayHitsSegment(
              x,
              y,
              rx,
              ry,
              1650,
              seg.ax,
              seg.ay,
              seg.bx,
              seg.by
            );
            if (hit !== null && hit < minHit) {
              minHit = hit;
            }
          }
          if (minHit < 1650) {
            const recovery = smoothstep01((minHit - 120) / 1530);
            shelterByOctant[baseOct + k] = 0.3 + 0.7 * recovery;
          }
        }
      }
    }
  }

  return {
    originLat,
    originLon,
    minCoord: -GRID_HALF_SPAN_M,
    maxCoord: GRID_HALF_SPAN_M,
    stepM: GRID_STEP_M,
    size,
    hasShoreData: relevantSegs.length > 0,
    waterMask,
    distShore,
    nearNx,
    nearNy,
    shelterByOctant,
    coastSegments,
  };
}

export function isPointWaterInGrid(
  grid: CurrentSpatialGrid | null | undefined,
  x: number,
  y: number,
  minShoreDistM: number = 30
): boolean {
  if (!grid || !grid.hasShoreData) return true;

  const fx = (x - grid.minCoord) / grid.stepM;
  const fy = (y - grid.minCoord) / grid.stepM;
  if (fx < 0 || fy < 0 || fx > grid.size - 1 || fy > grid.size - 1) {
    if (grid.coastSegments.length > 0) {
      return isPointOnWaterSideCoastline(x, y, grid.coastSegments);
    }
    return true;
  }

  const ix0 = Math.min(grid.size - 2, Math.floor(fx));
  const iy0 = Math.min(grid.size - 2, Math.floor(fy));
  const tx = fx - ix0;
  const ty = fy - iy0;

  const i00 = iy0 * grid.size + ix0;
  const i10 = i00 + 1;
  const i01 = i00 + grid.size;
  const i11 = i01 + 1;

  if (
    grid.waterMask[i00] === 0 ||
    grid.waterMask[i10] === 0 ||
    grid.waterMask[i01] === 0 ||
    grid.waterMask[i11] === 0
  ) {
    return false;
  }

  const d =
    grid.distShore[i00] * (1 - tx) * (1 - ty) +
    grid.distShore[i10] * tx * (1 - ty) +
    grid.distShore[i01] * (1 - tx) * ty +
    grid.distShore[i11] * tx * ty;

  return d > minShoreDistM;
}

export function sampleCurrentSpatialGrid(
  grid: CurrentSpatialGrid | null | undefined,
  x: number,
  y: number,
  rawSpeedKts: number,
  rawDirDeg: number
): GridCurrentSample {
  const normDir = normalize360(rawDirDeg);
  if (!grid || !grid.hasShoreData || rawSpeedKts <= 0.002) {
    return {
      isWater: true,
      distToShore: 5000,
      speedKts: Math.max(0, rawSpeedKts),
      dirDeg: normDir,
      scaleFactor: 1,
    };
  }

  const fx = (x - grid.minCoord) / grid.stepM;
  const fy = (y - grid.minCoord) / grid.stepM;
  if (fx < 0 || fy < 0 || fx > grid.size - 1 || fy > grid.size - 1) {
    const onWater =
      grid.coastSegments.length === 0 ||
      isPointOnWaterSideCoastline(x, y, grid.coastSegments);
    return {
      isWater: onWater,
      distToShore: onWater ? 2000 : 0,
      speedKts: onWater ? rawSpeedKts : 0,
      dirDeg: normDir,
      scaleFactor: onWater ? 1 : 0,
    };
  }

  const ix0 = Math.min(grid.size - 2, Math.floor(fx));
  const iy0 = Math.min(grid.size - 2, Math.floor(fy));
  const tx = fx - ix0;
  const ty = fy - iy0;
  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;

  const i00 = iy0 * grid.size + ix0;
  const i10 = i00 + 1;
  const i01 = i00 + grid.size;
  const i11 = i01 + 1;

  const waterFrac =
    grid.waterMask[i00] * w00 +
    grid.waterMask[i10] * w10 +
    grid.waterMask[i01] * w01 +
    grid.waterMask[i11] * w11;

  const distToShore =
    grid.distShore[i00] * w00 +
    grid.distShore[i10] * w10 +
    grid.distShore[i01] * w01 +
    grid.distShore[i11] * w11;

  if (waterFrac < 0.5 || distToShore < 20) {
    return {
      isWater: false,
      distToShore,
      speedKts: 0,
      dirDeg: normDir,
      scaleFactor: 0,
    };
  }

  // Interpolate upstream breakwater shelter factor across adjacent octants
  const octF = (normDir / 45) % 8;
  const o0 = Math.floor(octF) & 7;
  const o1 = (o0 + 1) & 7;
  const oFrac = octF - Math.floor(octF);
  const s00 =
    grid.shelterByOctant[i00 * 8 + o0] * (1 - oFrac) +
    grid.shelterByOctant[i00 * 8 + o1] * oFrac;
  const s10 =
    grid.shelterByOctant[i10 * 8 + o0] * (1 - oFrac) +
    grid.shelterByOctant[i10 * 8 + o1] * oFrac;
  const s01 =
    grid.shelterByOctant[i01 * 8 + o0] * (1 - oFrac) +
    grid.shelterByOctant[i01 * 8 + o1] * oFrac;
  const s11 =
    grid.shelterByOctant[i11 * 8 + o0] * (1 - oFrac) +
    grid.shelterByOctant[i11 * 8 + o1] * oFrac;
  const shelterMult = s00 * w00 + s10 * w10 + s01 * w01 + s11 * w11;

  // Nearshore friction / attenuation within ~600m of shore, groynes, or breakwaters
  const frictionMult =
    distToShore < 600
      ? 0.28 + 0.72 * smoothstep01((distToShore - 25) / 575)
      : 1.0;

  const scaleFactor = clamp(frictionMult * shelterMult, 0.18, 1.0);
  const speedKts = rawSpeedKts * scaleFactor;

  // Shore-parallel deflection within ~800m of coastline or breakwater
  let outDir = normDir;
  if (distToShore < 800) {
    const nx =
      grid.nearNx[i00] * w00 +
      grid.nearNx[i10] * w10 +
      grid.nearNx[i01] * w01 +
      grid.nearNx[i11] * w11;
    const ny =
      grid.nearNy[i00] * w00 +
      grid.nearNy[i10] * w10 +
      grid.nearNy[i01] * w01 +
      grid.nearNy[i11] * w11;
    const nLen = Math.hypot(nx, ny);
    if (nLen > 0.15) {
      const unx = nx / nLen;
      const uny = ny / nLen;
      const rad = degToRad(normDir);
      const ux = Math.sin(rad);
      const uy = Math.cos(rad);
      const vDotN = ux * unx + uy * uny;

      const deflectW = smoothstep01(1 - (distToShore - 50) / 750);
      // Strong removal when flowing into shore/breakwater; gentler tangential alignment otherwise
      const normalRemove = vDotN > 0 ? 0.97 * deflectW : 0.45 * deflectW;
      const vx = ux - normalRemove * vDotN * unx;
      const vy = uy - normalRemove * vDotN * uny;
      if (Math.hypot(vx, vy) > 1e-4) {
        outDir = normalize360(radToDeg(Math.atan2(vx, vy)));
      }
    }
  }

  return {
    isWater: true,
    distToShore,
    speedKts,
    dirDeg: outDir,
    scaleFactor,
  };
}
