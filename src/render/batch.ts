import {
  AdditiveBlending,
  CanvasTexture,
  Color,
  DynamicDrawUsage,
  Euler,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three';

const WHITE = new Color(1, 1, 1);
const matrix = new Matrix4();
const position = new Vector3();
const quaternion = new Quaternion();
const euler = new Euler(0, 0, 0, 'YXZ');
const scale = new Vector3();

/**
 * One InstancedMesh refilled every frame. instanceColor is allocated up front so the shader variant
 * compiles once; an empty batch is hidden so it costs no draw call (art spec §5: ≤ 38 calls).
 */
export class Batch {
  readonly mesh: InstancedMesh;
  private n = 0;

  constructor(geometry: BufferGeometry, material: Material, readonly capacity: number) {
    this.mesh = new InstancedMesh(geometry, material, capacity);
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    for (let i = 0; i < capacity; i++) {
      this.mesh.setColorAt(i, WHITE);
    }
    this.mesh.instanceColor?.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.visible = false;
  }

  get count(): number {
    return this.n;
  }

  begin(): void {
    this.n = 0;
  }

  /** Adds one instance; yaw/pitch/roll in radians (YXZ order). Returns false when full. */
  push(
    x: number,
    y: number,
    z: number,
    yaw: number,
    pitch: number,
    roll: number,
    sx: number,
    sy: number,
    sz: number,
    color: Color = WHITE,
  ): boolean {
    if (this.n >= this.capacity) {
      return false;
    }
    euler.set(pitch, yaw, roll);
    quaternion.setFromEuler(euler);
    position.set(x, y, z);
    scale.set(sx || 1e-4, sy || 1e-4, sz || 1e-4);
    matrix.compose(position, quaternion, scale);
    this.mesh.setMatrixAt(this.n, matrix);
    this.mesh.setColorAt(this.n, color);
    this.n++;
    return true;
  }

  end(): void {
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }
}

/** Unlit additive material for glows; colour comes from instanceColor (art spec §5: Basic + additive). */
export function glowMaterial(opacity = 1): MeshBasicMaterial {
  return new MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity,
    blending: AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
}

/** Soft round blob used for contact shadows. */
export function blobShadowTexture(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
    g.addColorStop(0, 'rgba(26,26,31,0.42)');
    g.addColorStop(0.6, 'rgba(26,26,31,0.22)');
    g.addColorStop(1, 'rgba(26,26,31,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}
