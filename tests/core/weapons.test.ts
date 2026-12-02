import { describe, expect, it } from 'vitest';
import { allEnemies, getEnemy } from '../../src/core/enemies';
import { DataParseError } from '../../src/core/json';
import { fireInterval, shotDamage } from '../../src/core/sim';
import { allSkills, SKILL_IDS } from '../../src/core/skills';
import { allWeapons, maxWeaponTier, parseWeapon, startingLook, WEAPON_IDS, weaponByTier } from '../../src/core/weapons';
import pistolRaw from '../../data/weapons/pistol.json';

describe('weapon table (squad-and-gates.md)', () => {
  it('has five tiers in gate order', () => {
    expect(allWeapons().map((w) => w.id)).toEqual(['pistol', 'rifle', 'shotgun', 'gatling', 'rocket']);
    expect(allWeapons().map((w) => w.tier)).toEqual([1, 2, 3, 4, 5]);
    expect(maxWeaponTier()).toBe(WEAPON_IDS.length);
  });

  it('matches the design numbers and traits', () => {
    expect(weaponByTier(1)).toMatchObject({ name: '手枪', damage: 10, interval: 0.4, pellets: 1, outfitTier: 1 });
    expect(weaponByTier(2)).toMatchObject({ name: '步枪', damage: 12, interval: 0.2, outfitTier: 2 });
    expect(weaponByTier(3)).toMatchObject({ name: '霰弹枪', pellets: 5, spreadDegrees: 30 });
    expect(weaponByTier(4)).toMatchObject({ name: '加特林', interval: 0.08, spreadDegrees: 6, outfitTier: 3 });
    expect(weaponByTier(5)).toMatchObject({ name: '火箭炮', damage: 60, explosionRadius: 2 });
    for (const w of allWeapons()) {
      expect(w.bulletSpeed).toBe(30);
      expect(w.bulletRange).toBe(30);
    }
  });

  it('each tier has its own gun model and an outfit body', () => {
    const guns = new Set(allWeapons().map((w) => w.weaponMesh));
    expect(guns.size).toBe(5);
    expect(allWeapons().map((w) => w.bodyMesh.match(/chr_soldier_([abc])/)?.[1])).toEqual(['a', 'b', 'b', 'c', 'c']);
  });

  it('clamps out-of-range tiers', () => {
    expect(weaponByTier(0).id).toBe('pistol');
    expect(weaponByTier(99).id).toBe('rocket');
  });

  it('starts every run on the pistol look', () => {
    expect(startingLook()).toEqual({
      weaponName: '手枪',
      bodyMesh: 'assets/models/chr_soldier_a.glb',
      weaponMesh: 'assets/models/wpn_pistol.glb',
    });
  });

  it('rejects malformed weapon data', () => {
    expect(() => parseWeapon({ ...pistolRaw, pellets: 0 }, 'pistol')).toThrow(DataParseError);
    expect(() => parseWeapon({ ...pistolRaw, muzzle_offset: [1, 2] }, 'pistol')).toThrow(/muzzle_offset/);
  });
});

describe('fire formula (AC-SQ-07)', () => {
  it.each([1, 5, 20, 100])('shot damage = weapon damage × %i^0.7 × (1 + bonus)', (n) => {
    const expected = 10 * n ** 0.7 * 1.2;
    expect(Math.abs(shotDamage(10, n, 0.2) - expected) / expected).toBeLessThanOrEqual(0.005);
  });

  it('matches the documented multipliers', () => {
    expect(shotDamage(1, 5, 0)).toBeCloseTo(3.09, 2);
    expect(shotDamage(1, 20, 0)).toBeCloseTo(8.14, 2);
    expect(shotDamage(1, 100, 0)).toBeCloseTo(25.1, 1);
  });

  it('fire-rate bonus shortens the interval', () => {
    expect(fireInterval(weaponByTier(1), 0)).toBeCloseTo(0.4);
    expect(fireInterval(weaponByTier(1), 0.15)).toBeCloseTo(0.4 / 1.15);
  });
});

describe('enemy and skill tables', () => {
  it('loads every enemy with design stats (AC-EN-01)', () => {
    expect([...allEnemies().keys()].sort()).toEqual(['boss_mutant', 'enm_elite_brute', 'enm_runner_a', 'enm_walker_a']);
    expect(getEnemy('enm_walker_a')).toMatchObject({ kind: 'grunt', baseHp: 20, speed: 1.6, weight: 1, xp: 1 });
    expect(getEnemy('enm_elite_brute')).toMatchObject({ kind: 'elite', speed: 1.2, nearSpeed: 0.6, nearDistance: 10, touchDamage: 2, touchPeriod: 0.5, slamInterval: 4, warnTime: 1, gold: 20, grantsOffer: true });
    expect(() => getEnemy('nope')).toThrow(RangeError);
  });

  it('loads the six M1 skill cards', () => {
    expect([...allSkills().keys()].sort()).toEqual([...SKILL_IDS].sort());
    const cores = [...allSkills().values()].filter((s) => s.core).map((s) => s.id).sort();
    expect(cores).toEqual(['burst', 'pierce', 'split']);
    expect(allSkills().get('reinforce')?.maxLevel).toBe(-1);
  });
});
