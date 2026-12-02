/**
 * Sky-bolt geometry for 电磁穿刺 (docs/art/web-defense-art-spec.md v0.4.1).
 * Pure data so tests can check the pillar without WebGL. The view draws each span
 * as a dark non-additive silhouette plus an additive sheath and core.
 */

export const SKY_BOLT_TOP = 20;
export const SKY_BOLT_END = 1;
export const SKY_BOLT_SEGMENTS = 6;
/** Metres the crown is shifted toward the camera (+Z) so the shaft leaves the road's vanishing point. */
export const SKY_BOLT_LEAN = 1.15;
/** Full width of the XZ zigzag (± half of this) on intermediate joints. */
export const SKY_BOLT_JITTER = 0.9;
export const BOLT_SHEATH_THICK = 0.5;
export const BOLT_SHEATH_AFTER = 0.6;
export const BOLT_CORE_THICK = 0.22;
export const BOLT_SILHOUETTE_EXTRA = 0.22;
export const BOLT_SILHOUETTE_COLOR = 0x1a1a1f;
export const BOLT_SHEATH_COLOR = 0x7b61ff;
export const BOLT_CORE_COLOR = 0xffffff;
export const STRIKE_HOLD = 0.18;
export const STRIKE_AFTER = 0.08;
export const FORK_LIFE = 0.14;
export const RING_LIFE = 0.16;
export const BLOOM_LIFE = 0.07;

export type BoltRole = 'silhouette' | 'sheath' | 'core';

export interface BoltSpan {
  role: BoltRole;
  x0: number;
  y0: number;
  z0: number;
  x1: number;
  y1: number;
  z1: number;
  thick: number;
  color: number;
  /** Additive spans encode this as colour intensity. The silhouette uses it as material opacity. */
  opacity: number;
  additive: boolean;
  fork: boolean;
}

export interface StrikeRing {
  inner: number;
  outer: number;
  opacity: number;
  color: number;
}

export function boltHash(n: number): number {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
}

function pushLayers(
  out: BoltSpan[],
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  sheathThick: number,
  opacity: number,
  sheathFactor: number,
  fork: boolean,
): void {
  const scale = fork ? 0.6 : 1;
  out.push({
    role: 'silhouette',
    x0, y0, z0, x1, y1, z1,
    thick: (sheathThick + BOLT_SILHOUETTE_EXTRA) * scale,
    color: BOLT_SILHOUETTE_COLOR,
    opacity,
    additive: false,
    fork,
  });
  out.push({
    role: 'sheath',
    x0, y0, z0, x1, y1, z1,
    thick: sheathThick * scale,
    color: BOLT_SHEATH_COLOR,
    opacity: opacity * sheathFactor,
    additive: true,
    fork,
  });
  out.push({
    role: 'core',
    x0, y0, z0, x1, y1, z1,
    thick: BOLT_CORE_THICK * scale,
    color: BOLT_CORE_COLOR,
    opacity,
    additive: true,
    fork,
  });
}

/**
 * Six jagged spans from Y=20 down to the target, crown leaned toward the camera.
 * `age` is seconds since the charge ended. Forks exist only for the first 140 ms.
 */
export function skyBoltSpans(x: number, z: number, seed: number, age: number): BoltSpan[] {
  const after = age >= STRIKE_HOLD;
  const fade = after ? Math.max(0, 1 - (age - STRIKE_HOLD) / STRIKE_AFTER) : 1;
  const opacity = after ? 0.35 * fade : 1;
  const sheathThick = after ? BOLT_SHEATH_AFTER : BOLT_SHEATH_THICK;
  const out: BoltSpan[] = [];
  let px = x;
  let py = SKY_BOLT_TOP;
  let pz = z + SKY_BOLT_LEAN;
  for (let s = 1; s <= SKY_BOLT_SEGMENTS; s++) {
    const t = s / SKY_BOLT_SEGMENTS;
    const y = SKY_BOLT_TOP + (SKY_BOLT_END - SKY_BOLT_TOP) * t;
    const along = z + SKY_BOLT_LEAN * (1 - t);
    const jx = s === SKY_BOLT_SEGMENTS ? 0 : (boltHash(seed + s) - 0.5) * SKY_BOLT_JITTER;
    const jz = s === SKY_BOLT_SEGMENTS ? 0 : (boltHash(seed + s + 4) - 0.5) * SKY_BOLT_JITTER;
    const qx = x + jx;
    const qz = along + jz;
    pushLayers(out, px, py, pz, qx, y, qz, sheathThick, opacity, after ? 1 : 0.65, false);
    if (!after && age < FORK_LIFE && (s === 2 || s === 3)) {
      const dist = s === 2 ? 1.7 : 2.3;
      const ang = boltHash(seed + 17 + s) * Math.PI * 2;
      pushLayers(out, qx, y, qz, x + Math.cos(ang) * dist, 0.4, z + Math.sin(ang) * dist, BOLT_SHEATH_THICK, 1, 0.65, true);
    }
    px = qx;
    py = y;
    pz = qz;
  }
  return out;
}

/** Ground flash ring: inner 0.15 m, outer 0.4 → 3.2 m over 160 ms, band held at 0.30 m once it fits. */
export function strikeRing(age: number): StrikeRing | null {
  if (age < 0 || age > RING_LIFE) {
    return null;
  }
  const k = age / RING_LIFE;
  const outer = 0.4 + (3.2 - 0.4) * k;
  return {
    inner: Math.max(0.15, outer - 0.3),
    outer,
    opacity: 0.9 * (1 - k),
    color: 0xb8f2ff,
  };
}
