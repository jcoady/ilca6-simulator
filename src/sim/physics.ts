import {
  BoatState,
  CourseConfig,
  PlayerBoatState,
  Point2D,
  WeatherConfig,
  WindState,
} from '../types/regatta';
import {
  COURSE,
  getStartLineProjection,
  hasCrossedFinishLine,
} from './course';
import {
  clamp,
  courseToWorld,
  degToRad,
  dist2D,
  getSignedTwa,
  KTS_TO_MPS,
  lerpAngle,
  MPS_TO_KTS,
  normalize360,
  normalizeSigned180,
  radToDeg,
  worldToCourse,
} from './math';
import { getIlca6PolarSpeed, getOptimalDownwindTwa, getOptimalUpwindTwa } from './polar';
import { CurrentSpatialGrid } from './currentGrid';
import { DEFAULT_WEATHER_CONFIG, getCurrentAt } from './wind';

export const DIRTY_AIR_PENALTY = 0.78; // -22% speed penalty in dirty air
export const DIRTY_AIR_LENGTH = 56; // meters
export const DIRTY_AIR_HALF_ANGLE_DEG = 15;
export const DIRTY_AIR_START_HALF_WIDTH = 2.0;

export interface DirtyAirCone {
  x: number;
  y: number;
  dirDeg: number; // Direction cone extends (degrees clockwise from North)
  ux: number; // Unit vector X
  uy: number; // Unit vector Y
  length: number;
  halfAngleRad: number;
  startHalfWidth: number;
}

export function computeDirtyAirCone(boat: BoatState, wind: WindState): DirtyAirCone {
  const windToRad = degToRad(wind.twd + 180);
  const wx = wind.tws * Math.sin(windToRad);
  const wy = wind.tws * Math.cos(windToRad);

  const hdgRad = degToRad(boat.hdg);
  const bx = boat.speed * Math.sin(hdgRad);
  const by = boat.speed * Math.cos(hdgRad);

  const ax = wx - bx;
  const ay = wy - by;
  const dirRad = Math.atan2(ax, ay);
  const dirDeg = normalize360(radToDeg(dirRad));

  return {
    x: boat.x,
    y: boat.y,
    dirDeg,
    ux: Math.sin(dirRad),
    uy: Math.cos(dirRad),
    length: DIRTY_AIR_LENGTH,
    halfAngleRad: degToRad(DIRTY_AIR_HALF_ANGLE_DEG),
    startHalfWidth: DIRTY_AIR_START_HALF_WIDTH,
  };
}

export function isPointInDirtyAirCone(px: number, py: number, cone: DirtyAirCone): boolean {
  const dx = px - cone.x;
  const dy = py - cone.y;
  const along = dx * cone.ux + dy * cone.uy;
  if (along < 3.5 || along > cone.length) return false;

  const perp = Math.abs(dx * -cone.uy + dy * cone.ux);
  const maxPerp = cone.startHalfWidth + along * Math.tan(cone.halfAngleRad);
  return perp <= maxPerp;
}

export function checkDirtyAirForBoat(
  x: number,
  y: number,
  selfId: string,
  cones: DirtyAirCone[]
): boolean {
  for (let i = 0; i < cones.length; i++) {
    const c = cones[i];
    if (Math.abs(c.x - x) < 0.01 && Math.abs(c.y - y) < 0.01) continue;
    if (isPointInDirtyAirCone(x, y, c)) {
      return true;
    }
  }
  void selfId;
  return false;
}

export function createInitialPlayerState(
  wind: WindState,
  course: CourseConfig = COURSE
): PlayerBoatState {
  const optTwa = getOptimalUpwindTwa(wind.tws);
  const startHdg = normalize360(wind.twd - optTwa); // Starboard tack
  const startPolar = getIlca6PolarSpeed(optTwa, wind.tws);

  const startC =
    course.startCenterLocal ??
    worldToCourse(
      (course.pinEnd.x + course.rcBoat.x) * 0.5,
      (course.pinEnd.y + course.rcBoat.y) * 0.5,
      course.axisDeg
    );
  const localX = startC.x + (course.format === 'LA28_SPRINT' ? 8 : 18);
  const localY = startC.y - 46;
  const worldPos = courseToWorld(localX, localY, course.axisDeg);

  return {
    id: 'player',
    sailNumber: 'YOU',
    x: worldPos.x,
    y: worldPos.y,
    hdg: startHdg,
    cog: startHdg,
    speed: startPolar * 0.65,
    waterSpeed: startPolar * 0.65,
    leg: 0,
    gateChoice: 'R',
    finishedAt: null,
    isOcs: false,
    inDirtyAir: false,
    turnRate: 0,
    autoTackTargetSignedTwa: null,
    crossedStartPreGun: false,
    startedCleanly: false,
    markApexCleared: false,
    wrongSideMark: false,
    roundingFeedback: null,
    trail: [{ x: worldPos.x, y: worldPos.y }],
  };
}

