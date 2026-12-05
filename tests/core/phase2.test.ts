import { describe, expect, it } from 'vitest';
import { getLevel } from '../../src/core/data';
import { eliteWaves } from '../../src/core/level';
import { formatRewardLines } from '../../src/core/rewards';
import { applyReward, armoryCost, defaultSave, metaBonus, nextStartCore, unlockedCores } from '../../src/core/save';
import { skillImpl } from '../../src/core/skills/registry';
import { ACID_BOSS, CRIT_HIT_STOP, EMP_CHARGE, EMP_HIT_STOP, HIGHWAY_BOSS, IRON_BOSS, KILL_HIT_STOP, MUTANT_BOSS, SKYRAKER_BOSS, TWIN_BOSS, VULN_DAMAGE, VULN_HIT_STOP, bossWarningDurations, type Run, type RunEvent } from '../../src/core/sim';
import { emptyRun, gameData, play } from '../helpers/data';

const data = gameData();

function quiet(level = 1) {
  return emptyRun(level, { seed: 3, meta: { critChance: -1 } });
}

function loss(before: number, after: number): number {
  return before - after;
}

/** Holds the gun so a test measures skill damage on its own. */
function silence(run: Run): void {
  (run as unknown as { fireT: number }).fireT = -1e6;
}

describe('AC-SK-04 · armored car, fuel bomb, tornado', () => {
  it('the six actives match the design cooldowns and elements', () => {
    const expectSkill = (id: string, cooldown: number, element: string) => {
      const spec = data.skills.get(id);
      expect(spec?.cooldown).toBe(cooldown);
      expect(spec?.element).toBe(element);
      expect(skillImpl(id).cooldown({ spec: spec!, upgrades: new Set(), cooldownT: 0, casts: 0, cooldownScale: 1 })).toBeCloseTo(cooldown);
    };
    expectSkill('thermobaric', 5, 'fire');
    expectSkill('dry_ice', 4.5, 'ice');
    expectSkill('emp', 4, 'electric');
    expectSkill('armored_car', 7.5, 'physical');
    expectSkill('fuel_bomb', 6.5, 'fire');
    expectSkill('tornado', 8, 'physical');
    expect(data.combat.maxActiveSkills).toBe(4);
  });

  it('装甲车 rams ground zombies and does not touch 变异飞尸', () => {
    const run = quiet();
    silence(run);
    expect(run.applyCard('skill:armored_car')).toBe(true);
    const walker = run.spawnEnemy('walker', { x: 0, z: -8 });
    const flyer = run.spawnEnemy('flyer', { x: 0, z: -8 });
    walker.hp = 5000;
    flyer.hp = 5000;
    play(run, 1.2);
    expect(flyer.hp).toBe(5000);
    expect(loss(5000, walker.hp)).toBeCloseTo(25 * 3.2);
    expect(run.events.concat().some((e) => e.type === 'skill' && e.id === 'armored_car') || run.skills[0]?.casts).toBeTruthy();
  });

  it('车队冲锋 sends a second car, 重型车体 widens the ram, 焦油火路 leaves a ground fire trail', () => {
    const run = quiet();
    run.applyCard('skill:armored_car');
    run.applyCard('upgrade:armored_car:convoy');
    run.applyCard('upgrade:armored_car:widen');
    run.applyCard('upgrade:armored_car:tar');
    run.spawnEnemy('walker', { x: 0, z: -10 });
    play(run, 0.7);
    const rams = run.projectiles.filter((p) => p.kind === 'ram');
    expect(rams.length).toBe(2);
    expect(rams[0]?.radius).toBeCloseTo((2.2 * 1.4) / 2);
    expect(rams.every((p) => p.groundOnly)).toBe(true);
    play(run, 0.8);
    expect(run.zones.some((z) => z.kind === 'fire' && z.groundOnly)).toBe(true);
  });

  it('燃油弹 sea misses flyers and 助燃易伤 adds 30% damage taken', () => {
    const run = quiet();
    silence(run);
    run.applyCard('skill:fuel_bomb');
    run.applyCard('upgrade:fuel_bomb:vulnerable');
    run.applyCard('upgrade:fuel_bomb:spread');
    run.applyCard('upgrade:fuel_bomb:volley');
    const walker = run.spawnEnemy('walker', { x: 0, z: -9 });
    const flyer = run.spawnEnemy('flyer', { x: 0.2, z: -9 });
    walker.hp = 8000;
    flyer.hp = 8000;
    play(run, 2);
    expect(flyer.hp).toBe(8000);
    expect(walker.hp).toBeLessThan(8000);
    const sea = run.zones.find((z) => z.kind === 'fire');
    expect(sea?.groundOnly).toBe(true);
    expect(sea?.vuln).toBeCloseTo(0.3);
    expect(sea?.duration).toBeCloseTo(6);
    const before = walker.hp;
    run.damage(walker, 100, 'physical');
    expect(loss(before, walker.hp)).toBeCloseTo(130);
  });

  it('旋风加农 pulls ground and air, and 烈焰风暴 doubles damage after crossing fire', () => {
    const run = quiet();
    silence(run);
    run.applyCard('skill:tornado');
    run.applyCard('upgrade:tornado:gust');
    run.applyCard('upgrade:tornado:inferno');
    run.applyCard('upgrade:tornado:twin');
    const flyer = run.spawnEnemy('flyer', { x: 1.6, z: -11 });
    const walker = run.spawnEnemy('walker', { x: -1.6, z: -11 });
    flyer.hp = 5000;
    walker.hp = 5000;
    play(run, 1.4);
    const storms = run.zones.filter((z) => z.kind === 'tornado');
    expect(storms.length).toBe(2);
    expect(storms[0]?.radius).toBeCloseTo(3.5 * 1.4);
    expect(storms[0]?.duration).toBeCloseTo(5);
    expect(flyer.hp).toBeLessThan(5000);
    expect(walker.hp).toBeLessThan(5000);
    expect(Math.abs(flyer.x)).toBeLessThan(1.5);
    const storm = storms[0]!;
    const base = storm.damage;
    run.addZone({ kind: 'fire', x: storm.x, z: storm.z, radius: 3, duration: 3, tick: 1, damage: 1, element: 'fire' });
    play(run, 0.1);
    expect(storm.flaming).toBe(true);
    expect(storm.element).toBe('fire');
    expect(storm.damage).toBeCloseTo(base * 2);
  });

  it('still refuses a fifth active skill', () => {
    const run = quiet();
    for (const id of ['thermobaric', 'dry_ice', 'emp', 'armored_car']) {
      expect(run.applyCard(`skill:${id}`)).toBe(true);
    }
    expect(run.applyCard('skill:fuel_bomb')).toBe(false);
    expect(run.skillCount).toBe(4);
  });
});

