import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  MeshBasicMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  type Texture,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Element } from '../core/config';

/**
 * AC-FX-08 / visual-identity v0.4 §5.
 * A gun round is a short head plus a separate fading tracer. The head length never grows with
 * gun affixes; the old 2 m bar is not a projectile body.
 */
export const BULLET_HEAD_LENGTH = 0.22;
export const BULLET_HEAD_LENGTH_MIN = 0.18;
export const BULLET_HEAD_LENGTH_MAX = 0.28;
/** Hard ceiling. A head must never become a line again. */
export const BULLET_HEAD_HARD_CAP = 0.5;
/** Spec starting diameter. The mesh may be thicker; it must not be longer. */
export const BULLET_HEAD_DIAMETER_START = 0.12;
/**
 * Shipped diameter. 0.12 m is only a few pixels on the 54° portrait camera, so the head is
 * thickened and the length stays 0.22 m.
 */
export const BULLET_HEAD_DIAMETER = 0.2;
export const BULLET_BODY_COLOR = 0xe8c36a;
export const BULLET_TIP_COLOR = 0xfff6d0;

export const TRAIL_WIDTH = 0.12;
export const TRAIL_LENGTH_BASE = 1.2;
/** Inside the 1.8–2.2 m stretch band. */
export const TRAIL_LENGTH_MAX = 2.0;
/** Gun speed (m/s) that fully stretches the tracer. Slower rounds stay nearer the 1.2 m base. */
export const TRAIL_REFERENCE_SPEED = 28;
/** Seconds a tracer takes to shrink and fade after the head is recycled. */
export const TRAIL_FADE = 0.08;
/** Gap so the tracer starts behind the head instead of sitting inside it. */
export const TRAIL_GAP = 0.02;

export const BULLET_SHARD_SCALE = 0.75;
/** Retargeted off the old 2 m box. These multiply diameter only. */
export const GUN_DIAMETER_MID = 1.21;
export const GUN_DIAMETER_HIGH = 1.43;

/** One head instance per live gun round. Matches the sim projectile cap. */
export const BULLET_HEAD_CAPACITY = 700;
/**
 * Live tracers plus an 80 ms ghost for every round that can die on the same step.
 * Still one instanced draw.
 */
export const BULLET_TRAIL_CAPACITY = 1400;

/** Horizontal gradient: u = 0 is the tail (alpha 0), u = 1 is the head end (opaque). */
export const TRACER_STOPS: readonly { u: number; alpha: number }[] = [
  { u: 0, alpha: 0 },
  { u: 0.22, alpha: 0.08 },
  { u: 0.55, alpha: 0.4 },
  { u: 0.82, alpha: 0.82 },
  { u: 1, alpha: 1 },
];

const TIP_LENGTH = 0.08;

/** Gun-affix thickness and the 0.75× split, applied to diameter (and tracer width), never to head length. */
export function diameterScale(gunLevel: number, shard: boolean): number {
  const gun = gunLevel >= 5 ? GUN_DIAMETER_HIGH : gunLevel >= 1 ? GUN_DIAMETER_MID : 1;
  return gun * (shard ? BULLET_SHARD_SCALE : 1);
}

/** Tracer length in metres. Base 1.2 m, stretching with speed up to TRAIL_LENGTH_MAX. */
export function trailLength(speed: number): number {
  const t = Math.min(1, Math.max(0, speed) / TRAIL_REFERENCE_SPEED);
  return TRAIL_LENGTH_BASE + (TRAIL_LENGTH_MAX - TRAIL_LENGTH_BASE) * t;
}

export function trailSpan(speed: number, shard: boolean): number {
  return trailLength(speed) * (shard ? BULLET_SHARD_SCALE : 1);
}

/** How far behind the round's centre the tracer mesh centre sits, for a tracer of `length` metres. */
export function trailCenterBack(length: number): number {
  return BULLET_HEAD_LENGTH / 2 + TRAIL_GAP + length / 2;
}

/**
 * Yaw that maps local +Z (the tip, and the opaque end of the tracer) onto (vx, vz).
 * The batch euler is YXZ, and a Y rotation sends local +Z to (sin yaw, 0, cos yaw).
 */
export function flightYaw(vx: number, vz: number): number {
  return Math.atan2(vx, vz);
}

