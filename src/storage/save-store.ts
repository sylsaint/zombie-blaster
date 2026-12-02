import { parseSave, SAVE_KEY, serializeSave, type LoadedSave, type SaveData } from '../core/save';

/** The subset of the Web Storage API the adapter needs, so tests can pass a stub. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function browserStorage(): KeyValueStore | null {
  try {
    return window.localStorage;
  } catch {
    // Some privacy modes throw on access; play on without persistence.
    return null;
  }
}

/**
 * Thin localStorage adapter. All validation lives in core/save.ts; this only moves strings and
 * swallows storage exceptions (quota, disabled storage) so saving can never crash the game.
 */
export class SaveStore {
  constructor(private readonly storage: KeyValueStore | null = browserStorage()) {}

  load(): LoadedSave {
    let stored: string | null = null;
    try {
      stored = this.storage?.getItem(SAVE_KEY) ?? null;
    } catch {
      stored = null;
    }
    const loaded = parseSave(stored);
    if (loaded.recovered) {
      console.warn('[zombie-blaster] saved progress was unreadable; starting from defaults.');
      this.save(loaded.data);
    }
    return loaded;
  }

  save(data: SaveData): boolean {
    try {
      this.storage?.setItem(SAVE_KEY, serializeSave(data));
      return this.storage !== null;
    } catch {
      return false;
    }
  }
}
