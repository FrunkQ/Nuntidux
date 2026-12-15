import { Peer } from 'peerjs';
import { describe, expect, it } from 'vitest';
import type { PeerFactory } from '../src/transport/index.js';

// Compile-time check that the real PeerJS class fits PeerFactory. Not run against a broker.
const factory: PeerFactory = (id, opts) => (id ? new Peer(id, opts) : new Peer(opts));

describe('PeerJS fit', () => {
  it('type-checks a PeerJS factory', () => {
    expect(typeof factory).toBe('function');
  });
});
