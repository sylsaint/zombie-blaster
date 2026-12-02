import { describe, expect, it, vi } from 'vitest';
import { Game, MAX_STEP, type GameEvent } from '../../src/core/game';
import { getLevel } from '../../src/core/levels';
import { squadLimit, SQUAD } from '../../src/core/squad';

function newGame(): Game {
  return new Game(getLevel(1));
}

describe('Game state machine', () => {
  it('starts on the menu with the design start squad', () => {
    const game = newGame();
    expect(game.screen).toBe('menu');
    expect(game.squadCount).toBe(SQUAD.startCount);
    expect(game.squadX).toBe(0);
    expect(game.level.levelIndex).toBe(1);
  });

  it('menu → playing → menu, emitting one screen event each way', () => {
    const game = newGame();
    const events: GameEvent[] = [];
    game.on((e) => events.push(e));

    expect(game.start()).toBe(true);
    expect(game.screen).toBe('playing');
    expect(game.backToMenu()).toBe(true);
    expect(game.screen).toBe('menu');

    expect(events.filter((e) => e.type === 'screen')).toEqual([
      { type: 'screen', from: 'menu', to: 'playing' },
      { type: 'screen', from: 'playing', to: 'menu' },
    ]);
  });

  it('rejects invalid transitions without side effects', () => {
    const game = newGame();
    const listener = vi.fn();
    game.on(listener);

    expect(game.backToMenu()).toBe(false);
    expect(game.screen).toBe('menu');
    game.start();
    listener.mockClear();
    expect(game.start()).toBe(false);
    expect(game.screen).toBe('playing');
    expect(listener).not.toHaveBeenCalled();
  });

  it('ignores drag input on the menu', () => {
    const game = newGame();
    game.drag(200, 390);
    game.update(0.1);
    expect(game.squadX).toBe(0);
    expect(game.targetX).toBe(0);
  });

  it('moves the squad toward the drag target, capped at 14 m/s', () => {
    const game = newGame();
    game.start();
    game.drag(390, 390);
    expect(game.targetX).toBeCloseTo(squadLimit(5));

    game.update(0.05);
    expect(game.squadX).toBeCloseTo(SQUAD.maxLateralSpeed * 0.05);
    for (let i = 0; i < 20; i++) {
      game.update(0.05);
    }
    expect(game.squadX).toBeCloseTo(squadLimit(5));
  });

  it('advances 4 m/s while playing and clamps huge frame steps', () => {
    const game = newGame();
    game.start();
    game.update(0.05);
    expect(game.distance).toBeCloseTo(0.2);
    game.update(5);
    expect(game.distance).toBeCloseTo(0.2 + SQUAD.forwardSpeed * MAX_STEP);
    game.update(Number.NaN);
    game.update(-1);
    expect(game.distance).toBeCloseTo(0.2 + SQUAD.forwardSpeed * MAX_STEP);
  });

  it('resets the run when returning to the menu and starting again', () => {
    const game = newGame();
    game.start();
    game.drag(-300, 390);
    game.setSquadCount(12);
    for (let i = 0; i < 10; i++) {
      game.update(0.1);
    }
    expect(game.squadX).toBeLessThan(0);
    game.backToMenu();
    expect(game.squadX).toBe(0);
    expect(game.distance).toBe(0);
    expect(game.squadCount).toBe(SQUAD.startCount);
    game.start();
    expect(game.squadX).toBe(0);
    expect(game.targetX).toBe(0);
  });

  it('clamps squad count to [0, 150] and re-clamps X when the formation widens', () => {
    const game = newGame();
    game.start();
    game.drag(10_000, 390);
    for (let i = 0; i < 20; i++) {
      game.update(0.1);
    }
    expect(game.squadX).toBeCloseTo(squadLimit(5));

    game.setSquadCount(999);
    expect(game.squadCount).toBe(SQUAD.logicCap);
    expect(game.squadX).toBeCloseTo(squadLimit(SQUAD.logicCap));
    expect(Math.abs(game.squadX)).toBeLessThan(squadLimit(5));

    game.setSquadCount(-4);
    expect(game.squadCount).toBe(0);
  });

  it('stops notifying after unsubscribe', () => {
    const game = newGame();
    const listener = vi.fn();
    const off = game.on(listener);
    off();
    game.start();
    expect(listener).not.toHaveBeenCalled();
  });

  it('a visibility pause freezes the run until resumed (WB-07)', () => {
    const game = newGame();
    game.start();
    game.update(0.05);
    game.pause();
    game.update(0.1);
    game.update(0.1);
    expect(game.distance).toBeCloseTo(0.2);
    game.resume();
    game.update(0.05);
    expect(game.distance).toBeCloseTo(0.4);
  });
});

