import type { Rng } from './rng';
import { allSkills, SKILL_IDS, type SkillId } from './skills';

export const OFFER_SIZE = 3;

/** XP needed for the k-th in-run level-up (k from 1): 10 + 8 × (k − 1). */
export function xpForLevel(k: number): number {
  return 10 + 8 * (Math.max(1, Math.floor(k)) - 1);
}

export type SkillLevels = Record<SkillId, number>;

export function emptySkillLevels(): SkillLevels {
  return { split: 0, pierce: 0, burst: 0, rapid: 0, power: 0, reinforce: 0 };
}

export function isMaxed(id: SkillId, levels: SkillLevels): boolean {
  const spec = allSkills().get(id);
  return !spec || (spec.maxLevel >= 0 && levels[id] >= spec.maxLevel);
}

function shuffle<T>(items: T[], rng: Rng): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    const a = items[i] as T;
    items[i] = items[j] as T;
    items[j] = a;
  }
  return items;
}

/**
 * Three distinct, non-maxed cards. The first offer of a run always holds at least one mowing core
 * (split / pierce / burst) while any core is still available.
 */
export function drawOffer(rng: Rng, levels: SkillLevels, firstOffer: boolean): SkillId[] {
  const available = shuffle(
    SKILL_IDS.filter((id) => !isMaxed(id, levels)),
    rng,
  );
  const picked = available.slice(0, OFFER_SIZE);
  if (firstOffer && !picked.some((id) => allSkills().get(id)?.core)) {
    const core = available.find((id) => allSkills().get(id)?.core);
    if (core) {
      picked[rng.int(picked.length)] = core;
    }
  }
  return picked;
}
