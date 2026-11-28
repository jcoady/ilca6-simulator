import {
  BoatState,
  CourseConfig,
  PlayerBoatState,
  Point2D,
  WindState,
} from '../types/regatta';
import {
  COURSE,
  getDistanceToStartLine,
  hasCrossedFinishLine,
} from './course';
import {
  clamp,
  degToRad,
  dist2D,
  getSignedTwa,
  KTS_TO_MPS,
  lerpAngle,
  normalize360,
  normalizeSigned180,
  radToDeg,
} from './math';
import { getIlca6PolarSpeed, getOptimalDownwindTwa, getOptimalUpwindTwa } from './polar';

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
  // Apparent wind wake direction: wind velocity vector minus boat velocity vector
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
  // Projection along cone axis
  const along = dx * cone.ux + dy * cone.uy;
  if (along < 3.5 || along > cone.length) return false;

  // Perpendicular distance from cone axis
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
    // Skip if cone belongs to same position
    const c = cones[i];
    if (Math.abs(c.x - x) < 0.01 && Math.abs(c.y - y) < 0.01) continue;
    if (isPointInDirtyAirCone(x, y, c)) {
      return true;
    }
  }
  void selfId;
  return false;
}

export function createInitialPlayerState(wind: WindState): PlayerBoatState {
  // Position player mid-line behind start at t = -45s on starboard tack approaching line
  const optTwa = getOptimalUpwindTwa(wind.tws);
  const startHdg = normalize360(wind.twd - optTwa); // Starboard tack
  const startPolar = getIlca6PolarSpeed(optTwa, wind.tws);

  return {
    id: 'player',
    sailNumber: 'YOU',
    x: 18,
    y: -62,
    hdg: startHdg,
    speed: startPolar * 0.65,
    leg: 0,
    gateChoice: 'R',
    finishedAt: null,
    isOcs: false,
    inDirtyAir: false,
    turnRate: 0,
    autoTackTargetSignedTwa: null,
    crossedStartPreGun: false,
    startedCleanly: false,
    trail: [{ x: 18, y: -62 }],
  };
}

