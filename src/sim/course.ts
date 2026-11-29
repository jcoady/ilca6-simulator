import {
  BoatState,
  CourseConfig,
  CourseFormat,
  CourseStep,
  FinishDirection,
  Point2D,
  TargetRaceDuration,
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
  I2: {
    upFactor: 1.0,
    downFactor: 0.7,
    reachFactor: 0.62,
    fixedDistM: 116,
    fixedTimeSec: 38,
  },
  O2: {
    upFactor: 1.75,
    downFactor: 1.5,
    reachFactor: 0.7,
    fixedDistM: 128,
    fixedTimeSec: 52,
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

export function buildCourse(options: BuildCourseOptions = {}): CourseConfig {
  const format: CourseFormat = options.format ?? 'W2';
  const axisDeg = options.axisDeg ?? 0;
  const startBiasDeg = clamp(options.startBiasDeg ?? 0, -10, 10);
  const autoScaleToWind = options.autoScaleToWind ?? true;
  const windSpeedKts = options.windSpeedKts ?? 11.0;
  const targetDurationMinutes: TargetRaceDuration =
    options.targetDurationMinutes ?? (format === 'LA28_SPRINT' ? 15 : 48);

  const computedBeat = calculateBeatLengthForTargetDuration(
    format,
    targetDurationMinutes,
    windSpeedKts
  );
  const beatLength = Math.max(
    350,
    Math.round(options.beatLengthOverride ?? computedBeat)
  );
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

  const toW = (p: Point2D): Point2D => courseToWorld(p.x, p.y, axisDeg);

  const mark1Local: Point2D = { x: 0, y: beatLength };
  const mark1 = toW(mark1Local);

  let offsetMark: Point2D | null = null;
  let mark2: Point2D | null = null;
  let wingMark: Point2D | null = null;
  let gateLeft: Point2D | null = null;
  let gateRight: Point2D | null = null;
  let finishA: Point2D;
  let finishB: Point2D;
  let finishDir: FinishDirection;
  let simEndTime = 780;
  const steps: CourseStep[] = [];

  if (format === 'LA28_SPRINT') {
    const offLocal: Point2D = { x: -48, y: beatLength - 8 };
    const gLLocal: Point2D = { x: -28, y: 42 };
    const gRLocal: Point2D = { x: 28, y: 42 };
    const finALocal: Point2D = { x: 86, y: 18 };
    const finBLocal: Point2D = { x: 86, y: -26 };

    offsetMark = toW(offLocal);
    gateLeft = toW(gLLocal);
    gateRight = toW(gRLocal);
    finishA = toW(finALocal);
    finishB = toW(finBLocal);
    finishDir = 'REACH_EAST';
    simEndTime = 900;

    steps.push(
      { kind: 'UPWIND_MARK', label: 'Beat 1 · Mark 1', target: mark1 },
      { kind: 'OFFSET_MARK', label: 'Offset 1', target: offsetMark },
      { kind: 'GATE', label: 'Run 1 · Gate', gateLeft, gateRight },
      { kind: 'UPWIND_MARK', label: 'Beat 2 · Mark 1', target: mark1 },
      { kind: 'OFFSET_MARK', label: 'Offset 2', target: offsetMark },
      { kind: 'GATE', label: 'Run 2 · Gate', gateLeft, gateRight },
      { kind: 'FINISH_LINE', label: 'Short Reach Finish', finishA, finishB, finishDir }
    );
  } else if (format === 'LA2' || format === 'LA3') {
    const offLocal: Point2D = { x: -58, y: beatLength - 8 };
    const gLLocal: Point2D = { x: -34, y: 62 };
    const gRLocal: Point2D = { x: 34, y: 62 };
    const finALocal: Point2D = { x: -46, y: 14 };
    const finBLocal: Point2D = { x: 46, y: 14 };

    offsetMark = toW(offLocal);
    gateLeft = toW(gLLocal);
    gateRight = toW(gRLocal);
    finishA = toW(finALocal);
    finishB = toW(finBLocal);
    finishDir = 'DOWNWIND';
    simEndTime = format === 'LA3' ? 1320 : 960;

    const beats = format === 'LA3' ? 3 : 2;
    for (let b = 1; b <= beats; b++) {
      steps.push(
        { kind: 'UPWIND_MARK', label: `Beat ${b} · Mark 1`, target: mark1 },
        { kind: 'OFFSET_MARK', label: `Offset ${b}`, target: offsetMark }
      );
      if (b < beats) {
        steps.push({ kind: 'GATE', label: `Run ${b} · Gate`, gateLeft, gateRight });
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
  } else if (format === 'I2' || format === 'O2') {
    const isOuter = format === 'O2';
    const m2X = -Math.round(beatLength * (isOuter ? 0.66 : 0.56));
    const m2Y = Math.round(beatLength * (isOuter ? 0.78 : 0.74));
    const m2Local: Point2D = { x: m2X, y: m2Y };
    const gLLocal: Point2D = { x: m2X - 32, y: 55 };
    const gRLocal: Point2D = { x: m2X + 32, y: 55 };
    const finX = m2X + (isOuter ? 128 : 116);
    const finALocal: Point2D = { x: finX, y: 24 };
    const finBLocal: Point2D = { x: finX, y: -24 };

    mark2 = toW(m2Local);
    gateLeft = toW(gLLocal);
    gateRight = toW(gRLocal);
    finishA = toW(finALocal);
    finishB = toW(finBLocal);
    finishDir = 'REACH_EAST';
    simEndTime = isOuter ? 1080 : 780;

    steps.push(
      { kind: 'UPWIND_MARK', label: 'Beat · Mark 1', target: mark1 },
      { kind: 'REACH_MARK', label: 'Reach · Mark 2', target: mark2 },
      { kind: 'GATE', label: 'Run · Gate', gateLeft, gateRight }
    );
    if (isOuter) {
      steps.push(
        { kind: 'UPWIND_MARK', label: 'Outer Beat · Mark 2', target: mark2 },
        { kind: 'GATE', label: 'Outer Run · Gate', gateLeft, gateRight }
      );
    }
    steps.push({
      kind: 'FINISH_LINE',
      label: 'Reach Finish',
      finishA,
      finishB,
      finishDir,
    });
  } else if (format === 'T2') {
    const wingLocal: Point2D = {
      x: -Math.round(beatLength * 0.48),
      y: Math.round(beatLength * 0.50),
    };
    const gLLocal: Point2D = { x: -34, y: 62 };
    const gRLocal: Point2D = { x: 34, y: 62 };
    const finALocal: Point2D = { x: -46, y: 14 };
    const finBLocal: Point2D = { x: 46, y: 14 };

    wingMark = toW(wingLocal);
    gateLeft = toW(gLLocal);
    gateRight = toW(gRLocal);
    finishA = toW(finALocal);
    finishB = toW(finBLocal);
    finishDir = 'DOWNWIND';
    simEndTime = 960;

    steps.push(
      { kind: 'UPWIND_MARK', label: 'Beat 1 · Mark 1', target: mark1 },
      { kind: 'REACH_MARK', label: 'Reach · Wing Mark', target: wingMark },
      { kind: 'GATE', label: 'Reach · Gate', gateLeft, gateRight },
      { kind: 'UPWIND_MARK', label: 'Beat 2 · Mark 1', target: mark1 },
      { kind: 'FINISH_LINE', label: 'Run · Finish', finishA, finishB, finishDir }
    );
  } else {
    // Default W2 Windward Finish
    const offLocal: Point2D = { x: -58, y: beatLength - 8 };
    const gLLocal: Point2D = { x: -34, y: 48 };
    const gRLocal: Point2D = { x: 34, y: 48 };
    const finBLocal: Point2D = { x: 64, y: beatLength };

    offsetMark = toW(offLocal);
    gateLeft = toW(gLLocal);
    gateRight = toW(gRLocal);
    finishA = mark1;
    finishB = toW(finBLocal);
    finishDir = 'UPWIND';
    simEndTime = 780;

    steps.push(
      { kind: 'UPWIND_MARK', label: 'Leg 1 · Upwind', target: mark1 },
      { kind: 'OFFSET_MARK', label: 'Offset Reach', target: offsetMark },
      { kind: 'GATE', label: 'Leg 2 · Downwind', gateLeft, gateRight },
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
  simEndTime = Math.min(3600, targetDurationMinutes * 60 + 720);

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
    finishPin: finishB,
    finishA,
    finishB,
    finishDir,
    markZoneRadius: 15,
    steps,
  };
}

export const COURSE: CourseConfig = buildCourse({
  format: 'W2',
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
 */
export function getBoatCourseScore(
  boat: BoatState,
  wind: WindState,
  course: CourseConfig = COURSE
): number {
  const finishLeg = course.steps.length + 1;
  if (boat.leg >= finishLeg) {
    return 100000 - (boat.finishedAt ?? 9999);
  }

  if (boat.leg === 0) {
    const dtl = getDistanceToStartLine(boat.x, boat.y, course);
    if (boat.isOcs) {
      return -2000 - Math.abs(dtl);
    }
    return -dtl;
  }

  const step = course.steps[boat.leg - 1];
  if (!step) return 0;

  const twdRad = degToRad(wind.twd);
  const wx = Math.sin(twdRad);
  const wy = Math.cos(twdRad);
  const baseScore = boat.leg * 2000;

  if (step.kind === 'UPWIND_MARK' && step.target) {
    const windProj = boat.x * wx + boat.y * wy;
    const distTgt = dist2D(boat.x, boat.y, step.target.x, step.target.y);
    return baseScore + windProj * 0.7 + (course.beatLength + 120 - distTgt) * 0.3;
  }

  if (step.kind === 'OFFSET_MARK' && step.target) {
    const distOff = dist2D(boat.x, boat.y, step.target.x, step.target.y);
    return baseScore + (400 - distOff);
  }

  if (step.kind === 'REACH_MARK' && step.target) {
    const distReach = dist2D(boat.x, boat.y, step.target.x, step.target.y);
    return baseScore + (800 - distReach);
  }

  if (step.kind === 'GATE' && step.gateLeft && step.gateRight) {
    const gateTarget = boat.gateChoice === 'L' ? step.gateLeft : step.gateRight;
    const distGate = dist2D(boat.x, boat.y, gateTarget.x, gateTarget.y);
    const windDownProj = -(boat.x * wx + boat.y * wy);
    return (
      baseScore +
      (course.beatLength + windDownProj) * 0.65 +
      (course.beatLength + 100 - distGate) * 0.35
    );
  }

  if (step.kind === 'FINISH_LINE' && step.finishA && step.finishB) {
    const finCenterX = (step.finishA.x + step.finishB.x) * 0.5;
    const finCenterY = (step.finishA.y + step.finishB.y) * 0.5;
    const distFin = dist2D(boat.x, boat.y, finCenterX, finCenterY);
    if (step.finishDir === 'UPWIND') {
      const windProj = boat.x * wx + boat.y * wy;
      return baseScore + windProj * 0.7 + (course.beatLength + 120 - distFin) * 0.3;
    }
    if (step.finishDir === 'DOWNWIND') {
      const windDownProj = -(boat.x * wx + boat.y * wy);
      return baseScore + (course.beatLength + windDownProj) * 0.65 + (course.beatLength + 100 - distFin) * 0.35;
    }
    return baseScore + (500 - distFin);
  }

  return baseScore;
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
