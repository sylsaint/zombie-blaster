import {
  BufferGeometry,
  CapsuleGeometry,
  Color,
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
import { CORPSE_TIME, HIT_FLASH_TIME, type Enemy } from '../core/sim';
import { paletteMaterial, type GeometryCache } from './assets';
import { blobShadowTexture } from './squad-view';

/** Death animation (web-asset-migration.md §3): fall back 90°, then shrink away within 0.35 s. */
const FALL_TIME = 0.22;
const DEATH_TIME = Math.min(0.35, CORPSE_TIME);

interface Breed {
  match: (e: Enemy) => boolean;
  path: string;
  mesh: InstancedMesh;
  scale: number;
  flashBoost: number;
}

const WHITE = new Color(1, 1, 1);

function fallbackGeometry(height: number, radius: number): BufferGeometry {
  const g = new CapsuleGeometry(radius, height - radius * 2, 3, 8).translate(0, height / 2, 0);
  g.deleteAttribute('uv');
  return g;
}

/**
 * Zombies and elites: one InstancedMesh per model plus one shared blob-shadow InstancedMesh.
 * Walk sway/bob, hit flash (instanceColor boosted above white), hit lean and the death fall are
 * all instance-matrix / instance-colour updates, so batches never grow with the enemy count.
 */
export class EnemyView {
  readonly shadows: InstancedMesh;
  private readonly breeds: Breed[];
  private readonly matrix = new Matrix4();
  private readonly position = new Vector3();
  private readonly quaternion = new Quaternion();
  private readonly euler = new Euler(0, 0, 0, 'YXZ');
  private readonly scale = new Vector3();
  private readonly color = new Color();
  private _glbLoaded = false;

  constructor() {
    const walker = this.makeMesh(fallbackGeometry(1.6, 0.35), 0x7fae5a, 200);
    const elite = this.makeMesh(fallbackGeometry(2.6, 0.9), 0x5f7d4a, 4);
    this.breeds = [
      { match: (e) => e.spec.kind === 'grunt', path: 'assets/models/enm_walker.glb', mesh: walker, scale: 1, flashBoost: 2.6 },
      { match: (e) => e.spec.kind !== 'grunt', path: 'assets/models/enm_elite_brute.glb', mesh: elite, scale: 1, flashBoost: 2 },
    ];
    const shadowMat = new MeshBasicMaterial({ map: blobShadowTexture(), transparent: true, depthWrite: false });
    this.shadows = new InstancedMesh(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2), shadowMat, 204);
    this.shadows.instanceMatrix.setUsage(DynamicDrawUsage);
    this.shadows.frustumCulled = false;
    this.shadows.renderOrder = -1;
    this.shadows.count = 0;
  }

  get meshes(): InstancedMesh[] {
    return [this.shadows, ...this.breeds.map((b) => b.mesh)];
  }

  get glbLoaded(): boolean {
    return this._glbLoaded;
  }

  private makeMesh(geometry: BufferGeometry, color: number, capacity: number): InstancedMesh {
    const mesh = new InstancedMesh(geometry, new MeshLambertMaterial({ color, flatShading: true }), capacity);
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    // Allocate instanceColor up front so the shader variant is compiled once.
    for (let i = 0; i < capacity; i++) {
      mesh.setColorAt(i, WHITE);
    }
    mesh.instanceColor?.setUsage(DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.count = 0;
    return mesh;
  }

  async load(cache: GeometryCache, palette: Texture | null): Promise<boolean> {
    try {
      const geometries = await Promise.all(this.breeds.map((b) => cache.get(b.path)));
      this.breeds.forEach((b, i) => {
        const geo = geometries[i];
        if (!geo) {
          return;
        }
        const oldGeo = b.mesh.geometry;
        const oldMat = b.mesh.material as MeshLambertMaterial;
        b.mesh.geometry = geo;
        b.mesh.material = paletteMaterial(palette, 0x7fae5a);
        oldGeo.dispose();
        oldMat.dispose();
      });
      this._glbLoaded = true;
      return true;
    } catch (err) {
      console.warn('[zombie-blaster] zombie GLB unavailable, using fallback geometry:', err);
      return false;
    }
  }

  /** `enemies` in world space; `distance` maps world Y to view Z (the squad stands at Z = 0). */
  update(enemies: readonly Enemy[], distance: number, time: number): void {
    const counts = this.breeds.map(() => 0);
    let shadows = 0;
    for (const e of enemies) {
      const bi = this.breeds.findIndex((b) => b.match(e));
      const breed = this.breeds[bi];
      if (!breed) {
        continue;
      }
      const slot = counts[bi] ?? 0;
      if (slot >= breed.mesh.instanceMatrix.count) {
        continue;
      }
      counts[bi] = slot + 1;
      const z = -(e.y - distance);
      const s = breed.scale * e.spec.visualScale;
      const isElite = e.spec.kind !== 'grunt';
      const flash = e.flashT / HIT_FLASH_TIME;
      let pitch = 0;
      let bob = 0;
      let roll = 0;
      let shrink = 1;
      if (e.state === 'alive') {
        const stride = isElite ? 3.2 : 6.5;
        const phase = time * stride + e.phase;
        bob = Math.abs(Math.sin(phase)) * (isElite ? 0.06 : 0.04);
        roll = Math.sin(phase) * (isElite ? 0.06 : 0.105);
        pitch = 0.22 * flash;
      } else {
        const t = e.deathT;
        const fall = Math.min(1, t / FALL_TIME);
        pitch = (Math.PI / 2) * (1 - (1 - fall) * (1 - fall));
        shrink = t <= FALL_TIME ? 1 : Math.max(0, 1 - (t - FALL_TIME) / (DEATH_TIME - FALL_TIME));
      }
      this.euler.set(pitch, Math.PI, roll);
      this.quaternion.setFromEuler(this.euler);
      this.position.set(e.x, bob, z);
      this.scale.setScalar(s * shrink + 1e-4);
      this.matrix.compose(this.position, this.quaternion, this.scale);
      breed.mesh.setMatrixAt(slot, this.matrix);
      if (e.state === 'alive' && flash > 0) {
        this.color.setScalar(1 + (breed.flashBoost - 1) * flash);
      } else if (e.state === 'dying') {
        this.color.setRGB(0.75, 0.7, 0.7);
      } else {
        this.color.copy(WHITE);
      }
      breed.mesh.setColorAt(slot, this.color);

      if (shadows < this.shadows.instanceMatrix.count) {
        this.quaternion.identity();
        this.position.set(e.x, 0.011, z);
        this.scale.setScalar(e.spec.radius * 2.6 * shrink + 1e-4);
        this.matrix.compose(this.position, this.quaternion, this.scale);
        this.shadows.setMatrixAt(shadows++, this.matrix);
      }
    }
    this.breeds.forEach((b, i) => {
      b.mesh.count = counts[i] ?? 0;
      b.mesh.instanceMatrix.needsUpdate = true;
      if (b.mesh.instanceColor) {
        b.mesh.instanceColor.needsUpdate = true;
      }
    });
    this.shadows.count = shadows;
    this.shadows.instanceMatrix.needsUpdate = true;
  }
}
