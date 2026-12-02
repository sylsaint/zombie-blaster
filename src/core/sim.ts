import { getEnemy, type EnemyKind, type EnemySpec } from './enemies';
import { applyGate, pickGate, type GateOutcome, type SquadStats } from './gates';
import { finaleDistance, type GateSpec, type LevelData, type LevelEvent } from './level';
import { clamp } from './math';
import type { RunSummary, Outcome } from './rewards';
import { Rng } from './rng';
import { getSkill, type SkillId } from './skills';
import { clampSquadX, formationRadius, LANE, SQUAD, stepSquadX } from './squad';
import { emptySkillLevels, xpForLevel, type SkillLevels } from './upgrades';
import { weaponByTier, type WeaponId, type WeaponSpec } from './weapons';

/** Fixed simulation step: bullets move 0.5 m per step, below the smallest enemy radius. */
export const SIM_STEP = 1 / 60;
/** Waves appear this far in front of the squad (enemies.md). */
export const SPAWN_AHEAD = 35;
/** The finale elite walks in from this far ahead while the squad holds position. */
export const FINALE_SPAWN_AHEAD = 22;
export const BULLET_RADIUS = 0.15;
/** Grunts drift toward the squad's lane position at this lateral speed once they are close. */
export const GRUNT_HOMING_SPEED = 0.55;
export const GRUNT_HOMING_RANGE = 18;
export const ELITE_TRACK_SPEED = 0.8;
/** How long a dead enemy stays around for its fall-and-shrink animation. */
export const CORPSE_TIME = 0.4;
export const HIT_FLASH_TIME = 0.08;
export const COMBO_WINDOW = 1.5;
export const MAX_BULLETS = 400;
/** Split shards: share of the parent's damage, fan half-angle and range. */
export const SPLIT = { damage: 0.5, range: 9 } as const;
/** Elite slam (enemies.md): 20% of the squad, at least 3. */
export const SLAM = { share: 0.2, min: 3, startWithin: 16 } as const;

const LANE_INNER = LANE.railX - LANE.railHalf;

export type EnemyState = 'alive' | 'dying';

export interface Enemy {
  id: number;
  spec: EnemySpec;
  x: number;
  /** World distance along the road (the squad sits at `Run.distance`). */
  y: number;
  hp: number;
  maxHp: number;
  state: EnemyState;
  /** Seconds since death (dying) — drives the fall/shrink animation. */
  deathT: number;
  /** Remaining hit-flash time. */
  flashT: number;
  /** Per-enemy animation phase offset. */
  phase: number;
  finale: boolean;
  touchT: number;
  slamT: number;
  killedByContact: boolean;
}

export type BulletKind = 'bullet' | 'rocket' | 'shard';

export interface Bullet {
  id: number;
  kind: BulletKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  traveled: number;
  range: number;
  damage: number;
  pierce: number;
  splitLevel: number;
  explosionRadius: number;
  hits: number[];
  alive: boolean;
}

export interface GateGroupState {
  index: number;
  distance: number;
  gates: GateSpec[];
  /** Index into `gates` of the gate that fired, or -1. */
  chosen: number;
  passed: boolean;
}

export interface SlamWarning {
  enemyId: number;
  /** -1 = left half of the lane, 1 = right half. */
  side: -1 | 1;
  t: number;
  duration: number;
}

export interface Explosion {
  x: number;
  y: number;
  radius: number;
  t: number;
}

export type RunEvent =
  | { type: 'fire'; weapon: WeaponId; bullets: number }
  | { type: 'hit'; kind: EnemyKind }
  | { type: 'kill'; kind: EnemyKind; combo: number; byContact: boolean }
  | { type: 'combo'; count: number }
  | { type: 'explosion'; x: number; y: number; radius: number }
  | { type: 'gate'; group: number; gate: GateSpec; outcome: GateOutcome }
  | { type: 'gateMissed'; group: number }
  | { type: 'weapon'; weapon: WeaponSpec }
  | { type: 'squadLoss'; amount: number; cause: 'contact' | 'slam' | 'gate' }
  | { type: 'levelUp'; pending: number }
  | { type: 'eliteSpawn'; finale: boolean }
  | { type: 'slamWarn'; side: -1 | 1 }
  | { type: 'slam'; side: -1 | 1; hit: boolean; amount: number }
  | { type: 'finale' }
  | { type: 'end'; outcome: Outcome };

