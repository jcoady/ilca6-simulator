import {
  BoatState,
  CourseConfig,
  CourseFormat,
  CourseStep,
  FinishDirection,
  Point2D,
  SanPedroActiveArea,
  TargetRaceDuration,
  VilamouraAreaMode,
  WindState,
} from '../types/regatta';
import {
  clamp,
  courseToWorld,
  degToRad,
  dist2D,
  KTS_TO_MPS,
  worldToCourse,
} from './math';
import {
  getIlca6PolarSpeed,
  getOptimalDownwindTwa,
  getOptimalUpwindTwa,
} from './polar';

export interface BuildCourseOptions {
  format?: CourseFormat;
  axisDeg?: number;
  startBiasDeg?: number;
  autoScaleToWind?: boolean;
  windSpeedKts?: number;
  targetDurationMinutes?: TargetRaceDuration;
  beatLengthOverride?: number;
  originLat?: number;
  originLon?: number;
  sanPedroAreaNumber?: SanPedroActiveArea | null;
  constrainToSf2a?: boolean;
  constrainToIracema?: boolean;
  constrainToVilamoura?: boolean;
  vilamouraArea?: VilamouraAreaMode | null;
}

const FORMAT_DISTANCE_PROFILE: Record<
  CourseFormat,
  {
    upFactor: number;
    downFactor: number;
    reachFactor: number;
    fixedDistM: number;
    fixedTimeSec: number;
  }
> = {
  LA28_SPRINT: {
    upFactor: 1.9,
    downFactor: 1.85,
    reachFactor: 0,
    fixedDistM: 200,
    fixedTimeSec: 50,
  },
  LA2: {
    upFactor: 1.95,
    downFactor: 1.92,
    reachFactor: 0,
    fixedDistM: 120,
    fixedTimeSec: 45,
  },
  LA3: {
    upFactor: 2.92,
    downFactor: 2.86,
    reachFactor: 0,
    fixedDistM: 180,
    fixedTimeSec: 65,
  },
  W2: {
    upFactor: 1.95,
    downFactor: 0.95,
    reachFactor: 0,
    fixedDistM: 60,
    fixedTimeSec: 38,
  },
  W3: {
    upFactor: 2.92,
    downFactor: 1.92,
    reachFactor: 0,
    fixedDistM: 120,
    fixedTimeSec: 60,
  },
  I2: {
    upFactor: 1.93,
    downFactor: 1.61,
    reachFactor: 0.62,
    fixedDistM: 116,
    fixedTimeSec: 56,
  },
  I3: {
    upFactor: 2.86,
    downFactor: 2.54,
    reachFactor: 0.62,
    fixedDistM: 116,
    fixedTimeSec: 72,
  },
  O2: {
    upFactor: 1.68,
    downFactor: 1.36,
    reachFactor: 0.69,
    fixedDistM: 128,
    fixedTimeSec: 58,
  },
  T2: {
    upFactor: 1.95,
    downFactor: 0.98,
    reachFactor: 1.34,
    fixedDistM: 0,
    fixedTimeSec: 46,
  },
};

/**
 * Calculates the beat distance (m) needed so the lead ILCA 6 ghost boat finishes
 * right around `targetDurationMinutes` given the current wind speed polar VMG.
 */
export function calculateBeatLengthForTargetDuration(
  format: CourseFormat,
  targetDurationMinutes: TargetRaceDuration,
  windSpeedKts: number
): number {
  const tws = clamp(windSpeedKts, 4, 30);
  const optUp = getOptimalUpwindTwa(tws);
  const upSpeedMps = getIlca6PolarSpeed(optUp, tws) * KTS_TO_MPS;
  const effUpVmgMps = Math.max(
    0.7,
    upSpeedMps * Math.cos(degToRad(optUp)) * 0.94
  );

  const optDown = getOptimalDownwindTwa(tws);
  const downSpeedMps = getIlca6PolarSpeed(optDown, tws) * KTS_TO_MPS;
  const effDownVmgMps = Math.max(
    0.8,
    downSpeedMps * Math.abs(Math.cos(degToRad(optDown))) * 0.94
  );

  const effReachMps = Math.max(
    1.1,
    getIlca6PolarSpeed(95, tws) * KTS_TO_MPS * 0.95
  );

  const p = FORMAT_DISTANCE_PROFILE[format];
  const targetSec = targetDurationMinutes * 60;
  const fixedSec = p.fixedDistM / effReachMps + p.fixedTimeSec;
  const secPerMeter =
    p.upFactor / effUpVmgMps +
    p.downFactor / effDownVmgMps +
    p.reachFactor / effReachMps;

  const rawBeat = (targetSec - fixedSec) / Math.max(0.1, secPerMeter);
  return clamp(Math.round(rawBeat / 10) * 10, 350, 2600);
}

const SF2A_CENTER_LAT = 33.6915;
const SF2A_CENTER_LON = -118.2795;
const SF2A_MAX_COURSE_RADIUS_M = 875;

const IRACEMA_CENTER_LAT = -3.701417;
const IRACEMA_CENTER_LON = -38.528033;
const IRACEMA_MAX_COURSE_RADIUS_M = 975;