export function bulletColors(element: Element, blast = false): { head: number; trail: number } {
  if (element === 'fire' || (blast && element === 'physical')) {
    return { head: 0xff6b35, trail: 0xff6b35 };
  }
  if (element === 'ice') {
    return { head: 0x4cc9f0, trail: 0xb8f4ff };
  }
  if (element === 'electric') {
    return { head: 0x8a7cff, trail: 0xa594ff };
  }
  return { head: BULLET_BODY_COLOR, trail: BULLET_BODY_COLOR };
}

/**
 * Tip vertices are brighter than white so instanceColor (the body / element colour) still
 * shows #FFF6D0 on a physical round, and a hotter tip on fire, ice, and electric.
 */
export function tipVertexRatio(): [number, number, number] {
  const body = new Color(BULLET_BODY_COLOR);
  const tip = new Color(BULLET_TIP_COLOR);
  return [tip.r / body.r, tip.g / body.g, tip.b / body.b];
}

function paint(geo: BufferGeometry, rgb: readonly [number, number, number]): void {
  const n = geo.getAttribute('position').count;
  const colors = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    colors[i * 3] = rgb[0];
    colors[i * 3 + 1] = rgb[1];
    colors[i * 3 + 2] = rgb[2];
  }
  geo.setAttribute('color', new BufferAttribute(colors, 3));
  geo.deleteAttribute('uv');
}

/** Short cylinder plus a cone tip. Local +Z is the nose. Length is BULLET_HEAD_LENGTH, not 2 m. */
export function bulletHeadGeometry(): BufferGeometry {
  const radius = BULLET_HEAD_DIAMETER / 2;
  const bodyLen = BULLET_HEAD_LENGTH - TIP_LENGTH;
  const body = new CylinderGeometry(radius, radius, bodyLen, 8);
  body.rotateX(Math.PI / 2);
  body.translate(0, 0, -BULLET_HEAD_LENGTH / 2 + bodyLen / 2);
  paint(body, [1, 1, 1]);

  const tip = new ConeGeometry(radius, TIP_LENGTH, 8);
  tip.rotateX(Math.PI / 2);
  tip.translate(0, 0, BULLET_HEAD_LENGTH / 2 - TIP_LENGTH / 2);
  paint(tip, tipVertexRatio());

  const merged = mergeGeometries([body, tip], false);
  if (!merged) {
    tip.dispose();
    body.computeBoundingBox();
    return body;
  }
  body.dispose();
  tip.dispose();
  merged.computeBoundingBox();
  return merged;
}

/**
 * Flat strip in the XZ plane. Width along X, length along Z, local +Z opaque (the head end).
 * A generated horizontal gradient supplies the fade; this is not a second box.
 */
export function bulletTrailGeometry(): BufferGeometry {
  const geo = new PlaneGeometry(TRAIL_WIDTH, TRAIL_LENGTH_BASE);
  geo.rotateX(Math.PI / 2);
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    uv.setXY(i, v, u);
  }
  uv.needsUpdate = true;
  geo.computeBoundingBox();
  return geo;
}

/** White strip, alpha 0 at the tail and 1 at the head end. Instance colour tints it. */
export function tracerTexture(): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 4;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createLinearGradient(0, 0, canvas.width, 0);
    for (const stop of TRACER_STOPS) {
      g.addColorStop(stop.u, `rgba(255,255,255,${stop.alpha})`);
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function bulletHeadMaterial(): MeshBasicMaterial {
  return new MeshBasicMaterial({
    color: 0xffffff,
    vertexColors: true,
    fog: false,
  });
}

export function bulletTrailMaterial(map: Texture): MeshBasicMaterial {
  return new MeshBasicMaterial({
    color: 0xffffff,
    map,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
    fog: false,
    side: DoubleSide,
  });
}

/**
 * Simultaneous gun rounds at burst 3, volley 3, pierce 3, and split 2.
 * Bullets that fly the full 30 m and shards spawned on every pierce hit are counted separately;
 * the pools also cover the sim cap (see BULLET_HEAD_CAPACITY).
 */
export function peakGunRounds(): { heads: number; trails: number } {
  const perCycle = (1 + 3) * (1 + 3);
  const interval = 0.32;
  const bulletLife = 30 / 28;
  const bullets = Math.ceil((perCycle * bulletLife) / interval);
  const shardLife = 9 / 28;
  const shardsPerBullet = 4 * 4;
  const shards = Math.ceil((perCycle / interval) * shardsPerBullet * shardLife);
  const heads = bullets + shards;
  const deathsPerSec = bullets / bulletLife + shards / shardLife;
  const ghosts = Math.ceil(deathsPerSec * TRAIL_FADE);
  return { heads, trails: heads + ghosts };
}
