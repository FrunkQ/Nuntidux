/**
 * Receiver side of seq/epoch (agreed in round 2):
 * - seq goes up by one per message from a sender on a connection;
 * - each hello brings an epoch, and seq restarts at 1 for it;
 * - on a gap, or a new epoch from the authority, send `state.request`.
 *
 * Nothing is buffered or reordered here. The one exception, pointer.move,
 * keeps its own "newest seen" check (see LatestOnly).
 */
export type SeqVerdict =
  | { kind: 'ok' }
  | { kind: 'duplicate' }
  | { kind: 'gap'; expected: number; got: number }
  | { kind: 'new-epoch'; previous: string | undefined };

export class SeqTracker {
  private epoch: string | undefined;
  private last = 0;

  /** Call when a hello arrives from this sender. */
  hello(epoch: string): SeqVerdict {
    const previous = this.epoch;
    if (previous === epoch) return { kind: 'ok' };
    this.epoch = epoch;
    this.last = 0;
    return previous === undefined ? { kind: 'ok' } : { kind: 'new-epoch', previous };
  }

  /** Call for every message, including the hello itself (after hello()). */
  receive(seq: number): SeqVerdict {
    if (seq <= this.last) return { kind: 'duplicate' };
    const expected = this.last + 1;
    this.last = seq;
    if (seq !== expected) return { kind: 'gap', expected, got: seq };
    return { kind: 'ok' };
  }

  get currentEpoch(): string | undefined {
    return this.epoch;
  }
}

/**
 * For unreliable, unordered streams such as pointer.move: keep only messages
 * newer than the newest seen per key (for example per seat).
 */
export class LatestOnly<K = string> {
  private newest = new Map<K, number>();

  accept(key: K, seq: number): boolean {
    const prev = this.newest.get(key);
    if (prev !== undefined && seq <= prev) return false;
    this.newest.set(key, seq);
    return true;
  }

  reset(key?: K): void {
    if (key === undefined) this.newest.clear();
    else this.newest.delete(key);
  }
}