const VILAMOURA_MAX_COURSE_RADIUS_M = 825;
const VILAMOURA_CENTERS: { lat: number; lon: number; id: VilamouraAreaMode }[] = [
  { id: 'charlie', lat: 37.057, lon: -8.14 },
  { id: 'alpha', lat: 37.055, lon: -8.12 },
  { id: 'bravo', lat: 37.052, lon: -8.096 },
];

function detectNearVilamouraCenter(lat?: number, lon?: number): VilamouraAreaMode | null {
  if (typeof lat !== 'number' || typeof lon !== 'number') return null;
  for (const c of VILAMOURA_CENTERS) {
    const dy = (lat - c.lat) * 111111;
    const dx = (lon - c.lon) * 111111 * Math.cos((c.lat * Math.PI) / 180);
    if (Math.hypot(dx, dy) <= 1800) return c.id;
  }
  return null;
}

function isNearSf2aCenter(lat?: number, lon?: number): boolean {
  if (typeof lat !== 'number' || typeof lon !== 'number') return false;
  const dy = (lat - SF2A_CENTER_LAT) * 111111;
  const dx = (lon - SF2A_CENTER_LON) * 111111 * Math.cos((SF2A_CENTER_LAT * Math.PI) / 180);
  return Math.hypot(dx, dy) <= 900;
}

function isNearIracemaCenter(lat?: number, lon?: number): boolean {
  if (typeof lat !== 'number' || typeof lon !== 'number') return false;
  const dy = (lat - IRACEMA_CENTER_LAT) * 111111;
  const dx =
    (lon - IRACEMA_CENTER_LON) * 111111 * Math.cos((IRACEMA_CENTER_LAT * Math.PI) / 180);
  return Math.hypot(dx, dy) <= 1000;
}

function calculateBeatLengthWithExtraLap(
  format: CourseFormat,
  targetDurationMinutes: TargetRaceDuration,
  windSpeedKts: number,
  extraLap: boolean
): number {
  if (!extraLap) {
    return calculateBeatLengthForTargetDuration(format, targetDurationMinutes, windSpeedKts);
  }
  const tws = clamp(windSpeedKts, 4, 30);
  const optUp = getOptimalUpwindTwa(tws);
  const upSpeedMps = getIlca6PolarSpeed(optUp, tws) * KTS_TO_MPS;
  const effUpVmgMps = Math.max(0.7, upSpeedMps * Math.cos(degToRad(optUp)) * 0.94);

  const optDown = getOptimalDownwindTwa(tws);
  const downSpeedMps = getIlca6PolarSpeed(optDown, tws) * KTS_TO_MPS;
  const effDownVmgMps = Math.max(
    0.8,
    downSpeedMps * Math.abs(Math.cos(degToRad(optDown))) * 0.94
  );

  const effReachMps = Math.max(1.1, getIlca6PolarSpeed(95, tws) * KTS_TO_MPS * 0.95);
  const base = FORMAT_DISTANCE_PROFILE[format];
  const extraUp = format === 'O2' ? 0.68 : 0.93;
  const extraDown =
    format === 'T2' ? 0.5 : format === 'O2' ? 0.68 : 0.93;
  const extraReach = format === 'T2' ? 0.68 : 0;

  const targetSec = targetDurationMinutes * 60;
  const fixedSec = base.fixedDistM / effReachMps + base.fixedTimeSec + 18;
  const secPerMeter =
    (base.upFactor + extraUp) / effUpVmgMps +
    (base.downFactor + extraDown) / effDownVmgMps +
    (base.reachFactor + extraReach) / effReachMps;

  const rawBeat = (targetSec - fixedSec) / Math.max(0.1, secPerMeter);
  return clamp(Math.round(rawBeat / 10) * 10, 350, 2600);
}

/**
 * When sailing Full (45-50m) inside San Pedro SF-2A (diameter 1,800m),
 * 2-lap beats exceed ~1,350-1,600m and won't fit cleanly inside SF-2A.
 * Automatically upgrades 2-lap formats (W2/LA2/I2) to 3-lap formats (W3/LA3/I3)
 * so the course stays inside SF-2A with ~1,150-1,350m beats and hits 45-50m.
 */
export function resolveFormatForSanPedroSf2a(
  format: CourseFormat,
  targetDurationMinutes: TargetRaceDuration,
  windSpeedKts: number,
  insideCircle: boolean,
  maxBeatM: number = 1350
): { format: CourseFormat; upgradedFrom: CourseFormat | null } {
  if (!insideCircle) {
    return { format, upgradedFrom: null };
  }

  if (targetDurationMinutes === 48) {
    const upgradeMap: Partial<Record<CourseFormat, CourseFormat>> = {
      W2: 'W3',
      LA2: 'LA3',
      I2: 'I3',
    };
    const nextFmt = upgradeMap[format];
    if (nextFmt) {
      const beat2Lap = calculateBeatLengthForTargetDuration(
        format,
        targetDurationMinutes,
        windSpeedKts
      );
      if (beat2Lap > maxBeatM) {
        return { format: nextFmt, upgradedFrom: format };
      }
    }
  } else if (targetDurationMinutes === 15) {
    const downgradeMap: Partial<Record<CourseFormat, CourseFormat>> = {
      W3: 'W2',
      LA3: 'LA2',
      I3: 'I2',
    };
    const nextFmt = downgradeMap[format];
    if (nextFmt) {
      return { format: nextFmt, upgradedFrom: format };
    }
  }

  return { format, upgradedFrom: null };
}

