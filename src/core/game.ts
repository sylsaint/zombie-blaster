import type { LevelData } from './level';
import { computeReward, type Outcome, type Reward, type RunSummary } from './rewards';
import { Rng } from './rng';
import { applyReward, attackDamageBonus, buyAttack, defaultSave, levelRecord, withMuted, type SaveData } from './save';
import { Run, type RunEvent } from './sim';
import type { SkillId } from './skills';
import { applyDrag, SQUAD } from './squad';
import { drawOffer } from './upgrades';

export type Screen = 'menu' | 'playing' | 'upgrade' | 'result';

export interface RunResult {
  summary: RunSummary;
  reward: Reward;
}

export type GameEvent =
  | { type: 'screen'; from: Screen; to: Screen }
  | { type: 'squad'; count: number }
  | { type: 'run'; event: RunEvent }
  | { type: 'offer'; cards: SkillId[] }
  | { type: 'picked'; card: SkillId }
  | { type: 'result'; result: RunResult }
  | { type: 'save'; save: SaveData };

export type GameListener = (event: GameEvent) => void;

/** Longest frame step the simulation accepts, so a backgrounded tab cannot jump the squad. */
export const MAX_STEP = 0.1;
/** feel.md: the game clock eases to 0 over 0.15 s before the upgrade cards pop. */
export const OFFER_SLOWDOWN = 0.15;

export interface GameOptions {
  startCount?: number;
  save?: SaveData;
  /** Seed for the first run; each later run derives a fresh seed from it. */
  seed?: number;
  levelCount?: number;
}

/**
 * Session state machine: menu → playing ⇄ upgrade → result → (retry | menu).
 * Pure logic: no rendering, DOM or timers. The host calls `update(dt)` every frame.
 */
export class Game {
  private _screen: Screen = 'menu';
  private _run: Run;
  private _save: SaveData;
  private _elapsed = 0;
  private _paused = false;
  private _offer: SkillId[] | null = null;
  private _offersShown = 0;
  private _result: RunResult | null = null;
  private slowdown = -1;
  private readonly seeds: Rng;
  private readonly offerRng: Rng;
  private readonly listeners = new Set<GameListener>();
  private readonly levelCount: number;

  constructor(
    readonly level: LevelData,
    private readonly opts: GameOptions = {},
  ) {
    this._save = opts.save ?? defaultSave();
    this.seeds = new Rng(opts.seed ?? 0x5eed);
    this.offerRng = new Rng((opts.seed ?? 0x5eed) ^ 0x9e3779b9);
    this.levelCount = opts.levelCount ?? 3;
    this._run = this.newRun();
  }

  get screen(): Screen {
    return this._screen;
  }

  get run(): Run {
    return this._run;
  }

  get save(): SaveData {
    return this._save;
  }

  get squadX(): number {
    return this._run.squadX;
  }

  get targetX(): number {
    return this._run.targetX;
  }

  get squadCount(): number {
    return this._run.count;
  }

  /** Metres travelled in the current run. */
  get distance(): number {
    return this._run.distance;
  }

  /** Seconds since the current screen was entered. */
  get elapsed(): number {
    return this._elapsed;
  }

  get paused(): boolean {
    return this._paused;
  }

  /** Cards on the open upgrade modal, or null. */
  get offer(): readonly SkillId[] | null {
    return this._offer;
  }

  get upgradesOffered(): number {
    return this._offersShown;
  }

  get result(): RunResult | null {
    return this._result;
  }

  get outcome(): Outcome | null {
    return this._result?.summary.outcome ?? null;
  }

