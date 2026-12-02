import { asObject, DataParseError, num, numRecord, oneOf, param, str, strOrNull } from './json';

export const RARITIES = ['blue', 'purple', 'gold'] as const;
/** Card border colour: blue = numbers, purple = mechanics, gold = build-defining core. */
export type Rarity = (typeof RARITIES)[number];

/** Gun affixes have fixed behaviour in the simulation; their numbers come from affixes.json. */
export const AFFIX_IDS = ['burst', 'volley', 'power', 'pierce', 'split', 'blast_rounds', 'frost_rounds', 'shock_rounds', 'repair'] as const;
/** Gun cards that count toward 枪械 Lv and the v0.3.1 offer guarantee. Repair is a wall card. */
export const GUN_AFFIXES = ['burst', 'volley', 'power', 'pierce', 'split', 'blast_rounds', 'frost_rounds', 'shock_rounds'] as const;
/** First-offer gun-quality cards (feel-tuning §2): 连发 / 齐射 / 次级分裂. */
export const GUN_QUALITY = ['burst', 'volley', 'split'] as const;
export type AffixId = (typeof AFFIX_IDS)[number];

/** Parameters each affix must define. */
const REQUIRED_PARAMS: Record<AffixId, readonly string[]> = {
  burst: ['extra_shots', 'gap'],
  volley: ['extra_bullets', 'spread_deg'],
  power: ['damage_bonus'],
  pierce: ['pierce'],
  split: ['shards_per_level', 'damage_multiplier', 'spread_deg', 'range'],
  blast_rounds: ['radius', 'damage_multiplier'],
  frost_rounds: ['damage_bonus', 'slow', 'slow_time'],
  shock_rounds: ['chance', 'chain_targets', 'damage_multiplier', 'chain_range'],
  repair: ['heal_ratio'],
};

export interface AffixSpec {
  id: AffixId;
  name: string;
  rarity: Rarity;
  maxLevel: number;
  /** Active skill that must be learned before this affix enters the card pool (AC-SK-03). */
  requires: string | null;
  blurb: string;
  params: Readonly<Record<string, number>>;
}

export type AffixTable = ReadonlyMap<AffixId, AffixSpec>;

export function parseAffixes(raw: unknown, source = 'affixes.json'): Map<AffixId, AffixSpec> {
  if (!Array.isArray(raw)) {
    throw new DataParseError(source, 'expected an array');
  }
  const map = new Map<AffixId, AffixSpec>();
  raw.forEach((r, i) => {
    const path = `${source}[${i}]`;
    const o = asObject(r, path);
    const id = oneOf(o, 'id', AFFIX_IDS, path);
    if (map.has(id)) {
      throw new DataParseError(`${path}.id`, `duplicate affix "${id}"`);
    }
    const params = numRecord(o, 'params', path);
    for (const key of REQUIRED_PARAMS[id]) {
      param(params, key, `${path}.params`);
    }
    map.set(id, {
      id,
      name: str(o, 'name', path),
      rarity: oneOf(o, 'rarity', RARITIES, path),
      maxLevel: num(o, 'max_level', path, { min: 1, integer: true }),
      requires: strOrNull(o, 'requires', path),
      blurb: str(o, 'blurb', path),
      params,
    });
  });
  for (const id of AFFIX_IDS) {
    if (!map.has(id)) {
      throw new DataParseError(source, `missing affix "${id}"`);
    }
  }
  return map;
}

/** Typed parameter lookup; parseAffixes already guaranteed the key exists. */
export function affixParam(table: AffixTable, id: AffixId, key: string): number {
  return table.get(id)?.params[key] ?? 0;
}
