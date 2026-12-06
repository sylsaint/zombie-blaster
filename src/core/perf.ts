import type { PoolCensus } from './pool';

/**
 * Frame-time hook for an infinite-mode session (AC-INF-06).
 * Temperature and battery stay null: this build does not invent device readings.
 * QA copies the logged marks and fills those two columns on a Xiaomi 15 Pro.
 */

export const DRAW_CALL_BUDGET = 38;
export const PERF_AVG_FPS_MIN = 45;
export const PERF_LOW_FPS_MIN = 25;
export const PERF_SESSION_SECONDS = 12 * 60;
/** Session start, minute 2 (heap baseline), 6 minutes, 12 minutes. */
export const PERF_MARKS = [0, 2 * 60, 6 * 60, 12 * 60] as const;

export interface PerfSample {
  drawCalls: number;
  round: number;
  grunts: number;
  heap?: number | null;
  /** Enemy pool at this frame. Omitted samples keep the previous mark's census. */
  enemyPool?: PoolCensus | null;
  /** Bullet pool at this frame. Omitted samples keep the previous mark's census. */
  bulletPool?: PoolCensus | null;
}

export interface PerfMark {
  t: number;
  avgFps: number;
  low1Fps: number;
  peakDrawCalls: number;
  round: number;
  grunts: number;
  /** JS heap at the mark, when the browser exposes it. Never invented. */
  heap: number | null;
  /** Mean FPS of the first 6 minutes, filled on the 6- and 12-minute marks. */
  fpsFirst: number | null;
  /** Mean FPS of the second 6 minutes, filled on the 12-minute mark. */
  fpsLast: number | null;
  /** Device QA only. The session logger never writes a temperature. */
  temperatureC: null;
  /** Device QA only. The session logger never writes a battery percent. */
  batteryPercent: null;
  /** Enemy pool census copied at the mark. Null until a sample reports one. */
  enemyPool: PoolCensus | null;
  /** Bullet pool census copied at the mark. Null until a sample reports one. */
  bulletPool: PoolCensus | null;
}

/** Average FPS of the slowest 1% of frames. One frame is enough for a short sample. */
export function onePercentLowFps(dts: readonly number[]): number {
  const usable = dts.filter((dt) => dt > 0 && Number.isFinite(dt));
  if (usable.length === 0) {
    return 0;
  }
  const sorted = [...usable].sort((a, b) => b - a);
  const n = Math.max(1, Math.ceil(sorted.length * 0.01));
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += sorted[i] ?? 0;
  }
  const avgDt = sum / n;
  return avgDt > 0 ? 1 / avgDt : 0;
}

export class PerfSession {
  t = 0;
  frames = 0;
  peakDrawCalls = 0;
  private sumDt = 0;
  private readonly dts: number[] = [];
  private readonly marks: PerfMark[] = [];
  private nextMark = 0;
  private round = 0;
  private grunts = 0;
  private heap: number | null = null;
  private enemyPool: PoolCensus | null = null;
  private bulletPool: PoolCensus | null = null;
  private readonly framesAt: { t: number; dt: number }[] = [];
  /** About 15 minutes at 120 fps. Older samples fall out of the 1% low window; marks already taken stay. */
  private readonly sampleCap = 15 * 60 * 120;

  reset(): void {
    this.t = 0;
    this.frames = 0;
    this.peakDrawCalls = 0;
    this.sumDt = 0;
    this.dts.length = 0;
    this.marks.length = 0;
    this.nextMark = 0;
    this.round = 0;
    this.grunts = 0;
    this.heap = null;
    this.enemyPool = null;
    this.bulletPool = null;
    this.framesAt.length = 0;
  }

  get avgFps(): number {
    return this.sumDt > 0 ? this.frames / this.sumDt : 0;
  }

  get low1Fps(): number {
    return onePercentLowFps(this.dts);
  }

  get markLog(): readonly PerfMark[] {
    return this.marks;
  }

  /** Records one displayed frame. Returns marks crossed by this frame (usually none). */
  note(dt: number, sample: PerfSample): PerfMark[] {
    if (!(dt > 0) || !Number.isFinite(dt)) {
      return [];
    }
    this.t += dt;
    this.frames++;
    this.sumDt += dt;
    this.round = sample.round;
    this.grunts = sample.grunts;
    if (sample.heap !== undefined) {
      this.heap = sample.heap;
    }
    if (sample.enemyPool !== undefined) {
      this.enemyPool = sample.enemyPool ? { ...sample.enemyPool } : null;
    }
    if (sample.bulletPool !== undefined) {
      this.bulletPool = sample.bulletPool ? { ...sample.bulletPool } : null;
    }
    this.framesAt.push({ t: this.t, dt });
    if (this.framesAt.length > this.sampleCap) {
      this.framesAt.splice(0, this.framesAt.length - this.sampleCap);
    }
    if (sample.drawCalls > this.peakDrawCalls) {
      this.peakDrawCalls = sample.drawCalls;
    }
    this.dts.push(dt);
    if (this.dts.length > this.sampleCap) {
      this.dts.splice(0, this.dts.length - this.sampleCap);
    }
    const crossed: PerfMark[] = [];
    while (this.nextMark < PERF_MARKS.length && this.t + 1e-6 >= (PERF_MARKS[this.nextMark] ?? Infinity)) {
      const mark = this.capture(PERF_MARKS[this.nextMark] ?? this.t);
      this.marks.push(mark);
      crossed.push(mark);
      this.nextMark++;
    }
    return crossed;
  }

  private capture(t: number): PerfMark {
    return {
      t,
      avgFps: this.avgFps,
      low1Fps: this.low1Fps,
      peakDrawCalls: this.peakDrawCalls,
      round: this.round,
      grunts: this.grunts,
      heap: this.heap,
      fpsFirst: this.t >= 6 * 60 ? this.windowFps(0, 6 * 60) : null,
      fpsLast: this.t >= 12 * 60 ? this.windowFps(6 * 60, 12 * 60) : null,
      temperatureC: null,
      batteryPercent: null,
      enemyPool: this.enemyPool ? { ...this.enemyPool } : null,
      bulletPool: this.bulletPool ? { ...this.bulletPool } : null,
    };
  }

  private windowFps(t0: number, t1: number): number {
    let sum = 0;
    let n = 0;
    for (const frame of this.framesAt) {
      if (frame.t > t0 && frame.t <= t1 && frame.dt > 0) {
        sum += frame.dt;
        n++;
      }
    }
    return n > 0 && sum > 0 ? n / sum : 0;
  }
}