export function buildCourse(options: BuildCourseOptions = {}): CourseConfig {
  const format: CourseFormat = options.format ?? 'W2';
  const axisDeg = options.axisDeg ?? 0;
  const startBiasDeg = clamp(options.startBiasDeg ?? 0, -10, 10);
  const autoScaleToWind = options.autoScaleToWind ?? true;
  const windSpeedKts = options.windSpeedKts ?? 11.0;
  const targetDurationMinutes: TargetRaceDuration =
    options.targetDurationMinutes ?? (format === 'LA28_SPRINT' ? 15 : 48);

  const inSf2a =
    options.constrainToSf2a ??
    (options.sanPedroAreaNumber === 2 &&
      isNearSf2aCenter(options.originLat, options.originLon));
  const inIracema =
    !inSf2a &&
    (options.constrainToIracema ?? isNearIracemaCenter(options.originLat, options.originLon));
  const detectedVilamoura = detectNearVilamouraCenter(options.originLat, options.originLon);
  const inVilamoura =
    !inSf2a &&
    !inIracema &&
    (options.constrainToVilamoura ?? detectedVilamoura !== null);
  const resolvedVilamouraArea: VilamouraAreaMode | null = inVilamoura
    ? options.vilamouraArea ?? detectedVilamoura ?? 'charlie'
    : null;
  const maxCircleRadiusM = inSf2a
    ? SF2A_MAX_COURSE_RADIUS_M
    : inIracema
    ? IRACEMA_MAX_COURSE_RADIUS_M
    : inVilamoura
    ? VILAMOURA_MAX_COURSE_RADIUS_M
    : null;

  const lineLength = format === 'LA28_SPRINT' ? 85 : 190;

  // Start line tilted by startBiasDeg (- = Pin favored, + = Boat favored)
  const halfLine = lineLength * 0.5;
  const bRad = degToRad(startBiasDeg);
  const pinLocal: Point2D = {
    x: -halfLine * Math.cos(bRad),
    y: -halfLine * Math.sin(bRad),
  };
  const rcLocal: Point2D = {
    x: halfLine * Math.cos(bRad),
    y: halfLine * Math.sin(bRad),
  };

  const buildRawMarks = (curBeat: number, reachScale: number) => {
    const m1: Point2D = { x: 0, y: curBeat };
    let off: Point2D | null = null;
    let m2: Point2D | null = null;
    let wing: Point2D | null = null;
    let gateL: Point2D | null = null;
    let gateR: Point2D | null = null;
    let innerGateL: Point2D | null = null;
    let innerGateR: Point2D | null = null;
    let finA: Point2D;
    let finB: Point2D;
    let fDir: FinishDirection;

    if (format === 'LA28_SPRINT') {
      off = { x: -48, y: curBeat - 8 };
      gateL = { x: -28, y: 42 };
      gateR = { x: 28, y: 42 };
      finA = { x: 86, y: 18 };
      finB = { x: 86, y: -26 };
      fDir = 'REACH_EAST';
    } else if (format === 'LA2' || format === 'LA3') {
      off = { x: -58, y: curBeat - 8 };
      gateL = { x: -34, y: 62 };
      gateR = { x: 34, y: 62 };
      finA = { x: -46, y: 14 };
      finB = { x: 46, y: 14 };
      fDir = 'DOWNWIND';
    } else if (format === 'I2' || format === 'I3' || format === 'O2') {
      const isOuter = format === 'O2';
      // Mark 2 placed to port (left) of Mark 1 at ~65°-68° interior reach angle (~112°-115° off TWD)
      const m2X = -Math.round(curBeat * (isOuter ? 0.64 : 0.56) * reachScale);
      const m2Y = Math.round(curBeat * 0.74);
      m2 = { x: m2X, y: m2Y };
      // Outer Gate 3s/3p directly downwind of Mark 2, parallel to the inner beat
      gateL = { x: m2X - 32, y: 55 };
      gateR = { x: m2X + 32, y: 55 };
      // Inner Gate 4s/4p directly downwind of Mark 1 (used by Inner Trapezoid I2 / I3)
      if (!isOuter) {
        innerGateL = { x: -32, y: 55 };
        innerGateR = { x: 32, y: 55 };
      }
      // Finish line on the final reach down from 3p
      const finX = m2X + Math.round((isOuter ? 128 : 116) * Math.max(0.82, reachScale));
      finA = { x: finX, y: 24 };
      finB = { x: finX, y: -24 };
      fDir = 'REACH_EAST';
    } else if (format === 'T2') {
      wing = {
        x: -Math.round(curBeat * 0.48 * reachScale),
        y: Math.round(curBeat * 0.5),
      };
      gateL = { x: -34, y: 62 };
      gateR = { x: 34, y: 62 };
      finA = { x: -46, y: 14 };
      finB = { x: 46, y: 14 };
      fDir = 'DOWNWIND';
    } else if (format === 'W3') {
      off = { x: -58, y: curBeat - 8 };
      gateL = { x: -34, y: 48 };
      gateR = { x: 34, y: 48 };
      finA = m1;
      finB = { x: 64, y: curBeat };
      fDir = 'UPWIND';
    } else {
      // Default W2 Windward Finish
      off = { x: -58, y: curBeat - 8 };
      gateL = { x: -34, y: 48 };
      gateR = { x: 34, y: 48 };
      finA = m1;
      finB = { x: 64, y: curBeat };
      fDir = 'UPWIND';
    }

    const rawMarks: Point2D[] = [pinLocal, rcLocal, m1, finA, finB];
    if (off) rawMarks.push(off);
    if (m2) rawMarks.push(m2);
    if (wing) rawMarks.push(wing);
    if (gateL) rawMarks.push(gateL);
    if (gateR) rawMarks.push(gateR);
    if (innerGateL) rawMarks.push(innerGateL);
    if (innerGateR) rawMarks.push(innerGateR);

    let bMinX = Infinity;
    let bMaxX = -Infinity;
    let bMinY = Infinity;
    let bMaxY = -Infinity;
    for (const p of rawMarks) {
      if (p.x < bMinX) bMinX = p.x;
      if (p.x > bMaxX) bMaxX = p.x;
      if (p.y < bMinY) bMinY = p.y;
      if (p.y > bMaxY) bMaxY = p.y;
    }

    const cx = (bMinX + bMaxX) * 0.5;
    const cy = (bMinY + bMaxY) * 0.5;

    // Max radius across all translated marks + 100m pre-start staging corners
    const dxLine = rcLocal.x - pinLocal.x;
    const dyLine = rcLocal.y - pinLocal.y;
    const lenLine = Math.hypot(dxLine, dyLine) || 1;
    const lx = dxLine / lenLine;
    const ly = dyLine / lenLine;
    const nx = dyLine / lenLine;
    const ny = -dxLine / lenLine;
    const flare = 100 * Math.tan(degToRad(10));
    const prePin: Point2D = {
      x: pinLocal.x + nx * 100 - lx * flare,
      y: pinLocal.y + ny * 100 - ly * flare,
    };
    const preRc: Point2D = {
      x: rcLocal.x + nx * 100 + lx * flare,
      y: rcLocal.y + ny * 100 + ly * flare,
    };

    let maxRadius = 0;
    for (const p of [...rawMarks, prePin, preRc]) {
      const r = Math.hypot(p.x - cx, p.y - cy);
      if (r > maxRadius) maxRadius = r;
    }

    return {
      m1,
      off,
      m2,
      wing,
      gateL,
      gateR,
      innerGateL,
      innerGateR,
      finA,
      finB,
      fDir,
      cx,
      cy,
      maxRadius,
    };
  };

  let extraLap = false;
  let reachScale = 1.0;
  let beatLength = Math.max(
    350,
    Math.round(
      options.beatLengthOverride ??
        calculateBeatLengthForTargetDuration(
          format,
          targetDurationMinutes,
          windSpeedKts
        )
    )
  );

  let raw = buildRawMarks(beatLength, reachScale);

  // Inside SF-2A (900m radius) or Fortaleza Iracema (1,000m radius), keep course center locked
  // while scaling laps / reach width / beatLength so every format fits cleanly inside the racing circle.
  if (maxCircleRadiusM !== null) {
    if (
      options.beatLengthOverride == null &&
      targetDurationMinutes === 48 &&
      raw.maxRadius > maxCircleRadiusM &&
      (format === 'O2' ||
        format === 'T2' ||
        format === 'W3' ||
        format === 'LA3' ||
        format === 'I3')
    ) {
      extraLap = true;
      beatLength = calculateBeatLengthWithExtraLap(
        format,
        targetDurationMinutes,
        windSpeedKts,
        true
      );
      raw = buildRawMarks(beatLength, reachScale);
    }

    if (
      raw.maxRadius > maxCircleRadiusM &&
      (format === 'I2' || format === 'I3' || format === 'O2' || format === 'T2')
    ) {
      for (const candidateScale of [0.85, 0.72]) {
        reachScale = candidateScale;
        raw = buildRawMarks(beatLength, reachScale);
        if (raw.maxRadius <= maxCircleRadiusM) break;
      }
    }

    if (options.beatLengthOverride == null && raw.maxRadius > maxCircleRadiusM) {
      for (let iter = 0; iter < 6 && raw.maxRadius > maxCircleRadiusM; iter++) {
        const scaled = Math.max(
          350,
          Math.floor((beatLength * (maxCircleRadiusM - 8)) / raw.maxRadius / 5) * 5
        );
        if (scaled >= beatLength) break;
        beatLength = scaled;
        raw = buildRawMarks(beatLength, reachScale);
      }
    }
  }

  const {
    m1: mark1Local,
    off: offsetLocal,
    m2: mark2Local,
    wing: wingLocal,
    gateL: gateLeftLocal,
    gateR: gateRightLocal,
    innerGateL: innerGateLeftLocal,
    innerGateR: innerGateRightLocal,
    finA: finishALocal,
    finB: finishBLocal,
    fDir: finishDir,
    cx,
    cy,
  } = raw;

  const toW = (p: Point2D): Point2D =>
    courseToWorld(p.x - cx, p.y - cy, axisDeg);
  const startCenterLocal: Point2D = { x: -cx, y: -cy };

  const mark1 = toW(mark1Local);
  const offsetMark = offsetLocal ? toW(offsetLocal) : null;
  const mark2 = mark2Local ? toW(mark2Local) : null;
  const wingMark = wingLocal ? toW(wingLocal) : null;
  const gateLeft = gateLeftLocal ? toW(gateLeftLocal) : null;
  const gateRight = gateRightLocal ? toW(gateRightLocal) : null;
  const innerGateLeft = innerGateLeftLocal ? toW(innerGateLeftLocal) : null;
  const innerGateRight = innerGateRightLocal ? toW(innerGateRightLocal) : null;
  const finishA = finishALocal === mark1Local ? mark1 : toW(finishALocal);
  const finishB = toW(finishBLocal);

  const steps: CourseStep[] = [];
  if (format === 'LA28_SPRINT') {
    steps.push(
      { kind: 'UPWIND_MARK', label: 'Beat 1 · Mark 1', target: mark1 },
      { kind: 'OFFSET_MARK', label: 'Offset 1', target: offsetMark! },
      { kind: 'GATE', label: 'Run 1 · Gate', gateLeft: gateLeft!, gateRight: gateRight! },
      { kind: 'UPWIND_MARK', label: 'Beat 2 · Mark 1', target: mark1 },
      { kind: 'OFFSET_MARK', label: 'Offset 2', target: offsetMark! },
      { kind: 'GATE', label: 'Run 2 · Gate', gateLeft: gateLeft!, gateRight: gateRight! },
      { kind: 'FINISH_LINE', label: 'Short Reach Finish', finishA, finishB, finishDir }
    );
  } else if (format === 'LA2' || format === 'LA3') {
    const beats = (format === 'LA3' ? 3 : 2) + (extraLap ? 1 : 0);
    for (let b = 1; b <= beats; b++) {
      steps.push(
        { kind: 'UPWIND_MARK', label: `Beat ${b} · Mark 1`, target: mark1 },
        { kind: 'OFFSET_MARK', label: `Offset ${b}`, target: offsetMark! }
      );
      if (b < beats) {
        steps.push({
          kind: 'GATE',
          label: `Run ${b} · Gate`,
          gateLeft: gateLeft!,
          gateRight: gateRight!,
        });
      } else {
        steps.push({
          kind: 'FINISH_LINE',
          label: `Run ${b} · Leeward Finish`,
          finishA,
          finishB,
          finishDir,
        });
      }
    }
  } else if (format === 'I2' || format === 'I3') {
    // Authentic World Sailing / ILCA Inner Trapezoid:
    // I2: Start → M1 (port) → Gate 4s/4p → M1 (port) → M2 (port) → Gate 3s/3p (round 3p to port) → Finish
    // I3: Adds an extra inner beat/run lap through Gate 4s/4p before the outer reach/run to Finish.
    const innerLaps = (format === 'I3' ? 3 : 2) + (extraLap ? 1 : 0);
    for (let lap = 1; lap < innerLaps; lap++) {
      steps.push(
        { kind: 'UPWIND_MARK', label: `Lap ${lap} • Beat → M1`, target: mark1 },
        {
          kind: 'GATE',
          label: `Lap ${lap} • Run → Gate 4`,
          gateLeft: innerGateLeft!,
          gateRight: innerGateRight!,
        }
      );
    }
    steps.push(
      { kind: 'UPWIND_MARK', label: `Lap ${innerLaps} • Beat → M1`, target: mark1 },
      { kind: 'REACH_MARK', label: `Lap ${innerLaps} • Reach → M2`, target: mark2! },
      {
        kind: 'GATE',
        label: `Lap ${innerLaps} • Run → Gate 3`,
        gateLeft: gateLeft!,
        gateRight: gateRight!,
        requiredGateMark: 'R',
      },
      {
        kind: 'FINISH_LINE',
        label: 'Final Reach → Finish',
        finishA,
        finishB,
        finishDir,
      }
    );
  } else if (format === 'O2') {
    // Authentic World Sailing / ILCA Outer Trapezoid:
    // O2: Start → M1 (port) → M2 (port) → Gate 3s/3p → M2 (port) → Gate 3s/3p (round 3p to port) → Finish
    const outerLaps = 2 + (extraLap ? 1 : 0);
    steps.push(
      { kind: 'UPWIND_MARK', label: 'Lap 1 • Beat → M1', target: mark1 },
      { kind: 'REACH_MARK', label: 'Lap 1 • Reach → M2', target: mark2! },
      {
        kind: 'GATE',
        label: 'Lap 1 • Run → Gate 3',
        gateLeft: gateLeft!,
        gateRight: gateRight!,
      }
    );
    for (let lap = 2; lap <= outerLaps; lap++) {
      const isFinalOuter = lap === outerLaps;
      steps.push(
        { kind: 'UPWIND_MARK', label: `Lap ${lap} • Beat → M2`, target: mark2! },
        {
          kind: 'GATE',
          label: `Lap ${lap} • Run → Gate 3`,
          gateLeft: gateLeft!,
          gateRight: gateRight!,
          ...(isFinalOuter ? { requiredGateMark: 'R' as const } : {}),
        }
      );
    }
    steps.push({
      kind: 'FINISH_LINE',
      label: 'Final Reach → Finish',
      finishA,
      finishB,
      finishDir,
    });
  } else if (format === 'T2') {
    const laps = 2 + (extraLap ? 1 : 0);
    for (let lap = 1; lap < laps; lap++) {
      steps.push(
        { kind: 'UPWIND_MARK', label: `Beat ${lap} · Mark 1`, target: mark1 },
        { kind: 'REACH_MARK', label: `Reach ${lap} · Wing Mark`, target: wingMark! },
        { kind: 'GATE', label: `Reach ${lap} · Gate`, gateLeft: gateLeft!, gateRight: gateRight! }
      );
    }
    steps.push(
      { kind: 'UPWIND_MARK', label: `Beat ${laps} · Mark 1`, target: mark1 },
      { kind: 'FINISH_LINE', label: 'Run · Finish', finishA, finishB, finishDir }
    );
  } else if (format === 'W3') {
    const beats = 3 + (extraLap ? 1 : 0);
    for (let b = 1; b < beats; b++) {
      steps.push(
        { kind: 'UPWIND_MARK', label: `Beat ${b} · Mark 1`, target: mark1 },
        { kind: 'OFFSET_MARK', label: `Offset ${b}`, target: offsetMark! },
        { kind: 'GATE', label: `Run ${b} · Gate`, gateLeft: gateLeft!, gateRight: gateRight! }
      );
    }
    steps.push({
      kind: 'FINISH_LINE',
      label: `Beat ${beats} · Finish`,
      finishA,
      finishB,
      finishDir,
    });
  } else {
    steps.push(
      { kind: 'UPWIND_MARK', label: 'Leg 1 · Upwind', target: mark1 },
      { kind: 'OFFSET_MARK', label: 'Offset Reach', target: offsetMark! },
      { kind: 'GATE', label: 'Leg 2 · Downwind', gateLeft: gateLeft!, gateRight: gateRight! },
      {
        kind: 'FINISH_LINE',
        label: 'Leg 3 · Finish Beat',
        finishA,
        finishB,
        finishDir,
      }
    );
  }

  // Default horizon: targetTime + 12 minutes, capped at 3600s (60:00)
  // (generateGhostFleet trims this dynamically to the slowest ghost finish time)
  const simEndTime = Math.min(3600, targetDurationMinutes * 60 + 720);

  return {
    format,
    axisDeg,
    beatLength,
    lineLength,
    startBiasDeg,
    autoScaleToWind,
    targetDurationMinutes,
    simEndTime,
    pinEnd: toW(pinLocal),
    rcBoat: toW(rcLocal),
    mark1,
    offsetMark,
    mark2,
    wingMark,
    gateLeft,
    gateRight,
    innerGateLeft,
    innerGateRight,
    finishPin: finishB,
    finishA,
    finishB,
    finishDir,
    markZoneRadius: 15,
    startCenterLocal,
    steps,
    originLat: options.originLat,
    originLon: options.originLon,
    sanPedroAreaNumber: options.sanPedroAreaNumber ?? null,
    inIracemaCircle: inIracema,
    inVilamouraCircle: inVilamoura,
    vilamouraArea: resolvedVilamouraArea,
  };
}

