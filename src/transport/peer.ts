/**
 * PeerJS (WebRTC) host and guest, lifted from Mappadux src/p2p/Host.ts and
 * Guest.ts (MIT, same author) and reshaped for the suite:
 *
 * - The host gives the app one Link per guest, keyed by a stable id, plus open
 *   and close events. It never broadcasts: apps decide what each guest gets
 *   (Ludidux never sends private data to the wrong seat).
 * - Nuntidux does not depend on PeerJS. The app passes a factory, so the same
 *   code runs in a browser (`peerjs`), on the Pi (a node-datachannel based
 *   build) or in tests (a fake).
 * - For a table with no internet, point `server` at a local PeerJS server
 *   (`npx peer --port 9000` on the Pi or games PC).
 *
 * Map blobs and chunked binary transfer are not lifted: in the suite, images
 * travel by reference (imageRef), never on the message channel.
 */
import type { IceServerEntry, ManagedRelay } from './ice.js';
import { iceVerdict, peerConfigFor } from './ice.js';
import { FedLink, type GuestEvents, type GuestHandle, type HostEvents, type Link } from './link.js';
import { generateRoomCode } from './roomCode.js';

// ---------- the slice of PeerJS this code uses ----------

export interface DataConnLike {
  readonly peer: string;
  readonly open: boolean;
  readonly metadata?: unknown;
  on(event: 'open' | 'close', cb: () => void): unknown;
  on(event: 'data', cb: (data: unknown) => void): unknown;
  on(event: 'error', cb: (err: unknown) => void): unknown;
  send(data: unknown): void;
  close(): void;
  /** PeerJS exposes the RTCPeerConnection here; used only for the ICE verdict. */
  readonly peerConnection?: { connectionState?: string; iceConnectionState?: string; addEventListener?(ev: string, cb: () => void): void };
}

export interface PeerLike {
  on(event: 'open', cb: (id: string) => void): unknown;
  on(event: 'connection', cb: (conn: DataConnLike) => void): unknown;
  on(event: 'error', cb: (err: unknown) => void): unknown;
  connect(peerId: string, options: { reliable: boolean; serialization: 'raw'; metadata?: unknown }): DataConnLike;
  destroy(): void;
}

/** Where the signalling broker lives. Omit for the public PeerJS broker. */
export interface PeerServerOptions {
  host?: string;
  port?: number;
  path?: string;
  secure?: boolean;
  key?: string;
}

export type PeerOptions = PeerServerOptions & { config?: { iceServers: IceServerEntry[] } };

/**
 * Build a peer. With PeerJS:
 * `(id, opts) => (id ? new Peer(id, opts) : new Peer(opts))`
 */
export type PeerFactory = (id: string | undefined, options: PeerOptions) => PeerLike;

const BROKER_ERRORS = new Set(['socket-error', 'socket-closed', 'server-error', 'network', 'disconnected', 'ssl-unavailable']);

function errType(err: unknown): string | undefined {
  return (err as { type?: string } | null)?.type;
}

function peerOptions(server: PeerServerOptions | undefined, ice: IceServerEntry[] | null | undefined, relay: ManagedRelay | undefined): PeerOptions {
  const config = peerConfigFor(ice, relay?.servers());
  return { ...(server ?? {}), ...(config ? { config } : {}) };
}

/** JSON over PeerJS 'raw' serialization (RTCDataChannel only takes strings or buffers). */
function decode(raw: unknown): unknown {
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return undefined;
    }
  }
  return typeof raw === 'object' && raw !== null ? raw : undefined;
}

/** Calls `onFail` once if a connection's ICE fails before it opens; reports the verdict either way. */
function watchIce(conn: DataConnLike, onVerdict: (v: 'ice-failed' | 'connected') => void): void {
  let settled = false;
  conn.on('open', () => {
    settled = true;
    onVerdict('connected');
  });
  // PeerJS raises 'negotiation-failed' only from iceConnectionState === 'failed'.
  conn.on('error', (err) => {
    if (!settled && errType(err) === 'negotiation-failed') {
      settled = true;
      onVerdict('ice-failed');
    }
  });
  let tries = 0;
  const watch = (): void => {
    if (settled) return;
    const pc = conn.peerConnection;
    if (!pc) {
      if (tries++ < 120) setTimeout(watch, 250);
      return;
    }
    const report = (): void => {
      if (settled) return;
      const v = iceVerdict(pc);
      if (v === 'ice-failed') {
        settled = true;
        onVerdict(v);
      }
    };
    pc.addEventListener?.('connectionstatechange', report);
    pc.addEventListener?.('iceconnectionstatechange', report);
    report();
  };
  watch();
}

// ---------- host ----------

export interface PeerHostOptions {
  createPeer: PeerFactory;
  /** Reuse a saved room code so QR codes and saved sessions stay valid. */
  roomCode?: string;
  server?: PeerServerOptions;
  /** The host's own relay; also put it in join links (buildJoinUrl). */
  ice?: IceServerEntry[] | null;
  relay?: ManagedRelay;
  /** How long to wait before rebuilding the peer after the broker drops. Default 60 s. */
  brokerRetryMs?: number;
  newRoomCode?: () => string;
}

