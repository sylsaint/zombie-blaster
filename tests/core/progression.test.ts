import { describe, expect, it, vi } from 'vitest';
import { getLevel } from '../../src/core/data';
import { computeReward, countStars, type RunSummary } from '../../src/core/rewards';
import {
  activeStartCore,
  applyReward,
  armoryCost,
  buyArmory,
  canBuyArmory,
  defaultSave,
  metaBonus,
  nextStartCore,
  parseSave,
  SAVE_KEY,
  SAVE_VERSION,
  serializeSave,
  validateSave,
  type SaveData,
} from '../../src/core/save';
import { SaveStore, type KeyValueStore } from '../../src/storage/save-store';
import { gameData } from '../helpers/data';

const rules = gameData().combat.rewards;
const level1 = getLevel(gameData(), 1);

function summary(over: Partial<RunSummary>): RunSummary {
  return { outcome: 'win', levelIndex: 1, wallHp: 1000, wallMax: 1000, wavesReached: 6, waveCount: 6, kills: 221, time: 85, levelUps: 7, ...over };
}

describe('AC-RW-01 · stars from the wall HP left', () => {
  it.each([
    [1000, 3],
    [850, 3],
    [849, 2],
    [500, 2],
    [499, 1],
    [1, 1],
  ])('win with %i / 1000 wall → %i★', (hp, stars) => {
    expect(countStars(rules, summary({ wallHp: hp }))).toBe(stars);
  });

  it('a defeat earns no stars', () => {
    expect(countStars(rules, summary({ outcome: 'fail', wallHp: 0 }))).toBe(0);
  });

  it('a win pays base coins × the star multiplier, plus a one-off first-clear bonus and blueprints', () => {
    const first = computeReward(rules, level1, summary({ wallHp: 900 }), undefined);
    expect(first).toEqual({ stars: 3, coins: 180 + 180, blueprints: 5, firstClear: true, firstClearCoins: 180 });
    const again = computeReward(rules, level1, summary({ wallHp: 600 }), { cleared: true, bestStars: 3 });
    expect(again).toEqual({ stars: 2, coins: 144, blueprints: 0, firstClear: false, firstClearCoins: 0 });
  });
});

describe('AC-RW-02 · defeat fallback', () => {
  it('pays 35% of base coins × progress and 1–2 blueprints', () => {
    const half = computeReward(rules, level1, summary({ outcome: 'fail', wallHp: 0, wavesReached: 3 }), undefined);
    expect(half).toEqual({ stars: 0, coins: Math.floor(120 * 0.35 * 0.5), blueprints: 2, firstClear: false, firstClearCoins: 0 });
    const early = computeReward(rules, level1, summary({ outcome: 'fail', wallHp: 0, wavesReached: 1 }), undefined);
    expect(early.coins).toBe(Math.floor((120 * 0.35) / 6));
    expect(early.blueprints).toBe(1);
  });

  it('a defeat never unlocks the next level or touches the record', () => {
    const save = applyReward(defaultSave(), 1, { stars: 0, coins: 21, blueprints: 2, firstClear: false, firstClearCoins: 0 }, false);
    expect(save.unlocked).toBe(1);
    expect(save.coins).toBe(21);
    expect(save.blueprints).toBe(2);
    expect(save.levels['1']).toEqual({ cleared: false, bestStars: 0 });
  });
});

describe('AC-RW-03 · unlocks and best stars', () => {
  it('a win unlocks the next level and keeps the best star count', () => {
    let save = applyReward(defaultSave(), 1, { stars: 2, coins: 100, blueprints: 5, firstClear: true, firstClearCoins: 50 }, true);
    expect(save.unlocked).toBe(2);
    expect(save.levels['1']).toEqual({ cleared: true, bestStars: 2 });
    save = applyReward(save, 1, { stars: 1, coins: 120, blueprints: 0, firstClear: false, firstClearCoins: 0 }, true);
    expect(save.levels['1']?.bestStars).toBe(2);
    expect(save.coins).toBe(220);
    save = applyReward(save, 6, { stars: 3, coins: 1, blueprints: 0, firstClear: true, firstClearCoins: 0 }, true);
    expect(save.unlocked).toBe(6);
  });
});

