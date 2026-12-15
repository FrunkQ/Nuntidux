import { describe, expect, it } from 'vitest';
import { ScreenRouter, canSee, type ViewEntry } from '../src/screen/index.js';
import type { ProjectorHello } from '../src/index.js';

const views: ViewEntry[] = [
  { id: 'mappadux.map', app: 'mappadux', url: 'https://mappadux.example/projector', audience: 'public' },
  { id: 'ludidux.board', app: 'ludidux', url: 'https://ludidux.example/board', audience: 'public', planeMm: true },
  { id: 'ludidux.hand.p1', app: 'ludidux', url: 'https://ludidux.example/hand', audience: 'seat', seat: 'p1' },
  { id: 'mappadux.gm', app: 'mappadux', url: 'https://mappadux.example/gm', audience: 'gm' },
  { id: 'mystery', app: 'ludidux', url: 'https://ludidux.example/x' },
];

function hello(id: string, table: boolean): ProjectorHello {
  return {
    clientId: id,
    setupName: id,
    pixelsPerSquare: 100,
    canvasWidth: 1920,
    canvasHeight: 1080,
    ...(table ? { surface: {} } : {}),
  };
}

function router() {
  const r = new ScreenRouter({ allowlist: views, modeDefaults: { rpg: 'mappadux.map', boardgame: 'ludidux.board' }, initialMode: 'boardgame' });
  r.appJoined('ludidux');
  r.appJoined('mappadux');
  r.addScreen(hello('proj-1', true), 'games-pc');
  r.addScreen(hello('proj-2', true), 'games-pc');
  r.addScreen(hello('tv', false), 'tv-box');
  return r;
}

describe('ScreenRouter', () => {
  it('gives every new screen the mode default holder', () => {
    const r = router();
    expect(r.list().map((s) => s.holder)).toEqual(['ludidux', 'ludidux', 'ludidux']);
    r.setMode('rpg');
    expect(r.list().map((s) => s.viewId)).toEqual(['mappadux.map', 'mappadux.map', 'mappadux.map']);
  });

  it('groups screens by node, not one per machine', () => {
    const r = router();
    expect(r.slots().screens.filter((s) => s.nodeId === 'games-pc')).toHaveLength(2);
  });

  it('sends project.* without screenId to every table screen, and refuses a screen with no surface', () => {
    const r = router();
    expect(r.routeProject({})).toEqual({ screens: ['proj-1', 'proj-2'] });
    expect(r.routeProject({ screenId: 'proj-2' })).toEqual({ screens: ['proj-2'] });
    expect(r.routeProject({ screenId: 'tv' })).toHaveProperty('error');
  });

  it('routes nowhere when there are no table screens', () => {
    const r = new ScreenRouter({ allowlist: views });
    expect(r.routeProject({})).toEqual({ screens: [] });
  });

  it('refuses private, unlabelled and unknown views in a base slot', () => {
    const r = router();
    expect(r.requestSlot({ app: 'ludidux', viewId: 'ludidux.hand.p1', screenId: 'tv' }).ok).toBe(false);
    expect(r.requestSlot({ app: 'mappadux', viewId: 'mappadux.gm', screenId: 'tv' }).ok).toBe(false);
    expect(r.requestSlot({ app: 'ludidux', viewId: 'mystery', screenId: 'tv' }).ok).toBe(false);
    expect(r.requestSlot({ app: 'ludidux', viewId: 'https://evil.example', screenId: 'tv' }).ok).toBe(false);
  });

  it('does not let an app take a slot another app holds, but the host can override', () => {
    const r = router();
    expect(r.requestSlot({ app: 'mappadux', viewId: 'mappadux.map', screenId: 'tv' })).toMatchObject({ ok: false });
    expect(r.requestSlot({ app: 'mappadux', viewId: 'mappadux.map', screenId: 'tv' }, { byHost: true })).toEqual({ ok: true });
    expect(r.screen('tv')?.holder).toBe('mappadux');
  });

  it('honours a takeover policy', () => {
    const r = new ScreenRouter({
      allowlist: views,
      modeDefaults: { boardgame: 'ludidux.board' },
      initialMode: 'boardgame',
      allowTakeover: ({ mode, requester }) => mode === 'boardgame' && requester === 'mappadux',
    });
    r.appJoined('ludidux');
    r.addScreen(hello('tv', false));
    expect(r.requestSlot({ app: 'mappadux', viewId: 'mappadux.map', screenId: 'tv' }).ok).toBe(true);
  });

  it('goes black when the holder drops, and back to the default when it returns', () => {
    const r = router();
    expect(r.appLeft('ludidux')).toEqual(['proj-1', 'proj-2', 'tv']);
    expect(r.screen('proj-1')?.holder).toBeNull();
    r.appJoined('ludidux');
    expect(r.screen('proj-1')?.holder).toBe('ludidux');
  });

  it('release falls back to the mode default or black', () => {
    const r = router();
    r.requestSlot({ app: 'mappadux', viewId: 'mappadux.map', screenId: 'tv' }, { byHost: true });
    r.releaseSlot({ app: 'mappadux', screenId: 'tv' });
    expect(r.screen('tv')?.holder).toBe('ludidux');
    r.releaseSlot({ app: 'ludidux' });
    expect(r.list().every((s) => s.holder === null)).toBe(true);
  });

  it('keeps the slot and adds the warp on a repeat hello or calibration', () => {
    const r = router();
    r.addScreen({ ...hello('proj-1', true), canvasWidth: 1280 });
    expect(r.screen('proj-1')?.holder).toBe('ludidux');
    expect(r.setCalibration('proj-1', [1, 0, 0, 0, 1, 0, 0, 0, 1])).toBe(true);
    expect(r.screen('proj-1')?.surface?.warp).toBeDefined();
    expect(r.setCalibration('nope', [1, 0, 0, 0, 1, 0, 0, 0, 1])).toBe(false);
  });
});

describe('canSee', () => {
  const [, , hand, gm, unlabelled] = views as [ViewEntry, ViewEntry, ViewEntry, ViewEntry, ViewEntry];
  it('keeps seat views to that seat and gm views to the GM', () => {
    expect(canSee(hand, { role: 'player', seat: 'p1' })).toBe(true);
    expect(canSee(hand, { role: 'player', seat: 'p2' })).toBe(false);
    expect(canSee(hand, { role: 'screen' })).toBe(false);
    expect(canSee(hand, { role: 'host' })).toBe(false);
    expect(canSee(gm, { role: 'gm' })).toBe(true);
    expect(canSee(gm, { role: 'screen' })).toBe(false);
    expect(canSee(unlabelled, { role: 'gm' })).toBe(false);
  });
});
