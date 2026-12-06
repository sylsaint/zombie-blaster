import type { Element } from '../config';
import type { Enemy, Projectile, Zone } from '../entities';
import type { Rng } from '../rng';

export interface SkillUpgradeSpec {
  id: string;
  name: string;
  blurb: string;
  params: Readonly<Record<string, number>>;
}

/** One entry of public/data/skills.json. */
export interface SkillSpec {
  id: string;
  name: string;
  element: Element;
  cooldown: number;
  blurb: string;
  params: Readonly<Record<string, number>>;
  upgrades: SkillUpgradeSpec[];
}

/** A learned skill in a run. */
export interface SkillState {
  spec: SkillSpec;
  /** Upgrade ids picked so far (each upgrade is a one-off card). */
  upgrades: Set<string>;
  /** Seconds until the next cast. */
  cooldownT: number;
  casts: number;
  /** Infinite-mode overflow. 1 in campaign; each cooldown overflow multiplies this down. */
  cooldownScale: number;
}

export interface DamageOptions {
  /** Extra crit chance on top of the gun's. */
  critBonus?: number;
  /** Metres of knock-back toward −Z (ignored by elites). */
  knockback?: number;
  /** Seconds of paralysis (halved on elites). */
  stun?: number;
  slow?: { amount: number; time: number };
  /** Seconds of freeze (halved on elites, ignored by freeze-immune enemies). */
  freeze?: number;
  /** Physical gun bullet: armored fats apply their bullet resist (enemies.md). */
  bullet?: boolean;
  /**
   * Player damage is multiplied by the sap debt. Enemy-on-enemy blasts set this false.
   * Omitted means player damage.
   */
  player?: boolean;
}

export type ProjectileInit = Partial<Projectile> & Pick<Projectile, 'kind' | 'element' | 'x' | 'z' | 'vx' | 'vz' | 'range' | 'radius' | 'damage'>;

export type ZoneInit = Omit<Zone, 'id' | 't' | 'tickT' | 'groundOnly' | 'vuln' | 'pull' | 'vx' | 'vz' | 'flameStorm' | 'flaming'> &
  Partial<Pick<Zone, 'groundOnly' | 'vuln' | 'pull' | 'vx' | 'vz' | 'flameStorm' | 'flaming'>> & {
    /** Seconds before the first damage tick. Defaults to 0 (tick immediately). */
    tickDelay?: number;
  };

/**
 * Everything a skill may do to the battlefield. The run implements it; skills never touch the
 * run's internals, so a new skill is one module plus a registry entry.
 */
export interface SkillHost {
  readonly rng: Rng;
  /** Current per-shot gun damage ("枪伤"); skill damage is a multiple of it. */
  readonly gunDamage: number;
  readonly muzzle: { readonly x: number; readonly z: number };
  aliveEnemies(): readonly Enemy[];
  /** Alive enemy closest to the wall (largest Z), or null. */
  nearestEnemy(): Enemy | null;
  /** Alive enemy with the most neighbours within `radius` (ties go to the nearer one). */
  densestEnemy(radius: number): Enemy | null;
  /** Same as `densestEnemy`, ignoring airborne enemies. */
  densestGround(radius: number): Enemy | null;
  enemyById(id: number): Enemy | null;
  launch(init: ProjectileInit): Projectile;
  damage(e: Enemy, amount: number, element: Element, opts?: DamageOptions): void;
  explode(x: number, z: number, radius: number, damage: number, element: Element, opts?: DamageOptions & { big?: boolean; groundOnly?: boolean }): void;
  /** Lightning that jumps from `from` to up to `count` further enemies within `range` of each other. */
  chain(from: Enemy, count: number, range: number, damage: number, element: Element, opts?: DamageOptions): Enemy[];
  addZone(zone: ZoneInit): void;
  bolt(x: number, z: number): void;
  castEvent(skill: string): void;
}

/** Behaviour of one active skill. Numbers come from its skills.json entry. */
export interface SkillImpl {
  /** Keys its `params` must define. */
  readonly params: readonly string[];
  /** Upgrade id → keys that upgrade's `params` must define. */
  readonly upgrades: Readonly<Record<string, readonly string[]>>;
  cooldown(state: SkillState): number;
  /** Fires the skill. Returns false when there was nothing to hit (the run retries shortly). */
  cast(host: SkillHost, state: SkillState): boolean;
}

export function p(spec: { params: Readonly<Record<string, number>> }, key: string): number {
  return spec.params[key] ?? 0;
}

export function upgradeParam(state: SkillState, upgrade: string, key: string): number {
  if (!state.upgrades.has(upgrade)) {
    return 0;
  }
  return state.spec.upgrades.find((u) => u.id === upgrade)?.params[key] ?? 0;
}
