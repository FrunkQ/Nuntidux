/**
 * PROVISIONAL (R7, 15 Dec; not yet answered by Mensadux).
 *
 * No hardware is assumed. A node is any running instance (browser tab, Pi
 * service, phone app, headless process) and offers any number of endpoints of
 * any kind. Role is separate from node: one node can be the host, a seat
 * device and a screen at once. The live topology is whatever joins; a saved
 * table profile only says what is expected and how it is calibrated. A missing
 * endpoint switches off only the features that need it, and says why.
 */
import type { Endpoint, EndpointKind, HelloParsed, Role } from '../hello.js';

export { bestCamera, coverageGaps, type CameraChoice } from './cameras.js';

export interface TopologyNode {
  nodeId: string;
  app: string;
  roles: Set<Role>;
  seat?: string;
  endpoints: Map<string, Endpoint>;
}

export interface LiveEndpoint extends Endpoint {
  nodeId: string;
}

export class Topology {
  private nodes = new Map<string, TopologyNode>();

  /**
   * Record a hello. Peers that do not send nodeId yet (pre-R7) are keyed by
   * the fallback id the transport gives (for example a connection id).
   */
  join(hello: HelloParsed, fallbackNodeId: string): TopologyNode {
    const nodeId = hello.nodeId ?? fallbackNodeId;
    let node = this.nodes.get(nodeId);
    if (!node) {
      node = { nodeId, app: hello.app, roles: new Set(), endpoints: new Map() };
      this.nodes.set(nodeId, node);
    }
    node.roles.add(hello.role);
    if (hello.seat !== undefined) node.seat = hello.seat;
    for (const e of hello.endpoints ?? []) node.endpoints.set(e.id, e);
    return node;
  }

  /** Add one endpoint announced outside hello (for example a screen's projector_hello). */
  addEndpoint(nodeId: string, endpoint: Endpoint): void {
    const node = this.nodes.get(nodeId);
    if (!node) throw new Error(`unknown node ${nodeId}`);
    node.endpoints.set(endpoint.id, endpoint);
  }

  removeEndpoint(nodeId: string, endpointId: string): void {
    this.nodes.get(nodeId)?.endpoints.delete(endpointId);
  }

  leave(nodeId: string): TopologyNode | undefined {
    const node = this.nodes.get(nodeId);
    this.nodes.delete(nodeId);
    return node;
  }

  node(nodeId: string): TopologyNode | undefined {
    return this.nodes.get(nodeId);
  }

  allNodes(): TopologyNode[] {
    return [...this.nodes.values()];
  }

  withRole(role: Role): TopologyNode[] {
    return this.allNodes().filter((n) => n.roles.has(role));
  }

  endpoints(kind?: EndpointKind): LiveEndpoint[] {
    const out: LiveEndpoint[] = [];
    for (const n of this.nodes.values()) {
      for (const e of n.endpoints.values()) if (!kind || e.kind === kind) out.push({ ...e, nodeId: n.nodeId });
    }
    return out;
  }
}

/** What a table is expected to have. Stored by Mensadux on the Pi; optional everywhere else. */
export interface TableProfile {
  id: string;
  name: string;
  expected: ExpectedEndpoint[];
}

export interface ExpectedEndpoint {
  /** The endpoint id it should join with. */
  id: string;
  kind: EndpointKind;
  /** Human label, for example "north camera" or "down projector". */
  label: string;
  /** Free-form calibration owned by whoever stores the profile (warp, coverage...). */
  calibration?: unknown;
}

export interface ProfileComparison {
  present: ExpectedEndpoint[];
  missing: ExpectedEndpoint[];
  /** Joined but not in the profile. Fine: discovery wins over configuration. */
  unexpected: LiveEndpoint[];
}

export function compareProfile(profile: TableProfile, topo: Topology): ProfileComparison {
  const live = topo.endpoints();
  const liveIds = new Set(live.map((e) => e.id));
  const expectedIds = new Set(profile.expected.map((e) => e.id));
  return {
    present: profile.expected.filter((e) => liveIds.has(e.id)),
    missing: profile.expected.filter((e) => !liveIds.has(e.id)),
    unexpected: live.filter((e) => !expectedIds.has(e.id)),
  };
}

/** A feature and what it needs; checked against the live topology. */
export interface FeatureNeed {
  feature: string;
  /** Human text, shown to players when it is off. */
  label: string;
  needs: { kind: EndpointKind; min?: number; filter?: (e: LiveEndpoint) => boolean; why: string }[];
}

export interface FeatureState {
  feature: string;
  on: boolean;
  /** Why it is off, in words players can read. */
  reasons: string[];
}

export function evaluateFeatures(needs: readonly FeatureNeed[], topo: Topology): FeatureState[] {
  return needs.map((f) => {
    const reasons: string[] = [];
    for (const n of f.needs) {
      const have = topo.endpoints(n.kind).filter((e) => (n.filter ? n.filter(e) : true)).length;
      if (have < (n.min ?? 1)) reasons.push(`${f.label} is off: ${n.why}`);
    }
    return { feature: f.feature, on: reasons.length === 0, reasons };
  });
}
