/** feel.md §2.3: trauma caps at 1, decays 1.8/s, offset = trauma² × max amplitude. */
export const TRAUMA_CAP = 1;
export const TRAUMA_DECAY = 1.8;
export const SHAKE_METRES = 0.4;

/**
 * Trauma-based screen shake. Pure (no three.js) so it can be unit-tested. It runs on real time,
 * so hit-stop never freezes it, and with `enabled = false` the offset is always exactly 0.
 */
export class Shake {
  trauma = 0;
  enabled = true;

  add(amount: number): void {
    if (amount > 0) {
      this.trauma = Math.min(TRAUMA_CAP, this.trauma + amount);
    }
  }

  update(dt: number): void {
    this.trauma = Math.max(0, this.trauma - TRAUMA_DECAY * Math.max(dt, 0));
  }

  reset(): void {
    this.trauma = 0;
  }

  /** Camera offset in metres at `time` seconds. */
  offset(time: number): { x: number; y: number } {
    if (!this.enabled || this.trauma <= 0) {
      return { x: 0, y: 0 };
    }
    const amp = this.trauma * this.trauma * SHAKE_METRES;
    return { x: amp * Math.sin(time * 71.3), y: amp * Math.sin(time * 53.7 + 1.3) };
  }
}
