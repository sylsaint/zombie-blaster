import { BoxGeometry, CapsuleGeometry, Group, Mesh, MeshBasicMaterial, MeshLambertMaterial, PlaneGeometry, Vector3, type BufferGeometry, type Texture } from 'three';
import type { Element } from '../core/config';
import { HERO } from '../core/sim';
import { paletteMaterial, type GeometryCache } from './assets';
import { blobShadowTexture } from './batch';
import { GUN_MESH, gunMeshForLevel, soldierGlb, soldierTier, type GunMesh, type SoldierTier } from './v05-meshes';

/** The hero stands on the wall's central gun platform (GLB: platform top y = 0.36, z 0.28..1.08). */
export const HERO_Y = 0.36;
/** v0.5 bodies plus the v3 guns the hero actually hangs. Loaded up front so a tier swap is instant. */
export const HERO_MODELS = [soldierGlb('a'), soldierGlb('b'), soldierGlb('c'), GUN_MESH.rifle, GUN_MESH.mg, GUN_MESH.pulse] as const;
/** Rifle tip in model space (wpn_rifle.glb bounds: x ≈ 0.33, y ≈ 0.6, z ≈ −1.16). */
const MUZZLE_LOCAL = new Vector3(0.33, 0.62, -1.16);
/**
 * Uniform scale for the body and the gun together. The v0.5 hand reach matches v3
 * (0.61 m toward −Z), so an offset-0 hang still meets the grip at this scale.
 */
const HERO_SCALE = 1.15;
const UP = new Vector3(0, 1, 0);
/** About 12°, back to rest in 100 ms. Refreshing the timer never kicks past this. */
const RECOIL_TIME = 0.1;
const RECOIL_PITCH = (12 * Math.PI) / 180;

const ELEMENT_TINT: Record<Element, number> = {
  physical: 0xffffff,
  fire: 0xff6b35,
  ice: 0x4cc9f0,
  electric: 0x8a7cff,
};

function fallbackBody(): BufferGeometry {
  const body = new CapsuleGeometry(0.28, 0.9, 3, 8).translate(0, 0.73, 0);
  body.deleteAttribute('uv');
  return body;
}

function fallbackGun(): BufferGeometry {
  const gun = new BoxGeometry(0.12, 0.12, 1.1).translate(0.33, 0.62, -0.6);
  gun.deleteAttribute('uv');
  return gun;
}

/**
 * 先锋官. The v0.5 body and the v3 gun are separate meshes at offset 0 (the gun is not
 * welded into the body). Both swap with the gun-affix level: body a/b/c at 0 / 1–2 / 3+,
 * gun rifle / gatling / rocket at 0–2 / 3–4 / 5+.
 */
export class HeroView {
  readonly group = new Group();
  private readonly pivot = new Group();
  private readonly body: Mesh;
  private readonly gun: Mesh;
  private readonly shadow: Mesh;
  private readonly muzzleTmp = new Vector3();
  private recoilT = 0;
  private yaw = 0;
  private gunTier: GunMesh = 'rifle';
  private bodyTier: SoldierTier = 'a';
  private readonly bodies = new Map<SoldierTier, BufferGeometry>();
  private readonly guns = new Map<GunMesh, BufferGeometry>();
  private readonly brake: Mesh;
  private _glbLoaded = false;

  constructor() {
    const mat = new MeshLambertMaterial({ color: 0x2f6fd0, flatShading: true });
    this.body = new Mesh(fallbackBody(), mat);
    this.gun = new Mesh(fallbackGun(), mat);
    this.pivot.scale.setScalar(HERO_SCALE);
    const shadowMat = new MeshBasicMaterial({ map: blobShadowTexture(), transparent: true, depthWrite: false });
    this.shadow = new Mesh(new PlaneGeometry(1.2, 1.2).rotateX(-Math.PI / 2), shadowMat);
    this.shadow.position.set(HERO.x, HERO_Y + 0.01, HERO.z);
    this.brake = new Mesh(new BoxGeometry(0.12, 0.12, 0.18), new MeshLambertMaterial({ color: 0xc0c8d0, flatShading: true }));
    this.brake.position.set(0.33, 0.62, -1.22);
    this.brake.visible = false;
    this.pivot.add(this.body, this.gun, this.brake);
    this.group.add(this.shadow, this.pivot);
  }

  get glbLoaded(): boolean {
    return this._glbLoaded;
  }

  async load(cache: GeometryCache, palette: Texture | null): Promise<boolean> {
    try {
      const [a, b, c, rifle, gatling, rocket] = await Promise.all([
        cache.get(soldierGlb('a')),
        cache.get(soldierGlb('b')),
        cache.get(soldierGlb('c')),
        cache.get(GUN_MESH.rifle),
        cache.get(GUN_MESH.mg),
        cache.get(GUN_MESH.pulse),
      ]);
      this.bodies.set('a', a);
      this.bodies.set('b', b);
      this.bodies.set('c', c);
      this.guns.set('rifle', rifle);
      this.guns.set('mg', gatling);
      this.guns.set('pulse', rocket);
      const oldMat = this.body.material as MeshLambertMaterial;
      this.body.geometry.dispose();
      this.gun.geometry.dispose();
      oldMat.dispose();
      const mat = paletteMaterial(palette, 0x2f6fd0);
      this.body.material = mat;
      this.gun.material = mat;
      this._glbLoaded = true;
      this.applyMeshes();
      return true;
    } catch (err) {
      console.warn('[zombie-blaster] hero GLB unavailable, using fallback geometry:', err);
      return false;
    }
  }

  recoil(): void {
    this.recoilT = RECOIL_TIME;
  }

  /** Swaps body and gun once the affix stack crosses a tier. Safe before the GLBs load. */
  setGun(level: number, element: Element): void {
    const mat = this.body.material as MeshLambertMaterial;
    mat.color.setHex(level >= 5 ? ELEMENT_TINT[element] : 0xffffff);
    this.brake.visible = level >= 1 && level < 5;
    const nextGun = gunMeshForLevel(level);
    const nextBody = soldierTier(level);
    if (nextGun === this.gunTier && nextBody === this.bodyTier) {
      return;
    }
    this.gunTier = nextGun;
    this.bodyTier = nextBody;
    if (this._glbLoaded) {
      this.applyMeshes();
    }
  }

  /** `aimAngle`: 0 = up the field (−Z), positive toward +X. `idle` sways gently on the menu. */
  update(aimAngle: number, time: number, dt: number, idle: boolean): void {
    this.recoilT = Math.max(0, this.recoilT - dt);
    const target = idle ? Math.sin(time * 0.8) * 0.25 : -aimAngle;
    this.yaw += (target - this.yaw) * Math.min(1, dt * 22);
    const kick = this.recoilT / RECOIL_TIME;
    this.pivot.rotation.set(-RECOIL_PITCH * kick, this.yaw, 0);
    this.pivot.position.set(HERO.x, HERO_Y, HERO.z + kick * 0.06);
  }

  /** World position of the rifle tip, for the muzzle flash and the aim line. */
  muzzle(out: Vector3): Vector3 {
    this.muzzleTmp.copy(MUZZLE_LOCAL).multiplyScalar(HERO_SCALE).applyAxisAngle(UP, this.yaw);
    return out.copy(this.pivot.position).add(this.muzzleTmp);
  }

  private applyMeshes(): void {
    const body = this.bodies.get(this.bodyTier);
    const gun = this.guns.get(this.gunTier);
    if (body) {
      this.body.geometry = body;
    }
    if (gun) {
      this.gun.geometry = gun;
    }
  }
}
