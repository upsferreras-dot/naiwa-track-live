import { Vector3 } from 'three';

/**
 * Shared oval athletics track geometry & math helpers.
 *
 * Coordinate convention (right-handed, Y-up):
 * - Track surface sits strictly at Y = 0.0 (runners and eggs rest flush on Y = 0).
 * - Oval center is at (0, 0, 0), oriented counter-clockwise (CCW viewed from +Y):
 *   * Straight 1 (Hero Straight, left side at x = -R): runs z = -12 -> +12, tangent = (0, 0, +1).
 *     The camera sits ahead on +Z looking back toward -Z so oncoming runners show their faces
 *     with the red-brick teaching building rising behind the North curve.
 *   * Curve 1 (South Curve, center (0, 0, +12)): angle pi -> 0 (passes through +Z apex).
 *   * Straight 2 (Back Straight, right side at x = +R): runs z = +12 -> -12, tangent = (0, 0, -1).
 *   * Curve 2 (North Curve, center (0, 0, -12)): angle 0 -> -pi (passes through -Z apex).
 *
 * Progress in [0, 1) is parameterized by the midline radius (TRACK_MID_RADIUS) so all 6 lanes
 * stay aligned side-by-side on straights and radially abreast around curves with C1 continuity.
 */

export const LANE_COUNT = 6;
export const LANE_WIDTH = 1.1;
export const TRACK_WIDTH = LANE_COUNT * LANE_WIDTH; // 6.6 m
export const TRACK_INNER_RADIUS = 12.0;
export const TRACK_OUTER_RADIUS = TRACK_INNER_RADIUS + TRACK_WIDTH; // 18.6 m
export const TRACK_MID_RADIUS = TRACK_INNER_RADIUS + TRACK_WIDTH * 0.5; // 15.3 m
export const TRACK_STRAIGHT_LEN = 24.0;
export const TRACK_HALF_STRAIGHT = TRACK_STRAIGHT_LEN * 0.5; // 12.0 m

const CURVE_MID_LEN = Math.PI * TRACK_MID_RADIUS;
export const TRACK_PERIMETER = TRACK_STRAIGHT_LEN * 2 + CURVE_MID_LEN * 2;

export const TRACK_SEGMENTS = {
  s1End: TRACK_STRAIGHT_LEN / TRACK_PERIMETER,
  c1End: (TRACK_STRAIGHT_LEN + CURVE_MID_LEN) / TRACK_PERIMETER,
  s2End: (TRACK_STRAIGHT_LEN * 2 + CURVE_MID_LEN) / TRACK_PERIMETER,
  heroMidProgress: (TRACK_STRAIGHT_LEN * 0.5) / TRACK_PERIMETER,
} as const;

export const TRACK_SURFACE_Y = 0;

/**
 * Wrap any progress number into [0, 1).
 */
export function normalizeProgress(progress: number): number {
  const wrapped = progress % 1;
  return wrapped < 0 ? wrapped + 1 : wrapped;
}

/**
 * Convert a lane index (0 = inner lane .. 5 = outer lane) into radial distance from the oval spine.
 * Allows fractional offsets down to -0.5 (inner edge) and up to LANE_COUNT - 0.5 (outer edge).
 */
export function laneToRadius(lane: number): number {
  const clamped = Math.max(-0.5, Math.min(LANE_COUNT - 0.5, lane));
  return TRACK_INNER_RADIUS + (clamped + 0.5) * LANE_WIDTH;
}

/**
 * Compute world-space point on the track surface (Y = 0) for normalized progress and lane index.
 */
