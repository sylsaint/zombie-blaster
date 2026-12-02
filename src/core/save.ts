import type { LevelRecord, Reward } from './rewards';

/**
 * Versioned save game. Pure (de)serialisation and validation only; the browser adapter in
 * src/storage/ owns the actual localStorage access.
 */
export const SAVE_VERSION = 1;
export const SAVE_KEY = 'zombie-blaster.save';

/** progression.md: attack +8% damage per level, 30 levels. */
export const ATTACK = { perLevel: 0.08, maxLevel: 30, baseCost: 50, growth: 1.25 } as const;

export interface SaveData {
  version: number;
  coins: number;
  parts: number;
  /** Highest level index the player may start. */
  unlocked: number;
  levels: Record<string, LevelRecord>;
  upgrades: { attack: number };
  settings: { muted: boolean };
}

export interface LoadedSave {
  data: SaveData;
  /** True when stored data existed but was unreadable and defaults were used instead. */
  recovered: boolean;
}

export function defaultSave(): SaveData {
  return { version: SAVE_VERSION, coins: 0, parts: 0, unlocked: 1, levels: {}, upgrades: { attack: 0 }, settings: { muted: false } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function int(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : null;
}

const MAX_CURRENCY = 1_000_000_000;

function parseRecord(value: unknown): LevelRecord | null {
  if (!isRecord(value)) {
    return null;
  }
  const bestStars = int(value.bestStars, 0, 3);
  if (typeof value.cleared !== 'boolean' || bestStars === null || typeof value.threeStarChest !== 'boolean') {
    return null;
  }
  return { cleared: value.cleared, bestStars, threeStarChest: value.threeStarChest };
}

/** Strict validation: any malformed field rejects the whole save rather than half-trusting it. */
export function validateSave(value: unknown): SaveData | null {
  if (!isRecord(value) || value.version !== SAVE_VERSION) {
    return null;
  }
  const coins = int(value.coins, 0, MAX_CURRENCY);
  const parts = int(value.parts, 0, MAX_CURRENCY);
  const unlocked = int(value.unlocked, 1, 999);
  if (coins === null || parts === null || unlocked === null) {
    return null;
  }
  if (!isRecord(value.levels) || !isRecord(value.upgrades) || !isRecord(value.settings)) {
    return null;
  }
  const attack = int(value.upgrades.attack, 0, ATTACK.maxLevel);
  if (attack === null || typeof value.settings.muted !== 'boolean') {
    return null;
  }
  const levels: Record<string, LevelRecord> = {};
  for (const [key, raw] of Object.entries(value.levels)) {
    const record = parseRecord(raw);
    if (!/^[1-9]\d{0,2}$/.test(key) || !record) {
      return null;
    }
    levels[key] = record;
  }
  return { version: SAVE_VERSION, coins, parts, unlocked, levels, upgrades: { attack }, settings: { muted: value.settings.muted } };
}

/** Parses the stored string. Missing data gives defaults; corrupt data gives defaults with `recovered: true`. */
export function parseSave(stored: string | null | undefined): LoadedSave {
  if (stored === null || stored === undefined || stored === '') {
    return { data: defaultSave(), recovered: false };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(stored);
  } catch {
    return { data: defaultSave(), recovered: true };
  }
  const data = validateSave(raw);
  return data ? { data, recovered: false } : { data: defaultSave(), recovered: true };
}

export function serializeSave(data: SaveData): string {
  return JSON.stringify(data);
}

export function levelRecord(data: SaveData, levelIndex: number): LevelRecord | undefined {
  return data.levels[String(levelIndex)];
}

/** Applies a settled reward. Returns a new save; the input is untouched. */
export function applyReward(data: SaveData, levelIndex: number, reward: Reward, won: boolean, levelCount: number): SaveData {
  const key = String(levelIndex);
  const prev = data.levels[key] ?? { cleared: false, bestStars: 0, threeStarChest: false };
  const record: LevelRecord = won
    ? {
        cleared: true,
        bestStars: Math.max(prev.bestStars, reward.stars),
        threeStarChest: prev.threeStarChest || reward.chestCoins > 0 || reward.chestParts > 0,
      }
    : prev;
  return {
    ...data,
    coins: Math.min(data.coins + reward.coins + reward.chestCoins, MAX_CURRENCY),
    parts: Math.min(data.parts + reward.parts + reward.chestParts, MAX_CURRENCY),
    unlocked: won ? Math.max(data.unlocked, Math.min(levelIndex + 1, levelCount)) : data.unlocked,
    levels: { ...data.levels, [key]: record },
  };
}

/** Coin cost of attack level k (1-based): 50 × 1.25^(k−1), rounded down to a multiple of 10. */
export function attackCost(k: number): number {
  const raw = ATTACK.baseCost * ATTACK.growth ** (Math.max(1, Math.floor(k)) - 1);
  return Math.floor(raw / 10) * 10;
}

export function attackDamageBonus(data: SaveData): number {
  return data.upgrades.attack * ATTACK.perLevel;
}

/** M1 opens the attack upgrade after the first clear of level 1. */
export function attackUnlocked(data: SaveData): boolean {
  return data.levels['1']?.cleared === true;
}

export function canBuyAttack(data: SaveData): boolean {
  return attackUnlocked(data) && data.upgrades.attack < ATTACK.maxLevel && data.coins >= attackCost(data.upgrades.attack + 1);
}

export function buyAttack(data: SaveData): SaveData | null {
  if (!canBuyAttack(data)) {
    return null;
  }
  const cost = attackCost(data.upgrades.attack + 1);
  return { ...data, coins: data.coins - cost, upgrades: { attack: data.upgrades.attack + 1 } };
}

export function withMuted(data: SaveData, muted: boolean): SaveData {
  return { ...data, settings: { ...data.settings, muted } };
}
