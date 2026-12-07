import { ICONS } from './Icons';
import { soundManager } from '../managers/SoundManager';
import { gameState } from '../simulation/GameState';
import type { DistrictOrder } from '../simulation/DistrictPlan';
import { tickSystem } from '../simulation/TickSystem';
import { HISTORICAL_FACTS, getFactById, getFactByTrigger, type HistoricalFact } from '../data/historicalFacts';
import { getChronicleClue } from './chronicleClue';
import { ChronicleInbox, loadStoryIds, saveStoryIds } from './ChronicleInbox';
import { ChroniclePostcard } from './ChroniclePostcard';
import { t, td, i18n } from '../i18n';
import { keyMatches } from '../utils/keyboard';

const STORAGE_KEY = 'aktau-chronicle-discovered';
const STORAGE_KEY_READ = 'aktau-chronicle-read';

export class Chronicle {
  private readonly discoveredFacts = loadStoryIds(STORAGE_KEY);
  private readonly readFacts = loadStoryIds(STORAGE_KEY_READ);
  private readonly inbox = new ChronicleInbox();
  private readonly postcard: ChroniclePostcard;
  private offered: HistoricalFact[] = [];
  private modalEl!: HTMLDialogElement;
  private archiveEl!: HTMLDialogElement;
  private archiveBtn!: HTMLButtonElement;
  private unreadBadge!: HTMLSpanElement;

  private hasShownWinterFact = false;
  private hasShownReactorWarning = false;

  constructor() {
    this.createModalElement();
    this.createArchiveElement();
    this.createArchiveButton();
    this.postcard = new ChroniclePostcard(id => {
      const story = this.offered.find(fact => fact.id === id);
      if (story && this.canOpenChronicle()) this.showModal(story);
    }, () => {
      this.inbox.fileLater(this.offered);
      this.refreshPostcard();
      this.archiveBtn.focus({ preventScroll: true });
    });
    this.setupEventListeners();

    if (gameState.getDay() === 1) this.triggerFact('day', 1);
    this.refreshPostcard();
  }

  private refreshPostcard(): void {
    this.offered = this.inbox.pending(this.discoveredFacts, this.readFacts);
    const [story] = this.offered;
    if (story) this.postcard.show(story, this.offered.length);
    else this.postcard.hide();
  }

  private canOpenChronicle(): boolean {
    return !gameState.isGameOver() && !tickSystem.hasOpenModal() &&
      !document.querySelector('#intro-overlay, body.first-shift, dialog[open]');
  }

  private getUnreadCount(): number {
    let count = 0;
    for (const factId of this.discoveredFacts) {
      if (!this.readFacts.has(factId)) {
        count++;
      }
    }
    return count;
  }

  private updateUnreadBadge(): void {
    const count = this.getUnreadCount();
    this.unreadBadge.textContent = String(count);
    this.unreadBadge.classList.toggle('visible', count > 0);
    this.archiveBtn.setAttribute(
      'aria-label',
      count ? t('chronicle.unreadCount', { count }) : t('shortcuts.chronicle')
    );
  }

  private markAsRead(factId: string): void {
    if (!this.readFacts.has(factId)) {
      this.readFacts.add(factId);
      saveStoryIds(STORAGE_KEY_READ, this.readFacts);
      this.updateUnreadBadge();
      this.postcard.hide();
      this.refreshPostcard();
    }
  }

