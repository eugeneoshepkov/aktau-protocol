import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Scene } from '@babylonjs/core/scene';
import { getTileCenter } from '../grid/GridCoords';
import { findBuildableLot } from '../grid/BuildingLots';
import type { BuildingManager } from '../managers/BuildingManager';
import type { PipeManager } from '../managers/PipeManager';
import { soundManager } from '../managers/SoundManager';
import {
  CHARTER_DAY,
  DISTRICT_ORDERS,
  CIVIC_PROJECTS,
  CIVIC_POWER_COST,
  CIVIC_MATERIAL_COST,
  WATERFRONT_EXPANSION,
  CIVIC_SAVINGS,
  type DistrictOrder,
  type CivicProjectKind
} from '../simulation/DistrictPlan';
import { getCameraInstance } from '../engine/Camera';
import { gameState, RESERVE_SUPPLIES, RESERVE_POWER_COST } from '../simulation/GameState';
import { RESOURCE_CAPS, type BuildingType } from '../types';
import type { BuildPanel } from './BuildPanel';
import { feedbackManager } from './FeedbackManager';
import { FieldSeasonPanel } from './FieldSeasonPanel';
import { PassengerRoutePanel } from './PassengerRoutePanel';
import { HarborPanel } from './HarborPanel';
import type { InlandExpansion } from './InlandExpansion';
import type { SightId } from './CitySights';
import { t, td } from '../i18n';
import './district-plan.css';

const PLAN_IDLE_MS = 10_000;

export class TutorialManager {
  private panel = document.createElement('section');
  private marker = document.createElement('button');
  private site: { type: BuildingType; x: number; z: number } | null = null;
  private readonly panelButton: HTMLButtonElement;
  private readonly details: HTMLElement;
  private readonly campaignGoal: HTMLDetailsElement;
  private readonly handoff: HTMLElement;
  private readonly chooseHome: HTMLButtonElement;
  private collapseTimer: number | undefined;
  private readonly locateButton: HTMLButtonElement;
  private readonly buildPanel: BuildPanel;
  private readonly pipes: PipeManager;
  private readonly positionMarker: () => void;
  private siteDirty = true;
  private readonly fieldPanel: FieldSeasonPanel;
  private readonly passengerPanel: PassengerRoutePanel;
  private readonly harborPanel: HarborPanel;

