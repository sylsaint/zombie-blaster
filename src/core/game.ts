import { drawOffer, type Card } from './cards';
import { getLevel, isPlayable, type GameData } from './data';
import {
  infiniteBlueprints,
  infiniteCoins,
  infiniteQuitCoins,
  infiniteUnlocked,
} from './infinite';
import type { LevelData } from './level';
import { computeReward, type Outcome, type Reward, type RunSummary } from './rewards';
import { Rng } from './rng';
import {
  activeStartCore,
  applyReward,
  buyArmory,
  defaultSave,
  grantInfinite,
  levelRecord,
  metaBonus,
  nextStartCore,
  withSelectedLevel,
  withSettings,
  type ArmoryTrackId,
  type SaveData,
} from './save';
import { CRIT_HIT_STOP, Run, type OfferSource, type RunEvent } from './sim';

export type Screen = 'menu' | 'playing' | 'upgrade' | 'paused' | 'result';
export type PlayMode = 'campaign' | 'infinite';

export interface RunResult {
  summary: RunSummary;
  reward: Reward;
  /** Level that unlocked with this win and can be played now, or null. */
  nextLevel: number | null;
  /** Infinite mode: this run's round is a new personal best. */
  record: boolean;
}

export interface Offer {
  source: OfferSource;
  cards: Card[];
  /** For roulette offers: which pick of the chain this is (1-based) and the chain length. */
  index: number;
  total: number;
}

export type GameEvent =
  | { type: 'screen'; from: Screen; to: Screen }
  | { type: 'run'; event: RunEvent }
  | { type: 'offer'; offer: Offer }
  | { type: 'picked'; card: Card }
  | { type: 'result'; result: RunResult }
  | { type: 'level'; level: LevelData }
  | { type: 'save'; save: SaveData };

export type GameListener = (event: GameEvent) => void;

/** Longest frame step the simulation accepts, so a backgrounded tab cannot jump the battle. */
export const MAX_STEP = 0.1;
/** AC-SK-02: the game clock eases to 0 within 0.15 s before the level-up cards pop. */
export const OFFER_SLOWDOWN = 0.15;
/** AC-DL-01: the result screen follows a decided run within 1 s (here 0.6 s, so the last blast reads). */
export const RESULT_DELAY = 0.6;

export interface GameOptions {
  save?: SaveData;
  /** Seed for the first run; each later run derives a fresh seed from it. */
  seed?: number;
  /** Skills learned at 0 s on every run (`?grant=`). */
  grants?: readonly string[];
}

/**
 * Session state machine: menu → playing ⇄ (upgrade | paused) → result → (retry | next | menu).
 * Pure logic: no rendering, DOM or timers. The host calls `update(dt)` every frame.
 */
export class Game {
  private _screen: Screen = 'menu';
  private _run: Run;
  private _save: SaveData;
  private _level: LevelData;
  private _elapsed = 0;
  private _hidden = false;
  private _offer: Offer | null = null;
  private _offersShown = 0;
  private _result: RunResult | null = null;
  private slowdown = -1;
  private hitStop = 0;
  /** Small crit/kill stops cannot retrigger until this gap elapses (art v0.4: ≥ 40 ms). */
  private stopGap = 0;
  private endT = -1;
  private rouletteLeft = 0;
  private rouletteTotal = 0;
  /** Sap/forget banners wait until an open 3-pick closes. The effect itself already landed. */
  private heldPressure: Extract<RunEvent, { type: 'pressure' }>[] = [];
  private readonly seeds: Rng;
  private readonly offerRng: Rng;
  private readonly grants: readonly string[];
  private readonly listeners = new Set<GameListener>();
  private _mode: PlayMode = 'campaign';
  /** Battlefield theme while an infinite run is showing a chapter identity. */
  private _themeLevel: LevelData | null = null;
  private _lastRecord = false;

  constructor(
    readonly data: GameData,
    opts: GameOptions = {},
  ) {
    this._save = opts.save ?? defaultSave();
    this.seeds = new Rng(opts.seed ?? 0x5eed);
    this.offerRng = new Rng((opts.seed ?? 0x5eed) ^ 0x9e3779b9);
    this.grants = opts.grants ?? [];
    const selected = this._save.selectedLevel;
    this._level = getLevel(data, isPlayable(data, selected) && selected <= this._save.unlocked ? selected : 1);
    this._run = this.newRun();
  }

