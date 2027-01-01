import {
  BoatState,
  CourseConfig,
  GhostBoatTrack,
  Point2D,
  RaceLeg,
  WeatherConfig,
  WindState,
} from '../types/regatta';
import {
  computeTangentialRoundingHeading,
  COURSE,
  getStartLineProjection,
  hasCrossedFinishLine,
} from './course';
import {
  bearingDeg,
  clamp,
  courseToWorld,
  degToRad,
  dist2D,
  getSignedTwa,
  KTS_TO_MPS,
  lerp,
  lerpAngle,
  MPS_TO_KTS,
  normalize360,
  normalizeSigned180,
  radToDeg,
  worldToCourse,
} from './math';
import {
  checkDirtyAirForBoat,
  computeDirtyAirCone,
  DIRTY_AIR_PENALTY,
  DirtyAirCone,
} from './physics';
import {
  getIlca6PolarSpeed,
  getOptimalDownwindTwa,
  getOptimalUpwindTwa,
} from './polar';
import { CurrentSpatialGrid } from './currentGrid';
import {
  DEFAULT_WEATHER_CONFIG,
  getCurrentAt,
  getWindAt,
} from './wind';

export const SIM_START_TIME = -45;
export const SIM_END_TIME = 780; // Default fallback end time
export const MAX_SIM_END_TIME = 3600; // 60:00 hard ceiling
export const SIM_DT = 0.25; // 4 Hz precomputed frames

const SAIL_NUMBERS = [
  'GBR 221084',
  'CAN 218404',
  'USA 219412',
  'AUS 217833',
  'NZL 220144',
  'NED 216902',
  'FRA 222310',
  'ITA 219877',
  'ESP 215620',
  'GER 221495',
  'SWE 218019',
  'DEN 220731',
  'NOR 217118',
  'IRL 219254',
  'SUI 216448',
  'BEL 220980',
  'POL 218765',
  'CRO 217509',
  'JPN 221832',
  'BRA 216114',
  'ARG 218990',
  'FIN 219043',
  'POR 217402',
  'GRE 220315',
  'BER 218229',
];

function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

interface GhostAgentInternal {
  id: string;
  sailNumber: string;
  skillTier: number;
  speedFactor: number;
  roundingRadius: number;
  startLocalX: number; // Course-local target X along start line
  startDelay: number;
  preferredSide: -1 | 1;
  tackSign: -1 | 1;
  tackCooldown: number;
  gateChoice: 'L' | 'R';
  markApexCleared: boolean;
  x: number;
  y: number;
  hdg: number;
  cog: number;
  speed: number; // SOG
  waterSpeed: number;
  leg: RaceLeg;
  finishedAt: number | null;
  turnRate: number;
  inDirtyAir: boolean;
}

/**
 * Compensates desired ground track heading for cross-current drift (crab angle)
 * so boats do not get swept below mark roundings or gates in tidal current.
 */
function compensateHeadingForCurrent(
  desiredTrackHdg: number,
  waterMps: number,
  curVec: Point2D,
  maxCrabDeg: number = 22
): number {
  const curMag = Math.hypot(curVec.x, curVec.y);
  if (curMag < 0.015 || waterMps < 0.4) return desiredTrackHdg;

  const trackRad = degToRad(desiredTrackHdg);
  const nx = Math.cos(trackRad);
  const ny = -Math.sin(trackRad);
  const crossCur = curVec.x * nx + curVec.y * ny;
  const maxSin = Math.sin(degToRad(maxCrabDeg));
  const sinCrab = clamp(-crossCur / waterMps, -maxSin, maxSin);
  const crabDeg = radToDeg(Math.asin(sinCrab));
  return normalize360(desiredTrackHdg + crabDeg);
}

/**
 * Ensures an upwind heading compensated for current never pinches inside optimal TWA - 1 deg.
 */
function clampUpwindWithCrab(
  compensatedHdg: number,
  wind: WindState,
  tackSign: -1 | 1
): number {
  const minTwa = Math.max(36, getOptimalUpwindTwa(wind.tws) - 1.5);
  const stwa = getSignedTwa(wind.twd, compensatedHdg);
  if (Math.abs(stwa) < minTwa) {
    return normalize360(wind.twd - tackSign * minTwa);
  }
  return compensatedHdg;
}

