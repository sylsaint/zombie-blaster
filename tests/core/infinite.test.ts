import { describe, expect, it } from 'vitest';
import { drawOffer, injectFirepower, isFirepowerCard, type Card } from '../../src/core/cards';
import { affixParam } from '../../src/core/affixes';
import { Game } from '../../src/core/game';
import {
  dmgMul,
  hpMul,
  identityForRound,
  InfiniteDirector,
  INFINITE_BOSS_IDS,
  INFINITE_GRUNT_CAP,
  INFINITE_QUEUE_LIMIT,
  INFINITE_WAVE_CAP,
  INFINITE_WAVE_WINDOW,
  infiniteBlueprints,
  infiniteCoins,
  infiniteQuitCoins,
  infiniteUnlocked,
  levelIdentity,
  plannedGruntTotal,
  powerDamageBonus,
  wavePlans,
  type FieldCensus,
  type SpawnOrder,
} from '../../src/core/infinite';
import { DRAW_CALL_BUDGET, onePercentLowFps, PerfSession, PERF_AVG_FPS_MIN, PERF_LOW_FPS_MIN } from '../../src/core/perf';
import { MAX_DAMAGE_NUMBERS } from '../../src/render/fx-canvas';
import { TRAUMA_CAP } from '../../src/render/shake';
import { ENEMY_POOL_CAPACITY, MAX_PROJECTILES, ONSCREEN_CAP, Run } from '../../src/core/sim';
import type { Enemy } from '../../src/core/entities';
import { Rng } from '../../src/core/rng';
import { BOSS_BODIES } from '../../src/core/infinite/combo';
import { applyReward, defaultSave, grantInfinite, parseSave, SAVE_VERSION } from '../../src/core/save';
import { gameData } from '../helpers/data';

const reward = { stars: 1 as const, coins: 10, blueprints: 1, firstClear: true, firstClearCoins: 10 };

function cleared(stars: 1 | 2 | 3) {
  return applyReward(defaultSave(), 6, { ...reward, stars }, true);
}

function stats() {
  const data = gameData();
  return {
    hp: (id: string) => {
      const spec = data.enemies.get(id);
      if (!spec) {
        throw new Error(id);
      }
      return spec.hp;
    },
    eliteHp: (level: number) => {
      const row = data.levels.get(level);
      if (!row) {
        throw new Error(`level ${level}`);
      }
      return row.eliteHp;
    },
  };
}

function director(seed = 1): InfiniteDirector {
  return new InfiniteDirector(new Rng(seed), stats());
}

/** Steps the director, keeping elites and bosses alive for two visits so a round can complete. */
function play(rounds: number, seed = 1): { director: InfiniteDirector; bosses: string[] } {
  const d = director(seed);
  const bosses: string[] = [];
  let elites = 0;
  let boss = 0;
  let bossHold = 0;
  for (let i = 0; i < 20000 && d.roundsCompleted < rounds; i++) {
    if (bossHold >= 2) {
      boss = 0;
      elites = 0;
      bossHold = 0;
    }
    const census: FieldCensus = { grunts: 0, elites, bosses: boss };
    const step = d.step(0.5, census);
    if (step.retireElite) {
      elites = 0;
    }
    for (const spawn of step.spawns) {
      if (spawn.role === 'elite') {
        elites = 1;
      }
      if (spawn.role === 'boss') {
        boss = 1;
        bosses.push(spawn.id);
      }
    }
    if (boss === 1) {
      bossHold++;
    }
  }
  return { director: d, bosses };
}

