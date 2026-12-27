import type { ISceneController } from '../contracts/index.js';
import { SceneController, type SceneControllerOptions } from './SceneController.js';

export { SceneController, type SceneControllerOptions };

export {
  LANE_COUNT,
  LANE_WIDTH,
  TRACK_HALF_STRAIGHT,
  TRACK_INNER_RADIUS,
  TRACK_MID_RADIUS,
  TRACK_OUTER_RADIUS,
  TRACK_PERIMETER,
  TRACK_SEGMENTS,
  TRACK_STRAIGHT_LEN,
  TRACK_SURFACE_Y,
  TRACK_WIDTH,
  getDistanceFromOvalSpine,
  getTrackNormalOutward,
  getTrackPoint,
  getTrackProgressNearPoint,
  getTrackTangent,
  getTrackTangentNearPoint,
  isPointOnTrack,
  laneToRadius,
  normalizeProgress,
  sampleOvalLoop,
} from './trackMath.js';

export function createSceneController(
  container: HTMLElement,
  initial?: SceneControllerOptions,
): ISceneController {
  return new SceneController(container, initial);
}
