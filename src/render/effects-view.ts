import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  IcosahedronGeometry,
  Line,
  LineDashedMaterial,
  Mesh,
  MeshLambertMaterial,
  MeshBasicMaterial,
  PlaneGeometry,
  RingGeometry,
  Vector3,
  type Object3D,
  type Texture,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EMP_CHARGE, type Run } from '../core/sim';
import type { Projectile } from '../core/entities';
import { paletteMaterial } from './assets';
import { Batch, glowMaterial } from './batch';
import { BULLET_COLORS, PALETTE } from './palette';
import type { ParticlePool } from './particles';

/** Art spec §3.2: the shockwave ring grows from 1 m to 18 m in 0.35 s, then fades. */
export const SHOCKWAVE_GROW = 0.35;
export const SHOCKWAVE_FADE = 0.3;
export const SHOCKWAVE_RADIUS: readonly [number, number] = [1, 18];
/** Art spec §3.3: reticle on the ground at Y = 0.06, dashed line opacity 0.45. */
export const RETICLE_Y = 0.06;
export const AIM_LINE_OPACITY = 0.45;

const BULLET_Y = 1.0;
const SPITTER_STOP_Z = -8;

export function shockwaveRadius(t: number): number {
  const k = Math.min(Math.max(t / SHOCKWAVE_GROW, 0), 1);
  const e = 1 - (1 - k) * (1 - k) * (1 - k);
  return SHOCKWAVE_RADIUS[0] + (SHOCKWAVE_RADIUS[1] - SHOCKWAVE_RADIUS[0]) * e;
}

function heading(p: Projectile): number {
  return Math.atan2(p.vx, -p.vz);
}

function muzzleStar(): BufferGeometry {
  const parts = [
    new PlaneGeometry(0.22, 1.0).rotateX(-Math.PI / 2).translate(0, 0, -0.35),
    new PlaneGeometry(0.62, 0.16).rotateX(-Math.PI / 2).translate(0, 0, -0.15),
    new PlaneGeometry(0.2, 0.9).rotateY(Math.PI / 2).rotateZ(Math.PI / 2).translate(0, 0, -0.32),
  ];
  for (const p of parts) {
    p.deleteAttribute('uv');
  }
  return mergeGeometries(parts, false) ?? (parts[0] as BufferGeometry);
}

function dashedRing(): BufferGeometry {
  const arcs = [0, 1, 2, 3].map((i) => {
    const g = new RingGeometry(0.5, 0.66, 10, 1, i * (Math.PI / 2) + 0.18, Math.PI / 2 - 0.36).rotateX(-Math.PI / 2);
    g.deleteAttribute('uv');
    return g;
  });
  return mergeGeometries(arcs, false) ?? (arcs[0] as BufferGeometry);
}

/**
 * Every transient combat visual. Each family is one instanced batch (or one mesh), all materials
 * are created here once, and intensity fades are done with instance colours on additive materials.
 */
export class EffectsView {
  private readonly bullets: Batch;
  private readonly fireShells: Batch;
  private readonly fireCores: Batch;
  private readonly icicles: Batch;
  private readonly muzzles: Batch;
  private readonly flashes: Batch;
  private readonly rings: Batch;
  private readonly discs: Batch;
  private readonly bolts: Batch;
  private readonly arcs: Batch;
  private readonly acid: Batch;
  private readonly cars: Batch;
  private readonly molotovs: Batch;
  private readonly flames: Batch;
  private readonly tornados: Batch;
  private readonly lanes: Batch;
  private readonly shockwave: Mesh;
  private readonly shockwaveMat: MeshBasicMaterial;
  private readonly reticleRing: Mesh;
  private readonly reticleDot: Mesh;
  private readonly aimLine: Line;
  private readonly aimPositions: BufferAttribute;
  private readonly c = new Color();
  private readonly c2 = new Color();
  private readonly tip = new Vector3();
  private emberAcc = 0;

