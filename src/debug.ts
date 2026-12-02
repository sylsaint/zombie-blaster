import type { Screen } from './core/game';
import type { Outcome } from './core/rewards';
import type { WeaponId } from './core/weapons';

export interface ZbDebug {
  readonly screen: Screen;
  readonly level: number;
  /** Metres travelled in the current run. */
  readonly distance: number;
  readonly squadX: number;
  readonly squadCount: number;
  readonly weaponId: WeaponId;
  /** Weapon tier the soldier meshes currently wear (should always equal the run's tier). */
  readonly wornWeaponTier: number;
  readonly enemiesAlive: number;
  readonly kills: number;
  readonly gatesPassed: number;
  readonly upgradesOffered: number;
  /** Skill ids on the open upgrade modal, empty when closed. */
  readonly offer: readonly string[];
  readonly result: Outcome | null;
  readonly stars: number;
  readonly coins: number;
  readonly paused: boolean;
  readonly audioUnlocked: boolean;
  readonly audioState: string;
  readonly sfxLoaded: number;
  readonly muted: boolean;
  /** Draw calls of the last rendered frame. */
  readonly drawCalls: number;
  readonly rendererReady: boolean;
  readonly glbLoaded: boolean;
}

declare global {
  interface Window {
    readonly __ZB_DEBUG__?: ZbDebug;
  }
}

const KEYS = [
  'screen', 'level', 'distance', 'squadX', 'squadCount', 'weaponId', 'wornWeaponTier', 'enemiesAlive', 'kills',
  'gatesPassed', 'upgradesOffered', 'offer', 'result', 'stars', 'coins', 'paused', 'audioUnlocked', 'audioState',
  'sfxLoaded', 'muted', 'drawCalls', 'rendererReady', 'glbLoaded',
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
