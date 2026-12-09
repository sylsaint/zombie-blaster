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
  NormalBlending,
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
import {
  BULLET_HEAD_CAPACITY,
  BULLET_SHARD_SCALE,
  BULLET_TRAIL_CAPACITY,
  TRAIL_FADE,
  TRAIL_LENGTH_BASE,
  bulletColors,
  bulletHeadGeometry,
  bulletHeadMaterial,
  bulletTrailGeometry,
  bulletTrailMaterial,
  diameterScale,
  flightYaw,
  tracerTexture,
  trailCenterBack,
  trailSpan,
} from './bullet-visual';
import { PALETTE } from './palette';
import type { ParticlePool } from './particles';
import { skyBoltSpans, strikeRing, BLOOM_LIFE, type BoltSpan } from './sky-bolt';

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
interface RoundSnap {
  x: number;
  z: number;
  vx: number;
  vz: number;
  shard: boolean;
  gunLevel: number;
  headColor: number;
  trailColor: number;
}

interface RoundGhost {
  snap: RoundSnap;
  t: number;
}

/** Two dark-to-bright pulses across the 1.5 s warning, then hold solid. */
function pressurePulse(t: number, duration: number): number {
  const u = duration > 0 ? Math.min(1, Math.max(0, t / duration)) : 1;
  if (u >= 0.92) {
    return 1;
  }
  const arch = Math.sin(((u / 0.92) * 2 % 1) * Math.PI);
  return 0.28 + 0.72 * arch;
}

export class EffectsView {
  private readonly bulletHeads: Batch;
  private readonly bulletTrails: Batch;
  private readonly fireShells: Batch;
  private readonly fireCores: Batch;
  private readonly icicles: Batch;
  private readonly muzzles: Batch;
  private readonly flashes: Batch;
  private readonly rings: Batch;
  private readonly discs: Batch;
  private readonly bolts: Batch;
  private readonly arcs: Batch;
  private readonly boltSilhouette: Batch;
  private readonly silhouetteMat: MeshBasicMaterial;
  private readonly strikeCyan: Mesh;
  private readonly strikeCyanMat: MeshBasicMaterial;
  private readonly strikeDark: Mesh;
  private readonly strikeDarkMat: MeshBasicMaterial;
  private readonly acid: Batch;
  private readonly acidOrbs: Batch;
  private readonly barriers: Batch;
  private readonly rocks: Batch;
  private readonly spikes: Batch;
  private readonly cars: Batch;
  private readonly molotovs: Batch;
  private readonly flames: Batch;
  private readonly tornados: Batch;
  private readonly lanes: Batch;
  private readonly shockwave: Mesh;
  private readonly shockwaveMat: MeshBasicMaterial;
  private readonly reticleRing: Mesh;
  private reticleMat: MeshBasicMaterial | null = null;
  /** Seconds left on the sap “strength pulled away” pulse. No screen shake. */
  private sapLeft = 0;
  private readonly reticleDot: Mesh;
  private readonly aimLine: Line;
  private readonly aimPositions: BufferAttribute;
  private readonly c = new Color();
  private readonly c2 = new Color();
  private readonly tip = new Vector3();
  private emberAcc = 0;
  private readonly rounds = new Map<number, RoundSnap>();
  private readonly roundGhosts: RoundGhost[] = [];
  private readonly moteMark = new Map<number, number>();
  private readonly snapFree: RoundSnap[] = [];
  private snapAllocated = 0;
  private readonly ghostFree: RoundGhost[] = [];
  private ghostAllocated = 0;
  private roundRun: Run | null = null;

