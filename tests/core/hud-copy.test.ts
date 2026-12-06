import { describe, expect, it } from 'vitest';
import { BOSS_BODIES } from '../../src/core/infinite/combo';
import {
  campaignLevelLabel,
  campaignWaveLabel,
  infiniteBossLabel,
  infiniteMenuLabel,
  infiniteRecordLine,
  infiniteRoundLabel,
  mentionsRoundCap,
} from '../../src/ui/hud-copy';

describe('infinite HUD and record copy (AC-INF-13 / AC-WEB-06)', () => {
  it('keeps campaign middle text as 第 N 关 and the wave chip as 波次 n/n', () => {
    for (const level of [1, 2, 3, 4, 5, 6]) {
      expect(campaignLevelLabel(level)).toBe(`第 ${level} 关`);
    }
    expect(campaignWaveLabel(6, 6)).toBe('波次 6/6');
    expect(campaignWaveLabel(1, 6)).toBe('波次 1/6');
  });

  it('shows only the boss name in the middle and only the current round on the right', () => {
    for (const body of BOSS_BODIES) {
      expect(infiniteBossLabel(body.name)).toBe(body.name);
      expect(infiniteBossLabel(body.name)).not.toContain('→');
    }
    expect(infiniteBossLabel('  腐路领主  ')).toBe('腐路领主');
    expect(infiniteBossLabel('')).toBe('无限模式');
    for (const round of [1, 20, 21, 38, 999, 9999]) {
      const label = infiniteRoundLabel(round);
      expect(label).toBe(`第 ${round} 轮`);
      expect(label).not.toContain('纪录');
      expect(label).not.toContain('最高');
      expect(label).not.toContain('上限');
      expect(mentionsRoundCap(label)).toBe(false);
    }
  });

  it('calls the stored best a 纪录 and never a cap, including past round 20', () => {
    expect(infiniteMenuLabel(false, 38)).toBe('无限模式');
    expect(infiniteMenuLabel(true, 0)).toBe('无限模式');
    for (const best of [1, 20, 21, 38, 999, 9999]) {
      const menu = infiniteMenuLabel(true, best);
      expect(menu).toBe(`无限模式 · 纪录 ${best} 轮`);
      expect(mentionsRoundCap(menu)).toBe(false);
      const held = infiniteRecordLine(false, 1, best);
      expect(held).toBe(`纪录 ${best} 轮`);
      expect(mentionsRoundCap(held ?? '')).toBe(false);
      const fresh = infiniteRecordLine(true, best, best);
      expect(fresh).toBe(`新纪录 · 第 ${best} 轮`);
      expect(mentionsRoundCap(fresh ?? '')).toBe(false);
    }
    expect(infiniteRecordLine(false, 1, 0)).toBeNull();
    expect(mentionsRoundCap('最高连杀 12')).toBe(false);
    expect(mentionsRoundCap('最高 20 轮')).toBe(true);
    expect(mentionsRoundCap('上限 20 轮')).toBe(true);
    expect(mentionsRoundCap('最高20轮')).toBe(true);
  });
});
