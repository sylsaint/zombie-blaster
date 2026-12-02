import type { LevelData } from './level';

export type Outcome = 'win' | 'fail';

export interface RunSummary {
  outcome: Outcome;
  levelIndex: number;
  /** Soldiers alive at the end. */
  squadCount: number;
  /** 0..1 progress by distance; a finale counts as 1. */
  progress: number;
  /** Elite/boss skill hits that landed on the squad (★3 allows at most 1). */
  skillHits: number;
  /** Coins dropped and picked up during the run (elite gold). */
  pickupCoins: number;
  kills: number;
  distance: number;
}

export interface Reward {
  stars: number;
  coins: number;
  parts: number;
  firstClear: boolean;
  /** First three-star chest, paid separately from the normal settlement. */
  chestCoins: number;
  chestParts: number;
}

export interface LevelRecord {
  cleared: boolean;
  bestStars: number;
  threeStarChest: boolean;
}

/** progression.md: ★1 clear, ★2 headcount ≥ the level's target, ★3 at most one elite/boss skill hit. Each judged independently. */
export function starFlags(level: LevelData, run: RunSummary): [boolean, boolean, boolean] {
  if (run.outcome !== 'win') {
    return [false, false, false];
  }
  return [true, run.squadCount >= level.star2Headcount, run.skillHits <= 1];
}

export function countStars(level: LevelData, run: RunSummary): number {
  return starFlags(level, run).filter(Boolean).length;
}

export function computeReward(level: LevelData, run: RunSummary, record: LevelRecord | undefined): Reward {
  const r = level.rewards;
  if (run.outcome === 'fail') {
    const progress = Math.min(Math.max(run.progress, 0), 1);
    return {
      stars: 0,
      coins: Math.floor(r.baseClearCoins * r.failCoinRatio * progress),
      parts: 0,
      firstClear: false,
      chestCoins: 0,
      chestParts: 0,
    };
  }
  const stars = countStars(level, run);
  const multiplier = r.starCoinMultipliers[stars - 1] ?? 1;
  const firstClear = !record?.cleared;
  const chest = stars === 3 && !record?.threeStarChest;
  return {
    stars,
    coins: Math.floor(r.baseClearCoins * multiplier) + Math.max(0, Math.floor(run.pickupCoins)),
    parts: firstClear ? r.firstClearParts : 0,
    firstClear,
    chestCoins: chest ? Math.floor(r.baseClearCoins * r.threeStarChestCoinMultiplier) : 0,
    chestParts: chest ? r.threeStarChestParts : 0,
  };
}
