import { describe, expect, it } from 'vitest';
import {
  LatestOnly,
  PROTOCOL_VERSION,
  Sender,
  SeqTracker,
  applyHomography,
  catalogue,
  checkCompatible,
  checkData,
  edgeToPlane,
  parseMessage,
  peerHandles,
  polygonContains,
  rectToPolygon,
  HelloSchema,
} from '../src/index.js';

describe('version', () => {
  it('accepts the same major, and the same minor before 1.0', () => {
    expect(checkCompatible('1.2.0', '1.5.3').ok).toBe(true);
    expect(checkCompatible('1.2.0', '2.0.0').ok).toBe(false);
    expect(checkCompatible('0.1.0', '0.1.9').ok).toBe(true);
    expect(checkCompatible('0.1.0', '0.2.0').ok).toBe(false);
    expect(checkCompatible('0.1.0', 'banana').ok).toBe(false);
    expect(PROTOCOL_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

describe('envelope and parsing', () => {
  const s = new Sender('ludidux', 'epoch-1', () => 1000);

  it('stamps id, seq and ts, with seq going up by one', () => {
    const a = s.make('ludidux.turn', { seat: 'p1', round: 1 });
    const b = s.make('ludidux.turn', { seat: 'p2', round: 1 });
    expect(a.source).toBe('ludidux');
    expect(a.ts).toBe(1000);
    expect(b.seq).toBe(a.seq + 1);
    expect(a.id).not.toBe(b.id);
    expect(a.requestId).toBeUndefined();
  });

  it('parses a known message and fills defaults', () => {
    const r = parseMessage(s.make('scene.change', { sceneId: 'tavern' }));
    expect(r.status).toBe('ok');
    if (r.status === 'ok') {
      expect(r.message.data).toEqual({ sceneId: 'tavern', tags: [] });
      expect(r.def.family).toBe('game');
      expect(r.def.kind).toBe('event');
    }
  });

  it('ignores unknown types rather than failing', () => {
    const r = parseMessage(s.make('mensadux.something-new', { x: 1 }));
    expect(r.status).toBe('ignored');
  });

  it('rejects a bad envelope and bad data', () => {
    expect(parseMessage({ type: 'ludidux.turn' }).status).toBe('invalid');
    expect(parseMessage(s.make('ludidux.turn', { seat: 'p1' })).status).toBe('invalid');
  });

  it('requires requestId on commands and answers with the same requestId', () => {
    const bare = s.make('device.stop', {});
    expect(parseMessage(bare).status).toBe('invalid');
    const cmd = s.command('device.stop', {});
    expect(parseMessage(cmd).status).toBe('ok');
    const res = s.result(cmd, false, 'nothing to stop');
    expect(res.requestId).toBe(cmd.requestId);
    expect(parseMessage(res).status).toBe('ok');
  });

  it('checkData throws on our own mistakes', () => {
    expect(() => checkData('ludidux.alert', { level: 'loud', text: 'x' } as never)).toThrow();
    expect(checkData('ludidux.alert', { level: 'warn', text: 'x' })).toEqual({ level: 'warn', text: 'x' });
  });

  it('has a kind, family and schema for every catalogue entry', () => {
    for (const [type, def] of Object.entries(catalogue)) {
      expect(def.family, type).toBeTruthy();
      expect(['event', 'command', 'result', 'control']).toContain(def.kind);
    }
  });

  it('keeps the Mappadux screen names exactly', () => {
    for (const t of ['projector_hello', 'projector_bye', 'projector_role', 'projector_shutdown', 'view_placeholder', 'starmap_show']) {
      expect(catalogue).toHaveProperty(t);
    }
  });
});

describe('hello', () => {
  it('accepts a pre-R7 hello with no nodeId or endpoints', () => {
    const h = HelloSchema.parse({ app: 'mensadux', role: 'table', protocolVersion: '0.1.0', epoch: 'e' });
    expect(h.capabilities).toEqual([]);
  });

  it('accepts R7 endpoints with extra keys', () => {
    const h = HelloSchema.parse({
      app: 'ludidux',
      role: 'host',
      protocolVersion: '0.1.0',
      epoch: 'e',
      nodeId: 'taptop',
      endpoints: [{ id: 'scr-1', kind: 'screen', widthPx: 1920 }],
      capabilities: ['ludidux.*', 'dice.roll'],
    });
    expect(h.endpoints?.[0]).toMatchObject({ widthPx: 1920 });
    expect(peerHandles(h, 'ludidux.turn')).toBe(true);
    expect(peerHandles(h, 'dice.roll')).toBe(true);
    expect(peerHandles(h, 'camera.list')).toBe(false);
  });
});

describe('seq and epoch', () => {
  it('spots gaps, duplicates and a new epoch', () => {
    const t = new SeqTracker();
    expect(t.hello('a').kind).toBe('ok');
    expect(t.receive(1).kind).toBe('ok');
    expect(t.receive(2).kind).toBe('ok');
    expect(t.receive(2).kind).toBe('duplicate');
    expect(t.receive(5)).toEqual({ kind: 'gap', expected: 3, got: 5 });
    expect(t.receive(6).kind).toBe('ok');
    expect(t.hello('b')).toEqual({ kind: 'new-epoch', previous: 'a' });
    expect(t.receive(1).kind).toBe('ok');
  });

  it('LatestOnly drops stale pointer moves per key', () => {
    const l = new LatestOnly();
    expect(l.accept('p1', 3)).toBe(true);
    expect(l.accept('p1', 2)).toBe(false);
    expect(l.accept('p2', 1)).toBe(true);
    expect(l.accept('p1', 4)).toBe(true);
  });
});

describe('geometry', () => {
  it('maps edge mm onto the plane, wrapping round the perimeter', () => {
    // 1000 x 500 plane; run 0 along x from the origin, then up y, back, down.
    const pieces = [
      { fromMm: 0, toMm: 1000, from: { x: 0, y: 0 }, to: { x: 1000, y: 0 } },
      { fromMm: 1000, toMm: 1500, from: { x: 1000, y: 0 }, to: { x: 1000, y: 500 } },
      { fromMm: 1500, toMm: 2500, from: { x: 1000, y: 500 }, to: { x: 0, y: 500 } },
      { fromMm: 2500, toMm: 3000, from: { x: 0, y: 500 }, to: { x: 0, y: 0 } },
    ];
    expect(edgeToPlane(pieces, 3000, 250)).toEqual({ x: 250, y: 0 });
    expect(edgeToPlane(pieces, 3000, 1250)).toEqual({ x: 1000, y: 250 });
    expect(edgeToPlane(pieces, 3000, 3250)).toEqual({ x: 250, y: 0 });
  });

  it('applies a homography and tests polygons', () => {
    expect(applyHomography([2, 0, 10, 0, 2, 20, 0, 0, 1], { x: 1, y: 1 })).toEqual({ x: 12, y: 22 });
    const sq = rectToPolygon({ x: 0, y: 0, width: 10, height: 10 });
    expect(polygonContains(sq, { x: 5, y: 5 })).toBe(true);
    expect(polygonContains(sq, { x: 15, y: 5 })).toBe(false);
  });
});