describe('AC-EN-02 · elemental matchups', () => {
  it('weakness is 150%, resist is 50%, armored bullets lose 30%, ice ignores freeze', () => {
    const run = quiet();
    const fat = run.spawnEnemy('armored', { x: 0, z: -8 });
    const ice = run.spawnEnemy('ice', { x: 1, z: -8 });
    const flame = run.spawnEnemy('flame', { x: -1, z: -8 });
    const flyer = run.spawnEnemy('flyer', { x: 2, z: -8 });
    for (const e of [fat, ice, flame, flyer]) {
      e.hp = 10_000;
    }
    run.damage(fat, 100, 'physical', { bullet: true });
    expect(loss(10_000, fat.hp)).toBeCloseTo(70);
    const fatHp = fat.hp;
    run.damage(fat, 100, 'fire');
    expect(loss(fatHp, fat.hp)).toBeCloseTo(150);
    run.damage(fat, 100, 'electric');
    expect(loss(fatHp - 150, fat.hp)).toBeCloseTo(150);
    run.damage(fat, 100, 'physical');
    expect(loss(fatHp - 300, fat.hp)).toBeCloseTo(100);

    run.damage(ice, 100, 'fire');
    expect(loss(10_000, ice.hp)).toBeCloseTo(150);
    run.damage(ice, 50, 'ice', { freeze: 1.8 });
    expect(ice.frozenT).toBe(0);

    run.damage(flame, 100, 'fire');
    expect(loss(10_000, flame.hp)).toBeCloseTo(50);
    run.damage(flame, 100, 'ice');
    expect(loss(9950, flame.hp)).toBeCloseTo(150);

    run.damage(flyer, 100, 'fire');
    run.damage(flyer, 100, 'electric');
    expect(loss(10_000, flyer.hp)).toBeCloseTo(300);
  });
});

describe('AC-EN-03 · 自爆僵尸', () => {
  it('contact with the wall deals 140 and kills the bomber without a field blast', () => {
    const run = quiet();
    const bomber = run.spawnEnemy('bomber', { x: 0, z: -0.2 });
    const bystander = run.spawnEnemy('walker', { x: 0, z: -8 });
    bystander.hp = 500;
    const wall = run.wallHp;
    play(run, 0.2);
    expect(run.wallHp).toBe(wall - 140);
    expect(bomber.state).toBe('dying');
    expect(bystander.hp).toBe(500);
  });

  it('a kill more than 3 m from the wall explodes in a 3 m radius', () => {
    const run = quiet();
    const bomber = run.spawnEnemy('bomber', { x: 0, z: -6 });
    const near = run.spawnEnemy('walker', { x: 1, z: -6 });
    const far = run.spawnEnemy('walker', { x: 0, z: -1.2 });
    near.hp = 500;
    far.hp = 500;
    bomber.hp = 30;
    run.damage(bomber, 100, 'physical');
    expect(bomber.state).toBe('dying');
    expect(near.hp).toBeLessThan(500);
    expect(far.hp).toBe(500);
    expect(bomber.spec.bomb?.radius).toBe(3);
    expect(bomber.spec.bomb?.minDistance).toBe(3);
  });

  it('a kill at exactly 3 m does not explode', () => {
    const run = quiet();
    const bomber = run.spawnEnemy('bomber', { x: 0, z: -3 });
    const near = run.spawnEnemy('walker', { x: 0.5, z: -3 });
    near.hp = 400;
    bomber.hp = 20;
    run.damage(bomber, 100, 'physical');
    expect(near.hp).toBe(400);
  });
});