export function createDropBesideLeaderState(
  leader: BoatState,
  wind: WindState,
  t: number
): PlayerBoatState {
  // Drop 12m to windward/starboard-abeam of #1 ghost boat, matched to its leg and heading
  const hdgRad = degToRad(leader.hdg);
  // Perpendicular to leader's heading (to starboard/right by 11m and slightly astern by 4m)
  const perpX = Math.cos(hdgRad);
  const perpY = -Math.sin(hdgRad);
  const x = leader.x + perpX * 11 - Math.sin(hdgRad) * 3;
  const y = leader.y + perpY * 11 - Math.cos(hdgRad) * 3;

  const dtl = getDistanceToStartLine(x, y, COURSE);
  const startedCleanly = t >= 0 && leader.leg >= 1;

  // Compute safe tack heading aligned with leader
  const signedTwa = getSignedTwa(wind.twd, leader.hdg);
  void signedTwa;

  return {
    id: 'player',
    sailNumber: 'YOU',
    x,
    y,
    hdg: leader.hdg,
    speed: leader.speed,
    leg: leader.leg === 5 ? 4 : leader.leg,
    gateChoice: leader.gateChoice,
    finishedAt: null,
    isOcs: t < 0 && dtl < 0,
    inDirtyAir: false,
    turnRate: 0,
    autoTackTargetSignedTwa: null,
    crossedStartPreGun: false,
    startedCleanly,
    trail: [{ x, y }],
  };
}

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
  course: CourseConfig = COURSE
): PlayerBoatState {
  if (dt <= 0) return prev;

  let hdg = prev.hdg;
  let autoTackTargetSignedTwa = prev.autoTackTargetSignedTwa;
  let turnRate = 0;

  const manualSteer = (input.steerRight ? 1 : 0) - (input.steerLeft ? 1 : 0);

  if (manualSteer !== 0) {
    // Manual rudder input cancels auto-tack/gybe
    autoTackTargetSignedTwa = null;
    const rudderRate = 62; // deg/s responsive ILCA 6 tiller
    turnRate = manualSteer * rudderRate;
    hdg = normalize360(hdg + turnRate * dt);
  } else if (input.triggerTackGybe) {
    const currentSignedTwa = getSignedTwa(wind.twd, hdg);
    const absTwa = Math.abs(currentSignedTwa);
    const sign = currentSignedTwa >= 0 ? 1 : -1;

    // Mirror to opposite tack: if upwind (<95°) mirror at least optimal upwind angle; if downwind mirror at least optimal downwind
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
    const tackRate = 56; // smooth realistic ILCA 6 tack/gybe turn rate (deg/s)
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

  // Polar target speed
  const absTwa = Math.abs(getSignedTwa(wind.twd, hdg));
  let targetSpeed = getIlca6PolarSpeed(absTwa, wind.tws);

  // Turn drag from rudder angle / angular velocity
  const turnDragFactor = 1 - Math.min(0.32, Math.abs(turnRate) * 0.0044);
  targetSpeed *= turnDragFactor;

  // Dirty air check against all ghost boats' cones
  const inDirtyAir = checkDirtyAirForBoat(prev.x, prev.y, 'player', ghostCones);
  if (inDirtyAir) {
    targetSpeed *= DIRTY_AIR_PENALTY;
  }

  // Realistic inertia smoothing (faster deceleration when luffing/turning, smooth acceleration)
  const tau = targetSpeed < prev.speed ? 1.15 : 2.35;
  const alpha = 1 - Math.exp(-dt / tau);
  const speed = prev.speed + (targetSpeed - prev.speed) * alpha;

  // Advance position
  const speedMps = speed * KTS_TO_MPS;
  const hdgRad = degToRad(hdg);
  const nextX = prev.x + speedMps * Math.sin(hdgRad) * dt;
  const nextY = prev.y + speedMps * Math.cos(hdgRad) * dt;

  // Start / OCS & Leg Progression logic
  let leg = prev.leg;
  let isOcs = prev.isOcs;
  let crossedStartPreGun = prev.crossedStartPreGun;
  let startedCleanly = prev.startedCleanly;
  let gateChoice = prev.gateChoice;
  let finishedAt = prev.finishedAt;

  const prevDtl = getDistanceToStartLine(prev.x, prev.y, course);
  const nextDtl = getDistanceToStartLine(nextX, nextY, course);

  if (t < 0) {
    // Pre-start window
    leg = 0;
    if (nextDtl < 0) {
      crossedStartPreGun = true;
      isOcs = true;
    } else {
      crossedStartPreGun = false;
      isOcs = false;
    }
    startedCleanly = false;
  } else {
    // Race gun has fired (t >= 0)
    if (leg === 0) {
      if (isOcs) {
        // Must dip back behind start line (nextDtl >= 0) to clear OCS
        if (nextDtl >= 0) {
          isOcs = false;
          crossedStartPreGun = false;
        }
      } else if (prevDtl >= 0 && nextDtl < 0) {
        // Clean start across the line!
        const betweenEnds =
          nextX >= course.pinEnd.x - 12 && nextX <= course.rcBoat.x + 12;
        if (betweenEnds) {
          startedCleanly = true;
          leg = 1;
        }
      } else if (!startedCleanly && nextDtl < -2) {
        // Was already ahead of the line at t=0 without dipping back
        if (crossedStartPreGun) {
          isOcs = true;
        } else {
          // Started just slightly after gun
          startedCleanly = true;
          leg = 1;
        }
      }
    }

    // Course leg transitions
    if (leg === 1) {
      const dM1 = dist2D(nextX, nextY, course.mark1.x, course.mark1.y);
      if (dM1 <= 20 && nextY >= course.mark1.y - 12) {
        leg = 2;
      }
    } else if (leg === 2) {
      const dOff = dist2D(nextX, nextY, course.offsetMark.x, course.offsetMark.y);
      if (dOff <= 18) {
        leg = 3;
      }
    } else if (leg === 3) {
      const dL = dist2D(nextX, nextY, course.gateLeft.x, course.gateLeft.y);
      const dR = dist2D(nextX, nextY, course.gateRight.x, course.gateRight.y);
      if (dL <= 18) {
        gateChoice = 'L';
        leg = 4;
      } else if (dR <= 18) {
        gateChoice = 'R';
        leg = 4;
      }
    } else if (leg === 4) {
      if (hasCrossedFinishLine(prev.x, prev.y, nextX, nextY, course)) {
        leg = 5;
        finishedAt = t;
      }
    }
  }

  // Update wake trail (append point if moved > 1.5m)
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
    speed,
    leg,
    gateChoice,
    finishedAt,
    isOcs,
    inDirtyAir,
    turnRate,
    autoTackTargetSignedTwa,
    crossedStartPreGun,
    startedCleanly,
    trail,
  };
}

export function getSuggestedCourseHdg(boat: BoatState, wind: WindState): number {
  if (boat.leg === 1 || boat.leg === 4 || boat.leg === 0) {
    return normalize360(wind.twd - getOptimalUpwindTwa(wind.tws));
  }
  if (boat.leg === 2) {
    return normalize360(radToDeg(Math.atan2(COURSE.offsetMark.x - boat.x, COURSE.offsetMark.y - boat.y)));
  }
  if (boat.leg === 3) {
    return normalize360(wind.twd - getOptimalDownwindTwa(wind.tws));
  }
  return lerpAngle(boat.hdg, wind.twd, 0.1);
}