export interface RunOptions {
  seed?: number;
  startCount?: number;
  /** Damage bonus carried in from meta progression (attack upgrades). */
  damageBonus?: number;
  startWeaponTier?: number;
}

/** Per-shot damage: weapon damage × soldiers^0.7 × (1 + damage bonus) (AC-SQ-07). */
export function shotDamage(weaponDamage: number, count: number, damageBonus: number): number {
  return weaponDamage * Math.max(count, 0) ** 0.7 * (1 + damageBonus);
}

export function fireInterval(weapon: WeaponSpec, fireRateBonus: number): number {
  return weapon.interval / (1 + Math.max(fireRateBonus, -0.9));
}

/** Wave layout in lane space: `line` packs rows across the lane, `wedge` grows rows from a point. */
export function formationSlots(count: number, formation: 'line' | 'wedge', radius: number, rng: Rng): { x: number; dy: number }[] {
  const half = Math.max(LANE_INNER - radius - 0.05, 0);
  const spacing = Math.max(radius * 2 + 0.05, 0.85);
  const perRowMax = Math.max(1, Math.floor((half * 2) / spacing) + 1);
  const slots: { x: number; dy: number }[] = [];
  const centre = formation === 'wedge' ? rng.range(-1.2, 1.2) : 0;
  let row = 0;
  while (slots.length < count) {
    const remaining = count - slots.length;
    const width = formation === 'wedge' ? Math.min(row + 1, perRowMax) : perRowMax;
    const n = Math.min(width, remaining);
    for (let i = 0; i < n; i++) {
      const x = centre + (i - (n - 1) / 2) * spacing + rng.range(-0.12, 0.12);
      slots.push({ x: clamp(x, -half, half), dy: row * 1.1 + rng.range(-0.15, 0.15) });
    }
    row++;
  }
  return slots;
}

function segmentCircleT(x0: number, y0: number, x1: number, y1: number, cx: number, cy: number, r: number): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const fx = x0 - cx;
  const fy = y0 - cy;
  const a = dx * dx + dy * dy;
  const c = fx * fx + fy * fy - r * r;
  if (c <= 0) {
    return 0;
  }
  if (a === 0) {
    return -1;
  }
  const b = 2 * (fx * dx + fy * dy);
  const disc = b * b - 4 * a * c;
  if (disc < 0) {
    return -1;
  }
  const t = (-b - Math.sqrt(disc)) / (2 * a);
  return t >= 0 && t <= 1 ? t : -1;
}

/**
 * One level run. Pure logic: the host calls `advance(dt)` and reads public state;
 * notable moments are queued in `events` for audio, VFX and UI to drain.
 */
export class Run {
  readonly rng: Rng;
  readonly finaleAt: number;
  squadX = 0;
  targetX = 0;
  distance = 0;
  count: number;
  weaponTier: number;
  damageBonus: number;
  fireRateBonus = 0;
  readonly skills: SkillLevels = emptySkillLevels();
  xp = 0;
  /** Level-ups earned so far (k in the XP formula). */
  levelUps = 0;
  /** Level-up / elite offers not yet resolved. */
  pendingOffers = 0;
  kills = 0;
  contactKills = 0;
  spawned = 0;
  escaped = 0;
  skillHits = 0;
  pickupCoins = 0;
  combo = 0;
  time = 0;
  inFinale = false;
  outcome: Outcome | null = null;
  readonly enemies: Enemy[] = [];
  readonly bullets: Bullet[] = [];
  readonly gates: GateGroupState[];
  readonly slams: SlamWarning[] = [];
  readonly explosions: Explosion[] = [];
  readonly events: RunEvent[] = [];
  private readonly beats: LevelEvent[];
  private nextBeat = 0;
  private fireT = 0;
  private comboT = 0;
  private shotIndex = 0;
  private nextId = 1;

  constructor(
    readonly level: LevelData,
    opts: RunOptions = {},
  ) {
    this.rng = new Rng(opts.seed ?? 1);
    this.count = clamp(Math.floor(opts.startCount ?? SQUAD.startCount), 0, SQUAD.logicCap);
    this.weaponTier = weaponByTier(opts.startWeaponTier ?? 1).tier;
    this.damageBonus = opts.damageBonus ?? 0;
    this.finaleAt = finaleDistance(level);
    this.gates = level.events
      .filter((e) => e.kind === 'gate_group')
      .map((e, index) => ({ index, distance: e.distance, gates: e.gates, chosen: -1, passed: false }));
    this.beats = level.events.filter((e) => e.kind !== 'gate_group');
  }