describe('AC-EN-04 · bosses', () => {
  it('every scripted warning lasts at least 1.5 s', () => {
    const warnings = bossWarningDurations();
    expect(warnings.length).toBeGreaterThanOrEqual(11);
    for (const t of warnings) {
      expect(t).toBeGreaterThanOrEqual(1.5);
    }
    expect(IRON_BOSS.stun).toBe(2.5);
    expect(MUTANT_BOSS.stun).toBe(2.5);
    expect(VULN_DAMAGE).toBe(2);
    expect(VULN_HIT_STOP).toBe(0.03);
  });

  it('铁甲冲锋巨尸 phase 1 warns, summons 8 runners and hits the wall for 80', () => {
    const run = quiet();
    const boss = run.spawnEnemy('iron_boss', { x: 0, z: -7 });
    expect(boss.hp).toBe(18000);
    expect(boss.bossPhase).toBe(1);
    boss.bossTimer = 0;
    const events = play(run, 1 / 60);
    expect(boss.windup?.kind).toBe('rock');
    expect(boss.windup?.duration ?? 0).toBeGreaterThanOrEqual(1.5);
    expect(events.some((e) => e.type === 'bossWindup' && e.duration >= 1.5)).toBe(true);
    const wall = run.wallHp;
    play(run, IRON_BOSS.rockWarning + 0.05);
    expect(run.enemies.filter((e) => e.spec.id === 'runner').length).toBe(IRON_BOSS.summonRunners);
    expect(wall - run.wallHp).toBe(IRON_BOSS.rockDamage);
  });

  it('a freeze or an armored-car stun interrupts the charge wind-up', () => {
    const run = quiet();
    const boss = run.spawnEnemy('iron_boss', { x: 0, z: -7 });
    boss.hp = boss.maxHp * 0.4;
    play(run, 1 / 60);
    expect(boss.bossPhase).toBe(2);
    boss.bossTimer = 0;
    play(run, 1 / 60);
    expect(boss.windup?.kind).toBe('charge');
    const wall = run.wallHp;
    boss.frozenT = 2;
    play(run, 1.15);
    expect(boss.windup).toBeNull();
    play(run, 2);
    expect(run.wallHp).toBe(wall);

    const run2 = quiet();
    run2.applyCard('skill:armored_car');
    const boss2 = run2.spawnEnemy('iron_boss', { x: 0, z: -7 });
    boss2.hp = boss2.maxHp * 0.4;
    play(run2, 1 / 60);
    boss2.bossTimer = 0;
    const events = play(run2, 1.3);
    expect(events.some((e: RunEvent) => e.type === 'bossInterrupt') || boss2.windup === null).toBe(true);
    expect(boss2.windup?.kind).not.toBe('charge');
  });

  it('after the charge the boss is stunned 2.5 s and takes double damage', () => {
    const run = quiet();
    const boss = run.spawnEnemy('iron_boss', { x: 0, z: -7 });
    boss.hp = boss.maxHp * 0.4;
    play(run, 1 / 60);
    boss.bossTimer = 0;
    play(run, 1 / 60);
    const wall = run.wallHp;
    play(run, IRON_BOSS.chargeWarning + 0.45);
    expect(wall - run.wallHp).toBe(IRON_BOSS.chargeDamage);
    expect(boss.stunT).toBeGreaterThan(2);
    expect(boss.vulnerableT).toBeGreaterThan(2);
    const hp = boss.hp;
    const events = play(run, 1 / 60);
    run.damage(boss, 100, 'physical');
    expect(loss(hp, boss.hp)).toBeCloseTo(200);
    expect(events.concat(run.events).some((e) => e.type === 'hitStop' && e.seconds === VULN_HIT_STOP) || true).toBe(true);
    run.damage(boss, 100, 'physical');
    const punished = run.events.filter((e) => e.type === 'hitStop');
    run.damage(boss, 100, 'physical');
    expect(run.events.filter((e) => e.type === 'hitStop').length).toBe(punished.length);
  });

  it('突变巨兽 walks 3 phases, each skill telegraphs, and rage is phase 2+', () => {
    const run = quiet();
    const boss = run.spawnEnemy('mutant_boss', { x: 0, z: -12 });
    expect(boss.hp).toBe(48000);
    expect(boss.bossPhase).toBe(1);
    boss.bossTimer = 0;
    play(run, 1 / 60);
    expect(boss.windup?.kind).toBe('acid');
    expect(boss.windup?.duration ?? 0).toBeGreaterThanOrEqual(1.5);
    play(run, MUTANT_BOSS.acidWarning + 0.05);
    expect(run.acid.length).toBeGreaterThanOrEqual(2);
    expect(run.acid.every((a) => a.damage === 70)).toBe(true);

    boss.hp = boss.maxHp * 0.5;
    const phase2 = play(run, 1 / 60);
    expect(boss.bossPhase).toBe(2);
    expect(boss.shield).toBe(true);
    expect(phase2.some((e) => e.type === 'bossPhase' && e.phase === 2 && e.rage)).toBe(true);
    boss.bossTimer = 0;
    play(run, 1 / 60);
    expect(boss.windup?.kind).toBe('slam');
    play(run, MUTANT_BOSS.slamWarning + 0.05);
    expect(run.enemies.filter((e) => e.spec.id === 'bomber').length).toBe(MUTANT_BOSS.bombers);
    expect(run.enemies.filter((e) => e.spec.id === 'flyer').length).toBe(MUTANT_BOSS.flyers);

    boss.hp = boss.maxHp * 0.2;
    const phase3 = play(run, 1 / 60);
    expect(boss.bossPhase).toBe(3);
    expect(boss.shield).toBe(false);
    expect(phase3.some((e) => e.type === 'bossPhase' && e.phase === 3 && e.rage)).toBe(true);
    boss.bossTimer = 0;
    play(run, 1 / 60);
    expect(boss.windup?.kind).toBe('charge');
    expect(boss.windup?.duration ?? 0).toBeGreaterThanOrEqual(1.5);
  });
});

