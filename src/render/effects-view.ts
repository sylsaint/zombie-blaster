import {
  BoxGeometry,
  Color,
  DynamicDrawUsage,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Quaternion,
  Vector3,
  type Object3D,
} from 'three';
import { formationRadius, LANE } from '../core/squad';
import { MAX_BULLETS, type Bullet, type Explosion, type SlamWarning } from '../core/sim';
import { PALETTE } from './palette';

const BULLET_COLORS = {
  bullet: new Color(PALETTE.bullet),
  shard: new Color(PALETTE.buffCyan),
  rocket: new Color(PALETTE.orange),
} as const;

const FORWARD = new Vector3(0, 0, -1);

/**
 * Bullets (one InstancedMesh, per-instance colour/scale for bullet / shard / rocket), explosion
 * puffs (one InstancedMesh) and the elite slam ground warning (one mesh).
 */
export class EffectsView {
  readonly bullets: InstancedMesh;
  readonly explosions: InstancedMesh;
  readonly warning: Mesh;
  private readonly warningMat: MeshBasicMaterial;
  private readonly matrix = new Matrix4();
  private readonly position = new Vector3();
  private readonly quaternion = new Quaternion();
  private readonly scale = new Vector3();
  private readonly heading = new Vector3();

  constructor() {
    const bulletGeo = new BoxGeometry(0.2, 0.2, 1.3);
    this.bullets = new InstancedMesh(bulletGeo, new MeshBasicMaterial({ color: 0xffffff, fog: false }), MAX_BULLETS);
    this.bullets.instanceMatrix.setUsage(DynamicDrawUsage);
    for (let i = 0; i < MAX_BULLETS; i++) {
      this.bullets.setColorAt(i, BULLET_COLORS.bullet);
    }
    this.bullets.instanceColor?.setUsage(DynamicDrawUsage);
    this.bullets.frustumCulled = false;
    this.bullets.count = 0;

    const puffMat = new MeshBasicMaterial({ color: PALETTE.orange, transparent: true, opacity: 0.55, depthWrite: false });
    this.explosions = new InstancedMesh(new IcosahedronGeometry(1, 1), puffMat, 16);
    this.explosions.instanceMatrix.setUsage(DynamicDrawUsage);
    this.explosions.frustumCulled = false;
    this.explosions.count = 0;

    this.warningMat = new MeshBasicMaterial({ color: PALETTE.warning, transparent: true, opacity: 0, depthWrite: false });
    const halfLane = LANE.railX - LANE.railHalf;
    this.warning = new Mesh(new PlaneGeometry(halfLane, 14).rotateX(-Math.PI / 2), this.warningMat);
    this.warning.position.set(0, 0.02, -4);
    this.warning.renderOrder = -1;
    this.warning.visible = false;
  }

  get objects(): Object3D[] {
    return [this.bullets, this.explosions, this.warning];
  }

  update(
    bullets: readonly Bullet[],
    explosions: readonly Explosion[],
    slams: readonly SlamWarning[],
    distance: number,
    squadCount: number,
    time: number,
  ): void {
    const width = 1 + Math.min(formationRadius(squadCount), 2.4) * 0.35;
    let n = 0;
    for (const b of bullets) {
      if (!b.alive || n >= MAX_BULLETS) {
        continue;
      }
      this.heading.set(b.vx, 0, -b.vy).normalize();
      this.quaternion.setFromUnitVectors(FORWARD, this.heading);
      this.position.set(b.x, 0.75, -(b.y - distance));
      if (b.kind === 'rocket') {
        this.scale.set(2.4, 2.4, 0.9);
      } else if (b.kind === 'shard') {
        this.scale.set(0.8, 0.8, 0.6);
      } else {
        this.scale.set(width, width, 1);
      }
      this.matrix.compose(this.position, this.quaternion, this.scale);
      this.bullets.setMatrixAt(n, this.matrix);
      this.bullets.setColorAt(n, BULLET_COLORS[b.kind]);
      n++;
    }
    this.bullets.count = n;
    this.bullets.instanceMatrix.needsUpdate = true;
    if (this.bullets.instanceColor) {
      this.bullets.instanceColor.needsUpdate = true;
    }

    let m = 0;
    for (const x of explosions) {
      if (m >= this.explosions.instanceMatrix.count) {
        break;
      }
      const k = Math.min(1, x.t / 0.4);
      const r = x.radius * (0.35 + 0.8 * Math.sin(k * Math.PI * 0.75)) * (1 - k * 0.5);
      this.quaternion.identity();
      this.position.set(x.x, 0.6, -(x.y - distance));
      this.scale.setScalar(Math.max(r, 0.001));
      this.matrix.compose(this.position, this.quaternion, this.scale);
      this.explosions.setMatrixAt(m++, this.matrix);
    }
    this.explosions.count = m;
    this.explosions.instanceMatrix.needsUpdate = true;

    const slam = slams[0];
    this.warning.visible = slam !== undefined;
    if (slam) {
      const halfLane = LANE.railX - LANE.railHalf;
      const k = slam.duration > 0 ? slam.t / slam.duration : 1;
      this.warning.position.x = (slam.side * halfLane) / 2;
      this.warningMat.opacity = 0.28 + 0.3 * k + 0.12 * Math.sin(time * (14 + 26 * k));
    }
  }
}