  get weapon(): WeaponSpec {
    return weaponByTier(this.weaponTier);
  }

  get stats(): SquadStats {
    return { count: this.count, weaponTier: this.weaponTier, damageBonus: this.damageBonus, fireRateBonus: this.fireRateBonus };
  }

  get gatesPassed(): number {
    return this.gates.reduce((n, g) => n + (g.passed ? 1 : 0), 0);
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

  get progress(): number {
    if (this.inFinale) {
      return 1;
    }
    return this.finaleAt > 0 ? clamp(this.distance / this.finaleAt, 0, 1) : 1;
  }

  /** Grunts the level will ever spawn that have not appeared yet. */
  get gruntsPending(): number {
    return this.beats.slice(this.nextBeat).reduce((n, b) => n + (b.kind === 'wave' ? b.count : 0), 0);
  }

  summary(): RunSummary {
    return {
      outcome: this.outcome ?? 'fail',
      levelIndex: this.level.levelIndex,
      squadCount: this.count,
      progress: this.progress,
      skillHits: this.skillHits,
      pickupCoins: this.pickupCoins,
      kills: this.kills,
      distance: this.distance,
    };
  }

  setTarget(x: number): void {
    this.targetX = clampSquadX(x, this.count);
  }

  setCount(n: number): void {
    this.count = clamp(Math.floor(n), 0, SQUAD.logicCap);
    this.targetX = clampSquadX(this.targetX, this.count);
    this.squadX = clampSquadX(this.squadX, this.count);
  }

  applySkill(id: SkillId): void {
    const spec = getSkill(id);
    this.skills[id] += 1;
    switch (id) {
      case 'reinforce':
        this.setCount(this.count + spec.magnitude);
        break;
      case 'power':
        this.damageBonus += spec.magnitude;
        break;
      case 'rapid':
        this.fireRateBonus += spec.magnitude;
        break;
      case 'split':
      case 'pierce':
      case 'burst':
        break;
    }
  }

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
    this.squadX = stepSquadX(this.squadX, this.targetX, dt, this.count);
    this.moveForward(dt);
    this.fire(dt);
    this.moveBullets(dt);
    this.moveEnemies(dt);
    this.tickTimers(dt);
    this.resolve();
  }

  private moveForward(dt: number): void {
    if (this.inFinale) {
      return;
    }
    const prev = this.distance;
    this.distance = Math.min(this.distance + SQUAD.forwardSpeed * dt, this.finaleAt);
    for (const group of this.gates) {
      if (!group.passed && prev < group.distance && this.distance >= group.distance) {
        this.crossGate(group);
      }
    }
    while (this.nextBeat < this.beats.length) {
      const beat = this.beats[this.nextBeat];
      if (!beat || beat.distance > this.distance) {
        break;
      }
      this.nextBeat++;
      this.trigger(beat);
    }
  }

  private crossGate(group: GateGroupState): void {
    group.passed = true;
    const gate = pickGate(group.gates, this.squadX);
    if (!gate) {
      this.events.push({ type: 'gateMissed', group: group.index });
      return;
    }
    group.chosen = group.gates.indexOf(gate);
    const before = this.count;
    const outcome = applyGate(this.stats, gate);
    this.weaponTier = outcome.stats.weaponTier;
    this.damageBonus = outcome.stats.damageBonus;
    this.fireRateBonus = outcome.stats.fireRateBonus;
    this.setCount(outcome.stats.count);
    this.events.push({ type: 'gate', group: group.index, gate, outcome });
    if (outcome.weaponChanged) {
      this.events.push({ type: 'weapon', weapon: this.weapon });
    }
    if (this.count < before) {
      this.events.push({ type: 'squadLoss', amount: before - this.count, cause: 'gate' });
    }
  }

