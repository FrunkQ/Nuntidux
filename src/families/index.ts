import { camera } from './camera.js';
import { connection } from './connection.js';
import { device } from './device.js';
import { game } from './game.js';
import { capture, notes, pointer } from './later.js';
import { project } from './project.js';
import { screen } from './screen.js';
import { table } from './table.js';
import type { MessageDef } from './define.js';

export { camera, connection, device, game, capture, notes, pointer, project, screen, table };
export type { MessageDef, MessageKind } from './define.js';
export * from './common.js';

/** Every message type Nuntidux knows, by type name. */
export const catalogue = {
  ...connection,
  ...game,
  ...table,
  ...camera,
  ...project,
  ...device,
  ...screen,
  ...capture,
  ...notes,
  ...pointer,
} as const;

export type MessageType = Extract<keyof typeof catalogue, string>;

export function definition(type: string): MessageDef | undefined {
  return (catalogue as Record<string, MessageDef>)[type];
}
