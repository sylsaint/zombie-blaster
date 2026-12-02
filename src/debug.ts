import type { Screen } from './core/game';

export interface ZbDebug {
  readonly screen: Screen;
  readonly level: number;
  readonly squadX: number;
  readonly squadCount: number;
  readonly rendererReady: boolean;
  readonly glbLoaded: boolean;
}

declare global {
  interface Window {
    readonly __ZB_DEBUG__?: ZbDebug;
  }
}

/** Publishes a frozen, getter-only view of live state on window.__ZB_DEBUG__ for automated tests. */
export function exposeDebug(read: () => ZbDebug): void {
  const view: ZbDebug = Object.freeze({
    get screen() {
      return read().screen;
    },
    get level() {
      return read().level;
    },
    get squadX() {
      return read().squadX;
    },
    get squadCount() {
      return read().squadCount;
    },
    get rendererReady() {
      return read().rendererReady;
    },
    get glbLoaded() {
      return read().glbLoaded;
    },
  });
  Object.defineProperty(window, '__ZB_DEBUG__', { value: view, writable: false, configurable: false, enumerable: false });
}