export const COURSE: CourseConfig = buildCourse({
  format: 'W3',
  axisDeg: 0,
  startBiasDeg: 0,
  autoScaleToWind: true,
  targetDurationMinutes: 48,
  windSpeedKts: 11.0,
});

/**
 * Returns every mark, start/finish pin, sampled points along each leg, and the 100m
 * pre-start corridor corners that must maintain > 1,000m clearance from shore,
 * piers, rocks, and breakwaters.
 */
export function getCourseClearancePoints(course: CourseConfig): Point2D[] {
  const pts: Point2D[] = [];
  const addUnique = (p: Point2D) => {
    for (let i = 0; i < pts.length; i++) {
      if (Math.hypot(pts[i].x - p.x, pts[i].y - p.y) < 5) {
        return;
      }
    }
    pts.push(p);
  };

  const sampleLeg = (a: Point2D, b: Point2D) => {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const segments = Math.max(2, Math.ceil(len / 250));
    for (let s = 0; s <= segments; s++) {
      const t = s / segments;
      addUnique({
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
      });
    }
  };

  addUnique(course.pinEnd);
  addUnique(course.rcBoat);
  addUnique(course.mark1);
  addUnique(course.finishA);
  addUnique(course.finishB);

  if (course.offsetMark) addUnique(course.offsetMark);
  if (course.mark2) addUnique(course.mark2);
  if (course.wingMark) addUnique(course.wingMark);
  if (course.gateLeft) addUnique(course.gateLeft);
  if (course.gateRight) addUnique(course.gateRight);
  if (course.innerGateLeft) addUnique(course.innerGateLeft);
  if (course.innerGateRight) addUnique(course.innerGateRight);

  const startCenter: Point2D = {
    x: (course.pinEnd.x + course.rcBoat.x) * 0.5,
    y: (course.pinEnd.y + course.rcBoat.y) * 0.5,
  };
  const finishCenter: Point2D = {
    x: (course.finishA.x + course.finishB.x) * 0.5,
    y: (course.finishA.y + course.finishB.y) * 0.5,
  };

  // Sample start line and Beat 1 (start center -> Mark 1)
  sampleLeg(course.pinEnd, course.rcBoat);
  sampleLeg(startCenter, course.mark1);

  // Sample intermediate & finish legs depending on course geometry
  const topDownOrigin = course.offsetMark ?? course.mark1;
  if (course.offsetMark) {
    sampleLeg(course.mark1, course.offsetMark);
  }
  if (course.mark2) {
    sampleLeg(course.mark1, course.mark2);
    if (course.gateLeft) sampleLeg(course.mark2, course.gateLeft);
    if (course.gateRight) sampleLeg(course.mark2, course.gateRight);
  }
  if (course.wingMark) {
    sampleLeg(course.mark1, course.wingMark);
    if (course.gateLeft) sampleLeg(course.wingMark, course.gateLeft);
    if (course.gateRight) sampleLeg(course.wingMark, course.gateRight);
  }
  if (course.gateLeft) {
    sampleLeg(topDownOrigin, course.gateLeft);
  }
  if (course.gateRight) {
    sampleLeg(topDownOrigin, course.gateRight);
  }
  if (course.innerGateLeft) {
    sampleLeg(topDownOrigin, course.innerGateLeft);
  }
  if (course.innerGateRight) {
    sampleLeg(topDownOrigin, course.innerGateRight);
  }

  sampleLeg(course.finishA, course.finishB);
  if (course.finishDir === 'UPWIND' && course.gateLeft && course.gateRight) {
    sampleLeg(course.gateLeft, finishCenter);
    sampleLeg(course.gateRight, finishCenter);
  } else if (course.finishDir === 'DOWNWIND') {
    sampleLeg(topDownOrigin, finishCenter);
  } else if (course.gateLeft && course.gateRight) {
    sampleLeg(course.gateRight, finishCenter);
  }

  // 100m pre-start staging corridor corners (matching RegattaCanvas 10 deg flare)
  const dx = course.rcBoat.x - course.pinEnd.x;
  const dy = course.rcBoat.y - course.pinEnd.y;
  const lineLen = Math.hypot(dx, dy);
  if (lineLen > 0) {
    const lx = dx / lineLen;
    const ly = dy / lineLen;
    const nx = dy / lineLen;
    const ny = -dx / lineLen;
    const flareTan = Math.tan(degToRad(10));
    const dist = 100;
    const cornerPin: Point2D = {
      x: course.pinEnd.x + nx * dist - lx * (dist * flareTan),
      y: course.pinEnd.y + ny * dist - ly * (dist * flareTan),
    };
    const cornerRc: Point2D = {
      x: course.rcBoat.x + nx * dist + lx * (dist * flareTan),
      y: course.rcBoat.y + ny * dist + ly * (dist * flareTan),
    };
    addUnique(cornerPin);
    addUnique(cornerRc);
    addUnique({
      x: (cornerPin.x + cornerRc.x) * 0.5,
      y: (cornerPin.y + cornerRc.y) * 0.5,
    });
  }

  return pts;
}

