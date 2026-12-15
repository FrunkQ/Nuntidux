/**
 * Protocol version. Semver: a different major means the two sides cannot talk.
 * While the major is 0, the minor counts as the breaking part instead, so
 * 0.1.x and 0.2.x are treated as incompatible.
 */
export const PROTOCOL_VERSION = '0.1.0';

export interface ParsedVersion {
  major: number;
  minor: number;
  patch: number;
}

export function parseVersion(v: string): ParsedVersion | null {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(v);
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) };
}

export type Compatibility =
  | { ok: true }
  | { ok: false; reason: string };

/** Can a peer speaking `theirs` talk to us speaking `ours`? Unknown message types are ignored, so only breaking changes matter. */
export function checkCompatible(ours: string, theirs: string): Compatibility {
  const a = parseVersion(ours);
  const b = parseVersion(theirs);
  if (!a || !b) return { ok: false, reason: `unreadable protocol version (${ours} / ${theirs})` };
  if (a.major !== b.major) return { ok: false, reason: `protocol major differs (${ours} / ${theirs})` };
  if (a.major === 0 && a.minor !== b.minor) {
    return { ok: false, reason: `pre-1.0 protocol minor differs (${ours} / ${theirs})` };
  }
  return { ok: true };
}
