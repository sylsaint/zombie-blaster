import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AIR_FEET_HOVER_Y } from '../../src/render/enemy-pose';
import { EnemyView } from '../../src/render/enemy-view';
import {
  FLYER_BODY_LOCAL_Y,
  FLYER_BODY_WORLD_Y,
  GUN_MESH,
  GRUNT_HIGH_LOD_COUNT,
  GRUNT_LOD_DENSE_COUNT,
  GRUNT_LOD_DENSE_NEAR,
  GRUNT_LOD_DISTANCE,
  GRUNT_LOD_MID_COUNT,
  GRUNT_MESHES,
  V05_MODEL_DIR,
  flyerInstanceY,
  gruntCameraDistance,
  gruntFlashStride,
  gruntGlb,
  gruntMeshForEnemy,
  gunMeshForLevel,
  highLodIds,
  legacyEnemyGlb,
  resolveEnemyVisual,
  soldierGlb,
  soldierTier,
} from '../../src/render/v05-meshes';
import { emptyRun } from '../helpers/data';

const ROOT = path.resolve('.');
const PUBLIC_MODELS = path.join(ROOT, 'public/assets/models');
const V05_PUBLIC = path.join(PUBLIC_MODELS, 'v05');
const V05_AUTHORITATIVE = path.join(ROOT, 'assets/models/_v05');

const V3_KEEP = [
  'chr_soldier_a.glb',
  'chr_soldier_b.glb',
  'chr_soldier_c.glb',
  'enm_walker.glb',
  'enm_walker_lod1.glb',
  'enm_runner.glb',
  'enm_runner_lod1.glb',
  'enm_elite_brute.glb',
  'boss_mutant_beast.glb',
  'boss_iron_charger.glb',
  'wpn_pistol.glb',
  'wpn_rifle.glb',
  'wpn_shotgun.glb',
  'wpn_gatling.glb',
  'wpn_rocket.glb',
];

interface GlbInfo {
  tris: number;
  attributes: string[];
  materials: string[];
}

function readGlb(file: string): GlbInfo {
  const data = readFileSync(file);
  expect(data.readUInt32LE(0)).toBe(0x46546c67);
  const jsonLength = data.readUInt32LE(12);
  expect(data.readUInt32LE(16)).toBe(0x4e4f534a);
  const gltf = JSON.parse(data.subarray(20, 20 + jsonLength).toString('utf8')) as {
    materials?: { name?: string }[];
    meshes?: { primitives: { mode?: number; indices?: number; attributes: Record<string, number> }[] }[];
    accessors: { count: number }[];
  };
  let tris = 0;
  const attributes = new Set<string>();
  for (const mesh of gltf.meshes ?? []) {
    for (const prim of mesh.primitives) {
      for (const name of Object.keys(prim.attributes)) {
        attributes.add(name);
      }
      if ((prim.mode ?? 4) !== 4) {
        continue;
      }
      tris += prim.indices !== undefined ? (gltf.accessors[prim.indices]?.count ?? 0) / 3 : (gltf.accessors[prim.attributes.POSITION ?? 0]?.count ?? 0) / 3;
    }
  }
  return { tris, attributes: [...attributes].sort(), materials: (gltf.materials ?? []).map((m) => m.name ?? '') };
}

