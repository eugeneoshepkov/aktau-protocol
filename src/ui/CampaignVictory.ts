import { t } from '../i18n';
import { soundManager } from '../managers/SoundManager';
import { CIVIC_SAVINGS, WATERFRONT_EXPANSION } from '../simulation/DistrictPlan';
import { gameState } from '../simulation/GameState';
import { tickSystem } from '../simulation/TickSystem';
import './campaign-victory.css';

export function mountCampaignVictory(onReturnToTitle: () => void): { open: () => void } {
  const dialog = document.createElement('dialog');
  dialog.id = 'campaign-victory';
  dialog.setAttribute('aria-labelledby', 'victory-title');
  dialog.setAttribute('aria-describedby', 'victory-story');
  dialog.innerHTML = `
    <img class="victory-coast" src="/pictures/aktau-coast.webp" width="1672" height="941" alt="${t('victory.alt')}">
    <section class="victory-record">
      <header class="victory-postmark">
        <span>${t('victory.won')}</span>
        <span class="victory-day" hidden></span>
      </header>
      <h1 id="victory-title" tabindex="-1" autofocus>${t('victory.title')}</h1>
      <p id="victory-story">${t('victory.story', {
        homes: WATERFRONT_EXPANSION.homes.target,
        residents: WATERFRONT_EXPANSION.residents.target
      })}</p>
      <div class="victory-project" hidden>
        <img width="66" height="58" alt="">
        <div><strong></strong><span></span></div>
      </div>
      <p class="victory-error" role="alert" hidden></p>
      <footer class="victory-actions">
        <button type="button" class="victory-continue">${t('victory.keepBuilding')}</button>
        <button type="button" class="victory-return">${t('victory.returnToTitle')}</button>
      </footer>
    </section>`;
  document.body.append(dialog);
  const day = dialog.querySelector<HTMLElement>('.victory-day')!;
  const projectCard = dialog.querySelector<HTMLElement>('.victory-project')!;
  const error = dialog.querySelector<HTMLElement>('.victory-error')!;
  const returnButton = dialog.querySelector<HTMLButtonElement>('.victory-return')!;
  let pendingWin = false;
  let ownsPause = false;

  function open(): void {
    if (
      !gameState.isDistrictEstablished() ||
      gameState.isGameOver() ||
      dialog.open ||
      tickSystem.hasOpenModal() ||
      document.querySelector('dialog[open]')
    )
      return;
    const announce = pendingWin;
    pendingWin = false;
    const wonOn = gameState.getVictoryDay();
    day.hidden = wonOn === null;
    day.textContent = wonOn === null ? '' : t('victory.day', { day: wonOn });
    const project = gameState.getCivicProject();
    projectCard.hidden = !project;
    if (project) {
      projectCard.querySelector('img')!.src = '/pictures/construction/' + project.kind + '.webp';
      projectCard.querySelector('strong')!.textContent = t(`civic.${project.kind}.name`);
      projectCard.querySelector('span')!.textContent = t(`civic.${project.kind}.benefit`, {
        percent: CIVIC_SAVINGS * 100
      });
    }
    returnButton.textContent = t('victory.returnToTitle');
    error.hidden = true;
    error.textContent = '';
    dialog.showModal();
    ownsPause = true;
    tickSystem.onModalOpen();
    if (announce) soundManager.play('success');
  }

  function dismiss(restoreFocus = true): void {
    if (!ownsPause) return;
    ownsPause = false;
    if (dialog.open) dialog.close();
    tickSystem.onModalClose();
    // Native dialogs return focus to their invoker. An end-of-day win may have none.
    if (restoreFocus && document.activeElement === document.body && !gameState.isGameOver())
      document.querySelector<HTMLButtonElement>('.plan-summary')?.focus({ preventScroll: true });
  }
  dialog.querySelector('.victory-continue')!.addEventListener('click', () => dismiss());
  returnButton.addEventListener('click', () => {
    if (!gameState.saveVictoryCheckpoint()) {
      error.hidden = false;
      error.textContent = t('victory.saveFailed');
      returnButton.textContent = t('victory.retryReturn');
      return;
    }
    onReturnToTitle();
  });
  dialog.addEventListener('keydown', (event) => event.stopPropagation());
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    dismiss();
  });
  dialog.addEventListener('close', () => {
    if (!dialog.open) dismiss();
  });

  function scheduleLiveWin(): void {
    // Let the current action finish issuing warnings, saving and handing focus to any next panel.
    if (pendingWin)
      queueMicrotask(() => {
        if (pendingWin) open();
      });
  }
  gameState.on('districtEstablished', () => {
    pendingWin = true;
    scheduleLiveWin();
  });
  tickSystem.onModalsClosed(scheduleLiveWin);
  document.addEventListener('close', scheduleLiveWin, true);
  const clearVictory = () => {
    pendingWin = false;
    dismiss(false);
  };
  gameState.on('cityLoaded', clearVictory);
  gameState.on('gameOver', clearVictory);
  return { open };
}
