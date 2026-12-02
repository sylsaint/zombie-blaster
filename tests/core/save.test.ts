import { afterEach, describe, expect, it, vi } from 'vitest';
import { getLevel } from '../../src/core/levels';
import { computeReward, countStars, starFlags, type RunSummary } from '../../src/core/rewards';
import {
  applyReward,
  ATTACK,
  attackCost,
  attackDamageBonus,
  buyAttack,
  canBuyAttack,
  defaultSave,
  parseSave,
  SAVE_KEY,
  serializeSave,
  validateSave,
  withMuted,
  type SaveData,
} from '../../src/core/save';
import { SaveStore, type KeyValueStore } from '../../src/storage/save-store';

const level = getLevel(1);
const base = level.rewards.baseClearCoins;

function summary(patch: Partial<RunSummary> = {}): RunSummary {
  return { outcome: 'win', levelIndex: 1, squadCount: 25, progress: 1, skillHits: 0, pickupCoins: 0, kills: 100, distance: 300, ...patch };
}

describe('stars (progression.md)', () => {
  it('judges each star independently', () => {
    expect(starFlags(level, summary())).toEqual([true, true, true]);
    expect(starFlags(level, summary({ squadCount: level.star2Headcount - 1 }))).toEqual([true, false, true]);
    expect(starFlags(level, summary({ skillHits: 2 }))).toEqual([true, true, false]);
    expect(starFlags(level, summary({ squadCount: 1, skillHits: 1 }))).toEqual([true, false, true]);
    expect(countStars(level, summary({ outcome: 'fail' }))).toBe(0);
  });

  it('star 2 needs 20 soldiers on level 1', () => {
    expect(level.star2Headcount).toBe(20);
  });
});

describe('rewards', () => {
  it('pays base × star multiplier plus picked-up coins', () => {
    expect(computeReward(level, summary({ squadCount: 1, skillHits: 3 }), undefined).coins).toBe(base);
    expect(computeReward(level, summary({ skillHits: 3 }), undefined).coins).toBe(Math.floor(base * 1.2));
    expect(computeReward(level, summary(), undefined).coins).toBe(Math.floor(base * 1.5));
    expect(computeReward(level, summary({ squadCount: 1, skillHits: 3, pickupCoins: 20 }), undefined).coins).toBe(base + 20);
  });

  it('first clear grants parts once', () => {
    const first = computeReward(level, summary({ skillHits: 3 }), undefined);
    expect(first).toMatchObject({ firstClear: true, parts: level.rewards.firstClearParts });
    const again = computeReward(level, summary({ skillHits: 3 }), { cleared: true, bestStars: 2, threeStarChest: false });
    expect(again).toMatchObject({ firstClear: false, parts: 0 });
  });

  it('the first 3-star clear opens the chest once', () => {
    const chest = computeReward(level, summary(), { cleared: true, bestStars: 2, threeStarChest: false });
    expect(chest.chestCoins).toBe(base * level.rewards.threeStarChestCoinMultiplier);
    expect(chest.chestParts).toBe(level.rewards.threeStarChestParts);
    const none = computeReward(level, summary(), { cleared: true, bestStars: 3, threeStarChest: true });
    expect(none.chestCoins).toBe(0);
    expect(none.chestParts).toBe(0);
  });

  it('a fail pays base × 0.3 × progress and nothing else', () => {
    const r = computeReward(level, summary({ outcome: 'fail', progress: 0.5, pickupCoins: 99 }), undefined);
    expect(r).toEqual({ stars: 0, coins: Math.floor(base * 0.3 * 0.5), parts: 0, firstClear: false, chestCoins: 0, chestParts: 0 });
  });
});

