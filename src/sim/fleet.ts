import {
  BoatState,
  CourseConfig,
  GhostBoatTrack,
  Point2D,
  RaceLeg,
  WindState,
} from '../types/regatta';
import { COURSE } from './course';
import {
  bearingDeg,
  clamp,
  degToRad,
  dist2D,
  getSignedTwa,
  KTS_TO_MPS,
  lerp,
  lerpAngle,
  normalize360,
  normalizeSigned180,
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
import { getWindAt } from './wind';

export const SIM_START_TIME = -45;
export const SIM_END_TIME = 780; // +13:00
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
  skillTier: number; // 0..1 (1 = top elite, 0 = mid/back pack)
  speedFactor: number;
  startX: number; // target line X position [-82, +82]
  startDelay: number; // 0.3s to 4.2s after gun
  preferredSide: -1 | 1; // -1 = left side of course, +1 = right side
  tackSign: -1 | 1; // +1 = STBD, -1 = PORT
  tackCooldown: number;
  gateChoice: 'L' | 'R';
  x: number;
  y: number;
  hdg: number;
  speed: number;
  leg: RaceLeg;
  finishedAt: number | null;
  turnRate: number;
  inDirtyAir: boolean;
}

function chooseUpwindHeading(
  agent: GhostAgentInternal,
  targetMark: Point2D,
  wind: WindState,
  dt: number
): number {
  agent.tackCooldown = Math.max(0, agent.tackCooldown - dt);
  const optTwa = getOptimalUpwindTwa(wind.tws);

  const dx = targetMark.x - agent.x;
  const dy = targetMark.y - agent.y;
  const brgToMark = bearingDeg(agent.x, agent.y, targetMark.x, targetMark.y);
  const signedMarkAngle = normalizeSigned180(wind.twd - brgToMark);

  // Layline check: if mark is beyond layline angle (e.g. |signedMarkAngle| >= optTwa - 1)
  if (Math.abs(signedMarkAngle) >= optTwa - 1.5 && dy > 10) {
    // Tack onto layline toward mark
    const desiredSign: -1 | 1 = signedMarkAngle > 0 ? 1 : -1;
    if (agent.tackSign !== desiredSign && agent.tackCooldown <= 0) {
      agent.tackSign = desiredSign;
      agent.tackCooldown = 14;
    }
    // Direct sail to mark if well past layline
    if (Math.abs(signedMarkAngle) > optTwa + 6) {
      return brgToMark;
    }
  } else if (dy > 45 && agent.tackCooldown <= 0) {
    // Tactical shift + side preference decisions
    const shiftDeg = wind.shift;
    const isHeaderOnStbd = shiftDeg < -2.5;
    const isHeaderOnPort = shiftDeg > 2.5;

    const boundX = 155;
    if (agent.x < -boundX && agent.tackSign === 1) {
      // Sailing left on STBD, hit boundary -> tack to PORT
      agent.tackSign = -1;
      agent.tackCooldown = 18;
    } else if (agent.x > boundX && agent.tackSign === -1) {
      // Sailing right on PORT, hit boundary -> tack to STBD
      agent.tackSign = 1;
      agent.tackCooldown = 18;
    } else if (agent.skillTier > 0.55) {
      // Smarter boats tack on headers when shift > threshold
      if (agent.tackSign === 1 && isHeaderOnStbd && dx > -40) {
        agent.tackSign = -1;
        agent.tackCooldown = 26;
      } else if (agent.tackSign === -1 && isHeaderOnPort && dx < 40) {
        agent.tackSign = 1;
        agent.tackCooldown = 26;
      } else if (Math.abs(dx) < 20 && dy < 140) {
        const wantSign: -1 | 1 = agent.preferredSide === -1 ? 1 : -1;
        if (agent.tackSign !== wantSign && Math.abs(agent.x) < 35) {
          agent.tackSign = wantSign;
          agent.tackCooldown = 22;
        }
      }
    }
  } else if (dy <= 10 && Math.abs(dx) > 12) {
    return brgToMark;
  }

  return normalize360(wind.twd - agent.tackSign * optTwa);
}

