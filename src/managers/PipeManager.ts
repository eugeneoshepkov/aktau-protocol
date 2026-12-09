import type { Scene } from '@babylonjs/core/scene';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { gameState } from '../simulation/GameState';
import { allocatePipeNetwork, type PipeNetwork } from '../simulation/PipeNetwork';
import { getTileCenter } from '../grid/GridCoords';
import type { Building, BuildingType } from '../types';
import { BUILDING_CONSUMPTION } from '../types';
import {
  PIPE_VISUAL_CONFIG,
  MAX_PIPE_DISTANCE,
  BUILDING_REQUIREMENTS
} from '../config/ConnectionRules';
import {
  RESOURCE_FLOWS,
  type PipeType,
  type ResourceType,
  getCapacity,
  getResourcesReceivedViaPipes,
  getPipeType
} from '../config/ResourceFlow';

export interface PlacementImpact {
  building: Building;
  resources: ResourceType[];
}

interface LotPreview {
  lot: Building;
  network: PipeNetwork;
  connections: { water: boolean; heat: boolean };
  impact: PlacementImpact[];
}

interface InputReach {
  endpoints: Building[];
  spareCapacity: number;
  capacityByConsumer: Partial<Record<BuildingType, number>>;
}

function receives(network: PipeNetwork, building: Building, resource: ResourceType): boolean {
  return !!(network.suppliedBuildings.get(resource)?.has(building.id) ||
    network.relayFeeds.get(resource)?.has(building.id));
}

interface PipeData {
  mesh: Mesh;
  type: 'water' | 'heat';
}

interface PreviewPipe {
  mesh: Mesh;
  type: 'water' | 'heat';
}

const PIPE_CONNECTIONS = PIPE_VISUAL_CONFIG;

export interface BuildingConnection {
  building: Building;
  type: 'water' | 'heat';
  direction: 'outgoing' | 'incoming';
}

export interface PlacementFlowSummary {
  routes: { resource: ResourceType; points: Vector3[] }[];
  missing: PipeType[];
  restored: { building: Building; resources: ResourceType[]; missing: PipeType[] }[];
}

type SupplySnapshot = ReadonlyMap<string, readonly ResourceType[]>;

function pipeEndpoint(building: Building, type: PipeType): Vector3 {
  const point = getTileCenter(building.gridX, building.gridZ);
  point.y = type === 'heat' ? 0.42 : 0.3;
  return point;
}

// Keep hot and cold pipes visible side by side, even when their flows run in opposite directions.
export function heatLaneOffset(a: { x: number; z: number }, b: { x: number; z: number }) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const length = Math.hypot(dx, dz);
  const scale = (dx < 0 || (dx === 0 && dz < 0) ? -0.24 : 0.24) / (length || 1);
  return { x: -dz * scale, z: dx * scale };
}

export { PIPE_CONNECTIONS, MAX_PIPE_DISTANCE };

export class PipeManager {
  private scene: Scene;
  private pipes: Map<string, PipeData> = new Map();
  private previewPipes: PreviewPipe[] = [];
  private preview?: LotPreview;
  private readonly outcomes = new Map<string, Pick<LotPreview, 'connections' | 'impact'>>();
  private readonly inputReach = new Map<ResourceType, InputReach>();
  private materials: Map<string, StandardMaterial> = new Map();
  private previewMaterials: Map<string, StandardMaterial> = new Map();
  private visibleLayers = { water: false, heat: false };

  private network = allocatePipeNetwork([]);
  private readonly onLayoutChange = () => this.rebuildPipes();

  constructor(scene: Scene) {
    this.scene = scene;

    this.createMaterial('water', '#2F8D8D');
    this.createMaterial('heat', '#FF6B35');
    this.createPreviewMaterial('water', '#137aa7');
    this.createPreviewMaterial('heat', '#db5725');

    gameState.on('buildingPlaced', this.onLayoutChange);
    gameState.on('buildingRemoved', this.onLayoutChange);
  }

  public setVisibleLayers(water: boolean, heat: boolean): void {
    this.visibleLayers = { water, heat };
    for (const { mesh, type } of this.pipes.values()) mesh.setEnabled(this.visibleLayers[type]);
  }

  private createMaterial(name: string, color: string): void {
    const material = new StandardMaterial(`pipe_${name}`, this.scene);
    const c = Color3.FromHexString(color);
    material.diffuseColor = c;
    material.emissiveColor = c.scale(0.16);
    material.specularColor = Color3.Black();
    this.materials.set(name, material);
  }