function chooseUpwindHeading(
  agent: GhostAgentInternal,
  targetPoint: Point2D,
  wind: WindState,
  course: CourseConfig,
  dt: number
): number {
  agent.tackCooldown = Math.max(0, agent.tackCooldown - dt);
  const optTwa = getOptimalUpwindTwa(wind.tws);

  const aC = worldToCourse(agent.x, agent.y, course.axisDeg);
  const tC = worldToCourse(targetPoint.x, targetPoint.y, course.axisDeg);
  const dx = tC.x - aC.x;
  const dy = tC.y - aC.y;

  const brgToTarget = bearingDeg(agent.x, agent.y, targetPoint.x, targetPoint.y);
  const signedTargetAngle = normalizeSigned180(wind.twd - brgToTarget);

  if (Math.abs(signedTargetAngle) >= optTwa - 1.5 && dy > 6) {
    const desiredSign: -1 | 1 = signedTargetAngle > 0 ? 1 : -1;
    if (agent.tackSign !== desiredSign && agent.tackCooldown <= 0) {
      agent.tackSign = desiredSign;
      agent.tackCooldown = 14;
    }
    if (Math.abs(signedTargetAngle) > optTwa + 5) {
      return brgToTarget;
    }
  } else if (dy > 45 && agent.tackCooldown <= 0) {
    const shiftDeg = wind.shift;
    const isHeaderOnStbd = shiftDeg < -2.5;
    const isHeaderOnPort = shiftDeg > 2.5;

    const corridorHalf = Math.max(155, Math.min(360, course.beatLength * 0.25));
    const boundX = Math.max(corridorHalf, Math.abs(tC.x) + 140);
    if (aC.x < tC.x - boundX && agent.tackSign === 1) {
      agent.tackSign = -1;
      agent.tackCooldown = 18;
    } else if (aC.x > tC.x + boundX && agent.tackSign === -1) {
      agent.tackSign = 1;
      agent.tackCooldown = 18;
    } else if (agent.skillTier > 0.55) {
      if (agent.tackSign === 1 && isHeaderOnStbd && dx > -40) {
        agent.tackSign = -1;
        agent.tackCooldown = 26;
      } else if (agent.tackSign === -1 && isHeaderOnPort && dx < 40) {
        agent.tackSign = 1;
        agent.tackCooldown = 26;
      } else if (Math.abs(dx) < 20 && dy < 140) {
        const wantSign: -1 | 1 = agent.preferredSide === -1 ? 1 : -1;
        if (agent.tackSign !== wantSign && Math.abs(aC.x - tC.x) < 35) {
          agent.tackSign = wantSign;
          agent.tackCooldown = 22;
        }
      }
    }
  } else if (dy <= 6 && Math.abs(dx) > 10) {
    return brgToTarget;
  }

  return normalize360(wind.twd - agent.tackSign * optTwa);
}

function chooseDownwindHeading(
  agent: GhostAgentInternal,
  gateEntryPoint: Point2D,
  wind: WindState,
  course: CourseConfig,
  dt: number
): number {
  agent.tackCooldown = Math.max(0, agent.tackCooldown - dt);
  const optDownTwa = getOptimalDownwindTwa(wind.tws);
  const brgToGate = bearingDeg(agent.x, agent.y, gateEntryPoint.x, gateEntryPoint.y);
  const distToGate = dist2D(agent.x, agent.y, gateEntryPoint.x, gateEntryPoint.y);

  if (distToGate < 65) {
    return brgToGate;
  }

  const aC = worldToCourse(agent.x, agent.y, course.axisDeg);
  const gC = worldToCourse(gateEntryPoint.x, gateEntryPoint.y, course.axisDeg);
  const signedGateAngle = normalizeSigned180(wind.twd - brgToGate);

  if (Math.abs(signedGateAngle) < optDownTwa - 2 && agent.tackCooldown <= 0) {
    // On a reach or broad reach toward gate/mark, sail direct rhumb line when faster than VMG gybe
    if (Math.abs(signedGateAngle) < 128) {
      return brgToGate;
    }
    const desiredSign: -1 | 1 = signedGateAngle > 0 ? 1 : -1;
    if (agent.tackSign !== desiredSign) {
      agent.tackSign = desiredSign;
      agent.tackCooldown = 16;
    }
  } else if (agent.tackCooldown <= 0) {
    const downCorridor = Math.max(145, Math.min(300, course.beatLength * 0.22));
    if (aC.x < gC.x - downCorridor && agent.tackSign === 1) {
      agent.tackSign = -1;
      agent.tackCooldown = 20;
    } else if (aC.x > gC.x + downCorridor && agent.tackSign === -1) {
      agent.tackSign = 1;
      agent.tackCooldown = 20;
    }
  }

  return normalize360(wind.twd - agent.tackSign * optDownTwa);
}

