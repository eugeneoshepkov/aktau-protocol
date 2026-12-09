import type { Scene } from '@babylonjs/core/scene';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Animation } from '@babylonjs/core/Animations/animation';
import { EasingFunction, BackEase } from '@babylonjs/core/Animations/easing';
import { gameState } from '../simulation/GameState';
import { GridManager } from '../grid/GridManager';
import { getTileCenter, type GridPosition } from '../grid/GridCoords';
import { buildingQuarterTurns, CityModels } from '../models/CityModels';
import { decorManager } from './DecorManager';
import { feedbackManager } from '../ui/FeedbackManager';
import { soundManager } from './SoundManager';
import { BUILDING_COSTS, type Building, type BuildingType, type Resources } from '../types';
import type { ParticleManager } from '../effects/ParticleManager';
import { PlacementFlow } from '../effects/PlacementFlow';
import { HomeMoveIn } from '../effects/HomeMoveIn';
import type { PipeManager, PlacementFlowSummary } from './PipeManager';
import { t, td } from '../i18n';

type PreviewState = 'valid' | 'invalid' | 'inefficient';
type SelectionListener = (type: BuildingType | null, lot?: GridPosition, requireConfirmation?: boolean) => void;

export class BuildingManager {
  private scene: Scene;
  private gridManager: GridManager;
  private particleManager: ParticleManager | null = null;
  private readonly pipes: PipeManager;
  private readonly placementFlow: PlacementFlow;
  private moveIns?: HomeMoveIn;
  private models: CityModels;
  private meshes = new Map<string, Mesh>();
  private civicMesh: Mesh | null = null;
  private highlightedBuildings = new Set<Mesh>();
  private highlightTimeout?: number;
  private selectedBuildingType: BuildingType | null = null;
  private readonly selectionListeners = new Set<SelectionListener>();
  private demolishMode: boolean = false;
  private onDemolishModeChangeCallback: ((enabled: boolean) => void) | null = null;

  private ghostMesh: Mesh | null = null;
  private ghostStyle = '';
  private previewMaterials: Record<PreviewState, StandardMaterial>;

  constructor(scene: Scene, gridManager: GridManager, pipes: PipeManager) {
    this.scene = scene;
    this.gridManager = gridManager;
    this.pipes = pipes;
    this.placementFlow = new PlacementFlow(scene);
    this.models = CityModels.forScene(scene);
    this.previewMaterials = {
      valid: this.previewMaterial('valid', '#70deaa'),
      invalid: this.previewMaterial('invalid', '#f77559'),
      inefficient: this.previewMaterial('inefficient', '#e8be74')
    };
    gameState.on('buildingPlaced', this.handlePlacement);
    gameState.on('buildingRemoved', this.handleRemoval);
    gameState.on('housingRetrofit', this.handleRetrofit);
    gameState.on('homeSettled', this.handleSettlement);
    gameState.on('civicProjectChange', this.syncCivicProject);
    this.syncCivicProject();
  }

  public setParticleManager(pm: ParticleManager): void {
    this.particleManager = pm;
  }

  public enableMoveIns(): void {
    this.moveIns ??= new HomeMoveIn(this.scene);
  }

  private previewMaterial(state: PreviewState, color: string): StandardMaterial {
    const material = new StandardMaterial('preview-' + state, this.scene);
    material.diffuseColor = Color3.FromHexString(color);
    material.emissiveColor = material.diffuseColor.scale(0.28);
    material.alpha = 0.64;
    return material;
  }

  private positionModel(mesh: Mesh, type: BuildingType, x: number, z: number) {
    const center = getTileCenter(x, z);
    mesh.position.set(center.x, 0.15, center.z);
    mesh.rotation.y = buildingQuarterTurns(type, x, z) * Math.PI / 2;
  }

  public showGhostPreview(
    type: BuildingType,
    x: number,
    z: number,
    canPlace: boolean,
    wouldBeOperational: boolean
  ): void {
    const variant = type === 'microrayon' ? (x * 5 + z) % 3 : 0;
    const style = type + variant;
    if (!this.ghostMesh || this.ghostStyle !== style) {
      this.hideGhostPreview();
      this.ghostMesh = this.models.create(type, 'preview-' + type, variant);
      this.ghostMesh.useVertexColors = false;
      this.ghostMesh.isPickable = false;
      this.ghostMesh.receiveShadows = false;
      this.ghostStyle = style;
    }
    this.positionModel(this.ghostMesh, type, x, z);
    this.ghostMesh.material =
      this.previewMaterials[!canPlace ? 'invalid' : wouldBeOperational ? 'valid' : 'inefficient'];
  }

  public hideGhostPreview(): void {
    this.ghostMesh?.dispose();
    this.ghostMesh = null;
    this.ghostStyle = '';
  }

