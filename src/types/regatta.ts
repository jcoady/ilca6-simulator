export type RaceLeg = 0 | 1 | 2 | 3 | 4 | 5;
// 0 = Pre-start, 1 = Upwind 1 (to M1), 2 = Offset (M1 to Offset), 3 = Downwind (to Gate), 4 = Upwind 2 (to M1 Finish), 5 = Finished

export type TackSide = 'STBD' | 'PORT';

export interface WindState {
  twd: number; // True Wind Direction in degrees [0, 360), direction wind comes FROM
  baseTwd: number; // Mean TWD in degrees
  shift: number; // Signed shift from baseTwd in degrees (+ right / clockwise, - left / counter-clockwise)
  tws: number; // True Wind Speed in knots
}

export interface Point2D {
  x: number; // East (+m)
  y: number; // North (+m)
}

export interface CourseConfig {
  pinEnd: Point2D;
  rcBoat: Point2D;
  mark1: Point2D;
  offsetMark: Point2D;
  gateLeft: Point2D;
  gateRight: Point2D;
  finishPin: Point2D;
  markZoneRadius: number;
}

export interface BoatState {
  id: string;
  sailNumber: string;
  x: number;
  y: number;
  hdg: number; // Heading degrees [0, 360)
  speed: number; // Speed over ground in knots
  leg: RaceLeg;
  gateChoice: 'L' | 'R'; // Preferred leeward gate mark
  finishedAt: number | null;
  isOcs: boolean;
  inDirtyAir: boolean;
  turnRate: number; // deg/sec
}

export interface GhostBoatTrack {
  id: string;
  sailNumber: string;
  skillTier: number;
  frames: BoatState[];
}

export interface RoundingFeedback {
  type: 'ROUNDED' | 'WRONG_SIDE';
  message: string;
  expiresAt: number;
}

export interface PlayerBoatState extends BoatState {
  autoTackTargetSignedTwa: number | null;
  crossedStartPreGun: boolean;
  startedCleanly: boolean;
  markApexCleared: boolean;
  wrongSideMark: boolean;
  roundingFeedback: RoundingFeedback | null;
  trail: Point2D[];
}

export interface ToggleSettings {
  followMyBoat: boolean;
  windVectors: boolean;
  dirtyAirCones: boolean;
  laylinesAndLadder: boolean;
  leaderLine: boolean;
}

export interface HudTelemetry {
  raceTime: number;
  sog: number;
  hdg: number;
  twaAbs: number;
  tack: TackSide;
  twd: number;
  tws: number;
  windShift: number;
  dtl: number; // Distance to start line in meters (+ behind line, - ahead / OCS)
  isOcs: boolean;
  inDirtyAir: boolean;
  roundingFeedback: RoundingFeedback | null;
  rank: number;
  totalBoats: number;
  leg: RaceLeg;
}

export interface TopBoatBadge {
  rank: number;
  id: string;
  sailNumber: string;
  speed: number;
  x: number;
  y: number;
}

export interface RankedBoatEntry {
  rank: number;
  boat: BoatState;
  isPlayer: boolean;
}
