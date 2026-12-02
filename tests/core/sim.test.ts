import { describe, expect, it } from 'vitest';
import type { LevelData, LevelEvent } from '../../src/core/level';
import { getLevel } from '../../src/core/levels';
import { Rng } from '../../src/core/rng';
import { fireInterval, Run, SIM_STEP, SLAM, SPAWN_AHEAD, type RunEvent } from '../../src/core/sim';
import { SQUAD } from '../../src/core/squad';
import { drawOffer } from '../../src/core/upgrades';
import { weaponByTier } from '../../src/core/weapons';

const wave = (distance: number, count: number, enemyId = 'enm_walker_a'): LevelEvent => ({
  distance,
  kind: 'wave',
  enemyId,
  count,
  formation: 'line',
  gates: [],
});

const finale = (distance: number): LevelEvent => ({
  distance,
  kind: 'finale_elite',
  enemyId: 'enm_elite_brute',
  count: 1,
  formation: 'line',
  gates: [],
});

function levelWith(events: LevelEvent[], patch: Partial<LevelData> = {}): LevelData {
  return { ...structuredClone(getLevel(1)), ...patch, events };
}

/** Plays a run to the end, resolving every offer with the first card. Returns all events. */
function play(run: Run, steer: (run: Run) => void = () => {}, maxSeconds = 400): RunEvent[] {
  const log: RunEvent[] = [];
  const rng = new Rng(99);
  let offers = 0;
  for (let t = 0; t < maxSeconds && run.outcome === null; t += SIM_STEP) {
    steer(run);
    run.advance(SIM_STEP);
    log.push(...run.events.splice(0));
    while (run.pendingOffers > 0) {
      run.pendingOffers--;
      const card = drawOffer(rng, run.skills, offers === 0)[0];
      offers++;
      if (card) {
        run.applySkill(card);
      }
    }
  }
  return log;
}

describe('level 1 full run', () => {
  it('spawns exactly 118 grunts, resolves all of them and passes all 6 gate groups (idle route)', () => {
    const run = new Run(getLevel(1), { seed: 1 });
    expect(run.gates).toHaveLength(6);
    expect(run.gruntsPending).toBe(118);
    const log = play(run);
    expect(run.outcome).toBe('win');
    expect(run.spawned).toBe(118);
    expect(run.gruntsPending).toBe(0);
    expect(run.kills + run.contactKills + run.escaped).toBe(118 + 1);
    expect(run.gatesPassed).toBe(6);
    expect(log.filter((e) => e.type === 'end')).toHaveLength(1);
    expect(log.some((e) => e.type === 'eliteSpawn' && e.finale)).toBe(true);
    expect(run.levelUps).toBeGreaterThanOrEqual(3);
  });

  it('the add (+) route arrives at 300 m with at least 15 soldiers (AC-SQ-08)', () => {
    for (const seed of [1, 2, 3]) {
      const run = new Run(getLevel(1), { seed });
      let at300 = -1;
      play(run, (r) => {
        r.setTarget(2);
        if (at300 < 0 && r.inFinale) {
          at300 = r.count;
        }
      });
      expect(at300, `seed ${seed}`).toBeGreaterThanOrEqual(15);
    }
  });

  it('is deterministic per seed and independent of the frame size', () => {
    const a = new Run(getLevel(1), { seed: 5 });
    const b = new Run(getLevel(1), { seed: 5 });
    for (let i = 0; i < 20; i++) {
      a.advance(0.5);
      for (let j = 0; j < 30; j++) {
        b.advance(SIM_STEP);
      }
    }
    expect(a.distance).toBeCloseTo(b.distance, 6);
    expect(a.kills).toBe(b.kills);
    expect(a.count).toBe(b.count);
  });

  it('runs forward at the design speed and spawns waves 35 m ahead', () => {
    const run = new Run(levelWith([wave(5, 4), finale(300)]), { seed: 1 });
    run.advance(1);
    expect(run.distance).toBeCloseTo(SQUAD.forwardSpeed, 5);
    run.advance(5 / SQUAD.forwardSpeed - 1 + SIM_STEP);
    expect(run.spawned).toBe(4);
    const ys = run.enemies.map((e) => e.y - run.distance);
    for (const y of ys) {
      expect(y).toBeGreaterThan(SPAWN_AHEAD - 1.5);
    }
  });
});

