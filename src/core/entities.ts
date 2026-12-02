import type { Element } from './config';
import type { EnemySpec } from './enemies';

export type EnemyState = 'alive' | 'dying';

export interface Enemy {
  id: number;
  spec: EnemySpec;
  x: number;
  /** Battlefield depth: −22 at the spawn line, 0 at the wall; nearer the wall = larger. */
  z: number;
  hp: number;
  maxHp: number;
  state: EnemyState;
  /** Seconds since death, drives the knock-back-and-shrink death animation. */
  deathT: number;
  /** Remaining hit flash (feel.md: 60 ms). */
  flashT: number;
  /** Remaining squash-and-stretch bounce (80 ms). */
  squashT: number;
  frozenT: number;
  stunT: number;
  slowT: number;
  slowAmount: number;
  /** Knock-back velocity toward −Z, decaying exponentially. */
  knockV: number;
  /** Seconds until the next attack once in range. */
  attackT: number;
  /** Where a melee enemy stops (slightly staggered so the line at the wall reads as a crowd). */
  stopZ: number;
  attacking: boolean;
  /** Element of the last hit, for tinting (ice/electric). */
  lastElement: Element;
  phase: number;
}

/** Visual families of projectiles; the renderer picks mesh and colour from these. */
export type ProjectileKind = 'bullet' | 'shard' | 'fireball' | 'ember' | 'icicle' | 'ice_shard';

export interface Projectile {
  id: number;
  kind: ProjectileKind;
  element: Element;
  x: number;
  z: number;
  vx: number;
  vz: number;
  traveled: number;
  range: number;
  radius: number;
  /** Direct hit damage before resistances and crits; 0 for projectiles that only explode. */
  damage: number;
  /** Remaining enemies it may pass through after a hit (Infinity = unlimited). */
  pierce: number;
  hits: number[];
  alive: boolean;
  knockback: number;
  /** Extra crit chance on this projectile's direct hits. */
  critBonus: number;
  /** Fixed destination: the projectile expires (and `onExpire` fires) when it gets there. */
  target: { x: number; z: number } | null;
  /** Enemy whose position `target` follows while it is alive (fireballs); -1 = none. */
  homingId: number;
  onHit: ((p: Projectile, e: Enemy) => void) | null;
  onExpire: ((p: Projectile) => void) | null;
  /** Gun bullets: affix snapshot taken when fired. */
  gun: GunFlags | null;
}

export interface GunFlags {
  split: number;
  blast: boolean;
  frost: boolean;
  shock: boolean;
}

export interface Zone {
  id: number;
  kind: 'fire' | 'electric';
  x: number;
  z: number;
  radius: number;
  t: number;
  duration: number;
  tick: number;
  tickT: number;
  /** Damage per tick. */
  damage: number;
  element: Element;
}

export interface Explosion {
  x: number;
  z: number;
  radius: number;
  element: Element;
  /** Skill blasts get the full white-core flash + shock ring; affix blasts a lighter puff. */
  big: boolean;
  t: number;
}

export interface Arc {
  /** Polyline through the chained enemies, in [x, z] pairs. */
  points: number[];
  t: number;
}

export interface Bolt {
  x: number;
  z: number;
  t: number;
}

export interface AcidBall {
  x: number;
  z: number;
  vz: number;
  damage: number;
  alive: boolean;
}

export interface MuzzleFlash {
  angle: number;
  t: number;
}

export function isAlive(e: Enemy): boolean {
  return e.state === 'alive';
}
