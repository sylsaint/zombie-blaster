import { BoxGeometry, Color, ConeGeometry, Group, InstancedMesh, Mesh, MeshLambertMaterial, Object3D, PlaneGeometry, type BufferGeometry, type Texture } from 'three';
import type { LevelTheme } from '../core/level';
import { paletteMaterial, type GeometryCache } from './assets';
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
  private readonly propGeo = new Map<number, BufferGeometry>();
  private propMesh: InstancedMesh | null = null;
  private readonly propDummy = new Object3D();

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

  /** Roadside kits for levels 3–6. A missing file keeps the procedural props and warns once. */
  async loadProps(cache: GeometryCache, palette: Texture | null): Promise<boolean> {
    const files: Record<number, string> = {
      3: 'assets/models/prop_lvl3_broken_bridge.glb',
      4: 'assets/models/prop_lvl4_night_highway.glb',
      5: 'assets/models/prop_lvl5_chemical_plant.glb',
      6: 'assets/models/prop_lvl6_toll_station.glb',
    };
    try {
      await Promise.all(
        Object.entries(files).map(async ([level, file]) => {
          this.propGeo.set(Number(level), await cache.get(file));
        }),
      );
      const geo = this.propGeo.get(3);
      if (!geo) {
        return false;
      }
      this.propMesh = new InstancedMesh(geo, paletteMaterial(palette, 0xffffff), 8);
      this.propMesh.count = 0;
      this.propMesh.frustumCulled = false;
      this.group.add(this.propMesh);
      return true;
    } catch (err) {
      console.warn('[zombie-blaster] level prop GLB unavailable:', err);
      return false;
    }
  }

  /** Applies a level theme. `layout` is the level index: 1 suburban, 2 overpass, 3 broken bridge, 4 night highway, 5 chemical plant, 6 toll plaza. */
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
    this.placeKits(layout);
  }

  /** Right-shoulder kits at x = ±5.05, mirrored, one pair every 9 m. */
  private placeKits(layout: number): void {
    const mesh = this.propMesh;
    const geo = this.propGeo.get(layout);
    if (!mesh || !geo) {
      if (mesh) {
        mesh.count = 0;
      }
      return;
    }
    mesh.geometry = geo;
    let n = 0;
    for (const z of [-2, -11, -20]) {
      for (const side of [1, -1]) {
        this.propDummy.position.set(side * 5.05, 0, z);
        this.propDummy.rotation.set(0, 0, 0);
        this.propDummy.scale.set(side, 1, 1);
        this.propDummy.updateMatrix();
        mesh.setMatrixAt(n, this.propDummy.matrix);
        n++;
      }
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
  }

  private fillMarks(layout: number): void {
    const m = this.marks;
    m.begin();
    for (const side of [-1, 1]) {
      m.push(side * 4.95, 0.012, (NEAR_Z + FAR_Z) / 2, 0, 0, 0, 0.12, 1, NEAR_Z - FAR_Z);
    }
    for (let z = NEAR_Z - 1; z > FAR_Z; z -= 3.2) {
      if (layout === 2 || layout === 6) {
        m.push(-0.12, 0.012, z - 0.8, 0, 0, 0, 0.1, 1, 3.2);
        m.push(0.12, 0.012, z - 0.8, 0, 0, 0, 0.1, 1, 3.2);
        for (const x of [-2.6, 2.6]) {
          m.push(x, 0.012, z, 0, 0, 0, 0.14, 1, 1.4);
        }
      } else if (layout === 3) {
        // Broken-bridge warning chevrons, with gaps where the deck has fallen away.
        if (Math.floor(z / 9) % 2 === 0) {
          m.push(0, 0.012, z, 0, 0, 0.5, 3.2, 1, 0.28);
        }
      } else if (layout === 4) {
        for (const x of [-4.2, 4.2, -1.4, 1.4]) {
          m.push(x, 0.014, z, 0, 0, 0, 0.12, 1, 1.6);
        }
      } else if (layout === 5) {
        m.push(0, 0.012, z, 0, 0, 0, 0.7, 1, 0.35);
        for (const x of [-2.4, 2.4]) {
          m.push(x, 0.012, z - 1.2, 0, 0, 0, 0.16, 1, 1.2);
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
    if (layout === 3) {
      coneMat.color.setHex(0xe76f51);
      blockMat.color.setHex(0x3d4a4a);
      for (let i = 0; i < 18; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        const z = 2 - i * 5.2;
        if (i % 3 === 0) {
          // Missing deck: a dark pit block in the roadway.
          blocks.push(side * 1.4, -0.2, z, 0, 0, 0, 2.4, 0.15, 2.2, this.propColor.setHex(0x2a2622));
        }
        blocks.push(side * 6.4, 0, z, 0, 0, 0, 0.5, 1.4, 3.2, this.propColor.setHex(0x1f6f6b));
        cones.push(side * 4.6, 0, z + 1.2, 0, 0, 0, 0.28, 0.7, 0.28);
      }
    } else if (layout === 4) {
      coneMat.color.setHex(0x4cc9f0);
      blockMat.color.setHex(0x1b2430);
      for (let i = 0; i < 22; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        const z = 3 - i * 4.4;
        blocks.push(side * (7.2 + hash(i) * 4), 0, z, 0, 0, 0, 1.4, 0.5, 2.4, this.propColor.setHex(0x243044));
        if (i % 2 === 0) {
          cones.push(side * 5.4, 0, z + 0.8, 0, 0, 0, 0.16, 0.85, 0.16);
        }
      }
    } else if (layout === 5) {
      coneMat.color.setHex(0xa5d86a);
      blockMat.color.setHex(0x6b7440);
      for (let i = 0; i < 24; i++) {
        const side = i % 2 === 0 ? -1 : 1;
        const z = 4 - i * 4;
        const x = side * (6.6 + hash(i + 2) * 3);
        // Barrels and tanks along the chemical plant.
        cones.push(x, 0, z, 0, 0, 0, 0.55, 1.1, 0.55, this.propColor.setHex(hash(i) > 0.5 ? 0x8fb356 : 0xc4553a));
        if (i % 3 === 0) {
          blocks.push(side * 8.5, 0, z, 0, hash(i) * 2, 0, 2.2, 1.6, 1.4, this.propColor.setHex(0x4d5648));
        }
      }
    } else if (layout === 6) {
      coneMat.color.setHex(0xf2c14e);
      blockMat.color.setHex(0x7e1f23);
      for (let i = 0; i < 8; i++) {
        const z = 1 - i * 8;
        // Toll islands down the middle of the plaza.
        blocks.push(0, 0, z, 0, 0, 0, 1.3, 1.5, 2.4, this.propColor.setHex(0x6a3032));
        blocks.push(-1.15, 0.9, z, 0, 0, 0, 0.15, 0.7, 2.4, this.propColor.setHex(0xf2c14e));
        blocks.push(1.15, 0.9, z, 0, 0, 0, 0.15, 0.7, 2.4, this.propColor.setHex(0xf2c14e));
        cones.push(-4.8, 0, z + 1, 0, 0, 0, 0.22, 0.6, 0.22);
        cones.push(4.8, 0, z + 1, 0, 0, 0, 0.22, 0.6, 0.22);
      }
    } else if (layout === 2) {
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
