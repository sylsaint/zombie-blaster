import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CapsuleGeometry,
  DynamicDrawUsage,
  Euler,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  Quaternion,
  Vector3,
  type Texture,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { formationOffsets, SQUAD, type Offset2 } from '../core/squad';
import { allWeapons } from '../core/weapons';
import { mergeParts, paletteMaterial, type GeometryCache } from './assets';
import { PALETTE } from './palette';

export interface SquadPose {
  x: number;
  count: number;
  /** True while the squad marches forward (playing); false gives an idle sway (menu). */
  marching: boolean;
  /** Lateral velocity in m/s, used to lean into a drag. */
  lateralVelocity: number;
  weaponTier: number;
}

function fallbackSoldierGeometry(): BufferGeometry {
  const body = new CapsuleGeometry(0.28, 0.55, 4, 8).translate(0, 0.56, 0);
  const head = new BoxGeometry(0.56, 0.5, 0.52).translate(0, 1.3, 0);
  const gun = new BoxGeometry(0.1, 0.12, 0.5).translate(0.3, 0.6, -0.4);
  const parts = [body, head, gun].map((g) => (g.index ? g.toNonIndexed() : g));
  for (const g of parts) {
    g.deleteAttribute('uv');
  }
  const merged = mergeGeometries(parts, false);
  if (!merged) {
    throw new Error('fallback soldier merge failed');
  }
  return merged;
}

export function blobShadowTexture(): CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(20, 22, 30, 0.5)');
    g.addColorStop(0.6, 'rgba(20, 22, 30, 0.26)');
    g.addColorStop(1, 'rgba(20, 22, 30, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  return new CanvasTexture(canvas);
}

/**
 * The visible squad: one InstancedMesh of merged soldier+weapon geometry plus one InstancedMesh of
 * blob shadows. Every weapon tier's look is pre-merged; a weapon upgrade swaps the geometry of the
 * same InstancedMesh, so the draw-call count never changes. Animation is pure instance-matrix work
 * on the CPU (bob, roll, lean, recoil); no skinning and no custom shaders.
 */
export class SquadView {
  readonly soldiers: InstancedMesh;
  readonly shadows: InstancedMesh;
  private readonly looks: (BufferGeometry | null)[] = [];
  private tier = 0;
  private targets: Offset2[] = [];
  private readonly current: Offset2[] = [];
  private targetsFor = -1;
  private readonly matrix = new Matrix4();
  private readonly position = new Vector3();
  private readonly quaternion = new Quaternion();
  private readonly euler = new Euler(0, 0, 0, 'YXZ');
  private readonly scale = new Vector3(1, 1, 1);
  private lean = 0;
  /** 0 = facing down-road (−Z), 1 = turned round to face the camera for the menu line-up. */
  private turn = 1;
  private pulseT = 1;
  private recoilT = 1;
  private _glbLoaded = false;

  constructor() {
    const material = new MeshLambertMaterial({ color: PALETTE.blue, flatShading: true });
    this.soldiers = new InstancedMesh(fallbackSoldierGeometry(), material, SQUAD.visibleCap);
    this.soldiers.instanceMatrix.setUsage(DynamicDrawUsage);
    this.soldiers.frustumCulled = false;
    this.soldiers.count = 0;

    const shadowGeo = new PlaneGeometry(1.1, 1.1).rotateX(-Math.PI / 2);
    const shadowMat = new MeshBasicMaterial({ map: blobShadowTexture(), transparent: true, depthWrite: false });
    this.shadows = new InstancedMesh(shadowGeo, shadowMat, SQUAD.visibleCap);
    this.shadows.instanceMatrix.setUsage(DynamicDrawUsage);
    this.shadows.frustumCulled = false;
    this.shadows.renderOrder = -1;
    this.shadows.count = 0;
  }

  get glbLoaded(): boolean {
    return this._glbLoaded;
  }

  /** Index (0-based) of the weapon tier currently worn. */
  get wornTier(): number {
    return this.tier;
  }

