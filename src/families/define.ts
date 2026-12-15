import type { z } from 'zod';

/**
 * - event: something happened; users may bind to it (Mensadux bindings).
 * - command: something to do; goes straight to a handler and always answers
 *   with a result carrying the same requestId. Bindings can never swallow it.
 * - result: the answer to a command.
 * - control: connection housekeeping (hello, state.request, screen roles).
 */
export type MessageKind = 'event' | 'command' | 'result' | 'control';

export interface MessageDef<S extends z.ZodType = z.ZodType> {
  family: string;
  kind: MessageKind;
  schema: S;
  /** The result type this command is answered with; defaults to command.result. */
  resultType?: string;
  /** PROVISIONAL: comes from R7 or another proposal not yet agreed by every side. */
  provisional?: boolean;
  /** Sent on an unreliable, unordered channel; stale copies are dropped. */
  lossy?: boolean;
  /** Never logged or cached past the request (private frames, seat-private data). */
  privateData?: boolean;
  note?: string;
}

export function defs<T extends Record<string, Omit<MessageDef, 'family'>>>(
  family: string,
  entries: T,
): { [K in keyof T]: T[K] & { family: string } } {
  const out: Record<string, MessageDef> = {};
  for (const [type, d] of Object.entries(entries)) out[type] = { ...d, family };
  return out as { [K in keyof T]: T[K] & { family: string } };
}
