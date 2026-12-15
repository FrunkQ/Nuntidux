import { z } from 'zod';
import { checkCompatible, type Compatibility } from './version.js';

/**
 * Roles (contract 0.2 and round 3): `screen` replaced `projector`.
 * `gm` is the GM's own client in Mappadux, a private audience, never a public
 * screen (R4.1.3, R5).
 */
export const RoleSchema = z.enum(['host', 'table', 'player', 'gm', 'screen']);
export type Role = z.infer<typeof RoleSchema>;

/**
 * PROVISIONAL (R7, not yet answered by Mensadux): the kinds of endpoint a node
 * can offer. A node may offer any number of each.
 */
export const EndpointKindSchema = z.enum(['screen', 'camera', 'input', 'dice', 'rfid', 'audio', 'actuator']);
export type EndpointKind = z.infer<typeof EndpointKindSchema>;

/** PROVISIONAL (R7). Extra keys are allowed so each kind can say more about itself. */
export const EndpointSchema = z.looseObject({
  id: z.string().min(1),
  kind: EndpointKindSchema,
  name: z.string().optional(),
});
export type Endpoint = z.infer<typeof EndpointSchema>;

/**
 * `hello {app, role, protocolVersion, epoch, tableId?}` opens every connection,
 * both ways. `capabilities` lists the message types this side handles, so the
 * other side knows at once, for example, that a table has no camera.
 *
 * `nodeId` and `endpoints` are PROVISIONAL (R7). They are optional until
 * Mensadux answers.
 */
export const HelloSchema = z.object({
  app: z.string().min(1),
  role: RoleSchema,
  protocolVersion: z.string(),
  epoch: z.string().min(1),
  tableId: z.string().optional(),
  /** Ludidux seat id, for role `player`. */
  seat: z.string().optional(),
  capabilities: z.array(z.string()).default([]),
  nodeId: z.string().optional(),
  endpoints: z.array(EndpointSchema).optional(),
});
export type Hello = z.input<typeof HelloSchema>;
export type HelloParsed = z.output<typeof HelloSchema>;

/** Clean goodbye; transports may also drop without one. */
export const ByeSchema = z.object({ reason: z.string().optional() });

/**
 * Ask the sender for its current public state, sent on a seq gap or a new
 * epoch from the authority. The sender answers with ordinary messages
 * (Ludidux: ludidux.session, turn, score, running timer, waiting; Mensadux:
 * table.layout, camera.list, device.capabilities).
 */
export const StateRequestSchema = z.object({
  reason: z.enum(['gap', 'epoch', 'join', 'manual']).optional(),
});

export function checkHello(ourVersion: string, theirs: HelloParsed): Compatibility {
  return checkCompatible(ourVersion, theirs.protocolVersion);
}

/** Does the peer say it handles this message type? A missing list means "unknown", not "no". */
export function peerHandles(peer: HelloParsed, type: string): boolean | undefined {
  if (peer.capabilities.length === 0) return undefined;
  return peer.capabilities.includes(type) || peer.capabilities.some((c) => c.endsWith('.*') && type.startsWith(c.slice(0, -1)));
}
