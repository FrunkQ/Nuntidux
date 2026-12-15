import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Connection,
  LocalGuest,
  LocalHost,
  ManagedRelay,
  PeerGuest,
  PeerHost,
  buildJoinUrl,
  encodeIceParam,
  generateRoomCode,
  iceVerdict,
  isRoomCode,
  parseIceParam,
  parseJoinUrl,
  parseManagedIce,
  peerConfigFor,
  type DataConnLike,
  type GuestHandle,
  type PeerFactory,
  type PeerLike,
} from '../src/transport/index.js';

// ---------- a fake PeerJS network ----------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Handler = (...a: any[]) => void;
class Emitter {
  private h = new Map<string, Handler[]>();
  on(ev: string, cb: Handler): this {
    this.h.set(ev, [...(this.h.get(ev) ?? []), cb]);
    return this;
  }
  emit(ev: string, ...a: unknown[]): void {
    for (const cb of this.h.get(ev) ?? []) cb(...a);
  }
}

class FakeConn extends Emitter implements DataConnLike {
  open = false;
  other!: FakeConn;
  constructor(readonly peer: string, readonly metadata?: unknown) {
    super();
  }
  send(d: unknown): void {
    if (!this.open) throw new Error('not open');
    const o = this.other;
    queueMicrotask(() => o.emit('data', d));
  }
  close(): void {
    if (!this.open) return;
    this.open = false;
    this.other.open = false;
    this.emit('close');
    queueMicrotask(() => this.other.emit('close'));
  }
  /** Simulate a silent death (phone sleep): no events at all. */
  die(): void {
    this.open = false;
    this.other.open = false;
  }
}

class FakeNet {
  peers = new Map<string, FakePeer>();
  taken = new Set<string>();
  n = 0;
  factory: PeerFactory = (id) => new FakePeer(this, id ?? `anon-${++this.n}`);
}

class FakePeer extends Emitter implements PeerLike {
  constructor(private net: FakeNet, readonly id: string) {
    super();
    queueMicrotask(() => {
      if (net.taken.has(id) || net.peers.has(id)) return this.emit('error', { type: 'unavailable-id' });
      net.peers.set(id, this);
      this.emit('open', id);
    });
  }
  connect(peerId: string, options: { metadata?: unknown }): DataConnLike {
    const mine = new FakeConn(peerId, options.metadata);
    queueMicrotask(() => {
      const host = this.net.peers.get(peerId);
      if (!host) return this.emit('error', { type: 'peer-unavailable' });
      const theirs = new FakeConn(this.id, options.metadata);
      mine.other = theirs;
      theirs.other = mine;
      host.emit('connection', theirs);
      mine.open = true;
      theirs.open = true;
      theirs.emit('open');
      mine.emit('open');
    });
    return mine;
  }
  destroy(): void {
    if (this.net.peers.get(this.id) === this) this.net.peers.delete(this.id);
  }
}

const flush = async (n = 5) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

function hostEvents() {
  const opened: GuestHandle[] = [];
  const closed: [string, string][] = [];
  return {
    opened,
    closed,
    events: {
      onGuestOpen: (g: GuestHandle) => opened.push(g),
      onGuestClose: (id: string, r: string) => closed.push([id, r]),
    },
  };
}

afterEach(() => vi.useRealTimers());

// ---------- helpers lifted from Mappadux ----------