interface PeerGuestEntry {
  handle: GuestHandle;
  conn: DataConnLike;
  link: FedLink;
}

export class PeerHost {
  private peer: PeerLike | null = null;
  private code: string;
  private guests = new Map<string, PeerGuestEntry>();
  private brokerTimer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;

  constructor(private opts: PeerHostOptions, private events: HostEvents) {
    this.code = opts.roomCode ?? (opts.newRoomCode ?? generateRoomCode)();
  }

  /** The room code, known at once (before the broker confirms it). */
  get roomCode(): string {
    return this.code;
  }

  async start(): Promise<void> {
    await this.opts.relay?.ready();
    if (!this.destroyed) this.open();
  }

  guest(id: string): GuestHandle | undefined {
    return this.guests.get(id)?.handle;
  }

  guestIds(): string[] {
    return [...this.guests.keys()];
  }

  destroy(): void {
    this.destroyed = true;
    if (this.brokerTimer) clearTimeout(this.brokerTimer);
    for (const id of [...this.guests.keys()]) this.drop(id, 'host-shutdown', true);
    try {
      this.peer?.destroy();
    } catch {
      /* ignore */
    }
    this.peer = null;
  }

  private open(): void {
    const peer = this.opts.createPeer(this.code, peerOptions(this.opts.server, this.opts.ice, this.opts.relay));
    this.peer = peer;
    peer.on('open', (id) => {
      if (this.brokerTimer) {
        clearTimeout(this.brokerTimer);
        this.brokerTimer = null;
      }
      this.code = id;
      this.events.onReady?.(id);
    });
    peer.on('connection', (conn) => this.accept(conn));
    peer.on('error', (err) => {
      if (this.destroyed) return;
      const type = errType(err);
      if (type === 'unavailable-id') {
        // Code taken on the broker: pick another word code and retry.
        peer.destroy();
        this.code = (this.opts.newRoomCode ?? generateRoomCode)();
        this.open();
        return;
      }
      // PeerJS never recovers the broker socket itself: rebuild the peer later
      // with the same code. Guests already connected keep their data channels.
      if (type !== undefined && BROKER_ERRORS.has(type)) this.scheduleBrokerRetry();
      this.events.onError?.(err);
    });
  }

  private scheduleBrokerRetry(): void {
    if (this.brokerTimer) return;
    this.brokerTimer = setTimeout(() => {
      this.brokerTimer = null;
      if (this.destroyed) return;
      try {
        this.peer?.destroy();
      } catch {
        /* ignore */
      }
      this.open();
    }, this.opts.brokerRetryMs ?? 60_000);
  }

  private accept(conn: DataConnLike): void {
    watchIce(conn, (v) => {
      if (v === 'ice-failed') this.events.onGuestBlocked?.(conn.peer);
    });
    const meta = (conn.metadata && typeof conn.metadata === 'object' ? conn.metadata : {}) as Record<string, unknown>;
    const id = typeof meta['clientId'] === 'string' && meta['clientId'] ? meta['clientId'] : conn.peer;
    let entry: PeerGuestEntry | undefined;

    conn.on('open', () => {
      if (this.destroyed) return conn.close();
      // Same guest back on a new connection: the old one is finished.
      if (this.guests.has(id)) this.drop(id, 'replaced', true);
      const link = new FedLink(
        (v) => {
          if (conn.open) conn.send(JSON.stringify(v));
        },
        () => this.drop(id, 'closed', true, conn),
      );
      const handle: GuestHandle = { id, transport: 'peer', peerId: conn.peer, metadata: meta, link };
      entry = { handle, conn, link };
      this.guests.set(id, entry);
      this.events.onGuestOpen(handle);
    });
    conn.on('data', (raw) => {
      const v = decode(raw);
      if (v !== undefined) entry?.link.feed(v);
    });
    // Some browsers fire 'error' but not 'close' when a tab dies: treat both as the end.
    conn.on('close', () => this.drop(id, 'closed', false, conn));
    conn.on('error', (err) => {
      this.events.onError?.(err);
      this.drop(id, 'error', false, conn);
    });
  }

  /** Idempotent: notifies once even if close and error both fire. Ignores events from an already-replaced connection. */
  private drop(id: string, reason: 'closed' | 'error' | 'replaced' | 'host-shutdown', closeConn: boolean, only?: DataConnLike): void {
    const e = this.guests.get(id);
    if (!e || (only && e.conn !== only)) return;
    this.guests.delete(id);
    e.link.markClosed();
    if (closeConn) {
      try {
        e.conn.close();
      } catch {
        /* ignore */
      }
    }
    this.events.onGuestClose(id, reason);
  }
}

// ---------- guest ----------

