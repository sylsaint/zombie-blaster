import burst from '../../data/skills/burst.json';
import pierce from '../../data/skills/pierce.json';
import power from '../../data/skills/power.json';
import rapid from '../../data/skills/rapid.json';
import reinforce from '../../data/skills/reinforce.json';
import split from '../../data/skills/split_shot.json';
import { asObject, bool, num, oneOf, str } from './json';

export const SKILL_IDS = ['split', 'pierce', 'burst', 'rapid', 'power', 'reinforce'] as const;
export type SkillId = (typeof SKILL_IDS)[number];

export interface SkillSpec {
  id: SkillId;
  title: string;
  blurb: string;
  /** -1 = no cap (reinforce). */
  maxLevel: number;
  magnitude: number;
  /** Mowing cores: the first offer of a run always contains at least one. */
  core: boolean;
  spreadDegrees: number;
}

export function parseSkill(raw: unknown, source = 'skill'): SkillSpec {
  const obj = asObject(raw, source);
  const maxLevel = num(obj, 'max_level', source, { integer: true });
  return {
    id: oneOf(obj, 'effect', SKILL_IDS, source),
    title: str(obj, 'title', source),
    blurb: str(obj, 'blurb', source),
    maxLevel: maxLevel < 0 ? -1 : maxLevel,
    magnitude: num(obj, 'magnitude', source),
    core: bool(obj, 'core', source),
    spreadDegrees: num(obj, 'spread_degrees', source, { min: 0 }),
  };
}

const RAW: readonly unknown[] = [split, pierce, burst, rapid, power, reinforce];

let cache: Map<SkillId, SkillSpec> | null = null;

export function allSkills(): Map<SkillId, SkillSpec> {
  if (!cache) {
    cache = new Map();
    RAW.forEach((raw, i) => {
      const spec = parseSkill(raw, `data/skills[${i}]`);
      cache?.set(spec.id, spec);
    });
  }
  return cache;
}

export function getSkill(id: SkillId): SkillSpec {
  const spec = allSkills().get(id);
  if (!spec) {
    throw new RangeError(`no skill "${id}"`);
  }
  return spec;
}
