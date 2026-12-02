import { describe, expect, it } from 'vitest';
import {
  BOLT_CORE_COLOR,
  BOLT_CORE_THICK,
  BOLT_SHEATH_AFTER,
  BOLT_SHEATH_COLOR,
  BOLT_SHEATH_THICK,
  BOLT_SILHOUETTE_COLOR,
  BOLT_SILHOUETTE_EXTRA,
  SKY_BOLT_END,
  SKY_BOLT_LEAN,
  SKY_BOLT_SEGMENTS,
  SKY_BOLT_TOP,
  skyBoltSpans,
  strikeRing,
  type BoltSpan,
} from '../../src/render/sky-bolt';

function column(spans: readonly BoltSpan[], role: BoltSpan['role']): BoltSpan[] {
  return spans.filter((span) => span.role === role && !span.fork);
}

describe('AC-FX-06 · sky bolt geometry', () => {
  const spans = skyBoltSpans(1.2, -11, 4.5, 0.05);

  it('drops a jagged column from Y≈20 to the target, leaned toward the camera', () => {
    const core = column(spans, 'core');
    expect(core).toHaveLength(SKY_BOLT_SEGMENTS);
    const top = core[0];
    const foot = core[core.length - 1];
    expect(top).toBeDefined();
    expect(foot).toBeDefined();
    if (!top || !foot) {
      return;
    }
    expect(top.y0).toBeCloseTo(SKY_BOLT_TOP);
    expect(foot.y1).toBeCloseTo(SKY_BOLT_END);
    expect(foot.x1).toBeCloseTo(1.2);
    expect(foot.z1).toBeCloseTo(-11);
    const lean = top.z0 - foot.z1;
    expect(lean).toBeGreaterThanOrEqual(0.8);
    expect(lean).toBeLessThanOrEqual(1.5);
    expect(lean).toBeCloseTo(SKY_BOLT_LEAN);
    const dy = top.y0 - foot.y1;
    expect(dy).toBeGreaterThan(Math.abs(foot.x1 - top.x0) * 4);
    expect(dy).toBeGreaterThan(Math.abs(foot.z1 - top.z0) * 4);
    let jagged = false;
    for (const span of core) {
      const sdy = Math.abs(span.y1 - span.y0);
      expect(sdy).toBeGreaterThan(Math.abs(span.x1 - span.x0) * 2);
      expect(sdy).toBeGreaterThan(Math.abs(span.z1 - span.z0) * 2);
      if (Math.abs(span.x1 - 1.2) > 0.05 || Math.abs(span.z1 - (-11 + SKY_BOLT_LEAN * (1 - (SKY_BOLT_TOP - span.y1) / dy))) > 0.05) {
        jagged = true;
      }
    }
    expect(jagged).toBe(true);
  });

  it('draws a non-additive silhouette, a purple sheath and a white core on every segment', () => {
    const silhouette = column(spans, 'silhouette');
    const sheath = column(spans, 'sheath');
    const core = column(spans, 'core');
    expect(silhouette).toHaveLength(SKY_BOLT_SEGMENTS);
    expect(sheath).toHaveLength(SKY_BOLT_SEGMENTS);
    expect(core).toHaveLength(SKY_BOLT_SEGMENTS);
    for (const span of silhouette) {
      expect(span.additive).toBe(false);
      expect(span.color).toBe(BOLT_SILHOUETTE_COLOR);
      expect(span.thick).toBeCloseTo(BOLT_SHEATH_THICK + BOLT_SILHOUETTE_EXTRA);
      expect(span.opacity).toBe(1);
    }
    for (const span of sheath) {
      expect(span.additive).toBe(true);
      expect(span.color).toBe(BOLT_SHEATH_COLOR);
      expect(span.thick).toBeCloseTo(BOLT_SHEATH_THICK);
      expect(span.opacity).toBeCloseTo(0.65);
    }
    for (const span of core) {
      expect(span.additive).toBe(true);
      expect(span.color).toBe(BOLT_CORE_COLOR);
      expect(span.thick).toBeCloseTo(BOLT_CORE_THICK);
      expect(span.opacity).toBe(1);
    }
  });

  it('forks from the mid column to the ground and then stops', () => {
    const forks = spans.filter((span) => span.fork && span.role === 'core');
    expect(forks.length).toBeGreaterThanOrEqual(1);
    expect(forks.length).toBeLessThanOrEqual(2);
    for (const fork of forks) {
      expect(fork.y0).toBeGreaterThanOrEqual(10);
      expect(fork.y0).toBeLessThanOrEqual(14);
      expect(fork.y1).toBeLessThan(1.2);
      const dist = Math.hypot(fork.x1 - 1.2, fork.z1 - -11);
      expect(dist).toBeGreaterThanOrEqual(1.5);
      expect(dist).toBeLessThanOrEqual(2.5);
      expect(fork.thick).toBeCloseTo(BOLT_CORE_THICK * 0.6);
    }
    const sheath = spans.filter((span) => span.fork && span.role === 'sheath');
    const silhouette = spans.filter((span) => span.fork && span.role === 'silhouette');
    expect(sheath).toHaveLength(forks.length);
    expect(silhouette.every((span) => !span.additive)).toBe(true);
    expect(skyBoltSpans(1.2, -11, 4.5, 0.14).some((span) => span.fork)).toBe(false);
  });

  it('widens the sheath for the afterimage and opens a cyan ground ring', () => {
    const late = column(skyBoltSpans(0, -6, 1, 0.2), 'sheath');
    expect(late[0]?.thick).toBeCloseTo(BOLT_SHEATH_AFTER);
    expect(late[0]?.opacity).toBeLessThan(0.4);
    const born = strikeRing(0);
    const mid = strikeRing(0.08);
    const done = strikeRing(0.16);
    expect(born).toMatchObject({ inner: 0.15, outer: 0.4, opacity: 0.9, color: 0xb8f2ff });
    expect(mid?.outer).toBeCloseTo(1.8);
    expect(mid?.inner).toBeCloseTo(1.5);
    expect(mid?.opacity).toBeCloseTo(0.45);
    expect(done?.outer).toBeCloseTo(3.2);
    expect(done?.opacity).toBe(0);
    expect(strikeRing(0.2)).toBeNull();
  });
});
