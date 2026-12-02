import { i18n, t } from '../i18n';
import { CHECKPOINT_INTERVAL, CHECKPOINT_LIMIT, listSavePoints, type SavePoint } from '../simulation/CitySaves';
import { ICONS } from './Icons';
import './save-picker.css';

export function openSavePicker(
  onSelect: (point: SavePoint) => boolean,
  onClose?: () => void,
  points: readonly SavePoint[] = listSavePoints()
): boolean {
  if (!points.length || document.getElementById('city-save-picker')) return false;
  const dialog = document.createElement('dialog');
  dialog.id = 'city-save-picker';
  dialog.setAttribute('aria-labelledby', 'city-save-heading');
  const retention = t('saves.retention', { days: CHECKPOINT_INTERVAL, count: CHECKPOINT_LIMIT });
  const canReplaceAutosaves = points.length > 1 && points.some(point => point.source === 'checkpoint');
  dialog.innerHTML = `
    <header>
      <h2 id="city-save-heading">${t('saves.choose')}</h2>
      <button type="button" class="save-close" aria-label="${t('menu.close')}">${ICONS.close}</button>
    </header>
    <p class="save-retention">${retention}${canReplaceAutosaves ? ' ' + t('saves.branch') : ''}</p>
    <ul class="save-list"></ul>
    <p class="save-error" role="alert"></p>`;
  const list = dialog.querySelector('ul')!;
  const dates = new Intl.DateTimeFormat(i18n.getLocale(), {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'
  });
  for (const point of points) {
    const row = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.source = point.source;
    button.dataset.saveId = point.id;
    const source = t(point.source === 'manual' ? 'saves.manual' : 'saves.auto');
    const date = new Date(point.savedAt);
    const when = point.savedAt > 0 && Number.isFinite(date.getTime()) ? dates.format(date) : '';
    const details = [t('saves.residents', { count: point.population })];
    if (point.campaignWon) details.unshift(t('saves.campaignWon'));
    if (when) details.push(when);
    const repair = [];
    if (point.waterRepairDays !== null) repair.push(t('saves.waterRepair', { days: point.waterRepairDays }));
    if (point.heatRepairDays !== null) repair.push(t('saves.heatRepair', { days: point.heatRepairDays }));
    button.innerHTML = `
      <span class="save-day">${t('saves.day', { day: point.day })}</span>
      <span class="save-source">${source}</span>
      <span class="save-details">${details.join(' · ')}</span>
      ${repair.length ? `<span class="save-repair">${repair.join(' · ')}</span>` : ''}`;
    button.autofocus = !list.childElementCount;
    button.addEventListener('click', () => {
      if (onSelect(point)) dialog.close();
      else dialog.querySelector('.save-error')!.textContent = t('saves.unavailable');
    });
    row.append(button);
    list.append(row);
  }
  dialog.querySelector('.save-close')!.addEventListener('click', () => dialog.close());
  dialog.addEventListener('keydown', (event) => event.stopPropagation());
  dialog.addEventListener('close', () => {
    dialog.remove();
    onClose?.();
  }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
  return true;
}
