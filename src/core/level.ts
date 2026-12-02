/**
 * Level data types and a validating loader for data/levels/*.json.
 * The JSON keeps the snake_case keys of the original design tables; the loader maps them to camelCase.
 */

export const GATE_KINDS = ['add', 'multiply', 'subtract', 'weapon', 'fire_rate', 'divide'] as const;
export type GateKind = (typeof GATE_KINDS)[number];

export const GATE_SIDES = ['left', 'right', 'full'] as const;
export type GateSide = (typeof GATE_SIDES)[number];

export const EVENT_KINDS = ['wave', 'gate_group', 'elite', 'elite_wall', 'finale_elite', 'boss'] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export const FORMATIONS = ['line', 'wedge'] as const;
export type Formation = (typeof FORMATIONS)[number];

export const FINALES = ['elite', 'elite_wall', 'mini_boss', 'boss'] as const;
export type Finale = (typeof FINALES)[number];

/** Minimum metres between a wave and the next gate group, so gates are never hidden behind enemies. */
export const GATE_CLEARANCE = 8;

export interface GateSpec {
  kind: GateKind;
  amount: number;
  side: GateSide;
}

export interface LevelEvent {
  /** Metres the squad has travelled when this beat triggers. */
  distance: number;
  kind: EventKind;
  enemyId: string;
  count: number;
  formation: Formation;
  gates: GateSpec[];
}

export interface LevelRewards {
  baseClearCoins: number;
  starCoinMultipliers: number[];
  firstClearParts: number;
  threeStarChestCoinMultiplier: number;
  threeStarChestParts: number;
  threeStarChestPaidSeparately: boolean;
  failCoinRatio: number;
}

export interface LevelData {
  levelIndex: number;
  chapter: number;
  title: string;
  hpMultiplier: number;
  gruntTotal: number;
  gateGroupCount: number;
  advanceEliteCount: number;
  eliteHp: number;
  finale: Finale;
  finaleEliteCount: number;
  bossHp: number;
  bossSummon: boolean;
  expectedDps: number;
  star2Headcount: number;
  rewards: LevelRewards;
  /** Sorted by ascending distance. */
  events: LevelEvent[];
}

export class LevelParseError extends Error {
  constructor(path: string, message: string) {
    super(`${path}: ${message}`);
    this.name = 'LevelParseError';
  }
}

type Json = Record<string, unknown>;

function asObject(value: unknown, path: string): Json {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new LevelParseError(path, 'expected an object');
  }
  return value as Json;
}

function num(obj: Json, key: string, path: string, opts: { min?: number; integer?: boolean } = {}): number {
  const value = obj[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new LevelParseError(`${path}.${key}`, 'expected a finite number');
  }
  if (opts.integer && !Number.isInteger(value)) {
    throw new LevelParseError(`${path}.${key}`, 'expected an integer');
  }
  if (opts.min !== undefined && value < opts.min) {
    throw new LevelParseError(`${path}.${key}`, `expected >= ${opts.min}`);
  }
  return value;
}

function str(obj: Json, key: string, path: string): string {
  const value = obj[key];
  if (typeof value !== 'string') {
    throw new LevelParseError(`${path}.${key}`, 'expected a string');
  }
  return value;
}

function bool(obj: Json, key: string, path: string): boolean {
  const value = obj[key];
  if (typeof value !== 'boolean') {
    throw new LevelParseError(`${path}.${key}`, 'expected a boolean');
  }
  return value;
}

function oneOf<T extends string>(obj: Json, key: string, allowed: readonly T[], path: string): T {
  const value = str(obj, key, path);
  if (!(allowed as readonly string[]).includes(value)) {
    throw new LevelParseError(`${path}.${key}`, `expected one of ${allowed.join(', ')}, got "${value}"`);
  }
  return value as T;
}

function arr(obj: Json, key: string, path: string): unknown[] {
  const value = obj[key];
  if (!Array.isArray(value)) {
    throw new LevelParseError(`${path}.${key}`, 'expected an array');
  }
  return value;
}

function parseGate(raw: unknown, path: string): GateSpec {
  const obj = asObject(raw, path);
  return {
    kind: oneOf(obj, 'kind', GATE_KINDS, path),
    amount: num(obj, 'amount', path),
    side: oneOf(obj, 'side', GATE_SIDES, path),
  };
}