/**
 * Signed perpendicular distance to the start line (+ = behind line / pre-start side, - = OCS / course side)
 * plus normalized projection along the line [0 = Pin, 1 = RC].
 */
export function getStartLineProjection(
  x: number,
  y: number,
  course: CourseConfig = COURSE
): { dtl: number; alongFrac: number; lineLen: number } {
  const ax = course.pinEnd.x;
  const ay = course.pinEnd.y;
  const bx = course.rcBoat.x;
  const by = course.rcBoat.y;
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  if (len === 0) return { dtl: -y, alongFrac: 0.5, lineLen: 0 };

  const cross = dx * (y - ay) - dy * (x - ax);
  const dot = (x - ax) * dx + (y - ay) * dy;
  return {
    dtl: -cross / len,
    alongFrac: dot / (len * len),
    lineLen: len,
  };
}

export function getDistanceToStartLine(
  x: number,
  y: number,
  course: CourseConfig = COURSE
): number {
  return getStartLineProjection(x, y, course).dtl;
}

/**
 * Computes a monotonic course progress score for ranking all boats accurately across any format & axis.
 * Uses `legIndex * 2000 - distToCurrentLegTarget` so boats on a later lap always rank ahead of boats
 * still on an earlier lap.
 */
export function getBoatCourseScore(
  boat: BoatState,
  _wind: WindState,
  course: CourseConfig = COURSE
): number {
  const finishLeg = course.steps.length + 1;
  if (boat.leg >= finishLeg) {
    return 1_000_000 - (boat.finishedAt ?? 9999);
  }

  if (boat.leg === 0) {
    const dtl = getDistanceToStartLine(boat.x, boat.y, course);
    if (boat.isOcs) {
      return -10000 - Math.abs(dtl);
    }
    return clamp(-dtl, -1999, 1999);
  }

  const step = course.steps[boat.leg - 1];
  if (!step) return 0;

  const baseScore = boat.leg * 2000;
  let distToTarget = 0;

  if (
    (step.kind === 'UPWIND_MARK' ||
      step.kind === 'OFFSET_MARK' ||
      step.kind === 'REACH_MARK') &&
    step.target
  ) {
    distToTarget = dist2D(boat.x, boat.y, step.target.x, step.target.y);
  } else if (step.kind === 'GATE' && step.gateLeft && step.gateRight) {
    if (step.requiredGateMark === 'R') {
      distToTarget = dist2D(boat.x, boat.y, step.gateRight.x, step.gateRight.y);
    } else if (step.requiredGateMark === 'L') {
      distToTarget = dist2D(boat.x, boat.y, step.gateLeft.x, step.gateLeft.y);
    } else {
      distToTarget = Math.min(
        dist2D(boat.x, boat.y, step.gateLeft.x, step.gateLeft.y),
        dist2D(boat.x, boat.y, step.gateRight.x, step.gateRight.y)
      );
    }
  } else if (step.kind === 'FINISH_LINE' && step.finishA && step.finishB) {
    const finCenterX = (step.finishA.x + step.finishB.x) * 0.5;
    const finCenterY = (step.finishA.y + step.finishB.y) * 0.5;
    distToTarget = dist2D(boat.x, boat.y, finCenterX, finCenterY);
  }

  // Clamp distToTarget below 2000 so legIndex * 2000 strictly dominates across laps
  return baseScore - clamp(distToTarget, 0, 1999);
}