describe('v0.5 mesh paths', () => {
  it('maps gun stacks onto soldier a / b / c and leaves the v3 gun files in place', () => {
    expect(soldierTier(0)).toBe('a');
    expect(soldierTier(1)).toBe('b');
    expect(soldierTier(2)).toBe('b');
    expect(soldierTier(3)).toBe('c');
    expect(soldierTier(5)).toBe('c');
    expect(soldierGlb('a')).toBe(`${V05_MODEL_DIR}chr_soldier_a.glb`);
    expect(soldierGlb('b')).toContain('/v05/');
    expect(gunMeshForLevel(0)).toBe('rifle');
    expect(gunMeshForLevel(2)).toBe('rifle');
    expect(gunMeshForLevel(3)).toBe('mg');
    expect(gunMeshForLevel(4)).toBe('mg');
    expect(gunMeshForLevel(5)).toBe('pulse');
    expect(GUN_MESH.rifle).toBe('assets/models/wpn_rifle.glb');
    expect(GUN_MESH.mg).toBe('assets/models/wpn_gatling.glb');
    expect(GUN_MESH.pulse).toBe('assets/models/wpn_rocket.glb');
    for (const file of Object.values(GUN_MESH)) {
      expect(file.includes('/v05/')).toBe(false);
    }
  });

  it('sends the eight grunts to their own meshes and leaves elites and bosses on v3', () => {
    expect(GRUNT_MESHES).toEqual(['walker', 'runner', 'spitter', 'armored', 'flyer', 'bomber', 'ice', 'fire']);
    expect(gruntMeshForEnemy('flame')).toBe('fire');
    expect(gruntMeshForEnemy('elite')).toBeNull();
    expect(gruntMeshForEnemy('iron_boss')).toBeNull();
    expect(resolveEnemyVisual('armored', 'brute')).toEqual({ kind: 'grunt', id: 'armored' });
    expect(resolveEnemyVisual('flyer', 'runner')).toEqual({ kind: 'grunt', id: 'flyer' });
    expect(resolveEnemyVisual('spitter', 'walker')).toEqual({ kind: 'grunt', id: 'spitter' });
    expect(resolveEnemyVisual('elite', 'brute')).toEqual({ kind: 'legacy', model: 'brute' });
    expect(resolveEnemyVisual('iron_boss', 'iron')).toEqual({ kind: 'legacy', model: 'iron' });
    expect(resolveEnemyVisual('mutant_boss', 'mutant')).toEqual({ kind: 'legacy', model: 'mutant' });
    expect(resolveEnemyVisual('highway_boss', 'brute')).toEqual({ kind: 'legacy', model: 'brute' });
    expect(resolveEnemyVisual('skyraker_boss', 'brute')).toEqual({ kind: 'legacy', model: 'brute' });
    expect(gruntMeshForEnemy('highway_boss')).toBeNull();
    expect(gruntMeshForEnemy('twin_boss')).toBeNull();
    expect(gruntGlb('walker', 'high')).toBe('assets/models/v05/enm_walker.glb');
    expect(gruntGlb('walker', 'lod1')).toBe('assets/models/v05/enm_walker_lod1.glb');
    expect(gruntGlb('fire', 'lod1')).toBe('assets/models/v05/enm_fire_lod1.glb');
    expect(legacyEnemyGlb('brute')).toBe('assets/models/enm_elite_brute.glb');
    expect(legacyEnemyGlb('mutant')).toBe('assets/models/boss_mutant_beast.glb');
    expect(legacyEnemyGlb('iron')).toBe('assets/models/boss_iron_charger.glb');
  });
});

