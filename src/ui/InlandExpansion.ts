import type { IsometricCamera } from '../engine/Camera';
import { findBuildableLot, isBuildableLot } from '../grid/BuildingLots';
import { getTileCenter, type GridPosition } from '../grid/GridCoords';
import type { GridManager } from '../grid/GridManager';
import { t } from '../i18n';
import type { PipeManager } from '../managers/PipeManager';
import { soundManager } from '../managers/SoundManager';
import { gameState } from '../simulation/GameState';
import {
  BOULEVARD_ROW,
  INLAND_NEW_RESIDENTS,
  INLAND_WORKS_GRANT,
  STREET_DIRECTIONS,
  STREET_HOME_DISCOUNT,
  STREET_POWER_COST,
  STREET_TARGET,
  streetKey
} from '../simulation/StreetNetwork';
import { tickSystem } from '../simulation/TickSystem';
import { MAX_PIPE_DISTANCE } from '../config/ConnectionRules';
import { GRID_SIZE } from '../types';
import type { BuildPanel } from './BuildPanel';
import { feedbackManager } from './FeedbackManager';
import './inland-expansion.css';

const firstJunction = 36;

export class InlandExpansion {
  private active = false;
  private lot: GridPosition | null = null;
  private suggested = false;
  private lastStatus?: ReturnType<typeof gameState.checkStreetSite>;
  private showPlan?: () => void;
  private readonly panel: BuildPanel;
  private readonly grid: GridManager;
  private readonly pipes: PipeManager;
  private readonly camera: IsometricCamera;

  constructor(panel: BuildPanel, grid: GridManager, pipes: PipeManager, camera: IsometricCamera) {
    this.panel = panel;
    this.grid = grid;
    this.pipes = pipes;
    this.camera = camera;

    panel.mountRoadTool(
      () => this.start(),
      () => this.cancel(),
      () => this.confirm()
    );
    gameState.on('resourceChange', () => this.draw());
    gameState.on('gameOver', () => {
      if (this.active) panel.cancelSelection();
    });
    gameState.on('cityLoaded', () => {
      if (this.active) panel.cancelSelection();
    });
    gameState.on('inlandQuarterOpened', (data) => {
      const { residents, power } = data as { residents: number; power: number };
      feedbackManager.showToast(t('street.arrivals', { residents, power }), 'success');
    });
  }

  public mountPlan(slot: HTMLElement, showPlan: () => void): void {
    this.showPlan = showPlan;
    slot.innerHTML = `
      <strong>${t('street.chapter')}</strong>
      <p class="street-step" aria-live="polite"></p>
      <p class="street-reward"></p>
      <button type="button"></button>`;
    const step = slot.querySelector('.street-step')!;
    const reward = slot.querySelector('.street-reward')!;
    const action = slot.querySelector('button')!;
    const update = () => {
      slot.hidden = !gameState.canBuildStreets();
      if (slot.hidden) return;
      const depth = Math.min(STREET_TARGET, gameState.getStreetDepth());
      const open = gameState.isInlandQuarterOpen();
      const stage = open ? 'opened' : depth < STREET_TARGET ? 'pave' : 'serve';
      const instructions = t(`street.step.${stage}`, { depth, target: STREET_TARGET });
      if (step.textContent !== instructions) step.textContent = instructions;
      reward.textContent = t(open || stage === 'pave' ? 'street.homeDiscount' : 'street.grant', {
        percent: STREET_HOME_DISCOUNT * 100,
        residents: INLAND_NEW_RESIDENTS,
        power: INLAND_WORKS_GRANT
      });
      action.textContent = t(depth < STREET_TARGET ? 'street.start' : 'street.planHome');
    };
    action.addEventListener('click', () => {
      if (gameState.getStreetDepth() < STREET_TARGET) this.start();
      else this.planHome();
    });
    for (const event of [
      'orderComplete',
      'streetsChange',
      'inlandQuarterOpened',
      'cityLoaded',
      'gameOver'
    ] as const) {
      gameState.on(event, update);
    }
    update();
  }

  public isActive(): boolean {
    return this.active;
  }

  private start(): void {
    if (!gameState.canBuildStreets() || tickSystem.hasOpenModal()) return;
    const active = this.active;
    this.panel.cancelSelection();
    if (active) return;
    this.active = true;
    this.selectSuggestion();
  }

  public cancel(): void {
    if (!this.active) return;
    this.active = false;
    this.lot = null;
    this.lastStatus = undefined;
    this.grid.hideHighlight();
    this.panel.setRoadPreview(null);
  }

