import type { LevelData } from './level';
import { applyDrag, clampSquadX, SQUAD, stepSquadX } from './squad';

export type Screen = 'menu' | 'playing';

export type GameEvent = { type: 'screen'; from: Screen; to: Screen } | { type: 'squad'; count: number };

export type GameListener = (event: GameEvent) => void;

/** Longest frame step the simulation accepts, so a backgrounded tab cannot jump the squad. */
export const MAX_STEP = 0.1;

/**
 * Run state for one session. Pure logic: no rendering, DOM or timers.
 * The host calls `update(dt)` every frame and forwards input through `drag()`.
 */
export class Game {
  private _screen: Screen = 'menu';
  private _squadX = 0;
  private _targetX = 0;
  private _squadCount: number;
  private _distance = 0;
  private _elapsed = 0;
  private readonly listeners = new Set<GameListener>();

  constructor(
    readonly level: LevelData,
    private readonly startCount: number = SQUAD.startCount,
  ) {
    this._squadCount = startCount;
  }

  get screen(): Screen {
    return this._screen;
  }

  get squadX(): number {
    return this._squadX;
  }

  get targetX(): number {
    return this._targetX;
  }

  get squadCount(): number {
    return this._squadCount;
  }

  /** Metres travelled in the current run. */
  get distance(): number {
    return this._distance;
  }

  /** Seconds since the current screen was entered. */
  get elapsed(): number {
    return this._elapsed;
  }

  on(listener: GameListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** menu → playing. Starts a fresh run. Returns false if not on the menu. */
  start(): boolean {
    if (this._screen !== 'menu') {
      return false;
    }
    this.resetRun();
    this.setScreen('playing');
    return true;
  }

  /** playing → menu. Returns false if not playing. */
  backToMenu(): boolean {
    if (this._screen !== 'playing') {
      return false;
    }
    this.resetRun();
    this.setScreen('menu');
    return true;
  }

  /** Horizontal drag in screen pixels. Ignored outside of `playing`. */
  drag(screenDx: number, viewportWidth: number): void {
    if (this._screen !== 'playing') {
      return;
    }
    this._targetX = applyDrag(this._targetX, screenDx, viewportWidth, this._squadCount);
  }

  update(dt: number): void {
    const step = Math.min(Math.max(Number.isFinite(dt) ? dt : 0, 0), MAX_STEP);
    this._elapsed += step;
    if (this._screen !== 'playing') {
      return;
    }
    this._squadX = stepSquadX(this._squadX, this._targetX, step, this._squadCount);
    this._distance += SQUAD.forwardSpeed * step;
  }

  setSquadCount(count: number): void {
    const next = Math.max(0, Math.min(Math.floor(count), SQUAD.logicCap));
    if (next === this._squadCount) {
      return;
    }
    this._squadCount = next;
    this._targetX = clampSquadX(this._targetX, next);
    this._squadX = clampSquadX(this._squadX, next);
    this.emit({ type: 'squad', count: next });
  }

  private resetRun(): void {
    this._squadX = 0;
    this._targetX = 0;
    this._distance = 0;
    this._elapsed = 0;
    this.setSquadCount(this.startCount);
  }

  private setScreen(to: Screen): void {
    const from = this._screen;
    this._screen = to;
    this.emit({ type: 'screen', from, to });
  }

  private emit(event: GameEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}