describe('gates in the run', () => {
  it('the squad centre picks the side: left takes 武器+1, right takes +10', () => {
    const left = new Run(getLevel(1), { seed: 1 });
    left.setTarget(-3);
    left.advance(15 / SQUAD.forwardSpeed + 0.2);
    expect(left.weaponTier).toBe(2);
    expect(left.events.some((e) => e.type === 'weapon' && e.weapon.id === 'rifle')).toBe(true);
    expect(left.gates[0]).toMatchObject({ passed: true, chosen: 0 });

    const right = new Run(getLevel(1), { seed: 1 });
    right.setTarget(3);
    right.advance(15 / SQUAD.forwardSpeed + 0.2);
    expect(right.count).toBe(SQUAD.startCount + 10);
    expect(right.weaponTier).toBe(1);
    expect(right.gates[0]).toMatchObject({ passed: true, chosen: 1 });
  });

  it('each gate triggers exactly once even if the squad wiggles across it', () => {
    const run = new Run(getLevel(1), { seed: 1 });
    run.setTarget(3);
    let flip = 1;
    for (let t = 0; t < 15 / SQUAD.forwardSpeed + 2; t += SIM_STEP) {
      flip = -flip;
      run.setTarget(flip * 3);
      run.advance(SIM_STEP);
    }
    expect(run.events.filter((e) => e.type === 'gate' && e.group === 0)).toHaveLength(1);
  });

  it('a squad of 0 after a gate fails immediately', () => {
    const level = levelWith([
      { distance: 3, kind: 'gate_group', enemyId: '', count: 0, formation: 'line', gates: [{ kind: 'subtract', amount: 50, side: 'full' }] },
      finale(300),
    ]);
    const run = new Run(level, { seed: 1 });
    run.advance(3 / SQUAD.forwardSpeed + 2 * SIM_STEP);
    expect(run.count).toBe(0);
    expect(run.outcome).toBe('fail');
    expect(run.events.filter((e) => e.type === 'end')).toEqual([{ type: 'end', outcome: 'fail' }]);
    const t = run.time;
    run.advance(1);
    expect(run.time).toBe(t);
  });
});