export function generateGhostFleet(
  course: CourseConfig = COURSE,
  weather: WeatherConfig = DEFAULT_WEATHER_CONFIG,
  currentPhysicsEnabled: boolean = true,
  currentGrid?: CurrentSpatialGrid | null
): GhostBoatTrack[] {
  const rand = seededRandom(20261127);
  const targetSec = (course.targetDurationMinutes ?? 48) * 60;
  const maxHorizon = Math.min(
    MAX_SIM_END_TIME,
    Math.max(course.simEndTime, targetSec + 720)
  );
  const maxSteps = Math.round((maxHorizon - SIM_START_TIME) / SIM_DT) + 1;
  const ghostCount = course.format === 'LA28_SPRINT' ? 9 : 25;
  const activeSailNumbers = SAIL_NUMBERS.slice(0, ghostCount);
  const halfLine = course.lineLength * 0.5;
  const startC =
    course.startCenterLocal ??
    worldToCourse(
      (course.pinEnd.x + course.rcBoat.x) * 0.5,
      (course.pinEnd.y + course.rcBoat.y) * 0.5,
      course.axisDeg
    );

  const agents: GhostAgentInternal[] = activeSailNumbers.map((sailNumber, idx) => {
    const divisor = Math.max(1, ghostCount - 1);
    const skillTier =
      course.format === 'LA28_SPRINT'
        ? clamp(0.95 - (idx / divisor) * 0.25 + (rand() - 0.5) * 0.08, 0.65, 1.0)
        : clamp(1 - idx / divisor + (rand() - 0.5) * 0.14, 0.08, 1.0);
    const speedFactor = 0.945 + skillTier * 0.075;
    const roundingRadius = 5.5 + (1 - skillTier) * 1.4 + rand() * 0.9;

    const span = halfLine * 0.84;
    const baseLineX = -span + (idx / divisor) * (span * 2) + (rand() - 0.5) * 6;
    const startLocalX = clamp(baseLineX, -halfLine + 6, halfLine - 6);
    const startDelay = 0.25 + (1 - skillTier) * 2.6 + rand() * 1.0;

    const initLocalY = startC.y - 42 - rand() * 24;
    const initLocalX =
      startC.x + clamp(startLocalX + (rand() - 0.5) * 18, -halfLine - 10, halfLine + 10);
    const initWorld = courseToWorld(initLocalX, initLocalY, course.axisDeg);
    const initTack: -1 | 1 = rand() > 0.35 ? 1 : -1;

    const wind0 = getWindAt(SIM_START_TIME, weather);
    const initHdg = normalize360(wind0.twd - initTack * 48);
    const initSpd = 2.8 + rand() * 1.1;

    return {
      id: `ghost-${idx + 1}`,
      sailNumber,
      skillTier,
      speedFactor,
      roundingRadius,
      startLocalX,
      startDelay,
      preferredSide: rand() > 0.45 ? 1 : -1,
      tackSign: initTack,
      tackCooldown: 8 + rand() * 14,
      gateChoice: startLocalX < 0 ? 'L' : 'R',
      markApexCleared: false,
      x: initWorld.x,
      y: initWorld.y,
      hdg: initHdg,
      cog: initHdg,
      speed: initSpd,
      waterSpeed: initSpd,
      leg: 0,
      finishedAt: null,
      turnRate: 0,
      inDirtyAir: false,
    };
  });

  const tracks: GhostBoatTrack[] = agents.map((a) => ({
    id: a.id,
    sailNumber: a.sailNumber,
    skillTier: a.skillTier,
    frames: [],
  }));

  const finishLeg = course.steps.length + 1;
  let allFinishedAt: number | null = null;

  for (let step = 0; step < maxSteps; step++) {
    const t = SIM_START_TIME + step * SIM_DT;
    const wind = getWindAt(t, weather);

    let finishedCount = 0;
    const cones: DirtyAirCone[] = [];
    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];
      if (a.leg >= finishLeg) {
        finishedCount++;
        continue;
      }
      if (t >= 0) {
        cones.push(
          computeDirtyAirCone(
            {
              id: a.id,
              sailNumber: a.sailNumber,
              x: a.x,
              y: a.y,
              hdg: a.hdg,
              cog: a.cog,
              speed: a.speed,
              waterSpeed: a.waterSpeed,
              leg: a.leg,
              gateChoice: a.gateChoice,
              finishedAt: a.finishedAt,
              isOcs: false,
              inDirtyAir: a.inDirtyAir,
              turnRate: a.turnRate,
            },
            wind
          )
        );
      }
    }

    if (allFinishedAt === null && finishedCount === agents.length) {
      allFinishedAt = t;
    }

    const shouldStopAfterFrame =
      step === maxSteps - 1 ||
      (allFinishedAt !== null && t >= allFinishedAt + 6);

    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];

      tracks[i].frames.push({
        id: a.id,
        sailNumber: a.sailNumber,
        x: a.x,
        y: a.y,
        hdg: a.hdg,
        cog: a.cog,
        speed: a.speed,
        waterSpeed: a.waterSpeed,
        leg: a.leg,
        gateChoice: a.gateChoice,
        finishedAt: a.finishedAt,
        isOcs: false,
        inDirtyAir: a.inDirtyAir,
        turnRate: a.turnRate,
      });

      if (shouldStopAfterFrame) continue;

      const boatCurState = currentPhysicsEnabled
        ? getCurrentAt(t, weather, {
            sanPedroAreaNumber: course.sanPedroAreaNumber,
            originLat: course.originLat,
            originLon: course.originLon,
            x: a.x,
            y: a.y,
            currentGrid,
          })
        : null;
      const curVec: Point2D = boatCurState
        ? { x: boatCurState.cx, y: boatCurState.cy }
        : { x: 0, y: 0 };

      let desiredHdg = a.hdg;
      let throttle = 1.0;
      let nearMarkArcClamp = false;

      const localPos = worldToCourse(a.x, a.y, course.axisDeg);
      const startTargetWorld = courseToWorld(
        startC.x + a.startLocalX,
        startC.y + 18,
        course.axisDeg
      );
      const activeStep =
        a.leg >= 1 && a.leg <= course.steps.length
          ? course.steps[a.leg - 1]
          : null;

      if (t < 0) {
        const optUp = getOptimalUpwindTwa(wind.tws);
        const timeToGo = -t + a.startDelay;
        const approachWorld = courseToWorld(
          startC.x + a.startLocalX,
          startC.y - 4,
          course.axisDeg
        );
        const distToStart = dist2D(a.x, a.y, approachWorld.x, approachWorld.y);
        const estApproachTime = distToStart / (4.3 * KTS_TO_MPS);
        const proj = getStartLineProjection(a.x, a.y, course);
        const waterMpsApprox = Math.max(1.5, a.waterSpeed * KTS_TO_MPS);

        if (timeToGo > estApproachTime + 6) {
          if (proj.dtl < 18) {
            desiredHdg = normalize360(wind.twd - 108);
            throttle = 0.55;
          } else if (proj.dtl > 66) {
            const pTarget = courseToWorld(
              startC.x + a.startLocalX,
              startC.y - 32,
              course.axisDeg
            );
            const rawBrg = compensateHeadingForCurrent(
              bearingDeg(a.x, a.y, pTarget.x, pTarget.y),
              waterMpsApprox,
              curVec,
              18
            );
            const stwa = getSignedTwa(wind.twd, rawBrg);
            desiredHdg =
              Math.abs(stwa) < optUp
                ? normalize360(wind.twd - (stwa >= 0 ? 1 : -1) * optUp)
                : rawBrg;
            throttle = 0.78;
          } else {
            const loiterTarget = courseToWorld(
              startC.x + a.startLocalX + 16,
              startC.y - 28,
              course.axisDeg
            );
            desiredHdg = compensateHeadingForCurrent(
              bearingDeg(a.x, a.y, loiterTarget.x, loiterTarget.y),
              waterMpsApprox,
              curVec,
              18
            );
            throttle = 0.56;
          }
        } else {
          const rawBrg = compensateHeadingForCurrent(
            bearingDeg(a.x, a.y, startTargetWorld.x, startTargetWorld.y),
            waterMpsApprox,
            curVec,
            18
          );
          const stwa = getSignedTwa(wind.twd, rawBrg);
          desiredHdg =
            Math.abs(stwa) < optUp
              ? normalize360(wind.twd - optUp)
              : rawBrg;
          throttle = clamp(
            0.78 + (1 - Math.max(0, timeToGo - estApproachTime) / 6) * 0.22,
            0.72,
            1.0
          );
          if (proj.dtl < 2.5 && t < -0.5) {
            throttle = 0.25;
          }
        }
      } else if (a.leg === 0) {
        const optUp = getOptimalUpwindTwa(wind.tws);
        const postGunTarget = courseToWorld(
          startC.x + a.startLocalX,
          startC.y + 30,
          course.axisDeg
        );
        const rawBrg = compensateHeadingForCurrent(
          bearingDeg(a.x, a.y, postGunTarget.x, postGunTarget.y),
          Math.max(1.5, a.waterSpeed * KTS_TO_MPS),
          curVec,
          16
        );
        const stwa = getSignedTwa(wind.twd, rawBrg);
        desiredHdg =
          Math.abs(stwa) < optUp ? normalize360(wind.twd - optUp) : rawBrg;
        throttle = 1.0;

        const proj = getStartLineProjection(a.x, a.y, course);
        if (proj.dtl <= 0) {
          a.leg = 1;
          a.markApexCleared = false;
          a.tackSign = 1;
          a.tackCooldown = 10 + (i % 7) * 2;
        }
      } else if (activeStep) {
        const waterMpsApprox = Math.max(1.5, a.waterSpeed * KTS_TO_MPS);
        if (activeStep.kind === 'UPWIND_MARK' && activeStep.target) {
          const tgt = activeStep.target;
          const dM = dist2D(a.x, a.y, tgt.x, tgt.y);
          if (dM <= 20) {
            nearMarkArcClamp = true;
            const arcHdg = computeTangentialRoundingHeading(
              a.x,
              a.y,
              tgt,
              'PORT',
              a.roundingRadius
            );
            desiredHdg = compensateHeadingForCurrent(arcHdg, waterMpsApprox, curVec, 20);
          } else {
            const tgtC = worldToCourse(tgt.x, tgt.y, course.axisDeg);
            const curLeadSec = dM < 120 ? clamp(dM / waterMpsApprox, 0, 12) : 0;
            const entryTarget = courseToWorld(
              tgtC.x + a.roundingRadius,
              tgtC.y - 1.5,
              course.axisDeg
            );
            const upTarget = {
              x: entryTarget.x - curVec.x * curLeadSec * 0.65,
              y: entryTarget.y - curVec.y * curLeadSec * 0.65,
            };
            const rawUpHdg = chooseUpwindHeading(a, upTarget, wind, course, SIM_DT);
            desiredHdg = clampUpwindWithCrab(
              compensateHeadingForCurrent(rawUpHdg, waterMpsApprox, curVec, 14),
              wind,
              a.tackSign
            );
          }
        } else if (activeStep.kind === 'OFFSET_MARK' && activeStep.target) {
          const tgt = activeStep.target;
          const dOff = dist2D(a.x, a.y, tgt.x, tgt.y);
          if (dOff <= 22) {
            nearMarkArcClamp = true;
          }
          const arcHdg = computeTangentialRoundingHeading(
            a.x,
            a.y,
            tgt,
            'PORT',
            a.roundingRadius
          );
          desiredHdg = compensateHeadingForCurrent(arcHdg, waterMpsApprox, curVec, 22);
        } else if (activeStep.kind === 'REACH_MARK' && activeStep.target) {
          const tgt = activeStep.target;
          const dReach = dist2D(a.x, a.y, tgt.x, tgt.y);
          if (dReach <= 22) {
            nearMarkArcClamp = true;
            const arcHdg = computeTangentialRoundingHeading(
              a.x,
              a.y,
              tgt,
              'PORT',
              a.roundingRadius
            );
            desiredHdg = compensateHeadingForCurrent(arcHdg, waterMpsApprox, curVec, 22);
          } else {
            const tgtC = worldToCourse(tgt.x, tgt.y, course.axisDeg);
            const entryWorld = courseToWorld(
              tgtC.x + a.roundingRadius,
              tgtC.y + 1.5,
              course.axisDeg
            );
            desiredHdg = compensateHeadingForCurrent(
              bearingDeg(a.x, a.y, entryWorld.x, entryWorld.y),
              waterMpsApprox,
              curVec,
              20
            );
          }
        } else if (
          activeStep.kind === 'GATE' &&
          activeStep.gateLeft &&
          activeStep.gateRight
        ) {
          const chosenGate = activeStep.requiredGateMark ?? a.gateChoice;
          const gatePt = chosenGate === 'L' ? activeStep.gateLeft : activeStep.gateRight;
          const dGate = dist2D(a.x, a.y, gatePt.x, gatePt.y);

          if (dGate <= 22 || a.markApexCleared) {
            nearMarkArcClamp = true;
            const dir = chosenGate === 'L' ? 'STARBOARD' : 'PORT';
            const arcHdg = computeTangentialRoundingHeading(
              a.x,
              a.y,
              gatePt,
              dir,
              a.roundingRadius
            );
            desiredHdg = compensateHeadingForCurrent(arcHdg, waterMpsApprox, curVec, 22);
          } else {
            const gateC = worldToCourse(gatePt.x, gatePt.y, course.axisDeg);
            const entryX =
              chosenGate === 'L'
                ? gateC.x + a.roundingRadius
                : gateC.x - a.roundingRadius;
            const entryWorld = courseToWorld(entryX, gateC.y + 4, course.axisDeg);
            const rawDownHdg = chooseDownwindHeading(
              a,
              entryWorld,
              wind,
              course,
              SIM_DT
            );
            desiredHdg = compensateHeadingForCurrent(
              rawDownHdg,
              waterMpsApprox,
              curVec,
              18
            );
          }
        } else if (
          activeStep.kind === 'FINISH_LINE' &&
          activeStep.finishA &&
          activeStep.finishB
        ) {
          const finDir = activeStep.finishDir ?? course.finishDir;
          const aC = worldToCourse(activeStep.finishA.x, activeStep.finishA.y, course.axisDeg);
          const bC = worldToCourse(activeStep.finishB.x, activeStep.finishB.y, course.axisDeg);
          const minX = Math.min(aC.x, bC.x);
          const maxX = Math.max(aC.x, bC.x);
          const minY = Math.min(aC.y, bC.y);
          const maxY = Math.max(aC.y, bC.y);

          if (finDir === 'UPWIND') {
            const targetX = clamp(
              minX + 12 + (i % 5) * Math.max(4, (maxX - minX - 24) / 4),
              minX + 8,
              maxX - 8
            );
            const finTarget = courseToWorld(targetX, (minY + maxY) * 0.5 + 4, course.axisDeg);
            const rawUpHdg = chooseUpwindHeading(a, finTarget, wind, course, SIM_DT);
            desiredHdg = clampUpwindWithCrab(
              compensateHeadingForCurrent(rawUpHdg, waterMpsApprox, curVec, 14),
              wind,
              a.tackSign
            );
          } else if (finDir === 'DOWNWIND') {
            const targetX = clamp(
              minX + 14 + (i % 5) * Math.max(4, (maxX - minX - 28) / 4),
              minX + 10,
              maxX - 10
            );
            const finTarget = courseToWorld(targetX, (minY + maxY) * 0.5 - 5, course.axisDeg);
            desiredHdg = compensateHeadingForCurrent(
              chooseDownwindHeading(a, finTarget, wind, course, SIM_DT),
              waterMpsApprox,
              curVec,
              18
            );
          } else {
            // REACH_EAST
            const targetY = clamp(
              minY + 8 + (i % 4) * Math.max(3, (maxY - minY - 16) / 3),
              minY + 6,
              maxY - 6
            );
            const finTarget = courseToWorld((minX + maxX) * 0.5 + 8, targetY, course.axisDeg);
            desiredHdg = compensateHeadingForCurrent(
              bearingDeg(a.x, a.y, finTarget.x, finTarget.y),
              waterMpsApprox,
              curVec,
              20
            );
          }
        }
      } else {
        const isTrapezoid =
          course.format === 'I2' ||
          course.format === 'I3' ||
          course.format === 'O2';
        if (isTrapezoid) {
          // Assigned holding spot 35m-75m to leeward/behind the Start Line, spread across 15%-85% of line width
          const lineDx = course.rcBoat.x - course.pinEnd.x;
          const lineDy = course.rcBoat.y - course.pinEnd.y;
          const lineLen = Math.max(1, Math.hypot(lineDx, lineDy));
          const fracAlong = 0.15 + ((i % Math.max(1, agents.length)) / Math.max(1, agents.length - 1)) * 0.7;
          const leewardDist = 35 + ((i * 17) % 41);
          const behindX = lineDy / lineLen;
          const behindY = -lineDx / lineLen;
          const holdSpot: Point2D = {
            x: course.pinEnd.x + lineDx * fracAlong + behindX * leewardDist,
            y: course.pinEnd.y + lineDy * fracAlong + behindY * leewardDist,
          };

          const distToHold = dist2D(a.x, a.y, holdSpot.x, holdSpot.y);
          if (distToHold <= 15) {
            // Arrived in Starting Area holding spot: turn head-to-wind and luff gently (~0.8-1.2 kts)
            desiredHdg = normalize360(wind.twd);
            throttle = 0.18;
          } else {
            const waterMpsApprox = Math.max(1.5, a.waterSpeed * KTS_TO_MPS);
            let navTarget = holdSpot;

            // Avoid cutting back across the Finish line segment (finishA <-> finishB)
            const fAx = course.finishA.x;
            const fAy = course.finishA.y;
            const fBx = course.finishB.x;
            const fBy = course.finishB.y;
            const fDx = fBx - fAx;
            const fDy = fBy - fAy;
            const fLenSq = fDx * fDx + fDy * fDy;
            if (fLenSq > 1) {
              // Closest point on finish segment to boat
              const tSeg = clamp(
                ((a.x - fAx) * fDx + (a.y - fAy) * fDy) / fLenSq,
                0,
                1
              );
              const closestFx = fAx + tSeg * fDx;
              const closestFy = fAy + tSeg * fDy;
              const distToFinishSeg = dist2D(a.x, a.y, closestFx, closestFy);

              // Check if straight path to holdSpot crosses near the finish line segment
              const sDx = holdSpot.x - a.x;
              const sDy = holdSpot.y - a.y;
              const sLen = Math.hypot(sDx, sDy);
              if (sLen > 1 && distToFinishSeg < 120) {
                const denom = sDx * fDy - sDy * fDx;
                let crossesFinish = false;
                if (Math.abs(denom) > 1e-4) {
                  const u = ((fAx - a.x) * fDy - (fAy - a.y) * fDx) / denom;
                  const v = ((fAx - a.x) * sDy - (fAy - a.y) * sDx) / denom;
                  if (u > 0 && u < 1 && v >= -0.1 && v <= 1.1) {
                    crossesFinish = true;
                  }
                }
                if (crossesFinish || distToFinishSeg < 22) {
                  // Route cleanly around the leeward (finishB) end of the finish line
                  const fLen = Math.sqrt(fLenSq);
                  const leewardDirX = fDx / fLen;
                  const leewardDirY = fDy / fLen;
                  navTarget = {
                    x: fBx + leewardDirX * 28 + behindX * 18,
                    y: fBy + leewardDirY * 28 + behindY * 18,
                  };
                }
              }
            }

            let rawBrg = bearingDeg(a.x, a.y, navTarget.x, navTarget.y);

            // Smooth buoy collision avoidance against all course marks
            const marks: Point2D[] = [
              course.pinEnd,
              course.rcBoat,
              course.mark1,
              course.finishA,
              course.finishB,
            ];
            if (course.offsetMark) marks.push(course.offsetMark);
            if (course.mark2) marks.push(course.mark2);
            if (course.wingMark) marks.push(course.wingMark);
            if (course.gateLeft) marks.push(course.gateLeft);
            if (course.gateRight) marks.push(course.gateRight);

            for (let mIdx = 0; mIdx < marks.length; mIdx++) {
              const mk = marks[mIdx];
              const dm = dist2D(a.x, a.y, mk.x, mk.y);
              if (dm < 20) {
                const awayBrg = bearingDeg(mk.x, mk.y, a.x, a.y);
                const tangBrg = normalize360(awayBrg + 65);
                rawBrg = lerpAngle(rawBrg, tangBrg, clamp((20 - dm) / 12, 0.25, 0.85));
              }
            }

            desiredHdg = compensateHeadingForCurrent(
              rawBrg,
              waterMpsApprox,
              curVec,
              18
            );
            throttle = 0.75;
          }
        } else {
          // Finished on non-trapezoid courses: coast gently
          desiredHdg = normalize360(wind.twd - 75);
          throttle = 0.4;
        }
      }

      // Smooth steering
      const diff = normalizeSigned180(desiredHdg - a.hdg);
      const speedMpsPre = Math.max(1.2, a.waterSpeed * KTS_TO_MPS);
      const arcTurnDegPerSec = radToDeg(
        speedMpsPre / Math.max(5.0, a.roundingRadius * 0.92)
      );
      const maxTurnRate = nearMarkArcClamp ? clamp(arcTurnDegPerSec, 22, 34) : 48;
      const maxTurn = maxTurnRate * SIM_DT;
      const actualTurn = clamp(diff, -maxTurn, maxTurn);
      a.turnRate = actualTurn / SIM_DT;
      a.hdg = normalize360(a.hdg + actualTurn);

      // Polar speed + skill + turn drag + dirty air
      const absTwa = Math.abs(getSignedTwa(wind.twd, a.hdg));
      let targetWaterSpeed =
        getIlca6PolarSpeed(absTwa, wind.tws) * a.speedFactor * throttle;
      targetWaterSpeed *= 1 - Math.min(0.30, Math.abs(a.turnRate) * 0.0042);

      // Gentle ~0.8-1.2 kts luffing drift when holding head-to-wind in starting area after finish
      if (a.leg >= finishLeg && throttle <= 0.2) {
        targetWaterSpeed = clamp(0.95 + (i % 5) * 0.05, 0.8, 1.2);
      }

      a.inDirtyAir =
        t >= 0 && a.leg < finishLeg
          ? checkDirtyAirForBoat(a.x, a.y, a.id, cones)
          : false;
      if (a.inDirtyAir) {
        targetWaterSpeed *= 1 - (1 - DIRTY_AIR_PENALTY) * 0.75;
      }

      const tau = targetWaterSpeed < a.waterSpeed ? 1.2 : 2.3;
      a.waterSpeed += (targetWaterSpeed - a.waterSpeed) * (1 - Math.exp(-SIM_DT / tau));

      // Advance position with hull velocity + spatially varying ocean current drift
      const prevX = a.x;
      const prevY = a.y;
      const waterMps = a.waterSpeed * KTS_TO_MPS;
      const rad = degToRad(a.hdg);
      const vx = waterMps * Math.sin(rad) + curVec.x;
      const vy = waterMps * Math.cos(rad) + curVec.y;
      a.x += vx * SIM_DT;
      a.y += vy * SIM_DT;
      const sogMps = Math.hypot(vx, vy);
      a.speed = sogMps * MPS_TO_KTS;
      a.cog = sogMps > 1e-4 ? normalize360(radToDeg(Math.atan2(vx, vy))) : a.hdg;

      // Prevent crossing start line before t = 0
      if (t < 0) {
        const postProj = getStartLineProjection(a.x, a.y, course);
        if (postProj.dtl < 2.2) {
          const push = 2.2 - postProj.dtl;
          const behindDir = courseToWorld(0, -1, course.axisDeg);
          a.x += behindDir.x * push;
          a.y += behindDir.y * push;
        }
      }

      // Course-local side-of-mark & exit-plane leg transitions
      if (t >= 0 && activeStep) {
        const prevC = worldToCourse(prevX, prevY, course.axisDeg);
        const nextC = worldToCourse(a.x, a.y, course.axisDeg);

        if (activeStep.kind === 'UPWIND_MARK' && activeStep.target) {
          const tgtC = worldToCourse(activeStep.target.x, activeStep.target.y, course.axisDeg);
          const dM = dist2D(nextC.x, nextC.y, tgtC.x, tgtC.y);
          if (dM <= 24 && nextC.y >= tgtC.y + 1.0) {
            a.markApexCleared = true;
          }
          if (a.markApexCleared && nextC.x <= tgtC.x - 1.5) {
            a.leg += 1;
            a.markApexCleared = false;
            const nextStep = course.steps[a.leg - 1];
            if (nextStep?.kind === 'GATE' && nextStep.requiredGateMark) {
              a.gateChoice = nextStep.requiredGateMark;
            }
          }
        } else if (activeStep.kind === 'OFFSET_MARK' && activeStep.target) {
          const tgtC = worldToCourse(activeStep.target.x, activeStep.target.y, course.axisDeg);
          const dOff = dist2D(nextC.x, nextC.y, tgtC.x, tgtC.y);
          if (
            dOff <= 24 &&
            (nextC.y >= tgtC.y + 0.5 || nextC.x <= tgtC.x - 1.0)
          ) {
            a.markApexCleared = true;
          }
          if (
            a.markApexCleared &&
            nextC.y <= tgtC.y - 2.0 &&
            nextC.x <= tgtC.x + 1.5
          ) {
            a.leg += 1;
            a.markApexCleared = false;
            a.tackSign = a.gateChoice === 'L' ? 1 : -1;
            a.tackCooldown = 14;
          }
        } else if (activeStep.kind === 'REACH_MARK' && activeStep.target) {
          const tgtC = worldToCourse(activeStep.target.x, activeStep.target.y, course.axisDeg);
          const dReach = dist2D(nextC.x, nextC.y, tgtC.x, tgtC.y);
          if (
            dReach <= 26 &&
            (nextC.x <= tgtC.x - 1.0 || nextC.y >= tgtC.y + 0.5)
          ) {
            a.markApexCleared = true;
          }
          if (a.markApexCleared && nextC.y <= tgtC.y - 2.0) {
            a.leg += 1;
            a.markApexCleared = false;
            const nextStep = course.steps[a.leg - 1];
            if (nextStep?.kind === 'GATE' && nextStep.requiredGateMark) {
              a.gateChoice = nextStep.requiredGateMark;
            }
            a.tackSign = a.gateChoice === 'L' ? 1 : -1;
            a.tackCooldown = 12;
          }
        } else if (
          activeStep.kind === 'GATE' &&
          activeStep.gateLeft &&
          activeStep.gateRight
        ) {
          const chosenGate = activeStep.requiredGateMark ?? a.gateChoice;
          const gLC = worldToCourse(activeStep.gateLeft.x, activeStep.gateLeft.y, course.axisDeg);
          const gRC = worldToCourse(activeStep.gateRight.x, activeStep.gateRight.y, course.axisDeg);
          const gatePtC = chosenGate === 'L' ? gLC : gRC;
          const nextStep = course.steps[a.leg];
          const isReachFinishNext =
            nextStep?.kind === 'FINISH_LINE' && nextStep.finishDir === 'REACH_EAST';

          if (prevC.y > gatePtC.y - 1.5 && nextC.y <= gatePtC.y - 1.5) {
            if (nextC.x >= gLC.x - 1.5 && nextC.x <= gRC.x + 1.5) {
              a.markApexCleared = true;
            }
          }
          if (a.markApexCleared) {
            const passedOutside =
              chosenGate === 'L'
                ? nextC.x <= gatePtC.x - 1.5
                : nextC.x >= gatePtC.x + 1.5;
            const exitYOk = isReachFinishNext
              ? nextC.y >= gatePtC.y - 6.0
              : nextC.y >= gatePtC.y + 0.5;
            if (passedOutside && exitYOk) {
              a.leg += 1;
              a.markApexCleared = false;
              a.tackSign = chosenGate === 'L' ? -1 : 1;
              a.tackCooldown = 12;
            }
          }
        } else if (
          activeStep.kind === 'FINISH_LINE' &&
          activeStep.finishA &&
          activeStep.finishB
        ) {
          if (
            hasCrossedFinishLine(
              prevX,
              prevY,
              a.x,
              a.y,
              course,
              activeStep.finishA,
              activeStep.finishB,
              activeStep.finishDir ?? course.finishDir
            )
          ) {
            a.leg = course.steps.length + 1;
            a.finishedAt = t;
          }
        }
      }
      void localPos;
    }

    if (shouldStopAfterFrame) {
      break;
    }
  }

  return tracks;
}

