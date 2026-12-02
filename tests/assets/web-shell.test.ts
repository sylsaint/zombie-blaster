import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const html = readFileSync(path.resolve('index.html'), 'utf8');
const css = readFileSync(path.resolve('src/style.css'), 'utf8');

describe('web shell (index.html + style.css)', () => {
  it('loads both UI fonts as WOFF2 only', () => {
    const urls = [...css.matchAll(/url\(['"]?([^'")]+)['"]?\)/g)].map((m) => m[1] ?? '');
    const fonts = urls.filter((u) => u.includes('/fonts/'));
    expect(fonts.sort()).toEqual(['/assets/fonts/NotoSansSC-Medium.woff2', '/assets/fonts/ZCOOLKuaiLe-Regular.woff2']);
    for (const url of fonts) {
      expect(existsSync(path.resolve('public', url.slice(1)))).toBe(true);
    }
    expect(css).toMatch(/format\('woff2'\)/);
    expect(css).not.toMatch(/\.(ttf|otf)\b/);
    expect(html).toMatch(/rel="preload"[^>]+\.woff2"[^>]+as="font"/);
  });

  it('is a non-scrolling, non-zooming portrait app', () => {
    expect(html).toMatch(/name="viewport"[^>]+viewport-fit=cover/);
    expect(html).toMatch(/name="viewport"[^>]+user-scalable=no/);
    expect(css).toMatch(/touch-action:\s*none/);
    expect(css).toMatch(/overscroll-behavior:\s*none/);
    expect(css).toMatch(/100dvh/);
    expect(css).toMatch(/env\(safe-area-inset-top/);
    expect(css).toMatch(/calc\(100dvh \* 9 \/ 16\)/);
  });

  it('has every screen, the 3 upgrade cards and the mute toggle', () => {
    for (const id of ['menu', 'hud', 'upgrade-modal', 'result', 'start-btn', 'retry-btn', 'menu-btn', 'back-btn', 'mute-btn', 'webgl-fallback']) {
      expect(html).toContain(`id="${id}"`);
    }
    for (const i of [0, 1, 2]) {
      expect(html).toContain(`id="upgrade-card-${i}"`);
    }
    expect(html).toContain('data-testid="haptics-toggle"');
    expect(html).toContain('data-testid="haptics-test"');
    expect(html).toContain('马达震动');
    expect(html).toContain('测试震动');
    expect(html).toContain('屏幕微震');
    expect(html).not.toContain('屏幕震动');
  });
});
