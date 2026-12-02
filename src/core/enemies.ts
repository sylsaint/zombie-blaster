import boss from '../../data/enemies/boss_mutant.json';
import elite from '../../data/enemies/enm_elite_brute.json';
import runner from '../../data/enemies/enm_runner_a.json';
import walker from '../../data/enemies/enm_walker_a.json';
import { asObject, bool, num, oneOf, str } from './json';

export const ENEMY_KINDS = ['grunt', 'elite', 'boss'] as const;
export type EnemyKind = (typeof ENEMY_KINDS)[number];

export interface EnemySpec {
  id: string;
  name: string;
  kind: EnemyKind;
  species: string;
  baseHp: number;
  speed: number;
  /** Speed once within `nearDistance` metres of the squad (elites); 0 keeps `speed`. */
  nearSpeed: number;
  nearDistance: number;
  /** Soldiers lost on contact. */
  weight: number;
  radius: number;
  xp: number;
  gold: number;
  grantsOffer: boolean;
  touchDamage: number;
  touchPeriod: number;
  slamInterval: number;
  warnTime: number;
  meshHigh: string;
  meshLow: string;
  visualScale: number;
}

export function parseEnemy(raw: unknown, source = 'enemy'): EnemySpec {
  const obj = asObject(raw, source);
  return {
    id: str(obj, 'id', source),
    name: str(obj, 'display_name', source),
    kind: oneOf(obj, 'kind', ENEMY_KINDS, source),
    species: str(obj, 'species', source),
    baseHp: num(obj, 'base_hp', source, { min: 1 }),
    speed: num(obj, 'speed', source, { min: 0 }),
    nearSpeed: num(obj, 'near_speed', source, { min: 0 }),
    nearDistance: num(obj, 'near_distance', source, { min: 0 }),
    weight: num(obj, 'weight', source, { min: 0, integer: true }),
    radius: num(obj, 'radius', source, { min: 0.05 }),
    xp: num(obj, 'xp', source, { min: 0, integer: true }),
    gold: num(obj, 'gold', source, { min: 0, integer: true }),
    grantsOffer: bool(obj, 'grants_offer', source),
    touchDamage: num(obj, 'touch_damage', source, { min: 0, integer: true }),
    touchPeriod: num(obj, 'touch_period', source, { min: 0 }),
    slamInterval: num(obj, 'slam_interval', source, { min: 0 }),
    warnTime: num(obj, 'warn_time', source, { min: 0 }),
    meshHigh: str(obj, 'mesh_high', source),
    meshLow: str(obj, 'mesh_low', source),
    visualScale: num(obj, 'visual_scale', source, { min: 0.01 }),
  };
}

const RAW: readonly unknown[] = [walker, runner, elite, boss];

let cache: Map<string, EnemySpec> | null = null;

export function allEnemies(): Map<string, EnemySpec> {
  if (!cache) {
    cache = new Map();
    RAW.forEach((raw, i) => {
      const spec = parseEnemy(raw, `data/enemies[${i}]`);
      cache?.set(spec.id, spec);
    });
  }
  return cache;
}

export function getEnemy(id: string): EnemySpec {
  const spec = allEnemies().get(id);
  if (!spec) {
    throw new RangeError(`no enemy "${id}"`);
  }
  return spec;
}