  public selectBuildingType(type: BuildingType | null, lot?: GridPosition, requireConfirmation = false): void {
    this.selectedBuildingType = type;
    console.log(`Selected building: ${type ?? 'none'}`);
    for (const listener of this.selectionListeners) listener(type, lot, requireConfirmation);
  }

  public onSelectionChange(callback: SelectionListener): void {
    this.selectionListeners.add(callback);
  }

  public getSelectedBuildingType(): BuildingType | null {
    return this.selectedBuildingType;
  }

  public setDemolishMode(enabled: boolean): void {
    this.demolishMode = enabled;
    // Exit building selection when entering demolish mode
    if (enabled && this.selectedBuildingType) {
      this.selectBuildingType(null);
    }
    this.onDemolishModeChangeCallback?.(enabled);
  }

  public isDemolishMode(): boolean {
    return this.demolishMode;
  }

  public onDemolishModeChange(callback: (enabled: boolean) => void): void {
    this.onDemolishModeChangeCallback = callback;
  }

  public tryPlaceBuilding(gridX: number, gridZ: number): boolean {
    if (!this.selectedBuildingType) {
      console.log('No building type selected');
      return false;
    }

    const check = this.checkPlacement(gridX, gridZ);

    if (!check.canPlace) {
      gameState.recordBuildRejected(this.selectedBuildingType, check.reason ?? 'Invalid lot', { x: gridX, z: gridZ });
      console.log(`Cannot place building: ${check.reason}`);
      feedbackManager.showPlacementError(
        check.reason ?? 'Cannot place here',
        this.selectedBuildingType
      );
      soundManager.play('error');
      return false;
    }

    const supplyBefore = this.pipes.captureSupply();
    // Successful placement calculates the flow synchronously before the city checkpoints.
    let supply!: PlacementFlowSummary;
    const building = gameState.placeBuilding(this.selectedBuildingType, gridX, gridZ, placed => {
      supply = this.pipes.getPlacementFlow(placed, supplyBefore);
      return supply.missing;
    });
    if (!building) {
      gameState.recordBuildRejected(this.selectedBuildingType, 'Placement unavailable', { x: gridX, z: gridZ });
      console.log('Failed to place building');
      return false;
    }

    // All placement listeners, including pipe allocation, have finished at this point.
    this.hideGhostPreview();
    this.gridManager.hideHighlight();
    this.pipes.hideConnectionPreview();
    const mesh = this.meshes.get(building.id);
    if (mesh && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.particleManager?.createDust(mesh.position.clone());
      this.playSquashStretchAnimation(mesh);
    }
    this.placementFlow.play(building, supply);
    const sound = building.type === 'thermal_plant' ? 'reactor' : building.type;
    soundManager.play(supply.missing.length ? 'build' : sound);
    return true;
  }

  public tryDemolishBuilding(gridX: number, gridZ: number): boolean {
    if (!this.demolishMode) {
      return false;
    }

    const building = gameState.getBuildingAt(gridX, gridZ);
    if (!building) {
      soundManager.play('error');
      return false;
    }

    // Cannot demolish the reactor
    if (building.type === 'reactor') {
      feedbackManager.showToast(t('build.demolish.reactor'), 'error');
      soundManager.play('error');
      return false;
    }

    // Calculate 50% refund of base cost
    const baseCost = BUILDING_COSTS[building.type];
    const refund: Partial<Resources> = {};
    for (const [resource, amount] of Object.entries(baseCost)) {
      if (amount) {
        refund[resource as keyof Resources] = Math.floor(amount * 0.5);
      }
    }

    // Apply refund
    gameState.addResources(refund);

    // Remove the building
    const success = gameState.removeBuilding(building.id, 'player');
    if (success) {
      const buildingName = td(`building.${building.type}.name`);
      feedbackManager.showToast(t('build.demolish.confirm', { building: buildingName }), 'success');
      soundManager.play('success');
      console.log(`Demolished ${building.type} at (${gridX}, ${gridZ}), refund:`, refund);
    }

    return success;
  }

  public checkPlacement(gridX: number, gridZ: number): { canPlace: boolean; reason?: string } {
    const tileType = this.gridManager.getTileAt(gridX, gridZ);
    if (!tileType || !this.selectedBuildingType) return { canPlace: false };
    return gameState.canPlaceBuilding(this.selectedBuildingType, gridX, gridZ, tileType);
  }

