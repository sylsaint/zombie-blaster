import {
  BoxGeometry,
  CapsuleGeometry,
  Color,
  IcosahedronGeometry,
  Matrix4,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  RingGeometry,
  type BufferGeometry,
  type Object3D,
  type Texture,
} from 'three';
import type { EnemyModel } from '../core/enemies';
import type { Enemy } from '../core/entities';
import { paletteMaterial, type GeometryCache } from './assets';
import { Batch, blobShadowTexture, glowMaterial } from './batch';
import { enemyPose, FLASH_BOOST } from './enemy-pose';
import { PALETTE } from './palette';
import {
  flyerInstanceY,
  gruntFlashStride,
  gruntGlb,
  GRUNT_MESHES,
  highLodIds,
  legacyEnemyGlb,
  resolveEnemyVisual,
  type GruntMesh,
  type LegacyEnemyModel,
} from './v05-meshes';

interface GruntBreed {
  id: GruntMesh;
  high: Batch;
  lod1: Batch;
  fallback: number;
}

interface LegacyBreed {
  model: LegacyEnemyModel;
  path: string;
  batch: Batch;
  fallback: number;
}

/** Head height above the feet at scale 1, for HP bars and floating numbers. */
export const MODEL_HEIGHT: Record<EnemyModel, number> = { walker: 1.75, runner: 1.65, brute: 2.3, mutant: 4.2, iron: 3.5 };

const FROZEN = new Color(PALETTE.frozenTint);
const SHOCKED = new Color(0xc9b8ff);
const SLOWED = new Color(0xbdf3ff);
const DEAD = new Color(0.75, 0.7, 0.7);
const HALO = new Color(PALETTE.halo);
const SHIELD = new Color(0x7ce8ff);
const ICE = new Color(0x9fe9ff);
const WHITE = new Color(1, 1, 1);
const GOLD = new Color(PALETTE.fireGold);
const BOMB_A = new Color(0xff4d4d);
const BOMB_B = new Color(0xffd166);
const RAGE = new Color(0xff5a5a);
const TWIN_ICE = new Color(0x7ce8ff);
const TWIN_FIRE = new Color(0xff6b35);
const WING = new Color(0xc77dff);

/**
 * One breed can fill the infinite living cap plus corpses on a single LOD batch.
 * Capacity is instances, not a new material, so the draw-call budget stays one batch per mesh.
 */
const GRUNT_BATCH = 360;

const GRUNT_SHAPE: Record<GruntMesh, { h: number; r: number; color: number; capacity: number }> = {
  walker: { h: 1.7, r: 0.34, color: 0x7fae5a, capacity: GRUNT_BATCH },
  runner: { h: 1.55, r: 0.28, color: 0x9b5a7a, capacity: GRUNT_BATCH },
  spitter: { h: 1.5, r: 0.36, color: 0x9ef01a, capacity: GRUNT_BATCH },
  armored: { h: 1.45, r: 0.45, color: 0xb8c8d8, capacity: GRUNT_BATCH },
  flyer: { h: 1.2, r: 0.3, color: 0xc77dff, capacity: GRUNT_BATCH },
  bomber: { h: 1.55, r: 0.36, color: 0xff4d4d, capacity: GRUNT_BATCH },
  ice: { h: 1.64, r: 0.34, color: 0x7ce8ff, capacity: GRUNT_BATCH },
  fire: { h: 1.7, r: 0.34, color: 0xff7a45, capacity: GRUNT_BATCH },
};

function fallbackGeometry(height: number, radius: number): BufferGeometry {
  const g = new CapsuleGeometry(radius, height - radius * 2, 3, 8).translate(0, height / 2, 0);
  g.deleteAttribute('uv');
  return g;
}

function makeBatch(height: number, radius: number, color: number, capacity: number): Batch {
  return new Batch(fallbackGeometry(height, radius), new MeshLambertMaterial({ color, flatShading: true }), capacity);
}