  private trigger(beat: LevelEvent): void {
    const spec = getEnemy(beat.enemyId);
    const finale = beat.kind === 'finale_elite' || beat.kind === 'boss' || beat.kind === 'elite_wall';
    if (finale) {
      this.inFinale = true;
      this.distance = Math.max(this.distance, beat.distance);
      this.events.push({ type: 'finale' });
    }
    const ahead = finale ? FINALE_SPAWN_AHEAD : SPAWN_AHEAD;
    const hp = spec.kind === 'grunt' ? spec.baseHp * this.level.hpMultiplier : spec.kind === 'boss' ? this.level.bossHp : this.level.eliteHp;
    const slots = spec.kind === 'grunt' ? formationSlots(beat.count, beat.formation, spec.radius, this.rng) : this.eliteSlots(beat.count, spec);
    for (const slot of slots) {
      this.enemies.push({
        id: this.nextId++,
        spec,
        x: slot.x,
        y: this.distance + ahead + slot.dy,
        hp,
        maxHp: hp,
        state: 'alive',
        deathT: 0,
        flashT: 0,
        phase: this.rng.range(0, Math.PI * 2),
        finale,
        touchT: 0,
        slamT: 0,
        killedByContact: false,
      });
      if (spec.kind === 'grunt') {
        this.spawned++;
      }
    }
    if (spec.kind !== 'grunt') {
      this.events.push({ type: 'eliteSpawn', finale });
    }
  }

  private eliteSlots(count: number, spec: EnemySpec): { x: number; dy: number }[] {
    const n = Math.max(1, count);
    const half = Math.max(LANE_INNER - spec.radius, 0);
    return Array.from({ length: n }, (_, i) => ({ x: n === 1 ? 0 : -half + (2 * half * i) / (n - 1), dy: 0 }));
  }

  private fire(dt: number): void {
    if (this.count <= 0) {
      return;
    }
    const weapon = this.weapon;
    const interval = fireInterval(weapon, this.fireRateBonus);
    this.fireT += dt;
    let shots = 0;
    while (this.fireT >= interval && shots < 4) {
      this.fireT -= interval;
      shots++;
      this.shoot(weapon);
    }
    if (this.fireT > interval) {
      this.fireT = interval;
    }
  }

  private shoot(weapon: WeaponSpec): void {
    const radius = formationRadius(this.count);
    const golden = (this.shotIndex * 0.6180339887) % 1;
    this.shotIndex++;
    const lateral = (golden - 0.5) * 2 * radius * (this.count > 20 ? 1 : 0.6);
    const burst = this.skills.burst;
    const pellets = weapon.pellets + burst;
    const fan = weapon.pellets > 1 ? weapon.spreadDegrees + burst * 6 : burst * 5;
    const damage = shotDamage(weapon.damage, this.count, this.damageBonus);
    const kind: BulletKind = weapon.explosionRadius > 0 ? 'rocket' : 'bullet';
    let made = 0;
    for (let i = 0; i < pellets && this.bullets.length < MAX_BULLETS; i++) {
      let angle = pellets > 1 ? -fan / 2 + (fan * i) / (pellets - 1) : 0;
      if (weapon.pellets === 1 && weapon.spreadDegrees > 0) {
        angle += this.rng.range(-weapon.spreadDegrees / 2, weapon.spreadDegrees / 2);
      }
      const rad = (angle * Math.PI) / 180;
      this.bullets.push({
        id: this.nextId++,
        kind,
        x: this.squadX + lateral,
        y: this.distance + 0.6,
        vx: Math.sin(rad) * weapon.bulletSpeed,
        vy: Math.cos(rad) * weapon.bulletSpeed,
        traveled: 0,
        range: weapon.bulletRange,
        damage,
        pierce: weapon.pierce + this.skills.pierce,
        splitLevel: this.skills.split,
        explosionRadius: weapon.explosionRadius,
        hits: [],
        alive: true,
      });
      made++;
    }
    if (made > 0) {
      this.events.push({ type: 'fire', weapon: weapon.id, bullets: made });
    }
  }

  private moveBullets(dt: number): void {
    for (const b of this.bullets) {
      if (!b.alive) {
        continue;
      }
      const x1 = b.x + b.vx * dt;
      const y1 = b.y + b.vy * dt;
      let best: Enemy | null = null;
      let bestT = 2;
      for (const e of this.enemies) {
        if (e.state !== 'alive' || b.hits.includes(e.id)) {
          continue;
        }
        const t = segmentCircleT(b.x, b.y, x1, y1, e.x, e.y, e.spec.radius + BULLET_RADIUS);
        if (t >= 0 && t < bestT) {
          bestT = t;
          best = e;
        }
      }
      if (best) {
        const hx = b.x + (x1 - b.x) * bestT;
        const hy = b.y + (y1 - b.y) * bestT;
        b.traveled += Math.hypot(hx - b.x, hy - b.y);
        b.x = hx;
        b.y = hy;
        this.hitWith(b, best);
      } else {
        b.traveled += Math.hypot(x1 - b.x, y1 - b.y);
        b.x = x1;
        b.y = y1;
      }
      if (b.traveled >= b.range || Math.abs(b.x) > LANE.railX + 1) {
        b.alive = false;
      }
    }
    let w = 0;
    for (const b of this.bullets) {
      if (b.alive) {
        this.bullets[w++] = b;
      }
    }
    this.bullets.length = w;
  }

