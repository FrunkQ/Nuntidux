import { z } from 'zod';

/**
 * Every message crossing apps travels in this envelope (contract section 0.2,
 * plus `seq` from round 2).
 *
 * - `id`: unique per message (uuid).
 * - `type`: dotted name such as `ludidux.turn`, or a Mappadux screen name
 *   such as `projector_hello`, kept as it is.
 * - `source`: the sending app (`ludidux`, `mensadux`, `mappadux`, ...).
 * - `data`: the payload. `seat` lives here, never at the top level.
 * - `ts`: the sender's clock in ms. Advisory only: nothing orders events
 *   across machines by it.
 * - `seq`: goes up by one per message from this sender on this connection,
 *   restarting at 1 for each `hello.epoch`. Used only to spot gaps.
 * - `requestId`: set on a command, echoed on its result.
 */
export const EnvelopeSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  source: z.string().min(1),
  data: z.unknown(),
  ts: z.number(),
  seq: z.number().int().positive(),
  requestId: z.string().min(1).optional(),
});

export interface Envelope<T extends string = string, D = unknown> {
  id: string;
  type: T;
  source: string;
  data: D;
  ts: number;
  seq: number;
  requestId?: string;
}

/** The generic answer every command gets (contract 0.2: `{requestId, ok, error?}`). */
export const CommandResultSchema = z.object({
  ok: z.boolean(),
  error: z.string().optional(),
});
export type CommandResult = z.infer<typeof CommandResultSchema>;

export const COMMAND_RESULT = 'command.result';

export function newId(): string {
  return globalThis.crypto.randomUUID();
}

/** Stamps outgoing messages with id, seq and ts for one sender on one connection. */
export class Sender {
  private seq = 0;
  readonly epoch: string;

  constructor(readonly source: string, epoch: string = newId(), private now: () => number = Date.now) {
    this.epoch = epoch;
  }

  /** The seq the next message will carry. */
  get nextSeq(): number {
    return this.seq + 1;
  }

  make<T extends string, D>(type: T, data: D, requestId?: string): Envelope<T, D> {
    this.seq += 1;
    const env: Envelope<T, D> = { id: newId(), type, source: this.source, data, ts: this.now(), seq: this.seq };
    if (requestId !== undefined) env.requestId = requestId;
    return env;
  }

  /** A command: gets a fresh requestId unless one is given. */
  command<T extends string, D>(type: T, data: D, requestId: string = newId()): Envelope<T, D> {
    return this.make(type, data, requestId);
  }

  /** The answer to a command, echoing its requestId. */
  result(to: Pick<Envelope, 'requestId'>, ok: boolean, error?: string): Envelope<typeof COMMAND_RESULT, CommandResult> {
    if (!to.requestId) throw new Error('cannot answer a message without requestId');
    const data: CommandResult = error === undefined ? { ok } : { ok, error };
    return this.make(COMMAND_RESULT, data, to.requestId);
  }
}