describe('save data', () => {
  it('round-trips through serialize / parse', () => {
    const data: SaveData = {
      ...defaultSave(),
      coins: 321,
      parts: 10,
      unlocked: 2,
      levels: { '1': { cleared: true, bestStars: 3, threeStarChest: true } },
      upgrades: { attack: 2 },
      settings: { muted: true },
    };
    expect(parseSave(serializeSave(data))).toEqual({ data, recovered: false });
  });

  it('missing data gives defaults without flagging recovery', () => {
    expect(parseSave(null)).toEqual({ data: defaultSave(), recovered: false });
    expect(parseSave('')).toEqual({ data: defaultSave(), recovered: false });
  });

  it.each([
    ['not json', '{oops'],
    ['wrong version', JSON.stringify({ ...defaultSave(), version: 99 })],
    ['negative coins', JSON.stringify({ ...defaultSave(), coins: -5 })],
    ['fractional parts', JSON.stringify({ ...defaultSave(), parts: 1.5 })],
    ['string coins', JSON.stringify({ ...defaultSave(), coins: '100' })],
    ['bad stars', JSON.stringify({ ...defaultSave(), levels: { '1': { cleared: true, bestStars: 4, threeStarChest: false } } })],
    ['bad level key', JSON.stringify({ ...defaultSave(), levels: { abc: { cleared: true, bestStars: 1, threeStarChest: false } } })],
    ['attack above max', JSON.stringify({ ...defaultSave(), upgrades: { attack: ATTACK.maxLevel + 1 } })],
    ['muted not boolean', JSON.stringify({ ...defaultSave(), settings: { muted: 'yes' } })],
    ['array', '[]'],
    ['null', 'null'],
  ])('corrupt data (%s) falls back to defaults', (_name, stored) => {
    expect(parseSave(stored)).toEqual({ data: defaultSave(), recovered: true });
  });

  it('validateSave drops unknown fields', () => {
    expect(validateSave({ ...defaultSave(), cheat: true })).toEqual(defaultSave());
  });

  it('applyReward adds currency, records stars and unlocks the next level', () => {
    const reward = computeReward(level, summary(), undefined);
    const next = applyReward(defaultSave(), 1, reward, true, 3);
    expect(next.coins).toBe(reward.coins + reward.chestCoins);
    expect(next.parts).toBe(reward.parts + reward.chestParts);
    expect(next.unlocked).toBe(2);
    expect(next.levels['1']).toEqual({ cleared: true, bestStars: 3, threeStarChest: true });

    const worse = computeReward(level, summary({ squadCount: 1, skillHits: 3 }), next.levels['1']);
    const after = applyReward(next, 1, worse, true, 3);
    expect(after.levels['1']?.bestStars).toBe(3);
    expect(after.parts).toBe(next.parts);
  });

  it('a failed run keeps the record and the unlock', () => {
    const reward = computeReward(level, summary({ outcome: 'fail', progress: 0.4 }), undefined);
    const next = applyReward(defaultSave(), 1, reward, false, 3);
    expect(next.unlocked).toBe(1);
    expect(next.levels['1']).toEqual({ cleared: false, bestStars: 0, threeStarChest: false });
    expect(next.coins).toBe(reward.coins);
  });

  it('attack upgrade costs 50 × 1.25^(k−1) floored to 10, +8% each', () => {
    expect([1, 2, 3, 4, 5, 10].map(attackCost)).toEqual([50, 60, 70, 90, 120, 370]);
    const cleared: SaveData = { ...defaultSave(), coins: 115, levels: { '1': { cleared: true, bestStars: 1, threeStarChest: false } } };
    expect(canBuyAttack({ ...cleared, levels: {} })).toBe(false);
    const one = buyAttack(cleared);
    expect(one).toMatchObject({ coins: 65, upgrades: { attack: 1 } });
    const two = one && buyAttack(one);
    expect(two).toMatchObject({ coins: 5, upgrades: { attack: 2 } });
    expect(two && buyAttack(two)).toBeNull();
    expect(two && attackDamageBonus(two)).toBeCloseTo(0.16);
  });

  it('withMuted is immutable', () => {
    const data = defaultSave();
    expect(withMuted(data, true).settings.muted).toBe(true);
    expect(data.settings.muted).toBe(false);
  });
});

class MemoryStore implements KeyValueStore {
  readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

describe('SaveStore (localStorage adapter)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('persists and reloads the save', () => {
    const storage = new MemoryStore();
    const data = { ...defaultSave(), coins: 77 };
    expect(new SaveStore(storage).save(data)).toBe(true);
    expect(storage.map.has(SAVE_KEY)).toBe(true);
    expect(new SaveStore(storage).load()).toEqual({ data, recovered: false });
  });

  it('recovers from corrupt data, warns and rewrites defaults', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const storage = new MemoryStore();
    storage.setItem(SAVE_KEY, '{"version":1,"coins":"lots"');
    const loaded = new SaveStore(storage).load();
    expect(loaded).toEqual({ data: defaultSave(), recovered: true });
    expect(warn).toHaveBeenCalledOnce();
    expect(JSON.parse(storage.getItem(SAVE_KEY) ?? '')).toEqual(defaultSave());
  });

  it('never throws when storage is unavailable or full', () => {
    const throwing: KeyValueStore = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(new SaveStore(throwing).load()).toEqual({ data: defaultSave(), recovered: false });
    expect(new SaveStore(throwing).save(defaultSave())).toBe(false);
    expect(new SaveStore(null).save(defaultSave())).toBe(false);
    expect(new SaveStore(null).load().data).toEqual(defaultSave());
  });
});