  public selectLot(x: number, z: number): void {
    this.lot = { x, z };
    this.suggested = false;
    this.draw(true);
  }

  private confirm(): boolean {
    if (!this.active) return false;
    if (!this.lot || tickSystem.hasOpenModal()) return true;
    const depth = gameState.getStreetDepth();
    if (!gameState.paveStreet(this.lot.x, this.lot.z)) {
      this.draw(true);
      return true;
    }
    soundManager.play('build');
    if (depth < STREET_TARGET && gameState.getStreetDepth() >= STREET_TARGET) {
      if (!gameState.isInlandQuarterOpen())
        feedbackManager.showToast(t('street.reached'), 'success');
      this.panel.cancelSelection();
      this.showPlan?.();
    } else {
      this.selectSuggestion(this.lot);
    }
    return true;
  }

  private selectSuggestion(from?: GridPosition): void {
    const roads = gameState.getStreets();
    const candidates = roads.flatMap(({ x, z }) =>
      STREET_DIRECTIONS.map(([dx, dz]) => ({ x: x + dx, z: z + dz }))
    );
    candidates.sort(
      (a, b) => b.z - a.z || Math.abs(a.x - firstJunction) - Math.abs(b.x - firstJunction)
    );
    if (from)
      candidates.unshift(
        { x: from.x, z: from.z + 1 },
        { x: from.x + 1, z: from.z },
        { x: from.x - 1, z: from.z }
      );
    for (let offset = 0; offset < GRID_SIZE; offset++) {
      candidates.push({ x: firstJunction + offset, z: BOULEVARD_ROW });
      if (offset > 0) candidates.push({ x: firstJunction - offset, z: BOULEVARD_ROW });
    }
    this.lot =
      candidates.find(({ x, z }) => {
        const status = gameState.checkStreetSite(x, z);
        return status === 'ready' || status === 'power';
      }) ?? null;
    this.suggested = this.lot !== null;
    this.draw(true);
    if (this.lot) this.camera.focusOn(getTileCenter(this.lot.x, this.lot.z));
  }

  private draw(force = false): void {
    if (!this.active) return;
    const lot = this.lot;
    const status = lot ? gameState.checkStreetSite(lot.x, lot.z) : undefined;
    if (!force && status === this.lastStatus) return;
    this.lastStatus = status;
    if (lot && this.grid.isInBounds(lot.x, lot.z)) {
      this.grid.showHighlight(lot.x, lot.z, status === 'ready' || status === 'power');
    } else {
      this.grid.hideHighlight();
    }
    this.panel.setRoadPreview({
      type: 'road',
      canBuild: status === 'ready',
      suggested: this.suggested,
      status: t(status ? `street.site.${status}` : 'street.choose', { power: STREET_POWER_COST })
    });
  }

  private planHome(): void {
    if (tickSystem.hasOpenModal()) return;
    const frontage = new Map<number, GridPosition>();
    for (const road of gameState.getStreets()) {
      for (const [dx, dz] of STREET_DIRECTIONS) {
        const x = road.x + dx;
        const z = road.z + dz;
        if (gameState.hasInlandFrontage(x, z) && isBuildableLot('microrayon', x, z)) {
          frontage.set(streetKey(x, z), { x, z });
        }
      }
    }
    const lots = [...frontage.values()];
    const served = lots.find(({ x, z }) => this.pipes.wouldBeOperational('microrayon', x, z));
    if (served) {
      this.panel.selectBuilding('microrayon', served, true);
      return;
    }
    const home = lots[0];
    if (!home) {
      feedbackManager.showToast(t('street.noFrontage'), 'info');
      this.start();
      return;
    }
    const main = findBuildableLot('water_tank', home, [], (x, z) => {
      if (
        Math.max(Math.abs(x - home.x), Math.abs(z - home.z)) <= 1 ||
        Math.hypot(x - home.x, z - home.z) > MAX_PIPE_DISTANCE
      )
        return false;
      const { water, heat } = this.pipes.getLotConnections('water_tank', x, z);
      return water && heat;
    });
    if (main) {
      this.panel.selectBuilding('water_tank', main, true);
      feedbackManager.showToast(t('street.mainFirst'), 'info');
    } else {
      this.panel.selectBuilding('microrayon', home, true);
      feedbackManager.showToast(t('street.needUtilities'), 'info');
    }
  }
}
