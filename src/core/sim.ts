import { affixParam, AFFIX_IDS, GUN_AFFIXES, type AffixId } from './affixes';
import type { BuildView } from './cards';
import { xpForLevelUp, type CombatConfig, type Element } from './config';
import { enemySpec, type GameData } from './data';
import type { AcidBall, Arc, Bolt, BossWindupKind, Enemy, Explosion, GunFlags, Impact, MuzzleFlash, Projectile, Telegraph, Zone } from './entities';
import { spawnSchedule, type LevelData, type SpawnEntry } from './level';
import type { Outcome, RunSummary } from './rewards';
import { Rng } from './rng';
import { skillImpl } from './skills/registry';
import type { DamageOptions, ProjectileInit, SkillHost, SkillState, ZoneInit } from './skills/types';

/** Boss numbers from enemies.md §3. Warnings are all ≥ 1.5 s. */
export const IRON_BOSS = {
  phase2Hp: 0.5,
  holdZ: -7,
  summonInterval: 6,
  summonRunners: 8,
  rockWarning: 1.5,
  rockDamage: 80,
  chargeInterval: 8,
  chargeWarning: 1.8,
  chargeDamage: 150,
  stun: 2.5,
} as const;
export const MUTANT_BOSS = {
  phase2Hp: 0.65,
  phase3Hp: 0.3,
  holdZ: [-10, -7, -7] as const,
  acidInterval: 6,
  acidWarning: 1.5,
  acidDamage: 70,
  slamInterval: 7,
  slamWarning: 1.5,
  bombers: 4,
  flyers: 5,
  chargeInterval: 6,
  chargeWarning: 1.5,
  chargeDamage: 180,
  stun: 2.5,
  runnerInterval: 3,
  runnerCount: 4,
  mixed: { walker: 3, runner: 3, spitter: 2 } as const,
} as const;
export const BOSS_DASH_SPEED = 26;
/** Stun-window punish (enemies.md §3): damage taken ×2, 30 ms hit-stop at most once per 0.5 s. */
export const VULN_DAMAGE = 2;
export const VULN_HIT_STOP = 0.03;
export const VULN_HIT_STOP_GAP = 0.5;
export const BOSS_KILL_HIT_STOP = 0.4;

/** Fixed simulation step; bullets move ~0.47 m per step, below the smallest enemy radius. */
export const SIM_STEP = 1 / 60;
/** Art v0.4: 110 ms full-white flash and squash. Ordinary hits do not freeze the sim. */
export const HIT_FLASH_TIME = 0.11;
export const SQUASH_TIME = 0.11;
/** Ordinary-hit trauma. Rapid hits stack only up to HIT_TRAUMA_CAP so a burst stays readable. */
export const HIT_TRAUMA = 0.1;
export const HIT_TRAUMA_CAP = 0.35;
export const CRIT_TRAUMA = 0.18;
export const CRIT_HIT_STOP = 0.02;
export const KILL_TRAUMA = 0.16;
export const KILL_HIT_STOP = 0.012;
export const EMP_TRAUMA = 0.28;
export const EMP_HIT_STOP = 0.04;
/** Charge spark before the sky bolt (AC-FX-06), then chains step every 60 ms. */
export const EMP_CHARGE = 0.12;
export const CHAIN_STEP = 0.06;
/** Hold the next spawn group while this many enemies are alive (feel-tuning §4). */
export const ONSCREEN_CAP = 52;
export const CORPSE_TIME = 0.45;
/** Knock-back velocity decay rate (1/s); a push of d metres starts at d × KNOCK_DECAY m/s. */
export const KNOCK_DECAY = 12;
export const MAX_PROJECTILES = 700;
/** Elites take control effects (freeze, paralysis) at half duration (enemies.md §2). */
export const ELITE_CONTROL_SCALE = 0.5;
export const ACID_SPEED = 9;
/** feel.md: elite death 60 ms hit-stop; art spec §3.2: shockwave 50 ms. */
export const ELITE_HIT_STOP = 0.06;
export const SHOCKWAVE_HIT_STOP = 0.05;
/** Manual aim re-fires at once if the gun has been quiet at least this long. */
export const AIM_SNAP_REFIRE = 0.12;
export const HERO = { x: 0, z: 0.6 } as const;
/** Acid balls splash on the wall face. */
const ACID_HIT_Z = -0.6;
const BULLET_RADIUS = 0.12;
const DENSEST_SAMPLE = 80;
const MAX_EXPLOSIONS = 48;

export type OfferSource = 'level' | 'roulette';

export type RunEvent =
  | { type: 'fire'; bullets: number; element: Element; blast: boolean; angle: number }
  | { type: 'hit'; x: number; z: number; amount: number; crit: boolean; element: Element; elite: boolean }
  | { type: 'kill'; x: number; z: number; combo: number; elite: boolean; enemy: string; xp: number }
  | { type: 'explosion'; x: number; z: number; radius: number; element: Element; big: boolean }
  | { type: 'chain'; count: number }
  | { type: 'bolt'; x: number; z: number }
  | { type: 'freeze'; x: number; z: number }
  | { type: 'spit'; x: number; z: number }
  | { type: 'wallHit'; amount: number; hp: number; ranged: boolean }
  | { type: 'shockwave' }
  | { type: 'hitStop'; seconds: number }
  | { type: 'levelUp'; level: number }
  | { type: 'eliteSpawn' }
  | { type: 'eliteKill'; picks: number }
  | { type: 'wave'; index: number; total: number }
  | { type: 'skill'; id: string }
  | { type: 'repair'; amount: number }
  | { type: 'bossSpawn'; id: string; name: string }
  | { type: 'bossPhase'; id: string; phase: number; rage: boolean }
  | { type: 'bossWindup'; kind: BossWindupKind; x: number; z: number; duration: number }
  | { type: 'bossInterrupt' }
  | { type: 'bossStun'; x: number; z: number }
  | { type: 'bossKill' }
  | { type: 'end'; outcome: Outcome };

/** Armory bonuses carried into a run (progression.md §3). */
export interface MetaBonus {
  /** Gun and skill damage ratio, e.g. 0.24 = +24%. */
  gunDamage: number;
  wallHp: number;
  wallArmor: number;
  critChance: number;
  critDamage: number;
}

export interface RunOptions {
  seed?: number;
  meta?: Partial<MetaBonus>;
  /** Opening core skill learned at 0 s (开局核心). */
  startSkill?: string | null;
  /** Extra skills learned at 0 s. `?grant=` uses this so tests can show a specific skill. */
  grants?: readonly string[];
}

function segmentCircleT(x0: number, z0: number, x1: number, z1: number, cx: number, cz: number, r: number): number {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const fx = x0 - cx;
  const fz = z0 - cz;
  const c = fx * fx + fz * fz - r * r;
  if (c <= 0) {
    return 0;
  }
  const a = dx * dx + dz * dz;
  if (a === 0) {
    return -1;
  }
  const b = 2 * (fx * dx + fz * dz);
  const disc = b * b - 4 * a * c;
  if (disc < 0) {
    return -1;
  }
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  return t >= 0 && t <= 1 ? t : -1;
}