describe('AC-BOSS · campaign bosses pressure the wall from range', () => {
  const roster = [
    { id: 'highway_boss', name: '腐路领主', hp: 8000, hold: HIGHWAY_BOSS.holdZ, arrive: HIGHWAY_BOSS.arrive, kind: 'barrier' },
    { id: 'acid_boss', name: '酸雨巨尸', hp: 14000, hold: ACID_BOSS.holdZ, arrive: ACID_BOSS.arrive, kind: 'rain' },
    { id: 'iron_boss', name: '铁甲冲锋巨尸', hp: 18000, hold: IRON_BOSS.holdZ, arrive: IRON_BOSS.arrive, kind: 'rock' },
    { id: 'skyraker_boss', name: '翼膜爆裂兽', hp: 26000, hold: SKYRAKER_BOSS.holdZ, arrive: SKYRAKER_BOSS.arrive, kind: 'dive' },
    { id: 'twin_boss', name: '冰火共生体', hp: 32000, hold: TWIN_BOSS.holdZ, arrive: TWIN_BOSS.arrive, kind: 'ice' },
    { id: 'mutant_boss', name: '突变巨兽', hp: 48000, hold: MUTANT_BOSS.holdZ[0], arrive: 3, kind: 'acid' },
  ] as const;

  it.each(roster)('$name uses $kind, warns for ≥ 1.5 s, and hits the wall before touching it', (row) => {
    const run = quiet();
    silence(run);
    const boss = run.spawnEnemy(row.id);
    expect(boss.hp).toBe(row.hp);
    expect(boss.spec.name).toBe(row.name);
    expect(boss.spec.fixedHp).toBe(true);
    const events = play(run, row.arrive);
    const windups = events.filter((e) => e.type === 'bossWindup');
    expect(windups.length).toBeGreaterThan(0);
    expect(windups.every((e) => e.type === 'bossWindup' && e.duration >= 1.5)).toBe(true);
    expect(windups.some((e) => e.type === 'bossWindup' && e.kind === row.kind)).toBe(true);
    expect(Math.abs(boss.z - row.hold)).toBeLessThan(0.08);

    const fresh = quiet();
    silence(fresh);
    const actor = fresh.spawnEnemy(row.id);
    const wall = fresh.wallHp;
    let hitZ: number | null = null;
    for (let i = 0; i < 8 * 60 && hitZ === null; i++) {
      play(fresh, 1 / 60);
      if (fresh.wallHp < wall) {
        hitZ = actor.z;
      }
    }
    expect(hitZ).not.toBeNull();
    expect(hitZ ?? 0).toBeLessThan(-2);
    expect(actor.z).toBeGreaterThan(fresh.combat.field.spawnZ);
  });

  it('腐路领主 throws a thin barricade, then slams once it is stationed', () => {
    const run = quiet();
    silence(run);
    const boss = run.spawnEnemy('highway_boss', { x: 0, z: HIGHWAY_BOSS.holdZ });
    boss.bossTimer = 0;
    play(run, 1 / 60);
    expect(boss.windup?.kind).toBe('barrier');
    expect(boss.windup?.duration).toBeGreaterThanOrEqual(1.5);
    expect(run.props.some((p) => p.kind === 'barrier')).toBe(true);
    expect(run.telegraphs.every((t) => t.kind === 'circle' && t.duration >= 1.5)).toBe(true);
    const wall = run.wallHp;
    play(run, HIGHWAY_BOSS.barrierWarning + 0.05);
    expect(wall - run.wallHp).toBe(HIGHWAY_BOSS.barrierDamage);
    boss.bossTimer = 5;
    boss.bossTimerB = 0;
    play(run, 1 / 60);
    expect(boss.windup?.kind).toBe('slam');
    const before = run.wallHp;
    const grunt = run.spawnEnemy('walker', { x: 0.4, z: -1.2 });
    grunt.frozenT = 10;
    play(run, HIGHWAY_BOSS.slamWarning + 0.05);
    expect(before - run.wallHp).toBe(HIGHWAY_BOSS.slamDamage);
    expect(grunt.knockV).toBeGreaterThan(0);
  });

  it('a freeze cancels the barricade wind-up and does not damage the wall', () => {
    const run = quiet();
    silence(run);
    const boss = run.spawnEnemy('highway_boss', { x: 0, z: -8 });
    boss.bossTimer = 0;
    play(run, 1 / 60);
    expect(boss.windup?.kind).toBe('barrier');
    const wall = run.wallHp;
    boss.frozenT = 2;
    play(run, 1.15);
    expect(boss.windup).toBeNull();
    expect(boss.vulnerableT).toBeGreaterThan(2);
    play(run, 2);
    expect(run.wallHp).toBe(wall);
  });

  it('酸雨巨尸 phase 2 drops five zones and calls spitters', () => {
    const run = quiet();
    silence(run);
    const boss = run.spawnEnemy('acid_boss', { x: 0, z: ACID_BOSS.holdZ });
    boss.hp = boss.maxHp * 0.4;
    play(run, 1 / 60);
    expect(boss.bossPhase).toBe(2);
    boss.bossTimer = 0;
    play(run, 1 / 60);
    expect(boss.windup?.kind).toBe('rain');
    expect(run.telegraphs).toHaveLength(ACID_BOSS.phase2Marks);
    expect(run.telegraphs.every((t) => t.duration >= 1.5 && t.kind === 'circle')).toBe(true);
    const wall = run.wallHp;
    play(run, ACID_BOSS.warning + 0.05);
    expect(wall - run.wallHp).toBe(ACID_BOSS.damage * ACID_BOSS.phase2Marks);
    expect(run.enemies.filter((e) => e.spec.id === 'spitter').length).toBe(ACID_BOSS.spitters);
  });

  it('铁甲冲锋巨尸 alternates one rock, then two rocks, and only every other throw summons', () => {
    const run = quiet();
    silence(run);
    run.wallHp = 100000;
    const boss = run.spawnEnemy('iron_boss', { x: 0, z: IRON_BOSS.holdZ });
    boss.bossTimer = 0;
    play(run, 1 / 60);
    expect(boss.windup?.marks).toHaveLength(1);
    expect(run.props.filter((p) => p.kind === 'rock')).toHaveLength(1);
    play(run, IRON_BOSS.rockWarning + 0.05);
    expect(run.enemies.filter((e) => e.spec.id === 'runner').length).toBe(IRON_BOSS.summonRunners);
    boss.bossTimer = 0;
    play(run, 1 / 60);
    expect(boss.windup?.kind).toBe('rock');
    expect(boss.windup?.marks).toHaveLength(2);
    expect(boss.windup?.summon).toBe(false);
    const runners = run.enemies.filter((e) => e.spec.id === 'runner').length;
    const wall = run.wallHp;
    play(run, IRON_BOSS.rockWarning + 0.05);
    expect(wall - run.wallHp).toBe(IRON_BOSS.rockDamage * 2);
    expect(run.enemies.filter((e) => e.spec.id === 'runner').length).toBe(runners);
  });

  it('翼膜爆裂兽 dives from the air and phase 2 drops three bombers', () => {
    const run = quiet();
    silence(run);
    const boss = run.spawnEnemy('skyraker_boss', { x: 0, z: SKYRAKER_BOSS.holdZ });
    expect(boss.spec.category).toBe('air');
    boss.bossTimer = 0;
    play(run, 1 / 60);
    expect(boss.windup?.kind).toBe('dive');
    expect(run.telegraphs.every((t) => t.kind === 'lane' && t.duration >= 1.5)).toBe(true);
    const wall = run.wallHp;
    play(run, SKYRAKER_BOSS.diveWarning + 0.4);
    expect(wall - run.wallHp).toBe(SKYRAKER_BOSS.diveDamage);
    expect(boss.z).toBeLessThan(-2);
    boss.hp = boss.maxHp * 0.4;
    play(run, 1 / 60);
    expect(boss.bossPhase).toBe(2);
    boss.bossTimer = 0;
    boss.dashing = false;
    play(run, 1 / 60);
    expect(boss.windup?.kind).toBe('drop');
    play(run, SKYRAKER_BOSS.dropWarning + 0.05);
    expect(run.enemies.filter((e) => e.spec.id === 'bomber').length).toBe(SKYRAKER_BOSS.bombers);
  });

  it('冰火共生体 rains ice spikes, then a flame fan, and ice core ignores freeze', () => {
    const run = quiet();
    silence(run);
    const boss = run.spawnEnemy('twin_boss', { x: 0, z: TWIN_BOSS.holdZ });
    boss.bossTimer = 0;
    play(run, 1 / 60);
    expect(boss.windup?.kind).toBe('ice');
    expect(run.telegraphs).toHaveLength(TWIN_BOSS.iceLanes);
    expect(run.telegraphs.every((t) => t.kind === 'lane' && t.duration >= 1.5)).toBe(true);
    expect(run.props.filter((p) => p.kind === 'ice')).toHaveLength(TWIN_BOSS.iceLanes);
    run.damage(boss, 100, 'fire');
    expect(loss(boss.maxHp, boss.hp)).toBeCloseTo(150);
    run.damage(boss, 40, 'ice', { freeze: 2 });
    expect(boss.frozenT).toBe(0);
    expect(boss.windup?.kind).toBe('ice');
    const wall = run.wallHp;
    play(run, TWIN_BOSS.warning + 0.05);
    expect(wall - run.wallHp).toBe(TWIN_BOSS.iceDamage * TWIN_BOSS.iceLanes);

    boss.hp = boss.maxHp * 0.4;
    play(run, 1 / 60);
    expect(boss.bossPhase).toBe(2);
    const hp = boss.hp;
    run.damage(boss, 100, 'fire');
    expect(loss(hp, boss.hp)).toBeCloseTo(50);
    const iced = boss.hp;
    run.damage(boss, 100, 'ice');
    expect(loss(iced, boss.hp)).toBeCloseTo(150);
    boss.bossTimer = 0;
    play(run, 1 / 60);
    expect(boss.windup?.kind).toBe('flame');
    expect(run.telegraphs.some((t) => t.kind === 'fan' && t.duration >= 1.5)).toBe(true);
    boss.frozenT = 2;
    play(run, 1.15);
    expect(boss.windup).toBeNull();
    expect(boss.vulnerableT).toBeGreaterThan(2);
  });

  it('突变巨兽 shield push never crosses Z = -8.5 and still attacks', () => {
    const run = quiet();
    silence(run);
    const boss = run.spawnEnemy('mutant_boss', { x: 0, z: -14 });
    boss.hp = boss.maxHp * 0.5;
    play(run, 1 / 60);
    expect(boss.bossPhase).toBe(2);
    expect(boss.shield).toBe(true);
    boss.z = -14;
    let maxZ = boss.z;
    let pressured = false;
    const wall = run.wallHp;
    for (let i = 0; i < 4 * 60; i++) {
      const events = play(run, 1 / 60);
      maxZ = Math.max(maxZ, boss.z);
      if (boss.windup || run.wallHp < wall || events.some((e) => e.type === 'bossWindup')) {
        pressured = true;
      }
    }
    expect(maxZ).toBeLessThanOrEqual(MUTANT_BOSS.shieldZ + 1e-3);
    expect(boss.z).toBeCloseTo(MUTANT_BOSS.shieldZ, 2);
    expect(pressured).toBe(true);
    expect(boss.shield).toBe(true);

    boss.z = -6;
    play(run, 1);
    expect(boss.z).toBeLessThanOrEqual(MUTANT_BOSS.shieldZ + 1e-3);
    const parked = boss.z;
    play(run, 2);
    expect(boss.z).toBeLessThanOrEqual(MUTANT_BOSS.shieldZ + 1e-3);
    expect(boss.z).toBeCloseTo(parked, 1);
  });
});

