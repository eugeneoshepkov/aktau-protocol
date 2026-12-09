import { MAX_PIPE_DISTANCE } from '../config/ConnectionRules';
import {
  RESOURCE_FLOWS, getCapacity, getConsumption, relayAddsCapacity,
  type ResourceFlowConfig, type ResourceType
} from '../config/ResourceFlow';
import type { Building } from '../types';

interface RelayFeed {
  upstream: Building;
  relay: Building;
}

export interface SupplyAllocation {
  consumer: Building;
  producer: Building;
  resource: ResourceType;
  amount: number;
  path: Building[]; // Consumer to provider, including any intermediate mains.
}

export interface PipeNetwork {
  suppliedBuildings: Map<ResourceType, Set<string>>;
  supplyAllocations: SupplyAllocation[];
  relayFeeds: Map<ResourceType, Map<string, RelayFeed>>;
}

function distanceSquared(a: Building, b: Building): number {
  return (a.gridX - b.gridX) ** 2 + (a.gridZ - b.gridZ) ** 2;
}

function inRange(a: Building, b: Building): boolean {
  const d = distanceSquared(a, b);
  return d > 0 && d <= MAX_PIPE_DISTANCE ** 2;
}

function connectRelays(producers: Building[], relays: Building[]): Map<string, RelayFeed> {
  const feeds = new Map<string, RelayFeed>();
  const queue = [...producers];
  for (const upstream of queue) {
    const downstream = relays.filter(relay => !feeds.has(relay.id) && inRange(upstream, relay))
      .sort((a, b) => distanceSquared(upstream, a) - distanceSquared(upstream, b));
    for (const relay of downstream) {
      feeds.set(relay.id, { upstream, relay });
      queue.push(relay);
    }
  }
  return feeds;
}

function findRoutes(consumer: Building, providers: Building[], relays: Building[], resource: ResourceType): SupplyAllocation[] {
  const routes: SupplyAllocation[] = [];
  const remaining = new Set(providers);
  const visited = new Set([consumer.id]);
  const paths = [[consumer]];
  const amount = getConsumption(consumer.type, resource);
  for (const path of paths) {
    const current = path[path.length - 1];
    for (const producer of remaining) {
      if (inRange(current, producer)) {
        routes.push({ consumer, producer, resource, amount, path: [...path, producer] });
        remaining.delete(producer);
      }
    }
    if (!remaining.size) break;
    for (const relay of relays) {
      if (!visited.has(relay.id) && inRange(current, relay)) {
        visited.add(relay.id);
        paths.push([...path, relay]);
      }
    }
  }
  return routes.sort((a, b) => a.path.length - b.path.length ||
    distanceSquared(consumer, a.producer) - distanceSquared(consumer, b.producer));
}

function allocateFlow(buildings: readonly Building[], flow: ResourceFlowConfig, network: PipeNetwork): void {
  const { resource, consumerPriority } = flow;
  const producers = buildings.filter(b => flow.producers.includes(b.type) &&
    (b.type !== 'distiller' || (network.suppliedBuildings.get('seawater')?.has(b.id) &&
      network.suppliedBuildings.get('heat')?.has(b.id))));
  const feeds = connectRelays(producers, buildings.filter(b => flow.relays.some(r => r.type === b.type)));
  network.relayFeeds.set(resource, feeds);
  const relays = [...feeds.values()].map(feed => feed.relay);
  const providers = [...producers, ...relays.filter(b => relayAddsCapacity(b.type, resource))];
  const consumers = buildings.filter(b => flow.consumers.includes(b.type));
  const supplied = new Set<string>();
  network.suppliedBuildings.set(resource, supplied);
  if (!providers.length || !consumers.length) return;

  // Within a priority, the city's construction order preserves earlier service and survives a reload.
  consumers.sort((a, b) => consumerPriority[a.type]! - consumerPriority[b.type]!);
  const available = new Map(providers.map(p => [p, getCapacity(p.type, resource)]));
  const candidates = new Map<Building, SupplyAllocation[]>();
  const assignments = new Map<Building, SupplyAllocation>();
  for (const consumer of consumers) candidates.set(consumer, findRoutes(consumer, providers, relays, resource));

  function assign(route: SupplyAllocation): void {
    const old = assignments.get(route.consumer);
    if (old) available.set(old.producer, available.get(old.producer)! + old.amount);
    available.set(route.producer, available.get(route.producer)! - route.amount);
    assignments.set(route.consumer, route);
  }

  function connect(consumer: Building, visited: Set<Building>): boolean {
    const routes = candidates.get(consumer)!;
    for (const route of routes) {
      if (!visited.has(route.producer) && available.get(route.producer)! >= route.amount) {
        assign(route);
        return true;
      }
    }
    // Move an already served peer to another source when that frees a complete slot.
    // Failed searches leave every allocation intact. Higher-priority consumers keep their service.
    for (const route of routes) {
      if (visited.has(route.producer)) continue;
      visited.add(route.producer);
      for (const old of assignments.values()) {
        if (old.producer !== route.producer || available.get(route.producer)! + old.amount < route.amount) continue;
        if (connect(old.consumer, visited)) {
          assign(route);
          return true;
        }
      }
    }
    return false;
  }

  for (const consumer of consumers) {
    if (connect(consumer, new Set())) supplied.add(consumer.id);
  }
  network.supplyAllocations.push(...assignments.values());
}

export function allocatePipeNetwork(buildings: readonly Building[]): PipeNetwork {
  const network: PipeNetwork = {
    suppliedBuildings: new Map(), supplyAllocations: [], relayFeeds: new Map()
  };
  for (const flow of RESOURCE_FLOWS) allocateFlow(buildings, flow, network);
  return network;
}
