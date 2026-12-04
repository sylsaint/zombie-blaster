import { AdditiveBlending, BufferGeometry, Color, Euler, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, Vector3, type Object3D } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_PROJECTILES } from '../../src/core/sim';
import { EffectsView } from '../../src/render/effects-view';
import {
  BULLET_BODY_COLOR,
  BULLET_HEAD_CAPACITY,
  BULLET_HEAD_DIAMETER,
  BULLET_HEAD_DIAMETER_START,
  BULLET_HEAD_HARD_CAP,
  BULLET_HEAD_LENGTH,
  BULLET_HEAD_LENGTH_MAX,
  BULLET_HEAD_LENGTH_MIN,
  BULLET_SHARD_SCALE,
  BULLET_TIP_COLOR,
  BULLET_TRAIL_CAPACITY,
  GUN_DIAMETER_HIGH,
  GUN_DIAMETER_MID,
  TRACER_STOPS,
  TRAIL_FADE,
  TRAIL_LENGTH_BASE,
  TRAIL_LENGTH_MAX,
  TRAIL_REFERENCE_SPEED,
  TRAIL_WIDTH,
  bulletColors,
  bulletHeadGeometry,
  bulletTrailGeometry,
  diameterScale,
  flightYaw,
  peakGunRounds,
  tipVertexRatio,
  trailCenterBack,
  trailLength,
  trailSpan,
} from '../../src/render/bullet-visual';
import { ParticlePool } from '../../src/render/particles';
import { emptyRun } from '../helpers/data';

function sizeOf(geo: BufferGeometry): Vector3 {
  geo.computeBoundingBox();
  const box = geo.boundingBox;
  if (!box) {
    throw new Error('missing bounding box');
  }
  return box.getSize(new Vector3());
}

function namedMesh(objects: readonly Object3D[], name: string): InstancedMesh {
  const mesh = objects.find((o): o is InstancedMesh => o.name === name && (o as InstancedMesh).isInstancedMesh);
  if (!mesh) {
    throw new Error(`missing ${name}`);
  }
  return mesh;
}

function trs(mesh: InstancedMesh, index: number): { pos: Vector3; quat: Quaternion; scl: Vector3 } {
  const matrix = new Matrix4();
  mesh.getMatrixAt(index, matrix);
  const pos = new Vector3();
  const quat = new Quaternion();
  const scl = new Vector3();
  matrix.decompose(pos, quat, scl);
  return { pos, quat, scl };
}

function forwardOf(quat: Quaternion): Vector3 {
  return new Vector3(0, 0, 1).applyQuaternion(quat);
}

