import { describe, expect, it } from 'vitest';
import { drawOffer, eligibleCards, type BuildView } from '../../src/core/cards';
import { xpForLevelUp } from '../../src/core/config';
import { Game, OFFER_SLOWDOWN } from '../../src/core/game';
import { Rng } from '../../src/core/rng';
import { defaultSave } from '../../src/core/save';
import { parseSkills, SKILL_IMPLS, skillImpl } from '../../src/core/skills/registry';
import type { SkillImpl } from '../../src/core/skills/types';
import type { AffixId } from '../../src/core/affixes';
import type { RunEvent } from '../../src/core/sim';
import { emptyRun, gameData, levelRun, play, rawData, withCombat } from '../helpers/data';

function build(over: Partial<BuildView> & { affixes?: Partial<Record<AffixId, number>>; skills?: string[] } = {}): BuildView {
  const skills = over.skills ?? [];
  return {
    affixLevel: (id) => over.affixes?.[id] ?? 0,
    hasSkill: (id) => skills.includes(id),
    skillCount: skills.length,
    hasUpgrade: over.hasUpgrade ?? (() => false),
    wallRatio: over.wallRatio ?? 1,
  };
}

describe('AC-SK-01 · XP curve and the opening pace', () => {
  it('the k-th level-up costs 8 + 6(k − 1) XP', () => {
    const combat = gameData().combat;
    expect([1, 2, 3, 4, 10].map((k) => xpForLevelUp(combat, k))).toEqual([8, 14, 20, 26, 62]);
  });

  it('gainXp queues one level offer per threshold crossed', () => {
    const run = emptyRun();
    run.gainXp(7);
    expect(run.pending).toEqual([]);
    run.gainXp(1 + 14);
    expect(run.levelUps).toBe(2);
    expect(run.pending).toEqual(['level', 'level']);
    expect(run.xp).toBe(0);
  });

  it('level 1: zombies spawn and the gun fires within 2 s; the first level-up comes within 10 s', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const run = levelRun(1, { seed });
      play(run, 2);
      expect(run.spawned, `seed ${seed}`).toBeGreaterThan(0);
      expect(run.shotsFired, `seed ${seed}`).toBeGreaterThan(0);
      let t = 2;
      while (run.levelUps === 0 && t < 10) {
        play(run, 0.1);
        t += 0.1;
      }
      expect(run.levelUps, `seed ${seed}: no level-up by 10 s`).toBeGreaterThan(0);
    }
  });
});

describe('AC-SK-02 · the level-up pause', () => {
  it('the game clock eases to 0 within 0.15 s, then 3 distinct non-maxed cards pop', () => {
    const game = new Game(gameData(), { save: defaultSave(), seed: 11 });
    game.start();
    game.run.gainXp(8);
    const scales: number[] = [];
    let t = 0;
    while (game.screen === 'playing' && t < 1) {
      game.update(0.01);
      t += 0.01;
      scales.push(game.timeScale);
    }
    expect(game.screen).toBe('upgrade');
    expect(t).toBeLessThanOrEqual(OFFER_SLOWDOWN + 0.02);
    expect(OFFER_SLOWDOWN).toBe(0.15);
    for (let i = 1; i < scales.length; i++) {
      expect(scales[i] ?? 0).toBeLessThanOrEqual(scales[i - 1] ?? 1);
    }
    expect(game.timeScale).toBe(0);
    const cards = game.offer?.cards ?? [];
    expect(cards).toHaveLength(3);
    expect(new Set(cards.map((c) => c.id)).size).toBe(3);
    for (const c of cards) {
      expect(c.kind === 'affix' ? c.level < c.maxLevel : true).toBe(true);
    }
    const before = game.run.time;
    game.update(0.5);
    expect(game.run.time).toBe(before);
    expect(game.pickUpgrade(0)).toBe(true);
    expect(game.screen).toBe('playing');
  });

  it('never offers a maxed affix', () => {
    const data = gameData();
    const maxed: Partial<Record<AffixId, number>> = {};
    for (const [id, spec] of data.affixes) {
      maxed[id] = spec.maxLevel;
    }
    maxed.power = 0;
    const cards = eligibleCards(data, build({ affixes: maxed })).map((w) => w.card.id);
    expect(cards.filter((c) => c.startsWith('affix:'))).toEqual(['affix:power']);
  });

  it('every offer over many draws is 3 distinct cards', () => {
    const data = gameData();
    const rng = new Rng(5);
    for (let i = 0; i < 300; i++) {
      const cards = drawOffer(rng, data, build({ skills: i % 2 ? ['thermobaric'] : [] }), i === 0);
      expect(new Set(cards.map((c) => c.id)).size).toBe(cards.length);
      expect(cards.length).toBe(3);
    }
  });
});

