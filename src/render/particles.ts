import { BoxGeometry, Color, MeshBasicMaterial } from 'three';
import { Batch } from './batch';
import { PALETTE } from './palette';

/** Art spec v0.4: one shared cube pool of 280 (the oldest particle is recycled when full). */
export const PARTICLE_POOL = 280;
const GRAVITY = -14;

export type BurstKind = 'hit' | 'kill' | 'crit' | 'explosion' | 'ice' | 'electric' | 'gold' | 'ember' | 'acid' | 'wall';

interface BurstSpec {
  colors: readonly number[];
  count: readonly [number, number];
  speed: number;
  up: number;
  size: number;
  life: number;
}

export const BURSTS: Record<BurstKind, BurstSpec> = {
  hit: { colors: [PALETTE.hit], count: [5, 6], speed: 3.4, up: 2.8, size: 0.13, life: 0.4 },
  kill: { colors: [PALETTE.hit, 0x4f9a3a], count: [10, 12], speed: 5, up: 4.5, size: 0.16, life: 0.55 },
  crit: { colors: [PALETTE.crit], count: [4, 4], speed: 4.2, up: 3.5, size: 0.14, life: 0.4 },
  explosion: { colors: [PALETTE.explosion, PALETTE.fireGold], count: [12, 12], speed: 7.5, up: 6, size: 0.2, life: 0.55 },
  ice: { colors: [PALETTE.iceLight, PALETTE.ice], count: [6, 6], speed: 3.5, up: 3, size: 0.15, life: 0.45 },
  electric: { colors: [PALETTE.arcCore, PALETTE.arcEdge], count: [5, 5], speed: 5, up: 3, size: 0.1, life: 0.3 },
  gold: { colors: [PALETTE.gold, 0xfff06a], count: [24, 24], speed: 6.5, up: 7, size: 0.2, life: 0.85 },
  ember: { colors: [PALETTE.fireShell, PALETTE.fireGold], count: [1, 1], speed: 0.6, up: 0.8, size: 0.15, life: 0.28 },
  acid: { colors: [PALETTE.acid], count: [6, 6], speed: 3.5, up: 3, size: 0.13, life: 0.4 },
  wall: { colors: [0xb9b2a6, 0x8a8f96], count: [5, 5], speed: 3, up: 3.5, size: 0.16, life: 0.5 },
};

export interface Particle {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  t: number;
  life: number;
  size: number;
  color: number;
  serial: number;
}

/** Fixed-size particle pool; pure so the cap can be tested without WebGL. */
export class ParticlePool {
  readonly particles: Particle[] = [];
  private serial = 0;

  constructor(
    readonly capacity = PARTICLE_POOL,
    private readonly random: () => number = Math.random,
  ) {}

  get active(): number {
    return this.particles.length;
  }

  burst(kind: BurstKind, x: number, y: number, z: number, count?: number): void {
    const spec = BURSTS[kind];
    const [lo, hi] = spec.count;
    const n = count ?? lo + Math.floor(this.random() * (hi - lo + 1));
    for (let i = 0; i < n; i++) {
      const a = this.random() * Math.PI * 2;
      const sp = spec.speed * (0.5 + this.random() * 0.7);
      const color = spec.colors[i % spec.colors.length] ?? 0xffffff;
      this.add({
        x,
        y,
        z,
        vx: Math.cos(a) * sp,
        vy: spec.up * (0.6 + this.random() * 0.7),
        vz: Math.sin(a) * sp,
        t: 0,
        life: spec.life * (0.75 + this.random() * 0.5),
        size: spec.size,
        color,
        serial: 0,
      });
    }
  }

  private add(p: Particle): void {
    p.serial = ++this.serial;
    if (this.particles.length < this.capacity) {
      this.particles.push(p);
      return;
    }
    let oldest = 0;
    for (let i = 1; i < this.particles.length; i++) {
      if ((this.particles[i] as Particle).serial < (this.particles[oldest] as Particle).serial) {
        oldest = i;
      }
    }
    this.particles[oldest] = p;
  }

  update(dt: number): void {
    let w = 0;
    for (const p of this.particles) {
      p.t += dt;
      if (p.t >= p.life) {
        continue;
      }
      p.vy += GRAVITY * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.y < 0.05) {
        p.y = 0.05;
        p.vy *= -0.3;
        p.vx *= 0.6;
        p.vz *= 0.6;
      }
      this.particles[w++] = p;
    }
    this.particles.length = w;
  }

  clear(): void {
    this.particles.length = 0;
  }
}

/** The pool rendered as one instanced cube batch. */
export class ParticleView {
  readonly pool = new ParticlePool();
  readonly batch = new Batch(new BoxGeometry(1, 1, 1), new MeshBasicMaterial({ color: 0xffffff }), PARTICLE_POOL);
  private readonly color = new Color();

  update(dt: number): void {
    this.pool.update(dt);
    const b = this.batch;
    b.begin();
    for (const p of this.pool.particles) {
      const k = 1 - p.t / p.life;
      const s = p.size * (0.35 + 0.65 * k);
      this.color.setHex(p.color);
      b.push(p.x, p.y, p.z, p.t * 9 + p.serial, p.t * 7, 0, s, s, s, this.color);
    }
    b.end();
  }
}
