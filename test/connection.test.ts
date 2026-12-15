import { describe, expect, it } from 'vitest';
import { Connection, memoryLinkPair } from '../src/transport/index.js';
import type { Message } from '../src/index.js';

const tick = () => new Promise((r) => setTimeout(r, 0));

function pair(drop?: (v: unknown, from: 'a' | 'b') => boolean) {
  const [la, lb] = memoryLinkPair(drop ? { drop } : {});
  const got: Message[] = [];
  const stateRequests: string[] = [];
  const a = new Connection(la, {
    app: 'ludidux',
    hello: { role: 'host', capabilities: [] },
    onMessage: () => {},
    onStateRequest: () => stateRequests.push('a'),
  });
  const b = new Connection(lb, {
    app: 'mensadux',
    hello: { role: 'table', capabilities: [] },
    onMessage: (m) => got.push(m),
    onStateRequest: () => stateRequests.push('b'),
  });
  return { a, b, got, stateRequests, la, lb };
}

describe('Connection', () => {
  it('exchanges hellos and delivers parsed messages', async () => {
    const { a, b, got } = pair();
    a.start();
    b.start();
    await tick();
    expect(b.peer?.app).toBe('ludidux');
    expect(a.peer?.role).toBe('table');
    a.send('ludidux.turn', { seat: 'p1', round: 1 });
    a.send('ludidux.future-thing', {});
    await tick();
    expect(got.map((m) => m.type)).toEqual(['ludidux.turn']);
  });

  it('asks for state on a gap', async () => {
    let dropNext = false;
    const { a, b, got, stateRequests } = pair((v, from) => {
      if (from === 'a' && dropNext) {
        dropNext = false;
        return true;
      }
      return false;
    });
    a.start();
    b.start();
    await tick();
    a.send('ludidux.turn', { seat: 'p1', round: 1 });
    dropNext = true;
    a.send('ludidux.turn', { seat: 'p2', round: 1 });
    a.send('ludidux.turn', { seat: 'p3', round: 1 });
    await tick();
    await tick();
    expect(got.map((m) => (m.data as { seat: string }).seat)).toEqual(['p1', 'p3']);
    expect(stateRequests).toEqual(['a']);
  });

  it('asks for state when the peer restarts with a new epoch', async () => {
    const [la, lb] = memoryLinkPair();
    const requests: string[] = [];
    const b = new Connection(lb, { app: 'mensadux', hello: { role: 'table' }, onMessage: () => {} });
    const a1 = new Connection(la, { app: 'ludidux', hello: { role: 'host' }, onMessage: () => {}, onStateRequest: () => requests.push('a1') });
    a1.start();
    await tick();
    // Ludidux table restarts on the same link with a fresh sender/epoch.
    const a2 = new Connection(la, { app: 'ludidux', hello: { role: 'host' }, onMessage: () => {}, onStateRequest: () => requests.push('a2') });
    a2.start();
    await tick();
    await tick();
    expect(requests.length).toBeGreaterThan(0);
  });

  it('refuses an incompatible peer', async () => {
    const [la, lb] = memoryLinkPair();
    const reasons: string[] = [];
    const b = new Connection(lb, { app: 'mensadux', hello: { role: 'table' }, onMessage: () => {}, onIncompatible: (r) => reasons.push(r) });
    const a = new Connection(la, { app: 'ludidux', hello: { role: 'host' }, onMessage: () => {}, protocolVersion: '9.0.0' });
    a.start();
    await tick();
    expect(reasons).toHaveLength(1);
    expect(b.peer).toBeUndefined();
  });
});
