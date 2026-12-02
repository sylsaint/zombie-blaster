import { describe, expect, it } from 'vitest';
import { Rng } from '../../src/core/rng';
import { allSkills, type SkillId } from '../../src/core/skills';
import { drawOffer, emptySkillLevels, isMaxed, OFFER_SIZE, xpForLevel } from '../../src/core/upgrades';

const isCore = (id: SkillId): boolean => allSkills().get(id)?.core === true;

describe('in-run level-ups', () => {
  it('k-th level-up needs 10 + 8 × (k − 1) XP (AC-LV-01)', () => {
    expect([1, 2, 3, 4, 5].map(xpForLevel)).toEqual([10, 18, 26, 34, 42]);
  });

  it('offers three distinct cards', () => {
    const rng = new Rng(7);
    for (let i = 0; i < 200; i++) {
      const offer = drawOffer(rng, emptySkillLevels(), i === 0);
      expect(offer).toHaveLength(OFFER_SIZE);
      expect(new Set(offer).size).toBe(OFFER_SIZE);
    }
  });

  it('the first offer always holds a mowing core across 1000 seeds (AC-LV-03)', () => {
    for (let seed = 1; seed <= 1000; seed++) {
      const offer = drawOffer(new Rng(seed), emptySkillLevels(), true);
      expect(offer.some(isCore), `seed ${seed}: ${offer.join(',')}`).toBe(true);
      expect(new Set(offer).size).toBe(OFFER_SIZE);
    }
  });

  it('never offers a maxed card (AC-LV-04)', () => {
    const levels = { ...emptySkillLevels(), split: 3, pierce: 3, power: 5 };
    expect(isMaxed('split', levels)).toBe(true);
    expect(isMaxed('reinforce', { ...levels, reinforce: 99 })).toBe(false);
    const rng = new Rng(3);
    for (let i = 0; i < 300; i++) {
      const offer = drawOffer(rng, levels, i === 0);
      expect(offer).not.toContain('split');
      expect(offer).not.toContain('pierce');
      expect(offer).not.toContain('power');
    }
  });

  it('still offers the unlimited reinforce card when everything else is maxed', () => {
    const levels = { split: 3, pierce: 3, burst: 3, rapid: 5, power: 5, reinforce: 12 };
    expect(drawOffer(new Rng(1), levels, true)).toEqual(['reinforce']);
  });

  it('is deterministic for a seed', () => {
    expect(drawOffer(new Rng(42), emptySkillLevels(), false)).toEqual(drawOffer(new Rng(42), emptySkillLevels(), false));
  });
});
