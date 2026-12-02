import { afterEach, describe, expect, it, vi } from 'vitest';
import { HAPTIC_EVENTS, HAPTIC_TEST_PATTERN, Haptics, patternDuration, type HapticEvent } from '../../src/audio/haptics';

afterEach(() => {
  vi.unstubAllGlobals();
});

function motor() {
  const calls: (number | number[])[] = [];
  let now = 0;
  const haptics = new Haptics({
    vibrate: (pattern) => {
      calls.push(pattern);
    },
    now: () => now,
  });
  return {
    calls,
    haptics,
    at(t: number) {
      now = t;
    },
  };
}

const TIERS: HapticEvent[] = ['hit', 'crit', 'kill', 'skillHit', 'explosion', 'bolt', 'wallHit', 'eliteKill', 'shockwave', 'bossKill'];

describe('Haptics tiers', () => {
  it('plays each event’s pattern', () => {
    const rig = motor();
    let t = 0;
    for (const event of TIERS) {
      t += 1_000;
      rig.at(t);
      rig.haptics.trigger(event);
      expect(rig.calls.at(-1)).toEqual(HAPTIC_EVENTS[event].pattern);
    }
    expect(rig.calls).toHaveLength(TIERS.length);
  });

  it('matches the v0.3.2 priority, pattern and cooldown table', () => {
    expect(HAPTIC_EVENTS.hit).toEqual({ priority: 1, pattern: 10, cooldown: 100 });
    expect(HAPTIC_EVENTS.crit).toEqual({ priority: 2, pattern: 18, cooldown: 80 });
    expect(HAPTIC_EVENTS.kill).toEqual({ priority: 2, pattern: 20, cooldown: 90 });
    expect(HAPTIC_EVENTS.skillHit).toEqual({ priority: 2, pattern: 22, cooldown: 120 });
    expect(HAPTIC_EVENTS.explosion).toEqual({ priority: 3, pattern: 35, cooldown: 140 });
    expect(HAPTIC_EVENTS.bolt).toEqual({ priority: 3, pattern: [35, 30, 20], cooldown: 180 });
    expect(HAPTIC_EVENTS.wallHit).toEqual({ priority: 4, pattern: [25, 40, 25], cooldown: 200 });
    expect(HAPTIC_EVENTS.eliteKill).toEqual({ priority: 4, pattern: [30, 30, 50], cooldown: 250 });
    expect(HAPTIC_EVENTS.shockwave).toEqual({ priority: 4, pattern: [50, 35, 40], cooldown: 250 });
    expect(HAPTIC_EVENTS.bossKill).toEqual({ priority: 4, pattern: [50, 35, 40], cooldown: 250 });
    expect(patternDuration(HAPTIC_EVENTS.bolt.pattern)).toBe(85);
    expect(patternDuration(HAPTIC_EVENTS.wallHit.pattern)).toBe(90);
    expect(patternDuration(HAPTIC_EVENTS.eliteKill.pattern)).toBe(110);
    expect(patternDuration(HAPTIC_EVENTS.shockwave.pattern)).toBe(125);
    expect(HAPTIC_TEST_PATTERN).toEqual([25, 30, 25]);
  });
});

