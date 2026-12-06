import { AIR_FEET_HOVER_Y } from './enemy-pose';
import type { EnemyModel } from '../core/enemies';

/** Vite serves `public/` at the site root, so this is `public/assets/models/v05/`. */
export const V05_MODEL_DIR = 'assets/models/v05/';
/** Shipped v3 meshes. Left in place as the rollback copies. */
export const V3_MODEL_DIR = 'assets/models/';

export const SOLDIER_TIERS = ['a', 'b', 'c'] as const;
export type SoldierTier = (typeof SOLDIER_TIERS)[number];

/**
 * Gun-affix stacks pick the body: 0 patrol, 1–2 tactical, 3+ heavy.
 * The mesh names stay `chr_soldier_a/b/c` so they still match the old slots.
 */
export function soldierTier(gunLevel: number): SoldierTier {
  if (gunLevel >= 3) {
    return 'c';
  }
  return gunLevel >= 1 ? 'b' : 'a';
}

export function soldierGlb(tier: SoldierTier): string {
  return `${V05_MODEL_DIR}chr_soldier_${tier}.glb`;
}

export const GUN_MESH = {
  rifle: `${V3_MODEL_DIR}wpn_rifle.glb`,
  mg: `${V3_MODEL_DIR}wpn_gatling.glb`,
  pulse: `${V3_MODEL_DIR}wpn_rocket.glb`,
} as const;
export type GunMesh = keyof typeof GUN_MESH;

/**
 * The live gun silhouette. Rifle through two stacks, gatling at three, rocket at five.
 * Pistol and shotgun stay on disk; the muzzle flash is still calibrated to these three.
 */
export function gunMeshForLevel(level: number): GunMesh {
  if (level >= 5) {
    return 'pulse';
  }
  return level >= 3 ? 'mg' : 'rifle';
}

export const GRUNT_MESHES = ['walker', 'runner', 'spitter', 'armored', 'flyer', 'bomber', 'ice', 'fire'] as const;
export type GruntMesh = (typeof GRUNT_MESHES)[number];

const GRUNT_IDS = new Set<string>(GRUNT_MESHES);

/** `flame` is the data id; the mesh file is `enm_fire`. Elites and bosses are not grunts. */
export function gruntMeshForEnemy(enemyId: string): GruntMesh | null {
  if (enemyId === 'flame') {
    return 'fire';
  }
  return GRUNT_IDS.has(enemyId) ? (enemyId as GruntMesh) : null;
}

export function gruntGlb(id: GruntMesh, lod: 'high' | 'lod1'): string {
  return `${V05_MODEL_DIR}enm_${id}${lod === 'lod1' ? '_lod1' : ''}.glb`;
}

export type LegacyEnemyModel = 'brute' | 'mutant' | 'iron';

export function legacyEnemyGlb(model: LegacyEnemyModel): string {
  if (model === 'brute') {
    return `${V3_MODEL_DIR}enm_elite_brute.glb`;
  }
  return model === 'mutant' ? `${V3_MODEL_DIR}boss_mutant_beast.glb` : `${V3_MODEL_DIR}boss_iron_charger.glb`;
}

export type EnemyVisual = { kind: 'grunt'; id: GruntMesh } | { kind: 'legacy'; model: LegacyEnemyModel };

/**
 * Eight grunt ids (plus `flame`) use their own v0.5 mesh. Elites and campaign bosses
 * stay on the shipped v3 meshes until the thickened art pass replaces them. A stray
 * walker or runner id still lands on the matching v0.5 grunt so it is not drawn as an elite.
 */
export function resolveEnemyVisual(enemyId: string, model: EnemyModel): EnemyVisual {
  const grunt = gruntMeshForEnemy(enemyId);
  if (grunt) {
    return { kind: 'grunt', id: grunt };
  }
  if (model === 'walker') {
    return { kind: 'grunt', id: 'walker' };
  }
  if (model === 'runner') {
    return { kind: 'grunt', id: 'runner' };
  }
  return { kind: 'legacy', model };
}

/** Play camera (PLAY_RIG.position). Grunt LOD is ranked against this fixed point. */
export const GRUNT_LOD_CAMERA = { x: 0, y: 15.8, z: 10.2 } as const;
/**
 * Past this distance from the play camera a grunt uses LOD1.
 * About z = −13 on the lane centre: the spawn line is LOD1, the wall approach is high.
 */
export const GRUNT_LOD_DISTANCE = 28;
/** Asset list: the nearest ~100 grunts stay on the high mesh when a crowd is larger than that. */
export const GRUNT_HIGH_LOD_COUNT = 100;
/** Infinite mode keeps the ?v=70 near/far split through this many living grunts (AC-INF-12). */
export const GRUNT_LOD_MID_COUNT = 72;
/** Above this, only the locked target and the nearest ~48 grunts stay on the high mesh. */
export const GRUNT_LOD_DENSE_COUNT = 108;
export const GRUNT_LOD_DENSE_NEAR = 48;
/** Non-focus hit flash samples every other frame above this many living grunts. Campaign included. */
export const GRUNT_FLASH_CROWD = 36;

