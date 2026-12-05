import type { CombatConfig } from './config';
import type { LevelData } from './level';

export type Outcome = 'win' | 'fail';

export interface RunSummary {
  outcome: Outcome;
  levelIndex: number;
  wallHp: number;
  wallMax: number;
  /** Waves that had started when the run ended. */
  wavesReached: number;
  waveCount: number;
  kills: number;
  time: number;
  levelUps: number;
  mode?: 'campaign' | 'infinite';
  /** Infinite mode: rounds whose boss was cleared. */
  roundsCompleted?: number;
  /** Infinite mode: the round in progress when the run ended. */
  roundReached?: number;
  maxCombo?: number;
}

export interface Reward {
  stars: number;
  coins: number;
  blueprints: number;
  firstClear: boolean;
  /** Part of `coins` that is the one-off first-clear bonus. */
  firstClearCoins: number;
}

export interface LevelRecord {
  cleared: boolean;
  bestStars: number;
}

/** Settlement lines. First-clear coins are called out inside the total so they are not read as a second payout. */
export function formatRewardLines(reward: Reward): string[] {
  const coins = reward.firstClear && reward.firstClearCoins > 0 ? `金币 +${reward.coins}（含首通 +${reward.firstClearCoins}）` : `金币 +${reward.coins}`;
  const rows = [coins];
  if (reward.blueprints > 0) {
    rows.push(`图纸 +${reward.blueprints}`);
  }
  return rows;
}

export function wallRatio(run: Pick<RunSummary, 'wallHp' | 'wallMax'>): number {
  return run.wallMax > 0 ? Math.min(Math.max(run.wallHp / run.wallMax, 0), 1) : 0;
}

/** AC-RW-01: ★1 clear, ★2 wall ≥ 50%, ★3 wall ≥ 85% at the end; 0 on a defeat. */
export function countStars(rules: CombatConfig['rewards'], run: Pick<RunSummary, 'outcome' | 'wallHp' | 'wallMax'>): number {
  if (run.outcome !== 'win' || run.wallHp <= 0) {
    return 0;
  }
  const ratio = wallRatio(run);
  const [two, three] = rules.starWallThresholds;
  return ratio >= three ? 3 : ratio >= two ? 2 : 1;
}

/**
 * progression.md §2. A win pays base coins × the star multiplier; the first clear adds the
 * level's blueprints and 100% extra coins once. A defeat pays base × 35% × waves reached / total
 * plus 1–2 blueprints (AC-RW-02).
 */
export function computeReward(rules: CombatConfig['rewards'], level: LevelData, run: RunSummary, record: LevelRecord | undefined): Reward {
  if (run.outcome === 'fail') {
    const share = run.waveCount > 0 ? Math.min(Math.max(run.wavesReached / run.waveCount, 0), 1) : 0;
    const [few, many] = rules.failBlueprints;
    return {
      stars: 0,
      coins: Math.floor(level.baseCoins * rules.failCoinRatio * share),
      blueprints: share >= 0.5 ? many : few,
      firstClear: false,
      firstClearCoins: 0,
    };
  }
  const stars = Math.max(1, countStars(rules, run));
  const coins = Math.floor(level.baseCoins * (rules.starCoinMultipliers[stars - 1] ?? 1));
  const firstClear = !record?.cleared;
  const firstClearCoins = firstClear ? Math.floor(coins * rules.firstClearCoinBonus) : 0;
  return {
    stars,
    coins: coins + firstClearCoins,
    blueprints: firstClear ? level.firstClearBlueprints : 0,
    firstClear,
    firstClearCoins,
  };
}