describe('Haptics scheduling', () => {
  it('drops a repeat inside that event’s cooldown and fires again on the boundary', () => {
    const rig = motor();
    rig.haptics.trigger('hit');
    rig.at(99);
    rig.haptics.trigger('hit');
    expect(rig.calls).toEqual([10]);
    rig.at(100);
    rig.haptics.trigger('hit');
    expect(rig.calls).toEqual([10, 10]);
  });

  it('keeps a separate cooldown per event', () => {
    const rig = motor();
    rig.haptics.trigger('hit');
    rig.at(50);
    rig.haptics.trigger('crit');
    expect(rig.calls).toEqual([10, 18]);
  });

  it('lets a strictly higher priority replace the active pulse', () => {
    const rig = motor();
    rig.haptics.trigger('hit');
    rig.at(5);
    rig.haptics.trigger('explosion');
    expect(rig.calls).toEqual([10, 35]);
    rig.at(20);
    rig.haptics.trigger('kill');
    expect(rig.calls).toEqual([10, 35]);
    rig.at(40);
    rig.haptics.trigger('kill');
    expect(rig.calls).toEqual([10, 35, 20]);
  });

  it('lets a longer equal-priority pulse replace one that started in the same instant', () => {
    const rig = motor();
    rig.haptics.trigger('wallHit');
    rig.haptics.trigger('shockwave');
    expect(rig.calls).toEqual([
      [25, 40, 25],
      [50, 35, 40],
    ]);
    rig.at(40);
    rig.haptics.trigger('eliteKill');
    rig.haptics.trigger('bossKill');
    expect(rig.calls).toHaveLength(2);
  });

  it('does not let an equal or lower priority cut a pulse that is still running', () => {
    const rig = motor();
    rig.haptics.trigger('wallHit');
    rig.at(30);
    rig.haptics.trigger('eliteKill');
    rig.haptics.trigger('shockwave');
    rig.haptics.trigger('bossKill');
    rig.haptics.trigger('explosion');
    rig.haptics.trigger('hit');
    expect(rig.calls).toEqual([[25, 40, 25]]);
    rig.at(90);
    rig.haptics.trigger('shockwave');
    expect(rig.calls).toEqual([
      [25, 40, 25],
      [50, 35, 40],
    ]);
  });

  it('still honours cooldown after the active window has ended', () => {
    const rig = motor();
    rig.haptics.trigger('explosion');
    rig.at(40);
    rig.haptics.trigger('explosion');
    expect(rig.calls).toEqual([35]);
    rig.at(140);
    rig.haptics.trigger('explosion');
    expect(rig.calls).toEqual([35, 35]);
  });

  it('stop() sends vibrate(0) and lets a lighter pulse start again', () => {
    const rig = motor();
    rig.haptics.trigger('shockwave');
    rig.at(20);
    rig.haptics.stop();
    expect(rig.calls.at(-1)).toBe(0);
    rig.haptics.trigger('hit');
    expect(rig.calls.at(-1)).toBe(10);
  });

  it('does nothing while disabled, including the test pulse, and resumes when turned back on', () => {
    const rig = motor();
    rig.haptics.enabled = false;
    rig.haptics.trigger('explosion');
    rig.haptics.testPulse();
    expect(rig.calls).toEqual([]);
    rig.haptics.stop();
    expect(rig.calls).toEqual([0]);
    rig.haptics.enabled = true;
    rig.haptics.testPulse();
    rig.at(patternDuration(HAPTIC_TEST_PATTERN));
    rig.haptics.trigger('bolt');
    expect(rig.calls).toEqual([0, [25, 30, 25], [35, 30, 20]]);
  });

  it('testPulse fires [25, 30, 25] immediately, even during a heavy pulse', () => {
    const rig = motor();
    rig.haptics.trigger('bossKill');
    rig.at(10);
    rig.haptics.testPulse();
    expect(rig.calls.at(-1)).toEqual([25, 30, 25]);
  });

  it('a constructed-disabled motor never vibrates until enabled', () => {
    const calls: (number | number[])[] = [];
    const haptics = new Haptics({
      enabled: false,
      vibrate: (pattern) => {
        calls.push(pattern);
      },
      now: () => 0,
    });
    haptics.trigger('hit');
    haptics.testPulse();
    expect(calls).toEqual([]);
  });
});

describe('Haptics fallback', () => {
  it('calls navigator.vibrate with no user-agent filter', () => {
    const calls: (number | number[])[] = [];
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; rv:120.0) Gecko/20100101 Firefox/120.0',
      vibrate: (pattern: number | number[]) => {
        calls.push(pattern);
        return true;
      },
    });
    const haptics = new Haptics({ now: () => 0 });
    haptics.trigger('crit');
    haptics.stop();
    expect(calls).toEqual([18, 0]);
  });

  it('stays silent when navigator.vibrate is missing', () => {
    vi.stubGlobal('navigator', { userAgent: 'Safari' });
    const haptics = new Haptics({ now: () => 0 });
    expect(() => {
      haptics.trigger('wallHit');
      haptics.testPulse();
      haptics.stop();
    }).not.toThrow();
  });

  it('swallows a vibrate() that throws', () => {
    const haptics = new Haptics({
      now: () => 0,
      vibrate: () => {
        throw new Error('blocked before a gesture');
      },
    });
    expect(() => {
      haptics.trigger('eliteKill');
      haptics.testPulse();
      haptics.stop();
    }).not.toThrow();
  });

  it('swallows a throwing navigator.vibrate and a missing navigator', () => {
    vi.stubGlobal('navigator', {
      vibrate: () => {
        throw new Error('not allowed');
      },
    });
    const throwing = new Haptics({ now: () => 0 });
    expect(() => throwing.trigger('kill')).not.toThrow();
    vi.stubGlobal('navigator', undefined);
    expect(() => new Haptics({ now: () => 0 }).trigger('hit')).not.toThrow();
  });
});