export function getTrackPoint(progress: number, lane: number, out = new Vector3()): Vector3 {
  const u = normalizeProgress(progress);
  const r = laneToRadius(lane);
  const s = u * TRACK_PERIMETER;

  if (s < TRACK_STRAIGHT_LEN) {
    // Straight 1 (Hero Straight): x = -r, z goes -12 -> +12
    const z = -TRACK_HALF_STRAIGHT + s;
    return out.set(-r, TRACK_SURFACE_Y, z);
  }

  const s1 = s - TRACK_STRAIGHT_LEN;
  if (s1 < CURVE_MID_LEN) {
    // Curve 1 (South Curve): center (0, 0, +12), theta goes pi -> 0
    const t = s1 / CURVE_MID_LEN;
    const theta = Math.PI * (1 - t);
    return out.set(Math.cos(theta) * r, TRACK_SURFACE_Y, TRACK_HALF_STRAIGHT + Math.sin(theta) * r);
  }

  const s2 = s1 - CURVE_MID_LEN;
  if (s2 < TRACK_STRAIGHT_LEN) {
    // Straight 2 (Back Straight): x = +r, z goes +12 -> -12
    const z = TRACK_HALF_STRAIGHT - s2;
    return out.set(r, TRACK_SURFACE_Y, z);
  }

  // Curve 2 (North Curve): center (0, 0, -12), theta goes 0 -> -pi
  const s3 = s2 - TRACK_STRAIGHT_LEN;
  const t = Math.min(1, s3 / CURVE_MID_LEN);
  const theta = -Math.PI * t;
  return out.set(Math.cos(theta) * r, TRACK_SURFACE_Y, -TRACK_HALF_STRAIGHT + Math.sin(theta) * r);
}

/**
 * Compute unit forward tangent (+running direction) at normalized progress and lane.
 */
export function getTrackTangent(progress: number, _lane: number, out = new Vector3()): Vector3 {
  const u = normalizeProgress(progress);
  const s = u * TRACK_PERIMETER;

  if (s < TRACK_STRAIGHT_LEN) {
    return out.set(0, 0, 1);
  }

  const s1 = s - TRACK_STRAIGHT_LEN;
  if (s1 < CURVE_MID_LEN) {
    const t = s1 / CURVE_MID_LEN;
    const theta = Math.PI * (1 - t);
    return out.set(Math.sin(theta), 0, -Math.cos(theta)).normalize();
  }

  const s2 = s1 - CURVE_MID_LEN;
  if (s2 < TRACK_STRAIGHT_LEN) {
    return out.set(0, 0, -1);
  }

  const s3 = s2 - TRACK_STRAIGHT_LEN;
  const t = Math.min(1, s3 / CURVE_MID_LEN);
  const theta = -Math.PI * t;
  return out.set(Math.sin(theta), 0, -Math.cos(theta)).normalize();
}

/**
 * Compute horizontal outward unit normal (pointing away from the infield toward outer fence).
 */
export function getTrackNormalOutward(progress: number, out = new Vector3()): Vector3 {
  const u = normalizeProgress(progress);
  const s = u * TRACK_PERIMETER;

  if (s < TRACK_STRAIGHT_LEN) {
    return out.set(-1, 0, 0);
  }

  const s1 = s - TRACK_STRAIGHT_LEN;
  if (s1 < CURVE_MID_LEN) {
    const t = s1 / CURVE_MID_LEN;
    const theta = Math.PI * (1 - t);
    return out.set(Math.cos(theta), 0, Math.sin(theta)).normalize();
  }

  const s2 = s1 - CURVE_MID_LEN;
  if (s2 < TRACK_STRAIGHT_LEN) {
    return out.set(1, 0, 0);
  }

  const s3 = s2 - TRACK_STRAIGHT_LEN;
  const t = Math.min(1, s3 / CURVE_MID_LEN);
  const theta = -Math.PI * t;
  return out.set(Math.cos(theta), 0, Math.sin(theta)).normalize();
}

/**
 * Project an arbitrary world point onto the oval stadium spine and return normalized progress.
 */