  constructor(private readonly particles: ParticlePool) {
    this.bulletHeads = new Batch(bulletHeadGeometry(), bulletHeadMaterial(), BULLET_HEAD_CAPACITY);
    this.bulletHeads.mesh.name = 'bullet-head';
    this.bulletTrails = new Batch(bulletTrailGeometry(), bulletTrailMaterial(tracerTexture()), BULLET_TRAIL_CAPACITY);
    this.bulletTrails.mesh.name = 'bullet-trail';
    this.bulletTrails.mesh.renderOrder = 2;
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
    this.silhouetteMat = new MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 1,
      blending: NormalBlending,
      depthWrite: false,
      fog: false,
    });
    this.boltSilhouette = new Batch(new BoxGeometry(1, 1, 1), this.silhouetteMat, 24);
    this.boltSilhouette.mesh.renderOrder = -1;
    this.strikeDarkMat = new MeshBasicMaterial({
      color: 0x1a1a1f,
      transparent: true,
      opacity: 0.7,
      blending: NormalBlending,
      depthWrite: false,
      fog: false,
      side: DoubleSide,
    });
    this.strikeCyanMat = new MeshBasicMaterial({
      color: 0xb8f2ff,
      transparent: true,
      opacity: 0.9,
      blending: NormalBlending,
      depthWrite: false,
      fog: false,
      side: DoubleSide,
    });
    this.strikeDark = new Mesh(new RingGeometry(0.07, 0.46, 40).rotateX(-Math.PI / 2), this.strikeDarkMat);
    this.strikeCyan = new Mesh(new RingGeometry(0.15, 0.4, 40).rotateX(-Math.PI / 2), this.strikeCyanMat);
    for (const ring of [this.strikeDark, this.strikeCyan]) {
      ring.visible = false;
      ring.frustumCulled = false;
    }
    this.strikeDark.renderOrder = 2;
    this.strikeCyan.renderOrder = 3;
    this.acid = new Batch(new IcosahedronGeometry(0.24, 0), new MeshBasicMaterial({ color: 0xffffff }), 40);
    this.acidOrbs = new Batch(new IcosahedronGeometry(0.22, 1), new MeshLambertMaterial({ color: 0x9ef01a, flatShading: true }), 16);
    this.barriers = new Batch(new BoxGeometry(0.16, 0.9, 0.7), new MeshLambertMaterial({ color: 0xc4b08a, flatShading: true }), 8);
    this.rocks = new Batch(new IcosahedronGeometry(0.36, 0), new MeshLambertMaterial({ color: 0x8a8175, flatShading: true }), 8);
    this.spikes = new Batch(new ConeGeometry(0.16, 0.7, 5), new MeshLambertMaterial({ color: 0x9fe9ff, flatShading: true }), 12);
    this.cars = new Batch(new BoxGeometry(2.16, 1.05, 3.38), new MeshLambertMaterial({ color: 0x2f6fd0, flatShading: true }), 4);
    this.molotovs = new Batch(new CylinderGeometry(0.12, 0.14, 0.42, 6), glowMaterial(0.9), 8);
    this.flames = new Batch(new ConeGeometry(0.28, 0.9, 5).translate(0, 0.45, 0), glowMaterial(0.85), 160);
    this.tornados = new Batch(new ConeGeometry(1, 1.6, 7).translate(0, 0.8, 0), glowMaterial(0.55), 12);
    this.lanes = new Batch(new BoxGeometry(0.45, 0.05, 1), glowMaterial(0.8), 16);

    this.shockwaveMat = glowMaterial(0.85);
    this.shockwaveMat.color.setHex(PALETTE.cyan);
    this.shockwaveMat.side = DoubleSide;
    this.shockwave = new Mesh(new RingGeometry(0.82, 1, 64, 1, 0, Math.PI).rotateX(-Math.PI / 2), this.shockwaveMat);
    this.shockwave.position.set(0, 0.4, 0);
    this.shockwave.visible = false;
    this.shockwave.frustumCulled = false;

    const ringMat = glowMaterial(1);
    ringMat.color.setHex(PALETTE.cyan);
    this.reticleMat = ringMat;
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
      this.bulletTrails.mesh,
      this.bulletHeads.mesh,
      this.fireShells.mesh,
      this.fireCores.mesh,
      this.icicles.mesh,
      this.acid.mesh,
      this.acidOrbs.mesh,
      this.barriers.mesh,
      this.rocks.mesh,
      this.spikes.mesh,
      this.molotovs.mesh,
      this.flames.mesh,
      this.tornados.mesh,
      this.lanes.mesh,
      this.cars.mesh,
      this.flashes.mesh,
      this.bolts.mesh,
      this.boltSilhouette.mesh,
      this.strikeDark,
      this.strikeCyan,
      this.arcs.mesh,
      this.muzzles.mesh,
      this.shockwave,
      this.reticleRing,
      this.reticleDot,
      this.aimLine,
    ];
  }

  /** 160 ms shrink and orange tint. Does not add trauma. */
  sapPulse(): void {
    this.sapLeft = 0.16;
  }

  private sapScale(): number {
    if (this.sapLeft <= 0) {
      return 1;
    }
    const k = this.sapLeft / 0.16;
    return 1 - 0.15 * Math.sin((1 - k) * Math.PI);
  }

  /** `run` null hides everything (menu). `muzzle` is the hero's rifle tip in world space. */
  update(run: Run | null, muzzle: Vector3, time: number, dt: number): void {
    if (this.sapLeft > 0) {
      this.sapLeft = Math.max(0, this.sapLeft - Math.max(0, dt));
    }
    this.strikeDark.visible = false;
    this.strikeCyan.visible = false;
    if (run !== this.roundRun) {
      this.releaseRoundSnaps();
      this.roundRun = run;
    }
    const batches = [this.bulletHeads, this.bulletTrails, this.fireShells, this.fireCores, this.icicles, this.muzzles, this.flashes, this.rings, this.discs, this.bolts, this.boltSilhouette, this.arcs, this.acid, this.acidOrbs, this.barriers, this.rocks, this.spikes, this.cars, this.molotovs, this.flames, this.tornados, this.lanes];
    for (const b of batches) {
      b.begin();
    }
    if (run) {
      this.projectiles(run, dt);
      this.blasts(run, time);
      this.lightning(run);
      this.acidBalls(run);
      this.skillProps(run);
      this.telegraphs(run, time);
      const gun = run.gunLevel;
      const muzzleScale = gun >= 5 ? 1.42 : gun >= 1 ? 1.21 : 1;
      const muzzleLife = gun >= 5 ? 0.1 : gun >= 1 ? 0.09 : 0.08;
      for (const m of run.muzzles) {
        const fade = 1 - m.t / muzzleLife;
        const sap = this.sapScale();
        this.c.setHex(sap < 1 ? 0xe76f51 : PALETTE.muzzle).multiplyScalar(Math.max(0.3, fade) * (0.7 + 0.3 * sap));
        const s = 0.95 * muzzleScale * (0.9 + ((m.angle * 1000) % 1) * 0.25) * sap;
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
    this.syncRounds(run, dt);
    for (const p of run.projectiles) {
      if (!p.alive) {
        continue;
      }
      const yaw = -heading(p);
      switch (p.kind) {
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

  /** Live snaps plus fading ghosts. Off-pool is allocated − live − free and stays 0 when recycling works. */
  get tracerCensus(): { live: number; free: number; allocated: number } {
    return {
      live: this.rounds.size + this.roundGhosts.length,
      free: this.snapFree.length,
      allocated: this.snapAllocated,
    };
  }

  private acquireSnap(): RoundSnap {
    const snap = this.snapFree.pop();
    if (snap) {
      return snap;
    }
    this.snapAllocated++;
    return { x: 0, z: 0, vx: 0, vz: 0, shard: false, gunLevel: 0, headColor: 0, trailColor: 0 };
  }

  private releaseSnap(snap: RoundSnap): void {
    this.snapFree.push(snap);
  }

  private acquireGhost(snap: RoundSnap, t: number): RoundGhost {
    const ghost = this.ghostFree.pop();
    if (ghost) {
      ghost.snap = snap;
      ghost.t = t;
      return ghost;
    }
    this.ghostAllocated++;
    return { snap, t };
  }

  private releaseGhost(ghost: RoundGhost): void {
    this.releaseSnap(ghost.snap);
    this.ghostFree.push(ghost);
  }

  private releaseRoundSnaps(): void {
    for (const snap of this.rounds.values()) {
      this.releaseSnap(snap);
    }
    this.rounds.clear();
    for (const ghost of this.roundGhosts) {
      this.releaseGhost(ghost);
    }
    this.roundGhosts.length = 0;
    this.moteMark.clear();
  }

  /** Live heads, live tracers, and 80 ms ghosts for rounds that died since the previous frame. */
  private syncRounds(run: Run, dt: number): void {
    for (const ghost of this.roundGhosts) {
      ghost.t += dt;
    }
    const seen = new Set<number>();
    for (const p of run.projectiles) {
      if (!p.alive || (p.kind !== 'bullet' && p.kind !== 'shard')) {
        continue;
      }
      seen.add(p.id);
      const blast = p.gun?.blast ?? false;
      const colors = bulletColors(p.element, blast);
      let snap = this.rounds.get(p.id);
      if (!snap) {
        snap = this.acquireSnap();
        this.rounds.set(p.id, snap);
      }
      snap.x = p.x;
      snap.z = p.z;
      snap.vx = p.vx;
      snap.vz = p.vz;
      snap.shard = p.kind === 'shard';
      snap.gunLevel = run.gunLevel;
      snap.headColor = colors.head;
      snap.trailColor = colors.trail;
      this.drawRound(snap, 1, true);
      this.mote(p);
    }
    for (const [id, snap] of this.rounds) {
      if (seen.has(id)) {
        continue;
      }
      this.roundGhosts.push(this.acquireGhost(snap, dt));
      this.rounds.delete(id);
      this.moteMark.delete(id);
    }
    let w = 0;
    for (const ghost of this.roundGhosts) {
      if (ghost.t < TRAIL_FADE) {
        this.roundGhosts[w++] = ghost;
      } else {
        this.releaseGhost(ghost);
      }
    }
    this.roundGhosts.length = w;
    for (const ghost of this.roundGhosts) {
      const fade = 1 - ghost.t / TRAIL_FADE;
      if (fade > 0) {
        this.drawRound(ghost.snap, fade, false);
      }
    }
  }

  /** `fade` is 1 for a live tracer and falls to 0 over TRAIL_FADE after the head is dropped. */
  private drawRound(snap: RoundSnap, fade: number, head: boolean): void {
    const yaw = flightYaw(snap.vx, snap.vz);
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    if (head) {
      const d = diameterScale(snap.gunLevel, snap.shard);
      this.c.setHex(snap.headColor);
      this.bulletHeads.push(snap.x, BULLET_Y, snap.z, yaw, 0, 0, d, d, 1, this.c);
    }
    const len = trailSpan(Math.hypot(snap.vx, snap.vz), snap.shard) * fade;
    if (!(len > 0.015)) {
      return;
    }
    const back = trailCenterBack(len);
    this.c.setHex(snap.trailColor).multiplyScalar(fade);
    const w = snap.shard ? BULLET_SHARD_SCALE : 1;
    this.bulletTrails.push(snap.x - fx * back, BULLET_Y, snap.z - fz * back, yaw, 0, 0, w, 1, len / TRAIL_LENGTH_BASE, this.c);
  }

  /** Sparse fire embers and the occasional electric spark. Ice stays a pale tracer. */
  private mote(p: Projectile): void {
    if (p.kind === 'shard' || p.traveled < 5) {
      return;
    }
    const mark = Math.floor(p.traveled / 5);
    if (this.moteMark.get(p.id) === mark) {
      return;
    }
    this.moteMark.set(p.id, mark);
    const yaw = flightYaw(p.vx, p.vz);
    const x = p.x - Math.sin(yaw) * 0.35;
    const z = p.z - Math.cos(yaw) * 0.35;
    if (p.element === 'fire' || (p.gun?.blast && p.element === 'physical')) {
      this.particles.burst('ember', x, BULLET_Y, z, 1);
    } else if (p.element === 'electric' && mark % 2 === 0) {
      this.particles.burst('electric', x, BULLET_Y, z, 1);
    }
  }

  /** Swaps the box placeholder for prop_armored_car.glb. A missing file keeps the box and warns once. */
  /** Skill props only. Elite and boss body meshes stay on the shipped files. */
  async loadSkillProps(cache: { get(path: string): Promise<BufferGeometry> }, palette: Texture | null): Promise<boolean> {
    const jobs: [Batch, string, number][] = [
      [this.barriers, 'assets/models/v05/prop_l1_barrier.glb', 0xc4b08a],
      [this.rocks, 'assets/models/v05/prop_l3_rock.glb', 0x8a8175],
      [this.acidOrbs, 'assets/models/v05/fx_acid_orb.glb', 0x9ef01a],
      [this.spikes, 'assets/models/v05/fx_ice_spike.glb', 0x9fe9ff],
    ];
    let ok = true;
    for (const [batch, path, fallback] of jobs) {
      try {
        const geo = await cache.get(path);
        const mesh = batch.mesh;
        mesh.geometry.dispose();
        (mesh.material as MeshLambertMaterial).dispose();
        mesh.geometry = geo;
        mesh.material = paletteMaterial(palette, fallback);
      } catch (err) {
        ok = false;
        console.warn(`[zombie-blaster] ${path} unavailable, using fallback geometry:`, err);
      }
    }
    return ok;
  }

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
        this.paintSkyBolt(b.x, b.z, age);
        this.paintStrikeRing(b.x, b.z, age);
        if (age < BLOOM_LIFE) {
          const k = age / BLOOM_LIFE;
          this.c.setHex(0xffffff).lerp(this.c2.setHex(PALETTE.arcCore), k);
          this.flashes.push(b.x, 1.1, b.z, 0, 0, 0, 1.4, 0.7, 1.4, this.c);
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

  /** Jagged pillar from Y=20. The dark silhouette is what stays readable against the daytime sky. */
  private paintSkyBolt(x: number, z: number, age: number): void {
    const spans = skyBoltSpans(x, z, x * 13 + z * 7, age);
    const silhouette = spans.find((span) => !span.additive);
    this.silhouetteMat.opacity = silhouette?.opacity ?? 1;
    for (const span of spans) {
      this.paintSpan(span);
    }
  }

  private paintSpan(span: BoltSpan): void {
    const dx = span.x1 - span.x0;
    const dy = span.y1 - span.y0;
    const dz = span.z1 - span.z0;
    const len = Math.hypot(dx, dy, dz) || 1;
    const yaw = Math.atan2(dx, dz);
    const pitch = -Math.atan2(dy, Math.hypot(dx, dz));
    const batch = span.additive ? this.arcs : this.boltSilhouette;
    if (span.additive) {
      this.c.setHex(span.color).multiplyScalar(span.opacity);
    } else {
      this.c.setHex(span.color);
    }
    batch.push((span.x0 + span.x1) / 2, (span.y0 + span.y1) / 2, (span.z0 + span.z1) / 2, yaw, pitch, 0, span.thick, span.thick, len, this.c);
  }

  private paintStrikeRing(x: number, z: number, age: number): void {
    const ring = strikeRing(age);
    if (!ring || ring.opacity <= 0.02) {
      return;
    }
    this.replaceRing(this.strikeDark, Math.max(0.02, ring.inner - 0.08), ring.outer + 0.08);
    this.replaceRing(this.strikeCyan, ring.inner, ring.outer);
    this.strikeDark.position.set(x, 0.07, z);
    this.strikeCyan.position.set(x, 0.09, z);
    this.strikeDarkMat.opacity = 0.72 * (ring.opacity / 0.9);
    this.strikeCyanMat.color.setHex(ring.color);
    this.strikeCyanMat.opacity = ring.opacity;
    this.strikeDark.visible = true;
    this.strikeCyan.visible = true;
  }

  private replaceRing(mesh: Mesh, inner: number, outer: number): void {
    const prev = mesh.geometry;
    mesh.geometry = new RingGeometry(inner, Math.max(inner + 0.05, outer), 40).rotateX(-Math.PI / 2);
    prev.dispose();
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
    const orb = this.c2.setHex(0xffffff);
    for (const a of run.acid) {
      if (!a.alive) {
        continue;
      }
      const prog = Math.min(Math.max((a.z - SPITTER_STOP_Z) / (-0.6 - SPITTER_STOP_Z), 0), 1);
      const y = 1.0 + Math.sin(prog * Math.PI) * 1.6;
      if (a.orb) {
        this.acidOrbs.push(a.x, y, a.z, prog * 6, prog * 4, 0, 1.7, 1.7, 1.7, orb);
      } else {
        this.acid.push(a.x, y, a.z, prog * 8, prog * 5, 0, 1, 1, 1, this.c);
      }
    }
  }

  /** 路障 / 巨石 / 冰锥. Empty batches stay hidden, so a quiet wave pays no extra draw. */
  private skillProps(run: Run): void {
    this.c.setHex(0xffffff);
    for (const p of run.props) {
      if (!p.alive) {
        continue;
      }
      const yaw = Math.atan2(p.x1 - p.x0, p.z1 - p.z0);
      if (p.kind === 'barrier') {
        this.barriers.push(p.x, p.y, p.z, yaw, 0, 0, 1, 1, 1, this.c);
      } else if (p.kind === 'rock') {
        this.rocks.push(p.x, p.y, p.z, yaw, p.t * 4, 0, 1.35, 1.35, 1.35, this.c);
      } else {
        this.spikes.push(p.x, p.y, p.z, 0, 0, 0, 1.2, 1.2, 1.2, this.c);
      }
    }
  }

  private telegraphs(run: Run, time: number): void {
    this.c.setHex(0xff3b30);
    for (const tel of run.telegraphs) {
      const pressure = tel.pressure === true;
      const k = pressure ? pressurePulse(tel.t, tel.duration) : 0.55 + 0.45 * Math.sin(time * 10);
      const tint = tel.tint ?? 0xff3b30;
      const ringOpacity = tel.ringOpacity ?? 1;
      this.c.setHex(tint).multiplyScalar(k * ringOpacity);
      if (tel.kind === 'lane' || tel.kind === 'fan') {
        const origin = run.boss()?.z ?? tel.z;
        const len = Math.max(1, Math.abs(origin - run.combat.wall.meleeStopZ));
        const mid = (origin + run.combat.wall.meleeStopZ) / 2;
        if (tel.kind === 'fan') {
          const lanes = 5;
          const half = 2.4;
          for (let i = 0; i < lanes; i++) {
            const x = tel.x - half + (2 * half * i) / (lanes - 1);
            this.lanes.push(x, 0.07, mid, 0, 0, 0, 1, 1, len, this.c);
          }
        } else {
          this.lanes.push(tel.x, 0.07, mid, 0, 0, 0, 1, 1, len, this.c);
        }
      } else {
        const r = pressure ? 1.2 : 1.15 + 0.15 * Math.sin(time * 8);
        const y = pressure ? 0.04 : 0.07;
        this.rings.push(tel.x, y, tel.z, pressure ? 0 : time * 2, 0, 0, r, 1, r, this.c);
        const fillOpacity = tel.fillOpacity ?? 0.35;
        const discOpacity = pressure ? fillOpacity / 0.5 : 0.35;
        this.discs.push(tel.x, pressure ? 0.04 : 0.05, tel.z, 0, 0, 0, r * 0.85, 1, r * 0.85, this.c2.setHex(tel.fill ?? 0xff6b6b).multiplyScalar(k * discOpacity));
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
    const sap = this.sapScale();
    const pulse = (1 + Math.sin(time * 10) * 0.05) * sap;
    this.reticleRing.scale.setScalar(pulse);
    if (this.reticleMat) {
      this.reticleMat.color.setHex(sap < 1 ? 0xe76f51 : PALETTE.cyan);
    }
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