/** Steps the game at 60 fps until `until` holds or `seconds` of game time pass. */
function runUntil(game: Game, until: () => boolean, seconds = 400): void {
  for (let t = 0; t < seconds && !until(); t += 1 / 60) {
    game.update(1 / 60);
  }
}

describe('3-choice upgrade modal', () => {
  it('eases the clock to 0 over 0.15 s, then pauses the run on the offer (AC-LV-02)', () => {
    const game = newGame();
    game.start();
    game.run.pendingOffers = 1;
    game.update(0.05);
    expect(game.screen).toBe('playing');
    expect(game.timeScale).toBeCloseTo(1 - 0.05 / 0.15);
    game.update(0.05);
    game.update(0.05);
    expect(game.screen).toBe('upgrade');
    expect(game.timeScale).toBe(0);
    expect(game.offer).toHaveLength(3);
    expect(new Set(game.offer).size).toBe(3);
    expect(game.upgradesOffered).toBe(1);

    const frozen = { distance: game.distance, time: game.run.time, bullets: game.run.bullets.length, count: game.squadCount };
    for (let i = 0; i < 120; i++) {
      game.update(1 / 60);
    }
    expect(game.distance).toBe(frozen.distance);
    expect(game.run.time).toBe(frozen.time);
    expect(game.squadCount).toBe(frozen.count);
  });

  it('the ramp still covers half the normal distance over its 0.15 s', () => {
    const game = newGame();
    game.start();
    game.run.pendingOffers = 1;
    for (let i = 0; i < 3; i++) {
      game.update(0.05);
    }
    expect(game.distance).toBeCloseTo(4 * 0.15 * 0.5, 4);
  });

  it('ignores drags while the modal is open (ED-02)', () => {
    const game = newGame();
    game.start();
    game.run.pendingOffers = 1;
    runUntil(game, () => game.screen === 'upgrade', 1);
    const target = game.targetX;
    game.drag(300, 390);
    expect(game.targetX).toBe(target);
  });

  it('the first offer always has a mowing core card (AC-LV-03)', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const game = new Game(getLevel(1), { seed });
      game.start();
      game.run.pendingOffers = 1;
      runUntil(game, () => game.screen === 'upgrade', 1);
      expect(game.offer?.some((c) => c === 'split' || c === 'pierce' || c === 'burst')).toBe(true);
    }
  });

  it('picking applies the card and resumes play', () => {
    const game = newGame();
    game.start();
    const events: GameEvent[] = [];
    game.on((e) => events.push(e));
    game.run.pendingOffers = 1;
    runUntil(game, () => game.screen === 'upgrade', 1);
    const card = game.offer?.[1];
    expect(game.pickUpgrade(1)).toBe(true);
    expect(game.screen).toBe('playing');
    expect(game.offer).toBeNull();
    expect(card && game.run.skills[card]).toBe(1);
    expect(events).toContainEqual({ type: 'picked', card });
    expect(game.timeScale).toBe(1);
    const d = game.distance;
    game.update(0.1);
    expect(game.distance).toBeGreaterThan(d);
    expect(game.pickUpgrade(0)).toBe(false);
  });

  it('reinforce adds 5 soldiers', () => {
    const game = newGame();
    game.start();
    game.run.pendingOffers = 1;
    for (let i = 0; i < 200; i++) {
      runUntil(game, () => game.screen === 'upgrade', 1);
      const idx = game.offer?.indexOf('reinforce') ?? -1;
      if (idx >= 0) {
        const before = game.squadCount;
        game.pickUpgrade(idx);
        expect(game.squadCount).toBe(before + 5);
        return;
      }
      game.pickUpgrade(0);
      game.run.pendingOffers = 1;
    }
    throw new Error('reinforce never offered');
  });

  it('queued offers open back to back', () => {
    const game = newGame();
    game.start();
    game.run.pendingOffers = 2;
    runUntil(game, () => game.screen === 'upgrade', 1);
    game.pickUpgrade(0);
    expect(game.screen).toBe('upgrade');
    expect(game.upgradesOffered).toBe(2);
    game.pickUpgrade(2);
    expect(game.screen).toBe('playing');
  });
});