  private createPreviewMaterial(name: string, color: string): void {
    const material = new StandardMaterial(`pipe_preview_${name}`, this.scene);
    material.disableLighting = true;
    material.emissiveColor = Color3.FromHexString(color);
    this.previewMaterials.set(name, material);
  }

  private projectLot(type: BuildingType, x: number, z: number): LotPreview {
    const cached = this.preview;
    if (cached?.lot.type === type && cached.lot.gridX === x && cached.lot.gridZ === z) return cached;
    const buildings = gameState.getBuildings();
    let id = 'virtual_preview';
    while (buildings.some(b => b.id === id)) id += '_';
    const lot: Building = { type, id, gridX: x, gridZ: z };
    const nearby = buildings.filter(b => (b.gridX - x) ** 2 + (b.gridZ - z) ** 2 <= MAX_PIPE_DISTANCE ** 2);
    // An isolated site cannot change the existing network; keep distant map searches cheap.
    const network = nearby.length ? allocatePipeNetwork([...buildings, lot]) : this.network;
    const connections = { water: false, heat: false };
    const impact: PlacementImpact[] = [];
    for (const flow of RESOURCE_FLOWS) {
      // For standalone sources the label describes nearby outlets, whether or not they need the new source.
      if (!BUILDING_CONSUMPTION[type] && flow.producers.includes(type)) {
        connections[flow.pipeType] ||= nearby.some(b =>
          flow.consumers.includes(b.type) || flow.relays.some(relay => relay.type === b.type));
      } else {
        connections[flow.pipeType] ||= receives(network, lot, flow.resource);
      }
    }
    if (network !== this.network) {
      for (const building of buildings) {
        const lost = this.receivedResources(building).filter(resource => !receives(network, building, resource));
        if (lost.length) impact.push({ building, resources: lost });
      }
    }
    return this.preview = { lot, network, connections, impact };
  }

  public getLotConnections(type: BuildingType, x: number, z: number): { water: boolean; heat: boolean } {
    return this.lotOutcome(type, x, z).connections;
  }

  public getPlacementImpact(type: BuildingType, x: number, z: number): PlacementImpact[] {
    return this.lotOutcome(type, x, z).impact;
  }

  private lotOutcome(type: BuildingType, x: number, z: number) {
    const key = type + ':' + x + ':' + z;
    const cached = this.outcomes.get(key);
    if (cached) return cached;
    const { connections, impact } = this.projectLot(type, x, z);
    const outcome = { connections, impact };
    this.outcomes.set(key, outcome);
    return outcome;
  }

  // Checking the whole grid for a suggestion should not allocate an entire hypothetical city
  // for every remote or capacity-limited lot. These necessary conditions never assume a route.
  private canReachInputs(type: BuildingType, x: number, z: number, protectExisting: boolean): boolean {
    const inputs = BUILDING_CONSUMPTION[type];
    if (!inputs) return true;
    return inputs.every(({ resource, amount }) => {
      const state = this.inputReach.get(resource);
      if (!state) return false;
      const capacity = protectExisting ? state.spareCapacity : state.capacityByConsumer[type] ?? 0;
      return capacity >= amount && state.endpoints.some(b => (b.gridX - x) ** 2 + (b.gridZ - z) ** 2 <= MAX_PIPE_DISTANCE ** 2);
    });
  }

  public isSuitableLot(type: BuildingType, x: number, z: number): boolean {
    if (!this.canReachInputs(type, x, z, true)) return false;
    const { connections, impact } = this.lotOutcome(type, x, z);
    const inputs = BUILDING_CONSUMPTION[type];
    const connected = inputs
      ? inputs.every(({ resource }) => connections[getPipeType(resource)])
      : connections.water || connections.heat;
    return connected && !impact.length;
  }

  public showConnectionPreview(type: BuildingType, x: number, z: number): Vector3[] {
    this.hideConnectionPreview();
    const lot: Building = { type, id: 'preview_building', gridX: x, gridZ: z };
    const drawn = new Set<string>();
    const positions = [getTileCenter(x, z)];
    const draw = (a: Building, b: Building, pipe: 'water' | 'heat') => {
      const key = pipe + [a.id, b.id].sort().join(':');
      if (drawn.has(key)) return;
      drawn.add(key);
      const start = getTileCenter(a.gridX, a.gridZ);
      // A mobile suggestion should frame this neighborhood, even if its pipes reach the coast.
      if (a.id === lot.id || b.id === lot.id) positions.push(start, getTileCenter(b.gridX, b.gridZ));
      start.y = 0.31;
      this.createPreviewPipe(start, b, pipe);
    };

    this.forEachPlacementPipe(lot, draw);
    return positions;
  }

