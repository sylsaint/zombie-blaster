import { BOSS_BODIES, BODY_TINTS, ComboDeck, MODULE_NAMES, pickBodyIndex, type BossModuleId } from './infinite/combo';
import { PRESSURE_START_ROUND, drawPressureSkill, type PressureSkillId } from './infinite/pressure';
import { Rng } from './rng';

/**
 * Infinite mode (docs/design/infinite-mode.md). Pure numbers and the round director.
 * Campaign level tables are not an input: callers pass already-parsed base HP.
 */

/** Living grunts. Three times the ?v=70 cap of 48. Campaign keeps ONSCREEN_CAP. */
export const INFINITE_GRUNT_CAP = 144;
/** Drop the oldest queued plan past this. Three times the ?v=70 limit of 120. */
export const INFINITE_QUEUE_LIMIT = 360;
export const INFINITE_ELITE_HP_SCALE = 1.15;
export const INFINITE_BOSS_HP_SCALE = 1.25;
export const INFINITE_WAVE_B_SCALE = 1.1;
/** Each grunt wave finishes releasing inside the 4–6 s window. */
export const INFINITE_WAVE_WINDOW = 5;
export const INFINITE_ELITE_TIMEOUT = 12;
export const INFINITE_BOSS_TIMEOUT = 12;
export const INFINITE_ELITE_CLEAR = 8;
export const INFINITE_BOSS_CLEAR = 10;
export const INFINITE_OVERLAP_TIMEOUT = 20;
export const INFINITE_REST = 2;
/** Living grunts walk faster while a boss is up and the field is crowded. Bodies are not deleted. */
export const INFINITE_RUSH = 1.45;
export const INFINITE_BOSS_CROWD = 12;
export const FIREPOWER_INJECT_CHANCE = 0.15;
/** Stacks 1–5 full, 6–9 ×0.7, 10+ ×0.5. Campaign never asks for the diminished curve. */
export const POWER_DIMINISH_AT = 6;
export const POWER_DIMINISH_HARD_AT = 10;

export interface InfiniteIdentity {
  level: number;
  eliteName: string;
  bossId: string;
  bossName: string;
  /** Grunt ids taken from that chapter's ecology. The shipped `elite` body is reused for every elite name. */
  grunts: readonly string[];
}

export const INFINITE_IDENTITIES: readonly InfiniteIdentity[] = [
  { level: 1, eliteName: '腐路暴徒', bossId: 'highway_boss', bossName: '腐路领主', grunts: ['walker', 'runner'] },
  { level: 2, eliteName: '酸囊射手', bossId: 'acid_boss', bossName: '酸雨巨尸', grunts: ['walker', 'runner', 'spitter'] },
  { level: 3, eliteName: '铁骨卫士', bossId: 'iron_boss', bossName: '铁甲冲锋巨尸', grunts: ['walker', 'runner', 'spitter', 'armored'] },
  { level: 4, eliteName: '翼膜撕裂者', bossId: 'skyraker_boss', bossName: '翼膜爆裂兽', grunts: ['walker', 'runner', 'flyer', 'bomber'] },
  { level: 5, eliteName: '霜火使徒', bossId: 'twin_boss', bossName: '冰火共生体', grunts: ['armored', 'flyer', 'ice', 'flame'] },
  {
    level: 6,
    eliteName: '畸变先锋',
    bossId: 'mutant_boss',
    bossName: '突变巨兽',
    grunts: ['walker', 'runner', 'spitter', 'armored', 'flyer', 'bomber', 'ice', 'flame'],
  },
];

export const INFINITE_BOSS_IDS: readonly string[] = INFINITE_IDENTITIES.map((row) => row.bossId);

const ELITE_ID = 'elite';

export function levelIdentity(round: number): number {
  const r = Math.max(1, Math.floor(round));
  return ((r - 1) % INFINITE_IDENTITIES.length) + 1;
}