describe('AC-RW-04 · versioned localStorage save', () => {
  function memory(initial: Record<string, string> = {}): KeyValueStore & { data: Record<string, string> } {
    const data = { ...initial };
    return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
  }

  it('round-trips through JSON with the schema version', () => {
    const save: SaveData = { ...defaultSave(), coins: 77, blueprints: 3, unlocked: 2, levels: { '1': { cleared: true, bestStars: 3 } }, armory: { gun: 2, wall: 1, crit: 0 }, startCore: 'thermobaric', settings: { muted: true, shake: false, haptics: true } };
    const text = serializeSave(save);
    expect(JSON.parse(text).version).toBe(SAVE_VERSION);
    expect(parseSave(text)).toEqual({ data: save, recovered: false });
  });

  it.each([
    ['not JSON', '{oops'],
    ['wrong version', JSON.stringify({ ...defaultSave(), version: 99 })],
    ['negative coins', JSON.stringify({ ...defaultSave(), coins: -5 })],
    ['bad level key', JSON.stringify({ ...defaultSave(), levels: { '9': { cleared: true, bestStars: 1 } } })],
    ['stars out of range', JSON.stringify({ ...defaultSave(), levels: { '1': { cleared: true, bestStars: 4 } } })],
    ['missing settings', JSON.stringify({ ...defaultSave(), settings: undefined })],
    ['array', '[]'],
  ])('a corrupt save (%s) falls back to defaults', (_label, text) => {
    expect(parseSave(text)).toEqual({ data: defaultSave(), recovered: true });
  });

  it('an older v2 save without haptics stays valid and defaults the motor on', () => {
    const legacy = { ...defaultSave(), settings: { muted: true, shake: false } };
    const loaded = parseSave(JSON.stringify(legacy));
    expect(loaded.recovered).toBe(false);
    expect(loaded.data.settings).toEqual({ muted: true, shake: false, haptics: true });
    const odd = { ...defaultSave(), settings: { muted: false, shake: 'on' } };
    expect(parseSave(JSON.stringify(odd)).data.settings).toEqual({ muted: false, shake: true, haptics: true });
    const off = { ...defaultSave(), settings: { muted: false, shake: true, haptics: false } };
    expect(parseSave(JSON.stringify(off)).data.settings.haptics).toBe(false);
  });

  it('a v1 save keeps its coins and mute setting', () => {
    const v1 = JSON.stringify({ version: 1, coins: 340, parts: 4, upgrades: { attack: 2 }, settings: { muted: true } });
    const loaded = parseSave(v1);
    expect(loaded.recovered).toBe(true);
    expect(loaded.data.coins).toBe(340);
    expect(loaded.data.settings).toEqual({ muted: true, shake: true, haptics: true });
    expect(validateSave(loaded.data)).toEqual(loaded.data);
  });

  it('the store rewrites a corrupt save and survives storage exceptions', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const kv = memory({ [SAVE_KEY]: '{broken' });
    const store = new SaveStore(kv);
    expect(store.load()).toEqual({ data: defaultSave(), recovered: true });
    expect(JSON.parse(kv.data[SAVE_KEY] ?? '{}').version).toBe(SAVE_VERSION);
    const throwing = new SaveStore({
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
    });
    expect(throwing.load().data).toEqual(defaultSave());
    expect(throwing.save(defaultSave())).toBe(false);
    warn.mockRestore();
  });
});

describe('armory (progression.md §3)', () => {
  const combat = gameData().combat;

  it('costs grow geometrically, rounded down to tens; the gun also needs blueprints', () => {
    expect(armoryCost(combat, 'gun', 1)).toEqual({ coins: 80, blueprints: 1 });
    expect(armoryCost(combat, 'gun', 2)).toEqual({ coins: 100, blueprints: 2 });
    expect(armoryCost(combat, 'wall', 1)).toEqual({ coins: 60, blueprints: 0 });
    expect(armoryCost(combat, 'crit', 3).coins).toBe(160);
  });

  it('buying spends the cost and raises the run bonuses', () => {
    const rich = { ...defaultSave(), coins: 1000, blueprints: 10 };
    expect(canBuyArmory(combat, defaultSave(), 'wall')).toBe(false);
    const after = buyArmory(combat, rich, 'wall');
    expect(after?.coins).toBe(940);
    expect(after?.armory.wall).toBe(1);
    const bonus = metaBonus(combat, { ...rich, armory: { gun: 2, wall: 3, crit: 1 } });
    expect(bonus.gunDamage).toBeCloseTo(0.24);
    expect(bonus.wallHp).toBe(450);
    expect(bonus.critChance).toBeCloseTo(0.02);
  });

  it('opening cores unlock by clearing their level and cycle none → core → none', () => {
    const fresh = defaultSave();
    expect(nextStartCore(combat, fresh).startCore).toBeNull();
    const cleared = { ...fresh, levels: { '1': { cleared: true, bestStars: 1 }, '2': { cleared: true, bestStars: 1 } } };
    const a = nextStartCore(combat, cleared);
    expect(a.startCore).toBe('thermobaric');
    const b = nextStartCore(combat, a);
    expect(b.startCore).toBe('dry_ice');
    expect(nextStartCore(combat, b).startCore).toBeNull();
    expect(activeStartCore(combat, { ...fresh, startCore: 'emp' })).toBeNull();
  });
});
