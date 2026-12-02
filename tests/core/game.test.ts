import { describe, expect, it } from 'vitest';
import { Game, type GameEvent } from '../../src/core/game';
import { defaultSave } from '../../src/core/save';
import { gameData } from '../helpers/data';

/** Auto-plays a run picking the first card every time; returns the finished game. */
function autoPlay(levelIndex: number, seed: number): Game {
  const game = new Game(gameData(), { save: { ...defaultSave(), unlocked: 2 }, seed });
  game.selectLevel(levelIndex);
  game.start();
  let t = 0;
  while (game.screen !== 'result' && t < 300) {
    if (game.screen === 'upgrade') {
      game.pickUpgrade(0);
      continue;
    }
    game.update(1 / 30);
    t += 1 / 30;
  }
  return game;
}

describe('Game state machine', () => {
  it('menu → playing → result → retry / next / menu', () => {
    const game = new Game(gameData(), { save: defaultSave(), seed: 1 });
    const screens: string[] = [];
    game.on((e: GameEvent) => {
      if (e.type === 'screen') {
        screens.push(e.to);
      }
    });
    expect(game.screen).toBe('menu');
    expect(game.start()).toBe(true);
    game.run.hitWall(1000);
    for (let i = 0; i < 60; i++) {
      game.update(1 / 60);
    }
    expect(game.screen).toBe('result');
    expect(game.result?.nextLevel).toBeNull();
    expect(game.next()).toBe(false);
    expect(game.retry()).toBe(true);
    expect(game.run.wallHp).toBe(1000);
    expect(game.backToMenu()).toBe(true);
    expect(screens).toEqual(['playing', 'result', 'playing', 'menu']);
  });

  it('only shipped and unlocked levels can be selected', () => {
    const game = new Game(gameData(), { save: defaultSave(), seed: 1 });
    expect(game.selectLevel(2)).toBe(false);
    const unlocked = new Game(gameData(), { save: { ...defaultSave(), unlocked: 3 }, seed: 1 });
    expect(unlocked.selectLevel(2)).toBe(true);
    expect(unlocked.level.title).toBe('废弃立交');
    expect(unlocked.save.selectedLevel).toBe(2);
    expect(unlocked.selectLevel(3)).toBe(true);
    expect(unlocked.level.title).toBe('断桥防线');
    expect(unlocked.selectLevel(4)).toBe(false);
  });

  it('pause freezes the run; the hidden tab freezes everything', () => {
    const game = new Game(gameData(), { save: defaultSave(), seed: 1 });
    game.start();
    game.update(1);
    const t = game.run.time;
    expect(game.openPause()).toBe(true);
    game.update(1);
    expect(game.run.time).toBe(t);
    expect(game.closePause()).toBe(true);
    game.pause();
    game.update(1);
    expect(game.run.time).toBe(t);
    game.resume();
    game.update(0.05);
    expect(game.run.time).toBeGreaterThan(t);
  });

  it('settings persist through save events', () => {
    const game = new Game(gameData(), { save: defaultSave(), seed: 1 });
    const saves: unknown[] = [];
    game.on((e) => {
      if (e.type === 'save') {
        saves.push(e.save);
      }
    });
    game.setMuted(true);
    game.setShake(false);
    game.setHaptics(false);
    expect(game.save.settings).toEqual({ muted: true, shake: false, haptics: false });
    expect(saves).toHaveLength(3);
  });

  it('armory purchases apply to the next run', () => {
    const game = new Game(gameData(), { save: { ...defaultSave(), coins: 500 }, seed: 1 });
    expect(game.buyArmory('wall')).toBe(true);
    game.start();
    expect(game.run.wallMax).toBe(1150);
  });
});

describe('balance: level 1 is a winnable tutorial', () => {
  it.each([1, 2, 3, 4])('seed %i: auto-play with first-card picks clears level 1', (seed) => {
    const game = autoPlay(1, seed);
    const r = game.result;
    expect(r?.summary.outcome).toBe('win');
    expect(r?.summary.kills).toBe(321);
    expect(r?.summary.levelUps ?? 0).toBeGreaterThanOrEqual(5);
    expect(r?.summary.time ?? 0).toBeGreaterThan(60);
    expect(r?.summary.time ?? 0).toBeLessThan(160);
    expect(r?.nextLevel).toBe(2);
    expect(game.save.unlocked).toBe(2);
  });

  it('level 2 is harder but beatable', () => {
    const results = [1, 2, 3].map((seed) => autoPlay(2, seed).result);
    expect(results.some((r) => r?.summary.outcome === 'win')).toBe(true);
    expect(results.every((r) => (r?.summary.time ?? 0) > 90)).toBe(true);
  });
});
