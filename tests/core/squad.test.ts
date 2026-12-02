import { describe, expect, it } from 'vitest';
import { clamp, moveToward } from '../../src/core/math';
import {
  applyDrag,
  clampSquadX,
  formationOffsets,
  formationRadius,
  LANE,
  SQUAD,
  squadLimit,
  stepSquadX,
  visibleCount,
} from '../../src/core/squad';

describe('clamp / moveToward', () => {
  it('clamps into range', () => {
    expect(clamp(5, -1, 1)).toBe(1);
    expect(clamp(-5, -1, 1)).toBe(-1);
    expect(clamp(0.3, -1, 1)).toBe(0.3);
  });

  it('returns the midpoint for an inverted range', () => {
    expect(clamp(10, 2, -2)).toBe(0);
  });

  it('moves by at most maxDelta and never overshoots', () => {
    expect(moveToward(0, 10, 3)).toBe(3);
    expect(moveToward(0, -10, 3)).toBe(-3);
    expect(moveToward(9, 10, 3)).toBe(10);
    expect(moveToward(1, 5, -2)).toBe(1);
  });
});

describe('formation', () => {
  it('follows min(0.35·√n, 2.4)', () => {
    expect(formationRadius(5)).toBeCloseTo(0.35 * Math.sqrt(5));
    expect(formationRadius(0)).toBe(0);
    expect(formationRadius(150)).toBe(2.4);
  });

  it('caps visible soldiers at 40', () => {
    expect(visibleCount(5)).toBe(5);
    expect(visibleCount(150)).toBe(SQUAD.visibleCap);
    expect(formationOffsets(150)).toHaveLength(SQUAD.visibleCap);
  });

  it('keeps every offset inside the formation radius', () => {
    for (const n of [2, 5, 20, 40, 150]) {
      const r = formationRadius(n);
      for (const o of formationOffsets(n)) {
        expect(Math.hypot(o.x, o.z)).toBeLessThanOrEqual(r + 1e-9);
      }
    }
  });

  it('puts a lone soldier on the anchor and returns nothing for zero', () => {
    expect(formationOffsets(1)).toEqual([{ x: 0, z: 0 }]);
    expect(formationOffsets(0)).toEqual([]);
  });
});

describe('lane clamping', () => {
  it('keeps the whole 5-soldier formation inside the rail inner faces', () => {
    const limit = squadLimit(5);
    const innerFace = LANE.railX - LANE.railHalf;
    expect(limit + formationRadius(5) + SQUAD.soldierRadius).toBeCloseTo(innerFace);
    expect(limit).toBeGreaterThan(2);
  });

  it('shrinks the movable range as the squad grows', () => {
    expect(squadLimit(100)).toBeLessThan(squadLimit(5));
    expect(squadLimit(100)).toBeGreaterThanOrEqual(0);
  });

  it('clampSquadX is symmetric', () => {
    expect(clampSquadX(99, 5)).toBeCloseTo(squadLimit(5));
    expect(clampSquadX(-99, 5)).toBeCloseTo(-squadLimit(5));
    expect(clampSquadX(0.5, 5)).toBe(0.5);
  });
});

describe('applyDrag', () => {
  it('maps one full viewport width to the full movable range', () => {
    const limit = squadLimit(5);
    expect(applyDrag(-limit, 390, 390, 5)).toBeCloseTo(limit);
    expect(applyDrag(0, 195, 390, 5)).toBeCloseTo(limit);
    expect(applyDrag(0, -97.5, 390, 5)).toBeCloseTo(-limit / 2);
  });

  it('is aspect independent: the same fraction of the screen moves the same distance', () => {
    expect(applyDrag(0, 100, 400, 5)).toBeCloseTo(applyDrag(0, 250, 1000, 5));
  });

  it('clamps at the rails', () => {
    expect(applyDrag(0, 5000, 390, 5)).toBeCloseTo(squadLimit(5));
    expect(applyDrag(0, -5000, 390, 5)).toBeCloseTo(-squadLimit(5));
  });

  it('survives a zero-width viewport and non-finite input', () => {
    expect(applyDrag(1, 50, 0, 5)).toBe(1);
    expect(applyDrag(99, 50, 0, 5)).toBeCloseTo(squadLimit(5));
    expect(applyDrag(1, Number.NaN, 390, 5)).toBe(1);
  });
});

describe('stepSquadX', () => {
  it('limits lateral speed to 14 m/s', () => {
    expect(stepSquadX(0, 3, 0.1, 5)).toBeCloseTo(1.4);
    expect(stepSquadX(0, -3, 0.1, 5)).toBeCloseTo(-1.4);
  });

  it('arrives exactly and stays clamped', () => {
    expect(stepSquadX(1, 1.2, 0.1, 5)).toBe(1.2);
    expect(stepSquadX(0, 50, 10, 5)).toBeCloseTo(squadLimit(5));
  });
});
