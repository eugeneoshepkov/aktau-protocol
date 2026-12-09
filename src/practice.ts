import './style.css';
import './title.css';
import './city-ui.css';
import { installPracticeStorage } from './ui/PracticeStorage';

const parentOrigin = location.origin;
const params = new URLSearchParams(location.search);
function leave(): void {
  if (parent === window) location.replace('./');
  else parent.postMessage('aktau-practice-return', parentOrigin);
}

async function startPractice(): Promise<void> {
  installPracticeStorage(window, params.get('lang'), params.get('muted') === 'true');
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    leave();
  }, true);
  const { i18n, t } = await import('./i18n');
  document.documentElement.lang = i18n.getLocale();
  document.title = t('practice.launch');
  const { initGame } = await import('./main');
  await initGame(false, false, undefined, leave);
  if (parent !== window) parent.postMessage('aktau-practice-ready', parentOrigin);
}

void startPractice().catch(() => {
  if (parent === window) leave();
  else parent.postMessage('aktau-practice-error', parentOrigin);
});