  constructor(
    buildPanel: BuildPanel,
    scene: Scene,
    pipes: PipeManager,
    buildings: BuildingManager,
    openSight: (id: SightId, readPress?: boolean) => void,
    inlandExpansion: InlandExpansion,
    openVictory: () => void
  ) {
    this.buildPanel = buildPanel;
    this.pipes = pipes;
    this.panel.className = 'district-plan';
    this.panel.setAttribute('aria-label', t('plan.label'));
    this.panel.innerHTML = `
      <button type="button" class="plan-summary" aria-expanded="true" aria-controls="plan-details">
        <span class="plan-kicker"><span class="plan-beacon"></span>${t('plan.label')}</span>
        <span class="plan-step"></span><span class="plan-chevron" aria-hidden="true"></span>
        <span class="campaign-progress"></span>
      </button>
      <section class="home-handoff" aria-labelledby="home-handoff-title" hidden>
        <p class="home-handoff-progress"></p>
        <h2 id="home-handoff-title">${t('handoff.title')}</h2>
        <p id="home-handoff-copy">${t('handoff.copy')}</p>
        <div class="home-handoff-actions">
          <button type="button" class="home-handoff-choose" aria-describedby="home-handoff-copy">${t('handoff.choose')}</button>
          <button type="button" class="home-handoff-dismiss">${t('handoff.dismiss')}</button>
        </div>
      </section>
      <div id="plan-details">
        <div class="plan-objective">
          <strong id="plan-title" class="plan-title" aria-live="polite"></strong>
          <button type="button" class="plan-locate" aria-describedby="plan-title" hidden>${t('plan.showLot')}</button>
        </div>
        <button type="button" id="passenger-route-open" aria-haspopup="dialog" aria-controls="passenger-route-dialog" hidden>
          <span class="passenger-number" aria-hidden="true">1</span><strong></strong><span aria-hidden="true">›</span>
        </button>
        <p class="plan-inland-earned" hidden><span aria-hidden="true">✓</span> ${t('plan.inland.earned')}</p>
        <p class="plan-description"></p>
        <div class="plan-track" aria-hidden="true"><span></span></div>
        <div class="plan-stats"><span class="plan-count"></span><span class="plan-grant"></span></div>
        <div class="plan-projects" hidden></div>
        <details class="campaign-goal">
          <summary>${t('campaign.goal')}</summary>
          <dl>
            <dt>${t('campaign.orders')}</dt><dd data-goal="orders"></dd>
            <dt>${t('campaign.spring')}</dt><dd data-goal="spring"></dd>
            <dt>${t('campaign.project')}</dt><dd data-goal="project"></dd>
            <dt>${t('campaign.homes')}</dt><dd data-goal="homes"></dd>
            <dt>${t('hud.pop')}</dt><dd data-goal="residents"></dd>
          </dl>
        </details>
        <button type="button" class="campaign-reopen" aria-haspopup="dialog" aria-controls="campaign-victory" hidden>${t('campaign.viewVictory')}</button>
        <section class="inland-expansion" aria-label="${t('street.chapter')}" hidden></section>
        <button type="button" id="harbor-open" aria-haspopup="dialog" aria-controls="harbor-dialog" hidden>
          <strong>${t('harbor.title')}</strong><small></small>
        </button>
        <p class="passenger-unlock">${t('bus.unlock')}</p>
        <div class="field-actions" hidden></div>
        <div class="plan-landmark" hidden></div>
        <p class="plan-inland-goal" hidden>${t('plan.inland.goal')}</p>
        <div class="plan-reserves" hidden>
          <div class="plan-reserve-status"></div>
          <div class="plan-reserve-actions"><button type="button" data-supply="freshWater"></button><button type="button" data-supply="heat"></button></div>
          <button type="button" class="water-history" hidden>${t('press.waterInvite')} →</button>
        </div>
      </div>`;
    this.panelButton = this.panel.querySelector('button')!;
    this.details = this.panel.querySelector('#plan-details')!;
    this.campaignGoal = this.panel.querySelector('.campaign-goal')!;
    this.handoff = this.panel.querySelector('.home-handoff')!;
    this.chooseHome = this.panel.querySelector('.home-handoff-choose')!;
    let planningLot = false;
    const previewLot = (type: BuildingType, site?: { x: number; z: number }) => {
      planningLot = true;
      this.buildPanel.selectBuilding(type, site, true);
      this.buildPanel.focusPlacementAction();
    };
    this.chooseHome.addEventListener('click', () => {
      if (gameState.isFirstHomeHandoff() && !gameState.isGameOver())
        previewLot('microrayon', this.getSuggestedLot('microrayon') ?? undefined);
    });
    this.handoff.querySelector('.home-handoff-dismiss')!.addEventListener('click', () => {
      gameState.dismissFirstHomeHandoff();
      this.showCurrentOrder();
    });
    buildings.onSelectionChange(type => {
      if (!planningLot || type) return;
      planningLot = false;
      queueMicrotask(() => {
        if (gameState.isGameOver() || document.querySelector('dialog[open], #intro-overlay') ||
          document.activeElement?.closest('#hud') || this.buildPanel.guidingFirstShift) return;
        (this.handoff.hidden ? this.panelButton : this.chooseHome).focus({ preventScroll: true });
      });
    });
    this.campaignGoal.addEventListener('toggle', () => this.scheduleCollapse());
    this.panel.querySelector('.campaign-reopen')!.addEventListener('click', openVictory);
    this.panelButton.addEventListener('click', () => this.setExpanded(this.details.hidden));
    for (const event of ['pointermove', 'pointerdown', 'wheel', 'focusin', 'focusout']) {
      this.panel.addEventListener(event, () => this.scheduleCollapse(), { passive: true });
    }
    this.setExpanded(false);
    const expansion = this.panel.querySelector<HTMLElement>('.inland-expansion')!;
    inlandExpansion.mountPlan(expansion);

    this.passengerPanel = new PassengerRoutePanel(
      this.panel.querySelector('#passenger-route-open')!, this.panel.querySelector('.passenger-unlock')!,
      () => {
        this.buildPanel.cancelSelection();
        this.setExpanded(false);
      }
    );
    this.harborPanel = new HarborPanel(this.panel.querySelector('#harbor-open')!, () => {
      this.buildPanel.cancelSelection();
      this.setExpanded(false);
    });

    const focusLot = () => {
      const site = this.site;
      if (!site) return;
      this.setExpanded(false);
      getCameraInstance()?.focusOn(getTileCenter(site.x, site.z));
    };
    this.locateButton = this.panel.querySelector('.plan-locate')!;
    this.locateButton.addEventListener('click', focusLot);
    this.fieldPanel = new FieldSeasonPanel(
      this.panel.querySelector('.field-actions')!, focusLot, openSight
    );

    const choices = this.panel.querySelector<HTMLElement>('.plan-projects')!;
    for (const kind of Object.keys(CIVIC_PROJECTS) as CivicProjectKind[]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.project = kind;
      const material = CIVIC_PROJECTS[kind].resource;
      button.innerHTML = `<img src="/pictures/construction/${kind}.webp" width="58" height="48" alt="" loading="lazy">
        <strong>${td('civic.' + kind + '.name')}</strong>
        <span>${td('civic.' + kind + '.benefit', { percent: CIVIC_SAVINGS * 100 })}</span>
        <small>${td('civic.cost.' + material, { power: CIVIC_POWER_COST, amount: CIVIC_MATERIAL_COST })}</small>`;
      button.addEventListener('click', () => {
        if (!gameState.commissionCivicProject(kind)) {
          feedbackManager.showToast(t('civic.noSite'), 'warning');
          return;
        }
        if (gameState.isDistrictEstablished()) return;
        const project = gameState.getCivicProject()!;
        this.buildPanel.cancelSelection();
        const landmark = getTileCenter(project.gridX, project.gridZ);
        const nextSite = this.site && getTileCenter(this.site.x, this.site.z);
        this.setExpanded(false);
        getCameraInstance()?.focusOn(nextSite ? Vector3.Lerp(landmark, nextSite, 0.65) : landmark);
        feedbackManager.showToast(
          t('civic.opened', { project: td('civic.' + kind + '.name') }),
          'success'
        );
        soundManager.play('success');
      });
      choices.append(button);
    }

    const waterHistory = this.panel.querySelector<HTMLButtonElement>('.water-history')!;
    waterHistory.addEventListener('click', () => openSight('distiller', true));
    for (const resource of ['freshWater', 'heat'] as const) {
      this.panel.querySelector(`[data-supply="${resource}"]`)!.addEventListener('click', () => {
        if (gameState.dispatchSupply(resource)) {
          soundManager.play('success');
          if (resource === 'freshWater') {
            waterHistory.hidden = !gameState.getBuildings().some((b) => b.type === 'distiller');
          }
        }
      });
    }

    this.marker.type = 'button';
    this.marker.className = 'plan-site';
    this.marker.append(document.createElement('span'));
    this.marker.addEventListener('click', () => {
      if (!this.site || gameState.isGameOver()) return;
      const { type, x, z } = this.site;
      previewLot(type, { x, z });
    });

    document.body.append(this.panel, this.marker);
    // The marker uses the same camera transform as the lot when the map is rotated or zoomed.
    const worldMatrix = Matrix.Identity();
    const engine = scene.getEngine();
    this.positionMarker = () => {
      const camera = scene.activeCamera;
      const canvas = engine.getRenderingCanvas();
      if (!this.site || !camera || !canvas) return;
      const position = getTileCenter(this.site.x, this.site.z);
      position.y = 0.22;
      const view = camera.viewport.toGlobal(canvas.clientWidth, canvas.clientHeight);
      const point = Vector3.Project(position, worldMatrix, scene.getTransformMatrix(), view);
      this.marker.hidden =
        gameState.isGameOver() ||
        point.z < 0 ||
        point.z > 1 ||
        point.x < 0 ||
        point.x > view.width ||
        point.y < 0 ||
        point.y > view.height;
      this.marker.style.setProperty('--lot-x', Math.round(point.x) + 'px');
      this.marker.style.top = Math.round(point.y) + 'px';
    };
    scene.onAfterRenderObservable.add(this.positionMarker);

    gameState.on('buildingPlaced', () => {
      this.siteDirty = true;
    });
    gameState.on('buildingRemoved', () => {
      this.siteDirty = true;
      if (!gameState.getBuildings().some((b) => b.type === 'distiller')) waterHistory.hidden = true;
    });
    gameState.on('resourceChange', () => this.update());
    gameState.on('passengerRouteChange', () => this.update());
    gameState.on('gameOver', () => {
      this.setHandoffVisible(false);
      this.site = null;
      this.marker.hidden = this.locateButton.hidden = true;
      this.harborPanel.update();
    });
    gameState.on('civicProjectChange', () => {
      this.siteDirty = true;
    });
    gameState.on('fieldSeasonChange', () => {
      this.siteDirty = true;
      this.update();
    });
    gameState.on('districtEstablished', () => this.update());
    gameState.on('orderComplete', (data) => {
      const order = data as DistrictOrder;
      this.siteDirty = true;
      if (this.buildPanel.guidingFirstShift) return;
      if (order.id === 'homes') {
        feedbackManager.showToast(t('bus.unlocked'), 'success');
      } else {
        const reward = this.rewardLabel(order);
        const title = td(`plan.${order.id}.title`);
        feedbackManager.showToast(reward ? title + '  ·  ' + reward : title + ' ✓', 'success');
        soundManager.play('success');
      }
    });
    this.update();
  }

