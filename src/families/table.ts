import { z } from 'zod';
import { EdgePieceSchema } from '../geometry.js';
import { Colour, SeatId } from './common.js';
import { defs } from './define.js';

/**
 * Table inputs (Mensadux to Ludidux, dice also from phones and the GM's app)
 * and the layout and seat handshake.
 */
export const TableLayoutSchema = z.object({
  perimeterMm: z.number().positive(),
  plane: z.object({
    widthMm: z.number().positive(),
    heightMm: z.number().positive(),
    /** Data form of edgeToPlane; see geometry.edgeToPlane. */
    edgeToPlane: z.array(EdgePieceSchema),
  }),
  seats: z.array(
    z.object({ id: SeatId, name: z.string(), fromMm: z.number(), toMm: z.number(), colour: Colour }),
  ),
  turnDirection: z.enum(['clockwise', 'anticlockwise']),
  /** Dice paired to the table (Pi). Owner is a table seat id or "gm". Phone and GM-PC dice are assigned in those apps. */
  dice: z.array(z.object({ device: z.string(), owner: z.string() })).default([]),
});
export type TableLayout = z.infer<typeof TableLayoutSchema>;

export const DiceRollSchema = z.object({
  seat: z.string(),
  dice: z.array(z.object({ die: z.string(), value: z.number().int() })).min(1),
  /** Pixels die id (or a stub id). */
  device: z.string(),
});

export const table = defs('table', {
  'table.command': {
    kind: 'event',
    schema: z.object({ seat: SeatId, cmd: z.enum(['endTurn', 'pass', 'undo', 'pause', 'confirm']) }),
  },
  'table.load': { kind: 'event', note: 'For example an RFID card loading a rule pack.', schema: z.object({ rulePack: z.string() }) },
  'dice.roll': {
    kind: 'event',
    note: 'Senders: Mensadux, the GM app, or a player phone; envelope source names which. A physical roll is game input, checked against the die owner.',
    schema: DiceRollSchema,
  },
  'seat.located': { kind: 'event', schema: z.object({ seat: SeatId, fromMm: z.number(), toMm: z.number() }) },
  'table.layout': { kind: 'event', note: 'Sent on hello and whenever it changes.', schema: TableLayoutSchema },
  'seat.map': {
    kind: 'event',
    note: 'At game start, confirmed by players. Afterwards every seat in either direction is the Ludidux seat.',
    schema: z.object({
      pairs: z.array(z.object({ ludiduxSeat: SeatId, tableSeat: SeatId })),
      confirmed: z.boolean().default(false),
    }),
  },
});
