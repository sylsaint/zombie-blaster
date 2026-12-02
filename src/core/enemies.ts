import { ELEMENTS, type Element } from './config';
import { asObject, bool, DataParseError, hexColor, num, obj, oneOf, str } from './json';

export const ENEMY_CATEGORIES = ['ground', 'air'] as const;
export type EnemyCategory = (typeof ENEMY_CATEGORIES)[number];

/** Low-poly model families the renderer knows how to draw (docs/art/web-defense-art-spec.md §5). */
export const ENEMY_MODELS = ['walker', 'runner', 'brute'] as const;
export type EnemyModel = (typeof ENEMY_MODELS)[number];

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
}

export function parseEnemy(raw: unknown, source = 'enemy'): EnemySpec {
  const o = asObject(raw, source);
  const resistRaw = obj(o, 'resist', source);
  const resist = Object.fromEntries(ELEMENTS.map((el) => [el, num(resistRaw, el, `${source}.resist`, { min: 0 })])) as Record<Element, number>;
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
