import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_FILES, getLevel, parseGameData, type GameData, type RawGameData } from '../../src/core/data';
import { Run, type RunEvent, type RunOptions } from '../../src/core/sim';

export const DATA_DIR = path.resolve('public/data');

export function readJson(file: string): unknown {
  return JSON.parse(readFileSync(path.join(DATA_DIR, file), 'utf8'));
}

/** Raw tables exactly as the browser loader would fetch them. */
export function rawData(): RawGameData {
  const chapter = readJson(DATA_FILES.chapter) as { levels: { file: string | null }[] };
  const levels: Record<string, unknown> = {};
  for (const l of chapter.levels) {
    if (l.file) {
      levels[l.file] = readJson(l.file);
    }
  }
  return {
    combat: readJson(DATA_FILES.combat),
    enemies: readJson(DATA_FILES.enemies),
    affixes: readJson(DATA_FILES.affixes),
    skills: readJson(DATA_FILES.skills),
    chapter,
    levels,
  };
}

let cache: GameData | null = null;

export function gameData(): GameData {
  cache ??= parseGameData(rawData());
  return cache;
}

/**
 * A run of `levelIndex` whose only scheduled spawn is far in the future, so tests place every
 * enemy themselves and the run never wins by itself.
 */
export function emptyRun(levelIndex = 1, opts: RunOptions = {}): Run {
  const data = gameData();
  const level = getLevel(data, levelIndex);
  const waves = [{ at: 1e6, groups: [{ enemy: 'walker', count: 1, delay: 0, over: 0 }] }];
  return new Run(data, { ...level, waves }, { seed: 7, ...opts });
}

export function levelRun(levelIndex = 1, opts: RunOptions = {}): Run {
  const data = gameData();
  return new Run(data, getLevel(data, levelIndex), { seed: 7, ...opts });
}

/** Advances in 1/60 s frames (like the browser loop) and returns the events emitted. */
export function play(run: Run, seconds: number): RunEvent[] {
  const events: RunEvent[] = [];
  const frames = Math.round(seconds * 60);
  for (let i = 0; i < frames && run.outcome === null; i++) {
    run.advance(1 / 60);
    events.push(...run.events.splice(0));
  }
  return events;
}

/** Game data with some tables overridden (e.g. a lower skill cap). */
export function withCombat(patch: Partial<GameData['combat']>): GameData {
  const data = gameData();
  return { ...data, combat: { ...data.combat, ...patch } };
}