/**
 * One instanced batch per grunt mesh and per LOD, plus the v3 elite and boss meshes.
 * Empty batches stay hidden, so a quiet wave does not pay a draw for every type.
 * v0.5 glbs have no VAT (`TEXCOORD_1`); walk, hit and death stay on `enemyPose`.
 */
export class EnemyView {
  private readonly grunts: GruntBreed[];
  private readonly legacy: LegacyBreed[];
  private readonly byKey = new Map<string, Batch>();
  private readonly shadows: Batch;
  private readonly halos: Batch;
  private readonly ice: Batch;
  private readonly wings: Batch;
  private readonly weak: Batch;
  private readonly color = new Color();
  private readonly tint = new Color();
  private readonly scratch = new Matrix4();
  private _glbLoaded = false;

  constructor() {
    this.grunts = GRUNT_MESHES.map((id) => {
      const shape = GRUNT_SHAPE[id];
      const high = makeBatch(shape.h, shape.r, shape.color, shape.capacity);
      const lod1 = makeBatch(shape.h, shape.r, shape.color, shape.capacity);
      this.byKey.set(`${id}:high`, high);
      this.byKey.set(`${id}:lod1`, lod1);
      return { id, high, lod1, fallback: shape.color };
    });
    const legacyShape: Record<LegacyEnemyModel, { h: number; r: number; color: number; capacity: number }> = {
      brute: { h: 2.3, r: 0.7, color: 0x5f7d4a, capacity: 64 },
      mutant: { h: 3.2, r: 1.1, color: 0x8f3438, capacity: 2 },
      iron: { h: 3.4, r: 1.05, color: 0x90b4d4, capacity: 2 },
    };
    this.legacy = (['brute', 'mutant', 'iron'] as const).map((model) => {
      const shape = legacyShape[model];
      const batch = makeBatch(shape.h, shape.r, shape.color, shape.capacity);
      this.byKey.set(model, batch);
      return { model, path: legacyEnemyGlb(model), batch, fallback: shape.color };
    });
    const shadowMat = new MeshBasicMaterial({ map: blobShadowTexture(), transparent: true, depthWrite: false });
    this.shadows = new Batch(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2), shadowMat, 488);
    this.shadows.mesh.renderOrder = -1;
    this.halos = new Batch(new RingGeometry(0.78, 1, 6, 1).rotateX(-Math.PI / 2), glowMaterial(0.85), 12);
    const iceMat = new MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false, flatShading: true });
    this.ice = new Batch(new BoxGeometry(1, 1, 1).translate(0, 0.5, 0), iceMat, 120);
    this.wings = new Batch(new BoxGeometry(0.7, 0.08, 0.28), glowMaterial(0.7), 160);
    this.weak = new Batch(new IcosahedronGeometry(0.28, 0), glowMaterial(1), 4);
  }

  get objects(): Object3D[] {
    const bodies = this.grunts.flatMap((g) => [g.high.mesh, g.lod1.mesh]);
    return [this.shadows.mesh, ...bodies, ...this.legacy.map((b) => b.batch.mesh), this.halos.mesh, this.ice.mesh, this.wings.mesh, this.weak.mesh];
  }

  get glbLoaded(): boolean {
    return this._glbLoaded;
  }

  /** First-instance origin Y and count for one batch key (`walker:high`, `brute`, …). */
  placement(key: string): { count: number; originY: number } | null {
    const batch = this.byKey.get(key);
    if (!batch || batch.count === 0) {
      return null;
    }
    batch.mesh.getMatrixAt(0, this.scratch);
    return { count: batch.count, originY: this.scratch.elements[13] ?? 0 };
  }

  async load(cache: GeometryCache, palette: Texture | null): Promise<boolean> {
    try {
      const gruntGeos = await Promise.all(
        this.grunts.flatMap((g) => [cache.get(gruntGlb(g.id, 'high')), cache.get(gruntGlb(g.id, 'lod1'))]),
      );
      const legacyGeos = await Promise.all(this.legacy.map((b) => cache.get(b.path)));
      this.grunts.forEach((g, i) => {
        const high = gruntGeos[i * 2];
        const lod1 = gruntGeos[i * 2 + 1];
        if (high) {
          this.swap(g.high, high, palette, g.fallback);
        }
        if (lod1) {
          this.swap(g.lod1, lod1, palette, g.fallback);
        }
      });
      this.legacy.forEach((b, i) => {
        const geo = legacyGeos[i];
        if (geo) {
          this.swap(b.batch, geo, palette, b.fallback);
        }
      });
      this._glbLoaded = true;
      return true;
    } catch (err) {
      console.warn('[zombie-blaster] zombie GLB unavailable, using fallback geometry:', err);
      return false;
    }
  }

  update(
    enemies: readonly Enemy[],
    time: number,
    auras = true,
    lod: { infinite?: boolean; lockedId?: number } = {},
  ): void {
    for (const g of this.grunts) {
      g.high.begin();
      g.lod1.begin();
    }
    for (const b of this.legacy) {
      b.batch.begin();
    }
    this.shadows.begin();
    this.halos.begin();
    this.ice.begin();
    this.wings.begin();
    this.weak.begin();

    let gruntCount = 0;
    let focusId = -1;
    let focusZ = -Infinity;
    for (const e of enemies) {
      if (e.state === 'alive' && e.spec.boss === 'none' && !e.spec.elite) {
        gruntCount++;
        if (e.z > focusZ) {
          focusZ = e.z;
          focusId = e.id;
        }
      }
    }
    const infinite = lod.infinite === true;
    // Above 36 living grunts, non-focus flashes sample every other frame (?v=70, campaign included).
    // Infinite mode samples every 3 frames once the crowd passes 108.
    const stride = gruntFlashStride(gruntCount, infinite);
    const dimFlash = stride > 1 && Math.floor(time * 60) % stride !== 0;
    const gruntRows: { enemy: Enemy; id: GruntMesh }[] = [];
    const legacyRows: { enemy: Enemy; model: LegacyEnemyModel }[] = [];
    for (const e of enemies) {
      const visual = resolveEnemyVisual(e.spec.id, e.spec.model);
      if (visual.kind === 'grunt') {
        gruntRows.push({ enemy: e, id: visual.id });
      } else {
        legacyRows.push({ enemy: e, model: visual.model });
      }
    }
    const high = highLodIds(
      gruntRows.map((row) => ({ id: row.enemy.id, x: row.enemy.x, z: row.enemy.z })),
      { onScreen: gruntCount, infinite, lockedId: lod.lockedId ?? -1 },
    );

    for (const row of gruntRows) {
      const breed = this.grunts.find((g) => g.id === row.id);
      if (!breed) {
        continue;
      }
      const batch = high.has(row.enemy.id) ? breed.high : breed.lod1;
      const dim = dimFlash && row.enemy.id !== focusId && row.enemy.spec.boss === 'none' && !row.enemy.spec.elite;
      this.pushEnemy(row.enemy, batch, time, auras, dim);
    }
    for (const row of legacyRows) {
      const breed = this.legacy.find((b) => b.model === row.model);
      if (!breed) {
        continue;
      }
      const dim = dimFlash && row.enemy.id !== focusId && row.enemy.spec.boss === 'none' && !row.enemy.spec.elite;
      this.pushEnemy(row.enemy, breed.batch, time, auras, dim);
    }

    for (const g of this.grunts) {
      g.high.end();
      g.lod1.end();
    }
    for (const b of this.legacy) {
      b.batch.end();
    }
    this.shadows.end();
    this.halos.end();
    this.ice.end();
    this.wings.end();
    this.weak.end();
  }

  private swap(batch: Batch, geometry: BufferGeometry, palette: Texture | null, fallback: number): void {
    const mesh = batch.mesh;
    mesh.geometry.dispose();
    (mesh.material as MeshLambertMaterial).dispose();
    mesh.geometry = geometry;
    mesh.material = paletteMaterial(palette, fallback);
  }

  private pushEnemy(e: Enemy, batch: Batch, time: number, auras: boolean, dimFlash = false): void {
    const pose = enemyPose(e, time);
    if (dimFlash) {
      pose.flash = 0;
    }
    const s = e.spec.scale;
    const alive = e.state === 'alive';
    const visual = resolveEnemyVisual(e.spec.id, e.spec.model);
    const authored = visual.kind === 'grunt';
    this.tint.setHex(authored ? 0xffffff : e.spec.tint);
    if (alive && e.spec.role === 'bomber') {
      this.tint.copy(BOMB_A).lerp(BOMB_B, 0.5 + 0.5 * Math.sin(time * Math.PI * 8));
    } else if (alive && e.spec.boss === 'iron' && e.bossPhase >= 2) {
      this.tint.copy(RAGE);
    } else if (alive && e.spec.boss === 'twin') {
      this.tint.lerp(e.bossPhase >= 2 ? TWIN_FIRE : TWIN_ICE, 0.45);
    }
    if (!alive) {
      this.color.copy(DEAD).multiply(this.tint);
    } else {
      this.color.copy(this.tint);
      if (e.frozenT > 0) {
        this.color.multiply(FROZEN);
      } else if (e.stunT > 0 && Math.sin(time * 40) > 0) {
        this.color.multiply(SHOCKED);
      } else if (e.slowT > 0) {
        this.color.multiply(SLOWED);
      }
      if (e.vulnerableT > 0) {
        this.color.lerp(GOLD, 0.55 + 0.45 * Math.sin(time * 18));
      }
      if (pose.flash > 0) {
        this.color.lerp(WHITE, pose.flash).multiplyScalar(1 + (FLASH_BOOST - 1) * pose.flash);
      }
      if (e.tintHex >= 0) {
        this.tint.setHex(e.tintHex);
        this.color.lerp(this.tint, 0.55);
      }
    }
    const nudge = e.spec.boss === 'mutant' ? 0.35 : 0;
    const scaleY = s * pose.sy;
    const flyerMesh = this._glbLoaded && visual.kind === 'grunt' && visual.id === 'flyer';
    const y = flyerMesh ? flyerInstanceY(pose.dy, e.state === 'dying', scaleY) : pose.dy;
    batch.push(e.x + pose.dx, y, e.z + nudge + pose.dz, Math.PI, pose.pitch, pose.roll, s * pose.sx, scaleY, s * pose.sx, this.color);
    if (alive && e.spec.boss !== 'none') {
      const hot = e.vulnerableT > 0 || e.flashT > 0;
      this.weak.push(e.x, 1.55 * s, e.z + nudge + 0.7, 0, time * 2, 0, hot ? 1.35 : 1, hot ? 1.35 : 1, hot ? 1.35 : 1, GOLD);
    }
    const air = e.spec.category === 'air' ? 0.6 : 1;
    const shadowScale = e.spec.radius * 2.6 * air * Math.min(pose.sx, 1);
    this.shadows.push(e.x, 0.011, e.z, 0, 0, 0, shadowScale, 1, shadowScale);
    if (alive && e.spec.category === 'air' && !flyerMesh) {
      const flap = Math.sin(time * 14 + e.phase);
      this.wings.push(e.x - 0.45, pose.dy + 1.15 * s, e.z, 0, 0, flap * 0.6, 1, 1, 1, WING);
      this.wings.push(e.x + 0.45, pose.dy + 1.15 * s, e.z, 0, 0, -flap * 0.6, 1, 1, 1, WING);
    }
    if (auras && alive && e.spec.elite) {
      const r = e.spec.radius * 1.35;
      this.halos.push(e.x, 0.05, e.z, time * 1.6, 0, 0, r, 1, r, HALO);
    }
    if (auras && alive && e.shield) {
      const r = e.spec.radius * 1.8;
      this.halos.push(e.x, 0.08, e.z, -time * 1.2, 0, 0, r, 1, r, SHIELD);
    }
    if (alive && e.frozenT > 0) {
      const w = e.spec.radius * 2.1;
      this.ice.push(e.x, 0, e.z, e.phase, 0, 0, w, 0.55 * s, w, ICE);
    }
  }
}
