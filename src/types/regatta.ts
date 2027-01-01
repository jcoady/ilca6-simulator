export type RaceLeg = number;
// 0 = Pre-start, 1..N = Active course steps in CourseConfig.steps, N+1 = Finished

export type TackSide = 'STBD' | 'PORT';

export type CourseFormat =
  | 'LA28_SPRINT'
  | 'LA2'
  | 'LA3'
  | 'W2'
  | 'W3'
  | 'I2'
  | 'I3'
  | 'O2'
  | 'T2';

export type TargetRaceDuration = 15 | 30 | 35 | 48;

export type SanPedroAreaMode = 'area2' | 'area1' | 'auto';
export type SanPedroActiveArea = 1 | 2;

export type VilamouraAreaMode = 'charlie' | 'alpha' | 'bravo';

export type PlaybackSpeed = 1 | 2 | 5 | 10;

export type CourseStepKind =
  | 'UPWIND_MARK'
  | 'OFFSET_MARK'
  | 'REACH_MARK'
  | 'GATE'
  | 'FINISH_LINE';

export type FinishDirection = 'UPWIND' | 'DOWNWIND' | 'REACH_EAST';

export interface CourseStep {
  kind: CourseStepKind;
  label: string;
  target?: Point2D; // Primary mark for UPWIND_MARK / OFFSET_MARK / REACH_MARK
  gateLeft?: Point2D; // Left gate mark for GATE (e.g. 4s / 3s)
  gateRight?: Point2D; // Right gate mark for GATE (e.g. 4p / 3p)
  requiredGateMark?: 'L' | 'R'; // Forces rounding a specific gate mark (e.g. 3p before reach finish)
  finishA?: Point2D; // Finish line end A
  finishB?: Point2D; // Finish line end B
  finishDir?: FinishDirection;
}

export interface WindState {
  twd: number; // True Wind Direction in degrees [0, 360), direction wind comes FROM
  baseTwd: number; // Mean TWD in degrees
  shift: number; // Signed shift from baseTwd in degrees (+ right / clockwise, - left / counter-clockwise)
  tws: number; // True Wind Speed in knots
}

export type TideState = 'RISING' | 'FALLING' | 'SLACK';

export type CurrentSource = 'open-meteo-marine' | 'tidal-fallback' | 'manual';

export interface HourlyMarineSample {
  hourIndex: number;
  currentSpeedKts: number;
  currentDirDeg: number; // Direction water flows TOWARD (set) in degrees [0, 360)
  seaLevelHeightM: number | null;
}

export interface CurrentState {
  speedKts: number;
  dirDeg: number; // Direction water flows TOWARD (set) in degrees [0, 360)
  cx: number; // East velocity in m/s
  cy: number; // North velocity in m/s
  tideHeightM: number | null;
  tideState: TideState;
  source: CurrentSource;
  scaleFactor?: number;
  basinNote?: string | null;
}

export interface WeatherConfig {
  windDir: number; // Base TWD in degrees [0, 360)
  windSpeedKts: number; // Mean TWS in knots
  gustsKts: number; // Gust TWS in knots
  oscillationDeg: number; // +/- Oscillation amplitude in degrees
  currentSpeedKts: number; // Ocean current speed in knots (at race start)
  currentDirDeg: number; // Direction current flows TOWARD (set) in degrees [0, 360)
  waveHeightM: number | null; // Significant wave height in meters
  raceStartHourFloat?: number;
  hourlyMarine?: HourlyMarineSample[];
  tideHeightM?: number | null;
  tideState?: TideState;
  currentSource?: CurrentSource;
}

export interface VenueConfig {
  name: string;
  originLat: number;
  originLon: number;
  date: string; // YYYY-MM-DD
  hour: number; // 0..23
  minute: number; // 0..59
}

export interface ShippingZoneGeo {
  id: string;
  label: string;
  kind: 'polygon' | 'polyline';
  points: { lat: number; lon: number }[];
}

export interface Point2D {
  x: number; // East (+m)
  y: number; // North (+m)
}

export interface CourseConfig {
  format: CourseFormat;
  axisDeg: number; // Course upwind axis in degrees True
  beatLength: number; // Distance from start center to Mark 1 (m)
  lineLength: number; // Start line length (m)
  startBiasDeg: number; // -10 (Pin favored) to +10 (Boat favored)
  autoScaleToWind: boolean;
  targetDurationMinutes: TargetRaceDuration;
  simEndTime: number; // Race duration in seconds
  pinEnd: Point2D;
  rcBoat: Point2D;
  mark1: Point2D;
  offsetMark: Point2D | null;
  mark2: Point2D | null; // Trapezoid reaching mark
  wingMark: Point2D | null; // Triangle wing/gybe mark
  gateLeft: Point2D | null;
  gateRight: Point2D | null;
  innerGateLeft?: Point2D | null; // Inner Trapezoid Gate 4s (port side of inner beat)
  innerGateRight?: Point2D | null; // Inner Trapezoid Gate 4p (starboard side of inner beat)
  finishPin: Point2D; // Secondary finish mark (Finish line is finishA <-> finishB)
  finishA: Point2D;
  finishB: Point2D;
  finishDir: FinishDirection;
  markZoneRadius: number;
  startCenterLocal: Point2D;
  steps: CourseStep[];
  originLat?: number;
  originLon?: number;
  minShoreDistMeters?: number | null;
  minTssDistMeters?: number | null;
  outsideTss?: boolean;
  inSanPedroRacingArea?: boolean;
  sanPedroAreaNumber?: SanPedroActiveArea | null;
  inSf2ACircle?: boolean;
  inIracemaCircle?: boolean;
  inVilamouraCircle?: boolean;
  vilamouraArea?: VilamouraAreaMode | null;
  insideRacingAreaBox?: boolean;
  shoreNudgedMeters?: number;
  shoreChecking?: boolean;
}

export interface BoatState {
  id: string;
  sailNumber: string;
  x: number;
  y: number;
  hdg: number; // Heading degrees [0, 360)
  cog?: number; // Course over ground degrees [0, 360)
  speed: number; // Speed over ground (SOG) in knots
  waterSpeed?: number; // Speed through water (BSP) in knots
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
  currentArrows: boolean;
  currentPhysics: boolean;
  dirtyAirCones: boolean;
  laylinesAndLadder: boolean;
  leaderLine: boolean;
  shippingLanes: boolean;
  racingArea: boolean;
  mapLayer: boolean;
  depthLayer: boolean;
}

export interface HudTelemetry {
  raceTime: number;
  sog: number;
  bsp: number;
  hdg: number;
  cog: number;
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
  currentSpeedKts: number;
  currentDirDeg: number;
  tideHeightM: number | null;
  tideState: TideState;
  currentSource: CurrentSource;
  currentPhysicsEnabled: boolean;
  currentScaleFactor?: number;
  currentBasinNote?: string | null;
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
