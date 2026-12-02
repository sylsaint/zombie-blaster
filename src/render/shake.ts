/**
 * Crisp micro-shake for major events only (feel.md §3, v0.3.2).
 *
 * Ordinary hits used to stack a `sin(time * 71.3)` buzz. On a 120 Hz phone that reads as
 * double vision. A big moment now gets one damped kick at ~22 rad/s: the offset starts at 0,
 * rises once, and trauma (capped at 0.45, decaying at 3.5/s) is gone in about 150 ms, before
 * the sine can reverse. A 220 ms cooldown drops the next impulse so back-to-back blasts do not
 * smear. With `enabled = false` the offset is exactly {0, 0}.
 */
export const TRAUMA_CAP = 0.45;
export const TRAUMA_DECAY = 3.5;
/** Metres of camera travel at trauma 1, before the trauma² curve. Down from 0.28. */
export const SHAKE_METRES = 0.1;
/** Seconds before another impulse may start. */
export const SHAKE_COOLDOWN = 0.22;
/** Angular frequency of the single kick. Kept in 20–25 rad/s so a 120 Hz panel does not strobe. */
export const SHAKE_OMEGA = 22;
/** Vertical share of the same kick. Same phase, so the camera nudges on a line instead of orbiting. */
export const SHAKE_KICK_Y = 0.45;

/** Screen-shake trauma. Hit / crit / kill / chain / freeze / ordinary skills stay at 0. */
export const EXPLOSION_TRAUMA = 0.15;
export const BOLT_TRAUMA = 0.14;
export const WALL_HIT_TRAUMA = 0.12;
export const ELITE_KILL_TRAUMA = 0.22;
export const BOSS_KILL_TRAUMA = 0.22;
export const SHOCKWAVE_TRAUMA = 0.24;

export class Shake {
  trauma = 0;
  enabled = true;
  private cooldown = 0;
  private age = 0;
  /** Peak accepted for this impulse. A later equal-or-smaller hit does not restart the kick. */
  private peak = 0;

  /**
   * One impulse. A bigger event during the cooldown raises the peak (`Math.max`) without
   * restarting the sine, so a shockwave on the same hit gets stronger instead of smearing.
   * An equal or smaller event is dropped until the cooldown ends.
   */
  add(amount: number): void {
    if (!this.enabled || !(amount > 0)) {
      return;
    }
    const next = Math.min(TRAUMA_CAP, amount);
    if (this.cooldown > 0) {
      if (next > this.peak) {
        this.peak = next;
        this.trauma = Math.max(this.trauma, next);
      }
      return;
    }
    this.peak = next;
    this.trauma = Math.max(this.trauma, next);
    this.age = 0;
    this.cooldown = SHAKE_COOLDOWN;
  }

  update(dt: number): void {
    const step = Math.max(dt, 0);
    if (this.trauma > 0) {
      this.age += step;
    }
    this.trauma = Math.max(0, this.trauma - TRAUMA_DECAY * step);
    this.cooldown = Math.max(0, this.cooldown - step);
  }

  reset(): void {
    this.trauma = 0;
    this.cooldown = 0;
    this.age = 0;
    this.peak = 0;
  }

  /** Camera offset in metres. Always {0, 0} when shake is off or the kick has decayed. */
  offset(): { x: number; y: number } {
    if (!this.enabled || this.trauma <= 0) {
      return { x: 0, y: 0 };
    }
    const amp = this.trauma * this.trauma * SHAKE_METRES;
    const kick = Math.sin(SHAKE_OMEGA * this.age);
    return { x: amp * kick, y: amp * kick * SHAKE_KICK_Y };
  }
}
