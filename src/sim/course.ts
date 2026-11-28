import { BoatState, CourseConfig, Point2D, WindState } from '../types/regatta';
import { degToRad, dist2D } from './math';

export const COURSE: CourseConfig = {
  pinEnd: { x: -95, y: 0 },
  rcBoat: { x: 95, y: 0 },
  mark1: { x: 0, y: 470 },
  offsetMark: { x: -58, y: 462 },
  gateLeft: { x: -34, y: 48 },
  gateRight: { x: 34, y: 48 },
  finishPin: { x: 64, y: 470 },
  markZoneRadius: 15, // Yellow drift/zone circle around marks/pin/RC boat
};

/**
 * Signed perpendicular distance to the start line (+ = behind line / pre-start side, - = OCS / course side)
 */
export function getDistanceToStartLine(x: number, y: number, course: CourseConfig = COURSE): number {
  const ax = course.pinEnd.x;
  const ay = course.pinEnd.y;
  const bx = course.rcBoat.x;
  const by = course.rcBoat.y;
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  if (len === 0) return -y;

  // Normal pointing toward pre-start side (-y when pin is left and RC is right)
  // Cross product (b-a) x (p-a): when p is at (0, -20), (190,0) x (95,-20) = -3800
  // So -cross / len gives +20 when behind line (y < 0) and -20 when ahead of line (y > 0)
  const cross = dx * (y - ay) - dy * (x - ax);
  return -cross / len;
}

/**
 * Computes a monotonic course progress score for ranking all 26 boats accurately.
 * Aligns upwind/downwind progress with the wind-axis ladder so #1 matches the lead boat on the ladder.
 */
export function getBoatCourseScore(boat: BoatState, wind: WindState, course: CourseConfig = COURSE): number {
  if (boat.leg === 5) {
    // Finished: earlier finish time ranks higher
    return 100000 - (boat.finishedAt ?? 9999);
  }

  // Wind unit vector pointing UPWIND (into the wind)
  const twdRad = degToRad(wind.twd);
  const wx = Math.sin(twdRad);
  const wy = Math.cos(twdRad);

  if (boat.leg === 0) {
    // Pre-start or unstarted
    const dtl = getDistanceToStartLine(boat.x, boat.y, course);
    if (boat.isOcs) {
      // OCS penalty ranks behind clean starters
      return -2000 - Math.abs(dtl);
    }
    return -dtl;
  }

  if (boat.leg === 1) {
    // Upwind 1 to Mark 1
    const windProj = boat.x * wx + boat.y * wy;
    const distM1 = dist2D(boat.x, boat.y, course.mark1.x, course.mark1.y);
    return 1000 + windProj * 0.72 + (520 - distM1) * 0.28;
  }

  if (boat.leg === 2) {
    // Offset leg from Mark 1 to Offset Mark
    const distOff = dist2D(boat.x, boat.y, course.offsetMark.x, course.offsetMark.y);
    return 2200 + (100 - distOff);
  }

  if (boat.leg === 3) {
    // Downwind leg from Offset Mark to Leeward Gate
    const gateTarget: Point2D =
      boat.gateChoice === 'L' ? course.gateLeft : course.gateRight;
    const distGate = dist2D(boat.x, boat.y, gateTarget.x, gateTarget.y);
    const windDownProj = -(boat.x * wx + boat.y * wy);
    return 3000 + (480 + windDownProj) * 0.72 + (500 - distGate) * 0.28;
  }

  // Leg 4: Upwind 2 to Mark 1 Finish
  const windProj = boat.x * wx + boat.y * wy;
  const finishCenterX = (course.mark1.x + course.finishPin.x) * 0.5;
  const finishCenterY = (course.mark1.y + course.finishPin.y) * 0.5;
  const distFinish = dist2D(boat.x, boat.y, finishCenterX, finishCenterY);
  return 5000 + windProj * 0.72 + (520 - distFinish) * 0.28;
}

/**
 * Checks whether a boat crossed the Mark 1 finish line from below (south -> north)
 * between Mark 1 and Finish Pin.
 */
export function hasCrossedFinishLine(
  prevX: number,
  prevY: number,
  nextX: number,
  nextY: number,
  course: CourseConfig = COURSE
): boolean {
  const fy = course.mark1.y;
  if (prevY < fy && nextY >= fy) {
    const t = (fy - prevY) / (nextY - prevY);
    const crossX = prevX + (nextX - prevX) * t;
    const minX = Math.min(course.mark1.x, course.finishPin.x) - 4;
    const maxX = Math.max(course.mark1.x, course.finishPin.x) + 4;
    return crossX >= minX && crossX <= maxX;
  }
  return false;
}
