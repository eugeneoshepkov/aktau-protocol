import type { IsometricCamera } from '../engine/Camera';
import { findSuitableLot, isBuildableLot } from '../grid/BuildingLots';
import { worldToGrid, type GridPosition } from '../grid/GridCoords';
import type { GridManager } from '../grid/GridManager';
import { t } from '../i18n';
import type { BuildingManager } from '../managers/BuildingManager';
import type { PipeManager } from '../managers/PipeManager';
import { gameState } from '../simulation/GameState';
import { STREET_HOME_DISCOUNT } from '../simulation/StreetNetwork';
import { tickSystem } from '../simulation/TickSystem';
import type { BuildPanel, TouchPlacementPreview } from './BuildPanel';
import { feedbackManager } from './FeedbackManager';
import type { TutorialManager } from './TutorialManager';

export function mountTouchPlacement(
  panel: BuildPanel,
  buildings: BuildingManager,
  grid: GridManager,
  pipes: PipeManager,
  camera: IsometricCamera,
  tutorial: TutorialManager
): (x: number, z: number) => void {
  let lot: GridPosition | null = null;
  let suggestedLot: GridPosition | null = null;
  let suggested = false;
  let validationReason: string | undefined;
  let touchInput = matchMedia('(pointer: coarse)').matches;
  document.addEventListener('pointerdown', event => {
    touchInput = event.pointerType === 'touch' || event.pointerType === 'pen';
  }, true);
  buildings.onSelectionChange((type, guidedLot, requireConfirmation) => {
    clearMeshes();
    lot = null;
    suggestedLot = null;
    if (!type || (!touchInput && !requireConfirmation)) {
      panel.setTouchPreview(null);
      return;
    }
    const guide = tutorial.getSuggestedLot(type);
    const anchor = panel.guidingFirstShift && guide ? guide : worldToGrid(camera.getCamera().target);
    lot = guidedLot ?? findSuitableLot(type, pipes, anchor, guide ? [[guide.x, guide.z]] : []);
    suggested = !!lot;
    suggestedLot = lot;
    if (!lot) gameState.recordBuildRejected(type, 'Site suggestion: no connected lot');
    draw(true);
  });

  panel.onConfirmPlacement(() => {
    if (!panel.hasTouchPreview() || !lot || tickSystem.hasOpenModal() || gameState.isGameOver()) return;
    if (buildings.tryPlaceBuilding(lot.x, lot.z)) {
      panel.cancelSelection();
    } else {
      draw();
    }
  });

  panel.onReturnToSuggestion(() => {
    if (!suggestedLot) return;
    lot = suggestedLot;
    suggested = true;
    draw(true);
  });

  // The city still runs while the player compares lots. Only redraw when a change affects the preview.
  gameState.on('resourceChange', () => {
    if (lot && buildings.checkPlacement(lot.x, lot.z).reason !== validationReason) draw();
  });
  const updateNetwork = () => { if (lot) draw(); };
  gameState.on('buildingPlaced', updateNetwork);
  gameState.on('buildingRemoved', updateNetwork);
  gameState.on('civicProjectChange', updateNetwork);
  gameState.on('streetsChange', updateNetwork);
  const cancel = () => { if (panel.hasTouchPreview()) panel.cancelSelection(); };
  gameState.on('gameOver', cancel);
  gameState.on('cityLoaded', cancel);

  return (x, z) => {
    if (panel.guidingFirstShift && buildings.getSelectedBuildingType() !== 'distiller') return;
    lot = { x, z };
    suggested = suggestedLot?.x === x && suggestedLot.z === z;
    draw();
    const type = buildings.getSelectedBuildingType();
    if (type && validationReason) gameState.recordBuildRejected(type, 'Site preview: ' + validationReason, lot);
  };

  function draw(frame = false): void {
    const type = buildings.getSelectedBuildingType();
    if (!type) return;
    const check = lot && buildings.checkPlacement(lot.x, lot.z);
    validationReason = check?.reason;
    const preview: TouchPlacementPreview = { type, suggested, canBuild: !!check?.canPlace };
    preview.canReturnToSuggestion = !!(lot && suggestedLot &&
      (lot.x !== suggestedLot.x || lot.z !== suggestedLot.z));
    const impact = lot && check?.canPlace ? pipes.getPlacementImpact(type, lot.x, lot.z) : [];
    if (!lot || !grid.isInBounds(lot.x, lot.z)) {
      clearMeshes();
      preview.status = t(lot ? 'build.preview.invalid' : 'build.preview.noLot');
    } else {
      const validSite = preview.canBuild || isBuildableLot(type, lot.x, lot.z);
      grid.showHighlight(lot.x, lot.z, validSite);
      buildings.showGhostPreview(type, lot.x, lot.z, validSite, pipes.isSuitableLot(type, lot.x, lot.z));
      if (validSite) {
        const route = pipes.showConnectionPreview(type, lot.x, lot.z);
        if (frame) camera.framePlacement(route);
        preview.connections = pipes.getLotConnections(type, lot.x, lot.z);
        if (panel.guidingFirstShift && type === 'distiller') {
          preview.canBuild &&= preview.connections.water && preview.connections.heat && !impact.length;
        }
      } else {
        pipes.hideConnectionPreview();
      }
      if (check?.reason) preview.status = feedbackManager.getFriendlyErrorMessage(check.reason, type);
      else if (type === 'microrayon' && gameState.canDevelopInlandHome(lot.x, lot.z)) {
        preview.status = t('street.homeDiscount', { percent: STREET_HOME_DISCOUNT * 100 });
      }
    }
    panel.setPlacementImpact(impact);
    panel.setTouchPreview(preview);
  }

  function clearMeshes(): void {
    grid.hideHighlight();
    buildings.hideGhostPreview();
    pipes.hideConnectionPreview();
  }
}
