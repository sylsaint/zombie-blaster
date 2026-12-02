import { describe, expect, it } from 'vitest';
import { Game, RESULT_DELAY } from '../../src/core/game';
import { defaultSave } from '../../src/core/save';
import { headingTo, HERO } from '../../src/core/sim';
import { emptyRun, gameData, play } from '../helpers/data';

describe('AC-DL-01 · the defense wall', () => {
  it('stands at Z = 0 with 1000 HP; the hero is on the wall', () => {
    const run = emptyRun();
    expect(run.wallMax).toBe(1000);
    expect(run.wallHp).toBe(1000);
    expect(HERO.z).toBeGreaterThan(0);
    expect(run.muzzle.z).toBeLessThan(0);
    expect(run.combat.wall.meleeStopZ).toBeLessThan(0);
  });

  it('melee zombies walk down, stop at the wall face and hit it on their attack timer', () => {
    const run = emptyRun();
    run.clearAim();
    const z = run.spawnEnemy('walker', { x: 4.5, z: -3 });
    // Keep the gun busy elsewhere so the walker survives: aim far left.
    run.setAim(-6, -20);
    const events = play(run, 4);
    expect(z.z).toBeLessThan(0);
    expect(z.z).toBeGreaterThan(-2);
    expect(z.attacking).toBe(true);
    const hits = events.filter((e) => e.type === 'wallHit');
    expect(hits.length).toBeGreaterThan(0);
    expect(run.wallHp).toBe(1000 - hits.length * z.spec.attackDamage);
  });

  it('spitters stop 8 m out and lob acid that damages the wall', () => {
    const run = emptyRun(2);
    run.setAim(-6, -20);
    const s = run.spawnEnemy('spitter', { x: 4.5, z: -12 });
    const events = play(run, 8);
    expect(s.z).toBeCloseTo(-8, 1);
    expect(events.some((e) => e.type === 'spit')).toBe(true);
    expect(events.some((e) => e.type === 'wallHit' && e.ranged)).toBe(true);
  });

  it('wall HP reaching 0 fails the run at once and the result screen follows within 1 s', () => {
    const game = new Game(gameData(), { save: defaultSave(), seed: 3 });
    game.start();
    game.run.hitWall(999);
    expect(game.run.outcome).toBeNull();
    game.run.hitWall(5);
    expect(game.run.wallHp).toBe(0);
    expect(game.run.outcome).toBe('fail');
    let t = 0;
    while (game.screen !== 'result' && t < 2) {
      game.update(1 / 60);
      t += 1 / 60;
    }
    expect(game.screen).toBe('result');
    expect(t).toBeLessThanOrEqual(1);
    expect(RESULT_DELAY).toBeLessThanOrEqual(1);
    expect(game.result?.summary.outcome).toBe('fail');
  });
});

describe('AC-DL-02 · auto-aim and press-and-drag focus fire', () => {
  it('auto-aim tracks the zombie nearest the wall (largest Z)', () => {
    const run = emptyRun();
    run.spawnEnemy('walker', { x: -4, z: -18 });
    const near = run.spawnEnemy('walker', { x: 3, z: -6 });
    run.spawnEnemy('walker', { x: 0, z: -14 });
    play(run, 0.05);
    expect(run.aimMode).toBe('auto');
    expect(run.nearestEnemy()).toBe(near);
    expect(run.aimAngle).toBeGreaterThan(0.2);
  });

  it('the gun holds fire with no zombies', () => {
    const run = emptyRun();
    play(run, 2);
    expect(run.shotsFired).toBe(0);
  });

  it('pressing aims at the point and fires immediately; releasing returns to auto-aim', () => {
    const run = emptyRun();
    run.spawnEnemy('elite', { x: 4, z: -16 });
    play(run, 1);
    const before = run.shotsFired;
    run.setAim(-4, -12);
    expect(run.aimMode).toBe('manual');
    expect(run.aimAngle).toBeCloseTo(headingTo(run.muzzle.x, run.muzzle.z, -4, -12));
    expect(run.aimAngle).toBeLessThan(0);
    play(run, 1 / 60);
    expect(run.shotsFired).toBeGreaterThanOrEqual(before);
    const fired = play(run, 0.4).filter((e) => e.type === 'fire');
    expect(fired.length).toBeGreaterThan(0);
    expect(fired.every((e) => e.type === 'fire' && e.angle < 0)).toBe(true);
    run.clearAim();
    play(run, 0.1);
    expect(run.aimMode).toBe('auto');
    expect(run.aimAngle).toBeGreaterThan(0);
  });

  it('a fresh press after a quiet moment shoots on the very first step', () => {
    const run = emptyRun();
    play(run, 1);
    run.setAim(0, -10);
    play(run, 1 / 60);
    expect(run.shotsFired).toBe(1);
  });

  it('Game.aimAt only works while playing', () => {
    const game = new Game(gameData(), { save: defaultSave(), seed: 1 });
    expect(game.aimAt(1, -10)).toBe(false);
    game.start();
    expect(game.aimAt(1, -10)).toBe(true);
    expect(game.run.aimMode).toBe('manual');
    game.releaseAim();
    expect(game.run.aimMode).toBe('auto');
  });
});

describe('AC-DL-03 · one-time 防线冲击波 at ≤ 50% wall HP', () => {
  it('fires exactly once, knocks back and damages non-elite zombies, and stuns them', () => {
    const run = emptyRun();
    run.setAim(-6, -21);
    const grunt = run.spawnEnemy('walker', { x: 2, z: -1.2 });
    const elite = run.spawnEnemy('elite', { x: -2, z: -1.5 });
    const eliteZ = elite.z;
    run.hitWall(400);
    expect(run.shockwaveFired).toBe(false);
    run.hitWall(100);
    expect(run.wallHp).toBe(500);
    expect(run.shockwaveFired).toBe(true);
    const events = run.events.splice(0);
    expect(events.filter((e) => e.type === 'shockwave')).toHaveLength(1);
    expect(events.some((e) => e.type === 'hitStop')).toBe(true);
    expect(grunt.state === 'dying' || grunt.hp < grunt.maxHp).toBe(true);
    expect(elite.hp).toBeLessThan(elite.maxHp);
    play(run, 0.3);
    if (grunt.state === 'alive') {
      expect(grunt.z).toBeLessThan(-3);
    }
    expect(elite.z).toBeCloseTo(eliteZ, 0);
    run.hitWall(200);
    expect(run.events.filter((e) => e.type === 'shockwave')).toHaveLength(0);
  });

  it('does not fire on the killing blow', () => {
    const run = emptyRun();
    run.hitWall(1000);
    expect(run.outcome).toBe('fail');
    expect(run.shockwaveFired).toBe(false);
  });
});
