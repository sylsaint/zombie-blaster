import { describe, expect, it } from 'vitest';
import { cardRepaysSap, drawOffer, eligibleCards, injectFirepower, isDamageCard, offerRelearn, type BuildView, type Card } from '../../src/core/cards';
import { affixParam } from '../../src/core/affixes';
import { Game } from '../../src/core/game';
import { createKit, isLegalCombo } from '../../src/core/infinite/combo';
import { InfiniteDirector, type FieldCensus } from '../../src/core/infinite';
import {
  PRESSURE_DELAY,
  PRESSURE_START_ROUND,
  PRESSURE_WARN,
  SAP_CAP,
  SAP_FILL,
  SAP_INJECT_CHANCE,
  SAP_REPAY,
  SAP_STEPS,
  SAP_TINT,
  FORGET_FILL,
  FORGET_TINT,
  RELEARN_CHANCE,
  addSap,
  chooseForgotten,
  drawPressureSkill,
  repaySap,
  rollSapPoints,
  sapMultiplier,
  type PressureSkillId,
} from '../../src/core/infinite/pressure';
import { HIGHWAY_BOSS } from '../../src/core/bosses';
import { Rng } from '../../src/core/rng';
import { applyReward, defaultSave } from '../../src/core/save';
import type { Enemy } from '../../src/core/entities';
import type { RunEvent } from '../../src/core/sim';
import { emptyRun, gameData, levelRun, play } from '../helpers/data';

const data = gameData();

function cleared() {
  return applyReward(defaultSave(), 6, { stars: 1, coins: 10, blueprints: 1, firstClear: true, firstClearCoins: 10 }, true);
}

function build(over: Partial<BuildView> & { affixes?: Partial<Record<string, number>>; skills?: string[] } = {}): BuildView {
  const skills = over.skills ?? [];
  return {
    affixLevel: (id) => over.affixes?.[id] ?? 0,
    hasSkill: (id) => skills.includes(id),
    skillCount: skills.length,
    hasUpgrade: over.hasUpgrade ?? (() => false),
    wallRatio: over.wallRatio ?? 1,
    ...(over.infinite !== undefined ? { infinite: over.infinite } : {}),
    ...(over.sapTotal !== undefined ? { sapTotal: over.sapTotal } : {}),
    ...(over.forgotten !== undefined ? { forgotten: over.forgotten } : {}),
  };
}

function card(partial: Partial<Card> & Pick<Card, 'id'>): Card {
  return {
    kind: 'affix',
    rarity: 'blue',
    title: partial.id,
    blurb: '',
    level: 0,
    maxLevel: 1,
    skill: null,
    element: null,
    ...partial,
  };
}

function noCrit(seed = 1) {
  return emptyRun(1, { seed, infinite: true, meta: { critChance: -1 } });
}

function arm(run: ReturnType<typeof noCrit>, skill: PressureSkillId, z = HIGHWAY_BOSS.holdZ): Enemy {
  const boss = run.spawnEnemy('highway_boss', { x: 0, z });
  boss.kit = createKit(['SK-SLAM', 'SK-BARRIER']);
  boss.hp = 1e9;
  boss.maxHp = 1e9;
  boss.pressure = { id: skill, phase: 'wait', t: 0 };
  return boss;
}

function pressures(rounds: number, equipped: number, seed: number): (PressureSkillId | null)[] {
  const director = new InfiniteDirector(new Rng(seed), {
    hp: (id) => data.enemies.get(id)?.hp ?? 1,
    eliteHp: () => 1000,
  });
  const out: (PressureSkillId | null)[] = [];
  let elites = 0;
  let boss = 0;
  let hold = 0;
  for (let i = 0; i < 40000 && out.length < rounds; i++) {
    director.noteEquipped(equipped);
    if (hold >= 2) {
      boss = 0;
      elites = 0;
      hold = 0;
    }
    const census: FieldCensus = { grunts: 0, elites, bosses: boss };
    const step = director.step(0.5, census);
    if (step.retireElite) {
      elites = 0;
    }
    for (const spawn of step.spawns) {
      if (spawn.role === 'elite') {
        elites = 1;
      }
      if (spawn.role === 'boss') {
        out.push(spawn.pressure ?? null);
        boss = 1;
        if (spawn.modules) {
          expect(isLegalCombo(spawn.modules)).toBe(true);
          expect(spawn.modules.includes('SK-CHARGE' as never) && spawn.modules.includes('SK-DIVE' as never)).toBe(false);
          expect(spawn.modules.some((id) => id === ('SK-SAP' as never) || id === ('SK-FORGET' as never))).toBe(false);
        }
      }
    }
    if (boss === 1) {
      hold++;
    }
  }
  return out;
}