  private forEachPlacementPipe(
    lot: Building,
    draw: (source: Building, target: Building, type: PipeType) => void
  ): void {
    const preview = this.projectLot(lot.type, lot.gridX, lot.gridZ);
    const drawPath = (path: Building[], resource: ResourceType) => {
      if (!path.includes(preview.lot)) return;
      for (let i = 1; i < path.length; i++) {
        const source = path[i - 1] === preview.lot ? lot : path[i - 1];
        const target = path[i] === preview.lot ? lot : path[i];
        draw(source, target, getPipeType(resource));
      }
    };
    for (const { resource, producer, path } of preview.network.supplyAllocations) {
      drawPath(this.relayInlet(resource, producer, preview.network).concat(path.slice(0, -1).reverse()), resource);
    }
    for (const [resource, feeds] of preview.network.relayFeeds) {
      for (const { relay } of feeds.values()) {
        drawPath(this.relayInlet(resource, relay, preview.network), resource);
      }
    }
  }

  public hideConnectionPreview(): void {
    for (const preview of this.previewPipes) {
      preview.mesh.dispose();
    }
    this.previewPipes = [];
  }

  private createPreviewPipe(
    hoverPos: { x: number; y: number; z: number },
    target: Building,
    type: 'water' | 'heat'
  ): void {
    const targetPos = getTileCenter(target.gridX, target.gridZ);
    targetPos.y = 0.3;

    const startPos = hoverPos;
    const endPos = targetPos;

    const direction = new Vector3(
      endPos.x - startPos.x,
      endPos.y - startPos.y,
      endPos.z - startPos.z
    );
    const length = direction.length();
    const lane = type === 'heat' ? heatLaneOffset(startPos, endPos) : { x: 0, z: 0 };

    const segmentLength = 0.36;
    const gapLength = 0.14;
    const totalSegmentLength = segmentLength + gapLength;
    const numSegments = Math.floor(length / totalSegmentLength);

    for (let i = 0; i < numSegments; i++) {
      const t = (i * totalSegmentLength + segmentLength / 2) / length;
      const segmentCenter = new Vector3(
        startPos.x + direction.x * t + lane.x,
        startPos.y + direction.y * t,
        startPos.z + direction.z * t + lane.z
      );

      const pipe = CreateCylinder(
        `preview_pipe_${this.previewPipes.length}`,
        {
          height: segmentLength,
          diameter: 0.13,
          tessellation: 6
        },
        this.scene
      );

      pipe.position = segmentCenter;

      pipe.rotation.set(Math.PI / 2, Math.atan2(direction.x, direction.z), 0);
      // These are map annotations. Keep them legible where a rooftop crosses a route.
      pipe.renderingGroupId = 1;

      pipe.material = this.previewMaterials.get(type) ?? null;
      pipe.isPickable = false;

      this.previewPipes.push({ mesh: pipe, type });
    }
  }

  public rebuildPipes(): void {
    this.preview = undefined;
    this.outcomes.clear();
    const buildings = gameState.getBuildings();
    this.network = allocatePipeNetwork(buildings);
    for (const flow of RESOURCE_FLOWS) {
      const producers = buildings.filter(b => flow.producers.includes(b.type) && this.isSupplied(b));
      const relays = this.network.relayFeeds.get(flow.resource)!;
      const endpoints = producers.concat([...relays.values()].map(feed => feed.relay));
      const capacity = endpoints.reduce((total, b) => total + getCapacity(b.type, flow.resource), 0);
      const allocations = this.network.supplyAllocations.filter(a => a.resource === flow.resource);
      const spareCapacity = capacity - allocations.reduce((total, a) => total + a.amount, 0);
      const capacityByConsumer: InputReach['capacityByConsumer'] = {};
      for (const type of flow.consumers) {
        capacityByConsumer[type] = spareCapacity + allocations.reduce((total, a) =>
          total + (flow.consumerPriority[a.consumer.type]! > flow.consumerPriority[type]! ? a.amount : 0), 0);
      }
      this.inputReach.set(flow.resource, { endpoints, spareCapacity, capacityByConsumer });
    }
    for (const { mesh } of this.pipes.values()) mesh.dispose();
    this.pipes.clear();
    for (const { resource, path } of this.network.supplyAllocations) {
      for (let i = 1; i < path.length; i++) this.createPipe(path[i], path[i - 1], getPipeType(resource));
    }
    for (const [resource, feeds] of this.network.relayFeeds) {
      for (const { upstream, relay } of feeds.values()) this.createPipe(upstream, relay, getPipeType(resource));
    }
  }

  /**
   * Check if a building is supplied with a specific resource
   */
  public isSuppliedWith(building: Building, resource: ResourceType): boolean {
    return receives(this.network, building, resource);
  }

