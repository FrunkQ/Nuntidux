import { z } from 'zod';
import { Colour, SeatId } from './common.js';
import { defs } from './define.js';

/**
 * Game events, Ludidux (or the companion kit on the Pi) to anyone.
 * Public information only; bindable. Seat ids are Ludidux seats once
 * seat.map has run.
 */
export const LudiduxSessionSchema = z.object({
  /** Same across restarts of the same game; Mensadux keys pause/reconnect on it. */
  gameId: z.string().min(1),
  rulePack: z.string().min(1),
  rulePackVersion: z.string().min(1),
  seats: z.array(z.object({ seat: SeatId, name: z.string(), colour: Colour })),
  /** True when the game holds no hidden information; only then may the table "continue on the table". */
  companionGrade: z.boolean(),
  /** Set when Ludidux resumed from the table's public state ("resumed from table" marker). */
  resumedFromTable: z.boolean().optional(),
});

export const game = defs('game', {
  'ludidux.session': { kind: 'event', schema: LudiduxSessionSchema },
  'ludidux.turn': {
    kind: 'event',
    schema: z.object({ seat: SeatId, round: z.number().int().nonnegative(), phase: z.string().optional() }),
  },
  'ludidux.waiting': {
    kind: 'event',
    note: 'Simultaneous play: who has not answered yet.',
    schema: z.object({ seats: z.array(SeatId) }),
  },
  'ludidux.phase': { kind: 'event', schema: z.object({ name: z.string(), round: z.number().int().nonnegative() }) },
  'ludidux.score': {
    kind: 'event',
    schema: z.object({ scores: z.array(z.object({ seat: SeatId, score: z.number() })) }),
  },
  'ludidux.timer': {
    kind: 'event',
    schema: z.object({ seat: SeatId, remainingMs: z.number().nonnegative(), totalMs: z.number().positive() }),
  },
  'ludidux.alert': {
    kind: 'event',
    note: 'Soft enforcement: highlight rule breaks, do not block them.',
    schema: z.object({ seat: SeatId.optional(), level: z.enum(['info', 'warn']), text: z.string() }),
  },
  'ludidux.gameover': {
    kind: 'event',
    schema: z.object({ ranking: z.array(z.object({ seat: SeatId, score: z.number() })) }),
  },
  'scene.change': {
    kind: 'event',
    note: 'From Mappadux, Ovid or Ludidux phases. Later chain (5c).',
    schema: z.object({ sceneId: z.string(), mood: z.string().optional(), tags: z.array(z.string()).default([]) }),
  },
});