export interface PeerGuestOptions {
  createPeer: PeerFactory;
  /** Stable id the app keeps (for example in localStorage), so the host sees the same guest after a reconnect. */
  clientId: string;
  server?: PeerServerOptions;
  /** Relay from the join link (parseJoinUrl), known before dialling. */
  ice?: IceServerEntry[] | null;
  relay?: ManagedRelay;
  /** Extra metadata for the host. clientId is always added. */
  metadata?: Record<string, unknown>;
  /** Backoff: base * 2^(attempt-1), capped. Defaults 2 s and 30 s, as in Mappadux. */
  backoff?: { baseMs: number; maxMs: number };
}

export class PeerGuest {
  /** One Link for the guest's whole life; it survives reconnects. Sends while down are dropped (resync via state.request). */
  readonly link: Link;
  private feeder: FedLink;
  private peer: PeerLike | null = null;
  private conn: DataConnLike | null = null;
  private code: string | null = null;
  private attempt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;

  constructor(private opts: PeerGuestOptions, private events: GuestEvents = {}) {
    this.feeder = new FedLink(
      (v) => {
        if (this.conn?.open) {
          try {
            this.conn.send(JSON.stringify(v));
          } catch (err) {
            this.events.onError?.(err);
          }
        }
      },
      () => this.destroy(),
    );
    this.link = this.feeder;
  }

  get isOpen(): boolean {
    return !!this.conn?.open;
  }

  /** Dial a host by room code; keeps retrying with backoff until destroy(). */
  connect(roomCode: string): void {
    this.code = roomCode;
    this.attempt = 0;
    this.dial();
  }

  /**
   * Call when the page comes back from hidden. Mobile sleep often kills the
   * data channel without a close event, leaving `open` true on a dead pipe, so
   * after a long enough absence always reconnect.
   */
  resume(hiddenForMs: number, thresholdMs = 10_000): boolean {
    if (!this.code || this.destroyed || hiddenForMs <= thresholdMs) return false;
    this.connect(this.code);
    return true;
  }

  /** Wire resume() to a document's visibilitychange. Returns an unsubscribe. */
  watchVisibility(
    doc: { visibilityState: string; addEventListener(ev: 'visibilitychange', cb: () => void): void; removeEventListener(ev: 'visibilitychange', cb: () => void): void },
    thresholdMs = 10_000,
    now: () => number = () => performance.now(),
  ): () => void {
    let hiddenSince: number | null = null;
    const cb = (): void => {
      if (doc.visibilityState === 'hidden') {
        hiddenSince = now();
        return;
      }
      const away = hiddenSince === null ? 0 : now() - hiddenSince;
      hiddenSince = null;
      this.resume(away, thresholdMs);
    };
    doc.addEventListener('visibilitychange', cb);
    return () => doc.removeEventListener('visibilitychange', cb);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.code = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.teardown();
    this.feeder.markClosed();
  }

  private dial(): void {
    this.teardown();
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const go = (): void => {
      if (this.destroyed || !this.code) return;
      this.openPeer(this.code);
    };
    const ready = this.opts.relay?.ready();
    if (ready) void ready.then(go);
    else go();
  }

  private openPeer(roomCode: string): void {
    const peer = this.opts.createPeer(undefined, peerOptions(this.opts.server, this.opts.ice, this.opts.relay));
    this.peer = peer;
    peer.on('open', () => {
      if (this.destroyed || this.peer !== peer) return;
      const conn = peer.connect(roomCode, {
        reliable: true,
        serialization: 'raw',
        metadata: { ...(this.opts.metadata ?? {}), clientId: this.opts.clientId },
      });
      this.conn = conn;
      watchIce(conn, (v) => this.events.onIceState?.(v === 'ice-failed' ? 'ice-failed' : null));
      conn.on('open', () => {
        if (this.conn !== conn) return;
        this.attempt = 0;
        this.events.onOpen?.();
      });
      conn.on('data', (raw) => {
        if (this.conn !== conn) return;
        const v = decode(raw);
        if (v !== undefined) this.feeder.feed(v);
      });
      conn.on('close', () => this.lost(conn));
      conn.on('error', () => this.lost(conn));
    });
    peer.on('error', (err) => {
      if (this.destroyed || this.peer !== peer) return;
      if (this.conn?.open) return; // broker noise while the data link is healthy
      this.events.onError?.(err);
      this.scheduleReconnect();
    });
  }

  private lost(conn: DataConnLike): void {
    if (this.destroyed || this.conn !== conn) return;
    this.conn = null;
    this.events.onClose?.();
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.destroyed || !this.code || this.timer) return;
    this.attempt += 1;
    const { baseMs, maxMs } = this.opts.backoff ?? { baseMs: 2000, maxMs: 30_000 };
    const delay = Math.min(baseMs * 2 ** (this.attempt - 1), maxMs);
    this.events.onReconnecting?.(this.attempt, delay);
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.destroyed && this.code) this.dial();
    }, delay);
  }

  private teardown(): void {
    const conn = this.conn;
    const peer = this.peer;
    this.conn = null;
    this.peer = null;
    try {
      conn?.close();
    } catch {
      /* ignore */
    }
    try {
      peer?.destroy();
    } catch {
      /* ignore */
    }
  }
}
