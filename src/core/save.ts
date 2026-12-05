import type { CombatConfig } from './config';
import type { LevelRecord, Reward } from './rewards';
import type { MetaBonus } from './sim';

/**
 * Versioned save game. Pure (de)serialisation, validation and armory maths only; the browser
 * adapter in src/storage/ owns the actual localStorage access.
 */
export const SAVE_VERSION = 2;
export const SAVE_KEY = 'zombie-blaster.save';
export const CHAPTER_LEVELS = 6;

export const ARMORY_TRACKS = ['gun', 'wall', 'crit'] as const;
export type ArmoryTrackId = (typeof ARMORY_TRACKS)[number];

export interface SaveData {
  version: number;
  coins: number;
  blueprints: number;
  /** Highest level index the player has unlocked (1–6). */
  unlocked: number;
  /** Level last picked on the menu. */
  selectedLevel: number;
  levels: Record<string, LevelRecord>;
  armory: Record<ArmoryTrackId, number>;
  /** 开局核心: skill learned at 0 s, or null. */
  startCore: string | null;
  /** Furthest infinite-mode round reached. Campaign level records do not write this. */
  infiniteBest: number;
  settings: { muted: boolean; shake: boolean; haptics: boolean };
}

export interface LoadedSave {
  data: SaveData;
  /** True when stored data existed but was unreadable and defaults (or a migration) were used. */
  recovered: boolean;
}