  private hitWith(b: Bullet, target: Enemy): void {
    b.hits.push(target.id);
    if (b.explosionRadius > 0) {
      this.explode(b.x, b.y, b.explosionRadius, b.damage);
      b.alive = false;
      return;
    }
    this.damage(target, b.damage);
    if (b.splitLevel > 0) {
      this.split(b, target);
    }
    if (b.pierce > 0) {
      b.pierce--;
    } else {
      b.alive = false;
    }
  }

  private split(parent: Bullet, target: Enemy): void {
    const shards = parent.splitLevel + 1;
    const spread = getSkill('split').spreadDegrees;
    const heading = Math.atan2(parent.vx, parent.vy);
    const speed = Math.hypot(parent.vx, parent.vy);
    for (let i = 0; i < shards && this.bullets.length < MAX_BULLETS; i++) {
      const offset = shards > 1 ? -spread + (2 * spread * i) / (shards - 1) : 0;
      const a = heading + (offset * Math.PI) / 180;
      this.bullets.push({
        id: this.nextId++,
        kind: 'shard',
        x: parent.x,
        y: parent.y,
        vx: Math.sin(a) * speed,
        vy: Math.cos(a) * speed,
        traveled: 0,
        range: SPLIT.range,
        damage: parent.damage * SPLIT.damage,
        pierce: 0,
        splitLevel: 0,
        explosionRadius: 0,
        hits: [target.id],
        alive: true,
      });
    }
  }

  private explode(x: number, y: number, radius: number, damage: number): void {
    this.explosions.push({ x, y, radius, t: 0 });
    this.events.push({ type: 'explosion', x, y, radius });
    for (const e of this.enemies) {
      if (e.state === 'alive' && Math.hypot(e.x - x, e.y - y) <= radius + e.spec.radius) {
        this.damage(e, damage);
      }
    }
  }

  private damage(e: Enemy, amount: number): void {
    if (e.state !== 'alive') {
      return;
    }
    e.hp -= amount;
    e.flashT = HIT_FLASH_TIME;
    this.events.push({ type: 'hit', kind: e.spec.kind });
    if (e.hp <= 0) {
      this.kill(e, false);
    }
  }

  private kill(e: Enemy, byContact: boolean): void {
    e.state = 'dying';
    e.deathT = 0;
    e.hp = 0;
    e.killedByContact = byContact;
    if (byContact) {
      this.contactKills++;
      this.events.push({ type: 'kill', kind: e.spec.kind, combo: this.combo, byContact: true });
      return;
    }
    this.kills++;
    this.combo++;
    this.comboT = COMBO_WINDOW;
    if (this.combo === 20 || this.combo === 50 || this.combo === 100) {
      this.events.push({ type: 'combo', count: this.combo });
    }
    this.events.push({ type: 'kill', kind: e.spec.kind, combo: this.combo, byContact: false });
    this.pickupCoins += e.spec.gold;
    this.gainXp(e.spec.xp);
    if (e.spec.grantsOffer && !e.finale) {
      this.pendingOffers++;
      this.events.push({ type: 'levelUp', pending: this.pendingOffers });
    }
    this.removeSlams(e.id);
  }

  private gainXp(amount: number): void {
    this.xp += amount;
    while (this.xp >= xpForLevel(this.levelUps + 1)) {
      this.xp -= xpForLevel(this.levelUps + 1);
      this.levelUps++;
      this.pendingOffers++;
      this.events.push({ type: 'levelUp', pending: this.pendingOffers });
    }
  }

  private loseSoldiers(amount: number, cause: 'contact' | 'slam'): void {
    const before = this.count;
    this.setCount(this.count - amount);
    if (this.count < before) {
      this.events.push({ type: 'squadLoss', amount: before - this.count, cause });
    }
  }

  private moveEnemies(dt: number): void {
    const reach = formationRadius(this.count);
    for (const e of this.enemies) {
      if (e.state !== 'alive') {
        continue;
      }
      if (e.spec.kind === 'grunt') {
        this.moveGrunt(e, dt, reach);
      } else {
        this.moveElite(e, dt, reach);
      }
      if (this.count <= 0) {
        return;
      }
    }
  }