export function gruntCameraDistance(x: number, z: number): number {
  const dx = x - GRUNT_LOD_CAMERA.x;
  const dy = GRUNT_LOD_CAMERA.y;
  const dz = z - GRUNT_LOD_CAMERA.z;
  return Math.hypot(dx, dy, dz);
}

export interface LodCandidate {
  id: number;
  x: number;
  z: number;
}

export interface GruntLodOptions {
  /** Living on-screen grunts. Defaults to the candidate count. */
  onScreen?: number;
  /** The 73–108 and 109–144 tiers apply only in infinite mode. */
  infinite?: boolean;
  /** Aim-locked grunt. Stays on the high mesh in the crowded tiers. -1 means none. */
  lockedId?: number;
}

function rankLod(candidates: readonly LodCandidate[]): { id: number; distance: number }[] {
  const ranked = candidates.map((c) => ({ id: c.id, distance: gruntCameraDistance(c.x, c.z) }));
  ranked.sort((a, b) => a.distance - b.distance || a.id - b.id);
  return ranked;
}

/** ?v=70 rule: the nearest `GRUNT_HIGH_LOD_COUNT` grunts that are still inside `GRUNT_LOD_DISTANCE`. */
function highLodIdsNear(candidates: readonly LodCandidate[]): Set<number> {
  const high = new Set<number>();
  for (const row of rankLod(candidates)) {
    if (high.size >= GRUNT_HIGH_LOD_COUNT || row.distance > GRUNT_LOD_DISTANCE) {
      break;
    }
    high.add(row.id);
  }
  return high;
}

function hasCandidate(candidates: readonly LodCandidate[], id: number): boolean {
  if (id < 0) {
    return false;
  }
  for (const c of candidates) {
    if (c.id === id) {
      return true;
    }
  }
  return false;
}

/**
 * High-mesh ids.
 * Campaign, and infinite crowds of ≤ 72, use the ?v=70 near/far split.
 * Infinite 73–108 keeps that near set and also the locked target.
 * Infinite 109+ keeps the locked target and the nearest ~48, everyone else on LOD1.
 */
export function highLodIds(candidates: readonly LodCandidate[], options: GruntLodOptions = {}): Set<number> {
  const onScreen = options.onScreen ?? candidates.length;
  const infinite = options.infinite === true;
  const lockedId = options.lockedId ?? -1;
  if (!infinite || onScreen <= GRUNT_LOD_MID_COUNT) {
    return highLodIdsNear(candidates);
  }
  if (onScreen <= GRUNT_LOD_DENSE_COUNT) {
    const high = highLodIdsNear(candidates);
    if (hasCandidate(candidates, lockedId)) {
      high.add(lockedId);
    }
    return high;
  }
  const high = new Set<number>();
  const ranked = rankLod(candidates);
  const nearCount = Math.min(GRUNT_LOD_DENSE_NEAR, ranked.length);
  for (let i = 0; i < nearCount; i++) {
    const id = ranked[i]?.id;
    if (id !== undefined) {
      high.add(id);
    }
  }
  if (hasCandidate(candidates, lockedId)) {
    high.add(lockedId);
  }
  return high;
}

/**
 * Frames between non-focus grunt hit flashes.
 * Infinite mode samples every 2 frames above 72 living grunts and every 3 above 108.
 * The ?v=70 every-other-frame rule above 36 still applies, including campaign.
 */
export function gruntFlashStride(living: number, infinite: boolean): number {
  if (infinite && living > GRUNT_LOD_DENSE_COUNT) {
    return 3;
  }
  if ((infinite && living > GRUNT_LOD_MID_COUNT) || living > GRUNT_FLASH_CROWD) {
    return 2;
  }
  return 1;
}

/**
 * Flyer torso height in the mesh. The origin is the ground-projection point;
 * non-wing vertices sit in the 0.9–1.2 m band (median about 1.10 m).
 */
export const FLYER_BODY_LOCAL_Y = 1.1;
/** World height the torso should read at, matching the old “hover at 1.6 m” brief for the body. */
export const FLYER_BODY_WORLD_Y = 1.6;

/**
 * Instance origin Y for a v0.5 flyer. `enemyPose` still adds `AIR_FEET_HOVER_Y` because the
 * old air mesh had its feet on the origin; this subtracts that and places the origin so the
 * torso (scaled about the projection point) sits on `FLYER_BODY_WORLD_Y`. Death and bob stay
 * as deltas on that rest height, and the ground disc is drawn separately at y = 0.
 */
export function flyerInstanceY(poseDy: number, dying: boolean, scaleY: number): number {
  const rest = FLYER_BODY_WORLD_Y - FLYER_BODY_LOCAL_Y * scaleY;
  const extra = dying ? poseDy : poseDy - AIR_FEET_HOVER_Y;
  return rest + extra;
}
