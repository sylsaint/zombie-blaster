import type { Element } from './config';
import type { EnemySpec } from './enemies';
import type { BossKit } from './infinite/combo';
import type { PressureSkillId } from './infinite/pressure';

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
  /** 1-based boss phase; 0 for everyone else. */
  bossPhase: number;
  /** Seconds until the next boss action. */
  bossTimer: number;
  /** Phase-3 mutant: seconds until the next runner wave. */
  runnerTimer: number;
  /** Highway boss: seconds until the stationed ground slam. */
  bossTimerB: number;
  /** How many scripted throws this boss has started. Drives 1-then-2 rocks and barriers. */
  bossCasts: number;
  /** Post-charge punish window: damage taken is doubled (enemies.md §3). */
  vulnerableT: number;
  shield: boolean;
  /** Charge or dive in progress (after the ground telegraph). */
  dashing: boolean;
  /** Skyraker dive: the strike has landed and the boss is returning to its hold. */
  dashBack: boolean;
  windup: BossWindup | null;
  /** Multiplier on this enemy's own attack. 1 in campaign; infinite rounds scale it. */
  attackScale: number;
  /** Infinite modular boss. Campaign bosses leave this null and keep their own script. */
  kit: BossKit | null;
  /** Optional body tint. -1 keeps `spec.tint`. */
  tintHex: number;
  /**
   * Infinite pressure channel (sap / forget). Separate from `windup` so freeze,
   * car stun, and the combat-module mutex cannot rewrite or cancel it.
   */
  pressure: PressureChannel | null;
}

export interface PressureChannel {
  id: PressureSkillId;
  /** `wait` until the boss is on station, then `delay`, then `telegraph`. */
  phase: 'wait' | 'delay' | 'telegraph';
  /** Seconds in the current phase. */
  t: number;
}

export type BossWindupKind = 'barrier' | 'rock' | 'charge' | 'rain' | 'acid' | 'slam' | 'dive' | 'drop' | 'ice' | 'flame';

export interface BossMark {
  x: number;
  z: number;
}

export interface BossWindup {
  kind: BossWindupKind;
  /** Seconds elapsed. */
  t: number;
  duration: number;
  /** First mark, kept so older readers still see a lane. */
  x: number;
  marks: BossMark[];
  /** Iron rocks: this throw also calls in runners. */
  summon: boolean;
}

/** Skill prop in flight (路障 / 巨石 / 冰锥). Damage is applied when the telegraph resolves. */
export interface BossProp {
  kind: 'barrier' | 'rock' | 'ice';
  owner: number;
  x: number;
  y: number;
  z: number;
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
  arc: number;
  t: number;
  duration: number;
  alive: boolean;
}

/** Visual families of projectiles; the renderer picks mesh and colour from these. */
export type ProjectileKind = 'bullet' | 'shard' | 'fireball' | 'ember' | 'icicle' | 'ice_shard' | 'ram' | 'molotov';

/** Burning tar / fire cells dropped behind a moving projectile (装甲车焦油火路). */
export interface Trail {
  spacing: number;
  /** Travelled distance at which the next cell drops. */
  next: number;
  duration: number;
  radius: number;
  tick: number;
  damage: number;
}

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
  /** Seconds before the projectile starts moving (convoy stagger). */
  delay: number;
  /** Skips airborne enemies (装甲车, 燃油弹). */
  groundOnly: boolean;
  trail: Trail | null;
}

export interface GunFlags {
  split: number;
  blast: boolean;
  frost: boolean;
  shock: boolean;
}

export type ZoneKind = 'fire' | 'electric' | 'tornado';

export interface Zone {
  id: number;
  kind: ZoneKind;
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
  /** Airborne enemies are ignored (燃油弹火海, 焦油火路). */
  groundOnly: boolean;
  /** Extra fraction of all damage taken while standing here (0.3 = +30%). */
  vuln: number;
  /** Pull speed toward the centre, m/s. 0 = none. */
  pull: number;
  vx: number;
  vz: number;
  /** Latch into a fire tornado (damage ×2) after overlapping a fire zone. */
  flameStorm: boolean;
  flaming: boolean;
}

/** Ground warning painted under a boss skill (enemies.md §3: ≥ 1.5 s). */
export interface Telegraph {
  id: number;
  owner: number;
  kind: 'circle' | 'lane' | 'fan';
  x: number;
  z: number;
  t: number;
  duration: number;
  /** Pressure telegraph. Combat cancels leave these in place. */
  pressure?: boolean;
  /** Ring colour. Omitted combat telegraphs stay on the default red. */
  tint?: number;
  fill?: number;
  /** Multiplied into the shared ring / disc materials. Combat telegraphs omit these. */
  ringOpacity?: number;
  fillOpacity?: number;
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
  /** Seconds before the arc becomes visible (lightning chains step after the sky bolt). */
  delay: number;
}

export interface Impact {
  x: number;
  z: number;
  t: number;
  element: Element;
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
  /** Boss acid shots use fx_acid_orb. Spitter blobs stay on the procedural mesh. */
  orb?: boolean;
}

export interface MuzzleFlash {
  angle: number;
  t: number;
}

export function isAlive(e: Enemy): boolean {
  return e.state === 'alive';
}
