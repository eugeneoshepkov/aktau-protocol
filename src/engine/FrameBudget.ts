const WINDOW_MS = 600;
const SCALE_STEP = 0.25;
const MAX_SCALE = 2;
const SLOW_FRAME_MS = 34;
const FAST_FRAME_MS = 22;
const FAST_WINDOWS_TO_RECOVER = 6;

/** CSS size stays fixed. A larger scale renders fewer 3D pixels. */
export class FrameBudget {
  private scale = 1;
  private elapsed = 0;
  private frames = 0;
  private fastWindows = 0;

  resetSample(): void {
    this.elapsed = 0;
    this.frames = 0;
    this.fastWindows = 0;
  }

  sample(frameMs: number): number | undefined {
    if (frameMs <= 0 || !Number.isFinite(frameMs)) return;
    this.elapsed += Math.min(frameMs, WINDOW_MS);
    this.frames++;
    // Sample several frames so a single expensive shader compile can't change the resolution.
    if (this.elapsed < WINDOW_MS || this.frames < 4) return;

    const average = this.elapsed / this.frames;
    this.elapsed = this.frames = 0;
    const before = this.scale;
    if (average > SLOW_FRAME_MS) {
      this.scale = Math.min(MAX_SCALE, this.scale + SCALE_STEP);
      this.fastWindows = 0;
    } else if (average < FAST_FRAME_MS && this.scale > 1) {
      if (++this.fastWindows >= FAST_WINDOWS_TO_RECOVER) {
        this.scale -= SCALE_STEP;
        this.fastWindows = 0;
      }
    } else {
      this.fastWindows = 0;
    }

    if (this.scale !== before) return this.scale;
  }
}