/**
 * Checks whether a boat crossed the active finish line segment in the expected course direction.
 * Evaluates in course-local frame so any course orientation (axisDeg) works identically.
 */
export function hasCrossedFinishLine(
  prevX: number,
  prevY: number,
  nextX: number,
  nextY: number,
  course: CourseConfig = COURSE,
  finishA: Point2D = course.finishA,
  finishB: Point2D = course.finishB,
  finishDir: FinishDirection = course.finishDir
): boolean {
  const p0 = worldToCourse(prevX, prevY, course.axisDeg);
  const p1 = worldToCourse(nextX, nextY, course.axisDeg);
  const a = worldToCourse(finishA.x, finishA.y, course.axisDeg);
  const b = worldToCourse(finishB.x, finishB.y, course.axisDeg);

  if (finishDir === 'UPWIND') {
    const fy = (a.y + b.y) * 0.5;
    if (p0.y < fy && p1.y >= fy) {
      const dy = p1.y - p0.y;
      if (dy <= 0) return false;
      const t = (fy - p0.y) / dy;
      const crossX = p0.x + (p1.x - p0.x) * t;
      const minX = Math.min(a.x, b.x) - 1.5;
      const maxX = Math.max(a.x, b.x) + 1.5;
      return crossX >= minX && crossX <= maxX;
    }
    return false;
  }

  if (finishDir === 'DOWNWIND') {
    const fy = (a.y + b.y) * 0.5;
    if (p0.y > fy && p1.y <= fy) {
      const dy = p1.y - p0.y;
      if (dy >= 0) return false;
      const t = (fy - p0.y) / dy;
      const crossX = p0.x + (p1.x - p0.x) * t;
      const minX = Math.min(a.x, b.x) - 1.5;
      const maxX = Math.max(a.x, b.x) + 1.5;
      return crossX >= minX && crossX <= maxX;
    }
    return false;
  }

  // REACH_EAST: cross vertical line x = fx moving left->right (+cx)
  const fx = (a.x + b.x) * 0.5;
  if (p0.x < fx && p1.x >= fx) {
    const dx = p1.x - p0.x;
    if (dx <= 0) return false;
    const t = (fx - p0.x) / dx;
    const crossY = p0.y + (p1.y - p0.y) * t;
    const minY = Math.min(a.y, b.y) - 1.5;
    const maxY = Math.max(a.y, b.y) + 1.5;
    return crossY >= minY && crossY <= maxY;
  }
  return false;
}

