import type { Camera } from '../families/camera.js';
import { polygonContains, type PlanePoint } from '../geometry.js';

export interface CameraChoice {
  camera: Camera;
  /** Other cameras that also cover the point; overlap raises confidence. */
  alsoCovering: Camera[];
}

/**
 * PROVISIONAL (R7). Pick the best public overhead-style camera for a plane
 * point: covering it, with the most px/mm. Returns null when no camera covers
 * it: the region is unwatched, never guessed. Hands-clear and angle are judged
 * later, per snapshot, by the recogniser.
 */
export function bestCamera(cameras: readonly Camera[], p: PlanePoint, job?: string): CameraChoice | null {
  const covering = cameras.filter(
    (c) =>
      c.coverage !== undefined &&
      polygonContains(c.coverage, p) &&
      (c.audience ?? 'public') === 'public' &&
      (c.job === undefined || c.job === job),
  );
  if (covering.length === 0) return null;
  covering.sort((a, b) => (b.pxPerMm ?? 0) - (a.pxPerMm ?? 0));
  const [camera, ...alsoCovering] = covering as [Camera, ...Camera[]];
  return { camera, alsoCovering };
}

/** Which of the given points no camera covers (sample a board region's corners or grid). */
export function coverageGaps(cameras: readonly Camera[], points: readonly PlanePoint[], job?: string): PlanePoint[] {
  return points.filter((p) => bestCamera(cameras, p, job) === null);
}
