import { parseAffixes, type AffixId, type AffixSpec } from './affixes';
import { parseCombat, type CombatConfig } from './config';
import { parseEnemies, type EnemySpec } from './enemies';
import { arr, asObject, DataParseError, num, str, strOrNull } from './json';
import { parseLevel, type LevelData } from './level';
import { parseSkills } from './skills/registry';
import type { SkillSpec } from './skills/types';

export interface ChapterLevel {
  index: number;
  title: string;
  /** Level table file in public/data/, or null for a level not shipped yet ("即将开放"). */
  file: string | null;
  teaser: string;
}

export interface Chapter {
  chapter: number;
  title: string;
  levels: ChapterLevel[];
}

/** Every validated table the game runs on. */
export interface GameData {
  combat: CombatConfig;
  enemies: ReadonlyMap<string, EnemySpec>;
  affixes: ReadonlyMap<AffixId, AffixSpec>;
  skills: ReadonlyMap<string, SkillSpec>;
  chapter: Chapter;
  /** Playable levels by level index. */
  levels: ReadonlyMap<number, LevelData>;
}

/** Raw JSON as fetched; `levels` is keyed by file name (e.g. `level_01.json`). */
export interface RawGameData {
  combat: unknown;
  enemies: unknown;
  affixes: unknown;
  skills: unknown;
  chapter: unknown;
  levels: Readonly<Record<string, unknown>>;
}

/** Files under public/data/ the loader fetches before the chapter's level files. */
export const DATA_FILES = {
  combat: 'combat.json',
  enemies: 'enemies.json',
  affixes: 'affixes.json',
  skills: 'skills.json',
  chapter: 'chapter.json',
} as const;

export function parseChapter(raw: unknown, source = 'chapter.json'): Chapter {
  const o = asObject(raw, source);
  const levels = arr(o, 'levels', source).map((l, i) => {
    const path = `${source}.levels[${i}]`;
    const lo = asObject(l, path);
    return {
      index: num(lo, 'index', path, { min: 1, integer: true }),
      title: str(lo, 'title', path),
      file: strOrNull(lo, 'file', path),
      teaser: str(lo, 'teaser', path),
    };
  });
  levels.forEach((l, i) => {
    if (l.index !== i + 1) {
      throw new DataParseError(`${source}.levels[${i}].index`, `expected ${i + 1}`);
    }
  });
  return { chapter: num(o, 'chapter', source, { min: 1, integer: true }), title: str(o, 'title', source), levels };
}

export function parseGameData(raw: RawGameData): GameData {
  const combat = parseCombat(raw.combat, DATA_FILES.combat);
  const enemies = parseEnemies(raw.enemies, DATA_FILES.enemies);
  const affixes = parseAffixes(raw.affixes, DATA_FILES.affixes);
  const skills = parseSkills(raw.skills, DATA_FILES.skills);
  const chapter = parseChapter(raw.chapter, DATA_FILES.chapter);
  for (const a of affixes.values()) {
    if (a.requires !== null && !skills.has(a.requires)) {
      throw new DataParseError(`${DATA_FILES.affixes}.${a.id}.requires`, `unknown skill "${a.requires}"`);
    }
  }
  for (const c of combat.armory.cores) {
    if (!skills.has(c.skill)) {
      throw new DataParseError(`${DATA_FILES.combat}.armory.cores`, `unknown skill "${c.skill}"`);
    }
  }
  const levels = new Map<number, LevelData>();
  for (const entry of chapter.levels) {
    if (entry.file === null) {
      continue;
    }
    const rawLevel = raw.levels[entry.file];
    if (rawLevel === undefined) {
      throw new DataParseError(entry.file, 'level file missing');
    }
    const level = parseLevel(rawLevel, entry.file, enemies);
    if (level.levelIndex !== entry.index) {
      throw new DataParseError(`${entry.file}.level_index`, `chapter.json lists it as level ${entry.index}`);
    }
    levels.set(level.levelIndex, level);
  }
  if (!levels.has(1)) {
    throw new DataParseError(DATA_FILES.chapter, 'level 1 must be playable');
  }
  return { combat, enemies, affixes, skills, chapter, levels };
}

export function enemySpec(data: GameData, id: string): EnemySpec {
  const spec = data.enemies.get(id);
  if (!spec) {
    throw new RangeError(`unknown enemy "${id}"`);
  }
  return spec;
}

export function getLevel(data: GameData, index: number): LevelData {
  const level = data.levels.get(index);
  if (!level) {
    throw new RangeError(`level ${index} is not playable`);
  }
  return level;
}

export function isPlayable(data: GameData, index: number): boolean {
  return data.levels.has(index);
}