  /** Simulation speed: 1 normally, easing to 0 while the upgrade modal is about to open. */
  get timeScale(): number {
    if (this._screen === 'upgrade') {
      return 0;
    }
    return this.slowdown >= 0 ? Math.max(0, 1 - this.slowdown / OFFER_SLOWDOWN) : 1;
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

  /** result → playing with a fresh run. */
  retry(): boolean {
    if (this._screen !== 'result') {
      return false;
    }
    this.resetRun();
    this.setScreen('playing');
    return true;
  }

  /** playing / upgrade / result → menu. An unfinished run is abandoned without rewards. */
  backToMenu(): boolean {
    if (this._screen === 'menu') {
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
    this._run.setTarget(applyDrag(this._run.targetX, screenDx, viewportWidth, this._run.count));
  }

  /** Visibility pause: no simulation time passes until `resume()`. */
  pause(): void {
    this._paused = true;
  }

  resume(): void {
    this._paused = false;
  }

  pickUpgrade(index: number): boolean {
    const card = this._offer?.[index];
    if (this._screen !== 'upgrade' || !card) {
      return false;
    }
    const before = this._run.count;
    this._run.applySkill(card);
    this._run.pendingOffers = Math.max(0, this._run.pendingOffers - 1);
    this._offer = null;
    this.emit({ type: 'picked', card });
    if (this._run.count !== before) {
      this.emit({ type: 'squad', count: this._run.count });
    }
    if (this._run.pendingOffers > 0) {
      this.openOffer();
    } else {
      this.slowdown = -1;
      this.setScreen('playing');
    }
    return true;
  }

  update(dt: number): void {
    const step = Math.min(Math.max(Number.isFinite(dt) ? dt : 0, 0), MAX_STEP);
    if (this._paused) {
      return;
    }
    this._elapsed += step;
    if (this._screen !== 'playing') {
      return;
    }
    if (this.slowdown < 0 && this._run.pendingOffers > 0) {
      this.slowdown = 0;
    }
    let simDt = step;
    if (this.slowdown >= 0) {
      const t0 = this.slowdown;
      const t1 = Math.min(t0 + step, OFFER_SLOWDOWN);
      // Integral of the linear 1 → 0 ramp over [t0, t1].
      simDt = t1 - t0 - (t1 * t1 - t0 * t0) / (2 * OFFER_SLOWDOWN);
      this.slowdown = t0 + step;
    }
    const before = this._run.count;
    this._run.advance(simDt);
    this.drainRunEvents();
    if (this._run.count !== before) {
      this.emit({ type: 'squad', count: this._run.count });
    }
    if (this._run.outcome !== null) {
      this.finish();
      return;
    }
    if (this.slowdown >= OFFER_SLOWDOWN) {
      this.openOffer();
    }
  }

  setSquadCount(count: number): void {
    const before = this._run.count;
    this._run.setCount(Math.min(Math.max(Math.floor(count), 0), SQUAD.logicCap));
    if (this._run.count !== before) {
      this.emit({ type: 'squad', count: this._run.count });
    }
  }

  /** Spends coins on the next attack level. Returns false when not affordable or not unlocked. */
  buyAttack(): boolean {
    const next = buyAttack(this._save);
    if (!next) {
      return false;
    }
    this.setSave(next);
    return true;
  }

  setMuted(muted: boolean): void {
    if (this._save.settings.muted !== muted) {
      this.setSave(withMuted(this._save, muted));
    }
  }

  private setSave(save: SaveData): void {
    this._save = save;
    this.emit({ type: 'save', save });
  }

  private openOffer(): void {
    this._offer = drawOffer(this.offerRng, this._run.skills, this._offersShown === 0);
    this._offersShown++;
    if (this._screen !== 'upgrade') {
      this.setScreen('upgrade');
    }
    this.emit({ type: 'offer', cards: [...this._offer] });
  }

  private finish(): void {
    const summary = this._run.summary();
    const reward = computeReward(this.level, summary, levelRecord(this._save, this.level.levelIndex));
    this._result = { summary, reward };
    this._offer = null;
    this.slowdown = -1;
    this.setSave(applyReward(this._save, this.level.levelIndex, reward, summary.outcome === 'win', this.levelCount));
    this.setScreen('result');
    this.emit({ type: 'result', result: this._result });
  }

  private drainRunEvents(): void {
    const events = this._run.events.splice(0);
    for (const event of events) {
      this.emit({ type: 'run', event });
    }
  }

  private newRun(): Run {
    return new Run(this.level, {
      seed: Math.floor(this.seeds.next() * 2 ** 31),
      startCount: this.opts.startCount ?? SQUAD.startCount,
      damageBonus: attackDamageBonus(this._save),
    });
  }

  private resetRun(): void {
    const before = this._run.count;
    this._run = this.newRun();
    this._elapsed = 0;
    this._offer = null;
    this._offersShown = 0;
    this._result = null;
    this.slowdown = -1;
    if (this._run.count !== before) {
      this.emit({ type: 'squad', count: this._run.count });
    }
  }

  private setScreen(to: Screen): void {
    const from = this._screen;
    this._screen = to;
    this._elapsed = 0;
    this.emit({ type: 'screen', from, to });
  }

  private emit(event: GameEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}
