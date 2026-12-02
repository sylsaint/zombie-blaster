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
});
