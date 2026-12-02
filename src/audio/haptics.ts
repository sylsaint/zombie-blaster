/**
 * Tiered phone-motor haptics (feel.md §3, v0.3.2). Pure aside from the optional vibrate call,
 * so tests inject `vibrate` and `now`.
 *
 * Feature detection only: no user-agent filter. Unsupported browsers, desktop, iOS Safari, and
 * a Chrome block before the first gesture all no-op. Every call is wrapped so a throw never
 * reaches the game loop.
 */

export type HapticEvent =
  | 'hit'
  | 'crit'
  | 'kill'
  | 'skillHit'
  | 'explosion'
  | 'bolt'
  | 'wallHit'
  | 'eliteKill'
  | 'shockwave'
  | 'bossKill';

export interface HapticSpec {
  priority: number;
  /** Milliseconds. A number is one pulse; an array is vibrate / pause / vibrate… */
  pattern: number | number[];
  /** Per-event quiet time in milliseconds. */
  cooldown: number;
}

export const HAPTIC_EVENTS: Record<HapticEvent, HapticSpec> = {
  hit: { priority: 1, pattern: 10, cooldown: 100 },
  crit: { priority: 2, pattern: 18, cooldown: 80 },
  kill: { priority: 2, pattern: 20, cooldown: 90 },
  skillHit: { priority: 2, pattern: 22, cooldown: 120 },
  explosion: { priority: 3, pattern: 35, cooldown: 140 },
  bolt: { priority: 3, pattern: [35, 30, 20], cooldown: 180 },
  wallHit: { priority: 4, pattern: [25, 40, 25], cooldown: 200 },
  eliteKill: { priority: 4, pattern: [30, 30, 50], cooldown: 250 },
  shockwave: { priority: 4, pattern: [50, 35, 40], cooldown: 250 },
  bossKill: { priority: 4, pattern: [50, 35, 40], cooldown: 250 },
};

/** Settings 「测试震动」 pulse. Fired inside the click handler so Android Chrome accepts it. */
export const HAPTIC_TEST_PATTERN: number[] = [25, 30, 25];

export type VibrateFn = (pattern: number | number[]) => void;

export interface HapticsOptions {
  /** `null` forces the silent fallback. Omit to use `navigator.vibrate` when it exists. */
  vibrate?: VibrateFn | null;
  /** Millisecond clock. Defaults to `performance.now`, then `Date.now`. */
  now?: () => number;
  enabled?: boolean;
}

export function patternDuration(pattern: number | readonly number[]): number {
  return typeof pattern === 'number' ? pattern : pattern.reduce((sum, part) => sum + part, 0);
}

function detectVibrate(): VibrateFn | null {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      return navigator.vibrate.bind(navigator);
    }
  } catch {
    // Reading navigator can throw in locked-down webviews.
  }
  return null;
}

function detectNow(): () => number {
  try {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      const clock = performance.now.bind(performance);
      return () => clock();
    }
  } catch {
    // Fall through to Date.now.
  }
  return () => Date.now();
}

export class Haptics {
  enabled: boolean;
  private readonly vibrate: VibrateFn | null;
  private readonly now: () => number;
  private readonly lastFired: Partial<Record<HapticEvent, number>> = {};
  private activeUntil = 0;
  private activePriority = 0;
  private activeStarted = 0;

  constructor(options: HapticsOptions = {}) {
    this.enabled = options.enabled ?? true;
    this.vibrate = options.vibrate === undefined ? detectVibrate() : options.vibrate;
    this.now = options.now ?? detectNow();
  }

  /**
   * Play `event` unless the motor is off, the event is still on cooldown, or a same-or-higher
   * priority pulse is still running. A strictly higher priority replaces the current pulse.
   */
  trigger(event: HapticEvent): void {
    if (!this.enabled) {
      return;
    }
    const spec = HAPTIC_EVENTS[event];
    const now = this.now();
    const last = this.lastFired[event];
    if (last !== undefined && now - last < spec.cooldown) {
      return;
    }
    if (now < this.activeUntil && spec.priority <= this.activePriority) {
      // Same simulation instant: keep the longer waveform (a 50% shockwave lands in the
      // same step as the wall hit that triggered it). A later equal pulse still waits.
      const duration = patternDuration(spec.pattern);
      const current = this.activeUntil - this.activeStarted;
      const heavierNow = now === this.activeStarted && spec.priority === this.activePriority && duration > current;
      if (!heavierNow) {
        return;
      }
    }
    this.fire(spec.pattern, spec.priority, now);
    this.lastFired[event] = now;
  }

  /** Immediate `[25, 30, 25]` pulse for the settings button. No-op while disabled. */
  testPulse(): void {
    if (!this.enabled) {
      return;
    }
    const now = this.now();
    this.fire(HAPTIC_TEST_PATTERN, 4, now);
  }

  /** Cancel the motor (`vibrate(0)`) and clear the active window. Works while disabled. */
  stop(): void {
    this.pulse(0);
    this.activeUntil = 0;
    this.activePriority = 0;
  }

  private fire(pattern: number | number[], priority: number, now: number): void {
    this.pulse(pattern);
    this.activeStarted = now;
    this.activeUntil = now + patternDuration(pattern);
    this.activePriority = priority;
  }

  private pulse(pattern: number | number[]): void {
    if (!this.vibrate) {
      return;
    }
    try {
      this.vibrate(pattern);
    } catch {
      // Blocked before a gesture, or unsupported. Stay silent.
    }
  }
}