export function identityForRound(round: number): InfiniteIdentity {
  const row = INFINITE_IDENTITIES[levelIdentity(round) - 1];
  if (!row) {
    throw new Error(`missing infinite identity for round ${round}`);
  }
  return row;
}

/** R≤20: min(1.12^(R-1), 8). After that, 8 × 1.06^(R-20), with no hard cap. */
export function hpMul(round: number): number {
  const r = Math.max(1, Math.floor(round));
  if (r <= 20) {
    return Math.min(1.12 ** (r - 1), 8);
  }
  return 8 * 1.06 ** (r - 20);
}

/** min(1.08^(R-1), 5). Round 22 is the first round that sits on the cap. */
export function dmgMul(round: number): number {
  const r = Math.max(1, Math.floor(round));
  return Math.min(1.08 ** (r - 1), 5);
}

/** R≤9: min(240+75×(R-1), 840). After that, min(840+30×(R-9), 1200). Three times ?v=70. */
export function plannedGruntTotal(round: number): number {
  const r = Math.max(1, Math.floor(round));
  if (r <= 9) {
    return Math.min(240 + 75 * (r - 1), 840);
  }
  return Math.min(840 + 30 * (r - 9), 1200);
}

/** Per-wave ceiling. Three times the ?v=70 cap of 80 (infinite-mode.md §4.2). */
export const INFINITE_WAVE_CAP = 240;

/** Per-wave plan before it is scaled so the round sums to `plannedGruntTotal`. Wave index is 1-based. */
export function planCount(round: number, waveIndex: number): number {
  const r = Math.max(1, Math.floor(round));
  const wave = Math.max(1, Math.floor(waveIndex));
  return Math.min(Math.floor(36 + 12 * r + 6 * wave), INFINITE_WAVE_CAP);
}

export function gruntWaveCount(round: number): number {
  const each = Math.floor(round) <= 2 ? 2 : 3;
  return each * 2;
}

/** Integer wave sizes. They follow `planCount` shape and sum to `plannedGruntTotal`, each ≤ `INFINITE_WAVE_CAP`. */
export function wavePlans(round: number): number[] {
  const n = gruntWaveCount(round);
  const raw: number[] = [];
  for (let i = 1; i <= n; i++) {
    raw.push(planCount(round, i));
  }
  const sum = raw.reduce((total, value) => total + value, 0);
  const target = plannedGruntTotal(round);
  if (sum <= 0) {
    return raw;
  }
  const scaled = raw.map((value) => (value * target) / sum);
  const counts = scaled.map((value) => Math.floor(value));
  let left = target - counts.reduce((total, value) => total + value, 0);
  const order = scaled
    .map((value, index) => ({ index, frac: value - Math.floor(value) }))
    .sort((a, b) => b.frac - a.frac || a.index - b.index);
  for (const row of order) {
    if (left <= 0) {
      break;
    }
    const current = counts[row.index] ?? 0;
    if (current < INFINITE_WAVE_CAP) {
      counts[row.index] = current + 1;
      left--;
    }
  }
  let guard = 0;
  while (left > 0 && guard++ < n * INFINITE_WAVE_CAP) {
    let placed = false;
    for (let i = 0; i < counts.length && left > 0; i++) {
      const current = counts[i] ?? 0;
      if (current < INFINITE_WAVE_CAP) {
        counts[i] = current + 1;
        left--;
        placed = true;
      }
    }
    if (!placed) {
      break;
    }
  }
  return counts;
}

/** Infinite firepower and wall repair have no hard cap. Barrage affixes keep the campaign max. */
export function affixCap(id: string, specMax: number, infinite: boolean): number {
  if (infinite && (id === 'power' || id === 'repair')) {
    return Number.POSITIVE_INFINITY;
  }
  return specMax;
}

