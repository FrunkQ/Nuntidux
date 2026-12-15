/**
 * Screen routing (round 3, R4, R5), run by whichever app hosts the session
 * (Mappadux's GM or the Ludidux table). Mensadux, when present, supplies the
 * table mode and the surface calibrations.
 *
 * - Every screen has one base slot, held by one app's view (or nobody: black),
 *   with guide layers from any app on top.
 * - The mode picks the default holder; the host can override; an app can ask
 *   for or release a slot; a screen goes black if its holder drops.
 * - Views come from an allowlist only, and every entry declares its audience.
 *   Only public views may sit in a base slot or guide layer. Unlabelled views
 *   are treated as private and refused.
 * - project.* without screenId goes to every screen with a table surface.
 */
import type { CommandResult } from '../envelope.js';
import type { Audience } from '../families/common.js';
import type { ProjectorHello, Surface } from '../families/screen.js';
import type { Homography, PlaneRect } from '../geometry.js';
import type { Role } from '../hello.js';

export interface ViewEntry {
  id: string;
  /** The app whose view this is (mappadux, ludidux, mensadux...). */
  app: string;
  /** Where a screen frames it. Screens never frame an address a message names. */
  url: string;
  /** Required. A missing label is treated as private. */
  audience?: Audience;
  /** For audience seat: which seat. */
  seat?: string;
  /** Draws in plane mm, so it gets the surface warp (guide layers, Ludidux board view). */
  planeMm?: boolean;
}

export interface ScreenState {
  screenId: string;
  nodeId?: string;
  hello: ProjectorHello;
  surface?: Surface;
  holder: string | null;
  viewId: string | null;
  /** Set when the host or an app request moved it off the mode default. */
  overridden: boolean;
}

export interface ScreenRouterOptions {
  allowlist: readonly ViewEntry[];
  /** Mode name to the view that holds base slots by default, for example rpg -> mappadux map, boardgame -> ludidux board. */
  modeDefaults?: Record<string, string>;
  initialMode?: string;
  /** Whether an app may take a slot another app holds. Default: never, except the host. */
  allowTakeover?: (ctx: { mode: string | undefined; screen: ScreenState; requester: string }) => boolean;
}

export interface Viewer {
  role: Role;
  seat?: string;
}

/** May this client see this view? Screens count as public, whatever their location. */
export function canSee(view: ViewEntry, viewer: Viewer): boolean {
  switch (view.audience) {
    case 'public':
      return true;
    case 'gm':
      return viewer.role === 'gm';
    case 'seat':
      return viewer.role === 'player' && view.seat !== undefined && viewer.seat === view.seat;
    default:
      return false;
  }
}

export class ScreenRouter {
  private screens = new Map<string, ScreenState>();
  private views = new Map<string, ViewEntry>();
  private connectedApps = new Set<string>();
  private mode: string | undefined;

  constructor(private opts: ScreenRouterOptions) {
    for (const v of opts.allowlist) this.views.set(v.id, v);
    this.mode = opts.initialMode;
  }

  view(viewId: string): ViewEntry | undefined {
    return this.views.get(viewId);
  }

  get currentMode(): string | undefined {
    return this.mode;
  }

  list(): ScreenState[] {
    return [...this.screens.values()];
  }

  screen(screenId: string): ScreenState | undefined {
    return this.screens.get(screenId);
  }

  tableScreens(): ScreenState[] {
    return this.list().filter((s) => s.surface !== undefined);
  }

  /** A screen announced itself (projector_hello). Repeated hellos (resize) keep its slot. */
  addScreen(hello: ProjectorHello, nodeId?: string): ScreenState {
    const existing = this.screens.get(hello.clientId);
    if (existing) {
      existing.hello = hello;
      if (hello.surface) existing.surface = { ...existing.surface, ...hello.surface };
      return existing;
    }
    const s: ScreenState = {
      screenId: hello.clientId,
      hello,
      holder: null,
      viewId: null,
      overridden: false,
    };
    const node = nodeId ?? hello.nodeId;
    if (node !== undefined) s.nodeId = node;
    if (hello.surface) s.surface = hello.surface;
    this.screens.set(s.screenId, s);
    this.applyDefault(s);
    return s;
  }

  removeScreen(screenId: string): void {
    this.screens.delete(screenId);
  }