  /**
   * Loads every weapon tier's body + gun and merges each pair. Resolves false (keeping the
   * placeholder) if any part fails to load.
   */
  async loadLooks(cache: GeometryCache, palette: Texture | null): Promise<boolean> {
    try {
      const weapons = allWeapons();
      const merged = await Promise.all(
        weapons.map(async (w) => mergeParts(await Promise.all([cache.get(w.bodyMesh), cache.get(w.weaponMesh)]))),
      );
      this.looks.splice(0, this.looks.length, ...merged);
      const old = this.soldiers.material as MeshLambertMaterial;
      this.soldiers.material = paletteMaterial(palette, PALETTE.blue);
      old.dispose();
      this._glbLoaded = true;
      this.applyTier(this.tier, true);
      return true;
    } catch (err) {
      console.warn('[zombie-blaster] soldier GLB unavailable, using fallback geometry:', err);
      return false;
    }
  }

  /** Squad-wide scale pop when a gate fires (feel.md: 1.2 → 1.0 in 0.2 s). */
  pulse(): void {
    this.pulseT = 0;
  }

  recoil(): void {
    this.recoilT = 0;
  }

  private applyTier(tierIndex: number, force = false): void {
    if (tierIndex === this.tier && !force) {
      return;
    }
    this.tier = tierIndex;
    const geo = this.looks[tierIndex];
    if (geo) {
      this.soldiers.geometry = geo;
    }
  }

  update(time: number, dt: number, pose: SquadPose): void {
    this.applyTier(Math.max(0, pose.weaponTier - 1));
    if (this.targetsFor !== pose.count) {
      this.targets = formationOffsets(pose.count);
      this.targetsFor = pose.count;
      while (this.current.length < this.targets.length) {
        this.current.push({ x: 0, z: 0 });
      }
      this.current.length = this.targets.length;
    }
    const n = this.targets.length;
    this.soldiers.count = n;
    this.shadows.count = n;

    // Formation changes tween over ~0.25 s.
    const follow = Math.min(1, dt * 12);
    for (let i = 0; i < n; i++) {
      const c = this.current[i];
      const t = this.targets[i];
      if (c && t) {
        c.x += (t.x - c.x) * follow;
        c.z += (t.z - c.z) * follow;
      }
    }

    const targetLean = Math.max(-1, Math.min(1, pose.lateralVelocity / SQUAD.maxLateralSpeed));
    this.lean += (targetLean - this.lean) * Math.min(1, dt * 10);
    const targetTurn = pose.marching ? 0 : 1;
    this.turn += (targetTurn - this.turn) * Math.min(1, dt * 6);
    this.pulseT = Math.min(1, this.pulseT + dt / 0.2);
    this.recoilT = Math.min(1, this.recoilT + dt / 0.08);
    const pop = 1 + 0.2 * (1 - this.pulseT) * (1 - this.pulseT);
    const kick = pose.marching ? 0.05 * (1 - this.recoilT) : 0;

    const stride = pose.marching ? 9.5 : 2.2;
    const bobAmp = pose.marching ? 0.06 : 0.025;
    const rollAmp = pose.marching ? 0.1 : 0.03;

    for (let i = 0; i < n; i++) {
      const o = this.current[i];
      if (!o) {
        continue;
      }
      const phase = time * stride + i * 1.91;
      const bob = Math.abs(Math.sin(phase)) * bobAmp;
      const x = pose.x + o.x * pop;
      const z = o.z * pop + kick;

      // Menu line-up fans slightly toward the camera so every face reads.
      const yaw = this.turn * (Math.PI - o.x * 0.18);
      this.euler.set(pose.marching ? -0.06 : 0, yaw, Math.sin(phase) * rollAmp - this.lean * 0.22);
      this.quaternion.setFromEuler(this.euler);
      this.position.set(x, bob, z);
      this.scale.setScalar(pop);
      this.matrix.compose(this.position, this.quaternion, this.scale);
      this.soldiers.setMatrixAt(i, this.matrix);

      this.quaternion.identity();
      this.position.set(x, 0.012, z);
      this.scale.setScalar(1 - bob * 1.5);
      this.matrix.compose(this.position, this.quaternion, this.scale);
      this.shadows.setMatrixAt(i, this.matrix);
    }
    this.soldiers.instanceMatrix.needsUpdate = true;
    this.shadows.instanceMatrix.needsUpdate = true;
  }
}