describe('AC-SK-03 · affixes and element gating', () => {
  const data = gameData();

  it('齐射 / 连发 / 穿甲 / 次级分裂弹 are always in the pool', () => {
    const ids = eligibleCards(data, build()).map((w) => w.card.id);
    for (const id of ['affix:volley', 'affix:burst', 'affix:pierce', 'affix:split']) {
      expect(ids).toContain(id);
    }
  });

  it.each([
    ['blast_rounds', 'thermobaric', '子弹爆炸'],
    ['frost_rounds', 'dry_ice', '急冻子弹'],
    ['shock_rounds', 'emp', '电磁子弹'],
  ] as const)('%s (%s) only appears after learning %s', (affix, skill, title) => {
    const without = eligibleCards(data, build()).map((w) => w.card.id);
    expect(without).not.toContain(`affix:${affix}`);
    const withSkill = eligibleCards(data, build({ skills: [skill] }));
    const card = withSkill.find((w) => w.card.id === `affix:${affix}`)?.card;
    expect(card?.title).toBe(title);
    const run = emptyRun();
    expect(run.applyCard(`affix:${affix}`)).toBe(false);
    expect(run.applyCard(`skill:${skill}`)).toBe(true);
    expect(run.applyCard(`affix:${affix}`)).toBe(true);
  });

  it('齐射 fans extra bullets; 连发 adds follow-up shots; 穿甲 passes through', () => {
    const run = emptyRun();
    run.applyCard('affix:volley');
    run.applyCard('affix:burst');
    run.applyCard('affix:pierce');
    run.setAim(0, -15);
    const fires = play(run, 1).filter((e) => e.type === 'fire');
    expect(fires.length).toBeGreaterThan(4);
    expect(fires.every((e) => e.type === 'fire' && e.bullets === 2)).toBe(true);
    const bullet = run.projectiles.find((p) => p.kind === 'bullet');
    expect(bullet?.pierce).toBe(1);
  });

  it('次级分裂弹 throws shards on a hit', () => {
    const run = emptyRun();
    run.applyCard('affix:split');
    run.spawnEnemy('elite', { x: 0, z: -8 });
    run.setAim(0, -8);
    play(run, 0.6);
    expect(run.projectiles.some((p) => p.kind === 'shard')).toBe(true);
  });

  it('子弹爆炸 bullets explode; 急冻子弹 slow; 电磁子弹 chain', () => {
    const blast = emptyRun();
    blast.applyCard('skill:thermobaric');
    blast.applyCard('affix:blast_rounds');
    blast.spawnEnemy('elite', { x: 0, z: -8 });
    blast.setAim(0, -8);
    expect(play(blast, 0.8).some((e) => e.type === 'explosion' && !e.big)).toBe(true);

    const frost = emptyRun();
    frost.applyCard('skill:dry_ice');
    frost.applyCard('affix:frost_rounds');
    const target = frost.spawnEnemy('elite', { x: 0, z: -8 });
    frost.setAim(0, -8);
    play(frost, 0.6);
    expect(target.slowT).toBeGreaterThan(0);

    const shock = emptyRun(1, { seed: 3 });
    shock.applyCard('skill:emp');
    shock.applyCard('affix:shock_rounds');
    shock.spawnEnemy('elite', { x: 0, z: -8 });
    shock.spawnEnemy('walker', { x: 1.5, z: -8.5 });
    shock.spawnEnemy('walker', { x: -1.5, z: -8.5 });
    shock.setAim(0, -8);
    expect(play(shock, 3).some((e) => e.type === 'chain')).toBe(true);
  });
});