describe('infinite mode rules', () => {
  it('unlocks only after level 6 is cleared, at any star', () => {
    expect(infiniteUnlocked(defaultSave().levels)).toBe(false);
    const notCleared = defaultSave();
    notCleared.levels['6'] = { cleared: false, bestStars: 0 };
    expect(infiniteUnlocked(notCleared.levels)).toBe(false);
    const reached = { ...defaultSave(), unlocked: 6 };
    expect(infiniteUnlocked(reached.levels)).toBe(false);
    for (const stars of [1, 2, 3] as const) {
      expect(infiniteUnlocked(cleared(stars).levels)).toBe(true);
    }
    const game = new Game(gameData(), { save: defaultSave(), seed: 1 });
    expect(game.startInfinite()).toBe(false);
    expect(game.screen).toBe('menu');
    const open = new Game(gameData(), { save: cleared(1), seed: 1 });
    expect(open.infiniteUnlocked()).toBe(true);
    expect(open.startInfinite()).toBe(true);
    expect(open.mode).toBe('infinite');
    expect(open.screen).toBe('playing');
    expect(open.run.infinite).toBe(true);
    expect(open.level.levelIndex).toBe(1);
  });

  it('cycles identities 1 → 6 and never invents a seventh boss', () => {
    expect(INFINITE_BOSS_IDS).toHaveLength(6);
    expect(new Set(INFINITE_BOSS_IDS).size).toBe(6);
    for (const round of [1, 7, 13]) {
      expect(levelIdentity(round)).toBe(1);
      expect(identityForRound(round).bossId).toBe('highway_boss');
      expect(identityForRound(round).eliteName).toBe('腐路暴徒');
    }
    expect(levelIdentity(6)).toBe(6);
    expect(identityForRound(6).bossId).toBe('mutant_boss');
    expect(levelIdentity(12)).toBe(6);
    expect(identityForRound(18).bossName).toBe('突变巨兽');
    const played = play(8);
    expect(played.director.roundsCompleted).toBeGreaterThanOrEqual(6);
    expect(played.bosses.length).toBeGreaterThanOrEqual(6);
    for (const id of played.bosses) {
      expect(INFINITE_BOSS_IDS).toContain(id);
    }
    const modules = played.director.bossModules;
    expect(modules.length === 2 || modules.length === 3).toBe(true);
    expect(new Set(modules).size).toBe(modules.length);
    expect(modules.includes('SK-CHARGE') && modules.includes('SK-DIVE')).toBe(false);
  });

  it('soft-caps HpMul at round 20 and DmgMul at round 22', () => {
    expect(hpMul(1)).toBe(1);
    expect(dmgMul(1)).toBe(1);
    expect(hpMul(3)).toBeCloseTo(1.12 ** 2, 5);
    expect(dmgMul(3)).toBeCloseTo(1.08 ** 2, 5);
    expect(hpMul(19)).toBeCloseTo(1.12 ** 18, 5);
    expect(hpMul(19)).toBeLessThan(8);
    expect(hpMul(20)).toBe(8);
    expect(hpMul(21)).toBeCloseTo(8.48, 2);
    expect(hpMul(21)).toBeGreaterThan(8);
    expect(hpMul(30)).toBeGreaterThan(hpMul(21));
    expect(dmgMul(21)).toBeCloseTo(1.08 ** 20, 5);
    expect(dmgMul(21)).toBeLessThan(5);
    expect(dmgMul(22)).toBe(5);
    expect(dmgMul(40)).toBe(5);
    // The reference table is the same formula within the documented 5%.
    expect(hpMul(6)).toBeGreaterThan(1.76 * 0.95);
    expect(hpMul(6)).toBeLessThan(1.76 * 1.05);
    expect(dmgMul(6)).toBeGreaterThan(1.47 * 0.95);
    expect(dmgMul(6)).toBeLessThan(1.47 * 1.05);
  });

  it('plans about 240 + 75×(R-1) grunts and caps the round at 1200 from round 21', () => {
    expect(INFINITE_GRUNT_CAP).toBe(144);
    expect(INFINITE_QUEUE_LIMIT).toBe(360);
    expect(INFINITE_WAVE_CAP).toBe(240);
    expect(plannedGruntTotal(1)).toBe(240);
    expect(plannedGruntTotal(3)).toBe(390);
    expect(plannedGruntTotal(6)).toBe(615);
    expect(plannedGruntTotal(8)).toBe(765);
    expect(plannedGruntTotal(9)).toBe(840);
    expect(plannedGruntTotal(12)).toBe(930);
    expect(plannedGruntTotal(20)).toBe(1170);
    expect(plannedGruntTotal(21)).toBe(1200);
    expect(plannedGruntTotal(30)).toBe(1200);
    for (const round of [1, 2, 3, 4, 9, 21, 22]) {
      const plans = wavePlans(round);
      expect(plans.reduce((sum, n) => sum + n, 0)).toBe(plannedGruntTotal(round));
      expect(Math.max(...plans)).toBeLessThanOrEqual(INFINITE_WAVE_CAP);
      expect(plans.every((n) => n > 0)).toBe(true);
    }
  });

  it('scales elite and boss HP off the campaign bases', () => {
    const data = gameData();
    const d = director();
    let elite: SpawnOrder | undefined;
    let boss: SpawnOrder | undefined;
    const census: FieldCensus = { grunts: 0, elites: 0, bosses: 0 };
    for (let i = 0; i < 80 && (!elite || !boss); i++) {
      const step = d.step(0.5, census);
      elite ??= step.spawns.find((spawn) => spawn.role === 'elite');
      boss ??= step.spawns.find((spawn) => spawn.role === 'boss');
      if (step.spawns.some((spawn) => spawn.role === 'elite')) {
        census.elites = 1;
      }
    }
    expect(elite?.id).toBe('elite');
    expect(elite?.hp).toBeCloseTo(2200 * 1.15, 5);
    expect(INFINITE_BOSS_IDS).toContain(boss?.id);
    expect(boss?.modules?.length).toBe(2);
    expect(boss?.hp).toBeCloseTo((data.enemies.get(boss?.id ?? '')?.hp ?? 0) * 1.25, 5);
    const late = play(20).director;
    expect(late.round).toBeGreaterThanOrEqual(20);
    expect(late.hpMul).toBe(8);
    expect(late.dmgMul).toBeLessThan(5);
  });

  it('makes wave B 10% tougher and retires a leftover elite 20s after the boss', () => {
    const d = director();
    const waveA: number[] = [];
    const waveB: number[] = [];
    let elites = 0;
    let bosses = 0;
    let bossAt = -1;
    let retiredAt = -1;
    let t = 0;
    for (let i = 0; i < 120 && retiredAt < 0; i++) {
      const step = d.step(0.5, { grunts: 0, elites, bosses });
      t += 0.5;
      const eliteThisStep = step.spawns.some((spawn) => spawn.role === 'elite');
      for (const spawn of step.spawns) {
        if (spawn.role === 'grunt') {
          (elites === 0 ? waveA : waveB).push(spawn.attackScale);
        }
        if (spawn.role === 'boss') {
          bosses = 1;
          bossAt = t;
        }
      }
      if (eliteThisStep) {
        elites = 1;
      }
      if (bossAt >= 0 && step.retireElite) {
        retiredAt = t;
      }
    }
    expect(waveA.length).toBeGreaterThan(0);
    expect(waveB.length).toBeGreaterThan(0);
    expect(waveA.every((scale) => Math.abs(scale - 1) < 1e-9)).toBe(true);
    expect(waveB.every((scale) => Math.abs(scale - 1.1) < 1e-9)).toBe(true);
    expect(retiredAt - bossAt).toBeGreaterThanOrEqual(20);
    expect(retiredAt - bossAt).toBeLessThan(21);
  });

  it('keeps at most 144 living grunts and queues the overflow past 360', () => {
    const d = director();
    const blocked = d.step(2, { grunts: INFINITE_GRUNT_CAP, elites: 0, bosses: 0 });
    expect(blocked.spawns.filter((spawn) => spawn.role === 'grunt')).toHaveLength(0);
    expect(d.queueLength).toBeGreaterThan(0);
    const open = d.step(0, { grunts: 0, elites: 0, bosses: 0 });
    expect(open.spawns.filter((spawn) => spawn.role === 'grunt').length).toBeLessThanOrEqual(INFINITE_GRUNT_CAP);
    expect(open.spawns.filter((spawn) => spawn.role === 'grunt').length).toBe(Math.min(d.queueLength + open.spawns.length, INFINITE_GRUNT_CAP));

    const jammed = director(2);
    for (let i = 0; i < INFINITE_QUEUE_LIMIT; i++) {
      jammed.enqueueSummon('walker', { x: 0, z: -10 });
    }
    const overflow = jammed.step(1, { grunts: INFINITE_GRUNT_CAP, elites: 0, bosses: 0 });
    expect(jammed.queueLength).toBe(INFINITE_QUEUE_LIMIT);
    expect(overflow.jam).toBe(true);
    expect(overflow.spawns.filter((spawn) => spawn.role === 'grunt')).toHaveLength(0);

    const held = director(3);
    held.enqueueSummon('runner', { x: 1, z: -8 });
    const both = held.step(0, { grunts: 10, elites: 1, bosses: 1 });
    expect(both.spawns.filter((spawn) => spawn.role === 'grunt')).toHaveLength(0);
    expect(held.queueLength).toBe(1);
  });

  it('the running sim never puts more than 144 grunts, 1 elite and 1 boss on the field', () => {
    const run = new Run(gameData(), gameData().levels.get(1)!, { infinite: true, seed: 3 });
    for (let i = 0; i < INFINITE_GRUNT_CAP; i++) {
      run.spawnEnemy('walker', { x: (i % 9) - 4, z: -6 });
    }
    for (const e of run.enemies) {
      e.hp = 1e9;
    }
    for (let t = 0; t < 6; t += 0.1) {
      run.advance(0.1);
      run.events.length = 0;
      for (const e of run.enemies) {
        if (e.state === 'alive' && e.spec.boss === 'none' && !e.spec.elite) {
          e.hp = 1e9;
        }
      }
      const grunts = run.enemies.filter((e) => e.state === 'alive' && e.spec.boss === 'none' && !e.spec.elite).length;
      const elites = run.enemies.filter((e) => e.state === 'alive' && e.spec.elite && e.spec.boss === 'none').length;
      const bosses = run.enemies.filter((e) => e.state === 'alive' && e.spec.boss !== 'none').length;
      expect(grunts).toBeLessThanOrEqual(INFINITE_GRUNT_CAP);
      expect(elites).toBeLessThanOrEqual(1);
      expect(bosses).toBeLessThanOrEqual(1);
    }
    expect(run.queueLength).toBeGreaterThan(0);
    expect(ONSCREEN_CAP).toBe(52);
  });

  it('caps 火力强化 at 12 with diminishing returns, and leaves the other caps alone', () => {
    const data = gameData();
    const level = data.levels.get(1)!;
    const campaign = new Run(data, level, { seed: 1 });
    const infinite = new Run(data, level, { seed: 1, infinite: true });
    for (let i = 0; i < 5; i++) {
      expect(campaign.applyCard('affix:power')).toBe(true);
      expect(infinite.applyCard('affix:power')).toBe(true);
    }
    expect(campaign.applyCard('affix:power')).toBe(false);
    expect(campaign.affixLevels.power).toBe(5);
    for (let i = 0; i < 7; i++) {
      expect(infinite.applyCard('affix:power')).toBe(true);
    }
    expect(infinite.applyCard('affix:power')).toBe(true);
    expect(infinite.affixLevels.power).toBe(13);
    const per = affixParam(data.affixes, 'power', 'damage_bonus');
    expect(powerDamageBonus(5, per, true)).toBeCloseTo(5 * per, 5);
    expect(powerDamageBonus(6, per, true)).toBeCloseTo(5 * per + per * 0.7, 5);
    expect(powerDamageBonus(10, per, true)).toBeCloseTo(5 * per + 4 * per * 0.7 + per * 0.5, 5);
    expect(powerDamageBonus(12, per, true)).toBeCloseTo(5 * per + 4 * per * 0.7 + 3 * per * 0.5, 5);
    expect(powerDamageBonus(13, per, true)).toBeCloseTo(5 * per + 4 * per * 0.7 + 3 * per * 0.5 + per * 0.3, 5);
    expect(powerDamageBonus(13, per, true)).toBeGreaterThan(powerDamageBonus(12, per, true));
    expect(powerDamageBonus(6, per, false)).toBeCloseTo(6 * per, 5);
    const base = data.combat.gun.baseDamage;
    expect(campaign.gunDamage).toBeCloseTo(base * (1 + 5 * per), 5);
    expect(infinite.gunDamage).toBeCloseTo(base * (1 + powerDamageBonus(13, per, true)), 5);
    expect(infinite.gunDamage).toBeLessThan(base * (1 + 13 * per));
    const splitMax = data.affixes.get('split')?.maxLevel ?? 0;
    const burstMax = data.affixes.get('burst')?.maxLevel ?? 0;
    const volleyMax = data.affixes.get('volley')?.maxLevel ?? 0;
    expect(splitMax).toBe(2);
    expect(burstMax).toBe(3);
    expect(volleyMax).toBe(3);
    for (let i = 0; i < splitMax; i++) {
      expect(infinite.applyCard('affix:split')).toBe(true);
    }
    expect(infinite.applyCard('affix:split')).toBe(false);
    for (let i = 0; i < burstMax; i++) {
      expect(infinite.applyCard('affix:burst')).toBe(true);
    }
    expect(infinite.applyCard('affix:burst')).toBe(false);
  });

  it('injects a firepower card on a 15% roll and leaves a miss unchanged', () => {
    const filler = { id: 'affix:pierce', kind: 'affix', rarity: 'purple', title: '穿甲弹', blurb: '', level: 0, maxLevel: 3, skill: null, element: null } satisfies Card;
    const power = { ...filler, id: 'affix:power', title: '火力强化', maxLevel: 12 };
    const skill = { ...filler, id: 'skill:dry_ice', kind: 'skill', title: '干冰弹', maxLevel: 1 } satisfies Card;
    expect(injectFirepower(0.15, [filler], power).map((card) => card.id)).toEqual(['affix:pierce']);
    expect(injectFirepower(0, [filler, skill], power).map((card) => card.id)).toEqual(['affix:power', 'skill:dry_ice']);
    expect(injectFirepower(0, [power], filler).map((card) => card.id)).toEqual(['affix:power']);
    expect(injectFirepower(0, [filler], null).map((card) => card.id)).toEqual(['affix:pierce']);
    expect(isFirepowerCard(power)).toBe(true);
    const data = gameData();
    let injected = 0;
    let missed = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const cards = drawOffer(new Rng(seed), data, fullBuild(), false);
      if (cards.some(isFirepowerCard)) {
        injected++;
      } else {
        missed++;
      }
    }
    expect(injected).toBeGreaterThan(0);
    expect(missed + injected).toBe(40);
  });

  it('pays the documented coins and blueprints and stores the best round apart from campaign progress', () => {
    expect(infiniteCoins(0)).toBe(0);
    expect(infiniteCoins(1)).toBe(Math.floor(40 * 1 * (1 + 0.15)));
    expect(infiniteCoins(2)).toBe(Math.floor(40 * 2 * (1 + 0.3)));
    expect(infiniteCoins(10)).toBe(Math.floor(40 * 10 * (1 + 1.5)));
    expect(infiniteCoins(12)).toBe(Math.floor(40 * 12 * (1 + 0.15 * 10)));
    expect(infiniteBlueprints(3)).toBe(3);
    expect(infiniteBlueprints(20)).toBe(15);
    expect(infiniteQuitCoins(4)).toBe(Math.floor(infiniteCoins(4) * 0.5));
    const save = cleared(2);
    const before = save.levels['6'];
    const next = grantInfinite(save, infiniteCoins(3), infiniteBlueprints(3), 3);
    expect(next.infiniteBest).toBe(3);
    expect(next.coins).toBe(save.coins + infiniteCoins(3));
    expect(next.blueprints).toBe(save.blueprints + 3);
    expect(next.levels['6']).toEqual(before);
    expect(next.unlocked).toBe(save.unlocked);
    const quit = grantInfinite(next, infiniteQuitCoins(2), 0, 2);
    expect(quit.infiniteBest).toBe(3);
    const legacy = { ...defaultSave() };
    delete (legacy as { infiniteBest?: number }).infiniteBest;
    const loaded = parseSave(JSON.stringify(legacy));
    expect(loaded.recovered).toBe(false);
    expect(loaded.data.infiniteBest).toBe(0);
    expect(parseSave(JSON.stringify({ ...defaultSave(), infiniteBest: -1 })).recovered).toBe(true);
    expect(JSON.parse(JSON.stringify(defaultSave())).version).toBe(SAVE_VERSION);
  });

  it('can run for 12 minutes and clear at least 6 rounds without crashing', () => {
    const run = new Run(gameData(), gameData().levels.get(1)!, { infinite: true, seed: 4 });
    const perf = new PerfSession();
    let grunts = 0;
    let elites = 0;
    let bosses = 0;
    for (let t = 0; t < 12 * 60; t += 0.25) {
      for (const e of run.enemies) {
        if (e.state === 'alive') {
          e.hp = 0;
        }
      }
      run.wallHp = run.wallMax;
      run.advance(0.25);
      run.events.length = 0;
      run.pending.length = 0;
      grunts = 0;
      elites = 0;
      bosses = 0;
      for (const e of run.enemies) {
        if (e.state !== 'alive') {
          continue;
        }
        if (e.spec.boss !== 'none') {
          bosses++;
        } else if (e.spec.elite) {
          elites++;
        } else {
          grunts++;
        }
      }
      expect(grunts).toBeLessThanOrEqual(INFINITE_GRUNT_CAP);
      expect(elites).toBeLessThanOrEqual(1);
      expect(bosses).toBeLessThanOrEqual(1);
      expect(run.outcome).toBeNull();
      const enemyPool = run.enemyCensus;
      const bulletPool = run.bulletCensus;
      expect(enemyPool.offPool).toBe(0);
      expect(bulletPool.offPool).toBe(0);
      expect(enemyPool.allocated).toBe(ENEMY_POOL_CAPACITY);
      expect(bulletPool.allocated).toBe(MAX_PROJECTILES);
      expect(enemyPool.live + enemyPool.free).toBe(enemyPool.allocated);
      expect(bulletPool.live + bulletPool.free).toBe(bulletPool.allocated);
      perf.note(0.25, { drawCalls: 30, round: run.round, grunts, enemyPool, bulletPool });
    }
    expect(run.roundsCompleted).toBeGreaterThanOrEqual(6);
    expect(run.round).toBeGreaterThanOrEqual(6);
    const marks = perf.markLog;
    expect(marks.map((mark) => mark.t)).toEqual([0, 120, 360, 720]);
    expect(marks[1]?.heap).toBeNull();
    expect(marks[1]?.t).toBe(120);
    expect(marks[1]?.enemyPool?.offPool).toBe(0);
    expect(marks[3]?.fpsFirst).toBeGreaterThan(0);
    expect(marks[3]?.fpsLast).toBeGreaterThan(0);
    expect(marks[3]?.bulletPool?.offPool).toBe(0);
    expect(marks[3]?.enemyPool?.allocated).toBe(ENEMY_POOL_CAPACITY);
    for (const mark of marks) {
      expect(mark.temperatureC).toBeNull();
      expect(mark.batteryPercent).toBeNull();
      expect(mark.peakDrawCalls).toBeLessThanOrEqual(DRAW_CALL_BUDGET);
    }
    expect(DRAW_CALL_BUDGET).toBe(38);
    expect(PERF_AVG_FPS_MIN).toBe(45);
    expect(PERF_LOW_FPS_MIN).toBe(25);
    expect(TRAUMA_CAP).toBe(0.45);
    expect(MAX_DAMAGE_NUMBERS).toBe(30);
  }, 30_000);

  it('recycles enemies and bullets from fixed pools as rounds advance', () => {
    const run = new Run(gameData(), gameData().levels.get(1)!, { infinite: true, seed: 5 });
    expect(run.enemyCensus).toEqual({ live: 0, free: ENEMY_POOL_CAPACITY, allocated: ENEMY_POOL_CAPACITY, offPool: 0 });
    expect(run.bulletCensus.allocated).toBe(MAX_PROJECTILES);
    expect(run.bulletCensus.offPool).toBe(0);
    const seen = new Set<Enemy>();
    const first = run.spawnEnemy('walker', { x: 0, z: -4 });
    seen.add(first);
    expect(run.enemyCensus.live).toBe(1);
    expect(run.enemyCensus.offPool).toBe(0);
    for (let i = 0; i < 24; i++) {
      for (const e of run.enemies) {
        if (e.state === 'alive' && e.spec.boss === 'none' && !e.spec.elite) {
          e.hp = 0;
        }
      }
      run.wallHp = run.wallMax;
      run.advance(0.5);
      run.events.length = 0;
      for (const e of run.enemies) {
        seen.add(e);
      }
      expect(run.enemyCensus.offPool).toBe(0);
      expect(run.bulletCensus.offPool).toBe(0);
      expect(run.enemyCensus.allocated).toBe(ENEMY_POOL_CAPACITY);
      expect(run.bulletCensus.allocated).toBe(MAX_PROJECTILES);
    }
    expect(seen.size).toBeGreaterThan(8);
    expect(seen.size).toBeLessThanOrEqual(ENEMY_POOL_CAPACITY);
    expect(run.shotsFired).toBeGreaterThan(0);
    expect(first.id).not.toBe(0);
  });

  it('from round 4 the last grunt-B wave refills toward the cap without bursting', () => {
    const d = director(4);
    let elites = 0;
    let bosses = 0;
    for (let i = 0; i < 8000 && d.round < 4; i++) {
      const step = d.step(0.25, { grunts: 0, elites, bosses });
      if (step.spawns.some((spawn) => spawn.role === 'elite')) {
        elites = 1;
      }
      if (step.spawns.some((spawn) => spawn.role === 'boss')) {
        bosses = 1;
      }
      if (step.retireElite) {
        elites = 0;
      }
      if (bosses === 1) {
        bosses = 0;
        elites = 0;
      }
    }
    expect(d.round).toBe(4);
    const plans = wavePlans(4);
    const targets: number[] = [];
    let sum = 0;
    for (const plan of plans) {
      sum += plan;
      targets.push(sum);
    }
    let gruntsOut = 0;
    let t = 0;
    let burst = 0;
    const marks: number[] = [];
    let next = 0;
    for (let i = 0; i < 2000 && d.round === 4 && next < targets.length; i++) {
      const step = d.step(0.05, { grunts: 0, elites: 0, bosses: 0 });
      const n = step.spawns.filter((spawn) => spawn.role === 'grunt').length;
      burst = Math.max(burst, n);
      gruntsOut += n;
      t += 0.05;
      while (next < targets.length && gruntsOut >= (targets[next] ?? Number.POSITIVE_INFINITY)) {
        marks.push(t);
        next++;
      }
    }
    expect(marks).toHaveLength(plans.length);
    const durations = marks.map((time, index) => time - (marks[index - 1] ?? 0));
    const first = durations[0] ?? 0;
    const tide = durations[durations.length - 1] ?? 0;
    expect(first).toBeGreaterThan(4);
    expect(first).toBeLessThan(6);
    expect(tide).toBeLessThan(4);
    expect(tide).toBeLessThan(first);
    expect(burst).toBeLessThanOrEqual(INFINITE_GRUNT_CAP);
    expect(burst).toBeLessThan(INFINITE_GRUNT_CAP);
    const held = director(8);
    held.enqueueSummon('walker', { x: 0, z: -8 });
    const blocked = held.step(0, { grunts: INFINITE_GRUNT_CAP, elites: 0, bosses: 0 });
    expect(blocked.spawns.filter((spawn) => spawn.role === 'grunt')).toHaveLength(0);
    expect(INFINITE_WAVE_WINDOW / INFINITE_GRUNT_CAP).toBeLessThan(0.125);
  });

  it('reports average FPS and a 1% low from real frame times, with device fields left empty', () => {
    const session = new PerfSession();
    for (let i = 0; i < 1000; i++) {
      const dt = i < 10 ? 0.1 : 1 / 60;
      session.note(dt, { drawCalls: i === 0 ? 40 : 20, round: 1, grunts: 10 });
    }
    expect(session.avgFps).toBeGreaterThan(0);
    expect(session.low1Fps).toBeLessThan(session.avgFps);
    expect(onePercentLowFps([0.1, 0.1, 1 / 60])).toBeCloseTo(10, 5);
    expect(session.peakDrawCalls).toBe(40);
    expect(session.markLog[0]?.temperatureC).toBeNull();
    expect(session.markLog[0]?.batteryPercent).toBeNull();
  });

  it('keeps climbing past round 20 and stores that round instead of freezing the record', () => {
    expect(hpMul(20)).toBe(8);
    expect(hpMul(21)).toBeGreaterThan(8);
    expect(hpMul(38)).toBeGreaterThan(hpMul(21));
    const late = play(38);
    expect(late.director.roundsCompleted).toBeGreaterThanOrEqual(38);
    expect(late.director.round).toBeGreaterThanOrEqual(38);
    expect(late.director.hpMul).toBeGreaterThan(8);
    expect(late.director.eliteName).toBe('酸囊射手');
    expect(late.director.preview).toBe(late.director.bossName);
    expect(late.director.preview).not.toContain('→');
    expect(late.director.preview).not.toContain('酸囊射手');
    expect(BOSS_BODIES.map((body) => body.name)).toContain(late.director.preview);

    let save = grantInfinite(cleared(1), 0, 0, 20);
    expect(save.infiniteBest).toBe(20);
    save = grantInfinite(save, 0, 0, late.director.round);
    expect(save.infiniteBest).toBe(late.director.round);
    expect(save.infiniteBest).toBeGreaterThan(20);
    save = grantInfinite(save, 0, 0, 21);
    expect(save.infiniteBest).toBe(late.director.round);
    expect(parseSave(JSON.stringify(save)).data.infiniteBest).toBe(late.director.round);
    expect(grantInfinite(save, 0, 0, 999).infiniteBest).toBe(999);
    expect(grantInfinite(save, 0, 0, 9999).infiniteBest).toBe(9999);

    const held = new Game(gameData(), { save: grantInfinite(cleared(1), 0, 0, 20), seed: 4 });
    expect(held.startInfinite()).toBe(true);
    held.run.hitWall(1_000_000);
    for (let i = 0; i < 20 && held.screen !== 'result'; i++) {
      held.update(0.1);
    }
    expect(held.screen).toBe('result');
    expect(held.run.roundReached).toBe(1);
    expect(held.result?.record).toBe(false);
    expect(held.save.infiniteBest).toBe(20);

    const fresh = new Game(gameData(), { save: cleared(1), seed: 5 });
    expect(fresh.startInfinite()).toBe(true);
    fresh.run.hitWall(1_000_000);
    for (let i = 0; i < 20 && fresh.screen !== 'result'; i++) {
      fresh.update(0.1);
    }
    expect(fresh.result?.record).toBe(true);
    expect(fresh.result?.summary.roundReached).toBe(1);
    expect(fresh.save.infiniteBest).toBe(1);
  });

  it('quitting an infinite run pays half and does not clear a campaign level', () => {
    const game = new Game(gameData(), { save: cleared(3), seed: 9 });
    const coins = game.save.coins;
    const record = game.save.levels['1'];
    expect(game.startInfinite()).toBe(true);
    game.update(1);
    expect(game.backToMenu()).toBe(true);
    expect(game.screen).toBe('menu');
    expect(game.mode).toBe('campaign');
    expect(game.save.levels['1']).toEqual(record);
    expect(game.save.levels['6']?.cleared).toBe(true);
    expect(game.save.infiniteBest).toBeGreaterThanOrEqual(1);
    expect(game.save.coins).toBe(coins);
    expect(game.start()).toBe(true);
    expect(game.mode).toBe('campaign');
    expect(game.run.infinite).toBe(false);
  });
});

function fullBuild() {
  return {
    infinite: true as const,
    affixLevel: (id: string) => (id === 'power' || id === 'burst' || id === 'volley' ? 0 : 99),
    hasSkill: () => true,
    skillCount: 4,
    hasUpgrade: () => true,
    wallRatio: 1,
  };
}
