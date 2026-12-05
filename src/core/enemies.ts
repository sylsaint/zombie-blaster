import { ELEMENTS, type Element } from './config';
import { asObject, bool, DataParseError, hexColor, num, obj, oneOf, str } from './json';

export const ENEMY_CATEGORIES = ['ground', 'air'] as const;
export type EnemyCategory = (typeof ENEMY_CATEGORIES)[number];

/** Low-poly model families the renderer knows how to draw (docs/art/web-defense-art-spec.md §5). */
export const ENEMY_MODELS = ['walker', 'runner', 'brute', 'mutant', 'iron'] as const;
export type EnemyModel = (typeof ENEMY_MODELS)[number];

export const ENEMY_ROLES = ['grunt', 'bomber'] as const;
export type EnemyRole = (typeof ENEMY_ROLES)[number];

export const BOSS_KINDS = ['none', 'highway', 'acid', 'iron', 'skyraker', 'twin', 'mutant'] as const;
export type BossKind = (typeof BOSS_KINDS)[number];

export interface EnemySpec {
  id: string;
  name: string;
  category: EnemyCategory;
  elite: boolean;
  hp: number;
  speed: number;
  attackDamage: number;
  attackInterval: number;
  /** Metres in front of the wall where a ranged enemy stops; 0 = melee. */
  range: number;
  xp: number;
  radius: number;
  model: EnemyModel;
  scale: number;
  tint: number;
  freezeImmune: boolean;
  /** Damage multiplier per element: 1.5 weak, 0.5 resistant (enemies.md). */
  resist: Record<Element, number>;
  /** Extra multiplier on physical *bullets* only. Armored fats are 0.7 (30% resist). */
  bulletResist: number;
  role: EnemyRole;
  boss: BossKind;
  /** Boss HP is the spec value, not the level elite HP or the grunt multiplier. */
  fixedHp: boolean;
  /** Field explosion when a bomber dies more than `minDistance` metres from the wall. */
  bomb: { radius: number; damage: number; minDistance: number } | null;
}

export function parseEnemy(raw: unknown, source = 'enemy'): EnemySpec {
  const o = asObject(raw, source);
  const resistRaw = obj(o, 'resist', source);
  const resist = Object.fromEntries(ELEMENTS.map((el) => [el, num(resistRaw, el, `${source}.resist`, { min: 0 })])) as Record<Element, number>;
  const role = o.role === undefined ? 'grunt' : oneOf(o, 'role', ENEMY_ROLES, source);
  const boss = o.boss === undefined ? 'none' : oneOf(o, 'boss', BOSS_KINDS, source);
  const bombDamage = o.bomb_damage === undefined ? 0 : num(o, 'bomb_damage', source, { min: 0 });
  return {
    id: str(o, 'id', source),
    name: str(o, 'name', source),
    category: oneOf(o, 'category', ENEMY_CATEGORIES, source),
    elite: bool(o, 'elite', source),
    hp: num(o, 'hp', source, { min: 1 }),
    speed: num(o, 'speed', source, { min: 0 }),
    attackDamage: num(o, 'attack_damage', source, { min: 0 }),
    attackInterval: num(o, 'attack_interval', source, { min: 0.05 }),
    range: num(o, 'range', source, { min: 0 }),
    xp: num(o, 'xp', source, { min: 0, integer: true }),
    radius: num(o, 'radius', source, { min: 0.05 }),
    model: oneOf(o, 'model', ENEMY_MODELS, source),
    scale: num(o, 'scale', source, { min: 0.1 }),
    tint: hexColor(o, 'tint', source),
    freezeImmune: bool(o, 'freeze_immune', source),
    resist,
    bulletResist: o.bullet_resist === undefined ? 1 : num(o, 'bullet_resist', source, { min: 0 }),
    role,
    boss,
    fixedHp: o.fixed_hp === undefined ? false : bool(o, 'fixed_hp', source),
    bomb: role === 'bomber' ? { radius: 3, damage: bombDamage, minDistance: 3 } : null,
  };
}

export function parseEnemies(raw: unknown, source = 'enemies.json'): Map<string, EnemySpec> {
  if (!Array.isArray(raw)) {
    throw new DataParseError(source, 'expected an array');
  }
  const map = new Map<string, EnemySpec>();
  raw.forEach((r, i) => {
    const spec = parseEnemy(r, `${source}[${i}]`);
    if (map.has(spec.id)) {
      throw new DataParseError(`${source}[${i}].id`, `duplicate enemy "${spec.id}"`);
    }
    map.set(spec.id, spec);
  });
  return map;
}
