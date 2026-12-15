import type { z } from 'zod';
import { EnvelopeSchema, type Envelope } from './envelope.js';
import { catalogue, definition, type MessageDef, type MessageType } from './families/index.js';

/** The data a message type carries after parsing (defaults filled in). */
export type DataOf<T extends MessageType> = z.output<(typeof catalogue)[T]['schema']>;
/** The data a sender may give (defaults optional). */
export type InputOf<T extends MessageType> = z.input<(typeof catalogue)[T]['schema']>;

export type Message<T extends MessageType = MessageType> = Envelope<T, DataOf<T>>;

export type ParseResult =
  | { status: 'ok'; message: Message; def: MessageDef }
  /** Unknown types are ignored, never errors (contract 3.6). */
  | { status: 'ignored'; envelope: Envelope; reason: 'unknown-type' }
  | { status: 'invalid'; error: string; envelope?: Envelope };

/** Validate an incoming value: envelope first, then the payload for known types. */
export function parseMessage(raw: unknown): ParseResult {
  const env = EnvelopeSchema.safeParse(raw);
  if (!env.success) return { status: 'invalid', error: `bad envelope: ${env.error.message}` };
  const envelope = env.data as Envelope;
  const def = definition(envelope.type);
  if (!def) return { status: 'ignored', envelope, reason: 'unknown-type' };
  const data = def.schema.safeParse(envelope.data);
  if (!data.success) return { status: 'invalid', error: `bad ${envelope.type}: ${data.error.message}`, envelope };
  if (def.kind === 'command' && !envelope.requestId) {
    return { status: 'invalid', error: `${envelope.type} is a command and needs requestId`, envelope };
  }
  return { status: 'ok', message: { ...envelope, data: data.data } as Message, def };
}

/** Validate outgoing data before sending; throws on a mistake in our own code. */
export function checkData<T extends MessageType>(type: T, data: InputOf<T>): DataOf<T> {
  const def = definition(type);
  if (!def) throw new Error(`unknown message type ${type}`);
  return def.schema.parse(data) as DataOf<T>;
}

export function isType<T extends MessageType>(m: Message, type: T): m is Message<T> {
  return m.type === type;
}
