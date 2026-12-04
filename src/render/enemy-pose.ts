import { CORPSE_TIME, HIT_FLASH_TIME, SQUASH_TIME } from '../core/sim';
import type { Enemy } from '../core/entities';

/** Art v0.4: squash-and-stretch to scale (1.28, 0.72, 1.28). */
export const SQUASH = 0.28;
/** Hit flash drives instanceColor above white; 2.6 reads as a pure white flash on the palette. */
export const FLASH_BOOST = 2.6;

export interface EnemyPose {
  /** Extra position offsets in metres (y up, +z toward the wall). */
  dx: number;
  dy: number;
  dz: number;
  /** Positive tips the zombie backward (away from the wall). */
  pitch: number;
  roll: number;
  /** Per-axis scale multipliers (before the model scale). */
  sx: number;
  sy: number;
  /** 0..1 hit flash strength. */
  flash: number;
}

/**
 * Air meshes used to stand on their feet at the origin, so the whole instance was lifted.
 * The v0.5 flyer origin is the ground projection instead; EnemyView converts this hover
 * into a body height of about 1.6 m once that mesh is loaded.
 */
export const AIR_FEET_HOVER_Y = 1.6;

/**
 * Procedural pose of one zombie: walk bob/roll, the hit squash, electric jitter while paralysed,
 * a dead-still freeze, and the death flip (knocked up and back, then shrunk away).
 * Pure maths so the juice timings are unit-testable without WebGL.
 */
export function enemyPose(e: Enemy, time: number): EnemyPose {
  const pose: EnemyPose = { dx: 0, dy: 0, dz: 0, pitch: 0, roll: 0, sx: 1, sy: 1, flash: 0 };
  if (e.state === 'dying') {
    const t = Math.min(e.deathT / CORPSE_TIME, 1);
    pose.dy = 1.1 * t - 1.4 * t * t;
    pose.dz = -1.2 * t;
    pose.pitch = Math.PI * 0.55 * t;
    const shrink = Math.max(0, 1 - Math.max(0, t - 0.35) / 0.65);
    pose.sx = shrink;
    pose.sy = shrink;
    return pose;
  }
  if (e.spec.category === 'air') {
    pose.dy += AIR_FEET_HOVER_Y;
    pose.roll += Math.sin(time * 8 + e.phase) * 0.18;
  }
  pose.flash = Math.min(1, e.flashT / HIT_FLASH_TIME);
  const squash = Math.min(1, e.squashT / SQUASH_TIME);
  pose.sx = 1 + SQUASH * squash;
  pose.sy = 1 - SQUASH * squash;
  if (e.frozenT > 0) {
    return pose;
  }
  if (e.stunT > 0) {
    pose.dx = Math.sin(time * 90 + e.phase) * 0.05;
    return pose;
  }
  const stride = e.spec.elite ? 3.2 : e.attacking ? 9 : 6.5 * (e.spec.speed / 1.8) ** 0.5;
  const phase = time * stride + e.phase;
  if (e.attacking) {
    pose.pitch = -0.2 - Math.max(0, Math.sin(phase)) * 0.35;
  } else {
    pose.dy += Math.abs(Math.sin(phase)) * (e.spec.elite ? 0.06 : 0.05);
    pose.roll += Math.sin(phase) * (e.spec.elite ? 0.06 : 0.1);
    pose.pitch = e.spec.speed > 3 ? -0.22 : -0.05;
  }
  return pose;
}
