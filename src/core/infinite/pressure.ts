/**
 * Infinite-mode boss pressure (infinite-boss-pressure.md, locked option A).
 * Campaign never calls these. Combat modules stay on their own deck.
 */

export const PRESSURE_SKILLS = ['SK-SAP', 'SK-FORGET'] as const;
export type PressureSkillId = (typeof PRESSURE_SKILLS)[number];

/** Rounds 1–6 draw no pressure skill. */
export const PRESSURE_START_ROUND = 7;
/** After the boss has landed and can be hit, wait this long before the telegraph. */
export const PRESSURE_DELAY = 0.5;
/** Ground telegraph. Freeze and the armored car cannot cancel it. */
export const PRESSURE_WARN = 1.5;

/** Uniform sap rolls, in percentage points (0.15 = 15%). */
export const SAP_STEPS = [0.15, 0.2, 0.25, 0.3] as const;
export const SAP_CAP = 0.45;
/** Each damage card repays this many percentage points before its own effect. */
export const SAP_REPAY = 0.15;
/** Raised inject weight while SapTotal > 0. Still not a guarantee. */
export const SAP_INJECT_CHANCE = 0.3;
/** Relearn card weight. Still not a guarantee, and misses do not raise it. */
export const RELEARN_CHANCE = 0.4;
/** Forget is illegal below this many equipped actives; the round draws sap instead. */
export const FORGET_MIN_SKILLS = 2;

/**
 * Existing ground-ring colours (docs/art/infinite-boss-pressure-fx.md).
 * Ring / fill. The ring never carries the rolled percentage.
 */
export const SAP_TINT = 0xe76f51;
export const SAP_FILL = 0x1a1a1f;
export const FORGET_TINT = 0x7b61ff;
export const FORGET_FILL = 0x6c4a7d;
export const SAP_RING_OPACITY = 0.85;
export const SAP_FILL_OPACITY = 0.28;
export const FORGET_RING_OPACITY = 0.85;
export const FORGET_FILL_OPACITY = 0.3;

/**
 * One pressure skill for this round, or null before round 7.
 * `recent` is the last one or two skills actually used (most recent last).
 * The same skill is forced off on a third consecutive round.
 * Fewer than 2 equipped actives cannot roll forget; that round is sap
 * even if the streak would rather have switched.
 */
export function drawPressureSkill(
  round: number,
  roll: number,
  recent: readonly PressureSkillId[],
  equipped: number,
): PressureSkillId | null {
  if (round < PRESSURE_START_ROUND) {
    return null;
  }
  const prev = recent[recent.length - 1];
  const prev2 = recent[recent.length - 2];
  let skill: PressureSkillId;
  if (prev && prev === prev2) {
    skill = prev === 'SK-SAP' ? 'SK-FORGET' : 'SK-SAP';
  } else {
    skill = roll < 0.5 ? 'SK-SAP' : 'SK-FORGET';
  }
  if (skill === 'SK-FORGET' && equipped < FORGET_MIN_SKILLS) {
    return 'SK-SAP';
  }
  return skill;
}

/** Maps [0, 1) onto the four sap steps, one quarter each. */
export function rollSapPoints(roll: number): number {
  const index = Math.min(SAP_STEPS.length - 1, Math.max(0, Math.floor(roll * SAP_STEPS.length)));
  return SAP_STEPS[index] ?? SAP_STEPS[0];
}

/** Keep totals on percentage points so 0.15 + 0.15 + 0.15 lands on 0, not a dust remainder. */
function snapPoints(value: number): number {
  return Math.max(0, Math.round(Math.max(0, value) * 100) / 100);
}

/** Points add. The cap clamps the total; a roll that adds nothing is still a successful cast. */
export function addSap(total: number, points: number): { total: number; increased: boolean } {
  const before = snapPoints(total);
  const next = snapPoints(Math.min(SAP_CAP, before + Math.max(0, points)));
  return { total: next, increased: next > before };
}

/** Damage-card repay. Floors at 0. Does not touch the card's own bonus. */
export function repaySap(total: number): number {
  return snapPoints(total - SAP_REPAY);
}

/** Final multiplier on player damage. 0 debt is identity. */
export function sapMultiplier(total: number): number {
  return 1 - Math.min(SAP_CAP, Math.max(0, total));
}

/**
 * Unequip one equipped active. `blocked` is the previous forget if that skill
 * is still forgotten: it cannot be rolled again while it stays forgotten.
 * Returns null when fewer than 2 actives are equipped.
 */
export function chooseForgotten(equipped: readonly string[], roll: number, blocked: string | null): string | null {
  if (equipped.length < FORGET_MIN_SKILLS) {
    return null;
  }
  const open = blocked ? equipped.filter((id) => id !== blocked) : equipped.slice();
  const pool = open.length > 0 ? open : equipped;
  if (pool.length === 0) {
    return null;
  }
  const index = Math.min(pool.length - 1, Math.max(0, Math.floor(roll * pool.length)));
  return pool[index] ?? null;
}