function chooseDownwindHeading(
  agent: GhostAgentInternal,
  gateTarget: Point2D,
  wind: WindState,
  dt: number
): number {
  agent.tackCooldown = Math.max(0, agent.tackCooldown - dt);
  const optDownTwa = getOptimalDownwindTwa(wind.tws);
  const brgToGate = bearingDeg(agent.x, agent.y, gateTarget.x, gateTarget.y);
  const distToGate = dist2D(agent.x, agent.y, gateTarget.x, gateTarget.y);

  // Near the gate (< 75m), sail directly toward gate rounding entry
  if (distToGate < 75) {
    return brgToGate;
  }

  const signedGateAngle = normalizeSigned180(wind.twd - brgToGate);
  if (Math.abs(signedGateAngle) < optDownTwa - 2 && agent.tackCooldown <= 0) {
    // Gybe onto downwind layline toward gate
    const desiredSign: -1 | 1 = signedGateAngle > 0 ? 1 : -1;
    if (agent.tackSign !== desiredSign) {
      agent.tackSign = desiredSign;
      agent.tackCooldown = 16;
    }
  } else if (agent.tackCooldown <= 0) {
    if (agent.x < -145 && agent.tackSign === 1) {
      agent.tackSign = -1;
      agent.tackCooldown = 20;
    } else if (agent.x > 145 && agent.tackSign === -1) {
      agent.tackSign = 1;
      agent.tackCooldown = 20;
    }
  }

  return normalize360(wind.twd - agent.tackSign * optDownTwa);
}