/** 1 through layer 5, ×0.7 from 6, ×0.5 from 10, ×0.3 from 13. Never 0. */
export function powerLayerScale(layer: number): number {
  const n = Math.max(1, Math.floor(layer));
  if (n >= 13) {
    return 0.3;
  }
  if (n >= POWER_DIMINISH_HARD_AT) {
    return 0.5;
  }
  if (n >= POWER_DIMINISH_AT) {
    return 0.7;
  }
  return 1;
}

/** Gun-damage bonus from 火力强化 stacks. Campaign stays linear; infinite diminishes and does not stop. */
export function powerDamageBonus(stacks: number, perStack: number, infinite: boolean): number {
  const n = Math.max(0, Math.floor(stacks));
  if (!infinite) {
    return n * perStack;
  }
  let bonus = 0;
  for (let i = 1; i <= n; i++) {
    bonus += perStack * powerLayerScale(i);
  }
  return bonus;
}

/** nth infinite wall repair, 1-based. Floor 8%. Campaign ignores this. */
export function wallRepairRatio(n: number): number {
  const k = Math.max(1, Math.floor(n));
  return Math.max(0.08, 0.25 * 0.75 ** (k - 1));
}

/** Conversions 1–3 are full. Later ones compound ×0.7 and never reach 0. */
export function overflowFactor(prior: number): number {
  const index = Math.max(0, Math.floor(prior)) + 1;
  if (index <= 3) {
    return 1;
  }
  return 0.7 ** (index - 3);
}

export const OVERFLOW_GUN = 0.15;
export const OVERFLOW_COOLDOWN = 0.05;

export function infiniteUnlocked(levels: Readonly<Record<string, { cleared: boolean } | undefined>>): boolean {
  return levels['6']?.cleared === true;
}

/** floor(40 × rounds × (1 + 0.15×min(rounds, 10))). */
export function infiniteCoins(rounds: number): number {
  const r = Math.max(0, Math.floor(rounds));
  return Math.floor(40 * r * (1 + 0.15 * Math.min(r, 10)));
}

export function infiniteBlueprints(rounds: number): number {
  return Math.min(15, Math.max(0, Math.floor(rounds)));
}

/** Quitting pays half the coins of the rounds already cleared, and no blueprints. */
export function infiniteQuitCoins(rounds: number): number {
  return Math.floor(infiniteCoins(rounds) * 0.5);
}

export interface InfiniteStats {
  hp(id: string): number;
  eliteHp(level: number): number;
}

export interface FieldCensus {
  grunts: number;
  elites: number;
  bosses: number;
}

export interface SpawnOrder {
  id: string;
  role: 'grunt' | 'elite' | 'boss';
  hp: number;
  attackScale: number;
  at?: { x: number; z: number };
  /** Infinite boss only: the 2–3 skill modules, in phase order. Pressure is not one of these. */
  modules?: readonly BossModuleId[];
  tint?: number;
  /** Extra pressure skill from round 7. Null on rounds 1–6. Never written into `modules`. */
  pressure?: PressureSkillId | null;
}

export interface DirectorStep {
  spawns: SpawnOrder[];
  retireElite: boolean;
  rush: boolean;
  jam: boolean;
  /** Round number when that round begins, otherwise null. */
  roundBanner: number | null;
}

type Phase = 'grunts' | 'elite' | 'bossWait' | 'boss' | 'rest';
type Band = 'A' | 'B';

/**
 * One endless run's spawn clock. The simulation reports who is alive; this decides
 * who may appear. Overflow waits in `queue` instead of spawning past the caps.
 */
export class InfiniteDirector {
  round = 1;
  roundsCompleted = 0;
  private readonly queue: SpawnOrder[] = [];
  private phase: Phase = 'grunts';
  private band: Band = 'A';
  private wave = 0;
  private released = 0;
  private acc = 0;
  private gateT = 0;
  private restT = 0;
  private overlap = 0;
  private bossArmed = false;
  private plans: number[] = [];
  private bandA = 2;
  private serial = 0;
  private jammed = false;
  private jam = false;
  private bannerPending = true;
  private readonly deck = new ComboDeck();
  private readonly lastBody = [-1, -1, -1, -1, -1, -1];
  private plannedBoss: { bodyId: string; name: string; modules: BossModuleId[]; tint: number } | null = null;
  /** Equipped active skills, reported by the sim before each step. Forget needs at least 2. */
  private equipped = 0;
  private readonly pressureRecent: PressureSkillId[] = [];
  private currentPressure: PressureSkillId | null = null;

