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
  MeshBasicMaterial,
  PlaneGeometry,
  RingGeometry,
  Vector3,
  type Object3D,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Run } from '../core/sim';
import type { Projectile } from '../core/entities';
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
    this.bullets = new Batch(new BoxGeometry(0.16, 0.16, 1.4), new MeshBasicMaterial({ color: 0xffffff, fog: false }), 720);
    this.fireShells = new Batch(new IcosahedronGeometry(0.55, 1), glowMaterial(0.9), 24);
    this.fireCores = new Batch(new IcosahedronGeometry(0.3, 1), new MeshBasicMaterial({ color: 0xffffff, fog: false }), 24);
    this.icicles = new Batch(new ConeGeometry(0.35, 1.8, 5).rotateX(-Math.PI / 2), new MeshBasicMaterial({ color: 0xffffff, fog: false }), 64);
    const muzzleMat = glowMaterial(1);
    muzzleMat.side = DoubleSide;
    this.muzzles = new Batch(muzzleStar(), muzzleMat, 8);
    this.flashes = new Batch(new IcosahedronGeometry(1, 1), glowMaterial(0.9), 48);
    this.rings = new Batch(new RingGeometry(0.86, 1, 40).rotateX(-Math.PI / 2), glowMaterial(1), 96);
    this.discs = new Batch(new CircleGeometry(1, 32).rotateX(-Math.PI / 2), glowMaterial(0.5), 24);
    this.bolts = new Batch(new CylinderGeometry(0.18, 0.35, 14, 6).translate(0, 7, 0), glowMaterial(1), 16);
    this.arcs = new Batch(new BoxGeometry(1, 1, 1), glowMaterial(1), 240);
    this.acid = new Batch(new IcosahedronGeometry(0.24, 0), new MeshBasicMaterial({ color: 0xffffff }), 40);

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
    for (const b of [this.bullets, this.fireShells, this.fireCores, this.icicles, this.muzzles, this.flashes, this.rings, this.discs, this.bolts, this.arcs, this.acid]) {
      b.begin();
    }
    if (run) {
      this.projectiles(run, dt);
      this.blasts(run, time);
      this.lightning(run);
      this.acidBalls(run);
      for (const m of run.muzzles) {
        const fade = 1 - m.t / 0.045;
        this.c.setHex(PALETTE.muzzle).multiplyScalar(Math.max(0.3, fade));
        const s = 0.9 + ((m.angle * 1000) % 1) * 0.4;
        this.muzzles.push(muzzle.x, muzzle.y, muzzle.z, -run.aimAngle, 0, (m.angle * 977) % Math.PI, s, s, s, this.c);
      }
    }
    for (const b of [this.bullets, this.fireShells, this.fireCores, this.icicles, this.muzzles, this.flashes, this.rings, this.discs, this.bolts, this.arcs, this.acid]) {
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
          const s = p.kind === 'shard' ? 0.75 : 1;
          this.bullets.push(p.x, BULLET_Y, p.z, yaw, 0, 0, s, s, s, this.c);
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
      }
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
      if (z.kind === 'fire') {
        const pulse = 0.75 + 0.25 * Math.sin(time * 9 + z.id);
        this.c.setHex(PALETTE.fireShell).multiplyScalar(fade * pulse);
        this.rings.push(z.x, 0.07, z.z, 0, 0, 0, z.radius, 1, z.radius, this.c);
        this.c2.setHex(PALETTE.fireGold).multiplyScalar(0.35 * fade * pulse);
        this.discs.push(z.x, 0.05, z.z, 0, 0, 0, z.radius, 1, z.radius, this.c2);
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

  private lightning(run: Run): void {
    for (const b of run.bolts) {
      const k = 1 - b.t / 0.12;
      this.c.setHex(PALETTE.arcCore).multiplyScalar(k);
      this.bolts.push(b.x, 0, b.z, 0, 0, 0, 1, 1, 1, this.c);
      this.c2.setHex(PALETTE.arcEdge).multiplyScalar(k * 0.8);
      this.rings.push(b.x, 0.08, b.z, 0, 0, 0, 1.2, 1, 1.2, this.c2);
    }
    for (const arc of run.arcs) {
      const k = Math.max(0, 1 - arc.t / 0.14);
      for (let i = 0; i + 3 < arc.points.length; i += 2) {
        const x0 = arc.points[i] ?? 0;
        const z0 = arc.points[i + 1] ?? 0;
        const x1 = arc.points[i + 2] ?? 0;
        const z1 = arc.points[i + 3] ?? 0;
        this.jagged(x0, z0, x1, z1, k);
      }
    }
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
