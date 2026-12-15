import { encodeIceParam, parseIceParam, type IceServerEntry } from './ice.js';

/**
 * Join links, in Mappadux's shape: `<page>?instance=NAME&ice=...#room-code`.
 * The room code rides in the hash so it never reaches a server log; the relay
 * (`ice=`) rides in the query so the guest knows it before dialling.
 */
export interface JoinInfo {
  roomCode: string;
  ice: IceServerEntry[] | null;
  instance: string | null;
}

export function buildJoinUrl(page: string, roomCode: string, opts: { ice?: IceServerEntry[] | null; instance?: string | null } = {}): string {
  const url = new URL(page);
  url.hash = '';
  if (opts.instance) url.searchParams.set('instance', opts.instance);
  const ice = encodeIceParam(opts.ice ?? null);
  if (ice) url.searchParams.set('ice', ice);
  return `${url.toString()}#${encodeURIComponent(roomCode)}`;
}

export function parseJoinUrl(href: string): JoinInfo | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  const roomCode = decodeURIComponent(url.hash.slice(1)).trim();
  if (!roomCode) return null;
  return { roomCode, ice: parseIceParam(url.searchParams.get('ice')), instance: url.searchParams.get('instance') };
}
