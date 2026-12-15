import { describe, expect, it } from 'vitest';
import { FakeCamera, FakeDice, LoggingDevice, fakePuckPress, fakeShuffler } from '../src/stubs/index.js';
import { checkData } from '../src/index.js';

describe('placeholder drivers', () => {
  it('fake dice produce a valid dice.roll', () => {
    const d = new FakeDice('fake-d1', () => 0.999);
    const roll = d.roll('p1', ['d6', 'd20']);
    expect(roll.dice.map((x) => x.value)).toEqual([6, 20]);
    expect(checkData('dice.roll', roll)).toEqual(roll);
  });

  it('fake pucks produce a valid table.command', () => {
    expect(checkData('table.command', fakePuckPress('p2', 'endTurn'))).toEqual({ seat: 'p2', cmd: 'endTurn' });
  });

  it('a logging device records commands and refuses what it cannot do', async () => {
    const dev = new LoggingDevice('lamp', ['light'], undefined, () => 7);
    expect(await dev.handle({ capability: 'light', params: { on: true } })).toEqual({ ok: true });
    expect((await dev.handle({ capability: 'shuffle', params: {} })).ok).toBe(false);
    await dev.stop();
    expect(dev.log.map((l) => (l.cmd === 'stop' ? 'stop' : l.cmd.capability))).toEqual(['light', 'shuffle', 'stop']);
  });

  it('the fake shuffler reports the order it produced', async () => {
    const s = fakeShuffler('shuf', () => 0);
    const r = await s.handle({ capability: 'shuffle', params: { cards: ['a', 'b', 'c'] } });
    expect(r.ok).toBe(true);
    expect([...(r.reported?.['order'] as string[])].sort()).toEqual(['a', 'b', 'c']);
    expect(checkData('device.result', r)).toEqual(r);
  });

  it('the fake camera renders from a supplied board image', async () => {
    const cam = new FakeCamera(
      { id: 'fake-overhead', kind: 'overhead', audience: 'public' },
      async () => ({ imageRef: 'mock://board.png', width: 1000, height: 800 }),
      { x: 0, y: 0, width: 500, height: 400 },
      () => 42,
    );
    const snap = await cam.snapshot();
    expect(snap).toMatchObject({ camera: 'fake-overhead', mmPerPixel: 0.5, handsClear: 1, ts: 42 });
    expect(checkData('camera.snapshot', snap)).toEqual(snap);
  });
});
