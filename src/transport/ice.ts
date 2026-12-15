/**
 * ICE (STUN/TURN) helpers, lifted from Mappadux src/p2p/iceConfig.ts (shared
 * with Star System Explorer). Pure functions here; where Mappadux kept the
 * managed relay in module globals, Nuntidux keeps it in a ManagedRelay object
 * the app owns.
 *
 * Measured 2026-09-08 (Mappadux): the PeerJS community TURN relays in
 * DEFAULT_ICE no longer resolve, so out of the box there is STUN only. A
 * player whose network needs a relay cannot connect until the host supplies
 * one. A TURN relay over TLS on 443 (`turns:host:443`) covers the most
 * networks. It travels in the join URL (`ice=`), because a player who cannot
 * connect cannot be told anything over the channel.
 */

export interface IceServerEntry {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export const DEFAULT_ICE: IceServerEntry[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' },
];

/** Keep only well-formed stun/turn entries. */
export function sanitiseIce(arr: unknown): IceServerEntry[] | null {
  if (!Array.isArray(arr)) return null;
  const out: IceServerEntry[] = [];
  for (const e of arr) {
    if (!e || typeof e !== 'object') continue;
    const urls = (e as IceServerEntry).urls;
    const list = (Array.isArray(urls) ? urls : [urls]).filter(
      (u): u is string => typeof u === 'string' && /^(stun|stuns|turn|turns):[^\s]+$/i.test(u),
    );
    if (list.length === 0) continue;
    const entry: IceServerEntry = { urls: list.length === 1 ? list[0]! : list };
    const u = (e as IceServerEntry).username;
    const c = (e as IceServerEntry).credential;
    if (typeof u === 'string') entry.username = u;
    if (typeof c === 'string') entry.credential = c;
    out.push(entry);
  }
  return out;
}

/** `ice=` URL param: base64url of JSON `[{urls, username?, credential?}, ...]`. */
export function encodeIceParam(servers: IceServerEntry[] | null | undefined): string | null {
  const s = sanitiseIce(servers);
  if (!s || s.length === 0) return null;
  const json = JSON.stringify(s.map(({ urls, username, credential }) => ({ urls, ...(username ? { username } : {}), ...(credential ? { credential } : {}) })));
  return btoa(json).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function parseIceParam(param: string | null | undefined): IceServerEntry[] | null {
  if (!param) return null;
  try {
    const b64 = param.replace(/-/g, '+').replace(/_/g, '/');
    return sanitiseIce(JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4))));
  } catch {
    return null;
  }
}

/**
 * The PeerJS `config` option: the host's own servers first, then the managed
 * relay if one has arrived, then the library defaults. Undefined when there is
 * nothing to add, so PeerJS uses its own defaults untouched.
 */
export function peerConfigFor(
  custom: IceServerEntry[] | null | undefined,
  managed: IceServerEntry[] | null | undefined = null,
): { iceServers: IceServerEntry[] } | undefined {
  const s = sanitiseIce(custom) ?? [];
  const m = sanitiseIce(managed) ?? [];
  if (s.length === 0 && m.length === 0) return undefined;
  return { iceServers: [...s, ...m, ...DEFAULT_ICE] };
}

/**
 * ICE verdict from an RTCPeerConnection's states. Either machine reaching
 * 'failed' is final. 'disconnected' is not a verdict: it routinely recovers.
 * Both machines are read because Chrome moves them together and Firefox does not.
 */
export function iceVerdict(pc: { connectionState?: string; iceConnectionState?: string } | null | undefined): 'ice-failed' | 'connected' | null {
  if (!pc) return null;
  if (pc.connectionState === 'failed' || pc.iceConnectionState === 'failed') return 'ice-failed';
  if (pc.connectionState === 'connected' || pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') return 'connected';
  return null;
}

// ---------- managed relay ----------

const MANAGED_DEFAULT_TTL_MS = 3600_000;

/**
 * Parse a credentials endpoint's answer: our own `{iceServers: [...], ttl}`
 * or Cloudflare's, whose `iceServers` is a single object.
 */
export function parseManagedIce(body: unknown): { servers: IceServerEntry[]; ttlMs: number } | null {
  if (!body || typeof body !== 'object') return null;
  const raw = (body as { iceServers?: unknown }).iceServers ?? body;
  const servers = sanitiseIce(Array.isArray(raw) ? raw : [raw]);
  if (!servers || servers.length === 0) return null;
  const ttl = (body as { ttl?: unknown }).ttl;
  const ttlMs = typeof ttl === 'number' && ttl > 0 ? Math.min(ttl * 1000, 48 * 3600_000) : MANAGED_DEFAULT_TTL_MS;
  return { servers, ttlMs };
}

/**
 * One request, told nothing about the game: plain GET, no query, no cookies,
 * not cached. The endpoint learns an IP and a time, nothing else. Never throws.
 */
export async function fetchManagedIce(url: string, timeoutMs = 4000): Promise<{ servers: IceServerEntry[]; ttlMs: number } | null> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const init = { method: 'GET', credentials: 'omit', cache: 'no-store', signal: ctl.signal } as RequestInit;
    const res = await fetch(url, init);
    if (!res.ok) return null;
    return parseManagedIce(await res.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A relay nobody has to configure: short-lived TURN credentials fetched at
 * startup. ICE ranks relay candidates last, so only players who cannot connect
 * otherwise use it. Optional in every direction: no URL, endpoint down or slow
 * all mean "carry on without it". Nothing on the dialling path starts the
 * request; only prime() does.
 */
export class ManagedRelay {
  private servers_: IceServerEntry[] | null = null;
  private pending: Promise<IceServerEntry[] | null> | null = null;

  constructor(private url: string | null, private fetcher: typeof fetchManagedIce = fetchManagedIce) {}

  /** Start the one request. Memoised; never rejects. */
  prime(): Promise<IceServerEntry[] | null> {
    if (this.pending) return this.pending;
    const url = this.url;
    this.pending = url
      ? this.fetcher(url).then((got) => {
          this.servers_ = got?.servers ?? null;
          return this.servers_;
        })
      : Promise.resolve(null);
    return this.pending;
  }

  /** What has arrived, if anything. */
  servers(): IceServerEntry[] | null {
    return this.servers_ && this.servers_.length > 0 ? this.servers_ : null;
  }

  /** Wait briefly for a request already in flight; never starts one, never waits forever. */
  async ready(maxWaitMs = 2500): Promise<void> {
    if (this.servers_ || !this.pending) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([this.pending, new Promise((r) => (timer = setTimeout(r, maxWaitMs)))]);
    clearTimeout(timer);
  }
}