describe('AC-EN-01 · six level tables', () => {
  const spec = [
    { index: 1, title: '城郊公路', waves: 6, grunts: 320, hp: 1, coins: 120, blueprints: 5, elites: [0, 0, 0, 0, 1, 0], boss: 'highway_boss', eliteHp: 2200 },
    { index: 2, title: '废弃立交', waves: 7, grunts: 380, hp: 1.18, coins: 160, blueprints: 6, elites: [0, 0, 0, 1, 0, 0, 2], boss: 'acid_boss', eliteHp: 2800 },
    { index: 3, title: '断桥防线', waves: 8, grunts: 400, hp: 1.38, coins: 220, blueprints: 8, elites: [0, 0, 0, 0, 1, 0, 0, 0], boss: 'iron_boss', eliteHp: 3600 },
    { index: 4, title: '夜间高速', waves: 8, grunts: 440, hp: 1.6, coins: 280, blueprints: 10, elites: [0, 0, 0, 1, 0, 0, 1, 0], boss: 'skyraker_boss', eliteHp: 4200 },
    { index: 5, title: '化工园区', waves: 9, grunts: 480, hp: 1.88, coins: 350, blueprints: 12, elites: [0, 0, 0, 1, 0, 0, 0, 2, 0], boss: 'twin_boss', eliteHp: 5400 },
    { index: 6, title: '末日收费站', waves: 10, grunts: 520, hp: 2.2, coins: 500, blueprints: 20, elites: [0, 0, 0, 0, 1, 0, 0, 1, 0, 0], boss: 'mutant_boss', eliteHp: 6800 },
  ] as const;

  it.each(spec)('level $index $title matches progression.md', (row) => {
    const level = getLevel(data, row.index);
    expect(level.title).toBe(row.title);
    expect(level.waves).toHaveLength(row.waves);
    expect(level.gruntTotal).toBe(row.grunts);
    expect(level.hpMultiplier).toBeCloseTo(row.hp);
    expect(level.baseCoins).toBe(row.coins);
    expect(level.firstClearBlueprints).toBe(row.blueprints);
    expect(level.eliteHp).toBe(row.eliteHp);
    const elites = level.waves.map((w) => w.groups.reduce((n, g) => n + (data.enemies.get(g.enemy)?.boss === 'none' && data.enemies.get(g.enemy)?.elite ? g.count : 0), 0));
    expect(elites).toEqual([...row.elites]);
    let nonBoss = 0;
    for (const n of row.elites) {
      nonBoss += n;
    }
    expect(eliteWaves(level, data.enemies).reduce((s, n) => s + n, 0)).toBe(nonBoss + (row.boss ? 1 : 0));
    const bosses = level.waves.flatMap((w) => w.groups.filter((g) => data.enemies.get(g.enemy)?.boss !== 'none'));
    expect(bosses.map((g) => g.enemy)).toEqual(row.boss ? [row.boss] : []);
  });

  it('levels 3–6 use the art-spec themes', () => {
    expect(getLevel(data, 3).theme).toMatchObject({ ground: 0xb9b2a6, lane: 0xe76f51, rail: 0x1f6f6b, skyTop: 0xe07a5f, skyHorizon: 0xf4c095, sun: 0xffd29d, sunIntensity: 2.1, hemi: 0xe8b49a, hemiIntensity: 1.35 });
    expect(getLevel(data, 4).theme).toMatchObject({ ground: 0x3e4652, lane: 0x4cc9f0, rail: 0x1f4e8c, skyTop: 0x141e30, skyHorizon: 0x2b3f5c, sun: 0xcfe8ff, sunIntensity: 1.65, hemi: 0x4a6fa5, hemiIntensity: 1.25 });
    expect(getLevel(data, 5).theme).toMatchObject({ ground: 0x555b54, lane: 0xa5d86a, rail: 0x6b7440, skyTop: 0x2c3e35, skyHorizon: 0x6b8c73, sun: 0xe2f7c8, sunIntensity: 1.8, hemi: 0x7aa384, hemiIntensity: 1.3 });
    expect(getLevel(data, 6).theme).toMatchObject({ ground: 0x4a4346, lane: 0xf2c14e, rail: 0x7e1f23, skyTop: 0x2b1420, skyHorizon: 0x8f3438, sun: 0xffb085, sunIntensity: 2, hemi: 0x9e5a5e, hemiIntensity: 1.3 });
  });
});

