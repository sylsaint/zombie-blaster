import {
  BoxGeometry,
  Color,
  ConeGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three';
import { LANE } from '../core/squad';
import { PALETTE } from './palette';

const ROAD_NEAR = 16;
const ROAD_FAR = -110;
const ROAD_LENGTH = ROAD_NEAR - ROAD_FAR;
const DASH_SPACING = 6;
const DASH_LENGTH = 2.6;
const POST_SPACING = 4;
const PROP_SPACING = 9;
const SHOULDER_WIDTH = 1.4;

/** A row of identical objects along Z that wraps so it appears to scroll forever. */
class ScrollingRow {
  readonly mesh: InstancedMesh;
  private readonly count: number;
  private readonly matrix = new Matrix4();
  private readonly position = new Vector3();
  private readonly quaternion = new Quaternion();
  private readonly scale = new Vector3(1, 1, 1);

  constructor(
    geometry: BufferGeometry,
    material: Material,
    private readonly spacing: number,
    private readonly xs: readonly number[],
    private readonly y: number,
    private readonly jitter: (index: number) => { scale: number; dx: number } = () => ({ scale: 1, dx: 0 }),
  ) {
    this.count = Math.ceil(ROAD_LENGTH / spacing) + 1;
    this.mesh = new InstancedMesh(geometry, material, this.count * xs.length);
    this.mesh.frustumCulled = false;
    this.update(0);
  }

  update(distance: number): void {
    const offset = ((distance % this.spacing) + this.spacing) % this.spacing;
    const passed = Math.floor(distance / this.spacing);
    let i = 0;
    for (let row = 0; row < this.count; row++) {
      const z = ROAD_FAR + row * this.spacing + offset;
      // Seed by world row, not slot, so a prop keeps its size and offset while it scrolls.
      const worldRow = row - passed;
      for (let k = 0; k < this.xs.length; k++) {
        const x = this.xs[k] ?? 0;
        const j = this.jitter(worldRow * this.xs.length + k);
        this.position.set(x + j.dx * Math.sign(x), this.y * j.scale, z);
        this.scale.setScalar(j.scale);
        this.matrix.compose(this.position, this.quaternion, this.scale);
        this.mesh.setMatrixAt(i++, this.matrix);
      }
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Portrait highway: cream deck between two teal guard rails, scrolling lane dashes, rail posts and
 * low roadside props. Everything repeated is one InstancedMesh, so the whole road is a handful of draw calls.
 */
export class Highway {
  readonly group = new Group();
  private readonly rows: ScrollingRow[] = [];

  constructor() {
    const innerHalf = LANE.railX - LANE.railHalf;
    const lambert = (color: number) => new MeshLambertMaterial({ color });

    const ground = new Mesh(new PlaneGeometry(80, ROAD_LENGTH + 40), lambert(PALETTE.grass));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, -0.02, (ROAD_NEAR + ROAD_FAR) / 2);
    this.group.add(ground);

    const shoulderWidth = LANE.railX * 2 + SHOULDER_WIDTH * 2;
    const shoulder = new Mesh(new PlaneGeometry(shoulderWidth, ROAD_LENGTH), lambert(PALETTE.sand));
    shoulder.rotation.x = -Math.PI / 2;
    shoulder.position.set(0, -0.01, (ROAD_NEAR + ROAD_FAR) / 2);
    this.group.add(shoulder);

    const road = new Mesh(new PlaneGeometry(innerHalf * 2, ROAD_LENGTH), lambert(PALETTE.cream));
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, 0, (ROAD_NEAR + ROAD_FAR) / 2);
    this.group.add(road);

    const edgeMat = new MeshBasicMaterial({ color: PALETTE.offWhite });
    for (const side of [-1, 1]) {
      const edge = new Mesh(new PlaneGeometry(0.16, ROAD_LENGTH), edgeMat);
      edge.rotation.x = -Math.PI / 2;
      edge.position.set(side * (innerHalf - 0.3), 0.005, (ROAD_NEAR + ROAD_FAR) / 2);
      this.group.add(edge);
    }

    // Guard rails sit low (top at ~0.6 m) so they never cover the gate numbers from the gameplay camera.
    const railMat = lambert(PALETTE.teal);
    const capMat = lambert(PALETTE.deepTeal);
    for (const side of [-1, 1]) {
      const rail = new Mesh(new BoxGeometry(LANE.railHalf * 2, 0.26, ROAD_LENGTH), railMat);
      rail.position.set(side * LANE.railX, 0.42, (ROAD_NEAR + ROAD_FAR) / 2);
      this.group.add(rail);
      const cap = new Mesh(new BoxGeometry(LANE.railHalf * 2 + 0.04, 0.06, ROAD_LENGTH), capMat);
      cap.position.set(side * LANE.railX, 0.58, (ROAD_NEAR + ROAD_FAR) / 2);
      this.group.add(cap);
      const base = new Mesh(new BoxGeometry(LANE.railHalf * 2 + 0.1, 0.12, ROAD_LENGTH), capMat);
      base.position.set(side * LANE.railX, 0.06, (ROAD_NEAR + ROAD_FAR) / 2);
      this.group.add(base);
    }

    const dashGeo = new PlaneGeometry(0.18, DASH_LENGTH).rotateX(-Math.PI / 2);
    this.addRow(new ScrollingRow(dashGeo, new MeshBasicMaterial({ color: PALETTE.sand }), DASH_SPACING, [0], 0.006));

    const postGeo = new BoxGeometry(0.16, 0.5, 0.16).translate(0, 0.1, 0);
    this.addRow(new ScrollingRow(postGeo, capMat, POST_SPACING, [-LANE.railX, LANE.railX], 0));

    const propX = LANE.railX + SHOULDER_WIDTH + 1.6;
    const treeGeo = new ConeGeometry(0.9, 2.2, 6).translate(0, 1.1, 0);
    const treeMat = new MeshLambertMaterial({ color: new Color(PALETTE.deepTeal) });
    this.addRow(
      new ScrollingRow(treeGeo, treeMat, PROP_SPACING, [-propX, propX], 0, (i) => ({
        scale: 0.7 + hash(i) * 0.6,
        dx: hash(i + 17) * 2.5,
      })),
    );

    const rockGeo = new BoxGeometry(0.9, 0.55, 0.9).translate(0, 0.27, 0);
    this.addRow(
      new ScrollingRow(rockGeo, lambert(PALETTE.rock), PROP_SPACING * 1.7, [-(propX + 3), propX + 3], 0, (i) => ({
        scale: 0.6 + hash(i + 5) * 0.8,
        dx: hash(i + 9) * 3,
      })),
    );
  }

  private addRow(row: ScrollingRow): void {
    this.rows.push(row);
    this.group.add(row.mesh);
  }

  /** Scrolls repeated props toward the camera as the squad advances. */
  update(distance: number): void {
    for (const row of this.rows) {
      row.update(distance);
    }
  }
}