  constructor(
    private readonly rng: Rng,
    private readonly stats: InfiniteStats,
  ) {
    this.beginRound();
  }

  get queueLength(): number {
    return this.queue.length;
  }

  get dmgMul(): number {
    return dmgMul(this.round);
  }

  get hpMul(): number {
    return hpMul(this.round);
  }

  get level(): number {
    return identityForRound(this.round).level;
  }

  /** Boss name for the combat HUD. Elite names stay on the round banner, not in this line. */
  get preview(): string {
    return this.bossName;
  }

  get eliteName(): string {
    return identityForRound(this.round).eliteName;
  }

  get bossName(): string {
    return this.plannedBoss?.name ?? identityForRound(this.round).bossName;
  }

  get bossBodyId(): string {
    return this.plannedBoss?.bodyId ?? '';
  }

  get bossModules(): readonly BossModuleId[] {
    return this.plannedBoss?.modules ?? [];
  }

  /** Pressure skill drawn for the boss of this round, or null before that boss is ordered. */
  get pressure(): PressureSkillId | null {
    return this.currentPressure;
  }

  /** The sim reports how many actives are equipped so a forget draw can fall back to sap. */
  noteEquipped(count: number): void {
    this.equipped = Math.max(0, Math.floor(count));
  }

  /** 0..1 through the current round, for the HUD bar. */
  get progress(): number {
    if (this.phase === 'rest') {
      return 1;
    }
    if (this.phase === 'boss') {
      return 0.92;
    }
    if (this.phase === 'bossWait') {
      return 0.8;
    }
    if (this.phase === 'elite') {
      return 0.42;
    }
    const index = this.band === 'A' ? this.wave : this.bandA + this.wave;
    const plan = this.currentPlan();
    const within = plan > 0 ? this.released / plan : 1;
    const total = Math.max(1, this.plans.length + 2);
    return Math.min(0.95, (index + within) / total);
  }

  step(dt: number, census: FieldCensus): DirectorStep {
    const spawns: SpawnOrder[] = [];
    let retireElite = false;
    this.jam = false;
    const stepDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    if (this.phase === 'grunts') {
      this.tickGrunts(stepDt);
    } else if (this.phase === 'elite') {
      this.tickElite(stepDt, census, spawns);
    } else if (this.phase === 'bossWait') {
      this.tickBossWait(stepDt, census, spawns);
    } else if (this.phase === 'boss') {
      retireElite = this.tickBoss(stepDt, census);
    } else {
      this.tickRest(stepDt);
    }
    const rush = census.bosses >= 1 && census.grunts > INFINITE_BOSS_CROWD;
    spawns.push(...this.drain(census));
    const roundBanner = this.bannerPending ? this.round : null;
    this.bannerPending = false;
    return { spawns, retireElite, rush, jam: this.jam, roundBanner };
  }

  /** Boss adds (runners, spitters, bombers) wait in the same queue as planned grunts. */
  enqueueSummon(id: string, at: { x: number; z: number }): void {
    this.enqueue({
      id,
      role: 'grunt',
      hp: this.stats.hp(id) * hpMul(this.round),
      attackScale: dmgMul(this.round),
      at,
    });
  }