describe('AC-FX-08 · bullet head and tracer spec', () => {
  it('caps the head at 0.22 m inside 0.18–0.28 m and never allows a 0.50 m line', () => {
    expect(BULLET_HEAD_LENGTH).toBeCloseTo(0.22);
    expect(BULLET_HEAD_LENGTH).toBeGreaterThanOrEqual(BULLET_HEAD_LENGTH_MIN);
    expect(BULLET_HEAD_LENGTH).toBeLessThanOrEqual(BULLET_HEAD_LENGTH_MAX);
    expect(BULLET_HEAD_LENGTH_MAX).toBeLessThanOrEqual(BULLET_HEAD_HARD_CAP);
    expect(BULLET_HEAD_HARD_CAP).toBe(0.5);
    expect(BULLET_HEAD_DIAMETER_START).toBe(0.12);
    expect(BULLET_HEAD_DIAMETER).toBeGreaterThanOrEqual(BULLET_HEAD_DIAMETER_START);

    const size = sizeOf(bulletHeadGeometry());
    expect(size.z).toBeCloseTo(BULLET_HEAD_LENGTH, 3);
    expect(size.z).toBeGreaterThanOrEqual(BULLET_HEAD_LENGTH_MIN);
    expect(size.z).toBeLessThanOrEqual(BULLET_HEAD_LENGTH_MAX);
    expect(size.z).toBeLessThanOrEqual(BULLET_HEAD_HARD_CAP);
    expect(size.x).toBeCloseTo(BULLET_HEAD_DIAMETER, 3);
    expect(size.y).toBeCloseTo(BULLET_HEAD_DIAMETER, 3);
    expect(Math.max(size.x, size.y, size.z)).toBeLessThan(1.5);
  });

  it('drops the 2 m solid bar: the head is a short slug and the tracer is a flat strip', () => {
    const head = bulletHeadGeometry();
    const trail = bulletTrailGeometry();
    expect(head.type).not.toBe('BoxGeometry');
    expect(trail.type).not.toBe('BoxGeometry');
    const headSize = sizeOf(head);
    const trailSize = sizeOf(trail);
    expect(headSize.z).not.toBeCloseTo(2);
    expect(Math.max(headSize.x, headSize.y, headSize.z)).toBeLessThan(0.5);
    expect(trailSize.y).toBeLessThan(1e-4);
    expect(trailSize.x).toBeCloseTo(TRAIL_WIDTH, 3);
    expect(trailSize.z).toBeCloseTo(TRAIL_LENGTH_BASE, 3);
    expect(trailSize.z).toBeLessThan(1.5);
    const headMin = Math.min(headSize.x, headSize.y, headSize.z);
    expect(headMin).toBeGreaterThan(0.05);
    expect(Math.min(trailSize.x, trailSize.y, trailSize.z)).toBeLessThan(0.001);
  });

  it('stretches the tracer from 1.2 m up to the 1.8–2.2 m band and fades the tail', () => {
    expect(TRAIL_WIDTH).toBeGreaterThanOrEqual(0.1);
    expect(TRAIL_WIDTH).toBeLessThanOrEqual(0.14);
    expect(trailLength(0)).toBeCloseTo(TRAIL_LENGTH_BASE);
    expect(trailLength(TRAIL_REFERENCE_SPEED)).toBeCloseTo(TRAIL_LENGTH_MAX);
    expect(trailLength(TRAIL_REFERENCE_SPEED)).toBeGreaterThanOrEqual(1.8);
    expect(trailLength(TRAIL_REFERENCE_SPEED)).toBeLessThanOrEqual(2.2);
    expect(trailLength(100)).toBeCloseTo(TRAIL_LENGTH_MAX);
    expect(trailLength(TRAIL_REFERENCE_SPEED / 2)).toBeCloseTo((TRAIL_LENGTH_BASE + TRAIL_LENGTH_MAX) / 2);
    expect(TRAIL_FADE).toBeCloseTo(0.08);
    expect(TRACER_STOPS[0]?.u).toBe(0);
    expect(TRACER_STOPS[0]?.alpha).toBe(0);
    const last = TRACER_STOPS[TRACER_STOPS.length - 1];
    expect(last?.u).toBe(1);
    expect(last?.alpha).toBe(1);
    for (let i = 1; i < TRACER_STOPS.length; i++) {
      const prev = TRACER_STOPS[i - 1];
      const stop = TRACER_STOPS[i];
      expect(stop && prev && stop.u).toBeGreaterThan(prev?.u ?? 1);
      expect(stop && prev && stop.alpha).toBeGreaterThan(prev?.alpha ?? 1);
    }

    const geo = bulletTrailGeometry();
    const pos = geo.getAttribute('position');
    const uv = geo.getAttribute('uv');
    let maxZ = -Infinity;
    let minZ = Infinity;
    let uAtMax = 0;
    let uAtMin = 1;
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i);
      if (z >= maxZ) {
        maxZ = z;
        uAtMax = uv.getX(i);
      }
      if (z <= minZ) {
        minZ = z;
        uAtMin = uv.getX(i);
      }
    }
    expect(uAtMax).toBeCloseTo(1);
    expect(uAtMin).toBeCloseTo(0);
  });

  it('recolours fire, ice, and electric, and keeps a brass body with a #FFF6D0 tip', () => {
    expect(bulletColors('physical')).toEqual({ head: BULLET_BODY_COLOR, trail: BULLET_BODY_COLOR });
    expect(BULLET_BODY_COLOR).toBe(0xe8c36a);
    expect(BULLET_TIP_COLOR).toBe(0xfff6d0);
    expect(bulletColors('fire')).toEqual({ head: 0xff6b35, trail: 0xff6b35 });
    expect(bulletColors('physical', true)).toEqual({ head: 0xff6b35, trail: 0xff6b35 });
    expect(bulletColors('ice').head).toBe(0x4cc9f0);
    expect(bulletColors('ice').trail).not.toBe(bulletColors('fire').trail);
    expect(bulletColors('electric').head).toBe(0x8a7cff);
    const body = new Color(BULLET_BODY_COLOR);
    const [r, g, b] = tipVertexRatio();
    const tip = new Color(body.r * r, body.g * g, body.b * b);
    expect(tip.getHex()).toBe(BULLET_TIP_COLOR);
    const geo = bulletHeadGeometry();
    const pos = geo.getAttribute('position');
    const col = geo.getAttribute('color');
    let maxI = 0;
    let minI = 0;
    for (let i = 1; i < pos.count; i++) {
      if (pos.getZ(i) > pos.getZ(maxI)) {
        maxI = i;
      }
      if (pos.getZ(i) < pos.getZ(minI)) {
        minI = i;
      }
    }
    expect(col.getX(minI)).toBeCloseTo(1);
    expect(col.getY(minI)).toBeCloseTo(1);
    expect(col.getZ(minI)).toBeCloseTo(1);
    expect(col.getX(maxI)).toBeCloseTo(r);
    expect(col.getY(maxI)).toBeCloseTo(g);
    expect(col.getZ(maxI)).toBeCloseTo(b);
  });

  it('scales diameter for gun affixes and split shots, and never the head length', () => {
    expect(diameterScale(0, false)).toBe(1);
    expect(diameterScale(1, false)).toBe(GUN_DIAMETER_MID);
    expect(diameterScale(4, false)).toBe(GUN_DIAMETER_MID);
    expect(diameterScale(5, false)).toBe(GUN_DIAMETER_HIGH);
    expect(diameterScale(0, true)).toBe(BULLET_SHARD_SCALE);
    expect(diameterScale(5, true)).toBeCloseTo(GUN_DIAMETER_HIGH * BULLET_SHARD_SCALE);
    expect(GUN_DIAMETER_MID).toBeCloseTo(1.21);
    expect(GUN_DIAMETER_HIGH).toBeCloseTo(1.43);
    expect(trailSpan(28, false)).toBeCloseTo(TRAIL_LENGTH_MAX);
    expect(trailSpan(28, true)).toBeCloseTo(TRAIL_LENGTH_MAX * BULLET_SHARD_SCALE);
  });

  it('pools enough instances for peak burst, volley, and split without growing per shot', () => {
    const peak = peakGunRounds();
    expect(peak.heads).toBeGreaterThan(50);
    expect(BULLET_HEAD_CAPACITY).toBeGreaterThanOrEqual(MAX_PROJECTILES);
    expect(BULLET_HEAD_CAPACITY).toBeGreaterThanOrEqual(peak.heads);
    expect(BULLET_TRAIL_CAPACITY).toBeGreaterThanOrEqual(MAX_PROJECTILES * 2);
    expect(BULLET_TRAIL_CAPACITY).toBeGreaterThanOrEqual(peak.trails);
  });
});

