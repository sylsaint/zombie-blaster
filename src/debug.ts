import type { PlayMode, Screen } from './core/game';
import type { OfferSource } from './core/sim';
import type { Outcome } from './core/rewards';

export interface ZbDebug {
  readonly screen: Screen;
  readonly level: number;
  /** Simulation seconds of the current run. */
  readonly time: number;
  readonly wallHp: number;
  readonly wallMax: number;
  readonly shockwaveFired: boolean;
  readonly aimMode: 'auto' | 'manual';
  /** Gun heading in radians (0 = up the field). */
  readonly aimAngle: number;
  readonly enemiesAlive: number;
  readonly spawned: number;
  readonly kills: number;
  readonly shotsFired: number;
  readonly wave: number;
  readonly waveCount: number;
  readonly xp: number;
  readonly xpToNext: number;
  /** Level-ups earned this run. */
  readonly levelUps: number;
  /** Sum of gun-affix stacks (枪械 Lv). */
  readonly gunLevel: number;
  readonly upgradesOffered: number;
  /** Card ids on the open upgrade modal, empty when closed. */
  readonly offer: readonly string[];
  readonly offerSource: OfferSource | null;
  readonly skills: readonly string[];
  /** Affix levels as `id:level` for every affix above 0. */
  readonly affixes: readonly string[];
  readonly timeScale: number;
  readonly hitStopping: boolean;
  readonly result: Outcome | null;
  readonly stars: number;
  readonly coins: number;
  readonly blueprints: number;
  readonly unlocked: number;
  readonly paused: boolean;
  readonly audioUnlocked: boolean;
  readonly audioState: string;
  readonly sfxLoaded: number;
  readonly bgmLoaded: boolean;
  readonly bgmPlaying: boolean;
  readonly bgmRate: number;
  readonly muted: boolean;
  readonly shake: boolean;
  readonly trauma: number;
  readonly damageNumbers: number;
  readonly particles: number;
  /** Draw calls of the last rendered frame. */
  readonly drawCalls: number;
  readonly rendererReady: boolean;
  readonly glbLoaded: boolean;
  readonly wallGlbLoaded: boolean;
  readonly dataReady: boolean;
  readonly bossPhase: number;
  /** Seconds left on the current boss ground telegraph, or 0. */
  readonly bossWindup: number;
  readonly bossWindupKind: string;
  readonly bossVulnerable: boolean;
  readonly bossRage: boolean;
  readonly airAlive: number;
  readonly bombersAlive: number;
  readonly rams: number;
  readonly bolts: number;
  /** Age in seconds of the active sky bolt (the oldest if several overlap), or -1. */
  readonly boltAge: number;
  readonly zones: number;
  readonly mode: PlayMode;
  readonly round: number;
  readonly roundsCompleted: number;
  readonly queue: number;
  readonly grunts: number;
  readonly infiniteBest: number;
  /** Rolling average FPS of the current infinite session. 0 before any frame is recorded. */
  readonly perfAvgFps: number;
  /** 1% low FPS of the frames kept for the current infinite session. */
  readonly perfLowFps: number;
  readonly perfPeakDraw: number;
  /** Always null. Device QA records temperature; the build does not invent one. */
  readonly bossModules: string;
  readonly bossBody: string;
  readonly perfHeap: number | null;
  readonly perfTemperatureC: null;
  /** Always null. Device QA records battery percent; the build does not invent one. */
  readonly perfBatteryPercent: null;
  /** Enemy slots in use, waiting, allocated once, and missing from both lists. */
  readonly enemyPoolLive: number;
  readonly enemyPoolFree: number;
  readonly enemyPoolAllocated: number;
  readonly enemyPoolOff: number;
  /** Bullet slots in use, waiting, allocated once, and missing from both lists. */
  readonly bulletPoolLive: number;
  readonly bulletPoolFree: number;
  readonly bulletPoolAllocated: number;
  readonly bulletPoolOff: number;
}

declare global {
  interface Window {
    readonly __ZB_DEBUG__?: ZbDebug;
  }
}

const KEYS = [
  'screen', 'level', 'time', 'wallHp', 'wallMax', 'shockwaveFired', 'aimMode', 'aimAngle', 'enemiesAlive', 'spawned',
  'kills', 'shotsFired', 'wave', 'waveCount', 'xp', 'xpToNext', 'levelUps', 'upgradesOffered', 'offer', 'offerSource',
  'skills', 'affixes', 'gunLevel', 'timeScale', 'hitStopping', 'result', 'stars', 'coins', 'blueprints', 'unlocked', 'paused',
  'audioUnlocked', 'audioState', 'sfxLoaded', 'bgmLoaded', 'bgmPlaying', 'bgmRate', 'muted', 'shake', 'trauma',
  'damageNumbers', 'particles', 'drawCalls', 'rendererReady', 'glbLoaded', 'wallGlbLoaded', 'dataReady',
  'bossPhase', 'bossWindup', 'bossWindupKind', 'bossVulnerable', 'bossRage', 'airAlive', 'bombersAlive', 'rams', 'bolts', 'boltAge', 'zones',
  'mode', 'round', 'roundsCompleted', 'queue', 'grunts', 'infiniteBest', 'bossModules', 'bossBody',
  'perfAvgFps', 'perfLowFps', 'perfPeakDraw', 'perfHeap', 'perfTemperatureC', 'perfBatteryPercent',
  'enemyPoolLive', 'enemyPoolFree', 'enemyPoolAllocated', 'enemyPoolOff',
  'bulletPoolLive', 'bulletPoolFree', 'bulletPoolAllocated', 'bulletPoolOff',
] as const satisfies readonly (keyof ZbDebug)[];

/** Publishes a frozen, getter-only view of live state on window.__ZB_DEBUG__ for automated tests. */
export function exposeDebug(read: () => ZbDebug): void {
  const descriptors: PropertyDescriptorMap = {};
  for (const key of KEYS) {
    descriptors[key] = {
      enumerable: true,
      get: () => {
        const value = read()[key];
        return Array.isArray(value) ? Object.freeze([...value]) : value;
      },
    };
  }
  const view = Object.freeze(Object.defineProperties({}, descriptors)) as ZbDebug;
  Object.defineProperty(window, '__ZB_DEBUG__', { value: view, writable: false, configurable: false, enumerable: false });
}
