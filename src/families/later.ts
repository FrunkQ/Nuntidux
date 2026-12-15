import { z } from 'zod';
import { AudienceSchema, SeatId } from './common.js';
import { defs } from './define.js';

/** Later chains (5a to 5c). Shapes are sketches, agreed in principle only. */
export const capture = defs('capture', {
  'capture.state': {
    kind: 'event',
    note: 'Recording needs everyone\'s agreement; default off.',
    schema: z.object({ on: z.boolean(), agreed: z.array(z.string()).default([]) }),
  },
  'capture.segment': {
    kind: 'event',
    privateData: true,
    schema: z.object({ speaker: z.string().optional(), text: z.string(), ts: z.number() }),
  },
  'capture.forget': { kind: 'command', schema: z.object({ fromTs: z.number(), toTs: z.number() }) },
});

export const notes = defs('notes', {
  'notes.update': {
    kind: 'event',
    schema: z.object({ audience: z.enum(['gm', 'seat', 'group']), seat: SeatId.optional(), text: z.string() }),
  },
});

export const pointer = defs('pointer', {
  'pointer.move': {
    kind: 'event',
    lossy: true,
    note: 'Unreliable, unordered channel; drop anything older than the newest seen (LatestOnly).',
    schema: z.object({ seat: SeatId, x: z.number(), y: z.number(), seq: z.number().int().nonnegative() }),
  },
});

export { AudienceSchema };
