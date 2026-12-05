/**
 * Modular infinite-mode bosses (infinite-mode.md §3.3).
 * Skills are the 10 campaign boss modules. Bodies are the 6 shipped bosses.
 * A combination is an unordered set; phase order is the stable pool order.
 */

import type { Rng } from '../rng';

export const BOSS_MODULES = [
  'SK-BARRIER',
  'SK-SLAM',
  'SK-ACID',
  'SK-ROCK',
  'SK-CHARGE',
  'SK-DIVE',
  'SK-BOMBER',
  'SK-ICE',
  'SK-FLAME',
  'SK-SHIELD',
] as const;

export type BossModuleId = (typeof BOSS_MODULES)[number];

export const MODULE_NAMES: Record<BossModuleId, string> = {
  'SK-BARRIER': '路障',
  'SK-SLAM': '砸地',
  'SK-ACID': '酸雨',
  'SK-ROCK': '投石',
  'SK-CHARGE': '冲锋',
  'SK-DIVE': '俯冲',
  'SK-BOMBER': '自爆',
  'SK-ICE': '冰柱',
  'SK-FLAME': '火焰',
  'SK-SHIELD': '护盾',
};

/** Seconds between casts. Taken from the campaign skill that owns the module. */
export const MODULE_INTERVAL: Record<BossModuleId, number> = {
  'SK-BARRIER': 5,
  'SK-SLAM': 7,
  'SK-ACID': 6,
  'SK-ROCK': 5,
  'SK-CHARGE': 8,
  'SK-DIVE': 7,
  'SK-BOMBER': 8,
  'SK-ICE': 6,
  'SK-FLAME': 6,
  'SK-SHIELD': 6,
};

export const BOSS_BODIES = [
  { id: 'highway_boss', name: '腐路领主' },
  { id: 'acid_boss', name: '酸雨巨尸' },
  { id: 'iron_boss', name: '铁甲冲锋巨尸' },
  { id: 'skyraker_boss', name: '翼膜爆裂兽' },
  { id: 'twin_boss', name: '冰火共生体' },
  { id: 'mutant_boss', name: '突变巨兽' },
] as const;

/** Second entry is an optional tint. -1 keeps the shipped body colour. */
export const BODY_TINTS: readonly (readonly [number, number])[] = [
  [-1, 0x8a9a62],
  [-1, 0x7dcf3a],
  [-1, 0xc45a4a],
  [-1, 0x7a4db8],
  [-1, 0xf0a35e],
  [-1, 0x4aa3a8],
];

export const WING_BODY_INDEX = BOSS_BODIES.findIndex((b) => b.id === 'skyraker_boss');

export interface BossKit {
  /** Phase order: index 0 is active from 100% HP. */
  modules: BossModuleId[];
  unlocked: number;
  timers: number[];
  casts: number[];
  dash: 'charge' | 'dive' | null;
}

export function comboKey(modules: readonly BossModuleId[]): string {
  return [...modules].sort().join('+');
}

/** Charge and dive cannot share a set. Every other pair of distinct modules is legal. */
export function isLegalCombo(modules: readonly BossModuleId[]): boolean {
  if (modules.length !== 2 && modules.length !== 3) {
    return false;
  }
  const set = new Set(modules);
  if (set.size !== modules.length) {
    return false;
  }
  return !(set.has('SK-CHARGE') && set.has('SK-DIVE'));
}

function combinations(k: number): BossModuleId[][] {
  const out: BossModuleId[][] = [];
  const cur: BossModuleId[] = [];
  const walk = (start: number): void => {
    if (cur.length === k) {
      const row = [...cur];
      if (isLegalCombo(row)) {
        out.push(row);
      }
      return;
    }
    for (let i = start; i < BOSS_MODULES.length; i++) {
      const id = BOSS_MODULES[i];
      if (!id) {
        continue;
      }
      cur.push(id);
      walk(i + 1);
      cur.pop();
    }
  };
  walk(0);
  return out;
}

export const LEGAL_PAIRS: readonly (readonly BossModuleId[])[] = combinations(2);
export const LEGAL_TRIOS: readonly (readonly BossModuleId[])[] = combinations(3);

/** Rounds 1–6 are always 2. From round 7, roll < 0.3 means 3. Never 0. */
export function drawSize(round: number, roll: number, legalTrios: number): 2 | 3 {
  const want: 2 | 3 = round >= 7 && roll < 0.3 ? 3 : 2;
  if (want === 3 && legalTrios <= 0) {
    return 2;
  }
  return want;
}

/** How many modules are active at this HP ratio. 2-sets: 100% / 50%. 3-sets: 100% / 65% / 35%. */
export function unlockedCount(moduleCount: number, hpRatio: number): number {
  const n = moduleCount >= 3 ? 3 : 2;
  if (n === 3) {
    if (hpRatio <= 0.35) {
      return 3;
    }
    return hpRatio <= 0.65 ? 2 : 1;
  }
  return hpRatio <= 0.5 ? 2 : 1;
}

export function shieldNeedsStrike(modules: readonly BossModuleId[]): boolean {
  return modules.includes('SK-SHIELD') && !modules.includes('SK-SLAM') && !modules.includes('SK-ACID');
}

export function createKit(modules: readonly BossModuleId[]): BossKit {
  const list = [...modules];
  return {
    modules: list,
    unlocked: 1,
    timers: list.map((id, i) => (i === 0 ? 0.6 : MODULE_INTERVAL[id])),
    casts: list.map(() => 0),
    dash: null,
  };
}

/**
 * Prefer the least-recently-used body. `lastUsed[i]` is the round it was last picked, or -1.
 * SK-DIVE prefers the membrane-wing body unless that body was the most recent pick.
 */
export function pickBodyIndex(lastUsed: readonly number[], modules: readonly BossModuleId[]): number {
  const wing = WING_BODY_INDEX;
  const recent = lastUsed.reduce((m, v) => (v > m ? v : m), -1);
  const wingJustUsed = wing >= 0 && (lastUsed[wing] ?? -1) >= 0 && lastUsed[wing] === recent;
  if (modules.includes('SK-DIVE') && !wingJustUsed && wing >= 0) {
    return wing;
  }
  let best = -1;
  for (let i = 0; i < lastUsed.length; i++) {
    if (modules.includes('SK-DIVE') && wingJustUsed && i === wing) {
      continue;
    }
    if (best < 0 || (lastUsed[i] ?? 0) < (lastUsed[best] ?? 0)) {
      best = i;
    }
  }
  return best < 0 ? 0 : best;
}

/** One run's combo deck. A set is not repeated until every legal set of that size has been used. */
export class ComboDeck {
  private readonly used2 = new Set<string>();
  private readonly used3 = new Set<string>();

  draw(rng: Rng, round: number): BossModuleId[] {
    const size = drawSize(round, rng.next(), LEGAL_TRIOS.length);
    const picked = size === 3 ? (this.take(rng, 3) ?? this.take(rng, 2)) : this.take(rng, 2);
    return picked ?? ['SK-BARRIER', 'SK-SLAM'];
  }

  private take(rng: Rng, k: 2 | 3): BossModuleId[] | null {
    const all = k === 3 ? LEGAL_TRIOS : LEGAL_PAIRS;
    if (all.length === 0) {
      return null;
    }
    const used = k === 3 ? this.used3 : this.used2;
    let pool = all.filter((row) => !used.has(comboKey(row)));
    if (pool.length === 0) {
      used.clear();
      pool = [...all];
    }
    const row = pool[rng.int(pool.length)];
    if (!row) {
      return null;
    }
    const modules = [...row];
    used.add(comboKey(modules));
    return modules;
  }
}
