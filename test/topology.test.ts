import { describe, expect, it } from 'vitest';
import { Topology, bestCamera, compareProfile, coverageGaps, evaluateFeatures } from '../src/topology/index.js';
import { HelloSchema, rectToPolygon, type Camera } from '../src/index.js';

const h = (o: object) => HelloSchema.parse({ protocolVersion: '0.1.0', epoch: 'e', ...o });

describe('Topology (provisional, R7)', () => {
  it('builds the live topology from hellos; one node can hold many endpoints and roles', () => {
    const t = new Topology();
    t.join(h({ app: 'ludidux', role: 'host', nodeId: 'pc', endpoints: [{ id: 's1', kind: 'screen' }, { id: 's2', kind: 'screen' }, { id: 's3', kind: 'screen' }] }), 'conn-1');
    t.join(h({ app: 'ludidux', role: 'screen', nodeId: 'pc' }), 'conn-2');
    t.join(h({ app: 'mensadux', role: 'table' }), 'conn-3');
    expect(t.node('pc')?.roles).toEqual(new Set(['host', 'screen']));
    expect(t.endpoints('screen')).toHaveLength(3);
    expect(t.node('conn-3')?.app).toBe('mensadux');
    t.addEndpoint('conn-3', { id: 'cam-n', kind: 'camera' });
    expect(t.endpoints('camera')).toEqual([{ id: 'cam-n', kind: 'camera', nodeId: 'conn-3' }]);
    t.leave('pc');
    expect(t.endpoints('screen')).toHaveLength(0);
  });

  it('compares the live topology with a table profile', () => {
    const t = new Topology();
    t.join(h({ app: 'mensadux', role: 'table', nodeId: 'pi', endpoints: [{ id: 'cam-n', kind: 'camera' }, { id: 'rfid', kind: 'rfid' }] }), 'c');
    const cmp = compareProfile(
      { id: 'home', name: 'Home table', expected: [{ id: 'cam-n', kind: 'camera', label: 'north camera' }, { id: 'proj', kind: 'screen', label: 'down projector' }] },
      t,
    );
    expect(cmp.present.map((e) => e.id)).toEqual(['cam-n']);
    expect(cmp.missing.map((e) => e.label)).toEqual(['down projector']);
    expect(cmp.unexpected.map((e) => e.id)).toEqual(['rfid']);
  });

  it('switches off only the features whose endpoints are missing, and says why', () => {
    const t = new Topology();
    t.join(h({ app: 'mensadux', role: 'table', nodeId: 'pi', endpoints: [{ id: 'cam-n', kind: 'camera' }] }), 'c');
    const states = evaluateFeatures(
      [
        { feature: 'watch', label: 'Watching the table', needs: [{ kind: 'camera', why: 'no camera has joined' }] },
        { feature: 'guide', label: 'Table highlights', needs: [{ kind: 'screen', why: 'no screen shows on the table' }] },
      ],
      t,
    );
    expect(states).toEqual([
      { feature: 'watch', on: true, reasons: [] },
      { feature: 'guide', on: false, reasons: ['Table highlights is off: no screen shows on the table'] },
    ]);
  });
});

describe('cameras (provisional, R7)', () => {
  const cams: Camera[] = [
    { id: 'north', kind: 'overhead', audience: 'public', pxPerMm: 2.4, coverage: rectToPolygon({ x: 0, y: 0, width: 600, height: 800 }) },
    { id: 'south', kind: 'overhead', audience: 'public', pxPerMm: 3, coverage: rectToPolygon({ x: 400, y: 0, width: 600, height: 800 }) },
    { id: 'hand-p1', kind: 'private', audience: 'seat', seat: 'p1', pxPerMm: 9, coverage: rectToPolygon({ x: 0, y: 0, width: 1000, height: 800 }) },
    { id: 'tray', kind: 'closeup', audience: 'public', job: 'dice', pxPerMm: 6, coverage: rectToPolygon({ x: 900, y: 700, width: 100, height: 100 }) },
  ];

  it('picks the sharpest public camera covering a point, noting overlap', () => {
    const c = bestCamera(cams, { x: 500, y: 100 });
    expect(c?.camera.id).toBe('south');
    expect(c?.alsoCovering.map((x) => x.id)).toEqual(['north']);
    expect(bestCamera(cams, { x: 100, y: 100 })?.camera.id).toBe('north');
  });

  it('never uses a private camera or a one-job camera for something else', () => {
    expect(bestCamera(cams, { x: 950, y: 750 })?.camera.id).toBe('south');
    expect(bestCamera(cams, { x: 950, y: 750 }, 'dice')?.camera.id).toBe('tray');
  });

  it('reports uncovered points as unwatched', () => {
    expect(coverageGaps(cams, [{ x: 100, y: 100 }, { x: 1200, y: 100 }])).toEqual([{ x: 1200, y: 100 }]);
  });
});
