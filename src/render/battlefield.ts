import { BoxGeometry, Color, ConeGeometry, Group, Mesh, MeshLambertMaterial, PlaneGeometry } from 'three';
import type { LevelTheme } from '../core/level';
import { Batch } from './batch';
import { mix, shade } from './palette';

const ROAD_HALF = 5.3;
const RAIL_X = 5.55;
const NEAR_Z = 8;
const FAR_Z = -95;
const WHITE = new Color(1, 1, 1);

/** Tiny deterministic hash so prop layouts are identical every run. */
function hash(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Static scenery for the defense lane: a road strip over a wide shoulder, lane marks, guard rails
 * and roadside low-poly props. A theme switch only recolours the shared materials and refills the
 * prop batches (art spec §2.2: zero extra textures).
 */
export class Battlefield {
  readonly group = new Group();
  private readonly shoulderMat = new MeshLambertMaterial({ flatShading: true });
  private readonly roadMat = new MeshLambertMaterial({ flatShading: true });
  private readonly laneMat = new MeshLambertMaterial({ flatShading: true });
  private readonly railMat = new MeshLambertMaterial({ flatShading: true });
  private readonly marks: Batch;
  private readonly posts: Batch;
  private readonly cones: Batch;
  private readonly blocks: Batch;
  private readonly propColor = new Color();
  private themeKey = '';

  constructor() {
    const shoulder = new Mesh(new PlaneGeometry(140, NEAR_Z - FAR_Z + 40).rotateX(-Math.PI / 2), this.shoulderMat);
    shoulder.position.set(0, -0.02, (NEAR_Z + FAR_Z) / 2);
    const road = new Mesh(new PlaneGeometry(ROAD_HALF * 2, NEAR_Z - FAR_Z).rotateX(-Math.PI / 2), this.roadMat);
    road.position.set(0, 0, (NEAR_Z + FAR_Z) / 2);

    const railGeo = new BoxGeometry(0.14, 0.16, NEAR_Z - FAR_Z);
    const rails = [-RAIL_X, RAIL_X].map((x) => {
      const rail = new Mesh(railGeo, this.railMat);
      rail.position.set(x, 0.62, (NEAR_Z + FAR_Z) / 2);
      return rail;
    });

    this.marks = new Batch(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2), this.laneMat, 140);
    this.posts = new Batch(new BoxGeometry(0.16, 0.7, 0.16).translate(0, 0.35, 0), this.railMat, 90);
    this.cones = new Batch(new ConeGeometry(1, 1, 6).translate(0, 0.5, 0), new MeshLambertMaterial({ flatShading: true }), 80);
    this.blocks = new Batch(new BoxGeometry(1, 1, 1).translate(0, 0.5, 0), new MeshLambertMaterial({ flatShading: true }), 80);
    for (const b of [this.marks, this.posts, this.cones, this.blocks]) {
      b.mesh.frustumCulled = false;
    }
    this.group.add(shoulder, road, ...rails, this.marks.mesh, this.posts.mesh, this.cones.mesh, this.blocks.mesh);
  }

  /** Applies a level theme; `layout` 2 = overpass (pillars and wrecks), otherwise suburban trees. */
  applyTheme(theme: LevelTheme, layout: number): void {
    const key = `${layout}:${theme.ground}:${theme.lane}:${theme.rail}`;
    if (key === this.themeKey) {
      return;
    }
    this.themeKey = key;
    this.roadMat.color.setHex(theme.ground);
    this.shoulderMat.color.setHex(shade(mix(theme.ground, theme.rail, 0.22), 0.86));
    this.laneMat.color.setHex(theme.lane);
    this.railMat.color.setHex(theme.rail);
    this.fillMarks(layout);
    this.fillPosts();
    this.fillProps(theme, layout);
  }

  private fillMarks(layout: number): void {
    const m = this.marks;
    m.begin();
    for (const side of [-1, 1]) {
      m.push(side * 4.95, 0.012, (NEAR_Z + FAR_Z) / 2, 0, 0, 0, 0.12, 1, NEAR_Z - FAR_Z);
    }
    for (let z = NEAR_Z - 1; z > FAR_Z; z -= 3.2) {
      if (layout === 2) {
        // Double yellow centre line plus dashed lane dividers.
        m.push(-0.12, 0.012, z - 0.8, 0, 0, 0, 0.1, 1, 3.2);
        m.push(0.12, 0.012, z - 0.8, 0, 0, 0, 0.1, 1, 3.2);
        for (const x of [-2.6, 2.6]) {
          m.push(x, 0.012, z, 0, 0, 0, 0.14, 1, 1.4);
        }
      } else {
        for (const x of [-1.75, 1.75]) {
          m.push(x, 0.012, z, 0, 0, 0, 0.16, 1, 1.5);
        }
      }
    }
    m.end();
  }

  private fillPosts(): void {
    const p = this.posts;
    p.begin();
    for (let z = NEAR_Z; z > FAR_Z && p.count < p.capacity - 1; z -= 2.6) {
      p.push(-RAIL_X, 0, z, 0, 0, 0, 1, 1, 1);
      p.push(RAIL_X, 0, z, 0, 0, 0, 1, 1, 1);
    }
    p.end();
  }

  private fillProps(theme: LevelTheme, layout: number): void {
    const cones = this.cones;
    const blocks = this.blocks;
    cones.begin();
    blocks.begin();
    const coneMat = cones.mesh.material as MeshLambertMaterial;
    const blockMat = blocks.mesh.material as MeshLambertMaterial;
    if (layout === 2) {
      coneMat.color.setHex(0xf2a65a);
      blockMat.color.setHex(shade(theme.ground, 0.78));
      for (let i = 0; i < 30; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        const z = 4 - i * 3.1 - hash(i) * 1.5;
        const x = side * (7 + hash(i + 7) * 7);
        if (i % 5 === 0) {
          // Overpass pillars: tall concrete columns.
          blocks.push(side * (8.5 + hash(i) * 2), 0, z, 0, 0, 0, 1.3, 7 + hash(i + 3) * 3, 1.3);
        } else {
          this.propColor.setHex(hash(i + 11) > 0.5 ? 0xc96a4a : 0x7e8a92);
          blocks.push(x, 0, z, hash(i + 5) * 3, 0, 0, 1.8, 0.9, 1.1 + hash(i + 2), this.propColor);
        }
        if (i % 3 === 1) {
          cones.push(side * 5.95, 0, z + 1, 0, 0, 0, 0.22, 0.6, 0.22);
        }
      }
    } else {
      coneMat.color.setHex(shade(mix(theme.rail, 0x2f6b3a, 0.55), 0.95));
      blockMat.color.setHex(shade(theme.lane, 0.82));
      for (let i = 0; i < 64; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        const z = 5 - i * 1.55 - hash(i) * 1.2;
        const x = side * (7 + hash(i + 3) * 9);
        const h = 1.6 + hash(i + 9) * 1.8;
        const tone = 0.85 + hash(i + 13) * 0.3;
        this.propColor.setRGB(tone, tone, tone);
        cones.push(x, 0, z, 0, 0, 0, h * 0.42, h, h * 0.42, this.propColor);
        if (i % 4 === 0) {
          blocks.push(side * (6.4 + hash(i + 1) * 3), 0, z - 0.6, hash(i) * 3, 0, 0, 0.8, 0.45, 0.6, WHITE);
        }
      }
    }
    cones.end();
    blocks.end();
  }
}