  private createModalElement(): void {
    this.modalEl = document.createElement('dialog');
    this.modalEl.id = 'chronicle-modal';
    this.modalEl.setAttribute('aria-labelledby', 'chronicle-story-title');
    this.modalEl.addEventListener('keydown', event => event.stopPropagation());
    this.modalEl.innerHTML = `
      <div class="chronicle-modal-content">
        <div class="chronicle-modal-header">
          <span class="chronicle-modal-category"></span>
          <button class="chronicle-modal-close" autofocus aria-label="${t('menu.close')}">${ICONS.close}</button>
        </div>
        <h2 id="chronicle-story-title" class="chronicle-modal-title"></h2>
        <figure class="chronicle-modal-image-container">
          <img class="chronicle-modal-image" alt="" />
          <figcaption class="chronicle-illustration-credit">${t('chronicle.illustration')}</figcaption>
        </figure>
        <div class="chronicle-modal-body">
          <figure class="chronicle-field-report" hidden>
            <figcaption>${t('chronicle.slip')}</figcaption>
            <dl><dt>${t('chronicle.material')}</dt><dd>${t('chronicle.metal')}</dd></dl>
          </figure>
          <div class="chronicle-modal-text"></div>
        </div>
        <div class="chronicle-modal-footer">
          <button class="chronicle-modal-back">
            ← ${t('chronicle.backToArchive')}
          </button>
          <a class="chronicle-modal-wiki" href="#" target="_blank" rel="noopener noreferrer">
            ${ICONS.externalLink} <span></span>
          </a>
        </div>
      </div>
    `;
    document.body.appendChild(this.modalEl);

    // Close handlers
    this.modalEl.addEventListener('click', (e) => {
      if (e.target === this.modalEl) this.hideModal();
    });
    this.modalEl.addEventListener('cancel', (e) => {
      e.preventDefault();
      this.hideModal();
    });

    const closeBtn = this.modalEl.querySelector('.chronicle-modal-close');
    closeBtn?.addEventListener('click', () => this.hideModal());

    // Back to archive button
    const backBtn = this.modalEl.querySelector('.chronicle-modal-back');
    backBtn?.addEventListener('click', () => {
      this.hideModal();
      this.showArchive(this.modalEl.dataset.factId);
    });

    window.addEventListener('keydown', (e) => {
      // J for Journal/Chronicle archive
      const active = document.activeElement;
      if (e.defaultPrevented || e.repeat || e.altKey || e.ctrlKey || e.metaKey ||
          active?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (keyMatches(e.key, 'j') && this.canOpenChronicle()) {
        e.preventDefault();
        this.showArchive();
        soundManager.play('click');
      }
    });
  }

  private createArchiveElement(): void {
    this.archiveEl = document.createElement('dialog');
    this.archiveEl.id = 'chronicle-archive';
    this.archiveEl.setAttribute('aria-labelledby', 'chronicle-archive-title');
    this.archiveEl.addEventListener('keydown', event => event.stopPropagation());
    this.archiveEl.innerHTML = `
      <div class="chronicle-archive-content">
        <div class="chronicle-archive-header">
          <div class="chronicle-archive-heading">
            <h2 id="chronicle-archive-title">${t('chronicle.archiveTitle')}</h2>
            <div class="chronicle-archive-stats"></div>
          </div>
          <button class="chronicle-archive-close" autofocus aria-label="${t('menu.close')}">${ICONS.close}</button>
        </div>
        <div class="chronicle-archive-list">
          <div class="chronicle-archive-entries"></div>
          <div class="chronicle-archive-footer">
            <details><summary>${t('chronicle.options')}</summary>
              <button class="chronicle-reset-btn">${t('chronicle.reset')}</button>
            </details>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(this.archiveEl);

    // Close handlers
    this.archiveEl.addEventListener('click', (e) => {
      if (e.target === this.archiveEl) this.hideArchive();
    });
    this.archiveEl.addEventListener('cancel', (e) => {
      e.preventDefault();
      this.hideArchive();
    });

    this.archiveEl.querySelector('.chronicle-archive-entries')!.addEventListener('click', (e) => {
      const card = e.target instanceof Element && e.target.closest<HTMLButtonElement>('[data-fact-id]');
      const fact = card && getFactById(card.dataset.factId!);
      if (!fact) return;
      this.hideArchive();
      this.showModal(fact);
    });

    const closeBtn = this.archiveEl.querySelector('.chronicle-archive-close');
    closeBtn?.addEventListener('click', () => this.hideArchive());

    // Reset button handler
    const resetBtn = this.archiveEl.querySelector('.chronicle-reset-btn');
    resetBtn?.addEventListener('click', () => {
      if (!window.confirm(t('chronicle.confirmReset'))) return;
      this.reset();
      this.updateArchiveContent();
      this.archiveEl.querySelector<HTMLDetailsElement>('details')!.open = false;
      this.archiveEl.querySelector<HTMLElement>('summary')!.focus();
      soundManager.play('click');
    });
  }

  private createArchiveButton(): void {
    this.archiveBtn = document.createElement('button');
    this.archiveBtn.id = 'chronicle-btn';
    this.archiveBtn.type = 'button';
    this.archiveBtn.setAttribute('aria-haspopup', 'dialog');
    this.archiveBtn.setAttribute('aria-controls', 'chronicle-archive');
    this.archiveBtn.setAttribute('aria-keyshortcuts', 'J');
    this.archiveBtn.innerHTML = `<span class="icon-wrap">${ICONS.chronicle}</span><span class="mobile-menu-label">${t('chronicle.short')}</span>`;
    this.archiveBtn.title = t('chronicle.button');
    this.archiveBtn.addEventListener('click', () => {
      if (!this.canOpenChronicle()) return;
      soundManager.play('click');
      this.showArchive();
    });

    // Add unread badge
    this.unreadBadge = document.createElement('span');
    this.unreadBadge.className = 'chronicle-unread-badge';
    this.unreadBadge.setAttribute('aria-hidden', 'true');
    this.archiveBtn.appendChild(this.unreadBadge);

    document.body.appendChild(this.archiveBtn);

    // Update badge after creation
    this.updateUnreadBadge();
  }

  private setupEventListeners(): void {
    // Day advance - check for day-based facts
    gameState.on('dayAdvance', (day) => {
      this.triggerFact('day', day as number);
      this.checkSeasonMilestone();
    });

    // Restoring a saved building redraws it, but only construction earns a story.
    gameState.on('buildingConstructed', (building) => {
      const b = building as { type: string };
      this.checkBuildingTrigger(b.type);
    });

    gameState.on('orderComplete', (order) => {
      if ((order as DistrictOrder).id === 'homes') this.triggerFact('milestone', 'first_move_in');
    });

    // A save can be restored either before the Chronicle starts or later from the HUD.
    const restoreMoveIn = () => {
      if (gameState.getCompletedOrders() > 0) this.triggerFact('milestone', 'first_move_in');
    };
    restoreMoveIn();
    gameState.on('cityLoaded', restoreMoveIn);
    gameState.on('resourceChange', () => {
      this.checkPopulationMilestones();
    });

    // Reactor warning
    gameState.on('reactorWarning', () => {
      if (!this.hasShownReactorWarning) {
        this.hasShownReactorWarning = true;
        this.triggerFact('milestone', 'reactor_warning');
      }
    });
  }

  private checkBuildingTrigger(buildingType: string): void {
    this.triggerFact('building', buildingType);
    const constructed = gameState.getConstructionCount();
    if (constructed >= 5) this.triggerFact('building', 5);
    if (constructed >= 10) this.triggerFact('building', 10);
  }

  private checkPopulationMilestones(): void {
    const population = gameState.getResources().population;

    if (population >= 200) {
      this.triggerFact('milestone', 'population_200');
    }
    if (population >= 500) {
      this.triggerFact('milestone', 'population_500');
    }
  }

  private checkSeasonMilestone(): void {
    const season = gameState.getSeason();
    if (season === 'winter' && !this.hasShownWinterFact) {
      // Show winter fact after surviving a few days of winter
      const day = gameState.getDay();
      const seasonDay = day % 30;
      if (seasonDay >= 5) {
        this.hasShownWinterFact = true;
        this.triggerFact('milestone', 'survive_winter');
      }
    }
  }

  private triggerFact(type: HistoricalFact['trigger']['type'], value: string | number): void {
    const fact = getFactByTrigger(type, value);
    if (fact) this.discover(fact);
  }

  private discover(fact: HistoricalFact): void {
    if (this.discoveredFacts.has(fact.id)) return;
    this.discoveredFacts.add(fact.id);
    saveStoryIds(STORAGE_KEY, this.discoveredFacts);
    this.updateUnreadBadge();
    this.refreshPostcard();
  }

  private showModal(fact: HistoricalFact): void {
    const categoryEl = this.modalEl.querySelector('.chronicle-modal-category');
    const titleEl = this.modalEl.querySelector('.chronicle-modal-title');
    const bodyEl = this.modalEl.querySelector('.chronicle-modal-text');
    const source = this.modalEl.querySelector<HTMLAnchorElement>('.chronicle-modal-wiki')!;

    const imageContainer = this.modalEl.querySelector('.chronicle-modal-image-container');
    const imageEl = this.modalEl.querySelector('.chronicle-modal-image') as HTMLImageElement;

    if (categoryEl) {
      categoryEl.textContent = td(`chronicle.category.${fact.category}`);
    }

    if (titleEl) titleEl.textContent = td(`fact.${fact.id}.title`);

    const report = this.modalEl.querySelector<HTMLElement>('.chronicle-field-report')!;
    report.hidden = fact.id !== 'closed-city';
    if (imageContainer && imageEl) {
      imageContainer.classList.remove('hidden');
      imageEl.onerror = () => imageContainer.classList.add('hidden');
      imageEl.alt = td(`fact.${fact.id}.imageAlt`);
      imageEl.src = `/pictures/chronicle/${fact.id}.webp`;
    }

    if (bodyEl) {
      // Convert paragraphs - use translated text
      const fullText = td(`fact.${fact.id}.full`);
      bodyEl.innerHTML = fullText
        .split('\n\n')
        .map((p) => `<p>${p}</p>`)
        .join('');
    }

    const url = fact.articleUrl ?? fact.wikiUrls?.[i18n.getLocale()] ?? fact.wikiUrls?.en;
    source.hidden = !url;
    if (url) {
      source.href = url;
      const label = fact.articleUrl ? 'sight.source' : 'chronicle.wikiLink';
      source.querySelector('span')!.textContent = t(fact.id === 'closed-city' ? 'chronicle.paper' : label);
    }

    this.modalEl.dataset.factId = fact.id;
    this.modalEl.classList.add('open');
    this.modalEl.showModal();
    this.modalEl.querySelector('.chronicle-modal-content')!.scrollTop = 0;
    tickSystem.onModalOpen();
    this.markAsRead(fact.id);
  }

  private hideModal(): void {
    if (!this.modalEl.open) return;
    this.modalEl.close();
    this.modalEl.classList.remove('open');
    tickSystem.onModalClose();
    this.archiveBtn.focus({ preventScroll: true });
  }

  private showArchive(focusFactId?: string): void {
    this.updateArchiveContent();
    this.archiveEl.querySelector<HTMLDetailsElement>('details')!.open = false;
    this.archiveEl.classList.add('open');
    this.archiveEl.showModal();
    if (focusFactId) {
      this.archiveEl.querySelector<HTMLButtonElement>(`[data-fact-id="${focusFactId}"]`)?.focus();
    } else {
      this.archiveEl.querySelector('.chronicle-archive-list')!.scrollTop = 0;
    }
    tickSystem.onModalOpen();
  }

  private hideArchive(): void {
    if (!this.archiveEl.open) return;
    this.archiveEl.close();
    this.archiveEl.classList.remove('open');
    tickSystem.onModalClose();
    this.archiveBtn.focus({ preventScroll: true });
  }

  private updateArchiveContent(): void {
    // The saved discovery order puts the player's latest clipping on the cover.
    const stories = Array.from(this.discoveredFacts, getFactById)
      .filter((fact): fact is HistoricalFact => fact !== undefined)
      .reverse();
    const total = HISTORICAL_FACTS.length;
    this.archiveEl.querySelector('.chronicle-archive-stats')!.innerHTML = `
      <span class="archive-progress-text">${t('chronicle.discovered', { count: stories.length, total })}</span>
      <div class="archive-progress" aria-hidden="true"><div class="archive-progress-bar" style="width:${100 * stories.length / total}%"></div></div>`;

    const sections: string[] = [];
    for (const category of new Set(stories.map((fact) => fact.category))) {
      const entries = stories.filter((fact) => fact.category === category);
      const cards = entries.map(({ id }) => {
        const unread = !this.readFacts.has(id);
        const thumbnail = `/pictures/chronicle/thumbnail/${id}.webp`;
        const cover = id === stories[0].id
          ? `srcset="${thumbnail} 320w, /pictures/chronicle/${id}.webp 960w" sizes="(max-width: 660px) calc(100vw - 60px), 370px"`
          : '';
        return `<button type="button" class="archive-fact discovered${unread ? ' unread' : ''}" data-fact-id="${id}">
          <img class="archive-fact-image" src="${thumbnail}" ${cover} alt="" loading="lazy" decoding="async">
          <span class="archive-fact-copy">
            ${unread ? `<span class="archive-fact-new">${t('chronicle.new')}</span>` : ''}
            <span class="archive-fact-title">${td(`fact.${id}.title`)}</span>
            <span class="archive-fact-preview">${td(`fact.${id}.short`)}</span>
          </span>
        </button>`;
      });
      sections.push(`<section class="archive-category">
        <h3>${td(`chronicle.category.${category}`)}</h3>
        <div class="archive-facts">${cards.join('')}</div>
      </section>`);
    }

    const clue = getChronicleClue(this.discoveredFacts);
    this.archiveEl.querySelector('.chronicle-archive-entries')!.innerHTML =
      (clue ? `<p class="archive-clue"><span aria-hidden="true">${ICONS.pin}</span>${clue}</p>` : '') +
      sections.join('');
  }

  public visitReactor(): void {
    this.triggerFact('milestone', 'visit_reactor');
  }

  public reset(): void {
    this.discoveredFacts.clear();
    saveStoryIds(STORAGE_KEY, this.discoveredFacts);
    this.readFacts.clear();
    saveStoryIds(STORAGE_KEY_READ, this.readFacts);
    this.inbox.reset();
    this.refreshPostcard();
    this.updateUnreadBadge();
    this.hasShownWinterFact = false;
    this.hasShownReactorWarning = false;
  }
}