describe('grunt LOD and flyer height', () => {
  it('keeps the nearest crowd on the high mesh and the far lane on LOD1', () => {
    const near = { id: 1, x: 0, z: -2 };
    const far = { id: 2, x: 0, z: -40 };
    expect(gruntCameraDistance(near.x, near.z)).toBeLessThanOrEqual(GRUNT_LOD_DISTANCE);
    expect(gruntCameraDistance(far.x, far.z)).toBeGreaterThan(GRUNT_LOD_DISTANCE);
    expect(highLodIds([near, far])).toEqual(new Set([1]));

    const crowd = Array.from({ length: GRUNT_HIGH_LOD_COUNT + 1 }, (_, i) => ({ id: i + 1, x: 0, z: -2 }));
    const high = highLodIds(crowd);
    expect(high.size).toBe(GRUNT_HIGH_LOD_COUNT);
    expect(high.has(GRUNT_HIGH_LOD_COUNT + 1)).toBe(false);
  });

  it('drops non-focus grunts only in infinite mode once the crowd passes 72 and 108', () => {
    const near = Array.from({ length: 80 }, (_, i) => ({ id: i + 1, x: 0, z: -2 }));
    const farLocked = { id: 999, x: 0, z: -40 };
    const crowd = [...near, farLocked];
    expect(gruntCameraDistance(farLocked.x, farLocked.z)).toBeGreaterThan(GRUNT_LOD_DISTANCE);

    const quiet = highLodIds(crowd, { infinite: true, onScreen: GRUNT_LOD_MID_COUNT, lockedId: 999 });
    expect(quiet.has(999)).toBe(false);
    expect(quiet.has(1)).toBe(true);

    const campaign = highLodIds(crowd, { infinite: false, onScreen: 120, lockedId: 999 });
    expect(campaign.has(999)).toBe(false);
    expect(campaign.has(1)).toBe(true);

    const mid = highLodIds(crowd, { infinite: true, onScreen: GRUNT_LOD_MID_COUNT + 1, lockedId: 999 });
    expect(mid.has(999)).toBe(true);
    expect(mid.has(1)).toBe(true);
    expect(mid.has(80)).toBe(true);

    const packed = Array.from({ length: 120 }, (_, i) => ({ id: i + 1, x: 0, z: -2 - i * 0.05 }));
    const dense = highLodIds(packed, { infinite: true, onScreen: GRUNT_LOD_DENSE_COUNT + 1, lockedId: 120 });
    expect(dense.size).toBe(GRUNT_LOD_DENSE_NEAR + 1);
    expect(dense.has(1)).toBe(true);
    expect(dense.has(GRUNT_LOD_DENSE_NEAR)).toBe(true);
    expect(dense.has(GRUNT_LOD_DENSE_NEAR + 1)).toBe(false);
    expect(dense.has(120)).toBe(true);

    const lockedNear = highLodIds(packed, { infinite: true, onScreen: 140, lockedId: 1 });
    expect(lockedNear.size).toBe(GRUNT_LOD_DENSE_NEAR);
    expect(lockedNear.has(1)).toBe(true);
    expect(lockedNear.has(GRUNT_LOD_DENSE_NEAR + 1)).toBe(false);

    expect(gruntFlashStride(36, true)).toBe(1);
    expect(gruntFlashStride(37, false)).toBe(2);
    expect(gruntFlashStride(GRUNT_LOD_MID_COUNT, true)).toBe(2);
    expect(gruntFlashStride(GRUNT_LOD_MID_COUNT + 1, true)).toBe(2);
    expect(gruntFlashStride(GRUNT_LOD_DENSE_COUNT + 1, true)).toBe(3);
    expect(gruntFlashStride(140, false)).toBe(2);
  });

  it('places the flyer body at world Y 1.6 without planting the origin on the feet', () => {
    const scaleY = 0.95;
    const origin = flyerInstanceY(AIR_FEET_HOVER_Y, false, scaleY);
    expect(origin).toBeGreaterThan(0);
    expect(origin).toBeLessThan(AIR_FEET_HOVER_Y);
    expect(origin + FLYER_BODY_LOCAL_Y * scaleY).toBeCloseTo(FLYER_BODY_WORLD_Y);
    const bobbed = flyerInstanceY(AIR_FEET_HOVER_Y + 0.04, false, scaleY);
    expect(bobbed - origin).toBeCloseTo(0.04);
    const dying = flyerInstanceY(0.2, true, scaleY);
    expect(dying - origin).toBeCloseTo(0.2);
  });
});

describe('v0.5 files on disk', () => {
  const names = [
    ...['a', 'b', 'c'].map((tier) => `chr_soldier_${tier}.glb`),
    ...GRUNT_MESHES.flatMap((id) => [`enm_${id}.glb`, `enm_${id}_lod1.glb`]),
  ];

  it('ships 19 meshes under the authoritative dir and the Vite public dir, and keeps v3', () => {
    expect(names).toHaveLength(19);
    for (const name of names) {
      const authoritative = statSync(path.join(V05_AUTHORITATIVE, name));
      const served = statSync(path.join(V05_PUBLIC, name));
      expect(authoritative.size).toBe(served.size);
      expect(authoritative.size).toBeGreaterThan(100);
    }
    expect(statSync(path.join(V05_AUTHORITATIVE, 'report.json')).size).toBeGreaterThan(10);
    for (const name of V3_KEEP) {
      const kept = statSync(path.join(PUBLIC_MODELS, name));
      expect(kept.size).toBeGreaterThan(100);
      const replacement = path.join(V05_PUBLIC, name);
      if (names.includes(name)) {
        expect(statSync(replacement).size).not.toBe(kept.size);
      }
    }
  });

  it('matches the handoff budgets and has no VAT uv or vertex colour', () => {
    const report = JSON.parse(readFileSync(path.join(V05_AUTHORITATIVE, 'report.json'), 'utf8')) as { name: string; tris: number }[];
    expect(report).toHaveLength(19);
    for (const row of report) {
      const info = readGlb(path.join(V05_PUBLIC, `${row.name}.glb`));
      expect(info.tris).toBe(row.tris);
      expect(info.materials).toEqual(['mat_palette']);
      expect(info.attributes).toEqual(['NORMAL', 'POSITION', 'TEXCOORD_0']);
      const budget = row.name.startsWith('chr_') ? 1500 : row.name.endsWith('_lod1') ? 200 : 500;
      expect(info.tris).toBeLessThanOrEqual(budget);
      expect(info.tris).toBeGreaterThan(100);
    }
    const v3Walker = readGlb(path.join(PUBLIC_MODELS, 'enm_walker.glb'));
    expect(v3Walker.attributes).toContain('TEXCOORD_1');
    expect(v3Walker.tris).not.toBe(readGlb(path.join(V05_PUBLIC, 'enm_walker.glb')).tris);
  });
});