describe('AC-INF-14 pressure draw', () => {
  it('rounds 1–6 carry no pressure skill and round 7+ carries exactly one, beside the combat modules', () => {
    const drawn = pressures(8, 4, 2);
    expect(drawn).toHaveLength(8);
    for (const skill of drawn.slice(0, 6)) {
      expect(skill).toBeNull();
    }
    for (const skill of drawn.slice(6)) {
      expect(skill === 'SK-SAP' || skill === 'SK-FORGET').toBe(true);
    }
    expect(PRESSURE_START_ROUND).toBe(7);
  });

  it('splits sap and forget 50/50 and never repeats the same pressure skill three rounds in a row', () => {
    expect(drawPressureSkill(6, 0, [], 4)).toBeNull();
    expect(drawPressureSkill(7, 0, [], 4)).toBe('SK-SAP');
    expect(drawPressureSkill(7, 0.49, [], 4)).toBe('SK-SAP');
    expect(drawPressureSkill(7, 0.5, [], 4)).toBe('SK-FORGET');
    expect(drawPressureSkill(7, 0.99, [], 4)).toBe('SK-FORGET');
    expect(drawPressureSkill(9, 0, ['SK-SAP', 'SK-SAP'], 4)).toBe('SK-FORGET');
    expect(drawPressureSkill(9, 0.99, ['SK-FORGET', 'SK-FORGET'], 4)).toBe('SK-SAP');

    const recent: PressureSkillId[] = [];
    let sap = 0;
    let forget = 0;
    const rng = new Rng(11);
    for (let i = 0; i < 200; i++) {
      const skill = drawPressureSkill(7 + i, rng.next(), recent, 4);
      expect(skill === 'SK-SAP' || skill === 'SK-FORGET').toBe(true);
      if (skill === 'SK-SAP') {
        sap++;
      } else if (skill) {
        forget++;
      }
      if (skill) {
        recent.push(skill);
        if (recent.length > 2) {
          recent.shift();
        }
      }
      if (recent.length === 3) {
        expect(recent[0] === recent[1] && recent[1] === recent[2]).toBe(false);
      }
    }
    expect(sap).toBeGreaterThan(60);
    expect(forget).toBeGreaterThan(60);

    for (const seed of [1, 2, 3, 4, 5]) {
      const row = pressures(12, 4, seed).slice(6);
      expect(row.length).toBe(6);
      for (let i = 2; i < row.length; i++) {
        expect(row[i] !== null && row[i] === row[i - 1] && row[i] === row[i - 2]).toBe(false);
      }
    }
  });

  it('draws sap instead of forget when fewer than 2 actives are equipped', () => {
    expect(drawPressureSkill(7, 0.99, [], 0)).toBe('SK-SAP');
    expect(drawPressureSkill(7, 0.99, [], 1)).toBe('SK-SAP');
    expect(drawPressureSkill(8, 0.99, ['SK-SAP', 'SK-SAP'], 1)).toBe('SK-SAP');
    const row = pressures(8, 1, 5).slice(6);
    expect(row.every((skill) => skill === 'SK-SAP')).toBe(true);
  });
});