  /**
   * Check if a building is fully supplied with all required resources
   */
  public isSupplied(building: Building): boolean {
    // Get resources this building receives via pipes (from centralized config)
    if (building.type === 'water_tank') return this.hasTankFeed(building);
    const resourcesViaPipes = getResourcesReceivedViaPipes(building.type);

    if (resourcesViaPipes.length === 0) {
      return true; // Buildings with no pipe requirements are always "supplied"
    }

    for (const resource of resourcesViaPipes) {
      if (!this.isSuppliedWith(building, resource)) {
        return false;
      }
    }
    return true;
  }

  private createPipe(from: Building, to: Building, type: 'water' | 'heat'): void {
    const pipeId = `pipe_${type}_${[from.id, to.id].sort().join('_')}`;

    if (this.pipes.has(pipeId)) {
      return;
    }

    const startPos = pipeEndpoint(from, type);
    const endPos = pipeEndpoint(to, type);

    const direction = endPos.subtract(startPos);
    const length = direction.length();
    const center = startPos.add(direction.scale(0.5));

    const pipe = CreateCylinder(
      pipeId,
      {
        height: length,
        diameter: 0.075,
        tessellation: 8
      },
      this.scene
    );

    if (type === 'heat') {
      const lane = heatLaneOffset(startPos, endPos);
      center.x += lane.x;
      center.z += lane.z;
    }
    pipe.position = center;

    pipe.rotation.set(Math.PI / 2, Math.atan2(direction.x, direction.z), 0);

    pipe.material = this.materials.get(type) ?? null;
    pipe.isPickable = false;
    pipe.setEnabled(this.visibleLayers[type]);

    this.pipes.set(pipeId, { mesh: pipe, type });
  }

  private receivedResources(building: Building): ResourceType[] {
    return RESOURCE_FLOWS.filter(
      ({ resource }) => this.isSuppliedWith(building, resource)
    ).map(({ resource }) => resource);
  }

  public getNetworkSnapshot() {
    const allocations = this.network.supplyAllocations.map(({ resource, producer, consumer, amount, path }) => ({
      resource, from: producer.id, to: consumer.id, amount,
      path: path.map((building) => building.id).reverse()
    }));
    const relayFeeds = [];
    for (const [resource, feeds] of this.network.relayFeeds) {
      for (const { upstream, relay } of feeds.values()) {
        relayFeeds.push({ resource, from: upstream.id, to: relay.id });
      }
    }
    return { allocations, relayFeeds };
  }

  public captureSupply(): SupplySnapshot {
    return new Map(gameState.getBuildings().map((b) => [b.id, this.receivedResources(b)]));
  }

  private missingInputs(building: Building): PipeType[] {
    const preview = building.id === 'virtual_preview'
      ? this.getLotConnections(building.type, building.gridX, building.gridZ)
      : undefined;
    if (building.type === 'water_tank') {
      const connected = preview ? preview.water || preview.heat : this.hasTankFeed(building);
      return connected ? [] : ['water', 'heat'];
    }
    return getResourcesReceivedViaPipes(building.type)
      .filter((resource) => preview ? !preview[getPipeType(resource)] : !this.isSuppliedWith(building, resource))
      .map(getPipeType);
  }

  private relayInlet(resource: ResourceType, target: Building, network = this.network): Building[] {
    const feeds = network.relayFeeds.get(resource);
    const path = [target];
    let feed = feeds?.get(target.id);
    while (feed) {
      path.push(feed.upstream);
      feed = feeds?.get(feed.upstream.id);
    }
    return path.reverse();
  }