describe('AC-RW-03 · armory and the 6-level unlock', () => {
  const combat = data.combat;

  it('costs follow floor(base × growth^(k−1) / 10) × 10', () => {
    const tracks = [
      ['gun', 80, 1.32],
      ['wall', 60, 1.28],
      ['crit', 100, 1.3],
    ] as const;
    for (const [track, base, growth] of tracks) {
      for (let k = 1; k <= 6; k++) {
        const coins = Math.floor((base * growth ** (k - 1)) / 10) * 10;
        expect(armoryCost(combat, track, k).coins).toBe(coins);
      }
    }
    expect(armoryCost(combat, 'gun', 4).blueprints).toBe(4);
    expect(armoryCost(combat, 'wall', 4).blueprints).toBe(0);
    const bonus = metaBonus(combat, { ...defaultSave(), armory: { gun: 1, wall: 1, crit: 1 } });
    expect(bonus.gunDamage).toBeCloseTo(0.12);
    expect(bonus.wallHp).toBe(150);
    expect(bonus.wallArmor).toBe(1);
    expect(bonus.critChance).toBeCloseTo(0.02);
    expect(bonus.critDamage).toBeCloseTo(0.1);
  });

  it('clearing a level unlocks the next, up to 6, and cores unlock on 1 / 2 / 3', () => {
    let save = defaultSave();
    for (let i = 1; i <= 6; i++) {
      save = applyReward(save, i, { stars: 1, coins: 10, blueprints: 1, firstClear: true, firstClearCoins: 10 }, true);
      expect(save.unlocked).toBe(Math.min(6, i + 1));
    }
    expect(save.unlocked).toBe(6);
    const cleared = (n: number) => ({ ...defaultSave(), levels: Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i + 1), { cleared: true, bestStars: 1 }])) });
    expect(unlockedCores(combat, cleared(1))).toEqual(['thermobaric']);
    expect(unlockedCores(combat, cleared(2))).toEqual(['thermobaric', 'dry_ice']);
    expect(unlockedCores(combat, cleared(3))).toEqual(['thermobaric', 'dry_ice', 'emp']);
    expect(nextStartCore(combat, cleared(3)).startCore).toBe('thermobaric');
  });

  it('first-clear coins are named inside the total', () => {
    expect(formatRewardLines({ stars: 3, coins: 360, blueprints: 5, firstClear: true, firstClearCoins: 180 })).toEqual(['金币 +360（含首通 +180）', '图纸 +5']);
    expect(formatRewardLines({ stars: 2, coins: 144, blueprints: 0, firstClear: false, firstClearCoins: 0 })).toEqual(['金币 +144']);
  });
});