describe('AC-SK-04 · the three PR1 skills and their upgrade chains', () => {
  it('温压弹 flies at the densest group and explodes 2.8 m; 爆炸强化 → 4.2 m; 烈焰火圈 leaves a fire zone; 超爆弹 splits', () => {
    const run = emptyRun();
    run.applyCard('skill:thermobaric');
    for (let i = 0; i < 6; i++) {
      run.spawnEnemy('walker', { x: 2 + (i % 3) * 0.4, z: -12 - Math.floor(i / 3) * 0.4 });
    }
    run.spawnEnemy('elite', { x: -4, z: -14 });
    run.setAim(-5, -21);
    const events = play(run, 2.5);
    const boom = events.find((e) => e.type === 'explosion' && e.big);
    expect(boom?.type === 'explosion' && boom.radius).toBeCloseTo(2.8);
    expect(boom?.type === 'explosion' && boom.x).toBeGreaterThan(1);
    expect(events.some((e) => e.type === 'skill' && e.id === 'thermobaric')).toBe(true);

    const up = emptyRun();
    up.applyCard('skill:thermobaric');
    up.applyCard('upgrade:thermobaric:blast');
    up.applyCard('upgrade:thermobaric:fire_ring');
    up.applyCard('upgrade:thermobaric:super_split');
    up.spawnEnemy('elite', { x: 0, z: -12 });
    up.setAim(-5, -21);
    let sawFireZone = false;
    const upEvents: RunEvent[] = [];
    for (let i = 0; i < 180; i++) {
      upEvents.push(...play(up, 1 / 60));
      sawFireZone ||= up.zones.some((z) => z.kind === 'fire' && z.duration === 3);
    }
    const big = upEvents.find((e) => e.type === 'explosion' && e.big);
    expect(big?.type === 'explosion' && big.radius).toBeCloseTo(4.2);
    expect(sawFireZone).toBe(true);
    expect(upEvents.some((e) => e.type === 'explosion' && Math.abs(e.radius - 1.4) < 1e-9)).toBe(true);
  });

  it('干冰弹 pierces every zombie in line and slows; 冰锥齐发 adds 2 more; 极寒冻结 freezes; 寒冰爆裂 shatters', () => {
    const run = emptyRun();
    run.applyCard('skill:dry_ice');
    const line = [-6, -9, -12, -15].map((z) => run.spawnEnemy('elite', { x: 0, z }));
    run.setAim(-5, -21);
    play(run, 1.6);
    expect(line.every((e) => e.hp < e.maxHp)).toBe(true);
    expect(line.every((e) => e.slowT > 0)).toBe(true);

    const up = emptyRun();
    up.applyCard('skill:dry_ice');
    up.applyCard('upgrade:dry_ice:fan');
    up.applyCard('upgrade:dry_ice:freeze');
    up.applyCard('upgrade:dry_ice:shatter');
    const walker = up.spawnEnemy('walker', { x: 0, z: -10 });
    walker.hp = 1e6;
    walker.maxHp = 1e6;
    up.setAim(-5, -21);
    let icicles = 0;
    let freezes = 0;
    let shards = 0;
    for (let i = 0; i < 90; i++) {
      up.advance(1 / 60);
      icicles = Math.max(icicles, up.projectiles.filter((p) => p.kind === 'icicle').length);
      shards = Math.max(shards, up.projectiles.filter((p) => p.kind === 'ice_shard').length);
      freezes += up.events.splice(0).filter((e) => e.type === 'freeze').length;
    }
    expect(icicles).toBe(3);
    expect(freezes).toBeGreaterThan(0);
    expect(walker.frozenT).toBeGreaterThan(0);
    expect(shards).toBeGreaterThan(0);
  });

  it('电磁穿刺 strikes and chains to 3; 连锁强化 chains 6; 高压电弧 leaves a field; 超频电容 cuts the cooldown 25%', () => {
    const run = emptyRun(1, { seed: 9 });
    run.applyCard('skill:emp');
    for (let i = 0; i < 8; i++) {
      const e = run.spawnEnemy('walker', { x: -3 + i * 0.8, z: -12 });
      e.hp = 1e6;
      e.maxHp = 1e6;
    }
    run.setAim(-5, -21);
    const events = play(run, 1);
    const chain = events.find((e) => e.type === 'chain');
    expect(chain?.type === 'chain' && chain.count).toBe(3);
    expect(events.some((e) => e.type === 'bolt')).toBe(true);
    expect(run.enemies.some((e) => e.stunT > 0)).toBe(true);

    const up = emptyRun(1, { seed: 9 });
    up.applyCard('skill:emp');
    up.applyCard('upgrade:emp:chain');
    up.applyCard('upgrade:emp:field');
    up.applyCard('upgrade:emp:overcharge');
    for (let i = 0; i < 10; i++) {
      const e = up.spawnEnemy('walker', { x: -4 + i * 0.8, z: -12 });
      e.hp = 1e6;
      e.maxHp = 1e6;
    }
    up.setAim(-5, -21);
    const upEvents = play(up, 1);
    const upChain = upEvents.find((e) => e.type === 'chain');
    expect(upChain?.type === 'chain' && upChain.count).toBe(6);
    expect(up.zones.some((z) => z.kind === 'electric')).toBe(true);
    const state = up.skills[0];
    expect(state && skillImpl('emp').cooldown(state)).toBeCloseTo(3);
  });
});

