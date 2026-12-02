import { BoxGeometry, CapsuleGeometry, Group, Mesh, MeshBasicMaterial, MeshLambertMaterial, PlaneGeometry, Vector3, type BufferGeometry, type Texture } from 'three';
import type { Element } from '../core/config';
import { HERO } from '../core/sim';
import { mergeParts, paletteMaterial, type GeometryCache } from './assets';
import { blobShadowTexture } from './batch';

/** The hero stands on the wall's central gun platform (GLB: platform top y = 0.36, z 0.28..1.08). */
export const HERO_Y = 0.36;
export const HERO_MODELS = ['assets/models/chr_soldier_a.glb', 'assets/models/wpn_rifle.glb'] as const;
/** Rifle tip in model space (wpn_rifle.glb bounds: x ≈ 0.33, y ≈ 0.6, z ≈ −1.16). */
const MUZZLE_LOCAL = new Vector3(0.33, 0.62, -1.16);
const HERO_SCALE = 1.15;
const UP = new Vector3(0, 1, 0);
/** About 12°, back to rest in 100 ms. Refreshing the timer never kicks past this. */
const RECOIL_TIME = 0.1;
const RECOIL_PITCH = (12 * Math.PI) / 180;
const GUN_PATHS = {
  rifle: 'assets/models/wpn_rifle.glb',
  mg: 'assets/models/wpn_gatling.glb',
  pulse: 'assets/models/wpn_rocket.glb',
} as const;
type GunTier = keyof typeof GUN_PATHS;

function tierFor(level: number): GunTier {
  if (level >= 5) {
    return 'pulse';
  }
  return level >= 3 ? 'mg' : 'rifle';
}

const ELEMENT_TINT: Record<Element, number> = {
  physical: 0xffffff,
  fire: 0xff6b35,
  ice: 0x4cc9f0,
  electric: 0x8a7cff,
};

function fallbackGeometry(): BufferGeometry {
  const body = new CapsuleGeometry(0.28, 0.9, 3, 8).translate(0, 0.73, 0);
  body.deleteAttribute('uv');
  const gun = new BoxGeometry(0.12, 0.12, 1.1).translate(0.33, 0.62, -0.6);
  gun.deleteAttribute('uv');
  return mergeParts([body, gun]);
}

/** 先锋官: one mesh that turns toward the gun heading and kicks back on every shot. */
export class HeroView {
  readonly group = new Group();
  private readonly mesh: Mesh;
  private readonly shadow: Mesh;
  private readonly muzzleTmp = new Vector3();
  private recoilT = 0;
  private yaw = 0;
  private tier: GunTier = 'rifle';
  private soldier: BufferGeometry | null = null;
  private readonly guns = new Map<GunTier, BufferGeometry>();
  private readonly brake: Mesh;
  private _glbLoaded = false;

  constructor() {
    this.mesh = new Mesh(fallbackGeometry(), new MeshLambertMaterial({ color: 0x2f6fd0, flatShading: true }));
    this.mesh.scale.setScalar(HERO_SCALE);
    const shadowMat = new MeshBasicMaterial({ map: blobShadowTexture(), transparent: true, depthWrite: false });
    this.shadow = new Mesh(new PlaneGeometry(1.2, 1.2).rotateX(-Math.PI / 2), shadowMat);
    this.shadow.position.set(HERO.x, HERO_Y + 0.01, HERO.z);
    this.brake = new Mesh(new BoxGeometry(0.12, 0.12, 0.18), new MeshLambertMaterial({ color: 0xc0c8d0, flatShading: true }));
    this.brake.position.set(0.33, 0.62, -1.22);
    this.brake.visible = false;
    this.mesh.add(this.brake);
    this.group.add(this.shadow, this.mesh);
  }

  get glbLoaded(): boolean {
    return this._glbLoaded;
  }

  async load(cache: GeometryCache, palette: Texture | null): Promise<boolean> {
    try {
      const [soldier, rifle, gatling, rocket] = await Promise.all([
        cache.get(HERO_MODELS[0]),
        cache.get(GUN_PATHS.rifle),
        cache.get(GUN_PATHS.mg),
        cache.get(GUN_PATHS.pulse),
      ]);
      this.soldier = soldier;
      this.guns.set('rifle', rifle);
      this.guns.set('mg', gatling);
      this.guns.set('pulse', rocket);
      this.mesh.geometry.dispose();
      (this.mesh.material as MeshLambertMaterial).dispose();
      this.mesh.geometry = mergeParts([soldier.clone(), rifle.clone()]);
      this.mesh.material = paletteMaterial(palette, 0x2f6fd0);
      this._glbLoaded = true;
      return true;
    } catch (err) {
      console.warn('[zombie-blaster] hero GLB unavailable, using fallback geometry:', err);
      return false;
    }
  }

  recoil(): void {
    this.recoilT = RECOIL_TIME;
  }

  /** Swaps the held gun once the affix stack crosses a tier. Safe before the GLBs load. */
  setGun(level: number, element: Element): void {
    const next = tierFor(level);
    const mat = this.mesh.material as MeshLambertMaterial;
    mat.color.setHex(level >= 5 ? ELEMENT_TINT[element] : 0xffffff);
    this.brake.visible = level >= 1 && level < 5;
    if (next === this.tier || !this.soldier) {
      this.tier = next;
      return;
    }
    const gun = this.guns.get(next);
    if (!gun) {
      return;
    }
    this.tier = next;
    const merged = mergeParts([this.soldier.clone(), gun.clone()]);
    this.mesh.geometry.dispose();
    this.mesh.geometry = merged;
  }

  /** `aimAngle`: 0 = up the field (−Z), positive toward +X. `idle` sways gently on the menu. */
  update(aimAngle: number, time: number, dt: number, idle: boolean): void {
    this.recoilT = Math.max(0, this.recoilT - dt);
    const target = idle ? Math.sin(time * 0.8) * 0.25 : -aimAngle;
    this.yaw += (target - this.yaw) * Math.min(1, dt * 22);
    const kick = this.recoilT / RECOIL_TIME;
    this.mesh.rotation.set(-RECOIL_PITCH * kick, this.yaw, 0);
    this.mesh.position.set(HERO.x, HERO_Y, HERO.z + kick * 0.06);
  }

  /** World position of the rifle tip, for the muzzle flash and the aim line. */
  muzzle(out: Vector3): Vector3 {
    this.muzzleTmp.copy(MUZZLE_LOCAL).multiplyScalar(HERO_SCALE).applyAxisAngle(UP, this.yaw);
    return out.copy(this.mesh.position).add(this.muzzleTmp);
  }
}