describe('AC-FX-08 · rendered rounds', () => {
  beforeEach(() => {
    vi.stubGlobal('document', {
      createElement: () => ({ width: 0, height: 0, getContext: () => null }),
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function view(): { fx: EffectsView; heads: InstancedMesh; trails: InstancedMesh } {
    const fx = new EffectsView(new ParticlePool());
    return { fx, heads: namedMesh(fx.objects, 'bullet-head'), trails: namedMesh(fx.objects, 'bullet-trail') };
  }

  it('aligns the head with velocity, parks the tracer behind it, and recolours elements', () => {
    const run = emptyRun();
    const muzzle = new Vector3();
    run.launch({ kind: 'bullet', element: 'physical', x: 0, z: -5, vx: 0, vz: -28, range: 30, radius: 0.2, damage: 1 });
    run.launch({ kind: 'bullet', element: 'fire', x: 1, z: -5, vx: 0, vz: -28, range: 30, radius: 0.2, damage: 1 });
    run.launch({ kind: 'bullet', element: 'ice', x: 2, z: -5, vx: 0, vz: -28, range: 30, radius: 0.2, damage: 1 });
    run.launch({ kind: 'bullet', element: 'electric', x: 3, z: -5, vx: 28, vz: 0, range: 30, radius: 0.2, damage: 1 });
    run.launch({
      kind: 'bullet',
      element: 'physical',
      x: 4,
      z: -5,
      vx: 0,
      vz: -28,
      range: 30,
      radius: 0.2,
      damage: 1,
      gun: { split: 0, blast: true, frost: false, shock: false },
    });
    const { fx, heads, trails } = view();
    const before = fx.objects.length;
    fx.update(run, muzzle, 0, 0);
    expect(fx.objects.length).toBe(before);
    expect(heads.count).toBe(5);
    expect(trails.count).toBe(5);
    expect(heads.instanceMatrix.count).toBe(BULLET_HEAD_CAPACITY);
    expect(trails.instanceMatrix.count).toBe(BULLET_TRAIL_CAPACITY);

    const headMat = heads.material as MeshBasicMaterial;
    const trailMat = trails.material as MeshBasicMaterial;
    expect(headMat.vertexColors).toBe(true);
    expect(headMat.blending).not.toBe(AdditiveBlending);
    expect(trailMat.blending).toBe(AdditiveBlending);
    expect(trailMat.transparent).toBe(true);
    expect(trailMat.depthWrite).toBe(false);
    expect(trailMat.map).toBeTruthy();

    const straight = trs(heads, 0);
    expect(straight.pos.z).toBeCloseTo(-5);
    expect(straight.scl.x).toBeCloseTo(1);
    expect(straight.scl.y).toBeCloseTo(1);
    expect(straight.scl.z).toBeCloseTo(1);
    const nose = forwardOf(straight.quat);
    expect(nose.x).toBeCloseTo(0, 5);
    expect(nose.z).toBeCloseTo(-1, 5);
    const batchYaw = new Quaternion().setFromEuler(new Euler(0, flightYaw(0, -28), 0, 'YXZ'));
    expect(straight.quat.angleTo(batchYaw)).toBeLessThan(1e-5);

    const len = trailSpan(28, false);
    const trail = trs(trails, 0);
    expect(trail.pos.z).toBeCloseTo(-5 + trailCenterBack(len));
    expect(trail.pos.z).toBeGreaterThan(straight.pos.z + BULLET_HEAD_LENGTH / 2);
    expect(trail.scl.z * TRAIL_LENGTH_BASE).toBeCloseTo(len);
    expect(trail.scl.z * TRAIL_LENGTH_BASE).toBeGreaterThanOrEqual(1.8);
    expect(trail.scl.z * TRAIL_LENGTH_BASE).toBeLessThanOrEqual(2.2);
    expect(trail.scl.x * TRAIL_WIDTH).toBeCloseTo(TRAIL_WIDTH);

    const side = trs(heads, 3);
    const sideNose = forwardOf(side.quat);
    expect(sideNose.x).toBeCloseTo(1, 5);
    expect(sideNose.z).toBeCloseTo(0, 5);

    const color = new Color();
    const expectHex = (mesh: InstancedMesh, index: number, hex: number): void => {
      mesh.getColorAt(index, color);
      expect(color.getHex()).toBe(hex);
    };
    expectHex(heads, 0, BULLET_BODY_COLOR);
    expectHex(trails, 0, BULLET_BODY_COLOR);
    expectHex(heads, 1, 0xff6b35);
    expectHex(trails, 1, 0xff6b35);
    expectHex(heads, 2, 0x4cc9f0);
    expectHex(trails, 2, bulletColors('ice').trail);
    expectHex(heads, 3, 0x8a7cff);
    expectHex(trails, 3, bulletColors('electric').trail);
    expectHex(heads, 4, 0xff6b35);
    expectHex(trails, 4, 0xff6b35);
  });

  it('thickens diameter only, and draws split shots at 0.75×', () => {
    const run = emptyRun();
    run.affixLevels.power = 5;
    expect(run.gunLevel).toBe(5);
    run.launch({ kind: 'bullet', element: 'physical', x: 0, z: -4, vx: 0, vz: -28, range: 30, radius: 0.2, damage: 1 });
    run.launch({ kind: 'shard', element: 'fire', x: 1, z: -4, vx: 0, vz: -28, range: 9, radius: 0.2, damage: 1 });
    const { fx, heads, trails } = view();
    fx.update(run, new Vector3(), 0, 0);
    const fat = trs(heads, 0);
    const shard = trs(heads, 1);
    expect(fat.scl.x).toBeCloseTo(GUN_DIAMETER_HIGH);
    expect(fat.scl.y).toBeCloseTo(GUN_DIAMETER_HIGH);
    expect(fat.scl.z).toBeCloseTo(1);
    expect(fat.scl.z * BULLET_HEAD_LENGTH).toBeCloseTo(0.22);
    expect(fat.scl.z * BULLET_HEAD_LENGTH).toBeLessThanOrEqual(BULLET_HEAD_LENGTH_MAX);
    expect(shard.scl.x).toBeCloseTo(GUN_DIAMETER_HIGH * BULLET_SHARD_SCALE);
    expect(shard.scl.z).toBeCloseTo(1);
    const shardTrail = trs(trails, 1);
    expect(shardTrail.scl.x).toBeCloseTo(BULLET_SHARD_SCALE);
    expect(shardTrail.scl.z * TRAIL_LENGTH_BASE).toBeCloseTo(trailSpan(28, true));
  });

  it('recycles the head immediately and collapses the tracer over 80 ms', () => {
    const run = emptyRun();
    run.launch({ kind: 'bullet', element: 'physical', x: 0, z: -8, vx: 0, vz: -28, range: 30, radius: 0.2, damage: 1 });
    const { fx, heads, trails } = view();
    const muzzle = new Vector3();
    fx.update(run, muzzle, 0, 0);
    const full = trs(trails, 0).scl.z;
    expect(heads.count).toBe(1);
    expect(full * TRAIL_LENGTH_BASE).toBeCloseTo(trailSpan(28, false));

    run.projectiles.length = 0;
    fx.update(run, muzzle, 0, 0);
    expect(heads.count).toBe(0);
    expect(trails.count).toBe(1);
    expect(trs(trails, 0).scl.z).toBeCloseTo(full);

    fx.update(run, muzzle, 0, TRAIL_FADE / 2);
    expect(heads.count).toBe(0);
    expect(trails.count).toBe(1);
    const mid = trs(trails, 0);
    expect(mid.scl.z).toBeCloseTo(full * 0.5);
    const color = new Color();
    trails.getColorAt(0, color);
    const faded = new Color(BULLET_BODY_COLOR).multiplyScalar(0.5);
    expect(color.r).toBeCloseTo(faded.r, 5);
    expect(color.g).toBeCloseTo(faded.g, 5);
    expect(color.b).toBeCloseTo(faded.b, 5);

    fx.update(run, muzzle, 0, TRAIL_FADE / 2 + 0.001);
    expect(heads.count).toBe(0);
    expect(trails.count).toBe(0);

    run.launch({ kind: 'bullet', element: 'ice', x: 0, z: -3, vx: 0, vz: -28, range: 30, radius: 0.2, damage: 1 });
    fx.update(run, muzzle, 0, 0);
    expect(heads.count).toBe(1);
    run.projectiles.length = 0;
    fx.update(run, muzzle, 0, TRAIL_FADE);
    expect(heads.count).toBe(0);
    expect(trails.count).toBe(0);
  });

  it('keeps one head mesh and one trail mesh as the round count grows', () => {
    const run = emptyRun();
    const { fx, heads, trails } = view();
    const objects = fx.objects.length;
    run.launch({ kind: 'bullet', element: 'physical', x: 0, z: -2, vx: 0, vz: -28, range: 30, radius: 0.2, damage: 1 });
    fx.update(run, new Vector3(), 0, 0);
    for (let i = 0; i < 40; i++) {
      run.launch({ kind: 'bullet', element: 'physical', x: i * 0.1, z: -6, vx: 0, vz: -28, range: 30, radius: 0.2, damage: 1 });
    }
    fx.update(run, new Vector3(), 0, 1 / 60);
    expect(fx.objects.length).toBe(objects);
    expect(heads.count).toBe(41);
    expect(trails.count).toBe(41);
    expect(heads.instanceMatrix.count).toBe(BULLET_HEAD_CAPACITY);
    expect(trails.instanceMatrix.count).toBe(BULLET_TRAIL_CAPACITY);
    expect(fx.objects.filter((o) => o.name === 'bullet-head' || o.name === 'bullet-trail')).toHaveLength(2);
  });
});
