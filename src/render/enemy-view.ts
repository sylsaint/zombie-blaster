import {
  BoxGeometry,
  CapsuleGeometry,
  Color,
  IcosahedronGeometry,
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

interface Breed {
  model: EnemyModel;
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
const WING = new Color(0xc77dff);

function fallbackGeometry(height: number, radius: number): BufferGeometry {
  const g = new CapsuleGeometry(radius, height - radius * 2, 3, 8).translate(0, height / 2, 0);
  g.deleteAttribute('uv');
  return g;
}

/**
 * Zombies by model (walker / runner / brute) as instanced batches. Per-enemy looks (spitter acid
 * green, elite crimson, frozen ice blue, hit flash) are instanceColor only, so the number of draw
 * calls never depends on the number or state of enemies.
 */
export class EnemyView {
  private readonly breeds: Breed[];
  private readonly shadows: Batch;
  private readonly halos: Batch;
  private readonly ice: Batch;
  private readonly wings: Batch;
  private readonly weak: Batch;
  private readonly color = new Color();
  private readonly tint = new Color();
  private _glbLoaded = false;

  constructor() {
    const make = (model: EnemyModel, h: number, r: number, color: number, capacity: number): Breed => ({
      model,
      path: `assets/models/${model === 'brute' ? 'enm_elite_brute' : model === 'mutant' ? 'boss_mutant_beast' : model === 'iron' ? 'boss_iron_charger' : `enm_${model}`}.glb`,
      batch: new Batch(fallbackGeometry(h, r), new MeshLambertMaterial({ color, flatShading: true }), capacity),
      fallback: color,
    });
    this.breeds = [
      make('walker', 1.7, 0.34, 0x7fae5a, 360),
      make('runner', 1.6, 0.3, 0x9b5a7a, 220),
      make('brute', 2.3, 0.7, 0x5f7d4a, 64),
      make('mutant', 3.2, 1.1, 0x8f3438, 2),
      make('iron', 3.4, 1.05, 0x90b4d4, 2),
    ];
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
    return [this.shadows.mesh, ...this.breeds.map((b) => b.batch.mesh), this.halos.mesh, this.ice.mesh, this.wings.mesh, this.weak.mesh];
  }

  get glbLoaded(): boolean {
    return this._glbLoaded;
  }

  async load(cache: GeometryCache, palette: Texture | null): Promise<boolean> {
    try {
      const geometries = await Promise.all(this.breeds.map((b) => cache.get(b.path)));
      this.breeds.forEach((b, i) => {
        const geo = geometries[i];
        if (!geo) {
          return;
        }
        const mesh = b.batch.mesh;
        mesh.geometry.dispose();
        (mesh.material as MeshLambertMaterial).dispose();
        mesh.geometry = geo;
        mesh.material = paletteMaterial(palette, b.fallback);
      });
      this._glbLoaded = true;
      return true;
    } catch (err) {
      console.warn('[zombie-blaster] zombie GLB unavailable, using fallback geometry:', err);
      return false;
    }
  }

  update(enemies: readonly Enemy[], time: number, auras = true): void {
    for (const b of this.breeds) {
      b.batch.begin();
    }
    this.shadows.begin();
    this.halos.begin();
    this.ice.begin();
    this.wings.begin();
    this.weak.begin();
    for (const e of enemies) {
      const breed = this.breeds.find((b) => b.model === e.spec.model);
      if (!breed) {
        continue;
      }
      const pose = enemyPose(e, time);
      const s = e.spec.scale;
      const alive = e.state === 'alive';
      this.tint.setHex(e.spec.tint);
      if (alive && e.spec.role === 'bomber') {
        this.tint.copy(BOMB_A).lerp(BOMB_B, 0.5 + 0.5 * Math.sin(time * Math.PI * 8));
      } else if (alive && e.spec.boss === 'iron' && e.bossPhase >= 2) {
        this.tint.copy(RAGE);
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
      }
      const nudge = e.spec.boss === 'mutant' ? 0.35 : 0;
      breed.batch.push(e.x + pose.dx, pose.dy, e.z + nudge + pose.dz, Math.PI, pose.pitch, pose.roll, s * pose.sx, s * pose.sy, s * pose.sx, this.color);
      if (alive && e.spec.boss !== 'none') {
        const hot = e.vulnerableT > 0 || e.flashT > 0;
        this.weak.push(e.x, 1.55 * s, e.z + nudge + 0.7, 0, time * 2, 0, hot ? 1.35 : 1, hot ? 1.35 : 1, hot ? 1.35 : 1, GOLD);
      }
      const air = e.spec.category === 'air' ? 0.6 : 1;
      const shadowScale = e.spec.radius * 2.6 * air * Math.min(pose.sx, 1);
      this.shadows.push(e.x, 0.011, e.z, 0, 0, 0, shadowScale, 1, shadowScale);
      if (alive && e.spec.category === 'air') {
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
    for (const b of this.breeds) {
      b.batch.end();
    }
    this.shadows.end();
    this.halos.end();
    this.ice.end();
    this.wings.end();
    this.weak.end();
  }
}