describe('v0.5 skill props, not the thin elite and boss bodies', () => {
  const props = ['prop_l1_barrier.glb', 'prop_l3_rock.glb', 'fx_acid_orb.glb', 'fx_ice_spike.glb'];
  const deferredBodies = [
    'enm_elite_l1_highway.glb',
    'enm_elite_l4_flyer.glb',
    'boss_l1_highway.glb',
    'boss_l4_skyraker.glb',
    'boss_l5_twincore.glb',
    'boss_iron_charger.glb',
    'boss_mutant_beast.glb',
  ];

  it('ships the four skill props in both v0.5 dirs and leaves the thin bodies unwired', () => {
    for (const name of props) {
      const authoritative = statSync(path.join(V05_AUTHORITATIVE, name));
      const served = statSync(path.join(V05_PUBLIC, name));
      expect(authoritative.size).toBe(served.size);
      expect(authoritative.size).toBeGreaterThan(100);
      const info = readGlb(path.join(V05_PUBLIC, name));
      expect(info.materials).toEqual(['mat_palette']);
    }
    for (const name of deferredBodies) {
      expect(existsSync(path.join(V05_PUBLIC, name))).toBe(false);
    }
    expect(statSync(path.join(PUBLIC_MODELS, 'boss_iron_charger.glb')).size).toBeGreaterThan(100);
    expect(statSync(path.join(PUBLIC_MODELS, 'boss_mutant_beast.glb')).size).toBeGreaterThan(100);
  });
});

describe('EnemyView batches', () => {
  beforeEach(() => {
    vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => null }) });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('instances each grunt on its own mesh, splits LOD by distance, and keeps the elite on v3', () => {
    const view = new EnemyView();
    const run = emptyRun();
    run.spawnEnemy('walker', { x: 0, z: -2 });
    run.spawnEnemy('walker', { x: 0, z: -40 });
    run.spawnEnemy('spitter', { x: 1, z: -3 });
    run.spawnEnemy('flyer', { x: -1, z: -4 });
    run.spawnEnemy('armored', { x: 1.5, z: -4 });
    run.spawnEnemy('flame', { x: -1.5, z: -5 });
    run.spawnEnemy('elite', { x: 0, z: -6 });
    view.update(run.enemies, 0);

    expect(view.placement('walker:high')?.count).toBe(1);
    expect(view.placement('walker:lod1')?.count).toBe(1);
    expect(view.placement('spitter:high')?.count).toBe(1);
    expect(view.placement('flyer:high')?.count).toBe(1);
    expect(view.placement('runner:high')).toBeNull();
    expect(view.placement('armored:high')?.count).toBe(1);
    expect(view.placement('brute')?.count).toBe(1);
    expect(view.placement('fire:high')?.count).toBe(1);
    expect(view.placement('walker:high')?.count).toBe(1);
    const flyer = view.placement('flyer:high');
    expect(flyer?.originY).toBeGreaterThan(1.5);
    expect(view.glbLoaded).toBe(false);
  });

  it('uses the low mesh for the infinite crowd past the nearest grunts and keeps the elite batch', () => {
    const view = new EnemyView();
    const run = emptyRun();
    for (let i = 0; i < 120; i++) {
      run.spawnEnemy('walker', { x: (i % 9) - 4, z: -2 - i * 0.05 });
    }
    run.spawnEnemy('elite', { x: 0, z: -6 });
    const locked = run.enemies[119]?.id ?? -1;
    view.update(run.enemies, 0, true, { infinite: true, lockedId: locked });
    const high = view.placement('walker:high')?.count ?? 0;
    const low = view.placement('walker:lod1')?.count ?? 0;
    expect(high).toBeLessThanOrEqual(GRUNT_LOD_DENSE_NEAR + 1);
    expect(high).toBeGreaterThan(0);
    expect(low).toBeGreaterThan(60);
    expect(high + low).toBe(120);
    expect(view.placement('brute')?.count).toBe(1);
  });
});