describe('combat', () => {
  it('auto-fires at the weapon interval and kills walkers', () => {
    const run = new Run(levelWith([wave(0, 3), finale(300)]), { seed: 1 });
    run.advance(2 + SIM_STEP);
    const shots = run.events.filter((e) => e.type === 'fire').length;
    expect(shots).toBe(Math.floor(2 / fireInterval(weaponByTier(1), 0)));
    run.advance(12);
    expect(run.kills).toBe(3);
    expect(run.events.some((e) => e.type === 'hit')).toBe(true);
    expect(run.xp + run.levelUps * 10).toBe(3);
  });

  it('shotgun fires 5 pellets per shot', () => {
    const run = new Run(levelWith([finale(300)]), { startWeaponTier: 3 });
    run.advance(1);
    const fires = run.events.filter((e): e is Extract<RunEvent, { type: 'fire' }> => e.type === 'fire');
    expect(fires.length).toBeGreaterThan(0);
    expect(fires.every((f) => f.bullets === 5 && f.weapon === 'shotgun')).toBe(true);
  });

  it('rockets explode and splash several walkers', () => {
    const run = new Run(levelWith([wave(0, 12), finale(300)]), { startWeaponTier: 5, startCount: 10, seed: 3 });
    run.advance(4);
    expect(run.events.some((e) => e.type === 'explosion')).toBe(true);
    expect(run.kills).toBeGreaterThan(run.events.filter((e) => e.type === 'explosion').length);
  });

  it('pierce lets one bullet hit several enemies in a column', () => {
    const run = new Run(levelWith([finale(300)]), { seed: 1 });
    run.applySkill('pierce');
    run.advance(0.5);
    expect(run.bullets.every((b) => b.pierce === 1)).toBe(true);
  });

  it('split spawns shards on hit', () => {
    const run = new Run(levelWith([wave(0, 6), finale(300)], { hpMultiplier: 50 }), { seed: 1 });
    run.applySkill('split');
    let shards = 0;
    for (let i = 0; i < 600 && shards === 0; i++) {
      run.advance(SIM_STEP);
      shards = run.bullets.filter((b) => b.kind === 'shard').length;
    }
    expect(shards).toBeGreaterThanOrEqual(2);
  });

  it('a walker reaching the squad costs one soldier and can wipe it out', () => {
    const run = new Run(levelWith([wave(0, 1), finale(300)], { hpMultiplier: 1000 }), { seed: 1, startCount: 1 });
    play(run, () => {}, 30);
    expect(run.contactKills).toBe(1);
    expect(run.count).toBe(0);
    expect(run.outcome).toBe('fail');
  });

  it('XP from kills queues level-up offers', () => {
    const run = new Run(levelWith([wave(0, 12), finale(300)]), { seed: 1, startCount: 30 });
    run.advance(15);
    expect(run.kills).toBeGreaterThanOrEqual(10);
    expect(run.levelUps).toBeGreaterThanOrEqual(1);
    expect(run.pendingOffers).toBe(run.levelUps);
    expect(run.events.some((e) => e.type === 'levelUp')).toBe(true);
  });
});

describe('finale elite (enemies.md)', () => {
  const finaleRun = (patch: Partial<LevelData> = {}, count = 50) => new Run(levelWith([finale(1)], { eliteHp: 1e9, ...patch }), { seed: 1, startCount: count });

  it('the squad stops and the elite walks in', () => {
    const run = finaleRun();
    run.advance(2);
    expect(run.inFinale).toBe(true);
    expect(run.distance).toBe(1);
    expect(run.events.some((e) => e.type === 'eliteSpawn' && e.finale)).toBe(true);
    expect(run.progress).toBe(1);
  });

  it('warns one second before a slam and dodging avoids it (AC-EN-03)', () => {
    const run = finaleRun();
    run.setTarget(2);
    const log = play(run, (r) => {
      if (r.slams.length > 0) {
        r.setTarget(-2.5);
      }
    }, 20);
    const warn = log.findIndex((e) => e.type === 'slamWarn');
    const slam = log.findIndex((e) => e.type === 'slam');
    expect(warn).toBeGreaterThanOrEqual(0);
    expect(slam).toBeGreaterThan(warn);
    expect(log[slam]).toMatchObject({ type: 'slam', side: 1, hit: false });
  });

  it('a slam on the squad side kills 20% (at least 3) and counts as a skill hit', () => {
    const run = finaleRun({}, 50);
    run.setTarget(2);
    const log: RunEvent[] = [];
    for (let i = 0; i < 20 * 60 && !log.some((e) => e.type === 'slam'); i++) {
      run.advance(SIM_STEP);
      log.push(...run.events.splice(0));
    }
    const slam = log.find((e): e is Extract<RunEvent, { type: 'slam' }> => e.type === 'slam');
    expect(slam).toMatchObject({ hit: true, amount: Math.max(SLAM.min, Math.round(50 * SLAM.share)) });
    expect(run.skillHits).toBe(1);
  });

  it('killing the finale elite wins', () => {
    const run = finaleRun({ eliteHp: 50 }, 20);
    play(run, () => {}, 30);
    expect(run.outcome).toBe('win');
    expect(run.summary()).toMatchObject({ outcome: 'win', levelIndex: 1, squadCount: run.count, progress: 1 });
  });
});
