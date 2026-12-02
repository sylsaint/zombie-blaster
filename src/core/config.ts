import { arr, asObject, DataParseError, num, numArray, obj, str } from './json';

/** Damage elements. Enemy resist tables and skill/affix effects are keyed by these. */
export const ELEMENTS = ['physical', 'fire', 'ice', 'electric'] as const;
export type Element = (typeof ELEMENTS)[number];

export interface ArmoryTrack {
  maxLevel: number;
  /** Main per-level effect: gun +damage ratio, wall +HP, crit +chance. */
  perLevel: number;
  baseCost: number;
  growth: number;
}

export interface CoreUnlock {
  skill: string;
  /** Clearing this level unlocks the core. */
  unlockLevel: number;
  name: string;
}

/** public/data/combat.json: global combat, wall, XP, reward and armory numbers. */
export interface CombatConfig {
  field: { halfWidth: number; spawnZ: number; spawnDepth: number };
  gun: {
    baseDamage: number;
    fireInterval: number;
    bulletSpeed: number;
    bulletRange: number;
    critChance: number;
    critMultiplier: number;
    hitKnockback: number;
    muzzleZ: number;
  };
  wall: {
    baseHp: number;
    meleeStopZ: number;
    shockwaveThreshold: number;
    shockwaveKnockback: number;
    shockwaveDamageMultiplier: number;
    shockwaveStun: number;
  };
  xp: { base: number; step: number };
  maxActiveSkills: number;
  eliteRouletteWeights: number[];
  comboWindow: number;
  rewards: {
    starWallThresholds: [number, number];
    starCoinMultipliers: [number, number, number];
    firstClearCoinBonus: number;
    failCoinRatio: number;
    failBlueprints: [number, number];
  };
  armory: {
    gun: ArmoryTrack & { blueprintsPerLevel: number };
    wall: ArmoryTrack & { armorPerLevel: number };
    crit: ArmoryTrack & { critDamagePerLevel: number };
    cores: CoreUnlock[];
  };
}

function track(raw: Record<string, unknown>, path: string): ArmoryTrack {
  return {
    maxLevel: num(raw, 'max_level', path, { min: 0, integer: true }),
    perLevel: num(raw, 'per_level', path, { min: 0 }),
    baseCost: num(raw, 'base_cost', path, { min: 0 }),
    growth: num(raw, 'growth', path, { min: 1 }),
  };
}

export function parseCombat(raw: unknown, source = 'combat.json'): CombatConfig {
  const root = asObject(raw, source);
  const field = obj(root, 'field', source);
  const gun = obj(root, 'gun', source);
  const wall = obj(root, 'wall', source);
  const xp = obj(root, 'xp', source);
  const rewards = obj(root, 'rewards', source);
  const armory = obj(root, 'armory', source);
  const p = (k: string) => `${source}.${k}`;
  const weights = numArray(root, 'elite_roulette_weights', source);
  if (weights.length === 0 || weights.some((w) => w < 0)) {
    throw new DataParseError(p('elite_roulette_weights'), 'expected non-negative weights');
  }
  const [t2, t3] = numArray(rewards, 'star_wall_thresholds', p('rewards'), 2) as [number, number];
  const [m1, m2, m3] = numArray(rewards, 'star_coin_multipliers', p('rewards'), 3) as [number, number, number];
  const [b1, b2] = numArray(rewards, 'fail_blueprints', p('rewards'), 2) as [number, number];
  const gunTrack = obj(armory, 'gun', p('armory'));
  const wallTrack = obj(armory, 'wall', p('armory'));
  const critTrack = obj(armory, 'crit', p('armory'));
  return {
    field: {
      halfWidth: num(field, 'half_width', p('field'), { min: 1 }),
      spawnZ: num(field, 'spawn_z', p('field')),
      spawnDepth: num(field, 'spawn_depth', p('field'), { min: 0 }),
    },
    gun: {
      baseDamage: num(gun, 'base_damage', p('gun'), { min: 0 }),
      fireInterval: num(gun, 'fire_interval', p('gun'), { min: 0.01 }),
      bulletSpeed: num(gun, 'bullet_speed', p('gun'), { min: 1 }),
      bulletRange: num(gun, 'bullet_range', p('gun'), { min: 1 }),
      critChance: num(gun, 'crit_chance', p('gun'), { min: 0 }),
      critMultiplier: num(gun, 'crit_multiplier', p('gun'), { min: 1 }),
      hitKnockback: num(gun, 'hit_knockback', p('gun'), { min: 0 }),
      muzzleZ: num(gun, 'muzzle_z', p('gun')),
    },
    wall: {
      baseHp: num(wall, 'base_hp', p('wall'), { min: 1 }),
      meleeStopZ: num(wall, 'melee_stop_z', p('wall')),
      shockwaveThreshold: num(wall, 'shockwave_threshold', p('wall'), { min: 0 }),
      shockwaveKnockback: num(wall, 'shockwave_knockback', p('wall'), { min: 0 }),
      shockwaveDamageMultiplier: num(wall, 'shockwave_damage_multiplier', p('wall'), { min: 0 }),
      shockwaveStun: num(wall, 'shockwave_stun', p('wall'), { min: 0 }),
    },
    xp: { base: num(xp, 'base', p('xp'), { min: 1 }), step: num(xp, 'step', p('xp'), { min: 0 }) },
    maxActiveSkills: num(root, 'max_active_skills', source, { min: 1, integer: true }),
    eliteRouletteWeights: weights,
    comboWindow: num(root, 'combo_window', source, { min: 0 }),
    rewards: {
      starWallThresholds: [t2, t3],
      starCoinMultipliers: [m1, m2, m3],
      firstClearCoinBonus: num(rewards, 'first_clear_coin_bonus', p('rewards'), { min: 0 }),
      failCoinRatio: num(rewards, 'fail_coin_ratio', p('rewards'), { min: 0 }),
      failBlueprints: [b1, b2],
    },
    armory: {
      gun: { ...track(gunTrack, p('armory.gun')), blueprintsPerLevel: num(gunTrack, 'blueprints_per_level', p('armory.gun'), { min: 0 }) },
      wall: { ...track(wallTrack, p('armory.wall')), armorPerLevel: num(wallTrack, 'armor_per_level', p('armory.wall'), { min: 0 }) },
      crit: { ...track(critTrack, p('armory.crit')), critDamagePerLevel: num(critTrack, 'crit_damage_per_level', p('armory.crit'), { min: 0 }) },
      cores: arr(armory, 'cores', p('armory')).map((c, i) => {
        const o = asObject(c, `${p('armory.cores')}[${i}]`);
        const path = `${p('armory.cores')}[${i}]`;
        return { skill: str(o, 'skill', path), unlockLevel: num(o, 'unlock_level', path, { min: 1, integer: true }), name: str(o, 'name', path) };
      }),
    },
  };
}

/** XP needed for the k-th level-up (1-based): base + step × (k − 1). AC-SK-01: 8 + 6 × (k − 1). */
export function xpForLevelUp(config: CombatConfig, k: number): number {
  return config.xp.base + config.xp.step * (Math.max(1, Math.floor(k)) - 1);
}
