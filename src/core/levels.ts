import level01 from '../../data/levels/level_01.json';
import level02 from '../../data/levels/level_02.json';
import level03 from '../../data/levels/level_03.json';
import { parseLevel, type LevelData } from './level';

const RAW_LEVELS: readonly unknown[] = [level01, level02, level03];

let cache: LevelData[] | null = null;

/** All authored levels, validated once and ordered by level index. */
export function allLevels(): LevelData[] {
  cache ??= RAW_LEVELS.map((raw, i) => parseLevel(raw, `data/levels/level_0${i + 1}.json`)).sort(
    (a, b) => a.levelIndex - b.levelIndex,
  );
  return cache;
}

export function getLevel(index: number): LevelData {
  const level = allLevels().find((l) => l.levelIndex === index);
  if (!level) {
    throw new RangeError(`no level ${index}`);
  }
  return level;
}

export function levelCount(): number {
  return allLevels().length;
}