function parseEvent(raw: unknown, path: string): LevelEvent {
  const obj = asObject(raw, path);
  const kind = oneOf(obj, 'kind', EVENT_KINDS, path);
  const gates = arr(obj, 'gates', path).map((g, i) => parseGate(g, `${path}.gates[${i}]`));
  const enemyId = str(obj, 'enemy_id', path);
  if (kind === 'gate_group' && gates.length === 0) {
    throw new LevelParseError(path, 'gate_group needs at least one gate');
  }
  if (kind !== 'gate_group' && enemyId === '') {
    throw new LevelParseError(`${path}.enemy_id`, `${kind} needs an enemy_id`);
  }
  return {
    distance: num(obj, 'distance', path, { min: 0 }),
    kind,
    enemyId,
    count: num(obj, 'count', path, { min: 0, integer: true }),
    formation: oneOf(obj, 'formation', FORMATIONS, path),
    gates,
  };
}

export function parseLevel(raw: unknown, source = 'level'): LevelData {
  const obj = asObject(raw, source);
  const events = arr(obj, 'events', source)
    .map((e, i) => parseEvent(e, `${source}.events[${i}]`))
    .sort((a, b) => a.distance - b.distance);
  return {
    levelIndex: num(obj, 'level_index', source, { min: 1, integer: true }),
    chapter: num(obj, 'chapter', source, { min: 1, integer: true }),
    title: str(obj, 'title', source),
    hpMultiplier: num(obj, 'hp_multiplier', source, { min: 0 }),
    gruntTotal: num(obj, 'grunt_total', source, { min: 0, integer: true }),
    gateGroupCount: num(obj, 'gate_group_count', source, { min: 0, integer: true }),
    advanceEliteCount: num(obj, 'advance_elite_count', source, { min: 0, integer: true }),
    eliteHp: num(obj, 'elite_hp', source, { min: 0 }),
    finale: oneOf(obj, 'finale', FINALES, source),
    finaleEliteCount: num(obj, 'finale_elite_count', source, { min: 0, integer: true }),
    bossHp: num(obj, 'boss_hp', source, { min: 0 }),
    bossSummon: bool(obj, 'boss_summon', source),
    expectedDps: num(obj, 'expected_dps', source, { min: 0 }),
    star2Headcount: num(obj, 'star2_headcount', source, { min: 0, integer: true }),
    rewards: {
      baseClearCoins: num(obj, 'base_clear_coins', source, { min: 0 }),
      starCoinMultipliers: arr(obj, 'star_coin_multipliers', source).map((v, i) => {
        if (typeof v !== 'number' || !Number.isFinite(v)) {
          throw new LevelParseError(`${source}.star_coin_multipliers[${i}]`, 'expected a finite number');
        }
        return v;
      }),
      firstClearParts: num(obj, 'first_clear_parts', source, { min: 0, integer: true }),
      threeStarChestCoinMultiplier: num(obj, 'three_star_chest_coin_multiplier', source, { min: 0 }),
      threeStarChestParts: num(obj, 'three_star_chest_parts', source, { min: 0, integer: true }),
      threeStarChestPaidSeparately: bool(obj, 'three_star_chest_paid_separately', source),
      failCoinRatio: num(obj, 'fail_coin_ratio', source, { min: 0 }),
    },
    events,
  };
}

export function gruntSpawnTotal(level: LevelData): number {
  return level.events.filter((e) => e.kind === 'wave').reduce((sum, e) => sum + e.count, 0);
}

export function gateGroups(level: LevelData): LevelEvent[] {
  return level.events.filter((e) => e.kind === 'gate_group');
}

export function finaleDistance(level: LevelData): number {
  return level.events.reduce((best, e) => Math.max(best, e.distance), 0);
}

/** True when a wave sits closer than GATE_CLEARANCE in front of a gate group. */
export function waveInsideGateClearance(level: LevelData): boolean {
  const gates = gateGroups(level);
  return level.events.some(
    (e) =>
      e.kind === 'wave' &&
      gates.some((g) => {
        const gap = g.distance - e.distance;
        return gap > 0 && gap < GATE_CLEARANCE;
      }),
  );
}
