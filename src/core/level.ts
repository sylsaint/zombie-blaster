import type { EnemySpec } from './enemies';
import { arr, asObject, DataParseError, hexColor, num, obj, str } from './json';

/** Per-level scene colours (docs/art/web-defense-art-spec.md §2.2). */
export interface LevelTheme {
  ground: number;
  lane: number;
  rail: number;
  skyTop: number;
  skyHorizon: number;
  sun: number;
  sunIntensity: number;
  hemi: number;
  hemiIntensity: number;
}

export interface SpawnGroup {
  enemy: string;
  count: number;
  /** Seconds after the wave starts before the first spawn of this group. */
  delay: number;
  /** Seconds the group's spawns are spread over. */
  over: number;
}

export interface Wave {
  /** Seconds since the level started. */
  at: number;
  groups: SpawnGroup[];
}

export interface LevelData {
  levelIndex: number;
  chapter: number;
  title: string;
  duration: number;
  hpMultiplier: number;
  gruntTotal: number;
  eliteHp: number;
  baseCoins: number;
  firstClearBlueprints: number;
  featured: string;
  recommend: string;
  theme: LevelTheme;
  /** Sorted by `at`. */
  waves: Wave[];
}

export interface SpawnEntry {
  t: number;
  enemy: string;
  wave: number;
  /** Stable id of the spawn group, so a crowd cap can finish a group it already started. */
  group: number;
}

function parseGroup(raw: unknown, path: string): SpawnGroup {
  const o = asObject(raw, path);
  return {
    enemy: str(o, 'enemy', path),
    count: num(o, 'count', path, { min: 1, integer: true }),
    delay: num(o, 'delay', path, { min: 0 }),
    over: num(o, 'over', path, { min: 0 }),
  };
}

function parseTheme(raw: Record<string, unknown>, path: string): LevelTheme {
  return {
    ground: hexColor(raw, 'ground', path),
    lane: hexColor(raw, 'lane', path),
    rail: hexColor(raw, 'rail', path),
    skyTop: hexColor(raw, 'sky_top', path),
    skyHorizon: hexColor(raw, 'sky_horizon', path),
    sun: hexColor(raw, 'sun', path),
    sunIntensity: num(raw, 'sun_intensity', path, { min: 0 }),
    hemi: hexColor(raw, 'hemi', path),
    hemiIntensity: num(raw, 'hemi_intensity', path, { min: 0 }),
  };
}

/**
 * Parses a level table. When `enemies` is given, every spawn must name a known enemy and the
 * non-elite spawn count must equal `grunt_total`.
 */
export function parseLevel(raw: unknown, source = 'level', enemies?: ReadonlyMap<string, EnemySpec>): LevelData {
  const o = asObject(raw, source);
  const waves = arr(o, 'waves', source)
    .map((w, i) => {
      const path = `${source}.waves[${i}]`;
      const wo = asObject(w, path);
      const groups = arr(wo, 'groups', path).map((g, j) => parseGroup(g, `${path}.groups[${j}]`));
      if (groups.length === 0) {
        throw new DataParseError(path, 'a wave needs at least one group');
      }
      return { at: num(wo, 'at', path, { min: 0 }), groups };
    })
    .sort((a, b) => a.at - b.at);
  if (waves.length === 0) {
    throw new DataParseError(`${source}.waves`, 'a level needs at least one wave');
  }
  const level: LevelData = {
    levelIndex: num(o, 'level_index', source, { min: 1, integer: true }),
    chapter: num(o, 'chapter', source, { min: 1, integer: true }),
    title: str(o, 'title', source),
    duration: num(o, 'duration', source, { min: 1 }),
    hpMultiplier: num(o, 'hp_multiplier', source, { min: 0.01 }),
    gruntTotal: num(o, 'grunt_total', source, { min: 0, integer: true }),
    eliteHp: num(o, 'elite_hp', source, { min: 1 }),
    baseCoins: num(o, 'base_coins', source, { min: 0 }),
    firstClearBlueprints: num(o, 'first_clear_blueprints', source, { min: 0, integer: true }),
    featured: str(o, 'featured', source),
    recommend: str(o, 'recommend', source),
    theme: parseTheme(obj(o, 'theme', source), `${source}.theme`),
    waves,
  };
  if (enemies) {
    waves.forEach((w, i) =>
      w.groups.forEach((g, j) => {
        if (!enemies.has(g.enemy)) {
          throw new DataParseError(`${source}.waves[${i}].groups[${j}].enemy`, `unknown enemy "${g.enemy}"`);
        }
      }),
    );
    const grunts = countSpawns(level, enemies, false);
    if (grunts !== level.gruntTotal) {
      throw new DataParseError(`${source}.grunt_total`, `declares ${level.gruntTotal} but the waves spawn ${grunts}`);
    }
  }
  return level;
}

/** Spawns of elite (`elite = true`) or regular (`elite = false`) enemies across all waves. */
export function countSpawns(level: LevelData, enemies: ReadonlyMap<string, EnemySpec>, elite: boolean): number {
  let n = 0;
  for (const w of level.waves) {
    for (const g of w.groups) {
      if ((enemies.get(g.enemy)?.elite ?? false) === elite) {
        n += g.count;
      }
    }
  }
  return n;
}

/** Elite spawns per wave index (0-based), for validating against progression.md. */
export function eliteWaves(level: LevelData, enemies: ReadonlyMap<string, EnemySpec>): number[] {
  return level.waves.map((w) => w.groups.reduce((n, g) => n + (enemies.get(g.enemy)?.elite ? g.count : 0), 0));
}

/** Every individual spawn in time order. A group's spawns are spread evenly across its `over` window. */
export function spawnSchedule(level: LevelData): SpawnEntry[] {
  const out: SpawnEntry[] = [];
  let group = 0;
  level.waves.forEach((w, wave) => {
    for (const g of w.groups) {
      const id = group++;
      for (let i = 0; i < g.count; i++) {
        const frac = g.count > 1 ? i / (g.count - 1) : 0;
        out.push({ t: w.at + g.delay + g.over * frac, enemy: g.enemy, wave, group: id });
      }
    }
  });
  return out.sort((a, b) => a.t - b.t || a.wave - b.wave || a.group - b.group);
}
