import {
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  CapsuleGeometry,
  DynamicDrawUsage,
  Euler,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  NearestFilter,
  PlaneGeometry,
  Quaternion,
  Vector3,
  type Material,
  type Texture,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { formationOffsets, SQUAD, type Offset2 } from '../core/squad';
import type { SoldierLook } from '../core/weapons';
import { PALETTE } from './palette';

export interface SquadPose {
  x: number;
  count: number;
  /** True while the squad marches forward (playing); false gives an idle sway (menu). */
  marching: boolean;
  /** Lateral velocity in m/s, used to lean into a drag. */
  lateralVelocity: number;
}

const KEEP_ATTRIBUTES = ['position', 'normal', 'uv'];

function firstMeshGeometry(root: { traverse(cb: (o: unknown) => void): void; updateMatrixWorld(force?: boolean): void }): {
  geometry: BufferGeometry;
  map: Texture | null;
} | null {
  root.updateMatrixWorld(true);
  let found: { geometry: BufferGeometry; map: Texture | null } | null = null;
  root.traverse((obj) => {
    if (found || !(obj instanceof Mesh)) {
      return;
    }
    const geometry = (obj.geometry as BufferGeometry).clone().applyMatrix4(obj.matrixWorld);
    const material = (Array.isArray(obj.material) ? obj.material[0] : obj.material) as Material & { map?: Texture | null };
    found = { geometry, map: material?.map ?? null };
  });
  return found;
}

/** Merges body + weapon into one geometry so the whole squad is a single instanced draw call. */
function mergeSoldier(parts: BufferGeometry[]): BufferGeometry {
  const cleaned = parts.map((g) => {
    for (const name of Object.keys(g.attributes)) {
      if (!KEEP_ATTRIBUTES.includes(name)) {
        g.deleteAttribute(name);
      }
    }
    return g;
  });
  const allIndexed = cleaned.every((g) => g.index !== null);
  const uniform = allIndexed ? cleaned : cleaned.map((g) => (g.index ? g.toNonIndexed() : g));
  const merged = mergeGeometries(uniform, false);
  if (!merged) {
    throw new Error('soldier parts have incompatible attributes');
  }
  return merged;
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

function blobShadowTexture(): CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(20, 22, 30, 0.55)');
    g.addColorStop(0.6, 'rgba(20, 22, 30, 0.3)');
    g.addColorStop(1, 'rgba(20, 22, 30, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  return new CanvasTexture(canvas);
}

/**
 * The visible squad: one InstancedMesh of merged soldier+weapon geometry plus one InstancedMesh of
 * blob shadows. Walk cycle is procedural (per-instance bob, roll and lean on the CPU); no skinning,
 * no vertex-texture animation, no custom shaders.
 */
export class SquadView {
  readonly soldiers: InstancedMesh;
  readonly shadows: InstancedMesh;
  private offsets: Offset2[] = [];
  private offsetsFor = -1;
  private readonly matrix = new Matrix4();
  private readonly position = new Vector3();
  private readonly quaternion = new Quaternion();
  private readonly euler = new Euler(0, 0, 0, 'YXZ');
  private readonly scale = new Vector3(1, 1, 1);
  private lean = 0;
  /** 0 = facing down-road (-Z), 1 = turned round to face the camera for the menu line-up. */
  private turn = 1;
  private _glbLoaded = false;

  constructor() {
    const material = new MeshLambertMaterial({ color: PALETTE.blue });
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

  /** Swaps the placeholder for the real GLB soldier. Resolves false (keeping the placeholder) on failure. */
  async loadModel(look: SoldierLook, baseUrl: string): Promise<boolean> {
    const loader = new GLTFLoader();
    try {
      const [body, weapon] = await Promise.all([
        loader.loadAsync(baseUrl + look.bodyMesh),
        loader.loadAsync(baseUrl + look.weaponMesh),
      ]);
      const bodyPart = firstMeshGeometry(body.scene);
      const weaponPart = firstMeshGeometry(weapon.scene);
      if (!bodyPart || !weaponPart) {
        throw new Error('GLB has no mesh');
      }
      const geometry = mergeSoldier([bodyPart.geometry, weaponPart.geometry]);
      const map = bodyPart.map;
      if (map) {
        map.magFilter = NearestFilter;
        map.minFilter = NearestFilter;
        map.generateMipmaps = false;
        map.needsUpdate = true;
      }
      const old = this.soldiers.geometry;
      const oldMaterial = this.soldiers.material as Material;
      this.soldiers.geometry = geometry;
      this.soldiers.material = new MeshLambertMaterial({ map, color: map ? 0xffffff : PALETTE.blue });
      old.dispose();
      oldMaterial.dispose();
      this._glbLoaded = true;
      return true;
    } catch (err) {
      console.warn('[zombie-blaster] soldier GLB unavailable, using fallback geometry:', err);
      return false;
    }
  }

  update(time: number, dt: number, pose: SquadPose): void {
    if (this.offsetsFor !== pose.count) {
      this.offsets = formationOffsets(pose.count);
      this.offsetsFor = pose.count;
    }
    const n = this.offsets.length;
    this.soldiers.count = n;
    this.shadows.count = n;

    const targetLean = Math.max(-1, Math.min(1, pose.lateralVelocity / SQUAD.maxLateralSpeed));
    this.lean += (targetLean - this.lean) * Math.min(1, dt * 10);
    const targetTurn = pose.marching ? 0 : 1;
    this.turn += (targetTurn - this.turn) * Math.min(1, dt * 6);

    const stride = pose.marching ? 9.5 : 2.2;
    const bobAmp = pose.marching ? 0.09 : 0.025;
    const rollAmp = pose.marching ? 0.09 : 0.03;

    for (let i = 0; i < n; i++) {
      const o = this.offsets[i];
      if (!o) {
        continue;
      }
      const phase = time * stride + i * 1.91;
      const bob = Math.abs(Math.sin(phase)) * bobAmp;
      const x = pose.x + o.x;
      const z = o.z;

      // Menu line-up fans slightly toward the camera so every face reads.
      const yaw = this.turn * (Math.PI - o.x * 0.18);
      this.euler.set(pose.marching ? -0.06 : 0, yaw, Math.sin(phase) * rollAmp - this.lean * 0.22);
      this.quaternion.setFromEuler(this.euler);
      this.position.set(x, bob, z);
      this.scale.setScalar(1);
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
