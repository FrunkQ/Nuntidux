/**
 * Placeholders first (R7, provisional): every endpoint kind gets an interface
 * and a stub before any real driver. Real drivers come when hardware is
 * chosen. A fake screen needs no code: it is any browser window that sends
 * projector_hello.
 */
import type { Camera } from '../families/camera.js';
import type { PlaneRect } from '../geometry.js';
import type { DataOf } from '../messages.js';

// ---------- devices (card handler, lights, sound...) ----------

export interface DeviceCommand {
  capability: string;
  params: Record<string, unknown>;
}

export interface DeviceDriver {
  readonly id: string;
  readonly capabilities: readonly string[];
  readonly stub: boolean;
  handle(cmd: DeviceCommand): Promise<DataOf<'device.result'>>;
  stop(): Promise<void>;
}

/** Logs what it was asked to do and reports success. Optional `report` fakes what the device would report. */
export class LoggingDevice implements DeviceDriver {
  readonly stub = true;
  readonly log: { at: number; cmd: DeviceCommand | 'stop' }[] = [];

  constructor(
    readonly id: string,
    readonly capabilities: readonly string[],
    private report?: (cmd: DeviceCommand) => Record<string, unknown> | undefined,
    private now: () => number = Date.now,
  ) {}

  async handle(cmd: DeviceCommand): Promise<DataOf<'device.result'>> {
    this.log.push({ at: this.now(), cmd });
    if (!this.capabilities.includes(cmd.capability)) {
      return { ok: false, error: `${this.id} cannot ${cmd.capability}` };
    }
    const reported = this.report?.(cmd);
    return reported ? { ok: true, reported } : { ok: true };
  }

  async stop(): Promise<void> {
    this.log.push({ at: this.now(), cmd: 'stop' });
  }
}

/** A fake card shuffler: logs, and reports a shuffled order when asked to shuffle a list of cards. */
export function fakeShuffler(id = 'fake-shuffler', rng: () => number = Math.random): LoggingDevice {
  return new LoggingDevice(id, ['deal', 'collect', 'shuffle', 'flip'], (cmd) => {
    if (cmd.capability !== 'shuffle' || !Array.isArray(cmd.params['cards'])) return undefined;
    const order = [...(cmd.params['cards'] as unknown[])];
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    return { order };
  });
}

// ---------- dice and pucks: buttons ----------

/** Fake dice: a button that produces a dice.roll payload. */
export class FakeDice {
  constructor(readonly device: string, private rng: () => number = Math.random) {}

  roll(seat: string, dice: readonly string[]): DataOf<'dice.roll'> {
    return {
      seat,
      device: this.device,
      dice: dice.map((die) => {
        const sides = Number(/^d(\d+)$/.exec(die)?.[1] ?? 6);
        return { die, value: 1 + Math.floor(this.rng() * sides) };
      }),
    };
  }
}

/** Fake puck: a button per table command. */
export function fakePuckPress(seat: string, cmd: DataOf<'table.command'>['cmd']): DataOf<'table.command'> {
  return { seat, cmd };
}

// ---------- cameras ----------

export interface CameraDriver {
  describe(): Camera;
  snapshot(region?: PlaneRect): Promise<DataOf<'camera.snapshot'>>;
}

/**
 * Fake camera: the image comes from a render function the app supplies, such
 * as Ludidux's mockup board, so recognition can be tested with no camera.
 */
export class FakeCamera implements CameraDriver {
  constructor(
    private camera: Camera,
    private render: (region: PlaneRect) => Promise<{ imageRef: string; width: number; height: number }>,
    private planeRect: PlaneRect,
    private now: () => number = Date.now,
  ) {}

  describe(): Camera {
    return this.camera;
  }

  async snapshot(region: PlaneRect = this.planeRect): Promise<DataOf<'camera.snapshot'>> {
    const img = await this.render(region);
    return {
      camera: this.camera.id,
      ts: this.now(),
      imageRef: img.imageRef,
      width: img.width,
      height: img.height,
      mmPerPixel: region.width / img.width,
      planeRect: region,
      handsClear: 1,
    };
  }
}