  constructor(private readonly particles: ParticlePool) {
    this.bullets = new Batch(new BoxGeometry(0.28, 0.28, 2), new MeshBasicMaterial({ color: 0xffffff, fog: false }), 960);
    this.fireShells = new Batch(new IcosahedronGeometry(0.85, 1), glowMaterial(0.9), 24);
    this.fireCores = new Batch(new IcosahedronGeometry(0.42, 1), new MeshBasicMaterial({ color: 0xffffff, fog: false }), 24);
    this.icicles = new Batch(new ConeGeometry(0.55, 2.6, 5).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: 0xffffff, fog: false }), 64);
    const muzzleMat = glowMaterial(1);
    muzzleMat.side = DoubleSide;
    this.muzzles = new Batch(muzzleStar(), muzzleMat, 8);
    this.flashes = new Batch(new IcosahedronGeometry(1, 1), glowMaterial(0.9), 48);
    this.rings = new Batch(new RingGeometry(0.86, 1, 40).rotateX(-Math.PI / 2), glowMaterial(1), 96);
    this.discs = new Batch(new CircleGeometry(1, 32).rotateX(-Math.PI / 2), glowMaterial(0.5), 24);
    this.bolts = new Batch(new CylinderGeometry(0.18, 0.35, 14, 6).translate(0, 7, 0), glowMaterial(1), 16);
    this.arcs = new Batch(new BoxGeometry(1, 1, 1), glowMaterial(1), 240);
    this.acid = new Batch(new IcosahedronGeometry(0.24, 0), new MeshBasicMaterial({ color: 0xffffff }), 40);
    this.cars = new Batch(new BoxGeometry(2.16, 1.05, 3.38), new MeshLambertMaterial({ color: 0x2f6fd0, flatShading: true }), 4);
    this.molotovs = new Batch(new CylinderGeometry(0.12, 0.14, 0.42, 6), glowMaterial(0.9), 8);
    this.flames = new Batch(new ConeGeometry(0.28, 0.9, 5).translate(0, 0.45, 0), glowMaterial(0.85), 160);
    this.tornados = new Batch(new ConeGeometry(1, 1.6, 7).translate(0, 0.8, 0), glowMaterial(0.55), 12);
    this.lanes = new Batch(new BoxGeometry(0.45, 0.05, 1), glowMaterial(0.8), 4);

    this.shockwaveMat = glowMaterial(0.85);
    this.shockwaveMat.color.setHex(PALETTE.cyan);
    this.shockwaveMat.side = DoubleSide;
    this.shockwave = new Mesh(new RingGeometry(0.82, 1, 64, 1, 0, Math.PI).rotateX(-Math.PI / 2), this.shockwaveMat);
    this.shockwave.position.set(0, 0.4, 0);
    this.shockwave.visible = false;
    this.shockwave.frustumCulled = false;

    const ringMat = glowMaterial(1);
    ringMat.color.setHex(PALETTE.cyan);
    this.reticleRing = new Mesh(dashedRing(), ringMat);
    this.reticleDot = new Mesh(new CircleGeometry(0.13, 16).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: 0xffffff, fog: false }));
    this.aimPositions = new BufferAttribute(new Float32Array(6), 3);
    const lineGeo = new BufferGeometry();
    lineGeo.setAttribute('position', this.aimPositions);
    this.aimLine = new Line(
      lineGeo,
      new LineDashedMaterial({ color: 0xffffff, dashSize: 0.45, gapSize: 0.3, transparent: true, opacity: AIM_LINE_OPACITY, depthWrite: false }),
    );
    this.aimLine.frustumCulled = false;
    for (const o of [this.reticleRing, this.reticleDot, this.aimLine]) {
      o.visible = false;
    }
  }

  get objects(): Object3D[] {
    return [
      this.discs.mesh,
      this.rings.mesh,
      this.bullets.mesh,
      this.fireShells.mesh,
      this.fireCores.mesh,
      this.icicles.mesh,
      this.acid.mesh,
      this.molotovs.mesh,
      this.flames.mesh,
      this.tornados.mesh,
      this.lanes.mesh,
      this.cars.mesh,
      this.flashes.mesh,
      this.bolts.mesh,
      this.arcs.mesh,
      this.muzzles.mesh,
      this.shockwave,
      this.reticleRing,
      this.reticleDot,
      this.aimLine,
    ];
  }

  /** `run` null hides everything (menu). `muzzle` is the hero's rifle tip in world space. */
  update(run: Run | null, muzzle: Vector3, time: number, dt: number): void {
    const batches = [this.bullets, this.fireShells, this.fireCores, this.icicles, this.muzzles, this.flashes, this.rings, this.discs, this.bolts, this.arcs, this.acid, this.cars, this.molotovs, this.flames, this.tornados, this.lanes];
    for (const b of batches) {
      b.begin();
    }
    if (run) {
      this.projectiles(run, dt);
      this.blasts(run, time);
      this.lightning(run);
      this.acidBalls(run);
      this.telegraphs(run, time);
      const gun = run.gunLevel;
      const muzzleScale = gun >= 5 ? 1.42 : gun >= 1 ? 1.21 : 1;
      const muzzleLife = gun >= 5 ? 0.1 : gun >= 1 ? 0.09 : 0.08;
      for (const m of run.muzzles) {
        const fade = 1 - m.t / muzzleLife;
        this.c.setHex(PALETTE.muzzle).multiplyScalar(Math.max(0.3, fade));
        const s = 0.95 * muzzleScale * (0.9 + ((m.angle * 1000) % 1) * 0.25);
        this.muzzles.push(muzzle.x, muzzle.y, muzzle.z, -run.aimAngle, 0, (m.angle * 977) % Math.PI, s, s, s, this.c);
        if (m.t < 0.04) {
          this.c.setHex(0xffffff).multiplyScalar(0.7 * (1 - m.t / 0.04));
          const bloom = (gun >= 3 ? 0.7 : 0.55) * muzzleScale;
          this.muzzles.push(muzzle.x, muzzle.y, muzzle.z, -run.aimAngle, 0, 0, bloom, bloom, bloom, this.c);
        }
      }
      this.impacts(run);
    }
    for (const b of batches) {
      b.end();
    }
    this.updateShockwave(run);
    this.updateReticle(run, muzzle, time);
  }

  private projectiles(run: Run, dt: number): void {
    this.emberAcc += dt;
    const emit = this.emberAcc >= 1 / 40;
    if (emit) {
      this.emberAcc = 0;
    }
    for (const p of run.projectiles) {
      if (!p.alive) {
        continue;
      }
      const yaw = -heading(p);
      switch (p.kind) {
        case 'bullet':
        case 'shard': {
          const blast = p.gun?.blast ?? false;
          this.c.setHex(p.kind === 'shard' ? PALETTE.shard : blast ? PALETTE.blastRound : BULLET_COLORS[p.element]);
          const gun = run.gunLevel;
          const thick = p.kind === 'shard' ? 0.75 : gun >= 5 ? 1.43 : gun >= 1 ? 1.21 : 1;
          this.bullets.push(p.x, BULLET_Y, p.z, yaw, 0, 0, thick, thick, p.kind === 'shard' ? 0.7 : 1, this.c);
          const speed = Math.hypot(p.vx, p.vz) || 1;
          this.c.multiplyScalar(0.4);
          this.bullets.push(p.x - (p.vx / speed) * 0.9, BULLET_Y, p.z - (p.vz / speed) * 0.9, yaw, 0, 0, thick * 0.65, thick * 0.65, 0.4, this.c);
          break;
        }
        case 'fireball':
        case 'ember': {
          const s = p.kind === 'ember' ? 0.45 : 1;
          const pulse = 1 + Math.sin(p.traveled * 3) * 0.06;
          this.c.setHex(PALETTE.fireShell);
          this.fireShells.push(p.x, 1.2, p.z, p.traveled, p.traveled * 0.7, 0, s * pulse, s * pulse, s * pulse, this.c);
          this.c.setHex(PALETTE.fireCore);
          this.fireCores.push(p.x, 1.2, p.z, 0, 0, 0, s, s, s, this.c);
          if (emit) {
            this.particles.burst('ember', p.x, 1.2, p.z + 0.4);
          }
          break;
        }
        case 'icicle':
        case 'ice_shard': {
          const s = p.kind === 'ice_shard' ? 0.42 : 1;
          this.c.setHex(p.kind === 'ice_shard' ? PALETTE.iceLight : 0x8ee8ff);
          this.icicles.push(p.x, BULLET_Y, p.z, yaw, 0, p.traveled * 2, s, s, s, this.c);
          break;
        }
        case 'ram': {
          if (p.delay > 0) {
            break;
          }
          this.c.setHex(0xffffff);
          this.cars.push(p.x, 0.55, p.z, yaw, 0, 0, 1, 1, 1, this.c);
          if (emit) {
            this.particles.burst('crit', p.x, 0.7, p.z + 1.2, 2);
          }
          break;
        }
        case 'molotov': {
          const k = Math.min(1, p.traveled / Math.max(0.4, p.range));
          const y = 0.5 + Math.sin(k * Math.PI) * 2.6;
          this.c.setHex(PALETTE.fireShell);
          this.molotovs.push(p.x, y, p.z, p.traveled * 6, p.traveled * 4, 0, 1, 1, 1, this.c);
          if (emit) {
            this.particles.burst('ember', p.x, y, p.z);
          }
          break;
        }
      }
    }
  }

  /** Swaps the box placeholder for prop_armored_car.glb. A missing file keeps the box and warns once. */
  async loadCar(cache: { get(path: string): Promise<BufferGeometry> }, palette: Texture | null): Promise<boolean> {
    try {
      const geo = await cache.get('assets/models/prop_armored_car.glb');
      const mesh = this.cars.mesh;
      mesh.geometry.dispose();
      (mesh.material as MeshLambertMaterial).dispose();
      mesh.geometry = geo;
      mesh.material = paletteMaterial(palette, 0x2f6fd0);
      return true;
    } catch (err) {
      console.warn('[zombie-blaster] armored car GLB unavailable, using fallback geometry:', err);
      return false;
    }
  }

  private blasts(run: Run, time: number): void {
    for (const ex of run.explosions) {
      const color = ex.element === 'fire' ? PALETTE.explosion : ex.element === 'ice' ? PALETTE.ice : ex.element === 'electric' ? PALETTE.arcEdge : PALETTE.explosion;
      if (ex.big && ex.t < 0.05) {
        const s = ex.radius * (0.35 + (ex.t / 0.05) * 0.3);
        this.c.setRGB(1, 1, 1);
        this.flashes.push(ex.x, 0.8, ex.z, 0, 0, 0, s, s * 0.8, s, this.c);
      } else if (!ex.big && ex.t < 0.18) {
        const k = ex.t / 0.18;
        const s = ex.radius * (0.3 + 0.35 * k);
        this.c.setHex(color).multiplyScalar(1 - k);
        this.flashes.push(ex.x, 0.7, ex.z, 0, 0, 0, s, s * 0.7, s, this.c);
      }
      const grow = Math.min(ex.t / 0.35, 1);
      const r = ex.radius * (1 - (1 - grow) * (1 - grow)) + 0.1;
      this.c.setHex(color).multiplyScalar(Math.max(0, 1 - ex.t / 0.5));
      this.rings.push(ex.x, 0.08, ex.z, 0, 0, 0, r, 1, r, this.c);
    }
    for (const z of run.zones) {
      const fade = Math.min(1, (z.duration - z.t) / 0.3, z.t / 0.15);
      if (z.kind === 'tornado') {
        const spin = z.flaming ? PALETTE.fireShell : 0x5cc6c0;
        this.c.setHex(spin).multiplyScalar(fade);
        this.rings.push(z.x, 0.06, z.z, time * 3, 0, 0, z.radius, 1, z.radius, this.c);
        for (let layer = 0; layer < 3; layer++) {
          const s = z.radius * (0.42 + layer * 0.16);
          this.c.setHex(spin).multiplyScalar(0.55 + layer * 0.15);
          this.tornados.push(z.x, 0.15 + layer * 1.05, z.z, time * (3.2 + layer) * (layer % 2 ? -1 : 1), 0, 0, s, 1.15 - layer * 0.12, s, this.c);
        }
      } else if (z.kind === 'fire') {
        const pulse = 0.75 + 0.25 * Math.sin(time * 9 + z.id);
        this.c.setHex(PALETTE.fireShell).multiplyScalar(fade * pulse);
        this.rings.push(z.x, 0.07, z.z, 0, 0, 0, z.radius, 1, z.radius, this.c);
        this.c2.setHex(PALETTE.fireGold).multiplyScalar(0.35 * fade * pulse);
        this.discs.push(z.x, 0.05, z.z, 0, 0, 0, z.radius, 1, z.radius, this.c2);
        const cones = Math.min(12, Math.max(6, Math.round(z.radius * 2)));
        for (let i = 0; i < cones; i++) {
          const a = time * 1.4 + (i / cones) * Math.PI * 2;
          const bob = 0.45 + Math.abs(Math.sin(time * 7 + i)) * 0.9;
          this.c.setHex(i % 2 ? PALETTE.fireGold : PALETTE.fireShell).multiplyScalar(fade);
          this.flames.push(z.x + Math.cos(a) * z.radius * 0.62, 0, z.z + Math.sin(a) * z.radius * 0.62, 0, a, 0, 0.7, bob, 0.7, this.c);
        }
      } else {
        const flicker = Math.sin(time * 37 + z.id) > -0.3 ? 1 : 0.35;
        this.c.setHex(PALETTE.arcCore).multiplyScalar(fade * flicker);
        this.rings.push(z.x, 0.07, z.z, time * 2, 0, 0, z.radius, 1, z.radius, this.c);
        this.c.setHex(PALETTE.arcEdge).multiplyScalar(fade * flicker);
        this.rings.push(z.x, 0.07, z.z, -time * 3, 0, 0, z.radius * 0.6, 1, z.radius * 0.6, this.c);
        this.c2.setHex(PALETTE.arcEdge).multiplyScalar(0.3 * fade);
        this.discs.push(z.x, 0.05, z.z, 0, 0, 0, z.radius, 1, z.radius, this.c2);
      }
    }
  }

  private impacts(run: Run): void {
    for (const hit of run.impacts) {
      const k = 1 - hit.t / 0.07;
      this.c.setHex(0xfff9b0).multiplyScalar(Math.max(0, k));
      this.flashes.push(hit.x, 1.05, hit.z, 0, 0, hit.t * 8, 0.5, 0.5, 0.5, this.c);
    }
  }

  private lightning(run: Run): void {
    for (const b of run.bolts) {
      if (b.t < EMP_CHARGE) {
        const k = b.t / EMP_CHARGE;
        const s = 0.35 + k * 0.75;
        this.c.setHex(0xffffff).multiplyScalar(0.9);
        this.flashes.push(b.x, 14, b.z, 0, 0, 0, s, s * 0.35, s, this.c);
        this.c.setHex(PALETTE.arcEdge).multiplyScalar(0.45);
        this.flashes.push(b.x, 14, b.z, 0, 0, 0, s * 1.6, s * 0.4, s * 1.6, this.c);
        this.boltSegment(b.x, 14, b.z, b.x, 1.2, b.z, 0.08, PALETTE.arcCore, 0.35);
      } else {
        const age = b.t - EMP_CHARGE;
        const fade = age < 0.18 ? 1 : Math.max(0, 1 - (age - 0.18) / 0.08);
        this.skyBolt(b.x, b.z, fade, b.x * 13 + b.z * 7);
        const ring = 0.4 + Math.min(age / 0.16, 1) * 2.8;
        this.c.setHex(PALETTE.arcCore).multiplyScalar(fade * 0.9);
        this.rings.push(b.x, 0.08, b.z, 0, 0, 0, ring, 1, ring, this.c);
        if (age < 0.07) {
          this.c.setHex(0xffffff);
          this.flashes.push(b.x, 1.1, b.z, 0, 0, 0, 1.4, 0.5, 1.4, this.c);
        }
      }
    }
    for (const arc of run.arcs) {
      if (arc.t < arc.delay) {
        continue;
      }
      const k = Math.max(0, 1 - (arc.t - arc.delay) / 0.14);
      for (let i = 0; i + 3 < arc.points.length; i += 2) {
        const x0 = arc.points[i] ?? 0;
        const z0 = arc.points[i + 1] ?? 0;
        const x1 = arc.points[i + 2] ?? 0;
        const z1 = arc.points[i + 3] ?? 0;
        this.jagged(x0, z0, x1, z1, k);
      }
    }
  }

  /** Jagged pillar from Y=20 down to the target. Stable per bolt so it does not shimmer every frame. */
  private skyBolt(x: number, z: number, fade: number, seed: number): void {
    const segments = 6;
    let px = x;
    let py = 20;
    let pz = z;
    for (let s = 1; s <= segments; s++) {
      const t = s / segments;
      const y = 20 + (1 - 20) * t;
      const j = s === segments ? 0 : (this.hash(seed + s) - 0.5) * 0.9;
      const j2 = s === segments ? 0 : (this.hash(seed + s + 4) - 0.5) * 0.9;
      const qx = x + j;
      const qz = z + j2;
      this.boltSegment(px, py, pz, qx, y, qz, 0.5, PALETTE.arcEdge, 0.65 * fade);
      this.boltSegment(px, py, pz, qx, y, qz, 0.22, 0xffffff, fade);
      if (s === 3) {
        this.boltSegment(qx, y, qz, qx + 1.8, 0.4, qz + 0.6, 0.3, PALETTE.arcEdge, 0.6 * fade);
        this.boltSegment(qx, y, qz, qx - 1.4, 0.4, qz - 1.1, 0.28, PALETTE.arcCore, 0.55 * fade);
      }
      px = qx;
      py = y;
      pz = qz;
    }
  }

  private boltSegment(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, thick: number, color: number, fade: number): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dy, dz) || 1;
    const yaw = Math.atan2(dx, dz);
    const pitch = -Math.atan2(dy, Math.hypot(dx, dz));
    this.c.setHex(color).multiplyScalar(fade);
    this.arcs.push((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, yaw, pitch, 0, thick, thick, len, this.c);
  }

  private hash(n: number): number {
    const s = Math.sin(n * 127.1) * 43758.5453;
    return s - Math.floor(s);
  }

  private jagged(x0: number, z0: number, x1: number, z1: number, k: number): void {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len;
    const nz = dx / len;
    const segments = 4;
    let px = x0;
    let pz = z0;
    let py = 1.1;
    for (let s = 1; s <= segments; s++) {
      const t = s / segments;
      const jitter = s === segments ? 0 : (Math.random() - 0.5) * 0.7;
      const qx = x0 + dx * t + nx * jitter;
      const qz = z0 + dz * t + nz * jitter;
      const qy = 1.1 + (s === segments ? 0 : (Math.random() - 0.5) * 0.4);
      const mx = (px + qx) / 2;
      const mz = (pz + qz) / 2;
      const my = (py + qy) / 2;
      const sl = Math.hypot(qx - px, qz - pz, qy - py);
      const yaw = Math.atan2(qx - px, qz - pz);
      const pitch = -Math.atan2(qy - py, Math.hypot(qx - px, qz - pz));
      this.c.setHex(PALETTE.arcEdge).multiplyScalar(0.7 * k);
      this.arcs.push(mx, my, mz, yaw, pitch, 0, 0.2, 0.2, sl, this.c);
      this.c.setHex(PALETTE.arcCore).multiplyScalar(k);
      this.arcs.push(mx, my, mz, yaw, pitch, 0, 0.07, 0.07, sl, this.c);
      px = qx;
      pz = qz;
      py = qy;
    }
  }

  private acidBalls(run: Run): void {
    this.c.setHex(PALETTE.acid);
    for (const a of run.acid) {
      if (!a.alive) {
        continue;
      }
      const prog = Math.min(Math.max((a.z - SPITTER_STOP_Z) / (-0.6 - SPITTER_STOP_Z), 0), 1);
      this.acid.push(a.x, 1.0 + Math.sin(prog * Math.PI) * 1.6, a.z, prog * 8, prog * 5, 0, 1, 1, 1, this.c);
    }
  }

  private telegraphs(run: Run, time: number): void {
    this.c.setHex(0xff3b30);
    for (const tel of run.telegraphs) {
      const k = 0.55 + 0.45 * Math.sin(time * 10);
      this.c.setHex(0xff3b30).multiplyScalar(k);
      if (tel.kind === 'lane') {
        const len = Math.max(1, Math.abs(tel.z - run.combat.wall.meleeStopZ) + Math.abs((run.boss()?.z ?? tel.z) - run.combat.wall.meleeStopZ));
        const mid = ((run.boss()?.z ?? -7) + run.combat.wall.meleeStopZ) / 2;
        this.lanes.push(tel.x, 0.07, mid, 0, 0, 0, 1, 1, len, this.c);
      } else {
        const r = 1.15 + 0.15 * Math.sin(time * 8);
        this.rings.push(tel.x, 0.07, tel.z, time * 2, 0, 0, r, 1, r, this.c);
        this.discs.push(tel.x, 0.05, tel.z, 0, 0, 0, r * 0.85, 1, r * 0.85, this.c2.setHex(0xff6b6b).multiplyScalar(0.35 * k));
      }
    }
  }

  private updateShockwave(run: Run | null): void {
    const t = run?.shockwaveT ?? -1;
    const visible = t >= 0 && t < SHOCKWAVE_GROW + SHOCKWAVE_FADE;
    this.shockwave.visible = visible;
    if (!visible) {
      return;
    }
    const r = shockwaveRadius(t);
    this.shockwave.scale.set(r, 1, r);
    this.shockwaveMat.opacity = 0.85 * (t <= SHOCKWAVE_GROW ? 1 : 1 - (t - SHOCKWAVE_GROW) / SHOCKWAVE_FADE);
  }

  private updateReticle(run: Run | null, muzzle: Vector3, time: number): void {
    const aim = run?.outcome === null ? run.aimPoint : null;
    const show = aim !== null && aim !== undefined;
    this.reticleRing.visible = show;
    this.reticleDot.visible = show;
    this.aimLine.visible = show;
    if (!aim) {
      return;
    }
    this.reticleRing.position.set(aim.x, RETICLE_Y, aim.z);
    this.reticleRing.rotation.y = time * 2.4;
    const pulse = 1 + Math.sin(time * 10) * 0.05;
    this.reticleRing.scale.setScalar(pulse);
    this.reticleDot.position.set(aim.x, RETICLE_Y + 0.005, aim.z);
    this.tip.copy(muzzle);
    const arr = this.aimPositions.array as Float32Array;
    arr[0] = this.tip.x;
    arr[1] = this.tip.y;
    arr[2] = this.tip.z;
    arr[3] = aim.x;
    arr[4] = RETICLE_Y;
    arr[5] = aim.z;
    this.aimPositions.needsUpdate = true;
    this.aimLine.computeLineDistances();
  }
}