  public showCurrentOrder(): void {
    this.update();
    this.setExpanded(this.handoff.hidden);
    (this.handoff.hidden ? this.panelButton : this.chooseHome).focus({ preventScroll: true });
  }

  private setHandoffVisible(active: boolean): void {
    if (active === !this.handoff.hidden) return;
    this.handoff.hidden = !active;
    this.panelButton.hidden = active;
    document.body.classList.toggle('first-home-handoff', active);
    this.setExpanded(false);
  }

  private setExpanded(open: boolean): void {
    if (!open && this.details.contains(document.activeElement)) {
      this.panelButton.focus({ preventScroll: true });
    }
    this.panelButton.setAttribute('aria-expanded', String(open));
    this.panel.classList.toggle('plan-collapsed', !open);
    this.details.hidden = !open;
    if (!open) this.campaignGoal.open = false;
    this.scheduleCollapse();
  }

  private scheduleCollapse(): void {
    window.clearTimeout(this.collapseTimer);
    if (this.details.hidden || this.campaignGoal.open) return;
    this.collapseTimer = window.setTimeout(() => {
      if (this.panel.querySelector(':focus-visible')) return;
      if (document.querySelector('dialog[open]')) {
        this.scheduleCollapse();
        return;
      }
      this.setExpanded(false);
    }, PLAN_IDLE_MS);
  }