/**
 * Computes a smooth tangential heading around a mark buoy at `clearanceRadius` (~5-8m).
 */
export function computeTangentialRoundingHeading(
  bx: number,
  by: number,
  mark: Point2D,
  direction: 'PORT' | 'STARBOARD',
  clearanceRadius: number
): number {
  const dx = bx - mark.x;
  const dy = by - mark.y;
  const d = Math.hypot(dx, dy);

  if (d < 0.01) {
    return direction === 'PORT' ? 90 : 270;
  }

  const ux = dx / d;
  const uy = dy / d;

  const txDir = direction === 'PORT' ? -uy : uy;
  const tyDir = direction === 'PORT' ? ux : -ux;

  if (d > clearanceRadius * 1.45) {
    const ratio = Math.min(0.99, clearanceRadius / d);
    const cosA = ratio;
    const sinA = Math.sqrt(1 - ratio * ratio);

    const tanX = mark.x + clearanceRadius * (ux * cosA + txDir * sinA);
    const tanY = mark.y + clearanceRadius * (uy * cosA + tyDir * sinA);

    const aimDx = tanX - bx;
    const aimDy = tanY - by;
    const deg = (Math.atan2(aimDx, aimDy) * 180) / Math.PI;
    return ((deg % 360) + 360) % 360;
  }

  const radErr = Math.max(-0.7, Math.min(0.7, (d - clearanceRadius) / clearanceRadius));
  const steerX = txDir - ux * radErr * 0.85;
  const steerY = tyDir - uy * radErr * 0.85;
  const deg = (Math.atan2(steerX, steerY) * 180) / Math.PI;
  return ((deg % 360) + 360) % 360;
}