  private moveGrunt(e: Enemy, dt: number, reach: number): void {
    e.y -= e.spec.speed * dt;
    const ahead = e.y - this.distance;
    if (ahead < GRUNT_HOMING_RANGE) {
      const step = GRUNT_HOMING_SPEED * dt;
      e.x += clamp(this.squadX - e.x, -step, step);
    }
    const half = LANE_INNER - e.spec.radius;
    e.x = clamp(e.x, -half, half);
    const r = reach + e.spec.radius;
    const dx = e.x - this.squadX;
    if (dx * dx + ahead * ahead < r * r) {
      this.kill(e, true);
      this.loseSoldiers(e.spec.weight, 'contact');
      return;
    }
    if (ahead < -(reach + 3)) {
      e.state = 'dying';
      e.deathT = CORPSE_TIME;
      this.escaped++;
    }
  }

  private moveElite(e: Enemy, dt: number, reach: number): void {
    const ahead = e.y - this.distance;
    const r = reach + e.spec.radius;
    const dx = e.x - this.squadX;
    const touching = dx * dx + ahead * ahead < r * r;
    if (!touching && ahead > 0) {
      const near = e.spec.nearSpeed > 0 && ahead <= e.spec.nearDistance;
      e.y -= (near ? e.spec.nearSpeed : e.spec.speed) * dt;
    }
    const step = ELITE_TRACK_SPEED * dt;
    e.x = clamp(e.x + clamp(this.squadX - e.x, -step, step), -(LANE_INNER - e.spec.radius), LANE_INNER - e.spec.radius);

    if (touching && e.spec.touchPeriod > 0) {
      e.touchT += dt;
      if (e.touchT >= e.spec.touchPeriod) {
        e.touchT -= e.spec.touchPeriod;
        this.loseSoldiers(e.spec.touchDamage, 'contact');
      }
    } else {
      e.touchT = 0;
    }

    if (e.spec.slamInterval > 0 && ahead < SLAM.startWithin) {
      e.slamT += dt;
      const warning = this.slams.find((s) => s.enemyId === e.id);
      if (!warning && e.slamT >= e.spec.slamInterval - e.spec.warnTime) {
        const side: -1 | 1 = this.squadX < 0 ? -1 : 1;
        this.slams.push({ enemyId: e.id, side, t: 0, duration: e.spec.warnTime });
        this.events.push({ type: 'slamWarn', side });
      }
    }
  }

  private tickTimers(dt: number): void {
    for (let i = this.slams.length - 1; i >= 0; i--) {
      const s = this.slams[i];
      if (!s) {
        continue;
      }
      s.t += dt;
      if (s.t >= s.duration) {
        this.slams.splice(i, 1);
        const elite = this.enemies.find((e) => e.id === s.enemyId);
        if (elite) {
          elite.slamT = 0;
        }
        const hit = (this.squadX < 0 ? -1 : 1) === s.side && this.count > 0;
        const amount = hit ? Math.max(SLAM.min, Math.round(this.count * SLAM.share)) : 0;
        if (hit) {
          this.skillHits++;
          this.loseSoldiers(amount, 'slam');
        }
        this.events.push({ type: 'slam', side: s.side, hit, amount });
      }
    }
    for (const e of this.enemies) {
      if (e.flashT > 0) {
        e.flashT = Math.max(0, e.flashT - dt);
      }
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
    for (const x of this.explosions) {
      x.t += dt;
    }
    while (this.explosions.length > 0 && (this.explosions[0]?.t ?? 0) > 0.45) {
      this.explosions.shift();
    }
    if (this.comboT > 0) {
      this.comboT -= dt;
      if (this.comboT <= 0) {
        this.combo = 0;
      }
    }
  }

  private removeSlams(enemyId: number): void {
    for (let i = this.slams.length - 1; i >= 0; i--) {
      if (this.slams[i]?.enemyId === enemyId) {
        this.slams.splice(i, 1);
      }
    }
  }

  private resolve(): void {
    if (this.outcome !== null) {
      return;
    }
    if (this.count <= 0) {
      this.end('fail');
      return;
    }
    if (this.inFinale && !this.enemies.some((e) => e.finale && e.state === 'alive')) {
      this.end('win');
    }
  }

  private end(outcome: Outcome): void {
    this.outcome = outcome;
    this.slams.length = 0;
    this.events.push({ type: 'end', outcome });
  }
}