describe('AC-INF-14 sap debt', () => {
  it('rolls 15/20/25/30, adds points, and caps at 45%', () => {
    expect(SAP_STEPS).toEqual([0.15, 0.2, 0.25, 0.3]);
    expect(SAP_TINT).toBe(0xe76f51);
    expect(SAP_FILL).toBe(0x1a1a1f);
    expect(FORGET_TINT).toBe(0x7b61ff);
    expect(FORGET_FILL).toBe(0x6c4a7d);
    expect(rollSapPoints(0)).toBe(0.15);
    expect(rollSapPoints(0.24)).toBe(0.15);
    expect(rollSapPoints(0.25)).toBe(0.2);
    expect(rollSapPoints(0.5)).toBe(0.25);
    expect(rollSapPoints(0.74)).toBe(0.25);
    expect(rollSapPoints(0.75)).toBe(0.3);
    expect(rollSapPoints(0.99)).toBe(0.3);
    expect(addSap(0, 0.25)).toEqual({ total: 0.25, increased: true });
    expect(addSap(0.25, 0.3).total).toBeCloseTo(0.45);
    expect(addSap(0.4, 0.15)).toEqual({ total: SAP_CAP, increased: true });
    expect(addSap(SAP_CAP, 0.3)).toEqual({ total: SAP_CAP, increased: false });
    expect(sapMultiplier(0)).toBe(1);
    expect(sapMultiplier(0.25)).toBeCloseTo(0.75);
    expect(sapMultiplier(SAP_CAP)).toBeCloseTo(0.55);
    expect(SAP_REPAY).toBe(0.15);
    expect(repaySap(0.25)).toBeCloseTo(0.1);
    expect(repaySap(0.1)).toBe(0);
    expect(repaySap(0)).toBe(0);
    let total = 0;
    total = addSap(total, 0.25).total;
    total = addSap(total, 0.3).total;
    expect(total).toBeCloseTo(0.45);
    expect(repaySap(repaySap(repaySap(total)))).toBe(0);
  });

  it('multiplies gun, skill and defensive damage, and leaves enemy blasts and fire rate alone', () => {
    const plain = noCrit(3);
    const sapped = noCrit(3);
    sapped.sapTotal = 0.25;
    const a = plain.spawnEnemy('walker', { x: 0, z: -4 });
    const b = sapped.spawnEnemy('walker', { x: 0, z: -4 });
    a.hp = b.hp = 1e6;
    const hpA = a.hp;
    const hpB = b.hp;
    plain.damage(a, 100, 'physical');
    sapped.damage(b, 100, 'physical');
    expect(hpA - a.hp).toBeGreaterThan(0);
    expect(hpB - b.hp).toBeCloseTo((hpA - a.hp) * 0.75, 5);

    const blast = noCrit(4);
    blast.sapTotal = 0.5;
    const enemy = blast.spawnEnemy('walker', { x: 1, z: -4 });
    const player = blast.spawnEnemy('walker', { x: -1, z: -4 });
    enemy.hp = player.hp = 1e6;
    const enemyHp = enemy.hp;
    const playerHp = player.hp;
    blast.explode(enemy.x, enemy.z, 1, 80, 'fire', { player: false });
    blast.explode(player.x, player.z, 1, 80, 'fire');
    expect(enemyHp - enemy.hp).toBeCloseTo(80, 5);
    expect(playerHp - player.hp).toBeCloseTo(40, 5);

    const wall = noCrit(5);
    const wallSapped = noCrit(5);
    wallSapped.sapTotal = 0.2;
    for (const run of [wall, wallSapped]) {
      const grunt = run.spawnEnemy('walker', { x: 0, z: -2 });
      grunt.hp = 1e6;
      run.wallHp = run.wallMax;
    }
    wall.hitWall(wall.wallMax * 0.6);
    wallSapped.hitWall(wallSapped.wallMax * 0.6);
    const shock = (run: ReturnType<typeof noCrit>) => run.events.filter((e) => e.type === 'hit').reduce((sum, e) => sum + (e.type === 'hit' ? e.amount : 0), 0);
    expect(shock(wallSapped)).toBeCloseTo(shock(wall) * 0.8, 4);

    const shots = (sap: number) => {
      const run = noCrit(6);
      run.sapTotal = sap;
      const grunt = run.spawnEnemy('walker', { x: 0, z: -5 });
      grunt.hp = 1e9;
      run.advance(1);
      return run.shotsFired;
    };
    expect(shots(0.45)).toBe(shots(0));
  });

  it('repays 15 points before the card effect, and non-damage cards do not repay', () => {
    const run = noCrit(7);
    const base = run.gunDamage;
    run.sapTotal = 0.25;
    expect(run.applyCard('affix:power')).toBe(true);
    expect(run.sapTotal).toBeCloseTo(0.1);
    const per = affixParam(data.affixes, 'power', 'damage_bonus');
    expect(run.gunDamage).toBeCloseTo(base * (1 + per), 5);
    const grunt = run.spawnEnemy('walker', { x: 0, z: -4 });
    const hp = grunt.hp;
    run.damage(grunt, run.gunDamage, 'physical');
    expect(hp - grunt.hp).toBeCloseTo(run.gunDamage * 0.9, 4);

    run.sapTotal = 0.4;
    expect(run.applyCard('affix:burst')).toBe(true);
    expect(run.sapTotal).toBeCloseTo(0.4);
    expect(run.applyCard('affix:pierce')).toBe(true);
    expect(run.applyCard('affix:split')).toBe(true);
    expect(run.applyCard('affix:repair')).toBe(true);
    expect(run.sapTotal).toBeCloseTo(0.4);
    expect(run.affixLevels.burst).toBe(1);
    expect(run.wallHp).toBeGreaterThan(0);

    expect(run.applyCard('skill:armored_car')).toBe(true);
    expect(run.applyCard('upgrade:armored_car:convoy')).toBe(true);
    expect(run.sapTotal).toBeCloseTo(0.4);
    expect(run.applyCard('upgrade:armored_car:widen')).toBe(true);
    expect(run.sapTotal).toBeCloseTo(0.25);
    expect(run.hasUpgrade('armored_car', 'widen')).toBe(true);

    expect(run.applyCard('skill:emp')).toBe(true);
    expect(run.applyCard('upgrade:emp:overcharge')).toBe(true);
    expect(run.sapTotal).toBeCloseTo(0.25);
    expect(run.applyCard('overflow:cd:upgrade:emp:overcharge')).toBe(true);
    expect(run.sapTotal).toBeCloseTo(0.25);
    expect(run.applyCard('overflow:gun:upgrade:emp:overcharge')).toBe(true);
    expect(run.sapTotal).toBeCloseTo(0.1);

    expect(cardRepaysSap('affix:power')).toBe(true);
    expect(cardRepaysSap('affix:split', '命中后分裂（50% 伤害）')).toBe(false);
    expect(cardRepaysSap('affix:burst')).toBe(false);
    expect(cardRepaysSap('overflow:gun:affix:burst')).toBe(true);
    expect(cardRepaysSap('overflow:cd:upgrade:emp:overcharge', '冷却 −5%')).toBe(false);
    expect(cardRepaysSap('upgrade:thermobaric:blast', '伤害 +60%')).toBe(true);
    expect(cardRepaysSap('upgrade:dry_ice:fan', '额外发射 +2 道扇形冰锥')).toBe(false);
    expect(cardRepaysSap('upgrade:dry_ice:freeze', '命中冰冻 1.8 秒')).toBe(false);
    expect(isDamageCard(card({ id: 'affix:repair', blurb: '立刻恢复 25% 防线最大血量' }))).toBe(false);

    run.sapTotal = 0;
    const untouched = run.gunDamage;
    expect(run.applyCard('affix:power')).toBe(true);
    expect(run.sapTotal).toBe(0);
    expect(run.gunDamage).toBeGreaterThan(untouched);

    let capped = SAP_CAP;
    capped = repaySap(capped);
    capped = repaySap(capped);
    capped = repaySap(capped);
    expect(capped).toBe(0);
  });

  it('announces the roll only after a successful cast, and a full cap still plays feedback without adding points', () => {
    const run = noCrit(8);
    const boss = arm(run, 'SK-SAP');
    run.advance(PRESSURE_DELAY + 1 / 60);
    expect(run.sapTotal).toBe(0);
    expect(run.telegraphs.some((tel) => tel.pressure && tel.duration === PRESSURE_WARN && tel.tint === SAP_TINT && tel.fill === SAP_FILL)).toBe(true);
    expect(run.events.some((e) => e.type === 'pressure')).toBe(false);
    expect(run.events.some((e) => e.type === 'pressureWindup' && e.skill === 'SK-SAP' && !('roll' in e))).toBe(true);
    run.advance(PRESSURE_WARN - 1 / 30);
    expect(run.sapTotal).toBe(0);
    expect(boss.state).toBe('alive');
    run.advance(1 / 15);
    expect(run.sapTotal).toBeGreaterThan(0);
    expect(SAP_STEPS).toContain(run.sapTotal);
    const cast = run.events.find((e) => e.type === 'pressure');
    expect(cast && cast.type === 'pressure' ? cast.text : '').toMatch(/^削弱 (15|20|25|30)%$/);

    const full = noCrit(9);
    full.sapTotal = SAP_CAP;
    arm(full, 'SK-SAP');
    full.advance(PRESSURE_DELAY + PRESSURE_WARN + 0.05);
    expect(full.sapTotal).toBe(SAP_CAP);
    const notice = full.events.find((e) => e.type === 'pressure');
    expect(notice && notice.type === 'pressure' ? notice.text : '').toBe('削弱已满');
  });
});

