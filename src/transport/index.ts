/**
 * Transport-neutral connection handling.
 *
 * A Link is anything that moves JSON-able values both ways: a PeerJS/WebRTC
 * data channel, a BroadcastChannel (same browser only), a WebSocket, or the
 * in-memory pair used in tests. The real transports already exist in Mappadux
 * (src/p2p: Host, Guest, LocalChannel) and are meant to be lifted here later
 * as plug-and-reuse pieces, including an option for a local PeerJS server so
 * a table with no internet still works. This draft defines only the seam.
 */
import { Sender, type Envelope } from '../envelope.js';
import { HelloSchema, checkHello, type Hello, type HelloParsed } from '../hello.js';
import { parseMessage, type Message } from '../messages.js';
import type { MessageDef } from '../families/define.js';
import { SeqTracker } from '../sequence.js';
import { PROTOCOL_VERSION } from '../version.js';

export interface Link {
  send(value: unknown): void;
  onReceive(handler: (value: unknown) => void): () => void;
  close(): void;
}

/** Two linked ends, delivering asynchronously like a real channel. Optional drop filter for gap tests. */
export function memoryLinkPair(opts: { drop?: (value: unknown, from: 'a' | 'b') => boolean } = {}): [Link, Link] {
  const handlers = { a: new Set<(v: unknown) => void>(), b: new Set<(v: unknown) => void>() };
  let open = true;
  const make = (me: 'a' | 'b', other: 'a' | 'b'): Link => ({
    send(value) {
      if (!open || opts.drop?.(value, me)) return;
      const copy = JSON.parse(JSON.stringify(value)) as unknown;
      queueMicrotask(() => handlers[other].forEach((h) => h(copy)));
    },
    onReceive(h) {
      handlers[me].add(h);
      return () => handlers[me].delete(h);
    },
    close() {
      open = false;
    },
  });
  return [make('a', 'b'), make('b', 'a')];
}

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