  public getSuggestedLot(type: BuildingType) {
    return this.site?.type === type ? this.site : null;
  }

  private rewardLabel(order: DistrictOrder): string {
    return order.reward
      ? td(`plan.reward.${order.reward.resource}`, { amount: order.reward.amount })
      : '';
  }

  private update(): void {
    const completed = gameState.getCompletedOrders();
    this.passengerPanel.update();
    this.harborPanel.update();
    const inland = gameState.hasConnectedInlandHome();
    const expansionUnlocked = gameState.isInlandExpansionUnlocked();
    this.panel.querySelector<HTMLElement>('.plan-inland-goal')!.hidden = completed < 1 || inland || expansionUnlocked;
    this.panel.querySelector<HTMLElement>('.plan-inland-earned')!.hidden = !inland || expansionUnlocked;
    const project = gameState.getCivicProject();
    const established = gameState.isDistrictEstablished();
    const chartered = completed === DISTRICT_ORDERS.length;
    const homes = gameState.getOperationalCount('microrayon');
    this.setHandoffVisible(gameState.isFirstHomeHandoff() && !gameState.isGameOver());
    if (!this.handoff.hidden) {
      this.handoff.querySelector('.home-handoff-progress')!.textContent = t('handoff.progress', {
        count: homes, target: DISTRICT_ORDERS[completed].target
      });
    }
    const residents = Math.floor(gameState.getResources().population);
    const homeTarget = WATERFRONT_EXPANSION.homes.target;
    const residentTarget = WATERFRONT_EXPANSION.residents.target;
    const goal = this.campaignGoal;
    if (established) goal.open = false;
    goal.hidden = established;
    this.panel.querySelector<HTMLButtonElement>('.campaign-reopen')!.hidden = !established;
    if (!established) {
      goal.querySelector('[data-goal="orders"]')!.textContent = `${completed}/${DISTRICT_ORDERS.length}`;
      goal.querySelector('[data-goal="spring"]')!.textContent = t('plan.count.day', {
        count: Math.min(gameState.getDay(), CHARTER_DAY), target: CHARTER_DAY
      });
      goal.querySelector('[data-goal="project"]')!.textContent = project
        ? td(`civic.${project.kind}.name`)
        : t(chartered ? 'campaign.choose' : 'campaign.afterCharter');
      goal.querySelector('[data-goal="homes"]')!.textContent = `${homes}/${homeTarget}`;
      goal.querySelector('[data-goal="residents"]')!.textContent = `${residents}/${residentTarget}`;
    }
    const expanding = project && !established;
    const expansion =
      expanding && homes < homeTarget
        ? WATERFRONT_EXPANSION.homes
        : WATERFRONT_EXPANSION.residents;
    const field = this.fieldPanel.update(established);
    const order = DISTRICT_ORDERS[completed] ?? (expanding ? expansion : field?.order);
    const count = order ? Math.min(order.target, gameState.getOrderProgress(order)) : 0;
    this.panel.querySelector('.plan-step')!.textContent = chartered
      ? t(established ? 'field.stage' : 'civic.stage')
      : String(completed + 1).padStart(2, '0') +
        ' / ' +
        String(DISTRICT_ORDERS.length).padStart(2, '0');

    const key = order?.id ?? (established ? 'established' : 'complete');
    const title = this.panel.querySelector('.plan-title')!;
    const text = field?.title ?? td(`plan.${key}.title`);
    if (title.textContent !== text) title.textContent = text;
    const goalProgress = this.panel.querySelector('.campaign-progress')!;
    let caption = t('campaign.progress', { residents, target: residentTarget });
    if (established) caption = t('campaign.won');
    else if (residents >= residentTarget) {
      // A large city may still need to survive winter or commission its civic works.
      caption = chartered && !project ? t('campaign.choose') : text;
    }
    if (goalProgress.textContent !== caption) goalProgress.textContent = caption;
    this.panelButton.title = text;
    this.panel.querySelector('.plan-description')!.textContent = field?.description ?? td(`plan.${key}.desc`);
    this.panel.querySelector<HTMLElement>('.plan-track')!.hidden = !order;
    this.panel.querySelector<HTMLElement>('.plan-stats')!.hidden = !order;
    if (order) {
      this.panel.querySelector<HTMLElement>('.plan-track span')!.style.width =
        (count / order.target) * 100 + '%';
      this.panel.querySelector('.plan-count')!.textContent = td(`plan.count.${order.measure}`, {
        count,
        target: order.target
      });
      this.panel.querySelector('.plan-grant')!.textContent = this.rewardLabel(order);
    }
    const choices = this.panel.querySelector<HTMLElement>('.plan-projects')!;
    choices.hidden = !chartered || !!project;
    if (!choices.hidden) {
      const resources = gameState.getResources();
      for (const button of choices.querySelectorAll('button')) {
        const kind = button.dataset.project as CivicProjectKind;
        button.disabled =
          resources.electricity < CIVIC_POWER_COST ||
          resources[CIVIC_PROJECTS[kind].resource] < CIVIC_MATERIAL_COST;
      }
    }
    const landmark = this.panel.querySelector<HTMLElement>('.plan-landmark')!;
    landmark.hidden = !project || !!gameState.getFieldSeason();
    if (project)
      landmark.textContent =
        td('civic.' + project.kind + '.name') +
        ' · ' +
        td('civic.' + project.kind + '.benefit', { percent: CIVIC_SAVINGS * 100 });

    const reserves = this.panel.querySelector<HTMLElement>('.plan-reserves')!;
    let showReserves = false;
    if (completed >= 4) {
      const resources = gameState.getResources();
      const nextDay = gameState.getNextDispatchDay();
      const ready = nextDay <= gameState.getDay();
      showReserves = !ready || !reserves.querySelector<HTMLElement>('.water-history')!.hidden;
      reserves.querySelector('.plan-reserve-status')!.textContent = ready
        ? t('plan.dispatch', { cost: RESERVE_POWER_COST })
        : t('plan.nextDispatch', { day: nextDay });
      for (const resource of ['freshWater', 'heat'] as const) {
        const button = reserves.querySelector<HTMLButtonElement>(`[data-supply="${resource}"]`)!;
        const amount = Math.max(
          0,
          Math.min(RESERVE_SUPPLIES[resource], RESOURCE_CAPS[resource]! - resources[resource])
        );
        button.textContent =
          t(resource === 'heat' ? 'hud.heat' : 'hud.water') + ' +' + Math.floor(amount);
        button.hidden = Math.floor(amount) === 0;
        showReserves ||= !button.hidden;
        button.disabled = !gameState.canDispatchSupply(resource);
        button.title = t('plan.dispatchHelp', { days: gameState.getReserveCrewDays() });
      }
    }
    reserves.hidden = !showReserves;

    const target =
      order && order.measure !== 'day' && order.measure !== 'population' ? order.measure : null;
    const cost = target && gameState.getEffectiveCost(target);
    const resources = gameState.getResources();
    const affordable = cost && Object.entries(cost).every(
      ([resource, amount]) => resources[resource as keyof typeof cost] >= amount
    );
    if (!affordable || this.siteDirty || !this.site || this.site.type !== target) {
      this.site =
        affordable && target && !gameState.isGameOver() ? this.findSite(target, order?.sites ?? []) : null;
      this.siteDirty = false;
      this.marker.hidden = this.locateButton.hidden = !this.site;
      if (this.site) {
        this.marker.firstElementChild!.textContent = td(`plan.build.${this.site.type}`);
        this.positionMarker();
      }
      for (const type of ['pump', 'distiller', 'microrayon'] as const) {
        this.buildPanel.getButton(type)?.classList.toggle('plan-target', type === target);
      }
    }
  }

  private findSite(type: BuildingType, preferred: [number, number][]) {
    const reactor = gameState.getBuildings().find((building) => building.type === 'reactor');
    // A district intake can reserve capacity for the following distiller order, even before it has users.
    const center = reactor ?? gameState.getBuildings()[0];
    if (!center && !preferred.length) return null;
    const anchor = center ? { x: center.gridX, z: center.gridZ } : { x: preferred[0][0], z: preferred[0][1] };
    const site = findBuildableLot(type, anchor, preferred, (x, z) =>
      this.pipes.wouldBeOperational(type, x, z) && this.pipes.getPlacementImpact(type, x, z).length === 0
    );
    return site && { type, ...site };
  }
}
