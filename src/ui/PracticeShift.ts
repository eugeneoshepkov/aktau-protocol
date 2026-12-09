import { i18n, t } from '../i18n';
import { musicManager } from '../managers/MusicManager';
import { tickSystem } from '../simulation/TickSystem';
import { ICONS } from './Icons';
import './practice-shift.css';

export function mountPracticeShift(suspendMap: () => void, resumeMap: () => void): void {
  const options = document.querySelector<HTMLDetailsElement>('.hud-options')!;
  const plan = document.querySelector<HTMLElement>('#plan-details')!;
  const dialog = document.createElement('dialog');
  dialog.id = 'practice-shift';
  dialog.setAttribute('aria-labelledby', 'practice-title');
  dialog.innerHTML = `
    <header>
      <div><h2 id="practice-title">${t('practice.launch')}</h2><p>${t('practice.paused')}</p></div>
      <button type="button" id="practice-return" autofocus>${t('practice.return')}</button>
    </header>
    <p id="practice-status" role="status"></p>`;
  document.body.append(dialog);

  const status = dialog.querySelector<HTMLElement>('#practice-status')!;
  const close = dialog.querySelector<HTMLButtonElement>('#practice-return')!;
  const optionsButton = document.createElement('button');
  optionsButton.id = 'hud-practice';
  optionsButton.className = 'hud-button practice-launch';
  optionsButton.innerHTML = `<span class="icon-wrap" aria-hidden="true">${ICONS.book}</span>${t('practice.launch')}`;
  options.querySelector('.hud-volume-control')!.before(optionsButton);
  const planButton = document.createElement('button');
  planButton.id = 'plan-practice';
  planButton.className = 'practice-launch';
  planButton.textContent = t('practice.launch');
  plan.append(planButton);

  let frame: HTMLIFrameElement | null = null;
  let returnFocus: HTMLElement;
  function open(event: MouseEvent): void {
    if (frame || tickSystem.hasOpenModal() || document.querySelector('dialog[open]')) return;
    returnFocus = event.currentTarget === optionsButton ? options.querySelector('summary')! : planButton;
    options.open = false;
    status.textContent = t('practice.loading');
    status.hidden = false;
    frame = document.createElement('iframe');
    frame.id = 'practice-city-frame';
    frame.title = t('practice.launch');
    frame.inert = true;
    const url = new URL(import.meta.env.BASE_URL + 'practice.html', location.origin);
    url.searchParams.set('lang', i18n.getLocale());
    url.searchParams.set('muted', String(musicManager.isMuted()));
    frame.src = url.href;
    tickSystem.onModalOpen();
    suspendMap();
    dialog.showModal();
    dialog.append(frame);
    close.focus();
  }
  for (const button of [planButton, optionsButton]) {
    button.type = 'button';
    button.setAttribute('aria-haspopup', 'dialog');
    button.setAttribute('aria-controls', dialog.id);
    button.addEventListener('click', open);
  }

  window.addEventListener('message', (event) => {
    if (!frame || event.origin !== location.origin || event.source !== frame.contentWindow) return;
    if (event.data === 'aktau-practice-return') dialog.close();
    if (event.data === 'aktau-practice-ready') {
      status.hidden = true;
      frame.inert = false;
      frame.contentDocument?.querySelector<HTMLButtonElement>('.shift-target')?.focus({ preventScroll: true });
    }
    if (event.data === 'aktau-practice-error') status.textContent = t('practice.error');
  });
  // Parent-window hotkeys also listen outside the city's inert controls.
  window.addEventListener('keydown', (event) => {
    if (dialog.open) event.stopImmediatePropagation();
  }, true);
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (!frame) return;
    frame.remove();
    frame = null;
    resumeMap();
    tickSystem.onModalClose();
    const focus = returnFocus.getClientRects().length ? returnFocus : document.querySelector<HTMLButtonElement>('.plan-summary');
    focus?.focus({ preventScroll: true });
  });
}
