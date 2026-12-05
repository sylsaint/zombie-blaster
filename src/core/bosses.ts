import type { BossKind } from './enemies';

/**
 * Campaign boss numbers from docs/design/enemies.md and visual-identity-v0.4.md §4 / §8.3
 * (2026-12-05). Every scripted warning is at least 1.5 s. Bodies stay on the shipped meshes;
 * these rules are the skill behavior, not a mesh swap.
 */
export const BOSS_TELEGRAPH_MIN = 1.5;
/** Interrupted boss wind-up: stun and the ×2 punish window (enemies.md §3). */
export const BOSS_INTERRUPT_STUN = 2.5;
/**
 * A telegraph stays up this long before freeze or a car stun can cancel it.
 * The warning has to be readable at 2× speed while a screenshot blocks the test poll.
 */
export const TELEGRAPH_HOLD = 1;

export const HIGHWAY_BOSS = {
  holdZ: -8,
  arrive: 3,
  approach: 7,
  barrierInterval: 5,
  barrierWarning: 1.5,
  barrierDamage: 45,
  slamInterval: 7,
  slamWarning: 1.5,
  slamDamage: 60,
  /** Grunts closer to the wall than this get shoved by the slam. */
  slamReachZ: -5,
} as const;

export const ACID_BOSS = {
  phase2Hp: 0.5,
  holdZ: -9,
  arrive: 2,
  approach: 9,
  interval: 6,
  warning: 1.5,
  damage: 40,
  phase1Marks: 3,
  phase2Marks: 5,
  spitters: 4,
} as const;

export const IRON_BOSS = {
  phase2Hp: 0.5,
  holdZ: -9,
  arrive: 3,
  approach: 7,
  rockInterval: 5,
  rockWarning: 1.5,
  rockDamage: 80,
  /** Every other throw. Inside the 6–8 band. */
  summonRunners: 8,
  chargeInterval: 8,
  chargeWarning: 1.8,
  chargeDamage: 150,
  stun: 2.5,
} as const;

export const SKYRAKER_BOSS = {
  phase2Hp: 0.5,
  holdZ: -9,
  arrive: 3,
  approach: 8,
  diveInterval: 7,
  diveWarning: 1.5,
  diveDamage: 80,
  /** Short close: the dive strikes here and leaves. It does not camp on the wall. */
  diveStrikeZ: -4,
  dropInterval: 8,
  dropWarning: 1.5,
  bombers: 3,
} as const;

export const TWIN_BOSS = {
  phase2Hp: 0.5,
  holdZ: -9,
  arrive: 3,
  approach: 7,
  interval: 6,
  warning: 1.5,
  iceLanes: 3,
  iceDamage: 55,
  flameDamage: 90,
} as const;

export const MUTANT_BOSS = {
  phase2Hp: 0.65,
  phase3Hp: 0.3,
  /** Phase 2 shield push stops at −8.5. Phase 3 holds there between charges. */
  holdZ: [-10, -8.5, -8.5] as const,
  shieldZ: -8.5,
  approach: 6,
  acidInterval: 6,
  acidWarning: 1.5,
  acidDamage: 70,
  slamInterval: 6,
  slamWarning: 1.5,
  slamDamage: 50,
  bombers: 4,
  flyers: 5,
  chargeInterval: 6,
  chargeWarning: 1.5,
  chargeDamage: 180,
  stun: 2.5,
  runnerInterval: 3,
  runnerCount: 4,
  mixed: { walker: 3, runner: 3, spitter: 2 } as const,
} as const;

/** 1 then 2, so the first iron throw stays a single 80-damage rock. */
export function throwCount(cast: number): number {
  return 1 + (((cast % 2) + 2) % 2);
}

/** Summon on the 1st, 3rd, … throw (“每隔一次”). */
export function throwSummons(cast: number): boolean {
  return ((cast % 2) + 2) % 2 === 0;
}

export function bossPhaseFor(kind: BossKind, ratio: number): number {
  switch (kind) {
    case 'none':
    case 'highway':
      return 1;
    case 'acid':
      return ratio <= ACID_BOSS.phase2Hp ? 2 : 1;
    case 'iron':
      return ratio <= IRON_BOSS.phase2Hp ? 2 : 1;
    case 'skyraker':
      return ratio <= SKYRAKER_BOSS.phase2Hp ? 2 : 1;
    case 'twin':
      return ratio <= TWIN_BOSS.phase2Hp ? 2 : 1;
    case 'mutant':
      if (ratio <= MUTANT_BOSS.phase3Hp) {
        return 3;
      }
      return ratio <= MUTANT_BOSS.phase2Hp ? 2 : 1;
    default: {
      const unreachable: never = kind;
      return unreachable;
    }
  }
}

export function bossHoldZ(kind: BossKind, phase: number): number {
  switch (kind) {
    case 'none':
      return -10;
    case 'highway':
      return HIGHWAY_BOSS.holdZ;
    case 'acid':
      return ACID_BOSS.holdZ;
    case 'iron':
      return IRON_BOSS.holdZ;
    case 'skyraker':
      return SKYRAKER_BOSS.holdZ;
    case 'twin':
      return TWIN_BOSS.holdZ;
    case 'mutant':
      return MUTANT_BOSS.holdZ[phase - 1] ?? MUTANT_BOSS.holdZ[0];
    default: {
      const unreachable: never = kind;
      return unreachable;
    }
  }
}

export function bossApproach(kind: BossKind): number {
  switch (kind) {
    case 'none':
      return 1;
    case 'highway':
      return HIGHWAY_BOSS.approach;
    case 'acid':
      return ACID_BOSS.approach;
    case 'iron':
      return IRON_BOSS.approach;
    case 'skyraker':
      return SKYRAKER_BOSS.approach;
    case 'twin':
      return TWIN_BOSS.approach;
    case 'mutant':
      return MUTANT_BOSS.approach;
    default: {
      const unreachable: never = kind;
      return unreachable;
    }
  }
}

/** Ice-core 冰火共生体 is immune to freeze, so freeze cannot break the wind-up. */
export function bossFreezeBreaks(kind: BossKind, phase: number): boolean {
  return !(kind === 'twin' && phase <= 1);
}

/** 翼膜爆裂兽 is airborne: the armored car does not break its wind-up. */
export function bossStunBreaks(kind: BossKind): boolean {
  return kind !== 'skyraker';
}

export function bossWarningDurations(): readonly number[] {
  return [
    HIGHWAY_BOSS.barrierWarning,
    HIGHWAY_BOSS.slamWarning,
    ACID_BOSS.warning,
    IRON_BOSS.rockWarning,
    IRON_BOSS.chargeWarning,
    SKYRAKER_BOSS.diveWarning,
    SKYRAKER_BOSS.dropWarning,
    TWIN_BOSS.warning,
    MUTANT_BOSS.acidWarning,
    MUTANT_BOSS.slamWarning,
    MUTANT_BOSS.chargeWarning,
  ];
}
