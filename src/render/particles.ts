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
  private readonly free: Particle[] = [];
  private serial = 0;

  constructor(
    readonly capacity = PARTICLE_POOL,
    private readonly random: () => number = Math.random,
  ) {
    for (let i = 0; i < capacity; i++) {
      this.free.push({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, t: 0, life: 0, size: 0, color: 0, serial: 0 });
    }
  }

  get active(): number {
    return this.particles.length;
  }

  get allocated(): number {
    return this.capacity;
  }

  get freeCount(): number {
    return this.free.length;
  }

  burst(kind: BurstKind, x: number, y: number, z: number, count?: number): void {
    const spec = BURSTS[kind];
    const [lo, hi] = spec.count;
    const n = count ?? lo + Math.floor(this.random() * (hi - lo + 1));
    for (let i = 0; i < n; i++) {
      const a = this.random() * Math.PI * 2;
      const sp = spec.speed * (0.5 + this.random() * 0.7);
      const color = spec.colors[i % spec.colors.length] ?? 0xffffff;
      const p = this.take();
      p.x = x;
      p.y = y;
      p.z = z;
      p.vx = Math.cos(a) * sp;
      p.vy = spec.up * (0.6 + this.random() * 0.7);
      p.vz = Math.sin(a) * sp;
      p.t = 0;
      p.life = spec.life * (0.75 + this.random() * 0.5);
      p.size = spec.size;
      p.color = color;
      p.serial = ++this.serial;
    }
  }

  /** Live slot, or the oldest live particle once the pool is full. Never allocates after construction. */
  private take(): Particle {
    if (this.particles.length >= this.capacity) {
      let oldest = 0;
      for (let i = 1; i < this.particles.length; i++) {
        if ((this.particles[i] as Particle).serial < (this.particles[oldest] as Particle).serial) {
          oldest = i;
        }
      }
      return this.particles[oldest] as Particle;
    }
    const p = this.free.pop();
    if (!p) {
      throw new Error('particle pool exhausted');
    }
    this.particles.push(p);
    return p;
  }

  update(dt: number): void {
    let w = 0;
    for (const p of this.particles) {
      p.t += dt;
      if (p.t >= p.life) {
        this.free.push(p);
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
    for (const p of this.particles) {
      this.free.push(p);
    }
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