/** Heading in radians where 0 points up the field (−Z) and positive turns toward +X. */
export function headingTo(fromX: number, fromZ: number, toX: number, toZ: number): number {
  return Math.atan2(toX - fromX, -(toZ - fromZ));
}

/**
 * One level run on the fixed defense line. Pure logic: the host calls `advance(dt)` and reads
 * public state; notable moments are queued in `events` for audio, VFX and UI to drain.
 */
export class Run implements SkillHost, BuildView {
  readonly rng: Rng;
  readonly combat: CombatConfig;
  readonly meta: MetaBonus;
  readonly wallMax: number;
  readonly muzzle: { x: number; z: number };
  time = 0;
  wallHp: number;
  shockwaveFired = false;
  /** Seconds since the shockwave fired, or −1. */
  shockwaveT = -1;
  xp = 0;
  /** Level-ups earned so far (k in the XP formula). */
  levelUps = 0;
  kills = 0;
  combo = 0;
  spawned = 0;
  elitesSpawned = 0;
  elitesKilled = 0;
  shotsFired = 0;
  wavesStarted = 0;
  /** Heading of the gun (see `headingTo`). */
  aimAngle = 0;
  outcome: Outcome | null = null;
  readonly pending: OfferSource[] = [];
  readonly affixLevels: Record<AffixId, number>;
  readonly skills: SkillState[] = [];
  readonly enemies: Enemy[] = [];
  readonly projectiles: Projectile[] = [];
  readonly zones: Zone[] = [];
  readonly explosions: Explosion[] = [];
  readonly arcs: Arc[] = [];
  readonly bolts: Bolt[] = [];
  readonly acid: AcidBall[] = [];
  readonly muzzles: MuzzleFlash[] = [];
  readonly impacts: Impact[] = [];
  readonly telegraphs: Telegraph[] = [];
  readonly events: RunEvent[] = [];
  private aim: { x: number; z: number } | null = null;
  private readonly schedule: SpawnEntry[];
  private nextSpawn = 0;
  private fireT = 0;
  private lastShotT = -Infinity;
  private readonly bursts: number[] = [];
  private comboT = 0;
  private nextId = 1;
  /** Schedule clock. Frozen while the on-screen cap holds back the next group. */
  private spawnClock = 0;
  /** Group id currently allowed to finish even if the field is full. -1 before the first spawn. */
  private openGroup = -1;
  /** Last time a boss punish-window hit froze the sim (AC-FX-02: at most once per 0.5 s). */
  private bossPunishAt = -1;

  constructor(
    readonly data: GameData,
    readonly level: LevelData,
    opts: RunOptions = {},
  ) {
    this.rng = new Rng(opts.seed ?? 1);
    this.combat = data.combat;
    this.meta = { gunDamage: 0, wallHp: 0, wallArmor: 0, critChance: 0, critDamage: 0, ...opts.meta };
    this.wallMax = this.combat.wall.baseHp + this.meta.wallHp;
    this.wallHp = this.wallMax;
    this.muzzle = { x: 0, z: this.combat.gun.muzzleZ };
    this.affixLevels = Object.fromEntries(AFFIX_IDS.map((id) => [id, 0])) as Record<AffixId, number>;
    this.schedule = spawnSchedule(level);
    this.fireT = this.combat.gun.fireInterval;
    if (opts.startSkill && data.skills.has(opts.startSkill)) {
      this.learn(opts.startSkill);
    }
    for (const id of opts.grants ?? []) {
      if (this.data.skills.has(id) && !this.hasSkill(id) && this.skills.length < this.combat.maxActiveSkills) {
        this.learn(id);
      }
    }
  }

  // ---- Derived stats ----

  /** Per-shot gun damage ("枪伤"): base × armory × 火力强化. Skills deal multiples of it. */
  get gunDamage(): number {
    const power = this.affixLevels.power * affixParam(this.data.affixes, 'power', 'damage_bonus');
    return this.combat.gun.baseDamage * (1 + this.meta.gunDamage) * (1 + power);
  }

  get critChance(): number {
    return this.combat.gun.critChance + this.meta.critChance;
  }

  get critMultiplier(): number {
    return this.combat.gun.critMultiplier + this.meta.critDamage;
  }

  get wallRatio(): number {
    return this.wallMax > 0 ? this.wallHp / this.wallMax : 0;
  }

  get waveCount(): number {
    return this.level.waves.length;
  }

  get xpToNext(): number {
    return xpForLevelUp(this.combat, this.levelUps + 1);
  }

  /** Sum of gun-affix stacks. HUD shows this as 枪械 Lv.N. */
  get gunLevel(): number {
    return GUN_AFFIXES.reduce((sum, id) => sum + this.affixLevels[id], 0);
  }

  get aimMode(): 'auto' | 'manual' {
    return this.aim ? 'manual' : 'auto';
  }

  get aimPoint(): { x: number; z: number } | null {
    return this.aim;
  }

  get enemiesAlive(): number {
    let n = 0;
    for (const e of this.enemies) {
      if (e.state === 'alive') {
        n++;
      }
    }
    return n;
  }

  get spawnsRemaining(): number {
    return this.schedule.length - this.nextSpawn;
  }

  /** 0..1: share of the level's spawns that have appeared. */
  get progress(): number {
    return this.schedule.length > 0 ? this.nextSpawn / this.schedule.length : 1;
  }

  // ---- BuildView ----

  affixLevel(id: AffixId): number {
    return this.affixLevels[id];
  }

  hasSkill(id: string): boolean {
    return this.skills.some((s) => s.spec.id === id);
  }

  get skillCount(): number {
    return this.skills.length;
  }

  hasUpgrade(skill: string, upgrade: string): boolean {
    return this.skills.find((s) => s.spec.id === skill)?.upgrades.has(upgrade) ?? false;
  }

  // ---- Input ----

  /** Manual focus fire at a ground point (AC-DL-02). */
  setAim(x: number, z: number): void {
    const hw = this.combat.field.halfWidth;
    const point = { x: Math.min(Math.max(x, -hw - 2), hw + 2), z: Math.min(z, this.combat.gun.muzzleZ - 0.5) };
    if (!this.aim && this.time - this.lastShotT >= AIM_SNAP_REFIRE) {
      this.fireT = Math.max(this.fireT, this.combat.gun.fireInterval);
    }
    this.aim = point;
    this.aimAngle = headingTo(this.muzzle.x, this.muzzle.z, point.x, point.z);
  }

  clearAim(): void {
    this.aim = null;
  }