export function createDropBesideLeaderState(
  leader: BoatState,
  wind: WindState,
  t: number,
  course: CourseConfig = COURSE
): PlayerBoatState {
  const hdgRad = degToRad(leader.hdg);
  const perpX = Math.cos(hdgRad);
  const perpY = -Math.sin(hdgRad);
  const x = leader.x + perpX * 11 - Math.sin(hdgRad) * 3;
  const y = leader.y + perpY * 11 - Math.cos(hdgRad) * 3;

  const proj = getStartLineProjection(x, y, course);
  const startedCleanly = t >= 0 && leader.leg >= 1;
  const finishLeg = course.steps.length + 1;

  const signedTwa = getSignedTwa(wind.twd, leader.hdg);
  void signedTwa;

  return {
    id: 'player',
    sailNumber: 'YOU',
    x,
    y,
    hdg: leader.hdg,
    cog: leader.cog ?? leader.hdg,
    speed: leader.speed,
    waterSpeed: leader.waterSpeed ?? leader.speed,
    leg: leader.leg >= finishLeg ? Math.max(1, finishLeg - 1) : leader.leg,
    gateChoice: leader.gateChoice,
    finishedAt: null,
    isOcs: t < 0 && proj.dtl < 0,
    inDirtyAir: false,
    turnRate: 0,
    autoTackTargetSignedTwa: null,
    crossedStartPreGun: false,
    startedCleanly,
    markApexCleared: false,
    wrongSideMark: false,
    roundingFeedback: null,
    trail: [{ x, y }],
  };
}

export const MANUAL_RUDDER_RATE_DEG_PER_SEC = 31; // Halved from 62°/sec for fine trim control

export interface PlayerControlInput {
  steerLeft: boolean;
  steerRight: boolean;
  triggerTackGybe: boolean;
}