export function generateGhostFleet(course: CourseConfig = COURSE): GhostBoatTrack[] {
  const rand = seededRandom(20261127);
  const totalSteps = Math.round((SIM_END_TIME - SIM_START_TIME) / SIM_DT) + 1;

  const agents: GhostAgentInternal[] = SAIL_NUMBERS.map((sailNumber, idx) => {
    // Spread skill tier smoothly so there's a competitive lead pack and realistic depth
    const skillTier = clamp(1 - idx / 24 + (rand() - 0.5) * 0.14, 0.08, 1.0);
    const speedFactor = 0.945 + skillTier * 0.075; // 0.945 to 1.020 polar multiplier

    // Distribute start line positions evenly across [-84, +84] with small jitter
    const baseLineX = -80 + (idx / 24) * 160 + (rand() - 0.5) * 9;
    const startX = clamp(baseLineX, -86, 86);
    const startDelay = 0.25 + (1 - skillTier) * 2.8 + rand() * 1.1;

    // Initial pre-start position at t = -45s: staged 40-75m below line
    const initY = -42 - rand() * 32;
    const initX = clamp(startX + (rand() - 0.5) * 24, -105, 105);
    const initTack: -1 | 1 = rand() > 0.35 ? 1 : -1; // Mostly starboard tack pre-start

    const wind0 = getWindAt(SIM_START_TIME);
    const initHdg = normalize360(wind0.twd - initTack * 48);

    return {
      id: `ghost-${idx + 1}`,
      sailNumber,
      skillTier,
      speedFactor,
      startX,
      startDelay,
      preferredSide: rand() > 0.45 ? 1 : -1,
      tackSign: initTack,
      tackCooldown: 8 + rand() * 14,
      gateChoice: startX < 0 ? 'L' : 'R',
      x: initX,
      y: initY,
      hdg: initHdg,
      speed: 2.8 + rand() * 1.1,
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
    frames: new Array<BoatState>(totalSteps),
  }));

  for (let step = 0; step < totalSteps; step++) {
    const t = SIM_START_TIME + step * SIM_DT;
    const wind = getWindAt(t);

    // Build dirty air cones from current positions
    const cones: DirtyAirCone[] = agents.map((a) =>
      computeDirtyAirCone(
        {
          id: a.id,
          sailNumber: a.sailNumber,
          x: a.x,
          y: a.y,
          hdg: a.hdg,
          speed: a.speed,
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

    for (let i = 0; i < agents.length; i++) {
      const a = agents[i];

      // Record current frame
      tracks[i].frames[step] = {
        id: a.id,
        sailNumber: a.sailNumber,
        x: a.x,
        y: a.y,
        hdg: a.hdg,
        speed: a.speed,
        leg: a.leg,
        gateChoice: a.gateChoice,
        finishedAt: a.finishedAt,
        isOcs: false,
        inDirtyAir: a.inDirtyAir,
        turnRate: a.turnRate,
      };

      if (step === totalSteps - 1) continue;

      // Determine desired heading & throttle for next step
      let desiredHdg = a.hdg;
      let throttle = 1.0;

      if (t < 0) {
        // Pre-start timed run logic: stay behind y = -4m until final approach
        const timeToGo = -t + a.startDelay;
        const approachPointY = -6;
        const distToStart = dist2D(a.x, a.y, a.startX, approachPointY);
        const estApproachTime = distToStart / (4.8 * KTS_TO_MPS);

        if (timeToGo > estApproachTime + 6) {
          // Loiter / reach slowly in pre-start box without crossing line
          if (a.y > -20) {
            // Head down/away slightly to burn time
            desiredHdg = normalize360(wind.twd - 105);
            throttle = 0.55;
          } else if (a.y < -68) {
            desiredHdg = bearingDeg(a.x, a.y, a.startX, -35);
            throttle = 0.72;
          } else {
            // Reach gently toward startX corridor
            const targetLoiterX = a.startX + 18;
            desiredHdg = bearingDeg(a.x, a.y, targetLoiterX, -30);
            throttle = 0.52;
          }
        } else {
          // Final acceleration run to start spot!
          desiredHdg = bearingDeg(a.x, a.y, a.startX, 12);
          throttle = clamp(0.75 + (1 - Math.max(0, timeToGo - estApproachTime) / 6) * 0.25, 0.7, 1.0);
          // Never cross before t = 0
          if (a.y > -2.5 && t < -0.5) {
            throttle = 0.2;
          }
        }
      } else if (a.leg === 0) {
        // Crossing start line right after t >= 0
        desiredHdg = bearingDeg(a.x, a.y, a.startX, 25);
        throttle = 1.0;
        if (a.y >= 0) {
          a.leg = 1;
          a.tackSign = 1;
          a.tackCooldown = 10 + (i % 7) * 2;
        }
      } else if (a.leg === 1) {
        // Upwind Leg 1 to Mark 1
        desiredHdg = chooseUpwindHeading(a, course.mark1, wind, SIM_DT);
        const dM1 = dist2D(a.x, a.y, course.mark1.x, course.mark1.y);
        if (dM1 <= 16 && a.y >= course.mark1.y - 10) {
          a.leg = 2;
        }
      } else if (a.leg === 2) {
        // Offset Leg: Mark 1 -> Offset Mark
        desiredHdg = bearingDeg(a.x, a.y, course.offsetMark.x, course.offsetMark.y);
        const dOff = dist2D(a.x, a.y, course.offsetMark.x, course.offsetMark.y);
        if (dOff <= 14) {
          a.leg = 3;
          a.tackSign = a.gateChoice === 'L' ? 1 : -1;
          a.tackCooldown = 14;
        }
      } else if (a.leg === 3) {
        // Downwind Leg: Offset Mark -> Leeward Gate
        const gatePt = a.gateChoice === 'L' ? course.gateLeft : course.gateRight;
        desiredHdg = chooseDownwindHeading(a, gatePt, wind, SIM_DT);
        const dGate = dist2D(a.x, a.y, gatePt.x, gatePt.y);
        if (dGate <= 16) {
          a.leg = 4;
          a.tackSign = a.gateChoice === 'L' ? -1 : 1;
          a.tackCooldown = 12;
        }
      } else if (a.leg === 4) {
        // Final Upwind Leg: Leeward Gate -> Mark 1 Finish
        const finishTarget: Point2D = {
          x: (course.mark1.x + course.finishPin.x) * 0.5,
          y: course.mark1.y + 4,
        };
        desiredHdg = chooseUpwindHeading(a, finishTarget, wind, SIM_DT);
        if (a.y >= course.mark1.y) {
          a.leg = 5;
          a.finishedAt = t;
        }
      } else {
        // Finished: coast gently past finish line
        desiredHdg = normalize360(wind.twd - 75);
        throttle = 0.4;
      }

      // Smooth steering
      const diff = normalizeSigned180(desiredHdg - a.hdg);
      const maxTurn = 48 * SIM_DT;
      const actualTurn = clamp(diff, -maxTurn, maxTurn);
      a.turnRate = actualTurn / SIM_DT;
      a.hdg = normalize360(a.hdg + actualTurn);

      // Polar speed + skill + turn drag + dirty air
      const absTwa = Math.abs(getSignedTwa(wind.twd, a.hdg));
      let targetSpeed = getIlca6PolarSpeed(absTwa, wind.tws) * a.speedFactor * throttle;
      targetSpeed *= 1 - Math.min(0.30, Math.abs(a.turnRate) * 0.0042);

      // Check dirty air from other boats (only during racing t >= 0)
      a.inDirtyAir = t >= 0 ? checkDirtyAirForBoat(a.x, a.y, a.id, cones) : false;
      if (a.inDirtyAir) {
        // Ghost boats experience slightly moderated dirty air so pack spreads nicely
        targetSpeed *= 1 - (1 - DIRTY_AIR_PENALTY) * 0.75;
      }

      const tau = targetSpeed < a.speed ? 1.2 : 2.3;
      a.speed += (targetSpeed - a.speed) * (1 - Math.exp(-SIM_DT / tau));

      // Advance position
      const mps = a.speed * KTS_TO_MPS;
      const rad = degToRad(a.hdg);
      a.x += mps * Math.sin(rad) * SIM_DT;
      a.y += mps * Math.cos(rad) * SIM_DT;

      // Prevent crossing start line before t = 0
      if (t < 0 && a.y > -2.2) {
        a.y = -2.2;
      }
    }
  }

  return tracks;
}

export function getGhostStatesAt(
  fleet: GhostBoatTrack[],
  t: number
): BoatState[] {
  const clampedT = clamp(t, SIM_START_TIME, SIM_END_TIME);
  const exactIdx = (clampedT - SIM_START_TIME) / SIM_DT;
  const i0 = Math.floor(exactIdx);
  const i1 = Math.min(i0 + 1, fleet[0].frames.length - 1);
  const frac = exactIdx - i0;

  return fleet.map((track) => {
    const f0 = track.frames[i0];
    const f1 = track.frames[i1];
    if (frac === 0 || i0 === i1) return f0;

    return {
      ...f0,
      x: lerp(f0.x, f1.x, frac),
      y: lerp(f0.y, f1.y, frac),
      hdg: lerpAngle(f0.hdg, f1.hdg, frac),
      speed: lerp(f0.speed, f1.speed, frac),
      turnRate: lerp(f0.turnRate, f1.turnRate, frac),
    };
  });
}

export function getGhostTrailAt(
  track: GhostBoatTrack,
  t: number,
  trailSeconds = 18
): Point2D[] {
  const clampedT = clamp(t, SIM_START_TIME, SIM_END_TIME);
  const endIdx = Math.floor((clampedT - SIM_START_TIME) / SIM_DT);
  const stepsBack = Math.round(trailSeconds / SIM_DT);
  const startIdx = Math.max(0, endIdx - stepsBack);

  const pts: Point2D[] = [];
  // Sample every 2 frames (0.5s) for smooth, fast canvas polylines
  for (let idx = startIdx; idx <= endIdx; idx += 2) {
    const f = track.frames[idx];
    pts.push({ x: f.x, y: f.y });
  }
  const exact = getGhostStatesAt([track], clampedT)[0];
  pts.push({ x: exact.x, y: exact.y });
  return pts;
}