describe('AC-SK-04 · skill cap and the registry', () => {
  it('at the 4-skill cap no new skill cards are offered', () => {
    const data = gameData();
    expect(data.combat.maxActiveSkills).toBe(4);
    const ids = (skills: string[]) => eligibleCards(data, build({ skills })).map((w) => w.card.id);
    expect(ids([]).filter((c) => c.startsWith('skill:'))).toHaveLength(6);
    const capped = eligibleCards(withCombat({ maxActiveSkills: 2 }), build({ skills: ['thermobaric', 'emp'] })).map((w) => w.card.id);
    expect(capped.filter((c) => c.startsWith('skill:'))).toEqual([]);
    expect(capped.some((c) => c.startsWith('upgrade:'))).toBe(true);
  });

  it('a run refuses a skill past the cap', () => {
    const data = withCombat({ maxActiveSkills: 2 });
    const game = new Game(data, { save: defaultSave(), seed: 2 });
    game.start();
    const run = game.run;
    expect(run.applyCard('skill:thermobaric')).toBe(true);
    expect(run.applyCard('skill:emp')).toBe(true);
    expect(run.applyCard('skill:dry_ice')).toBe(false);
    expect(run.skills).toHaveLength(2);
  });

  it('every skill in skills.json has an implementation and vice versa', () => {
    expect(Object.keys(SKILL_IMPLS).sort()).toEqual([...gameData().skills.keys()].sort());
    expect(() => skillImpl('not_a_skill')).toThrow();
  });

  it('a new skill is one registry entry plus one JSON row', () => {
    const fake: SkillImpl = {
      params: ['damage_multiplier'],
      upgrades: { nitro: ['speed_bonus'] },
      cooldown: (s) => s.spec.cooldown,
      cast: () => false,
    };
    const rows = [
      ...(rawData().skills as unknown[]),
      {
        id: 'rail_gun',
        name: '试验炮',
        element: 'physical',
        cooldown: 8,
        blurb: '',
        params: { damage_multiplier: 4 },
        upgrades: [{ id: 'nitro', name: '', blurb: '', params: { speed_bonus: 0.3 } }],
      },
    ];
    const table = parseSkills(rows, 'skills.json', { ...SKILL_IMPLS, rail_gun: fake });
    expect(table.get('rail_gun')?.upgrades.map((u) => u.id)).toEqual(['nitro']);
    expect(() => parseSkills(rows, 'skills.json', SKILL_IMPLS)).toThrow(/rail_gun/);
  });

  it('a skill row missing a parameter its implementation needs is rejected', () => {
    const rows = JSON.parse(JSON.stringify(rawData().skills)) as { params: Record<string, number> }[];
    delete rows[0]?.params.radius;
    expect(() => parseSkills(rows)).toThrow(/radius/);
  });
});