export function stepPlayerBoat(
  prev: PlayerBoatState,
  input: PlayerControlInput,
  wind: WindState,
  ghostCones: DirtyAirCone[],
  t: number,
  dt: number,
  course: CourseConfig = COURSE,
  weather: WeatherConfig = DEFAULT_WEATHER_CONFIG,
  currentPhysicsEnabled: boolean = true,
  manualSteerDt: number = dt,
  currentGrid?: CurrentSpatialGrid | null
): PlayerBoatState {
  if (dt <= 0) return prev;

  let hdg = prev.hdg;
  let autoTackTargetSignedTwa = prev.autoTackTargetSignedTwa;
  let turnRate = 0;

  const manualSteer = (input.steerRight ? 1 : 0) - (input.steerLeft ? 1 : 0);

  if (manualSteer !== 0) {
    autoTackTargetSignedTwa = null;
    const rudderRate = MANUAL_RUDDER_RATE_DEG_PER_SEC;
    turnRate = manualSteer * rudderRate;
    hdg = normalize360(hdg + turnRate * manualSteerDt);
  } else if (input.triggerTackGybe) {
    const currentSignedTwa = getSignedTwa(wind.twd, hdg);
    const absTwa = Math.abs(currentSignedTwa);
    const sign = currentSignedTwa >= 0 ? 1 : -1;

    let mirrorMag = absTwa;
    if (absTwa < 95) {
      mirrorMag = clamp(absTwa, getOptimalUpwindTwa(wind.tws) - 2, 70);
    } else {
      mirrorMag = clamp(absTwa, 110, getOptimalDownwindTwa(wind.tws) + 10);
    }
    autoTackTargetSignedTwa = -sign * mirrorMag;
  }

  if (autoTackTargetSignedTwa !== null && manualSteer === 0) {
    const targetHdg = normalize360(wind.twd - autoTackTargetSignedTwa);
    const diff = normalizeSigned180(targetHdg - hdg);
    const tackRate = 56;
    const maxStep = tackRate * dt;

    if (Math.abs(diff) <= maxStep) {
      hdg = targetHdg;
      turnRate = diff / dt;
      autoTackTargetSignedTwa = null;
    } else {
      const dir = diff > 0 ? 1 : -1;
      turnRate = dir * tackRate;
      hdg = normalize360(hdg + dir * maxStep);
    }
  }

  // Polar target speed through water
  const absTwa = Math.abs(getSignedTwa(wind.twd, hdg));
  let targetWaterSpeed = getIlca6PolarSpeed(absTwa, wind.tws);

  const turnDragFactor = 1 - Math.min(0.32, Math.abs(turnRate) * 0.0044);
  targetWaterSpeed *= turnDragFactor;

  const inDirtyAir = checkDirtyAirForBoat(prev.x, prev.y, 'player', ghostCones);
  if (inDirtyAir) {
    targetWaterSpeed *= DIRTY_AIR_PENALTY;
  }

  const prevWaterSpeed = prev.waterSpeed ?? prev.speed;
  const tau = targetWaterSpeed < prevWaterSpeed ? 1.15 : 2.35;
  const alpha = 1 - Math.exp(-dt / tau);
  const waterSpeed = prevWaterSpeed + (targetWaterSpeed - prevWaterSpeed) * alpha;

  // Advance position with hull velocity (BSP) + time-varying ocean current drift vector
  const waterMps = waterSpeed * KTS_TO_MPS;
  const hdgRad = degToRad(hdg);
  const cur = currentPhysicsEnabled
    ? getCurrentAt(t, weather, {
        sanPedroAreaNumber: course.sanPedroAreaNumber,
        originLat: course.originLat,
        originLon: course.originLon,
        x: prev.x,
        y: prev.y,
        currentGrid,
      })
    : null;
  const curX = cur ? cur.cx : 0;
  const curY = cur ? cur.cy : 0;
  const vx = waterMps * Math.sin(hdgRad) + curX;
  const vy = waterMps * Math.cos(hdgRad) + curY;
  const nextX = prev.x + vx * dt;
  const nextY = prev.y + vy * dt;
  const sogMps = Math.hypot(vx, vy);
  const speed = sogMps * MPS_TO_KTS;
  const cog = sogMps > 1e-4 ? normalize360(radToDeg(Math.atan2(vx, vy))) : hdg;

  let leg = prev.leg;
  let isOcs = prev.isOcs;
  let crossedStartPreGun = prev.crossedStartPreGun;
  let startedCleanly = prev.startedCleanly;
  let gateChoice = prev.gateChoice;
  let finishedAt = prev.finishedAt;
  let markApexCleared = prev.markApexCleared;
  let wrongSideMark = prev.wrongSideMark;
  let roundingFeedback =
    prev.roundingFeedback && t < prev.roundingFeedback.expiresAt
      ? prev.roundingFeedback
      : null;

  const prevProj = getStartLineProjection(prev.x, prev.y, course);
  const nextProj = getStartLineProjection(nextX, nextY, course);

  if (t < 0) {
    leg = 0;
    markApexCleared = false;
    wrongSideMark = false;
    if (nextProj.dtl < 0) {
      crossedStartPreGun = true;
      isOcs = true;
    } else {
      crossedStartPreGun = false;
      isOcs = false;
    }
    startedCleanly = false;
  } else {
    if (leg === 0) {
      const betweenForClear =
        course.format === 'LA28_SPRINT' || course.inVilamouraCircle
          ? nextProj.alongFrac >= -0.02 && nextProj.alongFrac <= 1.02
          : nextProj.alongFrac >= -0.06 && nextProj.alongFrac <= 1.06;

      if (isOcs) {
        if (nextProj.dtl >= 0 && betweenForClear) {
          isOcs = false;
          crossedStartPreGun = false;
          roundingFeedback = {
            type: 'ROUNDED',
            message: 'OCS CLEARED',
            expiresAt: t + 2.8,
          };
        }
      } else if (prevProj.dtl >= 0 && nextProj.dtl < 0) {
        const betweenEnds =
          nextProj.alongFrac >= -0.06 && nextProj.alongFrac <= 1.06;
        if (betweenEnds) {
          startedCleanly = true;
          leg = 1;
          markApexCleared = false;
          wrongSideMark = false;
        }
      } else if (!startedCleanly && nextProj.dtl < -2) {
        if (crossedStartPreGun) {
          isOcs = true;
        } else {
          startedCleanly = true;
          leg = 1;
          markApexCleared = false;
          wrongSideMark = false;
        }
      }
    }

    // Course-local coordinates for rotation-invariant mark rounding & exit checks
    const prevC = worldToCourse(prev.x, prev.y, course.axisDeg);
    const nextC = worldToCourse(nextX, nextY, course.axisDeg);
    const activeStep = leg >= 1 && leg <= course.steps.length ? course.steps[leg - 1] : null;

    if (activeStep) {
      if (activeStep.kind === 'UPWIND_MARK' && activeStep.target) {
        const tgtC = worldToCourse(activeStep.target.x, activeStep.target.y, course.axisDeg);
        const dM = dist2D(nextC.x, nextC.y, tgtC.x, tgtC.y);
        if (dM <= 30) {
          if (nextC.y >= tgtC.y + 1.5) {
            markApexCleared = true;
            wrongSideMark = false;
          } else if (
            !markApexCleared &&
            prevC.x >= tgtC.x - 0.5 &&
            nextC.x < tgtC.x - 0.5 &&
            nextC.y < tgtC.y
          ) {
            wrongSideMark = true;
            roundingFeedback = {
              type: 'WRONG_SIDE',
              message: 'WRONG SIDE · LEAVE MARK TO PORT',
              expiresAt: t + 3.2,
            };
          }
        } else if (nextC.y < tgtC.y - 25) {
          markApexCleared = false;
        }

        if (markApexCleared && nextC.x <= tgtC.x - 1.5 && dM <= 34) {
          leg += 1;
          markApexCleared = false;
          wrongSideMark = false;
          roundingFeedback = {
            type: 'ROUNDED',
            message: `ROUNDED ${activeStep.label.toUpperCase()}`,
            expiresAt: t + 3.2,
          };
        }
      } else if (activeStep.kind === 'OFFSET_MARK' && activeStep.target) {
        const tgtC = worldToCourse(activeStep.target.x, activeStep.target.y, course.axisDeg);
        const dOff = dist2D(nextC.x, nextC.y, tgtC.x, tgtC.y);
        if (dOff <= 28) {
          if (
            nextC.y >= tgtC.y + 1.0 ||
            (prevC.y >= tgtC.y - 0.5 && nextC.x <= tgtC.x - 1.5)
          ) {
            markApexCleared = true;
            wrongSideMark = false;
          } else if (
            !markApexCleared &&
            prevC.x >= tgtC.x - 0.5 &&
            nextC.x < tgtC.x - 0.5 &&
            nextC.y < tgtC.y - 0.5
          ) {
            wrongSideMark = true;
            roundingFeedback = {
              type: 'WRONG_SIDE',
              message: 'WRONG SIDE · LEAVE OFFSET TO PORT',
              expiresAt: t + 3.2,
            };
          }
        }

        if (
          markApexCleared &&
          nextC.y <= tgtC.y - 2.0 &&
          nextC.x <= tgtC.x + 2.5 &&
          dOff <= 32
        ) {
          leg += 1;
          markApexCleared = false;
          wrongSideMark = false;
          roundingFeedback = {
            type: 'ROUNDED',
            message: 'ROUNDED OFFSET',
            expiresAt: t + 3.2,
          };
        }
      } else if (activeStep.kind === 'REACH_MARK' && activeStep.target) {
        const tgtC = worldToCourse(activeStep.target.x, activeStep.target.y, course.axisDeg);
        const dReach = dist2D(nextC.x, nextC.y, tgtC.x, tgtC.y);
        if (dReach <= 32) {
          if (nextC.x <= tgtC.x - 1.5 || nextC.y >= tgtC.y + 1.0) {
            markApexCleared = true;
            wrongSideMark = false;
          } else if (
            !markApexCleared &&
            prevC.y >= tgtC.y - 0.5 &&
            nextC.y < tgtC.y - 0.5 &&
            nextC.x > tgtC.x
          ) {
            wrongSideMark = true;
            roundingFeedback = {
              type: 'WRONG_SIDE',
              message: 'WRONG SIDE · LEAVE MARK TO PORT',
              expiresAt: t + 3.2,
            };
          }
        }

        if (markApexCleared && nextC.y <= tgtC.y - 2.0 && dReach <= 36) {
          leg += 1;
          markApexCleared = false;
          wrongSideMark = false;
          roundingFeedback = {
            type: 'ROUNDED',
            message: `ROUNDED ${activeStep.label.toUpperCase()}`,
            expiresAt: t + 3.2,
          };
        }
      } else if (
        activeStep.kind === 'GATE' &&
        activeStep.gateLeft &&
        activeStep.gateRight
      ) {
        const gLC = worldToCourse(activeStep.gateLeft.x, activeStep.gateLeft.y, course.axisDeg);
        const gRC = worldToCourse(activeStep.gateRight.x, activeStep.gateRight.y, course.axisDeg);
        const dL = dist2D(nextC.x, nextC.y, gLC.x, gLC.y);
        const dR = dist2D(nextC.x, nextC.y, gRC.x, gRC.y);
        const reqGate = activeStep.requiredGateMark;
        const nextStep = course.steps[leg];
        const isReachFinishNext =
          nextStep?.kind === 'FINISH_LINE' && nextStep.finishDir === 'REACH_EAST';

        if (prevC.y > gLC.y - 1.5 && nextC.y <= gLC.y - 1.5) {
          if (nextC.x >= gLC.x - 1.5 && nextC.x <= gRC.x + 1.5) {
            markApexCleared = true;
            wrongSideMark = false;
            gateChoice = reqGate ?? (dL <= dR ? 'L' : 'R');
          } else if (dL <= 24 || dR <= 24) {
            wrongSideMark = true;
            roundingFeedback = {
              type: 'WRONG_SIDE',
              message:
                reqGate === 'R'
                  ? 'WRONG SIDE · ROUND 3P TO PORT'
                  : 'WRONG SIDE · ENTER THROUGH GATE',
              expiresAt: t + 3.2,
            };
          }
        }

        if (markApexCleared) {
          gateChoice = reqGate ?? (dL <= dR ? 'L' : 'R');
          const exitYOk = isReachFinishNext
            ? nextC.y >= gRC.y - 8.0
            : nextC.y >= gRC.y + 1.0;
          if (
            gateChoice === 'L' &&
            reqGate !== 'R' &&
            nextC.x <= gLC.x - 1.5 &&
            nextC.y >= gLC.y + 1.0 &&
            dL <= 30
          ) {
            leg += 1;
            markApexCleared = false;
            wrongSideMark = false;
            roundingFeedback = {
              type: 'ROUNDED',
              message: 'ROUNDED GATE L',
              expiresAt: t + 3.2,
            };
          } else if (
            gateChoice === 'R' &&
            reqGate !== 'L' &&
            nextC.x >= gRC.x + 1.5 &&
            exitYOk &&
            dR <= 34
          ) {
            leg += 1;
            markApexCleared = false;
            wrongSideMark = false;
            roundingFeedback = {
              type: 'ROUNDED',
              message: reqGate === 'R' ? 'ROUNDED 3P' : 'ROUNDED GATE R',
              expiresAt: t + 3.2,
            };
          }
        }
      } else if (
        activeStep.kind === 'FINISH_LINE' &&
        activeStep.finishA &&
        activeStep.finishB
      ) {
        const finDir = activeStep.finishDir ?? course.finishDir;
        if (
          hasCrossedFinishLine(
            prev.x,
            prev.y,
            nextX,
            nextY,
            course,
            activeStep.finishA,
            activeStep.finishB,
            finDir
          )
        ) {
          leg = course.steps.length + 1;
          finishedAt = t;
          wrongSideMark = false;
          roundingFeedback = {
            type: 'ROUNDED',
            message: 'FINISHED RACE',
            expiresAt: t + 5.0,
          };
        }
      }
    }
  }

  const lastTrail = prev.trail[prev.trail.length - 1];
  let trail = prev.trail;
  if (!lastTrail || dist2D(lastTrail.x, lastTrail.y, nextX, nextY) >= 1.5) {
    trail = [...prev.trail.slice(-79), { x: nextX, y: nextY }];
  }

  return {
    ...prev,
    x: nextX,
    y: nextY,
    hdg,
    cog,
    speed,
    waterSpeed,
    leg,
    gateChoice,
    finishedAt,
    isOcs,
    inDirtyAir,
    turnRate,
    autoTackTargetSignedTwa,
    crossedStartPreGun,
    startedCleanly,
    markApexCleared,
    wrongSideMark,
    roundingFeedback,
    trail,
  };
}

export function getSuggestedCourseHdg(boat: BoatState, wind: WindState): number {
  if (boat.leg === 1 || boat.leg === 4 || boat.leg === 0) {
    return normalize360(wind.twd - getOptimalUpwindTwa(wind.tws));
  }
  if (boat.leg === 2) {
    const off = COURSE.offsetMark ?? COURSE.mark1;
    return normalize360(radToDeg(Math.atan2(off.x - boat.x, off.y - boat.y)));
  }
  if (boat.leg === 3) {
    return normalize360(wind.twd - getOptimalDownwindTwa(wind.tws));
  }
  return lerpAngle(boat.hdg, wind.twd, 0.1);
}
