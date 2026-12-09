import { MAX_PIPE_DISTANCE } from '../config/ConnectionRules';
import { isBuildableLot } from '../grid/BuildingLots';
import type { GridPosition } from '../grid/GridCoords';
import { t } from '../i18n';
import type { PipeManager } from '../managers/PipeManager';
import { overlapsSite } from '../simulation/DistrictPlan';
import { gameState } from '../simulation/GameState';
import {
  BOULEVARD_ROW,
  INLAND_NEW_RESIDENTS,
  INLAND_WORKS_GRANT,
  STREET_HOME_DISCOUNT,
  STREET_TARGET
} from '../simulation/StreetNetwork';
import { tickSystem } from '../simulation/TickSystem';
import { GRID_SIZE } from '../types';
import type { BuildPanel } from './BuildPanel';
import { feedbackManager } from './FeedbackManager';
import './inland-expansion.css';

const inlandRow = BOULEVARD_ROW + STREET_TARGET - 1;
const firstJunction = 36;

export class InlandExpansion {
  private readonly panel: BuildPanel;
  private readonly pipes: PipeManager;

  constructor(panel: BuildPanel, pipes: PipeManager) {
    this.panel = panel;
    this.pipes = pipes;
    gameState.on('inlandQuarterOpened', (data) => {
      const { residents, power } = data as { residents: number; power: number };
      feedbackManager.showToast(t('street.arrivals', { residents, power }), 'success');
    });
  }

  public mountPlan(slot: HTMLElement): void {
    slot.innerHTML = `
      <strong>${t('street.chapter')}</strong>
      <p class="street-step" aria-live="polite"></p>
      <p class="street-reward"></p>
      <button type="button">${t('street.planHome')}</button>`;
    const step = slot.querySelector('.street-step')!;
    const reward = slot.querySelector('.street-reward')!;
    slot.querySelector('button')!.addEventListener('click', () => this.planHome());
    const update = () => {
      slot.hidden = !gameState.isInlandExpansionUnlocked();
      if (slot.hidden) return;
      const open = gameState.isInlandQuarterOpen();
      const instructions = t(open ? 'street.step.opened' : 'street.step.serve', {
        percent: STREET_HOME_DISCOUNT * 100
      });
      if (step.textContent !== instructions) step.textContent = instructions;
      reward.textContent = open
        ? t('street.homeDiscount', { percent: STREET_HOME_DISCOUNT * 100 })
        : t('street.grant', { residents: INLAND_NEW_RESIDENTS, power: INLAND_WORKS_GRANT });
    };
    for (const event of [
      'orderComplete',
      'inlandQuarterOpened',
      'cityLoaded',
      'gameOver'
    ] as const) {
      gameState.on(event, update);
    }
    update();
  }

  private planHome(): void {
    if (!gameState.isInlandExpansionUnlocked() || tickSystem.hasOpenModal()) return;
    const lots: (GridPosition & { frontage: boolean })[] = [];
    for (let z = inlandRow; z < GRID_SIZE; z++) {
      for (let x = 0; x < GRID_SIZE; x++)
        lots.push({ x, z, frontage: gameState.hasInlandFrontage(x, z) });
    }
    const distance = ({ x, z }: GridPosition) => (x - firstJunction) ** 2 + (z - inlandRow) ** 2;
    lots.sort((a, b) => Number(b.frontage) - Number(a.frontage) || distance(a) - distance(b));
    const buildable = ({ x, z }: GridPosition) =>
      isBuildableLot('microrayon', x, z) && gameState.canDevelopInlandHome(x, z);

    // Check utilities before asking for a road to each candidate.
    const served = lots.find(
      (lot) => this.pipes.isSuitableLot('microrayon', lot.x, lot.z) && buildable(lot)
    );
    if (served) {
      this.panel.selectBuilding('microrayon', served, true);
      return;
    }

    const mains: (GridPosition & { extendsHeat: boolean })[] = [];
    for (let z = inlandRow - MAX_PIPE_DISTANCE; z < GRID_SIZE; z++) {
      for (let x = 0; x < GRID_SIZE; x++) {
        if (!isBuildableLot('water_tank', x, z)) continue;
        const { water, heat } = this.pipes.getLotConnections('water_tank', x, z);
        if (water && heat && !this.pipes.getPlacementImpact('water_tank', x, z).length) {
          mains.push({ x, z, extendsHeat: this.pipes.getLotConnections('microrayon', x, z).heat });
        }
      }
    }
    for (const lot of lots) {
      const heated = this.pipes.getLotConnections('microrayon', lot.x, lot.z).heat;
      const site = { gridX: lot.x, gridZ: lot.z };
      const main = mains.find(
        ({ x, z, extendsHeat }) =>
          (heated || extendsHeat) &&
          !overlapsSite(site, x, z) &&
          Math.hypot(x - lot.x, z - lot.z) <= MAX_PIPE_DISTANCE
      );
      if (main && buildable(lot)) {
        this.panel.selectBuilding('water_tank', main, true);
        feedbackManager.showToast(t('street.mainFirst'), 'info');
        return;
      }
    }
    const home = lots.find(lot => buildable(lot) && !this.pipes.getPlacementImpact('microrayon', lot.x, lot.z).length);
    if (home) {
      this.panel.selectBuilding('microrayon', home, true);
      feedbackManager.showToast(t('street.needUtilities'), 'info');
    } else {
      feedbackManager.showToast(t('street.noFrontage'), 'info');
    }
  }
}
