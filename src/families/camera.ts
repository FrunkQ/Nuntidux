import { z } from 'zod';
import { HomographySchema, PlanePolygonSchema, PlaneRectSchema } from '../geometry.js';
import { AudienceSchema } from './common.js';
import { defs } from './define.js';

/**
 * Cameras are always a list, never "the camera". Images travel by reference:
 * pixels go on their own data channel or an HTTP fetch, never on the bus.
 */
export const CameraSchema = z.object({
  id: z.string().min(1),
  /** The node (vision node, phone, PC) that runs this camera. Which node runs which camera is configuration. */
  node: z.string().optional(),
  /** PROVISIONAL (R7). */
  kind: z.enum(['overhead', 'closeup', 'private', 'remote']).optional(),
  /** PROVISIONAL (R7): what part of the plane it sees, in plane mm. */
  coverage: PlanePolygonSchema.optional(),
  /** PROVISIONAL (R7). */
  pxPerMm: z.number().positive().optional(),
  /** PROVISIONAL (R7). Private cameras are audience seat, with the seat named. */
  audience: AudienceSchema.optional(),
  seat: z.string().optional(),
  /** PROVISIONAL (R7): a close-up camera may serve one job only, for example "dice". */
  job: z.string().optional(),
});
export type Camera = z.infer<typeof CameraSchema>;

export const CameraSnapshotSchema = z.object({
  camera: z.string(),
  ts: z.number(),
  imageRef: z.string(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  mmPerPixel: z.number().positive(),
  planeRect: PlaneRectSchema,
  /** Confidence 0..1 that no hands are in view. */
  handsClear: z.number().min(0).max(1),
  /** A seat-private frame: only to the Ludidux host, never logged or cached past the request. */
  private: z.string().optional(),
});

export const camera = defs('camera', {
  'camera.list': { kind: 'event', schema: z.object({ cameras: z.array(CameraSchema) }) },
  'camera.request': {
    kind: 'command',
    schema: z.object({ camera: z.string(), region: PlaneRectSchema.optional() }),
  },
  'camera.snapshot': { kind: 'event', privateData: true, note: 'Private when `private` is set.', schema: CameraSnapshotSchema },
  'board.pose': {
    kind: 'event',
    note: 'Per camera (R7). Sent by Mensadux or computed by Ludidux.',
    schema: z.object({
      boardId: z.string(),
      camera: z.string().optional(),
      /** Board coordinates to plane mm. */
      transform: HomographySchema,
    }),
  },
});
