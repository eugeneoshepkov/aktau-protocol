import { t } from '../i18n';
import { soundManager } from '../managers/SoundManager';
import { gameState } from '../simulation/GameState';
import { RETROFIT_HEAT_SAVINGS, RETROFIT_POWER_COST } from '../simulation/HousingRetrofit';
import { tickSystem } from '../simulation/TickSystem';
import type { Building } from '../types';
import { ICONS } from './Icons';
import './housing-retrofit.css';

export function mountHousingRetrofit(
  button: HTMLButtonElement,
  status: HTMLElement,
  showOnMap: (buildings: Building[]) => void
): (returnTo: HTMLElement) => void {
  const dialog = document.createElement('dialog');
  dialog.id = 'retrofit-dialog';
  dialog.setAttribute('aria-labelledby', 'retrofit-title');
  dialog.innerHTML = `
    <header>
      <h2 id="retrofit-title">${t('retrofit.title')}</h2>
      <button type="button" class="retrofit-close" aria-label="${t('menu.close')}" autofocus>${ICONS.close}</button>
    </header>
    <div class="retrofit-board">
      <p class="retrofit-note"></p>
      <p class="retrofit-terms">${t('retrofit.terms', { cost: RETROFIT_POWER_COST, savings: RETROFIT_HEAT_SAVINGS * 100 })}</p>
      <p class="retrofit-balance" role="status"></p>
      <ul class="retrofit-homes"></ul>
    </div>`;
  document.body.append(dialog);
  const note = dialog.querySelector('.retrofit-note')!;
  const balance = dialog.querySelector('.retrofit-balance')!;
  const list = dialog.querySelector('.retrofit-homes')!;

  function updateRows(focusId?: string): void {
    const homes = gameState.getBuildings().filter((building) => building.type === 'microrayon');
    note.textContent = t(
      homes.some((home) => home.weatherproofed) ? 'retrofit.reply' : 'retrofit.letter'
    );
    balance.textContent = t('retrofit.balance', {
      power: Math.floor(gameState.getResources().electricity)
    });
    let refocus: HTMLButtonElement | undefined;
    const rows = homes.map((home) => {
      const state = gameState.getRetrofitStatus(home);
      const row = document.createElement('li');
      const name = document.createElement('strong');
      name.id = `retrofit-home-${home.gridX}-${home.gridZ}`;
      name.textContent = t('retrofit.home', { x: home.gridX, z: home.gridZ });
      const describe = (control: HTMLButtonElement) => {
        control.type = 'button';
        control.setAttribute('aria-describedby', name.id);
      };
      const locate = document.createElement('button');
      describe(locate);
      locate.className = 'retrofit-locate';
      locate.textContent = t('hud.showOnMap');
      locate.addEventListener('click', () => {
        dismiss();
        showOnMap([home]);
      });
      if (home.id === focusId) refocus = locate;
      const finish = document.createElement('button');
      describe(finish);
      finish.className = 'retrofit-fit';
      finish.disabled = state !== 'ready';
      finish.textContent = t(`retrofit.${state}`);
      finish.addEventListener('click', () => {
        if (gameState.retrofitHousing(home.id)) {
          soundManager.play('success');
          updateRows(home.id);
        }
      });
      row.append(name, locate, finish);
      return row;
    });
    list.replaceChildren(...rows);
    refocus?.focus({ preventScroll: true });
  }

  let returnTo: HTMLElement;
  let inspecting = false;
  const open = (invoker: HTMLElement) => {
    if (!gameState.isHousingRetrofitAvailable() || tickSystem.hasOpenModal()) return;
    returnTo = invoker;
    status.hidePopover();
    updateRows();
    dialog.showModal();
    inspecting = true;
    tickSystem.onModalOpen();
  };
  const statusButton = document.querySelector<HTMLElement>('#hud-status-toggle')!;
  button.addEventListener('click', () => open(statusButton));
  dialog.querySelector('.retrofit-close')!.addEventListener('click', () => dismiss());
  dialog.addEventListener('keydown', (event) => event.stopPropagation());
  function dismiss(): void {
    if (!inspecting) return;
    inspecting = false;
    if (dialog.open) dialog.close();
    tickSystem.onModalClose();
    (returnTo.checkVisibility() ? returnTo : statusButton).focus({ preventScroll: true });
  }
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    dismiss();
  });
  dialog.addEventListener('close', () => {
    if (!dialog.open) dismiss();
  });
  const updateAvailability = () => {
    button.hidden = !gameState.isHousingRetrofitAvailable();
  };
  gameState.on('orderComplete', updateAvailability);
  gameState.on('cityLoaded', updateAvailability);
  gameState.on('gameOver', updateAvailability);
  updateAvailability();
  return open;
}