  /** Applies a picked card. Returns false for an unknown or ineligible card. */
  applyCard(cardId: string): boolean {
    const [kind, a, b] = cardId.split(':');
    if (kind === 'affix') {
      const id = a as AffixId;
      const spec = this.data.affixes.get(id);
      if (!spec || this.affixLevels[id] >= spec.maxLevel || (spec.requires !== null && !this.hasSkill(spec.requires))) {
        return false;
      }
      this.affixLevels[id]++;
      if (id === 'repair') {
        const amount = Math.min(this.wallMax - this.wallHp, this.wallMax * affixParam(this.data.affixes, 'repair', 'heal_ratio'));
        this.wallHp += amount;
        this.events.push({ type: 'repair', amount });
      }
      return true;
    }
    if (kind === 'skill' && a) {
      if (this.hasSkill(a) || !this.data.skills.has(a) || this.skills.length >= this.combat.maxActiveSkills) {
        return false;
      }
      this.learn(a);
      return true;
    }
    if (kind === 'upgrade' && a && b) {
      const state = this.skills.find((s) => s.spec.id === a);
      if (!state || state.upgrades.has(b) || !state.spec.upgrades.some((u) => u.id === b)) {
        return false;
      }
      state.upgrades.add(b);
      return true;
    }
    return false;
  }

  private learn(id: string): void {
    const spec = this.data.skills.get(id);
    if (spec) {
      this.skills.push({ spec, upgrades: new Set(), cooldownT: 0.5, casts: 0 });
    }
  }

  summary(): RunSummary {
    return {
      outcome: this.outcome ?? 'fail',
      levelIndex: this.level.levelIndex,
      wallHp: this.wallHp,
      wallMax: this.wallMax,
      wavesReached: this.wavesStarted,
      waveCount: this.waveCount,
      kills: this.kills,
      time: this.time,
      levelUps: this.levelUps,
    };
  }

  // ---- Simulation ----

  /** Advances by `dt` seconds in fixed sub-steps. */
  advance(dt: number): void {
    if (!(dt > 0)) {
      return;
    }
    const steps = Math.ceil(dt / SIM_STEP - 1e-9);
    const h = dt / steps;
    for (let i = 0; i < steps && this.outcome === null; i++) {
      this.step(h);
    }
  }

  private step(dt: number): void {
    this.time += dt;
    this.spawn(dt);
    this.castSkills(dt);
    this.fire(dt);
    this.moveProjectiles(dt);
    this.moveEnemies(dt);
    this.moveAcid(dt);
    this.tickZones(dt);
    this.tickTimers(dt);
    this.resolve();
  }

  private spawn(dt: number): void {
    const upcoming = this.schedule[this.nextSpawn];
    const holding = upcoming !== undefined && this.enemiesAlive >= ONSCREEN_CAP && upcoming.group !== this.openGroup && this.openGroup !== -1;
    if (!holding) {
      this.spawnClock += dt;
    }
    while (this.nextSpawn < this.schedule.length) {
      const entry = this.schedule[this.nextSpawn];
      if (!entry || entry.t > this.spawnClock) {
        break;
      }
      if (this.enemiesAlive >= ONSCREEN_CAP && entry.group !== this.openGroup && this.openGroup !== -1) {
        break;
      }
      this.openGroup = entry.group;
      this.nextSpawn++;
      if (entry.wave + 1 > this.wavesStarted) {
        this.wavesStarted = entry.wave + 1;
        this.events.push({ type: 'wave', index: this.wavesStarted, total: this.waveCount });
      }
      this.spawnEnemy(entry.enemy);
    }
  }

  /** Spawns one enemy at the top of the field. Public for tests. */
  spawnEnemy(id: string, at?: { x: number; z: number }): Enemy {
    const spec = enemySpec(this.data, id);
    const field = this.combat.field;
    const hp = spec.fixedHp ? spec.hp : spec.elite ? this.level.eliteHp : spec.hp * this.level.hpMultiplier;
    const edge = field.halfWidth - Math.max(0.6, spec.radius);
    const x = at?.x ?? (spec.elite ? this.rng.range(-2.5, 2.5) : this.rng.range(-edge, edge));
    const z = at?.z ?? field.spawnZ - this.rng.next() * field.spawnDepth;
    const stagger = spec.elite ? 0 : this.rng.next() * 0.9;
    const e: Enemy = {
      id: this.nextId++,
      spec,
      x,
      z,
      hp,
      maxHp: hp,
      state: 'alive',
      deathT: 0,
      flashT: 0,
      squashT: 0,
      frozenT: 0,
      stunT: 0,
      slowT: 0,
      slowAmount: 0,
      knockV: 0,
      attackT: 0,
      stopZ: this.combat.wall.meleeStopZ - spec.radius * 0.5 - stagger,
      attacking: false,
      lastElement: 'physical',
      phase: this.rng.range(0, Math.PI * 2),
      bossPhase: spec.boss === 'none' ? 0 : 1,
      bossTimer: spec.boss === 'none' ? 0 : 2,
      runnerTimer: MUTANT_BOSS.runnerInterval,
      vulnerableT: 0,
      shield: false,
      dashing: false,
      windup: null,
    };
    this.enemies.push(e);
    if (spec.boss !== 'none') {
      this.events.push({ type: 'bossSpawn', id: spec.id, name: spec.name });
    } else if (spec.elite) {
      this.elitesSpawned++;
      this.events.push({ type: 'eliteSpawn' });
    } else {
      this.spawned++;
    }
    return e;
  }

  private castSkills(dt: number): void {
    for (const s of this.skills) {
      s.cooldownT -= dt;
      if (s.cooldownT > 0) {
        continue;
      }
      const impl = skillImpl(s.spec.id);
      if (impl.cast(this, s)) {
        s.casts++;
        s.cooldownT = Math.max(s.cooldownT + impl.cooldown(s), impl.cooldown(s) * 0.5);
      } else {
        s.cooldownT = 0.3;
      }
    }
  }

  /** Where the gun points this step: the manual aim point, else a lead on the nearest enemy. */
  private desiredHeading(): number | null {
    if (this.aim) {
      return headingTo(this.muzzle.x, this.muzzle.z, this.aim.x, this.aim.z);
    }
    const target = this.nearestEnemy();
    if (!target) {
      return null;
    }
    const dist = Math.hypot(target.x - this.muzzle.x, target.z - this.muzzle.z);
    const moving = target.frozenT <= 0 && target.stunT <= 0 && !target.attacking;
    const speed = moving ? target.spec.speed * (1 - target.slowAmount) : 0;
    const stop = target.spec.range > 0 ? -target.spec.range : target.stopZ;
    const leadZ = Math.min(target.z + speed * (dist / this.combat.gun.bulletSpeed), stop);
    return headingTo(this.muzzle.x, this.muzzle.z, target.x, leadZ);
  }

