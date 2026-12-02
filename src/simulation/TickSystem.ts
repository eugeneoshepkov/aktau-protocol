import { gameState } from './GameState';

export const NORMAL_DAY_MS = 1000;

export class TickSystem {
  private intervalId: number | null = null;
  private tickRate: number; // milliseconds per tick (1 tick = 1 day)
  private isPaused: boolean = false;
  private onTickCallbacks: Array<() => void> = [];
  private readonly playbackListeners = new Set<() => void>();
  private readonly modalsClosedListeners = new Set<() => void>();
  private openModalCount: number = 0;
  private wasPausedBeforeModal: boolean = false;

  constructor(tickRate: number = NORMAL_DAY_MS) {
    this.tickRate = tickRate;
  }

  /**
   * Start the game loop
   */
  public start(): void {
    if (this.intervalId !== null) {
      console.warn('TickSystem is already running');
      return;
    }

    console.log(`Starting game loop (${this.tickRate}ms per tick)`);
    this.intervalId = window.setInterval(() => {
      if (!this.isPaused) {
        this.processTick();
      }
    }, this.tickRate);
  }

  /**
   * Stop the game loop
   */
  public stop(): void {
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
      console.log('Game loop stopped');
    }
  }

  /**
   * Pause/resume the game
   */
  public pause(): void {
    // A warning or deliberate pause during a dialog must survive closing that dialog.
    if (this.openModalCount > 0) this.wasPausedBeforeModal = true;
    if (this.isPaused) return;
    this.isPaused = true;
    this.playbackListeners.forEach(listener => listener());
    console.log('Game paused');
  }

  public resume(): void {
    if (!this.isPaused) return;
    this.isPaused = false;
    this.playbackListeners.forEach(listener => listener());
    console.log('Game resumed');
  }

  public togglePause(): void {
    if (this.isPaused) {
      this.resume();
    } else {
      this.pause();
    }
  }

  public isPausedState(): boolean {
    return this.isPaused;
  }

  public onPlaybackChange(listener: () => void): () => void {
    this.playbackListeners.add(listener);
    return () => this.playbackListeners.delete(listener);
  }

  public hasOpenModal(): boolean {
    return this.openModalCount > 0;
  }

  public onModalsClosed(listener: () => void): () => void {
    this.modalsClosedListeners.add(listener);
    return () => this.modalsClosedListeners.delete(listener);
  }

  /**
   * Called when a modal opens. Pauses the game if not already paused by modal.
   */
  public onModalOpen(): void {
    if (this.openModalCount === 0) {
      this.wasPausedBeforeModal = this.isPaused;
      if (!this.isPaused) {
        this.pause();
      }
    }
    this.openModalCount++;
  }

  /**
   * Called when a modal closes. Resumes only if game wasn't paused before modals opened.
   */
  public onModalClose(): void {
    if (this.openModalCount === 0) return;
    this.openModalCount--;
    if (this.openModalCount > 0) return;
    if (!this.wasPausedBeforeModal) this.resume();
    this.modalsClosedListeners.forEach(listener => listener());
  }

  /**
   * Process a single tick
   */
  private processTick(): void {
    if (gameState.isGameOver()) {
      this.stop();
      return;
    }

    // Process game state tick
    gameState.tick();

    // Call registered callbacks
    for (const callback of this.onTickCallbacks) {
      callback();
    }
  }

  /**
   * Register a callback to be called on each tick
   */
  public onTick(callback: () => void): void {
    this.onTickCallbacks.push(callback);
  }

  /**
   * Remove a tick callback
   */
  public offTick(callback: () => void): void {
    const index = this.onTickCallbacks.indexOf(callback);
    if (index !== -1) {
      this.onTickCallbacks.splice(index, 1);
    }
  }

  /**
   * Change tick rate (speed)
   */
  public setTickRate(ms: number): void {
    if (ms === this.tickRate) return;
    this.tickRate = ms;
    if (this.intervalId !== null) {
      this.stop();
      this.start();
    }
    this.playbackListeners.forEach(listener => listener());
  }

  public getTickRate(): number {
    return this.tickRate;
  }

  /**
   * Manually trigger a single tick (useful for testing)
   */
  public manualTick(): void {
    this.processTick();
  }
}

// Singleton instance
export const tickSystem = new TickSystem();