  private playSquashStretchAnimation(node: Mesh): void {
    const fps = 60;
    const duration = 18;

    const scaleXZ = new Animation(
      'squashStretchXZ',
      'scaling',
      fps,
      Animation.ANIMATIONTYPE_VECTOR3,
      Animation.ANIMATIONLOOPMODE_CONSTANT
    );

    const easing = new BackEase(0.3);
    easing.setEasingMode(EasingFunction.EASINGMODE_EASEOUT);

    scaleXZ.setKeys([
      { frame: 0, value: new Vector3(0, 0, 0) },
      { frame: 6, value: new Vector3(1.25, 0.8, 1.25) },
      { frame: 12, value: new Vector3(0.95, 1.1, 0.95) },
      { frame: duration, value: new Vector3(1, 1, 1) }
    ]);

    scaleXZ.setEasingFunction(easing);

    node.animations = [scaleXZ];
    this.scene.beginAnimation(node, 0, duration, false);
  }

  private handlePlacement = (data: unknown): void => {
    this.placementFlow.clear();
    this.createBuildingMesh(data as Building);
  };

  private handleRetrofit = (data: unknown): void => {
    this.updateApartment(data as Building);
  };

  private handleSettlement = (data: unknown): void => {
    const { home, animate } = data as { home: Building; animate: boolean };
    const mesh = this.updateApartment(home);
    if (mesh && animate) this.moveIns?.play(mesh);
  };

  private updateApartment(building: Building): Mesh | undefined {
    const mesh = this.meshes.get(building.id);
    if (mesh) {
      this.models.updateApartment(mesh, building.gridX * 5 + building.gridZ, building.weatherproofed, building.settled);
      mesh.metadata.settled = building.settled;
    }
    return mesh;
  }

  private createBuildingMesh(building: Building): void {
    const { type, gridX, gridZ } = building;
    const mesh = this.models.create(type, 'building_' + building.id, gridX * 5 + gridZ, building.weatherproofed, building.settled);
    this.positionModel(mesh, type, gridX, gridZ);
    mesh.metadata = { buildingId: building.id, gridX, gridZ, settled: building.settled };
    const shadowMap = this.scene.getLightByName('sunLight')?.getShadowGenerator()?.getShadowMap();
    shadowMap?.renderList?.push(mesh);
    this.meshes.set(building.id, mesh);
  }

  private syncCivicProject = (): void => {
    this.civicMesh?.dispose();
    this.civicMesh = null;
    const project = gameState.getCivicProject();
    decorManager.setCivicFootprint(project);
    if (!project) return;

    const mesh = this.models.create(project.kind, 'civic-' + project.kind);
    const center = getTileCenter(project.gridX, project.gridZ);
    mesh.position.set(center.x, 0.15, center.z);
    mesh.isPickable = false;
    const shadowMap = this.scene.getLightByName('sunLight')?.getShadowGenerator()?.getShadowMap();
    shadowMap?.renderList?.push(mesh);
    this.civicMesh = mesh;
    this.playSquashStretchAnimation(mesh);
  };

  private handleRemoval = (data: unknown): void => {
    this.placementFlow.clear();
    this.removeBuildingMesh((data as Building).id);
  };

  private removeBuildingMesh(id: string): void {
    const mesh = this.meshes.get(id);
    if (!mesh) return;
    this.highlightedBuildings.delete(mesh);
    mesh.dispose();
    this.meshes.delete(id);
  }

  public highlightBuildings(buildings: Building[], duration: number | null = 3000): void {
    this.clearHighlights();
    for (const building of buildings) {
      const mesh = this.meshes.get(building.id);
      if (!mesh) continue;
      mesh.overlayColor.set(1, 0.73, 0.31);
      mesh.overlayAlpha = 0.52;
      mesh.renderOverlay = true;
      this.highlightedBuildings.add(mesh);
    }
    if (buildings.length && duration !== null) {
      this.highlightTimeout = window.setTimeout(() => this.clearHighlights(), duration);
    }
  }

  private clearHighlights(): void {
    window.clearTimeout(this.highlightTimeout);
    for (const mesh of this.highlightedBuildings) mesh.renderOverlay = false;
    this.highlightedBuildings.clear();
  }

  public dispose(): void {
    this.selectionListeners.clear();
    this.placementFlow.clear();
    gameState.off('buildingPlaced', this.handlePlacement);
    gameState.off('buildingRemoved', this.handleRemoval);
    gameState.off('housingRetrofit', this.handleRetrofit);
    gameState.off('homeSettled', this.handleSettlement);
    gameState.off('civicProjectChange', this.syncCivicProject);
    this.civicMesh?.dispose();
    decorManager.setCivicFootprint(null);
    this.hideGhostPreview();
    this.clearHighlights();
    for (const mesh of this.meshes.values()) mesh.dispose();
    this.meshes.clear();
    this.moveIns?.dispose();
    for (const material of Object.values(this.previewMaterials)) material.dispose();
  }
}