describe('win / fail, rewards and save', () => {
  it('a squad of 0 fails the run and pays the progress-scaled fail coins', () => {
    const game = newGame();
    game.start();
    runUntil(game, () => game.distance >= 30, 30);
    game.setSquadCount(0);
    game.update(1 / 60);
    expect(game.screen).toBe('result');
    expect(game.outcome).toBe('fail');
    const reward = game.result?.reward;
    expect(reward?.stars).toBe(0);
    expect(reward?.coins).toBe(Math.floor(getLevel(1).rewards.baseClearCoins * 0.3 * game.result!.summary.progress));
    expect(game.save.coins).toBe(reward?.coins);
    expect(game.save.levels['1']?.cleared ?? false).toBe(false);
  });

  it('playing the whole level wins, grants stars and persists the reward once', () => {
    const game = new Game(getLevel(1), { seed: 11 });
    const saves: GameEvent[] = [];
    game.on((e) => {
      if (e.type === 'save') saves.push(e);
    });
    game.start();
    runUntil(game, () => {
      if (game.screen === 'upgrade') game.pickUpgrade(0);
      return game.screen === 'result';
    });
    expect(game.outcome).toBe('win');
    const reward = game.result!.reward;
    expect(reward.stars).toBeGreaterThanOrEqual(1);
    expect(reward.firstClear).toBe(true);
    expect(reward.parts).toBeGreaterThanOrEqual(5);
    expect(saves).toHaveLength(1);
    expect(game.save.coins).toBe(reward.coins + reward.chestCoins);
    expect(game.save.unlocked).toBe(2);
    expect(game.save.levels['1']).toMatchObject({ cleared: true, bestStars: reward.stars });

    for (let i = 0; i < 60; i++) game.update(1 / 60);
    expect(saves).toHaveLength(1);
  });

  it('retry starts a clean run and keeps the save (WB-08)', () => {
    const game = newGame();
    game.start();
    game.run.pendingOffers = 1;
    runUntil(game, () => game.screen === 'upgrade', 1);
    game.pickUpgrade(0);
    game.setSquadCount(0);
    game.update(1 / 60);
    const coins = game.save.coins;
    expect(game.retry()).toBe(true);
    expect(game.screen).toBe('playing');
    expect(game.distance).toBe(0);
    expect(game.squadCount).toBe(SQUAD.startCount);
    expect(game.upgradesOffered).toBe(0);
    expect(game.result).toBeNull();
    expect(game.run.enemies).toHaveLength(0);
    expect(Object.values(game.run.skills).every((v) => v === 0)).toBe(true);
    expect(game.save.coins).toBe(coins);
    expect(game.retry()).toBe(false);
  });

  it('quitting mid-run pays nothing', () => {
    const game = newGame();
    game.start();
    runUntil(game, () => game.distance > 40, 30);
    game.backToMenu();
    expect(game.save.coins).toBe(0);
  });

  it('attack upgrades need level 1 cleared and enough coins, and feed the next run', () => {
    const game = new Game(getLevel(1), { save: { ...structuredClone(new Game(getLevel(1)).save), coins: 500 } });
    expect(game.buyAttack()).toBe(false);
    const cleared = new Game(getLevel(1), {
      save: { ...game.save, levels: { '1': { cleared: true, bestStars: 1, threeStarChest: false } } },
    });
    expect(cleared.buyAttack()).toBe(true);
    expect(cleared.save.upgrades.attack).toBe(1);
    expect(cleared.save.coins).toBe(450);
    cleared.start();
    expect(cleared.run.damageBonus).toBeCloseTo(0.08);
  });

  it('remembers the mute setting', () => {
    const game = newGame();
    game.setMuted(true);
    expect(game.save.settings.muted).toBe(true);
  });
});