  public getPlacementFlow(building: Building, before?: SupplySnapshot): PlacementFlowSummary {
    const routes: PlacementFlowSummary['routes'] = [];
    const restored = new Map<string, PlacementFlowSummary['restored'][number]>();
    if (before) {
      for (const lot of gameState.getBuildings()) {
        const previouslyReceived = before.get(lot.id);
        if (!previouslyReceived || lot.id === building.id) continue;
        const resources = this.receivedResources(lot).filter(
          (r) => !previouslyReceived.includes(r)
        );
        if (resources.length) {
          restored.set(lot.id, { building: lot, resources, missing: this.missingInputs(lot) });
        }
      }
    }
    const covered = new Set<string>();
    const addRoute = (resource: ResourceType, path: Building[]) => {
      const hops = path.slice(1).map((to, i) => `${resource}:${path[i].id}:${to.id}`);
      if (hops.every((key) => covered.has(key))) return;
      for (const key of hops) covered.add(key);
      routes.push({ resource, points: path.map((b) => pipeEndpoint(b, getPipeType(resource))) });
    };
    for (const { resource } of RESOURCE_FLOWS) {
      const feeds = this.network.relayFeeds.get(resource);
      const inlet = this.relayInlet(resource, building);
      for (const allocation of this.network.supplyAllocations) {
        if (allocation.resource !== resource) continue;
        const gained = restored.get(allocation.consumer.id)?.resources.includes(resource);
        if (!gained && !allocation.path.some((b) => b.id === building.id)) continue;
        const path = [...allocation.path].reverse();
        // Distribution capacity can come from a reservoir. Trace the pulse back to its water source.
        addRoute(resource, this.relayInlet(resource, allocation.producer).concat(path.slice(1)));
      }
      if (!feeds) continue;
      if (inlet.length > 1) addRoute(resource, inlet);
      for (const { upstream, relay } of feeds.values()) {
        if (restored.get(relay.id)?.resources.includes(resource))
          addRoute(resource, this.relayInlet(resource, relay));
        else if (upstream.id === building.id) addRoute(resource, [...inlet, relay]);
      }
    }
    return { routes, missing: this.missingInputs(building), restored: [...restored.values()] };
  }

  private hasTankFeed(tank: Building): boolean {
    for (const feeds of this.network.relayFeeds.values()) if (feeds.has(tank.id)) return true;
    return false;
  }

  public getConnectionsForBuilding(building: Building): BuildingConnection[] {
    const connections: BuildingConnection[] = [];
    const addSegment = (source: Building, target: Building, type: PipeType) => {
      if (source.id !== building.id && target.id !== building.id) return;
      const direction = target.id === building.id ? 'incoming' : 'outgoing';
      const other = direction === 'incoming' ? source : target;
      if (!connections.some((c) => c.building.id === other.id && c.direction === direction && c.type === type)) {
        connections.push({ building: other, type, direction });
      }
    };

    if (building.id === 'virtual_preview') {
      this.forEachPlacementPipe(building, addSegment);
    } else {
      for (const { resource, path } of this.network.supplyAllocations) {
        for (let i = 1; i < path.length; i++) addSegment(path[i], path[i - 1], getPipeType(resource));
      }
      for (const [resource, feeds] of this.network.relayFeeds) {
        for (const { upstream, relay } of feeds.values()) addSegment(upstream, relay, getPipeType(resource));
      }
    }
    return connections;
  }

  public isConnectedToReactor(building: Building): boolean {
    const preview = building.id === 'virtual_preview' ? this.projectLot(building.type, building.gridX, building.gridZ) : undefined;
    const target = preview?.lot ?? building;
    const network = preview?.network ?? this.network;
    if (target.type === 'water_tank') return this.relayInlet('heat', target, network)[0].type === 'reactor';
    return network.supplyAllocations.some((a) =>
      a.consumer.id === target.id && a.resource === 'heat' && a.producer.type === 'reactor'
    );
  }

  public isFullyOperational(building: Building): boolean {
    if (building.id === 'virtual_preview') {
      return this.wouldBeOperational(building.type, building.gridX, building.gridZ);
    }
    return this.isSupplied(building);
  }

  public wouldBeOperational(buildingType: BuildingType, gridX: number, gridZ: number): boolean {
    const inputs = BUILDING_CONSUMPTION[buildingType];
    if (buildingType === 'water_tank' || inputs) {
      if (!this.canReachInputs(buildingType, gridX, gridZ, false)) return false;
      const connections = this.getLotConnections(buildingType, gridX, gridZ);
      return inputs ? inputs.every(({ resource }) => connections[getPipeType(resource)]) :
        connections.water || connections.heat;
    }
    return true;
  }

  public getMissingConnections(building: Building): { type: BuildingType; resourceType: PipeType }[] {
    return this.missingInputs(building).map((resourceType) => {
      const primary = BUILDING_REQUIREMENTS[building.type].requiredInputs.find((r) => r.resourceType === resourceType);
      return primary ?? { type: resourceType === 'heat' ? 'reactor' : 'pump', resourceType };
    });
  }

  public dispose(): void {
    gameState.off('buildingPlaced', this.onLayoutChange);
    gameState.off('buildingRemoved', this.onLayoutChange);
    this.hideConnectionPreview();
    for (const pipeData of this.pipes.values()) {
      pipeData.mesh.dispose();
    }
    this.pipes.clear();
    for (const mat of this.materials.values()) {
      mat.dispose();
    }
    this.materials.clear();
    for (const mat of this.previewMaterials.values()) {
      mat.dispose();
    }
    this.previewMaterials.clear();
  }
}
