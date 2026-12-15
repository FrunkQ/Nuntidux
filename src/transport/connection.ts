/** Hello, seq/epoch, resync and validation over any Link. */
import { Sender, type Envelope } from '../envelope.js';
import { HelloSchema, checkHello, type Hello, type HelloParsed } from '../hello.js';
import { parseMessage, type Message } from '../messages.js';
import type { MessageDef } from '../families/define.js';
import { SeqTracker } from '../sequence.js';
import { PROTOCOL_VERSION } from '../version.js';
import type { Link } from './link.js';

export interface ConnectionOptions {
  /** Our app name, used as envelope source. */
  app: string;
  hello: Omit<Hello, 'app' | 'protocolVersion' | 'epoch'>;
  onMessage: (m: Message, def: MessageDef) => void;
  /** The peer asked for our current public state: send it as ordinary messages. */
  onStateRequest?: () => void;
  onPeerHello?: (hello: HelloParsed) => void;
  onIncompatible?: (reason: string) => void;
  onInvalid?: (error: string) => void;
  protocolVersion?: string;
}

/** One end of one connection: hello, seq/epoch, resync and validation. */
export class Connection {
  readonly sender: Sender;
  private tracker = new SeqTracker();
  private unsubscribe: () => void;
  peer: HelloParsed | undefined;

  constructor(private link: Link, private opts: ConnectionOptions) {
    this.sender = new Sender(opts.app);
    this.unsubscribe = link.onReceive((v) => this.receive(v));
  }

  start(): void {
    this.sendRaw(
      this.sender.make('hello', {
        ...this.opts.hello,
        app: this.opts.app,
        protocolVersion: this.opts.protocolVersion ?? PROTOCOL_VERSION,
        epoch: this.sender.epoch,
      }),
    );
  }

  send(type: string, data: unknown, requestId?: string): Envelope {
    const env = this.sender.make(type, data, requestId);
    this.sendRaw(env);
    return env;
  }

  command(type: string, data: unknown): Envelope {
    const env = this.sender.command(type, data);
    this.sendRaw(env);
    return env;
  }

  reply(to: Envelope, ok: boolean, error?: string): void {
    this.sendRaw(this.sender.result(to, ok, error));
  }

  requestState(reason: 'gap' | 'epoch' | 'join' | 'manual'): void {
    this.send('state.request', { reason });
  }

  close(): void {
    this.unsubscribe();
    this.link.close();
  }

  private sendRaw(env: Envelope): void {
    this.link.send(env);
  }

  private receive(raw: unknown): void {
    const r = parseMessage(raw);
    if (r.status === 'invalid') {
      this.opts.onInvalid?.(r.error);
      return;
    }
    const env = r.status === 'ok' ? r.message : r.envelope;

    if (env.type === 'hello' && r.status === 'ok') {
      const hello = HelloSchema.parse(env.data);
      const compat = checkHello(this.opts.protocolVersion ?? PROTOCOL_VERSION, hello);
      if (!compat.ok) {
        this.opts.onIncompatible?.(compat.reason);
        return;
      }
      this.peer = hello;
      const v = this.tracker.hello(hello.epoch);
      this.tracker.receive(env.seq);
      this.opts.onPeerHello?.(hello);
      // The peer restarted (for example the authority came back): ask for its state again.
      // On a first hello the peer sends its state unasked, so no request is needed.
      if (v.kind === 'new-epoch') this.requestState('epoch');
      return;
    }

    const v = this.tracker.receive(env.seq);
    if (v.kind === 'duplicate') return;
    if (v.kind === 'gap') this.requestState('gap');

    if (r.status === 'ignored') return;
    if (env.type === 'state.request') {
      this.opts.onStateRequest?.();
      return;
    }
    this.opts.onMessage(r.message, r.def);
  }
}
