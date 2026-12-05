import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseGameData, isPlayable, getLevel } from '../../src/core/data';
import { countSpawns, eliteWaves, parseLevel, spawnSchedule, type LevelData } from '../../src/core/level';
import { DataParseError } from '../../src/core/json';
import { DATA_DIR, gameData, rawData, readJson } from '../helpers/data';

function byEnemy(level: LevelData): Map<string, number> {
  const m = new Map<string, number>();
  for (const w of level.waves) {
    for (const g of w.groups) {
      m.set(g.enemy, (m.get(g.enemy) ?? 0) + g.count);
    }
  }
  return m;
}

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

describe('public/data tables', () => {
  it('every JSON file in public/data parses and cross-validates', () => {
    const files = readdirSync(DATA_DIR).filter((f) => f.endsWith('.json')).sort();
    expect(files).toEqual(['affixes.json', 'chapter.json', 'combat.json', 'enemies.json', 'level_01.json', 'level_02.json', 'level_03.json', 'level_04.json', 'level_05.json', 'level_06.json', 'skills.json']);
    expect(() => parseGameData(rawData())).not.toThrow();
  });

  it('the chapter lists 6 playable levels', () => {
    const data = gameData();
    expect(data.chapter.levels.map((l) => l.index)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(data.chapter.levels.map((l) => l.file !== null)).toEqual([true, true, true, true, true, true]);
    expect([1, 2, 3, 4, 5, 6].map((i) => isPlayable(data, i))).toEqual([true, true, true, true, true, true]);
    expect(getLevel(data, 6).title).toBe('末日收费站');
  });
});

describe('level_01.json · 城郊公路', () => {
  const data = gameData();
  const level = getLevel(data, 1);

  it('has 320 grunts, one teaching elite, the highway boss, and no resistances', () => {
    expect(level.title).toBe('城郊公路');
    expect(level.gruntTotal).toBe(320);
    const counts = byEnemy(level);
    expect(countSpawns(level, data.enemies, false)).toBe(320);
    expect(counts.get('elite')).toBe(1);
    expect(counts.get('highway_boss')).toBe(1);
    expect(data.enemies.get('highway_boss')?.name).toBe('腐路领主');
    expect(data.enemies.get('highway_boss')?.hp).toBe(8000);
    for (const id of counts.keys()) {
      const resist = data.enemies.get(id)?.resist;
      expect(resist, id).toBeDefined();
      for (const v of Object.values(resist ?? {})) {
        expect(v, `${id} resist`).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('spawns within 2 s and runs roughly 90 s', () => {
    const schedule = spawnSchedule(level);
    expect(schedule[0]?.t ?? Infinity).toBeLessThan(2);
    const last = schedule[schedule.length - 1]?.t ?? 0;
    expect(last).toBeGreaterThan(60);
    expect(last).toBeLessThanOrEqual(level.duration);
    expect(schedule.every((e, i) => i === 0 || e.t >= (schedule[i - 1]?.t ?? 0))).toBe(true);
  });

  it('uses the art spec L1 theme', () => {
    expect(level.theme).toMatchObject({ ground: 0xf1e3c6, lane: 0xd9c49a, rail: 0x2a9d8f, skyTop: 0x2f8fe8, skyHorizon: 0xe9f1e6, sun: 0xfff4e0, sunIntensity: 2, hemi: 0xb8e6e0, hemiIntensity: 1.45 });
  });
});

describe('level_02.json · 废弃立交', () => {
  const data = gameData();
  const level = getLevel(data, 2);

  it('brings fast runners and acid spitters', () => {
    const counts = byEnemy(level);
    expect(counts.get('runner') ?? 0).toBeGreaterThan(40);
    expect(counts.get('spitter') ?? 0).toBeGreaterThan(10);
    const walker = data.enemies.get('walker');
    const runner = data.enemies.get('runner');
    const spitter = data.enemies.get('spitter');
    expect(runner?.speed ?? 0).toBeGreaterThan((walker?.speed ?? 0) * 1.5);
    expect(spitter?.range).toBe(8);
    expect(spitter?.tint).toBe(0xa8ff60);
    expect(eliteWaves(level, data.enemies).length).toBeGreaterThanOrEqual(2);
    expect(level.hpMultiplier).toBeGreaterThan(1);
  });

  it('uses the art spec L2 theme', () => {
    expect(level.theme).toMatchObject({ ground: 0xc7c1b5, lane: 0xf2c14e, rail: 0x5b6770, skyTop: 0x4b9cd3, skyHorizon: 0xe6dfd3, sun: 0xfff0d4, sunIntensity: 1.95, hemi: 0xc9dce6, hemiIntensity: 1.4 });
  });
});

describe('enemies.json matches the art spec table', () => {
  it.each([
    ['walker', 'walker', 1.0, 0xffffff],
    ['runner', 'runner', 0.95, 0xffffff],
    ['spitter', 'walker', 1.05, 0xa8ff60],
    ['elite', 'brute', 1.65, 0xff9999],
  ] as const)('%s → %s ×%s', (id, model, scale, tint) => {
    const spec = gameData().enemies.get(id);
    expect(spec?.model).toBe(model);
    expect(spec?.scale).toBe(scale);
    expect(spec?.tint).toBe(tint);
  });
});

describe('level validation rejects bad tables', () => {
  const enemies = gameData().enemies;
  const base = readJson('level_01.json') as Record<string, unknown>;

  it('an unknown enemy id', () => {
    const raw = clone(base) as { waves: { groups: { enemy: string }[] }[] };
    (raw.waves[0]?.groups[0] as { enemy: string }).enemy = 'dragon';
    expect(() => parseLevel(raw, 'bad.json', enemies)).toThrow(DataParseError);
  });

  it('a grunt_total that does not match the waves', () => {
    const raw = { ...clone(base), grunt_total: 219 };
    expect(() => parseLevel(raw, 'bad.json', enemies)).toThrow(/grunt_total/);
  });

  it('a malformed theme colour', () => {
    const raw = clone(base) as { theme: Record<string, unknown> };
    raw.theme.ground = 'cream';
    expect(() => parseLevel(raw, 'bad.json', enemies)).toThrow(DataParseError);
  });

  it('a missing field', () => {
    const raw = clone(base);
    delete raw.duration;
    expect(() => parseLevel(raw, 'bad.json', enemies)).toThrow(/duration/);
  });

  it('an affix gated on a skill that does not exist', () => {
    const raw = rawData();
    const affixes = clone(raw.affixes) as { id: string; requires?: string | null }[];
    const blast = affixes.find((a) => a.id === 'blast_rounds');
    if (blast) {
      blast.requires = 'nope';
    }
    expect(() => parseGameData({ ...raw, affixes })).toThrow(DataParseError);
  });
});