describe('AC-SK-06 · gun affixes show up beside skills', () => {
  const data = gameData();
  const quality = ['affix:burst', 'affix:volley', 'affix:split'];
  const guns = ['affix:burst', 'affix:volley', 'affix:power', 'affix:pierce', 'affix:split'];

  it('the first offer has one gun-quality affix and one new skill', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const cards = drawOffer(new Rng(seed), data, build(), true);
      expect(cards).toHaveLength(3);
      expect(cards.some((c) => quality.includes(c.id))).toBe(true);
      expect(cards.some((c) => c.kind === 'skill')).toBe(true);
    }
  });

  it('later offers keep a gun affix until the run has three gun stacks', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const cards = drawOffer(new Rng(seed), data, build({ affixes: { burst: 1 } }), false);
      expect(cards.some((c) => guns.includes(c.id))).toBe(true);
    }
    const stocked = drawOffer(new Rng(3), data, build({ affixes: { burst: 2, volley: 1 } }), false);
    expect(stocked).toHaveLength(3);
  });
});

describe('AC-SK-05 · 精英轮盘', () => {
  it('rolls 1–3 picks with the 70 / 25 / 5 weights', () => {
    const run = emptyRun(1, { seed: 123 });
    const counts = [0, 0, 0, 0];
    for (let i = 0; i < 4000; i++) {
      const n = run.rollRoulette();
      counts[n] = (counts[n] ?? 0) + 1;
    }
    expect(counts[0]).toBe(0);
    expect((counts[1] ?? 0) / 4000).toBeCloseTo(0.7, 1);
    expect((counts[2] ?? 0) / 4000).toBeCloseTo(0.25, 1);
    expect((counts[3] ?? 0) / 4000).toBeGreaterThan(0.02);
    expect((counts[3] ?? 0) / 4000).toBeLessThan(0.09);
  });

  it('an elite kill queues the picks, hit-stops 60 ms and the modal shows "n / total"', () => {
    const game = new Game(gameData(), { save: defaultSave(), seed: 4 });
    game.start();
    const elite = game.run.spawnEnemy('elite', { x: 0, z: -10 });
    game.run.damage(elite, 1e7, 'physical');
    expect(elite.state).toBe('dying');
    const picks = game.run.pending.filter((s) => s === 'roulette').length;
    expect(picks).toBeGreaterThanOrEqual(1);
    expect(picks).toBeLessThanOrEqual(3);
    game.update(0.001);
    expect(game.hitStopping).toBe(true);
    expect(game.timeScale).toBe(0);
    let t = 0;
    while (game.screen === 'playing' && t < 1) {
      game.update(0.01);
      t += 0.01;
    }
    expect(game.screen).toBe('upgrade');
    const seen: string[] = [];
    while (game.screen === 'upgrade') {
      const offer = game.offer;
      if (!offer) {
        break;
      }
      if (offer.source === 'roulette') {
        seen.push(`${offer.index}/${offer.total}`);
      }
      game.pickUpgrade(0);
    }
    const levelPicks = seen.length;
    expect(levelPicks).toBe(picks);
    expect(seen[seen.length - 1]).toBe(`${picks}/${picks}`);
  });
});