  private beginRound(): void {
    const modules = this.deck.draw(this.rng, this.round);
    const bodyIndex = pickBodyIndex(this.lastBody, modules);
    this.lastBody[bodyIndex] = this.round;
    const body = BOSS_BODIES[bodyIndex] ?? BOSS_BODIES[0];
    const tintPair = BODY_TINTS[bodyIndex] ?? [-1, -1];
    this.plannedBoss = {
      bodyId: body.id,
      name: body.name,
      modules: [...modules],
      tint: tintPair[this.rng.int(2)] ?? -1,
    };
    this.currentPressure = null;
    this.plans = wavePlans(this.round);
    this.bandA = Math.floor(this.round) <= 2 ? 2 : 3;
    this.phase = 'grunts';
    this.band = 'A';
    this.wave = 0;
    this.released = 0;
    this.acc = 0;
    this.gateT = 0;
    this.restT = 0;
    this.overlap = 0;
    this.bossArmed = false;
  }

  private currentPlan(): number {
    const index = this.band === 'A' ? this.wave : this.bandA + this.wave;
    return this.plans[index] ?? 0;
  }

  private tickGrunts(dt: number): void {
    let time = dt;
    let hops = 0;
    while (this.phase === 'grunts' && hops++ < 8) {
      const plan = this.currentPlan();
      if (plan <= 0) {
        if (!this.nextGruntWave()) {
          return;
        }
        continue;
      }
      const waves = this.band === 'A' ? this.bandA : Math.max(0, this.plans.length - this.bandA);
      const tide = this.round >= 4 && this.band === 'B' && this.wave + 1 >= waves;
      // Short corpse tide: release at least fast enough to offer a full screen inside one window.
      const screenRate = INFINITE_WAVE_WINDOW / INFINITE_GRUNT_CAP;
      const interval = tide ? Math.min(INFINITE_WAVE_WINDOW / plan, screenRate) : INFINITE_WAVE_WINDOW / plan;
      this.acc += time;
      time = 0;
      while (this.released < plan && this.acc >= interval) {
        this.acc -= interval;
        this.enqueue(this.gruntOrder(this.band));
        this.released++;
      }
      if (this.released < plan) {
        return;
      }
      const extra = this.acc;
      if (!this.nextGruntWave()) {
        return;
      }
      time = extra;
    }
  }

  /** @returns true when another grunt wave in this round is ready. */
  private nextGruntWave(): boolean {
    const waves = this.band === 'A' ? this.bandA : Math.max(0, this.plans.length - this.bandA);
    if (this.wave + 1 < waves) {
      this.wave++;
      this.released = 0;
      this.acc = 0;
      return true;
    }
    this.released = 0;
    this.acc = 0;
    this.gateT = 0;
    if (this.band === 'A') {
      this.phase = 'elite';
      return false;
    }
    this.phase = 'bossWait';
    return false;
  }

  private tickElite(dt: number, census: FieldCensus, spawns: SpawnOrder[]): void {
    this.gateT += dt;
    if (census.elites >= 1) {
      return;
    }
    if (census.grunts > INFINITE_ELITE_CLEAR && this.gateT < INFINITE_ELITE_TIMEOUT) {
      return;
    }
    spawns.push(this.eliteOrder());
    this.phase = 'grunts';
    this.band = 'B';
    this.wave = 0;
    this.released = 0;
    this.acc = 0;
  }

  private tickBossWait(dt: number, census: FieldCensus, spawns: SpawnOrder[]): void {
    this.gateT += dt;
    if (census.bosses >= 1) {
      this.phase = 'boss';
      this.bossArmed = false;
      this.overlap = 0;
      return;
    }
    if (census.grunts > INFINITE_BOSS_CLEAR && this.gateT < INFINITE_BOSS_TIMEOUT) {
      return;
    }
    spawns.push(this.bossOrder());
    this.phase = 'boss';
    this.bossArmed = false;
    this.overlap = 0;
  }

