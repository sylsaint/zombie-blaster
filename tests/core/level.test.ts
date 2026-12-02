import { describe, expect, it } from 'vitest';
import raw01 from '../../data/levels/level_01.json';
import {
  finaleDistance,
  gateGroups,
  gruntSpawnTotal,
  LevelParseError,
  parseLevel,
  waveInsideGateClearance,
} from '../../src/core/level';
import { allLevels, getLevel, levelCount } from '../../src/core/levels';

function clone<T>(value: T): T {
  return structuredClone(value);
}

describe('data/levels JSON', () => {
  it('loads all three chapter-1 levels in order', () => {
    expect(levelCount()).toBe(3);
    expect(allLevels().map((l) => l.levelIndex)).toEqual([1, 2, 3]);
    expect(allLevels().map((l) => l.title)).toEqual(['第 1 关', '第 2 关', '第 3 关']);
  });

  it.each(allLevels().map((l) => [l.levelIndex, l] as const))('level %i is internally consistent', (_i, level) => {
    expect(gruntSpawnTotal(level)).toBe(level.gruntTotal);
    expect(gateGroups(level)).toHaveLength(level.gateGroupCount);
    expect(waveInsideGateClearance(level)).toBe(false);
    for (let i = 1; i < level.events.length; i++) {
      expect(level.events[i]!.distance).toBeGreaterThanOrEqual(level.events[i - 1]!.distance);
    }
    for (const group of gateGroups(level)) {
      expect(group.gates.length).toBeGreaterThan(0);
    }
  });

  it('level 1 matches the design table', () => {
    const level = getLevel(1);
    expect(level.chapter).toBe(1);
    expect(level.finale).toBe('elite');
    expect(level.eliteHp).toBe(4800);
    expect(level.rewards.starCoinMultipliers).toEqual([1, 1.2, 1.5]);
    expect(finaleDistance(level)).toBe(300);
    const last = level.events.at(-1);
    expect(last).toMatchObject({ kind: 'finale_elite', enemyId: 'enm_elite_brute', distance: 300 });
    const first = level.events[0];
    expect(first).toMatchObject({ kind: 'gate_group', distance: 15 });
    expect(first?.gates).toEqual([
      { kind: 'weapon', amount: 1, side: 'left' },
      { kind: 'add', amount: 10, side: 'right' },
    ]);
  });

  it('level 1 is the design v0.2 layout: 118 walkers in nine waves, six gate pairs, no obstacles or chests', () => {
    const level = getLevel(1);
    expect(level.gruntTotal).toBe(118);
    expect(gruntSpawnTotal(level)).toBe(118);
    const waves = level.events.filter((e) => e.kind === 'wave');
    expect(waves).toHaveLength(9);
    expect(waves.every((w) => w.enemyId === 'enm_walker_a')).toBe(true);
    expect(gateGroups(level).map((g) => g.distance)).toEqual([15, 48, 95, 152, 208, 264]);
    expect(gateGroups(level).every((g) => g.gates.length === 2)).toBe(true);
    expect(new Set(level.events.map((e) => e.kind))).toEqual(new Set(['wave', 'gate_group', 'finale_elite']));
  });

  it('throws RangeError for an unknown level', () => {
    expect(() => getLevel(99)).toThrow(RangeError);
  });
});

describe('parseLevel validation', () => {
  it('sorts events by distance regardless of file order', () => {
    const data = clone(raw01);
    data.events.reverse();
    const level = parseLevel(data);
    expect(level.events.map((e) => e.distance)).toEqual([...level.events.map((e) => e.distance)].sort((a, b) => a - b));
  });

  it('rejects non-objects', () => {
    expect(() => parseLevel(null)).toThrow(LevelParseError);
    expect(() => parseLevel([])).toThrow(LevelParseError);
    expect(() => parseLevel('level')).toThrow(LevelParseError);
  });

  it('names the bad field in the error', () => {
    const data = clone(raw01) as Record<string, unknown>;
    data.level_index = 'one';
    expect(() => parseLevel(data, 'lvl')).toThrow('lvl.level_index: expected a finite number');
  });

  it('rejects unknown gate kinds', () => {
    const data = clone(raw01);
    const i = data.events.findIndex((e, j) => j > 0 && e.kind === 'gate_group');
    data.events[i]!.gates[0]!.kind = 'teleport';
    expect(() => parseLevel(data)).toThrow(new RegExp(`events\\[${i}\\]\\.gates\\[0\\]\\.kind: expected one of add`));
  });

  it('rejects unknown event kinds and formations', () => {
    const badKind = clone(raw01);
    badKind.events[0]!.kind = 'party';
    expect(() => parseLevel(badKind)).toThrow(LevelParseError);

    const badFormation = clone(raw01);
    badFormation.events[0]!.formation = 'circle';
    expect(() => parseLevel(badFormation)).toThrow(LevelParseError);
  });

  it('rejects negative distances and fractional counts', () => {
    const negative = clone(raw01);
    negative.events[0]!.distance = -1;
    expect(() => parseLevel(negative)).toThrow(/distance: expected >= 0/);

    const fractional = clone(raw01);
    fractional.events[0]!.count = 1.5;
    expect(() => parseLevel(fractional)).toThrow(/count: expected an integer/);
  });

  it('requires gates on a gate group and an enemy on a wave', () => {
    const noGates = clone(raw01);
    const group = noGates.events.find((e) => e.kind === 'gate_group')!;
    group.gates = [];
    expect(() => parseLevel(noGates)).toThrow(/gate_group needs at least one gate/);

    const noEnemy = clone(raw01);
    const wave = noEnemy.events.find((e) => e.kind === 'wave')!;
    wave.enemy_id = '';
    expect(() => parseLevel(noEnemy)).toThrow(/wave needs an enemy_id/);
  });

  it('detects a wave inside the gate clearance', () => {
    const data = clone(raw01);
    const gate = data.events.find((e) => e.kind === 'gate_group')!;
    const wave = data.events.find((e) => e.kind === 'wave')!;
    wave.distance = gate.distance - 3;
    expect(waveInsideGateClearance(parseLevel(data))).toBe(true);
  });
});
