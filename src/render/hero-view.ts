import { BoxGeometry, CapsuleGeometry, Group, Mesh, MeshBasicMaterial, MeshLambertMaterial, PlaneGeometry, Vector3, type BufferGeometry, type Texture } from 'three';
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
const RECOIL_TIME = 0.08;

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
  private _glbLoaded = false;

  constructor() {
    this.mesh = new Mesh(fallbackGeometry(), new MeshLambertMaterial({ color: 0x2f6fd0, flatShading: true }));
    this.mesh.scale.setScalar(HERO_SCALE);
    const shadowMat = new MeshBasicMaterial({ map: blobShadowTexture(), transparent: true, depthWrite: false });
    this.shadow = new Mesh(new PlaneGeometry(1.2, 1.2).rotateX(-Math.PI / 2), shadowMat);
    this.shadow.position.set(HERO.x, HERO_Y + 0.01, HERO.z);
    this.group.add(this.shadow, this.mesh);
  }

  get glbLoaded(): boolean {
    return this._glbLoaded;
  }

  async load(cache: GeometryCache, palette: Texture | null): Promise<boolean> {
    try {
      const parts = await Promise.all(HERO_MODELS.map((p) => cache.get(p)));
      const merged = mergeParts(parts);
      this.mesh.geometry.dispose();
      (this.mesh.material as MeshLambertMaterial).dispose();
      this.mesh.geometry = merged;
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

  /** `aimAngle`: 0 = up the field (−Z), positive toward +X. `idle` sways gently on the menu. */
  update(aimAngle: number, time: number, dt: number, idle: boolean): void {
    this.recoilT = Math.max(0, this.recoilT - dt);
    const target = idle ? Math.sin(time * 0.8) * 0.25 : -aimAngle;
    this.yaw += (target - this.yaw) * Math.min(1, dt * 22);
    const kick = (this.recoilT / RECOIL_TIME) * 0.09;
    this.mesh.rotation.set(0, this.yaw, 0);
    this.mesh.position.set(HERO.x + Math.sin(this.yaw) * kick, HERO_Y, HERO.z + Math.cos(this.yaw) * kick);
  }

  /** World position of the rifle tip, for the muzzle flash and the aim line. */
  muzzle(out: Vector3): Vector3 {
    this.muzzleTmp.copy(MUZZLE_LOCAL).multiplyScalar(HERO_SCALE).applyAxisAngle(UP, this.yaw);
    return out.copy(this.mesh.position).add(this.muzzleTmp);
  }
}
