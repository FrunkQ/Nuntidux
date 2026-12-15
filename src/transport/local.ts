/**
 * Same-browser windows over BroadcastChannel, generalised from Mappadux's
 * LocalChannel. Works offline with no broker. It only reaches windows in the
 * same browser profile at the same origin: a screen in another browser or app
 * on the same machine (for example the Pi kiosk) joins over PeerJS instead.
 *
 * Unlike Mappadux's one-to-many LocalChannel, frames here are addressed, so
 * the host gets one Link per window, exactly as with PeerJS. BroadcastChannel
 * never signals a close, so both sides ping and drop the other after
 * `staleMs` of silence (Mappadux uses the same 10 s heartbeat rule).
 */
import { FedLink, type GuestEvents, type GuestHandle, type HostEvents, type Link } from './link.js';

interface Frame {
  nx: 1;
  from: string;
  to: string;
  kind: 'hello' | 'welcome' | 'msg' | 'bye' | 'ping' | 'host-up';
  body?: unknown;
  meta?: Record<string, unknown>;
}

const HOST = 'host';
const ALL = '*';

export interface ChannelLike {
  postMessage(v: unknown): void;
  addEventListener(ev: 'message', cb: (e: { data: unknown }) => void): void;
  close(): void;
}

export type ChannelFactory = (name: string) => ChannelLike;

const defaultChannel: ChannelFactory = (name) => new BroadcastChannel(name) as unknown as ChannelLike;

/** Channel name for a room. Two sessions at the same origin stay apart by room (or instance). */
export function localChannelName(room: string): string {
  return `nuntidux:${room}`;
}

function isFrame(v: unknown): v is Frame {
  return typeof v === 'object' && v !== null && (v as Frame).nx === 1 && typeof (v as Frame).from === 'string';
}

export interface LocalOptions {
  room: string;
  channel?: ChannelFactory;
  /** Ping interval; default 3 s. */
  pingMs?: number;
  /** Silence after which the other side counts as gone; default 10 s. */
  staleMs?: number;
}

export class LocalHost {
  private ch: ChannelLike;
  private guests = new Map<string, { handle: GuestHandle; link: FedLink; lastSeen: number }>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private opts: LocalOptions, private events: HostEvents, private now: () => number = Date.now) {
    this.ch = (opts.channel ?? defaultChannel)(localChannelName(opts.room));
    this.ch.addEventListener('message', (e) => this.receive(e.data));
  }

  start(): void {
    this.post({ to: ALL, kind: 'host-up' });
    this.timer = setInterval(() => this.tick(), this.opts.pingMs ?? 3000);
    this.events.onReady?.(this.opts.room);
  }

  guestIds(): string[] {
    return [...this.guests.keys()];
  }

  destroy(): void {
    if (this.timer) clearInterval(this.timer);
    for (const id of [...this.guests.keys()]) this.drop(id, 'host-shutdown', true);
    this.ch.close();
  }

  private post(f: Omit<Frame, 'nx' | 'from'>): void {
    this.ch.postMessage({ nx: 1, from: HOST, ...f });
  }

  private tick(): void {
    this.post({ to: ALL, kind: 'ping' });
    const cutoff = this.now() - (this.opts.staleMs ?? 10_000);
    for (const [id, g] of this.guests) if (g.lastSeen < cutoff) this.drop(id, 'timeout', false);
  }

  private receive(v: unknown): void {
    if (!isFrame(v) || v.to !== HOST) return;
    const id = v.from;
    if (v.kind === 'hello') {
      if (this.guests.has(id)) this.drop(id, 'replaced', false);
      const link = new FedLink(
        (body) => this.post({ to: id, kind: 'msg', body }),
        () => this.drop(id, 'closed', true),
      );
      const handle: GuestHandle = { id, transport: 'local', link, ...(v.meta ? { metadata: v.meta } : {}) };
      this.guests.set(id, { handle, link, lastSeen: this.now() });
      this.post({ to: id, kind: 'welcome' });
      this.events.onGuestOpen(handle);
      return;
    }
    const g = this.guests.get(id);
    if (!g) {
      // A window we do not know (we restarted): ask it to say hello again.
      if (v.kind !== 'bye') this.post({ to: id, kind: 'host-up' });
      return;
    }
    g.lastSeen = this.now();
    if (v.kind === 'msg') g.link.feed(v.body);
    else if (v.kind === 'bye') this.drop(id, 'closed', false);
  }

  private drop(id: string, reason: 'closed' | 'replaced' | 'timeout' | 'host-shutdown', tellGuest: boolean): void {
    const g = this.guests.get(id);
    if (!g) return;
    this.guests.delete(id);
    g.link.markClosed();
    if (tellGuest) this.post({ to: id, kind: 'bye' });
    this.events.onGuestClose(id, reason);
  }
}

export interface LocalGuestOptions extends LocalOptions {
  clientId: string;
  metadata?: Record<string, unknown>;
}

export class LocalGuest {
  readonly link: Link;
  private feeder: FedLink;
  private ch: ChannelLike;
  private open = false;
  private lastHeard = 0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private destroyed = false;

  constructor(private opts: LocalGuestOptions, private events: GuestEvents = {}, private now: () => number = Date.now) {
    this.ch = (opts.channel ?? defaultChannel)(localChannelName(opts.room));
    this.ch.addEventListener('message', (e) => this.receive(e.data));
    this.feeder = new FedLink(
      (body) => {
        if (this.open) this.post('msg', body);
      },
      () => this.destroy(),
    );
    this.link = this.feeder;
  }

  get isOpen(): boolean {
    return this.open;
  }

  /** Say hello; keeps saying it on every ping until the host answers. */
  connect(): void {
    this.hello();
    if (!this.timer) this.timer = setInterval(() => this.tick(), this.opts.pingMs ?? 3000);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.timer) clearInterval(this.timer);
    if (this.open) this.post('bye');
    this.open = false;
    this.feeder.markClosed();
    this.ch.close();
  }

  private post(kind: Frame['kind'], body?: unknown): void {
    const f: Frame = { nx: 1, from: this.opts.clientId, to: HOST, kind };
    if (body !== undefined) f.body = body;
    if (kind === 'hello' && this.opts.metadata) f.meta = this.opts.metadata;
    this.ch.postMessage(f);
  }

  private hello(): void {
    this.post('hello');
  }

  private tick(): void {
    if (this.destroyed) return;
    if (!this.open) return this.hello();
    if (this.now() - this.lastHeard > (this.opts.staleMs ?? 10_000)) {
      this.open = false;
      this.events.onClose?.();
      this.hello();
      return;
    }
    this.post('ping');
  }

  private receive(v: unknown): void {
    if (this.destroyed || !isFrame(v) || v.from !== HOST || (v.to !== this.opts.clientId && v.to !== ALL)) return;
    this.lastHeard = this.now();
    switch (v.kind) {
      case 'welcome':
        if (!this.open) {
          this.open = true;
          this.events.onOpen?.();
        }
        break;
      case 'host-up':
        // The host (re)started: our old link is gone, join again.
        if (this.open) {
          this.open = false;
          this.events.onClose?.();
        }
        this.hello();
        break;
      case 'msg':
        if (this.open) this.feeder.feed(v.body);
        break;
      case 'bye':
        if (this.open) {
          this.open = false;
          this.events.onClose?.();
        }
        break;
      case 'ping':
        break;
    }
  }
}