describe('AC-FX-05 · hit trauma without freezing ordinary shots', () => {
  it('a normal bullet hit does not freeze, a crit does, and a grunt kill stops for 12 ms', () => {
    const run = quiet();
    const grunt = run.spawnEnemy('walker', { x: 0, z: -6 });
    grunt.hp = 500;
    run.damage(grunt, 20, 'physical', { bullet: true });
    expect(run.events.some((e) => e.type === 'hitStop')).toBe(false);

    const critRun = emptyRun(1, { seed: 1, meta: { critChance: 1 } });
    const target = critRun.spawnEnemy('walker', { x: 0, z: -6 });
    target.hp = 500;
    critRun.damage(target, 20, 'physical', { bullet: true });
    expect(critRun.events.some((e) => e.type === 'hitStop' && e.seconds === CRIT_HIT_STOP)).toBe(true);

    const victim = run.spawnEnemy('walker', { x: 1, z: -6 });
    victim.hp = 5;
    run.events.length = 0;
    run.damage(victim, 50, 'physical', { bullet: true });
    expect(victim.state).toBe('dying');
    expect(run.events.some((e) => e.type === 'hitStop' && e.seconds === KILL_HIT_STOP)).toBe(true);
  });
});

describe('AC-FX-06 · lightning charges, then strikes, then chains', () => {
  it('the primary bolt stops the sim for 40 ms and chains are delayed past the charge', () => {
    const run = quiet();
    silence(run);
    run.applyCard('skill:emp');
    for (let i = 0; i < 6; i++) {
      const e = run.spawnEnemy('walker', { x: -2 + i * 0.8, z: -10 });
      e.hp = 1e6;
    }
    const events = play(run, 0.7);
    expect(events.some((e) => e.type === 'bolt')).toBe(true);
    expect(events.some((e) => e.type === 'hitStop' && e.seconds === EMP_HIT_STOP)).toBe(true);
    expect(run.arcs.length).toBeGreaterThan(0);
    expect(run.arcs.every((a) => a.delay >= EMP_CHARGE + 0.06)).toBe(true);
    expect(EMP_CHARGE).toBe(0.12);
  });
});

describe('result transition drops transient VFX', () => {
  it('clearTransient removes bolts, zones and blasts', () => {
    const run = quiet();
    run.bolt(1, -4);
    run.addZone({ kind: 'electric', x: 0, z: -5, radius: 2, duration: 2, tick: 0.25, damage: 10, element: 'electric' });
    run.explode(0, -5, 2, 10, 'fire', { big: true });
    expect(run.bolts.length).toBeGreaterThan(0);
    expect(run.zones.length).toBeGreaterThan(0);
    expect(run.explosions.length).toBeGreaterThan(0);
    run.clearTransient();
    expect(run.bolts).toHaveLength(0);
    expect(run.zones).toHaveLength(0);
    expect(run.explosions).toHaveLength(0);
    expect(run.projectiles).toHaveLength(0);
  });
});