  /** @returns true when the leftover elite must be removed with full XP and no roulette. */
  private tickBoss(dt: number, census: FieldCensus): boolean {
    let retire = false;
    if (census.elites >= 1 && census.bosses >= 1) {
      this.overlap += dt;
      if (this.overlap >= INFINITE_OVERLAP_TIMEOUT) {
        retire = true;
        this.overlap = 0;
      }
    } else {
      this.overlap = 0;
    }
    if (!this.bossArmed) {
      this.bossArmed = true;
      return retire;
    }
    if (census.bosses === 0) {
      this.roundsCompleted++;
      this.phase = 'rest';
      this.restT = 0;
      this.queue.length = 0;
      this.jammed = false;
    }
    return retire;
  }

  private tickRest(dt: number): void {
    this.restT += dt;
    if (this.restT < INFINITE_REST) {
      return;
    }
    this.round++;
    this.beginRound();
    this.bannerPending = true;
  }

  private gruntOrder(band: Band): SpawnOrder {
    const row = identityForRound(this.round);
    const id = row.grunts[this.serial % row.grunts.length] ?? row.grunts[0] ?? 'walker';
    this.serial++;
    const bandScale = band === 'B' ? INFINITE_WAVE_B_SCALE : 1;
    return {
      id,
      role: 'grunt',
      hp: this.stats.hp(id) * hpMul(this.round) * bandScale,
      attackScale: dmgMul(this.round) * bandScale,
    };
  }

  private eliteOrder(): SpawnOrder {
    const row = identityForRound(this.round);
    return {
      id: ELITE_ID,
      role: 'elite',
      hp: this.stats.eliteHp(row.level) * hpMul(this.round) * INFINITE_ELITE_HP_SCALE,
      attackScale: dmgMul(this.round),
    };
  }

  private bossOrder(): SpawnOrder {
    const plan = this.plannedBoss;
    const id = plan?.bodyId ?? identityForRound(this.round).bossId;
    const x = this.rng.range(-1.2, 1.2);
    const order: SpawnOrder = {
      id,
      role: 'boss',
      hp: this.stats.hp(id) * hpMul(this.round) * INFINITE_BOSS_HP_SCALE,
      attackScale: dmgMul(this.round),
      at: { x, z: -12 },
    };
    if (plan) {
      order.modules = plan.modules;
      order.tint = plan.tint;
    }
    // Pressure is drawn here, beside the combat modules, and is not part of their uniqueness key.
    let pressure: PressureSkillId | null = null;
    if (this.round >= PRESSURE_START_ROUND) {
      pressure = drawPressureSkill(this.round, this.rng.next(), this.pressureRecent, this.equipped);
      if (pressure) {
        this.pressureRecent.push(pressure);
        if (this.pressureRecent.length > 2) {
          this.pressureRecent.shift();
        }
      }
    }
    this.currentPressure = pressure;
    order.pressure = pressure;
    return order;
  }

  /** HUD line for the current boss body and its modules. */
  moduleLabel(): string {
    const plan = this.plannedBoss;
    if (!plan) {
      return '';
    }
    return `${plan.name} · ${plan.modules.map((id) => MODULE_NAMES[id]).join(' / ')}`;
  }

  private enqueue(order: SpawnOrder): void {
    if (this.queue.length >= INFINITE_QUEUE_LIMIT) {
      this.queue.shift();
      if (!this.jammed) {
        this.jammed = true;
        this.jam = true;
      }
    }
    this.queue.push(order);
  }

  private drain(census: FieldCensus): SpawnOrder[] {
    const blocked = census.elites >= 1 && census.bosses >= 1;
    const crowded = census.bosses >= 1 && census.grunts > INFINITE_BOSS_CROWD;
    let slots = blocked || crowded ? 0 : Math.max(0, INFINITE_GRUNT_CAP - census.grunts);
    const out: SpawnOrder[] = [];
    while (slots > 0 && this.queue.length > 0) {
      const next = this.queue.shift();
      if (!next) {
        break;
      }
      out.push(next);
      slots--;
    }
    if (this.queue.length < 80) {
      this.jammed = false;
    }
    return out;
  }
}
