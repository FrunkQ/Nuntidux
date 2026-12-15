import { z } from 'zod';
import { HomographySchema, PlaneRectSchema } from '../geometry.js';
import { defs } from './define.js';

/**
 * Screens (round 3). Any window on any client can be a screen; local and
 * remote are handled the same, only the transport differs. Screens are
 * public: they never receive seat-private information.
 *
 * The messages Mappadux already sends keep their names and fields exactly
 * (underscore names, `clientId`/`targetId`), and are wrapped in the envelope
 * when they cross apps. In Nuntidux, a screen's `clientId` is its screenId.
 */

/** A screen that shows on the table (down projector, built-in display). */
export const SurfaceSchema = z.object({
  /** Plane mm area this screen can draw on, if known. */
  area: PlaneRectSchema.optional(),
  /**
   * Warp from plane mm to this window's CSS pixels (offset, rotation, keystone).
   * Owned by the surface: Mensadux stores it on the Pi keyed by screenId and
   * may send it via screen.calibration instead.
   */
  warp: HomographySchema.optional(),
});
export type Surface = z.infer<typeof SurfaceSchema>;

export const ProjectorHelloSchema = z.object({
  clientId: z.string().min(1),
  setupName: z.string(),
  pixelsPerSquare: z.number(),
  canvasWidth: z.number(),
  canvasHeight: z.number(),
  /** Added for the suite (round 3): present when the screen shows on the table. */
  surface: SurfaceSchema.optional(),
  /** PROVISIONAL (R7): the node this window belongs to, so screens group by node. */
  nodeId: z.string().optional(),
});
export type ProjectorHello = z.infer<typeof ProjectorHelloSchema>;

export const screen = defs('screen', {
  // --- Mappadux names, kept as they are ---
  projector_hello: { kind: 'control', note: 'Screen to host, on connect and on resize.', schema: ProjectorHelloSchema },
  projector_bye: { kind: 'control', schema: z.object({ clientId: z.string() }) },
  projector_role: {
    kind: 'control',
    note: 'Host to screens; screens ignore it unless targetId is their clientId.',
    schema: z.object({
      targetId: z.string(),
      role: z.enum(['primary', 'monitor']),
      monitorIndex: z.number().int().optional(),
      primaryViewNW: z.number().optional(),
      primaryViewNH: z.number().optional(),
      primaryAspect: z.number().optional(),
    }),
  },
  projector_shutdown: { kind: 'control', schema: z.object({ targetId: z.string() }) },
  view_placeholder: {
    kind: 'control',
    schema: z.object({ target: z.enum(['player', 'projector']), show: z.boolean(), message: z.string() }),
  },
  starmap_show: {
    kind: 'control',
    note: 'Mappadux legacy form of view_show (frames the SSE player view). New senders use view_show.',
    schema: z.object({
      payload: z.object({ origin: z.string(), sessionId: z.string(), presetId: z.string(), backgroundColor: z.string().optional() }),
    }),
  },

  // --- New for the suite ---
  view_show: {
    kind: 'control',
    note: 'Generalised "show another app\'s view". Names an allowlist entry, never a URL: a screen only frames allowlisted addresses.',
    schema: z.object({
      targetId: z.string().optional(),
      payload: z.object({
        viewId: z.string(),
        sessionId: z.string().optional(),
        presetId: z.string().optional(),
        backgroundColor: z.string().optional(),
      }),
    }),
  },
  'screen.slot.request': {
    kind: 'command',
    note: 'An app asks to hold a screen\'s base slot. Without screenId: every screen with a table surface.',
    schema: z.object({ app: z.string(), viewId: z.string(), screenId: z.string().optional() }),
  },
  'screen.slot.release': {
    kind: 'command',
    schema: z.object({ app: z.string(), screenId: z.string().optional() }),
  },
  'screen.slots': {
    kind: 'event',
    note: 'Host to everyone: who holds each screen\'s base slot (null = black).',
    schema: z.object({
      screens: z.array(
        z.object({
          screenId: z.string(),
          nodeId: z.string().optional(),
          table: z.boolean(),
          holder: z.string().nullable(),
          viewId: z.string().nullable(),
        }),
      ),
    }),
  },
  'screen.calibration': {
    kind: 'event',
    provisional: true,
    note: 'Mensadux to host: the stored warp for a screen\'s surface.',
    schema: z.object({ screenId: z.string(), warp: HomographySchema, area: PlaneRectSchema.optional() }),
  },
  'table.mode': {
    kind: 'event',
    provisional: true,
    note: 'Table mode (Mensadux): picks each screen\'s default base slot holder.',
    schema: z.object({ mode: z.string() }),
  },
});