export function defaultSave(): SaveData {
  return {
    version: SAVE_VERSION,
    coins: 0,
    blueprints: 0,
    unlocked: 1,
    selectedLevel: 1,
    levels: {},
    armory: { gun: 0, wall: 0, crit: 0 },
    startCore: null,
    infiniteBest: 0,
    settings: { muted: false, shake: true, haptics: true },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function int(value: unknown, min: number, max: number): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max ? value : null;
}

const MAX_CURRENCY = 1_000_000_000;
const MAX_ARMORY = 100;
const MAX_INFINITE_ROUND = 100_000;

function parseRecord(value: unknown): LevelRecord | null {
  if (!isRecord(value)) {
    return null;
  }
  const bestStars = int(value.bestStars, 0, 3);
  if (typeof value.cleared !== 'boolean' || bestStars === null) {
    return null;
  }
  return { cleared: value.cleared, bestStars };
}

/** Strict validation: any malformed field rejects the whole save rather than half-trusting it. */
export function validateSave(value: unknown): SaveData | null {
  if (!isRecord(value) || value.version !== SAVE_VERSION) {
    return null;
  }
  const coins = int(value.coins, 0, MAX_CURRENCY);
  const blueprints = int(value.blueprints, 0, MAX_CURRENCY);
  const unlocked = int(value.unlocked, 1, CHAPTER_LEVELS);
  const selectedLevel = int(value.selectedLevel, 1, CHAPTER_LEVELS);
  if (coins === null || blueprints === null || unlocked === null || selectedLevel === null) {
    return null;
  }
  if (!isRecord(value.levels) || !isRecord(value.armory) || !isRecord(value.settings)) {
    return null;
  }
  const armory = { gun: 0, wall: 0, crit: 0 };
  for (const track of ARMORY_TRACKS) {
    const level = int(value.armory[track], 0, MAX_ARMORY);
    if (level === null) {
      return null;
    }
    armory[track] = level;
  }
  const { muted } = value.settings;
  if (typeof muted !== 'boolean') {
    return null;
  }
  // Older saves have no `haptics` key. A missing or non-boolean `shake` is tolerated too.
  const shake = typeof value.settings.shake === 'boolean' ? value.settings.shake : true;
  const haptics = typeof value.settings.haptics === 'boolean' ? value.settings.haptics : true;
  const startCore = value.startCore;
  if (startCore !== null && (typeof startCore !== 'string' || !/^[a-z_]{1,32}$/.test(startCore))) {
    return null;
  }
  // Saves written before infinite mode have no field. A present but illegal value rejects the save.
  const infiniteBest = value.infiniteBest === undefined ? 0 : int(value.infiniteBest, 0, MAX_INFINITE_ROUND);
  if (infiniteBest === null) {
    return null;
  }
  const levels: Record<string, LevelRecord> = {};
  for (const [key, raw] of Object.entries(value.levels)) {
    const record = parseRecord(raw);
    if (!/^[1-6]$/.test(key) || !record) {
      return null;
    }
    levels[key] = record;
  }
  return { version: SAVE_VERSION, coins, blueprints, unlocked, selectedLevel, levels, armory, startCore, infiniteBest, settings: { muted, shake, haptics } };
}

/** Adds an infinite-mode payout and remembers the furthest round. Does not touch campaign levels. */
export function grantInfinite(data: SaveData, coins: number, blueprints: number, reached: number): SaveData {
  const round = Math.max(0, Math.min(MAX_INFINITE_ROUND, Math.floor(reached)));
  return {
    ...data,
    coins: Math.min(data.coins + Math.max(0, Math.floor(coins)), MAX_CURRENCY),
    blueprints: Math.min(data.blueprints + Math.max(0, Math.floor(blueprints)), MAX_CURRENCY),
    infiniteBest: Math.max(data.infiniteBest, round),
  };
}

/** v1 (squad runner) saves keep their coins and mute setting; everything else restarts. */
function migrate(value: unknown): SaveData | null {
  if (!isRecord(value) || value.version !== 1) {
    return null;
  }
  const coins = int(value.coins, 0, MAX_CURRENCY);
  const muted = isRecord(value.settings) ? value.settings.muted : undefined;
  if (coins === null || typeof muted !== 'boolean') {
    return null;
  }
  const save = defaultSave();
  return { ...save, coins, settings: { ...save.settings, muted } };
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
  if (data) {
    return { data, recovered: false };
  }
  const migrated = migrate(raw);
  return migrated ? { data: migrated, recovered: true } : { data: defaultSave(), recovered: true };
}

export function serializeSave(data: SaveData): string {
  return JSON.stringify(data);
}

export function levelRecord(data: SaveData, levelIndex: number): LevelRecord | undefined {
  return data.levels[String(levelIndex)];
}

/** Applies a settled reward. A win unlocks the next level (AC-RW-03). Returns a new save. */
export function applyReward(data: SaveData, levelIndex: number, reward: Reward, won: boolean): SaveData {
  const key = String(levelIndex);
  const prev = data.levels[key] ?? { cleared: false, bestStars: 0 };
  const record: LevelRecord = won ? { cleared: true, bestStars: Math.max(prev.bestStars, reward.stars) } : prev;
  return {
    ...data,
    coins: Math.min(data.coins + reward.coins, MAX_CURRENCY),
    blueprints: Math.min(data.blueprints + reward.blueprints, MAX_CURRENCY),
    unlocked: won ? Math.max(data.unlocked, Math.min(levelIndex + 1, CHAPTER_LEVELS)) : data.unlocked,
    levels: { ...data.levels, [key]: record },
  };
}

// ---- Armory (progression.md §3) ----

/** Coin cost of armory level `k` (1-based): floor(base × growth^(k−1) / 10) × 10. */
export function armoryCost(config: CombatConfig, track: ArmoryTrackId, k: number): { coins: number; blueprints: number } {
  const t = config.armory[track];
  const level = Math.max(1, Math.floor(k));
  const coins = Math.floor((t.baseCost * t.growth ** (level - 1)) / 10) * 10;
  const blueprints = track === 'gun' ? config.armory.gun.blueprintsPerLevel * level : 0;
  return { coins, blueprints };
}

export function canBuyArmory(config: CombatConfig, data: SaveData, track: ArmoryTrackId): boolean {
  const level = data.armory[track];
  if (level >= config.armory[track].maxLevel) {
    return false;
  }
  const cost = armoryCost(config, track, level + 1);
  return data.coins >= cost.coins && data.blueprints >= cost.blueprints;
}

export function buyArmory(config: CombatConfig, data: SaveData, track: ArmoryTrackId): SaveData | null {
  if (!canBuyArmory(config, data, track)) {
    return null;
  }
  const cost = armoryCost(config, track, data.armory[track] + 1);
  return {
    ...data,
    coins: data.coins - cost.coins,
    blueprints: data.blueprints - cost.blueprints,
    armory: { ...data.armory, [track]: data.armory[track] + 1 },
  };
}

/** Run bonuses from the armory; applied from the next run on. */
export function metaBonus(config: CombatConfig, data: SaveData): MetaBonus {
  const a = config.armory;
  const gun = Math.min(data.armory.gun, a.gun.maxLevel);
  const wall = Math.min(data.armory.wall, a.wall.maxLevel);
  const crit = Math.min(data.armory.crit, a.crit.maxLevel);
  return {
    gunDamage: gun * a.gun.perLevel,
    wallHp: wall * a.wall.perLevel,
    wallArmor: wall * a.wall.armorPerLevel,
    critChance: crit * a.crit.perLevel,
    critDamage: crit * a.crit.critDamagePerLevel,
  };
}

/** Opening cores unlocked by clearing their level. */
export function unlockedCores(config: CombatConfig, data: SaveData): string[] {
  return config.armory.cores.filter((c) => data.levels[String(c.unlockLevel)]?.cleared === true).map((c) => c.skill);
}

/** Cycles none → first unlocked core → … → none. */
export function nextStartCore(config: CombatConfig, data: SaveData): SaveData {
  const cores = unlockedCores(config, data);
  const order: (string | null)[] = [null, ...cores];
  const i = order.indexOf(data.startCore);
  return { ...data, startCore: order[(i + 1) % order.length] ?? null };
}

/** The start core actually used: ignored when it is no longer unlocked. */
export function activeStartCore(config: CombatConfig, data: SaveData): string | null {
  return data.startCore !== null && unlockedCores(config, data).includes(data.startCore) ? data.startCore : null;
}

export function withSettings(data: SaveData, settings: Partial<SaveData['settings']>): SaveData {
  return { ...data, settings: { ...data.settings, ...settings } };
}

export function withSelectedLevel(data: SaveData, level: number): SaveData {
  return { ...data, selectedLevel: Math.min(Math.max(Math.floor(level), 1), CHAPTER_LEVELS) };
}