  get screen(): Screen {
    return this._screen;
  }

  get run(): Run {
    return this._run;
  }

  get level(): LevelData {
    return this._themeLevel ?? this._level;
  }

  get mode(): PlayMode {
    return this._mode;
  }

  /** AC-INF-01: any star on level 6. The campaign unlock counter alone is not enough. */
  infiniteUnlocked(): boolean {
    return infiniteUnlocked(this._save.levels);
  }

  get save(): SaveData {
    return this._save;
  }

  /** Seconds since the current screen was entered. */
  get elapsed(): number {
    return this._elapsed;
  }

  /** Visibility pause (tab hidden): no time passes at all. */
  get hidden(): boolean {
    return this._hidden;
  }

  get offer(): Offer | null {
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

  /** True while an elite-death / shockwave hit-stop holds the simulation (UI and shake keep running). */
  get hitStopping(): boolean {
    return this.hitStop > 0;
  }

  /** Simulation speed: 1 normally, 0 during hit-stop and modals, easing 1 → 0 before a level-up. */
  get timeScale(): number {
    if (this._screen !== 'playing' || this.hitStop > 0) {
      return 0;
    }
    return this.slowdown >= 0 ? Math.max(0, 1 - this.slowdown / OFFER_SLOWDOWN) : 1;
  }

  on(listener: GameListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Whether `index` can be started: shipped in this build and unlocked by the save. */
  canPlay(index: number): boolean {
    return isPlayable(this.data, index) && index <= this._save.unlocked;
  }

  selectLevel(index: number): boolean {
    if (this._screen !== 'menu' || !this.canPlay(index)) {
      return false;
    }
    if (index !== this._level.levelIndex) {
      this._level = getLevel(this.data, index);
      this._run = this.newRun();
      this.emit({ type: 'level', level: this._level });
    }
    if (this._save.selectedLevel !== index) {
      this.setSave(withSelectedLevel(this._save, index));
    }
    return true;
  }

  /** menu → playing with a fresh run of the selected level. */
  start(): boolean {
    if (this._screen !== 'menu') {
      return false;
    }
    this._mode = 'campaign';
    this._themeLevel = null;
    this.resetRun();
    this.setScreen('playing');
    return true;
  }

  /** menu → infinite mode. Locked until level 6 has been cleared. */
  startInfinite(): boolean {
    if (this._screen !== 'menu' || !this.infiniteUnlocked()) {
      return false;
    }
    this._mode = 'infinite';
    this._themeLevel = getLevel(this.data, 1);
    this.resetRun();
    this.setScreen('playing');
    return true;
  }

  /** result → playing with a fresh run of the same level. */
  retry(): boolean {
    if (this._screen !== 'result') {
      return false;
    }
    this.resetRun();
    this.setScreen('playing');
    return true;
  }

  /** result → playing on the level this win unlocked. */
  next(): boolean {
    const nextLevel = this._result?.nextLevel ?? null;
    if (this._screen !== 'result' || nextLevel === null || !this.canPlay(nextLevel)) {
      return false;
    }
    this._level = getLevel(this.data, nextLevel);
    this.setSave(withSelectedLevel(this._save, nextLevel));
    this.emit({ type: 'level', level: this._level });
    this.resetRun();
    this.setScreen('playing');
    return true;
  }

  /** Any screen → menu. An unfinished campaign run is abandoned. An infinite run pays the quit rate. */
  backToMenu(): boolean {
    if (this._screen === 'menu') {
      return false;
    }
    if (this._mode === 'infinite' && this._screen !== 'result') {
      this.payInfinite(true);
    }
    this._mode = 'campaign';
    this._themeLevel = null;
    this.resetRun();
    this.setScreen('menu');
    return true;
  }

  /** playing → paused (the pause / settings panel). */
  openPause(): boolean {
    if (this._screen !== 'playing') {
      return false;
    }
    this._run.clearAim();
    this.setScreen('paused');
    return true;
  }

  closePause(): boolean {
    if (this._screen !== 'paused') {
      return false;
    }
    this.setScreen('playing');
    return true;
  }

  /** Tab hidden (visibilitychange): freezes everything until `resume()`. */
  pause(): void {
    this._hidden = true;
  }

  resume(): void {
    this._hidden = false;
  }

  /** Press-and-drag focus fire at a battlefield point (AC-DL-02). Ignored outside `playing`. */
  aimAt(x: number, z: number): boolean {
    if (this._screen !== 'playing') {
      return false;
    }
    this._run.setAim(x, z);
    return true;
  }

  /** Releasing the finger returns the gun to auto-aim. */
  releaseAim(): void {
    this._run.clearAim();
  }

  pickUpgrade(index: number): boolean {
    const offer = this._offer;
    const card = offer?.cards[index];
    if (this._screen !== 'upgrade' || !offer || !card) {
      return false;
    }
    this._run.applyCard(card.id);
    this._run.pending.shift();
    if (offer.source === 'roulette') {
      this.rouletteLeft = Math.max(0, this.rouletteLeft - 1);
    }
    this._offer = null;
    this.emit({ type: 'picked', card });
    if (!this.openOffer()) {
      this.slowdown = -1;
      this.setScreen('playing');
      this.flushPressure();
    }
    return true;
  }

  update(dt: number): void {
    const step = Math.min(Math.max(Number.isFinite(dt) ? dt : 0, 0), MAX_STEP);
    if (this._hidden) {
      return;
    }
    this._elapsed += step;
    if (this._mode === 'infinite') {
      const index = this._run.infiniteLevel;
      if (this._themeLevel?.levelIndex !== index) {
        this._themeLevel = getLevel(this.data, index);
      }
    }
    if (this._screen !== 'playing') {
      return;
    }
    if (this.endT >= 0) {
      this.endT += step;
      if (this.endT >= RESULT_DELAY) {
        this.finish();
      }
      return;
    }
    if (this.hitStop > 0) {
      this.hitStop = Math.max(0, this.hitStop - step);
      if (this.hitStop === 0) {
        this.stopGap = 0.04;
      }
      return;
    }
    if (this.stopGap > 0) {
      this.stopGap = Math.max(0, this.stopGap - step);
    }
    if (this.slowdown < 0 && this._run.pending.length > 0) {
      this.slowdown = 0;
    }
    let simDt = step;
    if (this.slowdown >= 0) {
      const t0 = Math.min(this.slowdown, OFFER_SLOWDOWN);
      const t1 = Math.min(this.slowdown + step, OFFER_SLOWDOWN);
      // Integral of the linear 1 → 0 ramp over [t0, t1].
      simDt = t1 - t0 - (t1 * t1 - t0 * t0) / (2 * OFFER_SLOWDOWN);
      this.slowdown += step;
    }
    this._run.advance(simDt);
    this.drainRunEvents();
    if (this._run.outcome !== null) {
      this.endT = 0;
      this.slowdown = -1;
      return;
    }
    if (this.slowdown >= OFFER_SLOWDOWN && !this.openOffer()) {
      this.slowdown = -1;
      this.flushPressure();
    }
  }

  buyArmory(track: ArmoryTrackId): boolean {
    if (this._screen !== 'menu') {
      return false;
    }
    const next = buyArmory(this.data.combat, this._save, track);
    if (!next) {
      return false;
    }
    this.setSave(next);
    this._run = this.newRun();
    return true;
  }

  cycleStartCore(): boolean {
    if (this._screen !== 'menu') {
      return false;
    }
    const next = nextStartCore(this.data.combat, this._save);
    if (next.startCore === this._save.startCore) {
      return false;
    }
    this.setSave(next);
    return true;
  }

  setMuted(muted: boolean): void {
    if (this._save.settings.muted !== muted) {
      this.setSave(withSettings(this._save, { muted }));
    }
  }

  setShake(shake: boolean): void {
    if (this._save.settings.shake !== shake) {
      this.setSave(withSettings(this._save, { shake }));
    }
  }

  setHaptics(haptics: boolean): void {
    if (this._save.settings.haptics !== haptics) {
      this.setSave(withSettings(this._save, { haptics }));
    }
  }

  private setSave(save: SaveData): void {
    this._save = save;
    this.emit({ type: 'save', save });
  }

  /** Opens the next queued offer. Returns false when nothing (offerable) is queued. */
  private openOffer(): boolean {
    const pending = this._run.pending;
    while (pending.length > 0) {
      const source = pending[0] as OfferSource;
      const cards = drawOffer(this.offerRng, this.data, this._run, this._offersShown === 0);
      if (cards.length === 0) {
        pending.shift();
        continue;
      }
      if (source === 'roulette' && this.rouletteLeft === 0) {
        let n = 0;
        while (pending[n] === 'roulette') {
          n++;
        }
        this.rouletteTotal = n;
        this.rouletteLeft = n;
      }
      const index = source === 'roulette' ? this.rouletteTotal - this.rouletteLeft + 1 : 1;
      this._offer = { source, cards, index, total: source === 'roulette' ? this.rouletteTotal : 1 };
      this._offersShown++;
      if (this._screen !== 'upgrade') {
        this.setScreen('upgrade');
      }
      this.emit({ type: 'offer', offer: this._offer });
      return true;
    }
    return false;
  }

  private finish(): void {
    this.endT = -1;
    const summary = this._run.summary();
    if (this._mode === 'infinite') {
      const reward = this.payInfinite(false);
      this._result = { summary, reward, nextLevel: null, record: this._lastRecord };
      this._offer = null;
      this.slowdown = -1;
      this._run.clearTransient();
      this.setScreen('result');
      this.emit({ type: 'result', result: this._result });
      return;
    }
    const level = this._level;
    const reward = computeReward(this.data.combat.rewards, level, summary, levelRecord(this._save, level.levelIndex));
    const won = summary.outcome === 'win';
    this.setSave(applyReward(this._save, level.levelIndex, reward, won));
    const candidate = level.levelIndex + 1;
    const nextLevel = won && this.canPlay(candidate) ? candidate : null;
    this._result = { summary, reward, nextLevel, record: false };
    this._offer = null;
    this.slowdown = -1;
    this._run.clearTransient();
    this.setScreen('result');
    this.emit({ type: 'result', result: this._result });
  }

  private drainRunEvents(): void {
    const events = this._run.events.splice(0);
    const holdBanner = this._run.pending.length > 0;
    for (const event of events) {
      if (event.type === 'hitStop') {
        const small = event.seconds <= CRIT_HIT_STOP;
        if (!(small && this.stopGap > 0 && this.hitStop <= 0)) {
          this.hitStop = Math.max(this.hitStop, event.seconds);
        }
      }
      if (event.type === 'pressure' && holdBanner) {
        this.heldPressure.push(event);
        continue;
      }
      this.emit({ type: 'run', event });
    }
  }

  /** Plays sap/forget lines only after the upgrade modal has closed. */
  private flushPressure(): void {
    const queued = this.heldPressure.splice(0);
    for (const event of queued) {
      this.emit({ type: 'run', event });
    }
  }

  private newRun(): Run {
    const combat = this.data.combat;
    return new Run(this.data, this._level, {
      seed: Math.floor(this.seeds.next() * 2 ** 31),
      meta: metaBonus(combat, this._save),
      startSkill: activeStartCore(combat, this._save),
      grants: this.grants,
      infinite: this._mode === 'infinite',
    });
  }

  /** Coins and blueprints for an infinite run. Quit pays half coins and no blueprints. */
  private payInfinite(quit: boolean): Reward {
    const completed = this._run.roundsCompleted;
    const reached = this._run.roundReached;
    const coins = quit ? infiniteQuitCoins(completed) : infiniteCoins(completed);
    const blueprints = quit ? 0 : infiniteBlueprints(completed);
    this._lastRecord = reached > this._save.infiniteBest;
    this.setSave(grantInfinite(this._save, coins, blueprints, reached));
    return { stars: 0, coins, blueprints, firstClear: false, firstClearCoins: 0 };
  }

  private resetRun(): void {
    if (this._mode === 'infinite') {
      this._themeLevel = getLevel(this.data, 1);
    }
    this._run = this.newRun();
    this._elapsed = 0;
    this._offer = null;
    this._offersShown = 0;
    this._result = null;
    this.slowdown = -1;
    this.hitStop = 0;
    this.stopGap = 0;
    this.endT = -1;
    this.rouletteLeft = 0;
    this.rouletteTotal = 0;
    this.heldPressure.length = 0;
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
