import { describe, expect, it } from 'vitest';
import { applyGate, gateLabel, isBuffGate, MAX_TIER_DAMAGE_BONUS, pickGate, type SquadStats } from '../../src/core/gates';
import type { GateSpec } from '../../src/core/level';
import { allLevels } from '../../src/core/levels';
import { SQUAD } from '../../src/core/squad';
import { maxWeaponTier } from '../../src/core/weapons';

const base: SquadStats = { count: 10, weaponTier: 1, damageBonus: 0, fireRateBonus: 0 };
const gate = (kind: GateSpec['kind'], amount: number, side: GateSpec['side'] = 'left'): GateSpec => ({ kind, amount, side });

describe('applyGate (squad-and-gates.md, AC-GT-02)', () => {
  it('add / subtract / multiply / divide change the head count', () => {
    expect(applyGate(base, gate('add', 10)).stats.count).toBe(20);
    expect(applyGate(base, gate('subtract', 7)).stats.count).toBe(3);
    expect(applyGate(base, gate('multiply', 3)).stats.count).toBe(30);
    expect(applyGate(base, gate('divide', 2)).stats.count).toBe(5);
    expect(applyGate({ ...base, count: 7 }, gate('divide', 2)).stats.count).toBe(3);
  });

  it('reports the delta and buff/debuff flag', () => {
    expect(applyGate(base, gate('add', 10))).toMatchObject({ delta: 10, buff: true, full: false, text: '+10' });
    expect(applyGate(base, gate('subtract', 4))).toMatchObject({ delta: -4, buff: false, text: '-4' });
  });

  it('never mutates its input', () => {
    const stats = { ...base };
    applyGate(stats, gate('multiply', 3));
    applyGate(stats, gate('weapon', 1));
    expect(stats).toEqual(base);
  });

  it('subtract floors at 0 so the squad can be wiped out', () => {
    expect(applyGate({ ...base, count: 3 }, gate('subtract', 7)).stats.count).toBe(0);
  });

  it('divide always leaves at least one soldier', () => {
    expect(applyGate({ ...base, count: 1 }, gate('divide', 2)).stats.count).toBe(1);
    expect(applyGate({ ...base, count: 3 }, gate('divide', 5)).stats.count).toBe(1);
  });

  it('caps at 150 and says 已满 when the squad is already full (AC-SQ-05, ED-06)', () => {
    expect(applyGate({ ...base, count: 149 }, gate('multiply', 2)).stats.count).toBe(SQUAD.logicCap);
    expect(applyGate({ ...base, count: 145 }, gate('add', 10)).stats.count).toBe(SQUAD.logicCap);
    const full = applyGate({ ...base, count: 150 }, gate('add', 10));
    expect(full).toMatchObject({ delta: 0, full: true, text: '已满' });
    expect(applyGate({ ...base, count: 150 }, gate('multiply', 3)).full).toBe(true);
  });

  it('weapon +1 steps one tier and flags the change', () => {
    const out = applyGate(base, gate('weapon', 1));
    expect(out.stats.weaponTier).toBe(2);
    expect(out.weaponChanged).toBe(true);
    expect(out.text).toBe('武器+1');
  });

  it('weapon +1 at max tier becomes +20% damage instead (AC-GT-02)', () => {
    const max = maxWeaponTier();
    const out = applyGate({ ...base, weaponTier: max }, gate('weapon', 1));
    expect(out.stats.weaponTier).toBe(max);
    expect(out.weaponChanged).toBe(false);
    expect(out.stats.damageBonus).toBeCloseTo(MAX_TIER_DAMAGE_BONUS);
    expect(out.text).toBe('伤害+20%');
  });

  it('fire-rate gates stack additively (ED-11)', () => {
    let stats = base;
    for (let i = 0; i < 3; i++) {
      stats = applyGate(stats, gate('fire_rate', 0.15)).stats;
    }
    expect(stats.fireRateBonus).toBeCloseTo(0.45);
  });
});

describe('pickGate (AC-GT-01, ED-05)', () => {
  const pair = [gate('weapon', 1, 'left'), gate('add', 10, 'right')];

  it('picks by squad centre X; the centre line counts as right', () => {
    expect(pickGate(pair, -2)?.kind).toBe('weapon');
    expect(pickGate(pair, -0.001)?.kind).toBe('weapon');
    expect(pickGate(pair, 0)?.kind).toBe('add');
    expect(pickGate(pair, 2)?.kind).toBe('add');
  });

  it('a full-width gate always applies; a missing side applies nothing', () => {
    expect(pickGate([gate('add', 5, 'full')], -3)?.kind).toBe('add');
    expect(pickGate([gate('add', 5, 'left')], 1)).toBeNull();
  });
});

describe('gate labels', () => {
  it('formats every kind', () => {
    expect(gateLabel(gate('add', 10))).toBe('+10');
    expect(gateLabel(gate('subtract', 7))).toBe('-7');
    expect(gateLabel(gate('multiply', 2))).toBe('×2');
    expect(gateLabel(gate('divide', 2))).toBe('÷2');
    expect(gateLabel(gate('weapon', 1))).toBe('武器+1');
    expect(gateLabel(gate('fire_rate', 0.15))).toBe('射速+15%');
  });

  it('classifies buffs', () => {
    expect(isBuffGate(gate('add', 1))).toBe(true);
    expect(isBuffGate(gate('weapon', 1))).toBe(true);
    expect(isBuffGate(gate('subtract', 1))).toBe(false);
    expect(isBuffGate(gate('divide', 2))).toBe(false);
  });
});

describe('level data gate rules', () => {
  it.each(allLevels().map((l) => [l.levelIndex, l] as const))('level %i: every gate group has at least one buff gate (AC-GT-03)', (_i, level) => {
    for (const group of level.events.filter((e) => e.kind === 'gate_group')) {
      expect(group.gates.some(isBuffGate)).toBe(true);
    }
  });
});
