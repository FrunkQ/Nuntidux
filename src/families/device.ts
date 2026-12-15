import { z } from 'zod';
import { defs } from './define.js';

/**
 * Generic devices (lights, audio, the card handler, later robots). Card-handler
 * specific parameters are parked: `params` stays open.
 *
 * Rules: devices decide nothing; what a device reports becomes the record; a
 * mismatch pauses the game and the table asks the players; moving hardware
 * never moves while a camera sees hands in its area.
 */
export const device = defs('device', {
  'device.capabilities': {
    kind: 'event',
    schema: z.object({
      devices: z.array(
        z.object({
          id: z.string(),
          node: z.string().optional(),
          /** Open list, for example deal, collect, shuffle, flip, move, point, light, sound. */
          capabilities: z.array(z.string()),
          stub: z.boolean().optional(),
        }),
      ),
    }),
  },
  'device.command': {
    kind: 'command',
    resultType: 'device.result',
    schema: z.object({ device: z.string().optional(), capability: z.string(), params: z.record(z.string(), z.unknown()).default({}) }),
  },
  'device.result': {
    kind: 'result',
    schema: z.object({
      ok: z.boolean(),
      reported: z.record(z.string(), z.unknown()).optional(),
      error: z.string().optional(),
    }),
  },
  'device.stop': {
    kind: 'command',
    note: 'Either direction. Stops all moving hardware now; skips any queue.',
    schema: z.object({ device: z.string().optional() }),
  },
});
