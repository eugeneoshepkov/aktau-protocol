import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { getCameraInstance } from '../engine/Camera';
import { t } from '../i18n';
import { soundManager } from '../managers/SoundManager';
import { CARGO_PIER } from '../models/Harbor';
import { gameState, SEASON_LENGTH } from '../simulation/GameState';
import {
  HARBOR_CARGO,
  HARBOR_TRAVEL_DAYS,
  harborArrivalDay,
  type HarborCargo
} from '../simulation/HarborRun';
import { tickSystem } from '../simulation/TickSystem';
import { feedbackManager } from './FeedbackManager';
import { ICONS } from './Icons';
import './harbor-panel.css';

const resourceLabel = {
  freshWater: 'hud.water',
  electricity: 'hud.power',
  heat: 'hud.heat'
} as const;
const cargoKinds = Object.keys(HARBOR_CARGO) as HarborCargo[];

export class HarborPanel {
  private readonly dialog = document.createElement('dialog');
  private readonly button: HTMLButtonElement;
  private readonly beforePierVisit: () => void;
  private readonly caption: HTMLElement;
  private readonly status: HTMLElement;
  private readonly radio: HTMLElement;
  private readonly offers: HTMLElement;
  private readonly cargoButtons: HTMLButtonElement[];

  constructor(button: HTMLButtonElement, beforePierVisit: () => void) {
    this.button = button;
    this.beforePierVisit = beforePierVisit;
    this.caption = button.querySelector('small')!;
    this.dialog.id = 'harbor-dialog';
    this.dialog.setAttribute('aria-labelledby', 'harbor-title');
    this.dialog.innerHTML = `
      <header class="harbor-header">
        <h2 id="harbor-title">${t('harbor.title')}</h2>
        <button type="button" class="harbor-close" aria-label="${t('menu.close')}" autofocus>${ICONS.close}</button>
      </header>
      <div class="harbor-ledger">
        <p class="harbor-radio"></p>
        <p class="harbor-status" role="status"></p>
        <div class="harbor-offers">
          ${cargoKinds
            .map((cargo) => {
              const { cost, payment, supply, amount } = HARBOR_CARGO[cargo];
              return `<button type="button" class="harbor-cargo" data-cargo="${cargo}">
              <strong>${t(`harbor.cargo.${cargo}`)}</strong>
              <span>${t('harbor.exchange', { payment, amount, cost: t(resourceLabel[cost]), supply: t(resourceLabel[supply]) })}</span>
              <small></small>
            </button>`;
            })
            .join('')}
        </div>
        <button type="button" class="harbor-visit">${t('harbor.visit')}</button>
      </div>`;
    this.status = this.dialog.querySelector('.harbor-status')!;
    this.radio = this.dialog.querySelector('.harbor-radio')!;
    this.offers = this.dialog.querySelector('.harbor-offers')!;
    this.cargoButtons = [...this.offers.querySelectorAll('button')];
    document.body.append(this.dialog);

    button.addEventListener('click', () => {
      if (gameState.getHarborStatus() === 'closed' || tickSystem.hasOpenModal()) return;
      this.updateDialog();
      this.dialog.showModal();
      tickSystem.onModalOpen();
    });
    this.dialog
      .querySelector('.harbor-close')!
      .addEventListener('click', () => this.dialog.close());
    this.dialog.querySelector('.harbor-visit')!.addEventListener('click', () => this.visitPier());
    this.dialog.addEventListener('keydown', (event) => event.stopPropagation());
    this.dialog.addEventListener('close', () => tickSystem.onModalClose());
    for (const offer of this.cargoButtons) {
      offer.addEventListener('click', () => {
        if (!gameState.dispatchHarborRun(offer.dataset.cargo as HarborCargo)) return;
        const run = gameState.getHarborRun()!;
        feedbackManager.showToast(t('harbor.departed', { day: harborArrivalDay(run) }));
        this.visitPier();
        soundManager.play('success');
      });
    }

    gameState.on('harborArrival', (data) => {
      const { cargo, received } = data as { cargo: HarborCargo; received: number };
      const resource = t(resourceLabel[HARBOR_CARGO[cargo].supply]);
      feedbackManager.showToast(
        received > 0
          ? t('harbor.arrival', { resource, amount: Math.round(received * 10) / 10 })
          : t('harbor.full', { resource }),
        received > 0 ? 'success' : 'info'
      );
    });
  }

  public update(): void {
    const status = gameState.getHarborStatus();
    this.button.hidden = status === 'closed';
    if (status === 'closed') return;
    const run = gameState.getHarborRun();
    const caption =
      status === 'underway' && run
        ? t('harbor.due', { day: harborArrivalDay(run) })
        : t(status === 'returned' ? 'harbor.returned' : 'harbor.available');
    if (this.caption.textContent !== caption) this.caption.textContent = caption;
    if (this.dialog.open) this.updateDialog();
  }

  private updateDialog(): void {
    const status = gameState.getHarborStatus();
    const day = gameState.getDay();
    const run = gameState.getHarborRun();
    this.radio.textContent =
      status === 'returned' && run
        ? t(`harbor.reply.${run.cargo}`)
        : t(`harbor.radio.${gameState.getSeason()}`);
    this.offers.hidden = status !== 'open';
    if (status !== 'open' && run) {
      const nextSeason = Math.ceil(day / SEASON_LENGTH) * SEASON_LENGTH + 1;
      this.status.textContent =
        status === 'underway'
          ? t('harbor.manifest', {
              cargo: t(`harbor.cargo.${run.cargo}`),
              day: harborArrivalDay(run)
            })
          : t('harbor.receipt', { cargo: t(`harbor.cargo.${run.cargo}`), day: nextSeason });
      return;
    }

    this.status.textContent = t('harbor.terms', { days: HARBOR_TRAVEL_DAYS });
    const balance = gameState.getResources();
    const offered = gameState.getHarborOffers();
    for (const button of this.cargoButtons) {
      const cargo = button.dataset.cargo as HarborCargo;
      const { cost } = HARBOR_CARGO[cargo];
      button.hidden = !offered.includes(cargo);
      button.disabled = !gameState.canDispatchHarborRun(cargo);
      button.querySelector('small')!.textContent = t('harbor.stock', {
        resource: t(resourceLabel[cost]),
        amount: Math.floor(balance[cost])
      });
    }
  }

  private visitPier(): void {
    this.dialog.close();
    this.beforePierVisit();
    getCameraInstance()?.focusOn(
      new Vector3(CARGO_PIER.x, 0, CARGO_PIER.z - 1.8),
      matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 500
    );
  }
}
