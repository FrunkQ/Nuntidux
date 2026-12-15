import { ByeSchema, HelloSchema, StateRequestSchema } from '../hello.js';
import { CommandResultSchema } from '../envelope.js';
import { defs } from './define.js';

export const connection = defs('connection', {
  hello: { kind: 'control', schema: HelloSchema },
  bye: { kind: 'control', schema: ByeSchema },
  'state.request': { kind: 'control', schema: StateRequestSchema },
  'command.result': { kind: 'result', schema: CommandResultSchema },
});