describe('AC-INF-14 forget and relearn', () => {
  it('forgets one equipped active only when at least two are equipped, and the next forget skips that skill', () => {
    expect(chooseForgotten(['a'], 0.1, null)).toBeNull();
    expect(chooseForgotten(['a', 'b'], 0, 'a')).toBe('b');
    expect(chooseForgotten(['a', 'b', 'c'], 0.99, 'a')).not.toBe('a');
    const blocked = chooseForgotten(['thermobaric', 'dry_ice', 'emp'], 0, 'thermobaric');
    expect(blocked === 'dry_ice' || blocked === 'emp').toBe(true);

    const lonely = noCrit(10);
    lonely.applyCard('skill:thermobaric');
    arm(lonely, 'SK-FORGET');
    lonely.advance(PRESSURE_DELAY + PRESSURE_WARN + 0.05);
    expect(lonely.hasSkill('thermobaric')).toBe(true);
    expect(lonely.forgotten).toEqual([]);
    expect(lonely.sapTotal).toBeGreaterThan(0);

    const run = noCrit(12);
    for (const id of ['thermobaric', 'dry_ice', 'emp']) {
      expect(run.applyCard(`skill:${id}`)).toBe(true);
    }
    run.applyCard('affix:power');
    run.applyCard('affix:burst');
    const first = arm(run, 'SK-FORGET');
    run.advance(PRESSURE_DELAY + PRESSURE_WARN + 0.05);
    expect(run.skills).toHaveLength(2);
    expect(run.forgotten).toHaveLength(1);
    const gone = run.forgotten[0] ?? '';
    expect(run.hasSkill(gone)).toBe(false);
    expect(run.loadout.includes(gone)).toBe(true);
    expect(run.loadout.includes(null)).toBe(false);
    expect(run.skillCount).toBe(3);
    expect(run.affixLevels.power).toBe(1);
    expect(run.affixLevels.burst).toBe(1);
    first.hp = 0;
    run.advance(0.05);
    arm(run, 'SK-FORGET');
    run.advance(PRESSURE_DELAY + PRESSURE_WARN + 0.05);
    expect(run.forgotten).toHaveLength(2);
    expect(run.forgotten[1]).not.toBe(gone);
    expect(run.skills).toHaveLength(1);
    expect(run.skillCount).toBe(3);
    expect(run.loadout.includes(gone)).toBe(true);
  });

  it('reserves a full-bar forget slot so a new skill cannot take it, and relearn restores level 1', () => {
    const run = noCrit(20);
    for (const id of ['thermobaric', 'dry_ice', 'emp', 'armored_car']) {
      expect(run.applyCard(`skill:${id}`)).toBe(true);
    }
    expect(run.applyCard('upgrade:thermobaric:blast')).toBe(true);
    expect(run.applyCard('skill:fuel_bomb')).toBe(false);
    expect(run.skillCount).toBe(4);

    arm(run, 'SK-FORGET');
    run.advance(PRESSURE_DELAY + PRESSURE_WARN + 0.05);
    expect(run.skills).toHaveLength(3);
    expect(run.forgotten).toHaveLength(1);
    const gone = run.forgotten[0] ?? '';
    const slot = run.loadout.indexOf(gone);
    expect(slot).toBeGreaterThanOrEqual(0);
    expect(run.hasSkill(gone)).toBe(false);
    expect(run.skillCount).toBe(4);

    const offered = eligibleCards(data, run).map((row) => row.card.id);
    expect(offered.some((id) => id.startsWith('skill:'))).toBe(false);
    expect(offered.some((id) => id === `relearn:${gone}`)).toBe(false);
    expect(run.applyCard('skill:fuel_bomb')).toBe(false);
    expect(run.applyCard('skill:tornado')).toBe(false);
    expect(run.loadout[slot]).toBe(gone);
    expect(run.skills).toHaveLength(3);

    expect(run.applyCard(`relearn:${gone}`)).toBe(true);
    expect(run.hasSkill(gone)).toBe(true);
    expect(run.hasUpgrade(gone, 'blast')).toBe(false);
    expect(run.skills.find((s) => s.spec.id === gone)?.upgrades.size).toBe(0);
    expect(run.skills.find((s) => s.spec.id === gone)?.cooldownScale).toBe(1);
    expect(run.loadout[slot]).toBe(gone);
    expect(run.forgotten).toEqual([]);
    expect(run.skillCount).toBe(4);
    expect(run.applyCard('skill:fuel_bomb')).toBe(false);
  });

  it('still allows a new skill when a reserved forget slot leaves a free one', () => {
    const run = noCrit(21);
    expect(run.applyCard('skill:thermobaric')).toBe(true);
    expect(run.applyCard('skill:dry_ice')).toBe(true);
    arm(run, 'SK-FORGET');
    run.advance(PRESSURE_DELAY + PRESSURE_WARN + 0.05);
    expect(run.skills).toHaveLength(1);
    expect(run.skillCount).toBe(2);
    const gone = run.forgotten[0] ?? '';
    const reserved = run.loadout.indexOf(gone);
    expect(reserved).toBeGreaterThanOrEqual(0);
    expect(eligibleCards(data, run).some((row) => row.card.id.startsWith('skill:'))).toBe(true);
    expect(run.applyCard('skill:emp')).toBe(true);
    expect(run.loadout[reserved]).toBe(gone);
    expect(run.hasSkill('emp')).toBe(true);
    expect(run.hasSkill(gone)).toBe(false);
    expect(run.applyCard(`relearn:${gone}`)).toBe(true);
    expect(run.hasSkill(gone)).toBe(true);
    expect(run.loadout[reserved]).toBe(gone);
    expect(run.hasUpgrade(gone, 'blast')).toBe(false);
    expect(run.skillCount).toBe(3);
  });

  it('relearns at level 1 with upgrades and that skill’s overflow cleared, including a run-start core', () => {
    let found = false;
    for (let seed = 1; seed <= 24 && !found; seed++) {
      const run = emptyRun(1, { seed, infinite: true, meta: { critChance: -1 }, startSkill: 'thermobaric', grants: ['dry_ice'] });
      expect(run.applyCard('upgrade:thermobaric:blast')).toBe(true);
      expect(run.applyCard('overflow:gun:upgrade:thermobaric:blast')).toBe(true);
      const boosted = run.gunDamage;
      arm(run, 'SK-FORGET');
      run.advance(PRESSURE_DELAY + PRESSURE_WARN + 0.05);
      if (!run.forgotten.includes('thermobaric')) {
        continue;
      }
      found = true;
      expect(run.hasSkill('thermobaric')).toBe(false);
      expect(run.gunDamage).toBeLessThan(boosted);
      const after = run.gunDamage;
      expect(run.applyCard('relearn:thermobaric')).toBe(true);
      expect(run.hasSkill('thermobaric')).toBe(true);
      expect(run.hasUpgrade('thermobaric', 'blast')).toBe(false);
      expect(run.skills.find((s) => s.spec.id === 'thermobaric')?.upgrades.size).toBe(0);
      expect(run.skills.find((s) => s.spec.id === 'thermobaric')?.cooldownScale).toBe(1);
      expect(run.gunDamage).toBeCloseTo(after, 5);
      expect(run.forgotten.includes('thermobaric')).toBe(false);
    }
    expect(found).toBe(true);
  });

  it('offers relearn at 40% and the sap inject at 30%, and neither becomes a guarantee', () => {
    const filler = card({ id: 'affix:pierce', title: '穿甲弹' });
    const other = card({ id: 'affix:repair', title: '防线修复' });
    const third = card({ id: 'upgrade:dry_ice:fan', kind: 'upgrade', title: '冰锥齐发', blurb: '额外发射 +2 道扇形冰锥' });
    const power = card({ id: 'affix:power', title: '火力强化' });
    const damage = card({ id: 'upgrade:armored_car:widen', kind: 'upgrade', blurb: '碾压伤害 +80%' });
    const relearn = card({ id: 'relearn:tornado', kind: 'skill', title: '重学：旋风加农', skill: 'tornado' });

    expect(SAP_INJECT_CHANCE).toBe(0.3);
    expect(RELEARN_CHANCE).toBe(0.4);
    expect(injectFirepower(0.29, [filler], power, SAP_INJECT_CHANCE).map((c) => c.id)).toEqual(['affix:power']);
    expect(injectFirepower(0.3, [filler], power, SAP_INJECT_CHANCE).map((c) => c.id)).toEqual(['affix:pierce']);
    expect(injectFirepower(0, [damage], power, SAP_INJECT_CHANCE).map((c) => c.id)).toEqual([damage.id]);
    expect(injectFirepower(0, [damage], power, 0.15).some((c) => c.id === 'affix:power')).toBe(true);
    for (let i = 0; i < 12; i++) {
      expect(injectFirepower(0.99, [filler], power, SAP_INJECT_CHANCE).map((c) => c.id)).toEqual(['affix:pierce']);
      expect(offerRelearn(0.99, [filler, other, third], relearn).some((c) => c.id.startsWith('relearn:'))).toBe(false);
    }
    const placed = offerRelearn(0, [filler, other, third], relearn);
    expect(placed).toHaveLength(3);
    expect(placed.filter((c) => c.id === 'relearn:tornado')).toHaveLength(1);
    expect(offerRelearn(RELEARN_CHANCE, [filler, other, third], relearn).some((c) => c.id.startsWith('relearn:'))).toBe(false);

    const injected = injectFirepower(0, [filler, other, third], power, SAP_INJECT_CHANCE);
    const both = offerRelearn(0, injected, relearn, [power.id]);
    expect(both).toHaveLength(3);
    expect(both.some((c) => c.id === 'affix:power')).toBe(true);
    expect(both.some((c) => c.id === 'relearn:tornado')).toBe(true);

    const ids = eligibleCards(data, build({ infinite: true, skills: ['thermobaric'], forgotten: ['tornado'] })).map((row) => row.card.id);
    expect(ids).not.toContain('skill:tornado');
    expect(ids).toContain('skill:dry_ice');

    let sawRelearn = 0;
    let missedRelearn = 0;
    let sawDamage = 0;
    let missedDamage = 0;
    let sawBoth = 0;
    for (let seed = 1; seed <= 80; seed++) {
      const cards = drawOffer(
        new Rng(seed),
        data,
        build({ infinite: true, sapTotal: 0.2, forgotten: ['tornado'], skills: ['thermobaric', 'dry_ice'] }),
        false,
      );
      expect(cards).toHaveLength(3);
      expect(cards.filter((c) => c.id.startsWith('relearn:')).length).toBeLessThanOrEqual(1);
      const hasRelearn = cards.some((c) => c.id === '重学：旋风加农' || c.id === 'relearn:tornado');
      const hasDamage = cards.some(isDamageCard);
      if (hasRelearn) {
        sawRelearn++;
      } else {
        missedRelearn++;
      }
      if (hasDamage) {
        sawDamage++;
      } else {
        missedDamage++;
      }
      if (hasRelearn && hasDamage) {
        sawBoth++;
      }
    }
    expect(sawRelearn).toBeGreaterThan(0);
    expect(missedRelearn).toBeGreaterThan(0);
    expect(sawDamage).toBeGreaterThan(0);
    expect(missedDamage).toBeGreaterThan(0);
    expect(sawBoth).toBeGreaterThan(0);

    const first = drawOffer(new Rng(4), data, build({ infinite: true, sapTotal: 0.2, forgotten: ['tornado'] }), true);
    expect(first.some((c) => c.kind === 'skill' && c.id.startsWith('skill:'))).toBe(true);
    expect(first.some((c) => c.kind === 'affix' && ['affix:burst', 'affix:volley', 'affix:split'].includes(c.id))).toBe(true);
  });
});