  private fire(dt: number): void {
    const desired = this.desiredHeading();
    if (desired !== null) {
      this.aimAngle = desired;
    }
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const t = (this.bursts[i] ?? 0) - dt;
      if (t <= 0) {
        this.bursts.splice(i, 1);
        this.volley();
      } else {
        this.bursts[i] = t;
      }
    }
    const interval = this.combat.gun.fireInterval;
    this.fireT += dt;
    if (desired === null) {
      this.fireT = Math.min(this.fireT, interval);
      return;
    }
    const affixes = this.data.affixes;
    const extraShots = this.affixLevels.burst * affixParam(affixes, 'burst', 'extra_shots');
    const gap = affixParam(affixes, 'burst', 'gap');
    while (this.fireT >= interval) {
      this.fireT -= interval;
      this.volley();
      for (let k = 1; k <= extraShots; k++) {
        this.bursts.push(k * gap);
      }
    }
  }

  private gunFlags(): GunFlags {
    return {
      split: this.affixLevels.split,
      blast: this.affixLevels.blast_rounds > 0,
      frost: this.affixLevels.frost_rounds > 0,
      shock: this.affixLevels.shock_rounds > 0,
    };
  }

  /** One trigger pull: 1 + 齐射 bullets fanned 8° apart. */
  private volley(): void {
    const affixes = this.data.affixes;
    const gun = this.combat.gun;
    const flags = this.gunFlags();
    const n = 1 + this.affixLevels.volley * affixParam(affixes, 'volley', 'extra_bullets');
    const spread = (affixParam(affixes, 'volley', 'spread_deg') * Math.PI) / 180;
    const element: Element = flags.frost ? 'ice' : flags.shock ? 'electric' : 'physical';
    const damage = this.gunDamage * (1 + (flags.frost ? affixParam(affixes, 'frost_rounds', 'damage_bonus') : 0));
    const pierce = this.affixLevels.pierce * affixParam(affixes, 'pierce', 'pierce');
    let made = 0;
    for (let i = 0; i < n; i++) {
      const a = this.aimAngle + (i - (n - 1) / 2) * spread;
      if (this.launchBullet('bullet', a, damage, element, pierce, gun.bulletRange, this.muzzle.x, this.muzzle.z, flags, null)) {
        made++;
      }
    }
    if (made > 0) {
      this.shotsFired++;
      this.lastShotT = this.time;
      this.muzzles.push({ angle: this.aimAngle, t: 0 });
      if (this.muzzles.length > 6) {
        this.muzzles.shift();
      }
      this.events.push({ type: 'fire', bullets: made, element, blast: flags.blast, angle: this.aimAngle });
    }
  }

  private launchBullet(
    kind: 'bullet' | 'shard',
    angle: number,
    damage: number,
    element: Element,
    pierce: number,
    range: number,
    x: number,
    z: number,
    flags: GunFlags,
    skip: number | null,
  ): boolean {
    if (this.projectiles.length >= MAX_PROJECTILES) {
      return false;
    }
    const speed = this.combat.gun.bulletSpeed;
    this.launch({
      kind,
      element,
      x,
      z,
      vx: Math.sin(angle) * speed,
      vz: -Math.cos(angle) * speed,
      range,
      radius: BULLET_RADIUS,
      damage,
      pierce,
      hits: skip === null ? [] : [skip],
      gun: flags,
    });
    return true;
  }

  launch(init: ProjectileInit): Projectile {
    const p: Projectile = {
      id: this.nextId++,
      traveled: 0,
      pierce: 0,
      hits: [],
      alive: true,
      knockback: 0,
      critBonus: 0,
      target: null,
      homingId: -1,
      onHit: null,
      onExpire: null,
      gun: null,
      delay: 0,
      groundOnly: false,
      trail: null,
      ...init,
    };
    this.projectiles.push(p);
    return p;
  }

  private moveProjectiles(dt: number): void {
    const field = this.combat.field;
    for (let i = 0; i < this.projectiles.length; i++) {
      const p = this.projectiles[i];
      if (!p || !p.alive) {
        continue;
      }
      if (p.delay > 0) {
        p.delay -= dt;
        continue;
      }
      if (p.homingId >= 0) {
        const t = this.enemyById(p.homingId);
        if (t && t.state === 'alive') {
          p.target = { x: t.x, z: t.z };
        }
      }
      const speed = Math.hypot(p.vx, p.vz);
      if (p.target) {
        const dx = p.target.x - p.x;
        const dz = p.target.z - p.z;
        const len = Math.hypot(dx, dz);
        if (len > 1e-6) {
          p.vx = (dx / len) * speed;
          p.vz = (dz / len) * speed;
        }
      }
      const step = speed * dt;
      const x1 = p.x + p.vx * dt;
      const z1 = p.z + p.vz * dt;
      let arriveT = 2;
      if (p.target) {
        const remaining = Math.hypot(p.target.x - p.x, p.target.z - p.z);
        if (remaining <= step) {
          arriveT = step > 0 ? remaining / step : 0;
        }
      }
      let best: Enemy | null = null;
      let bestT = arriveT;
      for (const e of this.enemies) {
        if (e.state !== 'alive' || p.hits.includes(e.id)) {
          continue;
        }
        if (p.groundOnly && e.spec.category === 'air') {
          continue;
        }
        const t = segmentCircleT(p.x, p.z, x1, z1, e.x, e.z, e.spec.radius + p.radius);
        if (t >= 0 && t < bestT) {
          bestT = t;
          best = e;
        }
      }
      if (best) {
        p.x += (x1 - p.x) * bestT;
        p.z += (z1 - p.z) * bestT;
        p.traveled += step * bestT;
        p.hits.push(best.id);
        if (p.gun) {
          this.gunHit(p, best);
        } else if (p.damage > 0) {
          this.damage(best, p.damage, p.element, { knockback: p.knockback, critBonus: p.critBonus });
        }
        p.onHit?.(p, best);
        this.maybeTrail(p);
        if (!p.alive) {
          continue;
        }
        if (p.pierce > 0) {
          p.pierce--;
        } else {
          p.alive = false;
        }
        continue;
      }
      if (arriveT <= 1 && p.target) {
        p.x = p.target.x;
        p.z = p.target.z;
        p.traveled += step * arriveT;
        p.alive = false;
        p.onExpire?.(p);
        this.maybeTrail(p);
        continue;
      }
      p.x = x1;
      p.z = z1;
      p.traveled += step;
      this.maybeTrail(p);
      if (p.traveled >= p.range) {
        p.alive = false;
        p.onExpire?.(p);
      } else if (Math.abs(p.x) > field.halfWidth + 3 || p.z < field.spawnZ - 4 || p.z > 3) {
        p.alive = false;
      }
    }
    let w = 0;
    for (const p of this.projectiles) {
      if (p.alive) {
        this.projectiles[w++] = p;
      }
    }
    this.projectiles.length = w;
  }

  private gunHit(p: Projectile, e: Enemy): void {
    const flags = p.gun as GunFlags;
    const affixes = this.data.affixes;
    const opts: DamageOptions = { knockback: this.combat.gun.hitKnockback, bullet: true };
    if (flags.frost) {
      opts.slow = { amount: affixParam(affixes, 'frost_rounds', 'slow'), time: affixParam(affixes, 'frost_rounds', 'slow_time') };
    }
    this.damage(e, p.damage, p.element, opts);
    if (flags.shock && this.rng.next() < affixParam(affixes, 'shock_rounds', 'chance')) {
      this.chain(
        e,
        affixParam(affixes, 'shock_rounds', 'chain_targets'),
        affixParam(affixes, 'shock_rounds', 'chain_range'),
        this.gunDamage * affixParam(affixes, 'shock_rounds', 'damage_multiplier'),
        'electric',
      );
    }
    if (flags.blast) {
      this.explode(p.x, p.z, affixParam(affixes, 'blast_rounds', 'radius'), this.gunDamage * affixParam(affixes, 'blast_rounds', 'damage_multiplier'), 'fire');
    }
    if (flags.split > 0 && p.kind === 'bullet') {
      const shards = flags.split * affixParam(affixes, 'split', 'shards_per_level');
      const spread = (affixParam(affixes, 'split', 'spread_deg') * Math.PI) / 180;
      const heading = Math.atan2(p.vx, -p.vz);
      const shardFlags: GunFlags = { ...flags, split: 0 };
      for (let i = 0; i < shards; i++) {
        const a = heading + (shards > 1 ? -spread + (2 * spread * i) / (shards - 1) : 0);
        this.launchBullet('shard', a, p.damage * affixParam(affixes, 'split', 'damage_multiplier'), p.element, 0, affixParam(affixes, 'split', 'range'), p.x, p.z, shardFlags, e.id);
      }
    }
  }

  // ---- SkillHost ----

  aliveEnemies(): Enemy[] {
    return this.enemies.filter((e) => e.state === 'alive');
  }

  nearestEnemy(): Enemy | null {
    let best: Enemy | null = null;
    for (const e of this.enemies) {
      if (e.state === 'alive' && (!best || e.z > best.z)) {
        best = e;
      }
    }
    return best;
  }

  densestGround(radius: number): Enemy | null {
    const alive = this.aliveEnemies()
      .filter((e) => e.spec.category !== 'air')
      .sort((a, b) => b.z - a.z)
      .slice(0, DENSEST_SAMPLE);
    return this.densestOf(alive, radius);
  }

  densestEnemy(radius: number): Enemy | null {
    const alive = this.aliveEnemies()
      .sort((a, b) => b.z - a.z)
      .slice(0, DENSEST_SAMPLE);
    return this.densestOf(alive, radius);
  }

  private densestOf(alive: Enemy[], radius: number): Enemy | null {
    let best: Enemy | null = null;
    let bestCount = -1;
    const r2 = radius * radius;
    for (const e of alive) {
      let n = 0;
      for (const o of alive) {
        const dx = o.x - e.x;
        const dz = o.z - e.z;
        if (dx * dx + dz * dz <= r2) {
          n++;
        }
      }
      if (n > bestCount) {
        bestCount = n;
        best = e;
      }
    }
    return best;
  }

  enemyById(id: number): Enemy | null {
    return this.enemies.find((e) => e.id === id) ?? null;
  }

  /** Applies damage after resistances and crit roll, plus hit reactions and control effects. */
  damage(e: Enemy, amount: number, element: Element, opts: DamageOptions = {}): void {
    if (e.state !== 'alive' || !(amount > 0)) {
      return;
    }
    let mult = e.spec.resist[element];
    if (opts.bullet && element === 'physical') {
      mult *= e.spec.bulletResist;
    }
    const crit = this.rng.next() < this.critChance + (opts.critBonus ?? 0);
    let dealt = amount * mult * (crit ? this.critMultiplier : 1);
    const vuln = this.vulnerability(e);
    if (vuln > 0) {
      dealt *= 1 + vuln;
    }
    const punished = e.vulnerableT > 0;
    if (punished) {
      dealt *= VULN_DAMAGE;
      if (this.time - this.bossPunishAt >= VULN_HIT_STOP_GAP) {
        this.bossPunishAt = this.time;
        this.events.push({ type: 'hitStop', seconds: VULN_HIT_STOP });
      }
    } else if (crit || mult > 1) {
      // Ordinary bullets stay unfrozen. Crits and weakness hits take a short stop.
      this.events.push({ type: 'hitStop', seconds: CRIT_HIT_STOP });
    }
    if (opts.knockback && (crit || mult > 1)) {
      opts.knockback = Math.max(opts.knockback, 0.55);
    }
    e.hp -= dealt;
    e.flashT = HIT_FLASH_TIME;
    e.squashT = SQUASH_TIME;
    e.lastElement = element;
    if (opts.bullet) {
      this.impacts.push({ x: e.x, z: e.z, t: 0, element });
      if (this.impacts.length > 48) {
        this.impacts.shift();
      }
    }
    const control = e.spec.elite ? ELITE_CONTROL_SCALE : 1;
    if (opts.knockback && !e.spec.elite) {
      e.knockV += opts.knockback * KNOCK_DECAY;
    }
    if (opts.stun) {
      e.stunT = Math.max(e.stunT, opts.stun * control);
    }
    if (opts.slow) {
      e.slowAmount = Math.max(e.slowT > 0 ? e.slowAmount : 0, opts.slow.amount);
      e.slowT = Math.max(e.slowT, opts.slow.time);
    }
    if (opts.freeze && !e.spec.freezeImmune) {
      if (e.frozenT <= 0) {
        this.events.push({ type: 'freeze', x: e.x, z: e.z });
      }
      e.frozenT = Math.max(e.frozenT, opts.freeze * control);
    }
    this.events.push({ type: 'hit', x: e.x, z: e.z, amount: dealt, crit: crit || mult > 1 || punished, element, elite: e.spec.elite });
    if (e.hp <= 0) {
      this.kill(e);
    }
  }

  explode(x: number, z: number, radius: number, damage: number, element: Element, opts: DamageOptions & { big?: boolean; groundOnly?: boolean } = {}): void {
    const big = opts.big ?? false;
    this.explosions.push({ x, z, radius, element, big, t: 0 });
    if (this.explosions.length > MAX_EXPLOSIONS) {
      this.explosions.shift();
    }
    this.events.push({ type: 'explosion', x, z, radius, element, big });
    for (const e of this.enemies) {
      if (e.state !== 'alive') {
        continue;
      }
      const reach = radius + e.spec.radius;
      const dx = e.x - x;
      const dz = e.z - z;
      if (opts.groundOnly && e.spec.category === 'air') {
        continue;
      }
      if (dx * dx + dz * dz <= reach * reach) {
        this.damage(e, damage, element, opts);
      }
    }
  }

  chain(from: Enemy, count: number, range: number, damage: number, element: Element, opts: DamageOptions = {}): Enemy[] {
    const visited = new Set<number>([from.id]);
    const points = [from.x, from.z];
    const hit: Enemy[] = [];
    let cx = from.x;
    let cz = from.z;
    for (let i = 0; i < count; i++) {
      let next: Enemy | null = null;
      let bestD = range * range;
      for (const e of this.enemies) {
        if (e.state !== 'alive' || visited.has(e.id)) {
          continue;
        }
        const d = (e.x - cx) ** 2 + (e.z - cz) ** 2;
        if (d <= bestD) {
          bestD = d;
          next = e;
        }
      }
      if (!next) {
        break;
      }
      visited.add(next.id);
      points.push(next.x, next.z);
      cx = next.x;
      cz = next.z;
      hit.push(next);
      this.damage(next, damage, element, opts);
    }
    if (hit.length > 0) {
      for (let i = 0; i < hit.length; i++) {
        const hop = hit[i];
        if (!hop) {
          continue;
        }
        const prev = i === 0 ? from : hit[i - 1];
        if (!prev) {
          continue;
        }
        this.arcs.push({
          points: [prev.x, prev.z, hop.x, hop.z],
          t: 0,
          delay: EMP_CHARGE + CHAIN_STEP * (i + 1),
        });
      }
      this.events.push({ type: 'chain', count: hit.length });
    }
    return hit;
  }

  addZone(zone: ZoneInit): void {
    const { tickDelay, ...rest } = zone;
    this.zones.push({
      groundOnly: false,
      vuln: 0,
      pull: 0,
      vx: 0,
      vz: 0,
      flameStorm: false,
      flaming: false,
      ...rest,
      id: this.nextId++,
      t: 0,
      tickT: tickDelay ?? 0,
    });
  }

  bolt(x: number, z: number): void {
    this.bolts.push({ x, z, t: 0 });
    this.events.push({ type: 'bolt', x, z });
    this.events.push({ type: 'hitStop', seconds: EMP_HIT_STOP });
  }

  castEvent(skill: string): void {
    this.events.push({ type: 'skill', id: skill });
  }

  // ---- Enemies, wall and progression ----

  private kill(e: Enemy): void {
    e.state = 'dying';
    e.deathT = 0;
    e.hp = 0;
    this.kills++;
    this.combo++;
    this.comboT = this.combat.comboWindow;
    this.events.push({ type: 'kill', x: e.x, z: e.z, combo: this.combo, elite: e.spec.elite, enemy: e.spec.id, xp: e.spec.xp });
    this.gainXp(e.spec.xp);
    if (e.spec.boss === 'none' && !e.spec.elite) {
      this.events.push({ type: 'hitStop', seconds: KILL_HIT_STOP });
    }
    const bomb = e.spec.bomb;
    if (bomb && e.z < -bomb.minDistance) {
      this.explode(e.x, e.z, bomb.radius, bomb.damage, 'fire', { big: true, knockback: 1.2 });
    }
    if (e.spec.boss !== 'none') {
      this.events.push({ type: 'bossKill' });
      this.events.push({ type: 'hitStop', seconds: BOSS_KILL_HIT_STOP });
      return;
    }
    if (e.spec.elite) {
      this.elitesKilled++;
      const picks = this.rollRoulette();
      for (let i = 0; i < picks; i++) {
        this.pending.push('roulette');
      }
      this.events.push({ type: 'eliteKill', picks });
      this.events.push({ type: 'hitStop', seconds: ELITE_HIT_STOP });
    }
  }

  /** 精英轮盘: 1–3 consecutive picks with the configured weights (70% / 25% / 5%). */
  rollRoulette(): number {
    const weights = this.combat.eliteRouletteWeights;
    const total = weights.reduce((s, w) => s + w, 0);
    let roll = this.rng.next() * total;
    for (let i = 0; i < weights.length; i++) {
      roll -= weights[i] ?? 0;
      if (roll < 0) {
        return i + 1;
      }
    }
    return weights.length;
  }

  /** Public for tests. */
  gainXp(amount: number): void {
    this.xp += amount;
    while (this.xp >= this.xpToNext) {
      this.xp -= this.xpToNext;
      this.levelUps++;
      this.pending.push('level');
      this.events.push({ type: 'levelUp', level: this.levelUps + 1 });
    }
  }

  /** Damage to the defense wall after armour. Public for tests. */
  hitWall(amount: number, ranged = false): void {
    if (this.outcome !== null || this.wallHp <= 0) {
      return;
    }
    const dealt = Math.max(1, amount - this.meta.wallArmor);
    this.wallHp = Math.max(0, this.wallHp - dealt);
    this.events.push({ type: 'wallHit', amount: dealt, hp: this.wallHp, ranged });
    if (this.wallHp <= 0) {
      this.end('fail');
      return;
    }
    if (!this.shockwaveFired && this.wallHp <= this.wallMax * this.combat.wall.shockwaveThreshold) {
      this.fireShockwave();
    }
  }

  /** 防线冲击波 (AC-DL-03): once per run, knocks back non-boss enemies, damages and stuns them. */
  private fireShockwave(): void {
    const wall = this.combat.wall;
    this.shockwaveFired = true;
    this.shockwaveT = 0;
    this.acid.length = 0;
    this.events.push({ type: 'shockwave' });
    this.events.push({ type: 'hitStop', seconds: SHOCKWAVE_HIT_STOP });
    const damage = this.gunDamage * wall.shockwaveDamageMultiplier;
    for (const e of this.enemies) {
      if (e.state === 'alive' && e.spec.boss === 'none') {
        e.attacking = false;
        this.damage(e, damage, 'electric', { knockback: wall.shockwaveKnockback, stun: wall.shockwaveStun });
      }
    }
  }

  private moveEnemies(dt: number): void {
    const minZ = this.combat.field.spawnZ - 2;
    for (const e of this.enemies) {
      if (e.state !== 'alive') {
        continue;
      }
      if (e.slowT > 0) {
        e.slowT -= dt;
        if (e.slowT <= 0) {
          e.slowAmount = 0;
        }
      }
      if (e.knockV > 0) {
        e.z = Math.max(minZ, e.z - e.knockV * dt);
        e.knockV *= Math.exp(-KNOCK_DECAY * dt);
        if (e.knockV < 0.05) {
          e.knockV = 0;
        }
      }
      if (e.frozenT > 0) {
        e.frozenT = Math.max(0, e.frozenT - dt);
      }
      if (e.stunT > 0) {
        e.stunT = Math.max(0, e.stunT - dt);
      }
      if (e.spec.boss !== 'none') {
        this.stepBoss(e, dt);
        continue;
      }
      if (e.frozenT > 0 || e.stunT > 0) {
        continue;
      }
      const stop = e.spec.range > 0 ? -e.spec.range : e.stopZ;
      if (e.z < stop - 1e-6) {
        e.attacking = false;
        e.z = Math.min(stop, e.z + e.spec.speed * (1 - e.slowAmount) * dt);
        if (e.z >= stop) {
          e.attacking = true;
          e.attackT = e.spec.attackInterval * 0.5;
        }
        continue;
      }
      e.attacking = true;
      e.attackT -= dt;
      if (e.attackT <= 0) {
        e.attackT += e.spec.attackInterval;
        this.attack(e);
        if (this.outcome !== null) {
          return;
        }
      }
    }
  }

  private attack(e: Enemy): void {
    if (e.spec.role === 'bomber') {
      this.hitWall(e.spec.attackDamage);
      this.kill(e);
      return;
    }
    if (e.spec.range > 0) {
      this.acid.push({ x: e.x, z: e.z, vz: ACID_SPEED, damage: e.spec.attackDamage, alive: true });
      this.events.push({ type: 'spit', x: e.x, z: e.z });
    } else {
      this.hitWall(e.spec.attackDamage);
    }
  }

  private moveAcid(dt: number): void {
    for (const a of this.acid) {
      if (!a.alive) {
        continue;
      }
      a.z += a.vz * dt;
      if (a.z >= ACID_HIT_Z) {
        a.alive = false;
        this.hitWall(a.damage, true);
      }
    }
    let w = 0;
    for (const a of this.acid) {
      if (a.alive) {
        this.acid[w++] = a;
      }
    }
    this.acid.length = w;
  }

  private tickZones(dt: number): void {
    const hw = this.combat.field.halfWidth - 0.6;
    const far = this.combat.field.spawnZ + 1.5;
    for (const zone of this.zones) {
      zone.t += dt;
      if (zone.vx !== 0 || zone.vz !== 0) {
        zone.x += zone.vx * dt;
        zone.z += zone.vz * dt;
        if (zone.x < -hw || zone.x > hw) {
          zone.vx *= -1;
          zone.x = Math.min(hw, Math.max(-hw, zone.x));
        }
        if (zone.z > -3.5 || zone.z < far) {
          zone.vz *= -1;
          zone.z = Math.min(-3.5, Math.max(far, zone.z));
        }
      }
      if (zone.flameStorm && !zone.flaming && this.zones.some((o) => o !== zone && o.kind === 'fire' && (o.x - zone.x) ** 2 + (o.z - zone.z) ** 2 <= (o.radius + zone.radius) ** 2)) {
        zone.flaming = true;
        zone.element = 'fire';
        zone.damage *= 2;
      }
      if (zone.pull > 0) {
        for (const e of this.enemies) {
          if (e.state !== 'alive' || e.spec.boss !== 'none') {
            continue;
          }
          if (zone.groundOnly && e.spec.category === 'air') {
            continue;
          }
          const dx = zone.x - e.x;
          const dz = zone.z - e.z;
          const reach = zone.radius + e.spec.radius;
          if (dx * dx + dz * dz > reach * reach) {
            continue;
          }
          const len = Math.hypot(dx, dz);
          if (len < 0.25) {
            continue;
          }
          const step = Math.min(zone.pull * dt * (e.spec.elite ? 0.45 : 1), len - 0.2);
          e.x = Math.min(hw, Math.max(-hw, e.x + (dx / len) * step));
          e.z += (dz / len) * step;
        }
      }
      zone.tickT -= dt;
      if (!(zone.tick > 0)) {
        continue;
      }
      while (zone.tickT <= 0 && zone.t <= zone.duration) {
        zone.tickT += zone.tick;
        for (const e of this.enemies) {
          if (e.state !== 'alive') {
            continue;
          }
          if (zone.groundOnly && e.spec.category === 'air') {
            continue;
          }
          const reach = zone.radius + e.spec.radius * 0.5;
          if ((e.x - zone.x) ** 2 + (e.z - zone.z) ** 2 <= reach * reach) {
            this.damage(e, zone.damage, zone.element);
          }
        }
      }
    }
    let w = 0;
    for (const zone of this.zones) {
      if (zone.t < zone.duration) {
        this.zones[w++] = zone;
      }
    }
    this.zones.length = w;
  }

  private tickTimers(dt: number): void {
    for (const e of this.enemies) {
      e.flashT = Math.max(0, e.flashT - dt);
      e.squashT = Math.max(0, e.squashT - dt);
      if (e.state === 'dying') {
        e.deathT += dt;
      }
    }
    let w = 0;
    for (const e of this.enemies) {
      if (e.state === 'alive' || e.deathT < CORPSE_TIME) {
        this.enemies[w++] = e;
      }
    }
    this.enemies.length = w;
    ageOut(this.explosions, dt, 0.5);
    ageOut(this.bolts, dt, EMP_CHARGE + 0.26);
    ageOut(this.muzzles, dt, 0.1);
    ageOut(this.impacts, dt, 0.07);
    this.ageArcs(dt);
    ageOut(this.telegraphs, dt, 1e9);
    let tw = 0;
    for (const tel of this.telegraphs) {
      if (tel.t < tel.duration && this.enemies.some((e) => e.id === tel.owner && e.windup)) {
        this.telegraphs[tw++] = tel;
      }
    }
    this.telegraphs.length = tw;
    if (this.shockwaveT >= 0) {
      this.shockwaveT += dt;
    }
    if (this.comboT > 0) {
      this.comboT -= dt;
      if (this.comboT <= 0) {
        this.combo = 0;
      }
    }
  }

  private resolve(): void {
    if (this.outcome !== null) {
      return;
    }
    if (this.nextSpawn >= this.schedule.length && !this.enemies.some((e) => e.state === 'alive')) {
      this.end('win');
    }
  }

  /** Drops lightning, blasts, zones and other transient visuals so a result modal cannot freeze them. */
  clearTransient(): void {
    this.bolts.length = 0;
    this.arcs.length = 0;
    this.explosions.length = 0;
    this.muzzles.length = 0;
    this.impacts.length = 0;
    this.zones.length = 0;
    this.acid.length = 0;
    this.projectiles.length = 0;
    this.telegraphs.length = 0;
    this.shockwaveT = -1;
  }

  /** The living chapter boss, if one is on the field. */
  boss(): Enemy | null {
    return this.enemies.find((e) => e.state === 'alive' && e.spec.boss !== 'none') ?? null;
  }

  private end(outcome: Outcome): void {
    if (this.outcome !== null) {
      return;
    }
    this.outcome = outcome;
    this.bursts.length = 0;
    this.events.push({ type: 'end', outcome });
  }

  private ageArcs(dt: number): void {
    let w = 0;
    for (const arc of this.arcs) {
      arc.t += dt;
      if (arc.t < arc.delay + 0.14) {
        this.arcs[w++] = arc;
      }
    }
    this.arcs.length = w;
  }

  private maybeTrail(p: Projectile): void {
    const trail = p.trail;
    if (!trail || p.traveled < trail.next) {
      return;
    }
    trail.next += trail.spacing;
    this.addZone({
      kind: 'fire',
      x: p.x,
      z: p.z,
      radius: trail.radius,
      duration: trail.duration,
      tick: trail.tick,
      damage: trail.damage,
      element: 'fire',
      groundOnly: true,
    });
  }

  private vulnerability(e: Enemy): number {
    let v = 0;
    for (const z of this.zones) {
      if (z.vuln <= 0 || (z.groundOnly && e.spec.category === 'air')) {
        continue;
      }
      const reach = z.radius + e.spec.radius * 0.5;
      if ((e.x - z.x) ** 2 + (e.z - z.z) ** 2 <= reach * reach) {
        v = Math.max(v, z.vuln);
      }
    }
    return v;
  }

  private stepBoss(e: Enemy, dt: number): void {
    if (e.vulnerableT > 0) {
      e.vulnerableT = Math.max(0, e.vulnerableT - dt);
    }
    this.advanceBossPhase(e);
    if (e.dashing) {
      this.dashBoss(e, dt);
      return;
    }
    if (e.windup?.kind === 'charge' && (e.frozenT > 0 || (e.stunT > 0 && e.vulnerableT <= 0))) {
      this.cancelWindup(e);
    }
    if (e.frozenT > 0 || e.stunT > 0) {
      return;
    }
    if (e.windup) {
      e.windup.t += dt;
      e.bossTimer -= dt;
      if (e.windup.t >= e.windup.duration) {
        this.resolveWindup(e);
      }
      return;
    }
    this.holdBoss(e, dt);
    e.bossTimer -= dt;
    if (e.spec.boss === 'mutant' && e.bossPhase >= 3) {
      e.runnerTimer -= dt;
      if (e.runnerTimer <= 0) {
        e.runnerTimer = MUTANT_BOSS.runnerInterval;
        this.summon('runner', MUTANT_BOSS.runnerCount, e);
      }
    }
    if (e.bossTimer <= 0) {
      this.startBossAction(e);
    }
  }

  private advanceBossPhase(e: Enemy): void {
    const ratio = e.maxHp > 0 ? e.hp / e.maxHp : 0;
    const phase = e.spec.boss === 'iron' ? (ratio <= IRON_BOSS.phase2Hp ? 2 : 1) : ratio <= MUTANT_BOSS.phase3Hp ? 3 : ratio <= MUTANT_BOSS.phase2Hp ? 2 : 1;
    if (phase === e.bossPhase) {
      return;
    }
    e.bossPhase = phase;
    e.shield = e.spec.boss === 'mutant' && phase === 2;
    e.dashing = false;
    this.cancelWindup(e);
    e.bossTimer = 1.2;
    this.events.push({ type: 'bossPhase', id: e.spec.id, phase, rage: phase >= 2 });
  }

  private holdBoss(e: Enemy, dt: number): void {
    const hold = e.spec.boss === 'iron' ? IRON_BOSS.holdZ : (MUTANT_BOSS.holdZ[e.bossPhase - 1] ?? -10);
    if (e.z < hold - 0.05) {
      e.z = Math.min(hold, e.z + e.spec.speed * dt);
    } else if (e.z > hold + 0.05) {
      e.z = Math.max(hold, e.z - e.spec.speed * 1.4 * dt);
    }
  }

  private startBossAction(e: Enemy): void {
    if (e.spec.boss === 'iron') {
      if (e.bossPhase <= 1) {
        e.bossTimer = IRON_BOSS.summonInterval;
        this.beginWindup(e, 'rock', IRON_BOSS.rockWarning, this.rng.range(-3.2, 3.2));
      } else {
        e.bossTimer = IRON_BOSS.chargeInterval;
        this.beginWindup(e, 'charge', IRON_BOSS.chargeWarning, e.x);
      }
      return;
    }
    if (e.bossPhase <= 1) {
      e.bossTimer = MUTANT_BOSS.acidInterval;
      this.beginWindup(e, 'acid', MUTANT_BOSS.acidWarning, this.rng.range(-3, 3));
    } else if (e.bossPhase === 2) {
      e.bossTimer = MUTANT_BOSS.slamInterval;
      this.beginWindup(e, 'slam', MUTANT_BOSS.slamWarning, e.x);
    } else {
      e.bossTimer = MUTANT_BOSS.chargeInterval;
      this.beginWindup(e, 'charge', MUTANT_BOSS.chargeWarning, e.x);
    }
  }

  private beginWindup(e: Enemy, kind: BossWindupKind, duration: number, x: number): void {
    e.windup = { kind, t: 0, duration, x };
    const z = kind === 'charge' ? (e.z + this.combat.wall.meleeStopZ) / 2 : this.combat.wall.meleeStopZ;
    this.telegraphs.push({ id: this.nextId++, owner: e.id, kind: kind === 'charge' ? 'lane' : 'circle', x, z, t: 0, duration });
    if (kind === 'acid') {
      this.telegraphs.push({ id: this.nextId++, owner: e.id, kind: 'circle', x: Math.min(4, Math.max(-4, -x)), z, t: 0, duration });
    }
    this.events.push({ type: 'bossWindup', kind, x, z: e.z, duration });
  }

  private resolveWindup(e: Enemy): void {
    const windup = e.windup;
    e.windup = null;
    this.dropTelegraphs(e.id);
    if (!windup) {
      return;
    }
    if (windup.kind === 'rock') {
      this.summon('runner', IRON_BOSS.summonRunners, e);
      this.hitWall(IRON_BOSS.rockDamage, true);
    } else if (windup.kind === 'charge') {
      e.dashing = true;
    } else if (windup.kind === 'acid') {
      this.summon('walker', MUTANT_BOSS.mixed.walker, e);
      this.summon('runner', MUTANT_BOSS.mixed.runner, e);
      this.summon('spitter', MUTANT_BOSS.mixed.spitter, e);
      const x2 = Math.min(4, Math.max(-4, -windup.x));
      this.acid.push({ x: windup.x, z: e.z, vz: ACID_SPEED, damage: MUTANT_BOSS.acidDamage, alive: true });
      this.acid.push({ x: x2, z: e.z, vz: ACID_SPEED, damage: MUTANT_BOSS.acidDamage, alive: true });
      this.events.push({ type: 'spit', x: e.x, z: e.z });
    } else {
      this.summon('bomber', MUTANT_BOSS.bombers, e);
      this.summon('flyer', MUTANT_BOSS.flyers, e);
    }
  }

  private cancelWindup(e: Enemy): void {
    if (!e.windup) {
      return;
    }
    e.windup = null;
    this.dropTelegraphs(e.id);
    this.events.push({ type: 'bossInterrupt' });
  }

  private dashBoss(e: Enemy, dt: number): void {
    e.z = Math.min(e.stopZ, e.z + BOSS_DASH_SPEED * dt);
    if (e.z < e.stopZ - 1e-4) {
      return;
    }
    e.z = e.stopZ;
    e.dashing = false;
    const damage = e.spec.boss === 'iron' ? IRON_BOSS.chargeDamage : MUTANT_BOSS.chargeDamage;
    const stun = e.spec.boss === 'iron' ? IRON_BOSS.stun : MUTANT_BOSS.stun;
    this.hitWall(damage);
    e.stunT = Math.max(e.stunT, stun);
    e.vulnerableT = stun;
    this.events.push({ type: 'bossStun', x: e.x, z: e.z });
  }

  private dropTelegraphs(owner: number): void {
    let w = 0;
    for (const tel of this.telegraphs) {
      if (tel.owner !== owner) {
        this.telegraphs[w++] = tel;
      }
    }
    this.telegraphs.length = w;
  }

  private summon(id: string, count: number, boss: Enemy): void {
    const edge = this.combat.field.halfWidth - 0.8;
    for (let i = 0; i < count; i++) {
      const x = count <= 1 ? boss.x : -edge + (2 * edge * i) / Math.max(1, count - 1);
      const z = Math.max(this.combat.field.spawnZ, boss.z - 1.1 - (i % 3) * 0.45);
      this.spawnEnemy(id, { x, z });
    }
  }
}

function ageOut(list: { t: number }[], dt: number, life: number): void {
  let w = 0;
  for (const item of list) {
    item.t += dt;
    if (item.t < life) {
      list[w++] = item;
    }
  }
  list.length = w;
}