  /** Stored surface alignment for a screen (from Mensadux, keyed by screenId). */
  setCalibration(screenId: string, warp: Homography, area?: PlaneRect): boolean {
    const s = this.screens.get(screenId);
    if (!s) return false;
    s.surface = { ...s.surface, warp, ...(area ? { area } : {}) };
    return true;
  }

  setMode(mode: string): void {
    this.mode = mode;
    for (const s of this.screens.values()) {
      s.overridden = false;
      this.applyDefault(s);
    }
  }

  appJoined(app: string): void {
    this.connectedApps.add(app);
    for (const s of this.screens.values()) if (s.holder === null && !s.overridden) this.applyDefault(s);
  }

  /** An app dropped: every slot it held goes black. */
  appLeft(app: string): string[] {
    this.connectedApps.delete(app);
    const blacked: string[] = [];
    for (const s of this.screens.values()) {
      if (s.holder === app) {
        s.holder = null;
        s.viewId = null;
        blacked.push(s.screenId);
      }
    }
    return blacked;
  }

  /**
   * An app (or the host, overriding) asks for a base slot. Without screenId
   * the request covers every screen with a table surface.
   */
  requestSlot(req: { app: string; viewId: string; screenId?: string }, opts: { byHost?: boolean } = {}): CommandResult {
    const view = this.views.get(req.viewId);
    if (!view) return { ok: false, error: `view ${req.viewId} is not on the allowlist` };
    if (view.audience !== 'public') {
      return { ok: false, error: `view ${req.viewId} is not public, so it cannot go in a screen's base slot` };
    }
    if (view.app !== req.app && !opts.byHost) return { ok: false, error: `view ${req.viewId} belongs to ${view.app}` };
    const targets = this.targets(req.screenId);
    if ('error' in targets) return { ok: false, error: targets.error };
    for (const s of targets.screens) {
      const free = s.holder === null || s.holder === view.app;
      if (!free && !opts.byHost && !(this.opts.allowTakeover?.({ mode: this.mode, screen: s, requester: req.app }) ?? false)) {
        return { ok: false, error: `screen ${s.screenId} is held by ${s.holder}` };
      }
    }
    for (const s of targets.screens) {
      s.holder = view.app;
      s.viewId = view.id;
      s.overridden = true;
    }
    return { ok: true };
  }

  /** Release: falls back to the mode default if its app is connected, else black. */
  releaseSlot(req: { app: string; screenId?: string }): CommandResult {
    const targets = req.screenId ? this.targets(req.screenId) : { screens: this.list() };
    if ('error' in targets) return { ok: false, error: targets.error };
    for (const s of targets.screens) {
      if (s.holder !== req.app) continue;
      s.holder = null;
      s.viewId = null;
      s.overridden = false;
      this.applyDefault(s, req.app);
    }
    return { ok: true };
  }

  /**
   * Where a project.* command goes. With screenId: that screen, which must
   * have a table surface. Without: every table screen (possibly none).
   */
  routeProject(data: { screenId?: string | undefined }): { screens: string[] } | { error: string } {
    const t = this.targets(data.screenId, true);
    if ('error' in t) return t;
    return { screens: t.screens.map((s) => s.screenId) };
  }

  /** Data for a screen.slots event. */
  slots(): { screens: { screenId: string; nodeId?: string; table: boolean; holder: string | null; viewId: string | null }[] } {
    return {
      screens: this.list().map((s) => ({
        screenId: s.screenId,
        ...(s.nodeId !== undefined ? { nodeId: s.nodeId } : {}),
        table: s.surface !== undefined,
        holder: s.holder,
        viewId: s.viewId,
      })),
    };
  }

  private targets(screenId: string | undefined, needSurface = false): { screens: ScreenState[] } | { error: string } {
    if (screenId === undefined) return { screens: this.tableScreens() };
    const s = this.screens.get(screenId);
    if (!s) return { error: `no screen ${screenId}` };
    if (needSurface && !s.surface) return { error: `screen ${screenId} has no table surface` };
    return { screens: [s] };
  }

  private applyDefault(s: ScreenState, except?: string): void {
    const viewId = this.mode !== undefined ? this.opts.modeDefaults?.[this.mode] : undefined;
    const view = viewId !== undefined ? this.views.get(viewId) : undefined;
    if (!view || view.audience !== 'public' || view.app === except || !this.connectedApps.has(view.app)) {
      s.holder = null;
      s.viewId = null;
      return;
    }
    s.holder = view.app;
    s.viewId = view.id;
  }
}
