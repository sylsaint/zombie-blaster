import { BoxGeometry, Color, Group, Mesh, MeshLambertMaterial, type BufferGeometry, type Texture } from 'three';
import { paletteMaterial, mergeParts, type GeometryCache } from './assets';
import { Batch } from './batch';
import { PALETTE } from './palette';

export const WALL_MODEL = 'assets/models/prop_defense_wall.glb';
/** Art spec §3.1. */
export const WALL_HIT_FLASH = 0.1;
export const CRITICAL_HZ = 2.5;
const SMOKE_PER_COLUMN = 8;
const SMOKE_COLUMNS = [-3.7, 2.3, 4.2] as const;

export type WallState = 'intact' | 'damaged' | 'critical';

/** Art spec §3.1 thresholds: > 50% intact, 25–50% damaged, ≤ 25% critical. */
export function wallState(ratio: number): WallState {
  if (ratio > 0.5) {
    return 'intact';
  }
  return ratio > 0.25 ? 'damaged' : 'critical';
}

/** Wall tint for a state at `time`, with the 100 ms red hit flash on top. */
export function wallTint(ratio: number, time: number, hitFlash: number): number {
  if (hitFlash > 0) {
    return PALETTE.warning;
  }
  const state = wallState(ratio);
  if (state === 'intact') {
    return 0xffffff;
  }
  if (state === 'damaged') {
    return PALETTE.wallDamaged;
  }
  const m = 0.5 - 0.5 * Math.cos(time * Math.PI * 2 * CRITICAL_HZ);
  const r = 0xff;
  const g = Math.round(0xff + (0x6b - 0xff) * m);
  const b = Math.round(0xff + (0x6b - 0xff) * m);
  return (r << 16) | (g << 8) | b;
}

/** Procedural stand-in matching the GLB footprint (X ±5.3, Z −0.89..1.08, central platform). */
function fallbackGeometry(): BufferGeometry {
  const box = (w: number, h: number, d: number, x: number, y: number, z: number): BufferGeometry => {
    const g = new BoxGeometry(w, h, d).translate(x, y + h / 2, z);
    g.deleteAttribute('uv');
    return g;
  };
  return mergeParts([
    box(4.6, 1.34, 0.6, -3.0, 0, -0.55),
    box(4.6, 1.34, 0.6, 3.0, 0, -0.55),
    box(1.0, 1.58, 1.1, -4.8, 0, -0.35),
    box(1.0, 1.58, 1.1, 4.8, 0, -0.35),
    box(2.4, 0.36, 0.8, 0, 0, 0.68),
    box(1.4, 0.5, 0.35, 0, 0, -0.75),
  ]);
}

/**
 * The defense line at Z = 0. States are a tint on one material plus a smoke batch (no model swap
 * and no runtime materials), so the wall always costs at most two draw calls.
 */
export class WallView {
  readonly group = new Group();
  private readonly mesh: Mesh;
  private readonly material: MeshLambertMaterial;
  private readonly smoke: Batch;
  private readonly smokeColor = new Color();
  private _glbLoaded = false;
  private hitFlash = 0;

  constructor() {
    this.material = new MeshLambertMaterial({ color: 0xb9b2a6, flatShading: true });
    this.mesh = new Mesh(fallbackGeometry(), this.material);
    this.smoke = new Batch(new BoxGeometry(1, 1, 1), new MeshLambertMaterial({ color: 0xffffff, flatShading: true }), SMOKE_COLUMNS.length * SMOKE_PER_COLUMN);
    this.group.add(this.mesh, this.smoke.mesh);
  }

  get glbLoaded(): boolean {
    return this._glbLoaded;
  }

  async load(cache: GeometryCache, palette: Texture | null): Promise<boolean> {
    try {
      const geo = await cache.get(WALL_MODEL);
      this.mesh.geometry.dispose();
      this.mesh.geometry = geo;
      const mat = paletteMaterial(palette, 0xb9b2a6);
      this.material.map = mat.map;
      this.material.needsUpdate = true;
      mat.dispose();
      this._glbLoaded = true;
      return true;
    } catch (err) {
      console.warn('[zombie-blaster] defense wall GLB unavailable, using fallback geometry:', err);
      return false;
    }
  }

  /** Starts the 100 ms red hit flash. */
  flash(): void {
    this.hitFlash = WALL_HIT_FLASH;
  }

  update(ratio: number, time: number, dt: number): void {
    this.hitFlash = Math.max(0, this.hitFlash - dt);
    this.material.color.setHex(wallTint(ratio, time, this.hitFlash));
    const state = wallState(ratio);
    const columns = state === 'intact' ? 0 : ratio > 0.375 ? 2 : 3;
    const s = this.smoke;
    s.begin();
    for (let c = 0; c < columns; c++) {
      const cx = SMOKE_COLUMNS[c] ?? 0;
      for (let i = 0; i < SMOKE_PER_COLUMN; i++) {
        const k = (time * 0.45 + i / SMOKE_PER_COLUMN + c * 0.37) % 1;
        const size = 0.42 * (1 - k * 0.55);
        const grey = 0.42 + k * 0.4;
        this.smokeColor.setRGB(grey, grey, grey * 1.03);
        s.push(cx + Math.sin(k * 5 + c) * 0.25 + k * 0.6, 1.3 + k * 2.6, -0.4 - k * 0.5, k * 2 + c, k, 0, size, size, size, this.smokeColor);
      }
    }
    s.end();
  }
}
