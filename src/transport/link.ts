/**
 * A Link moves JSON-able values both ways between two ends: a PeerJS data
 * channel, a BroadcastChannel (same browser only), a WebSocket, or the
 * in-memory pair used in tests. Everything above it (Connection, apps) is
 * transport-blind.
 */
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


/** A Link whose receive handlers are fed by the transport that owns it. */
export class FedLink implements Link {
  private handlers = new Set<(v: unknown) => void>();
  private closed = false;

  constructor(private sendFn: (v: unknown) => void, private closeFn: () => void) {}

  send(value: unknown): void {
    if (!this.closed) this.sendFn(value);
  }

  onReceive(handler: (value: unknown) => void): () => void {
    this.handlers.add(handler);
    return () => this.handlers.delete(handler);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.closeFn();
  }

  get isClosed(): boolean {
    return this.closed;
  }

  /** Transport side: deliver an incoming value. */
  feed(value: unknown): void {
    if (this.closed) return;
    for (const h of this.handlers) h(value);
  }

  /** Transport side: the far end went away. */
  markClosed(): void {
    this.closed = true;
  }
}

/** One connected guest, as the host sees it. */
export interface GuestHandle {
  /** Stable id: the guest's own clientId (kept across reconnects), else its transport id. */
  id: string;
  transport: 'peer' | 'local';
  /** PeerJS peer id of this particular connection (changes on reconnect). */
  peerId?: string;
  metadata?: Record<string, unknown>;
  link: Link;
}

export type GuestCloseReason = 'closed' | 'error' | 'replaced' | 'timeout' | 'host-shutdown';

/** Host-side events, shared by every host transport so an app can pass one object to all of them. */
export interface HostEvents {
  /** The host is reachable under this room code (PeerJS) or channel (local). */
  onReady?: (roomCode: string) => void;
  onGuestOpen: (guest: GuestHandle) => void;
  onGuestClose: (guestId: string, reason: GuestCloseReason) => void;
  /** Someone tried to join and their network would not carry it (ICE failed). Only the host can fix this, by adding a relay. */
  onGuestBlocked?: (peerId: string) => void;
  onError?: (err: unknown) => void;
}

/** Guest-side events. */
export interface GuestEvents {
  onOpen?: () => void;
  /** The link dropped. A reconnect follows unless the guest was destroyed. */
  onClose?: () => void;
  onReconnecting?: (attempt: number, delayMs: number) => void;
  /** 'ice-failed' when no direct or relayed path could be found; null once one works. */
  onIceState?: (state: 'ice-failed' | null) => void;
  onError?: (err: unknown) => void;
}