export function getTrackProgressNearPoint(point: Vector3): number {
  const x = point.x;
  const z = point.z;

  if (z > TRACK_HALF_STRAIGHT) {
    const dz = z - TRACK_HALF_STRAIGHT;
    // atan2 in [0, pi] for dz >= 0; clamp handles edge symmetry cleanly.
    const theta = Math.atan2(dz, x);
    const t = 1 - Math.max(0, Math.min(Math.PI, theta)) / Math.PI;
    return (TRACK_STRAIGHT_LEN + t * CURVE_MID_LEN) / TRACK_PERIMETER;
  }

  if (z < -TRACK_HALF_STRAIGHT) {
    const dz = z + TRACK_HALF_STRAIGHT;
    // atan2 in [-pi, 0] for dz < 0
    const theta = Math.atan2(dz, x);
    const t = Math.max(0, Math.min(Math.PI, -theta)) / Math.PI;
    return (TRACK_STRAIGHT_LEN * 2 + CURVE_MID_LEN + t * CURVE_MID_LEN) / TRACK_PERIMETER;
  }

  if (x <= 0) {
    const s = z + TRACK_HALF_STRAIGHT;
    return Math.max(0, Math.min(TRACK_STRAIGHT_LEN, s)) / TRACK_PERIMETER;
  }

  const s = TRACK_HALF_STRAIGHT - z;
  return (TRACK_STRAIGHT_LEN + CURVE_MID_LEN + Math.max(0, Math.min(TRACK_STRAIGHT_LEN, s))) / TRACK_PERIMETER;
}

/**
 * Return the unit running tangent (+direction) closest to an arbitrary world point.
 */
export function getTrackTangentNearPoint(point: Vector3, out = new Vector3()): Vector3 {
  return getTrackTangent(getTrackProgressNearPoint(point), 2.5, out);
}

/**
 * Distance from the oval centerline segment (0,0,-12)..(0,0,+12) in XZ.
 */
export function getDistanceFromOvalSpine(x: number, z: number): number {
  const clampedZ = Math.max(-TRACK_HALF_STRAIGHT, Math.min(TRACK_HALF_STRAIGHT, z));
  const dz = z - clampedZ;
  return Math.hypot(x, dz);
}

/**
 * Test whether (x, z) lies inside the red rubber track surface (optionally inset by margin).
 */
export function isPointOnTrack(x: number, z: number, margin = 0): boolean {
  const dist = getDistanceFromOvalSpine(x, z);
  return dist >= TRACK_INNER_RADIUS + margin && dist <= TRACK_OUTER_RADIUS - margin;
}

/**
 * Create a closed rounded-stadium-spine sample array of 2D XZ points at the given radial offset.
 */
export function sampleOvalLoop(radius: number, straightSteps = 8, curveSteps = 32): Array<[number, number]> {
  const pts: Array<[number, number]> = [];

  // Straight 1: x = -r, z: -12 -> +12
  for (let i = 0; i < straightSteps; i++) {
    const t = i / straightSteps;
    pts.push([-radius, -TRACK_HALF_STRAIGHT + t * TRACK_STRAIGHT_LEN]);
  }
  // Curve 1: center (0, +12), theta: pi -> 0
  for (let i = 0; i < curveSteps; i++) {
    const t = i / curveSteps;
    const theta = Math.PI * (1 - t);
    pts.push([Math.cos(theta) * radius, TRACK_HALF_STRAIGHT + Math.sin(theta) * radius]);
  }
  // Straight 2: x = +r, z: +12 -> -12
  for (let i = 0; i < straightSteps; i++) {
    const t = i / straightSteps;
    pts.push([radius, TRACK_HALF_STRAIGHT - t * TRACK_STRAIGHT_LEN]);
  }
  // Curve 2: center (0, -12), theta: 0 -> -pi
  for (let i = 0; i < curveSteps; i++) {
    const t = i / curveSteps;
    const theta = -Math.PI * t;
    pts.push([Math.cos(theta) * radius, -TRACK_HALF_STRAIGHT + Math.sin(theta) * radius]);
  }

  return pts;
}