describe('room codes, ICE and join links', () => {
  it('makes three distinct words', () => {
    for (let i = 0; i < 50; i++) {
      const c = generateRoomCode();
      expect(isRoomCode(c)).toBe(true);
      expect(new Set(c.split('-')).size).toBe(3);
    }
  });

  it('round-trips the ice param and drops junk entries', () => {
    const ice = [{ urls: 'turns:relay.example:443', username: 'u', credential: 'c' }, { urls: 'http://nope' }];
    const back = parseIceParam(encodeIceParam(ice));
    expect(back).toEqual([{ urls: 'turns:relay.example:443', username: 'u', credential: 'c' }]);
    expect(parseIceParam('!!!')).toBeNull();
    expect(peerConfigFor(null)).toBeUndefined();
    expect(peerConfigFor(ice, [{ urls: 'turn:m.example:3478' }])?.iceServers.slice(0, 2).map((s) => s.urls)).toEqual([
      'turns:relay.example:443',
      'turn:m.example:3478',
    ]);
  });

  it('reads ICE verdicts like Mappadux', () => {
    expect(iceVerdict({ iceConnectionState: 'failed' })).toBe('ice-failed');
    expect(iceVerdict({ iceConnectionState: 'completed' })).toBe('connected');
    expect(iceVerdict({ connectionState: 'disconnected' })).toBeNull();
  });

  it('parses managed relay answers in both shapes', () => {
    expect(parseManagedIce({ iceServers: [{ urls: 'turn:a:1' }], ttl: 60 })).toEqual({ servers: [{ urls: 'turn:a:1' }], ttlMs: 60_000 });
    expect(parseManagedIce({ iceServers: { urls: ['turn:b:1'], username: 'x', credential: 'y' } })?.servers).toHaveLength(1);
    expect(parseManagedIce({})).toBeNull();
  });

  it('the managed relay never starts a request on its own and never waits forever', async () => {
    const fetcher = vi.fn(async () => ({ servers: [{ urls: 'turn:m:1' }], ttlMs: 1 }));
    const r = new ManagedRelay('https://relay.example/ice', fetcher);
    await r.ready(10);
    expect(fetcher).not.toHaveBeenCalled();
    await r.prime();
    expect(r.servers()).toEqual([{ urls: 'turn:m:1' }]);
    const never = new ManagedRelay('https://relay.example/ice', () => new Promise(() => {}));
    void never.prime();
    await never.ready(10);
    expect(never.servers()).toBeNull();
  });

  it('builds and parses join links with the code in the hash', () => {
    const url = buildJoinUrl('https://ludidux.example/play', 'silent-raven-forge', { instance: 'arcane', ice: [{ urls: 'turns:r.example:443' }] });
    expect(url).toMatch(/^https:\/\/ludidux\.example\/play\?instance=arcane&ice=[\w-]+#silent-raven-forge$/);
    expect(parseJoinUrl(url)).toEqual({ roomCode: 'silent-raven-forge', instance: 'arcane', ice: [{ urls: 'turns:r.example:443' }] });
    expect(parseJoinUrl('https://ludidux.example/play')).toBeNull();
  });
});

// ---------- PeerJS host and guest ----------

describe('PeerHost and PeerGuest', () => {
  it('gives the host one link per guest, keyed by the stable clientId', async () => {
    const net = new FakeNet();
    const h = hostEvents();
    let ready = '';
    const host = new PeerHost({ createPeer: net.factory, roomCode: 'iron-owl-gate' }, { ...h.events, onReady: (c) => (ready = c) });
    await host.start();
    await flush();
    expect(ready).toBe('iron-owl-gate');

    const g1 = new PeerGuest({ createPeer: net.factory, clientId: 'phone-1' });
    const g2 = new PeerGuest({ createPeer: net.factory, clientId: 'phone-2', metadata: { seat: 'p2' } });
    const got1: unknown[] = [];
    g1.link.onReceive((v) => got1.push(v));
    g1.connect('iron-owl-gate');
    g2.connect('iron-owl-gate');
    await flush();
    expect(h.opened.map((g) => g.id).sort()).toEqual(['phone-1', 'phone-2']);
    expect(h.opened.find((g) => g.id === 'phone-2')?.metadata).toMatchObject({ seat: 'p2', clientId: 'phone-2' });

    // Private message to one guest only.
    host.guest('phone-1')!.link.send({ hand: ['a'] });
    const fromG2: unknown[] = [];
    host.guest('phone-2')!.link.onReceive((v) => fromG2.push(v));
    g2.link.send({ hi: 1 });
    await flush();
    expect(got1).toEqual([{ hand: ['a'] }]);
    expect(fromG2).toEqual([{ hi: 1 }]);
  });

  it('reports a guest leaving once', async () => {
    const net = new FakeNet();
    const h = hostEvents();
    const host = new PeerHost({ createPeer: net.factory, roomCode: 'a-b-c' }, h.events);
    await host.start();
    await flush();
    const g = new PeerGuest({ createPeer: net.factory, clientId: 'tv' });
    g.connect('a-b-c');
    await flush();
    g.destroy();
    await flush();
    expect(h.closed).toEqual([['tv', 'closed']]);
    expect(host.guestIds()).toEqual([]);
  });

  it('picks a new code when the room code is taken', async () => {
    const net = new FakeNet();
    net.taken.add('a-b-c');
    let ready = '';
    const host = new PeerHost({ createPeer: net.factory, roomCode: 'a-b-c', newRoomCode: () => 'd-e-f' }, { ...hostEvents().events, onReady: (c) => (ready = c) });
    await host.start();
    await flush();
    expect(ready).toBe('d-e-f');
    expect(host.roomCode).toBe('d-e-f');
  });

  it('reconnects with backoff, and the host sees the same guest id again', async () => {
    vi.useFakeTimers();
    const net = new FakeNet();
    const h = hostEvents();
    const host = new PeerHost({ createPeer: net.factory, roomCode: 'x-y-z' }, h.events);
    await host.start();
    await vi.advanceTimersByTimeAsync(0);
    const delays: number[] = [];
    const g = new PeerGuest({ createPeer: net.factory, clientId: 'phone-1' }, { onReconnecting: (_a, d) => delays.push(d) });
    // Dial before... the host is up; then drop the channel.
    g.connect('x-y-z');
    await vi.advanceTimersByTimeAsync(0);
    expect(g.isOpen).toBe(true);
    host.guest('phone-1')!.link.close();
    await vi.advanceTimersByTimeAsync(0);
    expect(delays).toEqual([2000]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(g.isOpen).toBe(true);
    expect(h.opened.map((x) => x.id)).toEqual(['phone-1', 'phone-1']);
  });

  it('backs off 2, 4, 8, 16 then 30 s while the host is missing', async () => {
    vi.useFakeTimers();
    const net = new FakeNet();
    const delays: number[] = [];
    const g = new PeerGuest({ createPeer: net.factory, clientId: 'p' }, { onReconnecting: (_a, d) => delays.push(d) });
    g.connect('no-such-room');
    for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(31_000);
    expect(delays.slice(0, 6)).toEqual([2000, 4000, 8000, 16000, 30000, 30000]);
    g.destroy();
  });

  it('reconnects after sleep even when the dead channel still looks open', async () => {
    const net = new FakeNet();
    const h = hostEvents();
    const host = new PeerHost({ createPeer: net.factory, roomCode: 'q-r-s' }, h.events);
    await host.start();
    await flush();
    const g = new PeerGuest({ createPeer: net.factory, clientId: 'phone-9' });
    g.connect('q-r-s');
    await flush();
    expect(g.resume(5_000)).toBe(false);
    expect(g.resume(60_000)).toBe(true);
    await flush();
    expect(g.isOpen).toBe(true);
    expect(h.opened.filter((x) => x.id === 'phone-9')).toHaveLength(2);
    expect(host.guestIds()).toEqual(['phone-9']);
  });

  it('carries a full Connection handshake over the peer link', async () => {
    const net = new FakeNet();
    let hostSide: Connection | undefined;
    const host = new PeerHost(
      { createPeer: net.factory, roomCode: 'm-n-o' },
      {
        onGuestOpen: (g) => {
          hostSide = new Connection(g.link, { app: 'ludidux', hello: { role: 'host' }, onMessage: () => {} });
          hostSide.start();
        },
        onGuestClose: () => {},
      },
    );
    await host.start();
    await flush();
    const g = new PeerGuest({ createPeer: net.factory, clientId: 'phone-1' });
    const seen: string[] = [];
    const guestSide = new Connection(g.link, { app: 'ludidux', hello: { role: 'player', seat: 'p1' }, onMessage: (m) => seen.push(m.type) });
    g.connect('m-n-o');
    await flush();
    guestSide.start();
    await flush();
    hostSide!.send('ludidux.turn', { seat: 'p1', round: 1 });
    await flush();
    expect(guestSide.peer?.role).toBe('host');
    expect(hostSide!.peer?.seat).toBe('p1');
    expect(seen).toEqual(['ludidux.turn']);
  });
});

// ---------- BroadcastChannel ----------

describe('LocalHost and LocalGuest (BroadcastChannel)', () => {
  it('addresses each window separately and notices silence', async () => {
    const h = hostEvents();
    let t = 0;
    const now = () => t;
    const room = `test-${Math.random()}`;
    const host = new LocalHost({ room, pingMs: 20, staleMs: 1000 }, h.events, now);
    host.start();
    const a = new LocalGuest({ room, clientId: 'win-a', pingMs: 20 }, {}, now);
    const b = new LocalGuest({ room, clientId: 'win-b', pingMs: 20 }, {}, now);
    const gotA: unknown[] = [];
    const gotB: unknown[] = [];
    a.link.onReceive((v) => gotA.push(v));
    b.link.onReceive((v) => gotB.push(v));
    a.connect();
    b.connect();
    await new Promise((r) => setTimeout(r, 30));
    expect(h.opened.map((g) => g.id).sort()).toEqual(['win-a', 'win-b']);
    expect(a.isOpen && b.isOpen).toBe(true);

    h.opened.find((g) => g.id === 'win-a')!.link.send({ only: 'a' });
    const up: unknown[] = [];
    h.opened.find((g) => g.id === 'win-b')!.link.onReceive((v) => up.push(v));
    b.link.send({ from: 'b' });
    await new Promise((r) => setTimeout(r, 30));
    expect(gotA).toEqual([{ only: 'a' }]);
    expect(gotB).toEqual([]);
    expect(up).toEqual([{ from: 'b' }]);

    // Window b closes cleanly; window a goes silent (crashed tab).
    b.destroy();
    a.destroy();
    await new Promise((r) => setTimeout(r, 30));
    expect(h.closed.map((c) => c[0]).sort()).toEqual(['win-a', 'win-b']);
    host.destroy();
  });

  it('a window that opens before the host joins once the host starts', async () => {
    const h = hostEvents();
    const room = `test-${Math.random()}`;
    const g = new LocalGuest({ room, clientId: 'early', pingMs: 1000 });
    g.connect();
    await new Promise((r) => setTimeout(r, 10));
    const host = new LocalHost({ room, pingMs: 1000 }, h.events);
    host.start();
    await new Promise((r) => setTimeout(r, 30));
    expect(h.opened.map((x) => x.id)).toEqual(['early']);
    g.destroy();
    host.destroy();
  });

  it('drops a window that stops pinging', async () => {
    const h = hostEvents();
    let t = 0;
    const room = `test-${Math.random()}`;
    const host = new LocalHost({ room, pingMs: 10, staleMs: 100 }, h.events, () => t);
    host.start();
    const g = new LocalGuest({ room, clientId: 'sleepy', pingMs: 100_000 }, {}, () => t);
    g.connect();
    await new Promise((r) => setTimeout(r, 20));
    t = 1000;
    await new Promise((r) => setTimeout(r, 30));
    expect(h.closed).toEqual([['sleepy', 'timeout']]);
    g.destroy();
    host.destroy();
  });
});