describe('AC-INF-14 telegraph and campaign', () => {
  it('a kill before the telegraph ends cancels the cast, and freeze or a car stun does not', () => {
    const killed = noCrit(13);
    const boss = arm(killed, 'SK-SAP');
    killed.advance(PRESSURE_DELAY + 0.2);
    expect(killed.telegraphs.some((tel) => tel.pressure)).toBe(true);
    expect(killed.sapTotal).toBe(0);
    boss.hp = 0;
    killed.events.length = 0;
    killed.advance(PRESSURE_WARN + 0.5);
    expect(killed.sapTotal).toBe(0);
    expect(killed.events.some((e) => e.type === 'pressure')).toBe(false);
    expect(boss.pressure).toBeNull();

    const frozen = noCrit(14);
    const frostBoss = arm(frozen, 'SK-FORGET');
    frostBoss.kit!.timers[0] = 0;
    frozen.applyCard('skill:thermobaric');
    frozen.applyCard('skill:dry_ice');
    frozen.advance(0.05);
    expect(frostBoss.windup).not.toBeNull();
    frozen.advance(1);
    frostBoss.frozenT = 5;
    frozen.events.length = 0;
    frozen.advance(0.05);
    expect(frostBoss.windup).toBeNull();
    expect(frozen.events.some((e) => e.type === 'bossInterrupt')).toBe(true);
    expect(frozen.telegraphs.some((tel) => tel.pressure && tel.tint === FORGET_TINT && tel.fill === FORGET_FILL)).toBe(true);
    expect(frozen.sapTotal).toBe(0);
    expect(frozen.forgotten).toEqual([]);
    frozen.advance(PRESSURE_WARN);
    expect(frozen.forgotten.length + (frozen.sapTotal > 0 ? 1 : 0)).toBeGreaterThan(0);

    const stunned = noCrit(15);
    const stunBoss = arm(stunned, 'SK-SAP');
    stunBoss.kit!.timers[0] = 0;
    stunned.advance(1.05);
    stunBoss.stunT = 5;
    stunned.advance(0.05);
    expect(stunBoss.windup).toBeNull();
    expect(stunned.telegraphs.some((tel) => tel.pressure)).toBe(true);
    stunned.advance(PRESSURE_WARN);
    expect(stunned.sapTotal).toBeGreaterThan(0);
    expect(stunned.events.some((e) => e.type === 'pressure' && e.skill === 'SK-SAP')).toBe(true);
  });

  it('holds the sap or forget banner until an open 3-pick closes, and pause does not clear the debt', () => {
    const game = new Game(data, { save: cleared(), seed: 21 });
    expect(game.startInfinite()).toBe(true);
    const lines: string[] = [];
    game.on((event) => {
      if (event.type === 'run' && event.event.type === 'pressure') {
        lines.push(event.event.text);
      }
    });
    game.run.gainXp(game.run.xpToNext);
    game.run.events.push({ type: 'pressure', skill: 'SK-SAP', text: '削弱 25%', sapTotal: 0.25 });
    let t = 0;
    while (game.screen === 'playing' && t < 1) {
      game.update(0.05);
      t += 0.05;
    }
    expect(game.screen).toBe('upgrade');
    expect(lines).toEqual([]);
    expect(game.pickUpgrade(0)).toBe(true);
    expect(game.screen).toBe('playing');
    expect(lines).toEqual(['削弱 25%']);

    game.run.sapTotal = 0.25;
    expect(game.openPause()).toBe(true);
    game.update(3);
    expect(game.run.sapTotal).toBeCloseTo(0.25);
    game.pause();
    game.update(3);
    expect(game.run.sapTotal).toBeCloseTo(0.25);
    game.resume();
    expect(game.backToMenu()).toBe(true);
    expect(game.startInfinite()).toBe(true);
    expect(game.run.sapTotal).toBe(0);
    expect(game.run.forgotten).toEqual([]);
  });

  it('campaign levels 1–6 never gain sap or forget', () => {
    const bosses = ['highway_boss', 'acid_boss', 'iron_boss', 'skyraker_boss', 'twin_boss', 'mutant_boss'];
    bosses.forEach((id, index) => {
      const run = emptyRun(index + 1, { seed: 30 + index });
      expect(run.infinite).toBe(false);
      expect(run.pressureSkill).toBeNull();
      const boss = run.spawnEnemy(id, { x: 0, z: -8 });
      boss.hp = 1e9;
      boss.maxHp = 1e9;
      run.wallHp = 1e9;
      const events = play(run, 2.5);
      expect(run.sapTotal).toBe(0);
      expect(run.forgotten).toEqual([]);
      expect(boss.pressure).toBeNull();
      expect(events.some((e: RunEvent) => e.type === 'pressure' || e.type === 'pressureWindup')).toBe(false);
    });
    for (let level = 1; level <= 6; level++) {
      const run = levelRun(level, { seed: 40 + level });
      play(run, 1.2);
      expect(run.sapTotal).toBe(0);
      expect(run.pressureSkill).toBeNull();
      expect(run.events.some((e) => e.type === 'pressure' || e.type === 'pressureWindup')).toBe(false);
    }
    const offer = drawOffer(new Rng(1), data, build({ skills: ['thermobaric'] }), false);
    expect(offer.some((c) => c.id.startsWith('relearn:'))).toBe(false);
  });
});