export function getFleetSimEndTime(
  fleet: GhostBoatTrack[],
  fallbackEndTime: number = SIM_END_TIME
): number {
  if (fleet.length === 0 || fleet[0].frames.length === 0) {
    return fallbackEndTime;
  }
  const computed = SIM_START_TIME + (fleet[0].frames.length - 1) * SIM_DT;
  return Math.min(MAX_SIM_END_TIME, Math.max(60, Math.round(computed)));
}

export function getGhostStatesAt(
  fleet: GhostBoatTrack[],
  t: number,
  simEndTime: number = SIM_END_TIME
): BoatState[] {
  if (fleet.length === 0) return [];
  const clampedT = clamp(t, SIM_START_TIME, simEndTime);
  const exactIdx = (clampedT - SIM_START_TIME) / SIM_DT;
  const i0 = Math.floor(exactIdx);
  const i1 = Math.min(i0 + 1, fleet[0].frames.length - 1);
  const frac = exactIdx - i0;

  return fleet.map((track) => {
    const f0 = track.frames[Math.min(i0, track.frames.length - 1)];
    const f1 = track.frames[Math.min(i1, track.frames.length - 1)];
    if (frac === 0 || i0 === i1) return f0;

    return {
      ...f0,
      x: lerp(f0.x, f1.x, frac),
      y: lerp(f0.y, f1.y, frac),
      hdg: lerpAngle(f0.hdg, f1.hdg, frac),
      cog: lerpAngle(f0.cog ?? f0.hdg, f1.cog ?? f1.hdg, frac),
      speed: lerp(f0.speed, f1.speed, frac),
      waterSpeed: lerp(f0.waterSpeed ?? f0.speed, f1.waterSpeed ?? f1.speed, frac),
      turnRate: lerp(f0.turnRate, f1.turnRate, frac),
    };
  });
}

export function getGhostTrailAt(
  track: GhostBoatTrack,
  t: number,
  trailSeconds = 18,
  simEndTime: number = SIM_END_TIME
): Point2D[] {
  const clampedT = clamp(t, SIM_START_TIME, simEndTime);
  const endIdx = Math.min(
    track.frames.length - 1,
    Math.floor((clampedT - SIM_START_TIME) / SIM_DT)
  );
  const stepsBack = Math.round(trailSeconds / SIM_DT);
  const startIdx = Math.max(0, endIdx - stepsBack);

  const pts: Point2D[] = [];
  for (let idx = startIdx; idx <= endIdx; idx += 2) {
    const f = track.frames[idx];
    pts.push({ x: f.x, y: f.y });
  }
  const exact = getGhostStatesAt([track], clampedT, simEndTime)[0];
  if (exact) {
    pts.push({ x: exact.x, y: exact.y });
  }
  return pts;
}
