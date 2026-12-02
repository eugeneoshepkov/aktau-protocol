import type { HistoricalFact } from '../data/historicalFacts';
import { t, td } from '../i18n';
import './chronicle-postcard.css';

export class ChroniclePostcard {
  private readonly card = document.createElement('aside');
  private readonly announcement = document.createElement('span');
  private readonly art: HTMLImageElement;
  private readonly title: HTMLElement;
  private readonly count: HTMLElement;
  private deferredFact?: HistoricalFact;
  private announcedId?: string;
  private pointerOverCard = false;

  constructor(onRead: (id: string) => void, onLater: () => void) {
    this.card.id = 'chronicle-postcard';
    this.card.hidden = true;
    this.card.setAttribute('aria-labelledby', 'chronicle-postcard-heading chronicle-postcard-title');
    this.card.innerHTML = `
      <img class="postcard-art" alt="" width="134" height="100" decoding="async">
      <div class="postcard-copy">
        <p class="postcard-heading">
          <span id="chronicle-postcard-heading">${t('chronicle.postcard.from')}</span>
          <span class="postcard-count" hidden></span>
        </p>
        <h2 id="chronicle-postcard-title"></h2>
        <div class="postcard-actions">
          <button type="button" id="chronicle-postcard-read" aria-labelledby="chronicle-postcard-read-label chronicle-postcard-title" aria-haspopup="dialog" aria-controls="chronicle-modal"><span id="chronicle-postcard-read-label">${t('chronicle.postcard.read')}</span></button>
          <button type="button" id="chronicle-postcard-later" aria-label="${t('chronicle.postcard.keep')}">${t('chronicle.postcard.later')}</button>
        </div>
      </div>`;
    this.art = this.card.querySelector('img')!;
    this.title = this.card.querySelector('h2')!;
    this.count = this.card.querySelector('.postcard-count')!;
    this.card.querySelector('#chronicle-postcard-read')!.addEventListener('click', () => {
      const id = this.card.dataset.factId;
      if (id) onRead(id);
    });
    this.card.querySelector('#chronicle-postcard-later')!.addEventListener('click', onLater);
    this.announcement.className = 'postcard-announcement';
    this.announcement.setAttribute('role', 'status');
    this.card.append(this.announcement);
    document.body.append(this.card);

    const releaseStory = () => queueMicrotask(() => {
      if (this.deferredFact && !this.isEngaged()) this.display(this.deferredFact);
    });
    this.card.addEventListener('pointerenter', (event) => {
      this.pointerOverCard = event.pointerType !== 'touch';
    });
    this.card.addEventListener('pointerleave', () => {
      this.pointerOverCard = false;
      releaseStory();
    });
    this.card.addEventListener('focusout', releaseStory);
    // Busy map states hide the postcard in CSS. Announce it only once the player can read it.
    new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) this.announce();
      else releaseStory();
    }).observe(this.card);
  }

  public show(fact: HistoricalFact, count: number): void {
    const hideCount = count <= 1;
    const more = hideCount ? '' : t('chronicle.postcard.more', { count: count - 1 });
    if (this.count.textContent !== more) this.count.textContent = more;
    if (this.count.hidden !== hideCount) this.count.hidden = hideCount;
    if (this.card.hidden) this.card.hidden = false;
    if (this.card.dataset.factId !== fact.id && this.isEngaged()) this.deferredFact = fact;
    else this.display(fact);
  }

  public hide(): void {
    if (this.card.hidden) return;
    this.card.hidden = true;
    delete this.card.dataset.factId;
    this.deferredFact = undefined;
    this.announcedId = undefined;
    this.pointerOverCard = false;
    this.announcement.textContent = '';
  }

  private isEngaged(): boolean {
    return !!this.card.dataset.factId && !!this.card.getClientRects().length &&
      (this.card.matches(':focus-within') || this.pointerOverCard);
  }

  private display(fact: HistoricalFact): void {
    this.deferredFact = undefined;
    if (this.card.dataset.factId === fact.id) return;
    this.card.dataset.factId = fact.id;
    this.art.src = `/pictures/chronicle/thumbnail/${fact.id}.webp`;
    this.art.alt = td(`fact.${fact.id}.imageAlt`);
    this.title.textContent = td(`fact.${fact.id}.title`);
    // Let synchronous discoveries settle on their featured story before announcing.
    // The observer covers map controls which keep the card hidden beyond this frame.
    requestAnimationFrame(() => {
      if (this.card.getClientRects().length) this.announce();
    });
  }

  private announce(): void {
    const id = this.card.dataset.factId;
    if (!id || id === this.announcedId) return;
    this.announcedId = id;
    this.announcement.textContent = [t('chronicle.postcard.from'), this.title.textContent, this.count.textContent]
      .filter(Boolean).join(' · ');
  }
}
