import { i18n, t, td } from '../i18n';
import { eventSystem } from '../simulation/EventSystem';
import { gameState, RESERVE_POWER_COST, RESERVE_SUPPLIES, type HeatBudget } from '../simulation/GameState';
import { RETROFIT_HEAT_SAVINGS, RETROFIT_POWER_COST } from '../simulation/HousingRetrofit';
import { tickSystem } from '../simulation/TickSystem';
import { RESOURCE_CAPS } from '../types';
import { ICONS } from './Icons';

const days = new Intl.NumberFormat(i18n.getLocale(), { style: 'unit', unit: 'day', unitDisplay: 'long' });
const quantity = new Intl.NumberFormat(i18n.getLocale(), { maximumFractionDigits: 1 });

export function heatProjection(budget: HeatBudget): string {
  const parts = [t('heating.reserve', { amount: quantity.format(budget.reserve) })];
  if (budget.margin < 0 && budget.daysOfCover !== null) {
    parts.push(t('heating.loss', { amount: quantity.format(-budget.margin) }));
    parts.push(budget.daysOfCover === 0
      ? t('heating.nextDelivery')
      : t('heating.cover', { duration: days.format(budget.daysOfCover) }));
  }
  if (budget.unheatedHomes > 0) parts.push(t('heating.noPipes', { count: budget.unheatedHomes }));
  return parts.join(' · ');
}

export function mountHeatPlan(
  hud: HTMLElement,
  openRetrofit: (returnTo: HTMLElement) => void,
  inspectPipes: () => void
): void {
  const dialog = document.createElement('dialog');
  dialog.id = 'heat-plan-dialog';
  dialog.setAttribute('aria-labelledby', 'heat-plan-title');
  const rows = ['production', 'reactorHeat', 'stationHeat', 'demand', 'homeDemand', 'distillerDemand'] as const;
  dialog.innerHTML = `
    <header><h2 id="heat-plan-title">${ICONS.heat}${t('heating.plan')}</h2>
      <button type="button" class="heat-plan-close" aria-label="${t('menu.close')}" autofocus>${ICONS.close}</button></header>
    <p class="heat-plan-projection" role="status" aria-atomic="true"></p>
    <p class="heat-plan-weather" hidden></p>
    <dl class="heat-ledger">${rows.map(key => `<div class="${key === 'demand' || key === 'production' ? 'heat-total' : ''}">
      <dt>${t(`heating.${key}`)}</dt><dd data-budget="${key}"></dd></div>`).join('')}</dl>
    <div class="heat-plan-actions">
      <button id="heat-plan-retrofit" type="button">${t('heating.fit', { cost: RETROFIT_POWER_COST, percent: Math.round(RETROFIT_HEAT_SAVINGS * 100) })}</button>
      <button id="heat-plan-shift" type="button"></button>
      <button id="heat-plan-pipes" type="button">${t('heating.pipes')}</button>
    </div>`;
  document.body.append(dialog);
  const retrofit = dialog.querySelector<HTMLButtonElement>('#heat-plan-retrofit')!;
  const shift = dialog.querySelector<HTMLButtonElement>('#heat-plan-shift')!;
  const projection = dialog.querySelector<HTMLElement>('.heat-plan-projection')!;
  let trigger: HTMLElement;
  let inspecting = false;
  function update(): void {
    const budget = gameState.getHeatBudget();
    projection.textContent = heatProjection(budget);
    const weather = dialog.querySelector<HTMLElement>('.heat-plan-weather')!;
    const cold = eventSystem.getActiveEvents().filter(({ event }) =>
      event.id === 'blizzard' || event.id === 'cold_snap' || event.id === 'arctic_front');
    weather.hidden = !cold.length;
    weather.textContent = cold.map(({ event, remainingDays }) =>
      `${td(`event.${event.id}.name`)} · ${t('heating.remaining', { duration: days.format(remainingDays) })}. ${td(`event.${event.id}.desc`)}`
    ).join(' ');
    for (const key of rows) dialog.querySelector(`[data-budget="${key}"]`)!.textContent = quantity.format(budget[key]);
    const homes = gameState.getBuildings().map(home => gameState.getRetrofitStatus(home));
    retrofit.disabled = !homes.includes('ready');
    retrofit.hidden = retrofit.disabled && !homes.includes('power');
    shift.hidden = !gameState.canDispatchSupply('heat');
    if (!shift.hidden) {
      const heat = Math.min(RESERVE_SUPPLIES.heat, RESOURCE_CAPS.heat! - budget.reserve);
      shift.textContent = t('heating.shift', { amount: quantity.format(heat), cost: RESERVE_POWER_COST });
    }
  }

  for (const button of hud.querySelectorAll<HTMLButtonElement>('[aria-controls="heat-plan-dialog"]')) {
    button.addEventListener('click', () => {
      if (tickSystem.hasOpenModal() || gameState.isGameOver()) return;
      trigger = button;
      hud.querySelector<HTMLElement>('#city-status')!.hidePopover();
      update();
      dialog.showModal();
      inspecting = true;
      tickSystem.onModalOpen();
    });
  }
  dialog.querySelector('.heat-plan-close')!.addEventListener('click', () => dismiss());
  retrofit.addEventListener('click', () => dismiss('retrofit'));
  dialog.querySelector('#heat-plan-pipes')!.addEventListener('click', () => dismiss('pipes'));
  shift.addEventListener('click', () => {
    const before = gameState.getResources().heat;
    if (gameState.dispatchSupply('heat')) {
      update();
      const amount = quantity.format(gameState.getResources().heat - before);
      projection.textContent = t('heating.delivered', { amount }) + ' ' + projection.textContent;
      dialog.querySelector<HTMLElement>('.heat-plan-close')!.focus();
    }
  });
  dialog.addEventListener('keydown', event => event.stopPropagation());
  function dismiss(action?: 'retrofit' | 'pipes'): void {
    if (!inspecting) return;
    inspecting = false;
    if (dialog.open) dialog.close();
    // The native close event can arrive a frame after the map controls become clickable.
    tickSystem.onModalClose();
    const returnTo = trigger.checkVisibility() ? trigger : hud.querySelector<HTMLElement>('#hud-status-toggle')!;
    if (action === 'retrofit') {
      openRetrofit(returnTo);
    } else {
      returnTo.focus({ preventScroll: true });
      if (action === 'pipes') inspectPipes();
    }
  }
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    dismiss();
  });
  dialog.addEventListener('close', () => {
    if (!dialog.open) dismiss();
  });
}
