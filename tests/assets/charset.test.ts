import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { woff2CodePoints } from './woff2-cmap';

/**
 * The UI fonts are subset to public/assets/fonts/charset.txt. Any CJK character shown by the
 * game (HTML, source strings, data tables) that is missing from the subset would render as tofu.
 */
const CHARSET = new Set(readFileSync(path.resolve('public/assets/fonts/charset.txt'), 'utf8'));
const SCAN = ['index.html', 'src', 'public/data'];
const CJK = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]/gu;
const HAN = /[\u3400-\u4dbf\u4e00-\u9fff]/u;
const DISPLAY = path.resolve('public/assets/fonts/ZCOOLKuaiLe-Regular.woff2');
const BODY = path.resolve('public/assets/fonts/NotoSansSC-Medium.woff2');

function walk(target: string): string[] {
  if (!existsSync(target)) {
    return [];
  }
  if (statSync(target).isFile()) {
    return [target];
  }
  return readdirSync(target).flatMap((name) => walk(path.join(target, name)));
}

function shownText(file: string): string {
  return readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/<!--[\s\S]*?-->/g, '');
}

const files = SCAN.flatMap((p) => walk(path.resolve(p))).filter((f) => /\.(html|ts|css|json)$/.test(f));
const used = new Set(files.flatMap((f) => [...shownText(f)]));

describe('font subset covers every displayed character', () => {
  it('the charset file is loaded', () => {
    expect(CHARSET.size).toBeGreaterThan(1000);
    for (const ch of '高速打僵尸开始第关返回') {
      expect(CHARSET.has(ch)).toBe(true);
    }
  });

  it.each(files.map((f) => [path.relative(process.cwd(), f), f]))('%s', (_rel, file) => {
    const missing = [...new Set(shownText(file).match(CJK) ?? [])].filter((ch) => !CHARSET.has(ch));
    expect(missing).toEqual([]);
  });
});

describe('WOFF2 web fonts', () => {
  const display = woff2CodePoints(readFileSync(DISPLAY));
  const body = woff2CodePoints(readFileSync(BODY));

  it('both fonts parse and carry the subset', () => {
    expect(display.size).toBeGreaterThan(3000);
    expect(body.size).toBeGreaterThan(3000);
  });

  it('Noto Sans SC (body) covers the whole charset', () => {
    const missing = [...CHARSET].filter((ch) => ch.trim() !== '' && !body.has(ch.codePointAt(0) ?? 0));
    expect(missing).toEqual([]);
  });

  it('ZCOOL KuaiLe (display) covers every Han character the game shows', () => {
    const missing = [...used].filter((ch) => HAN.test(ch) && !display.has(ch.codePointAt(0) ?? 0));
    expect(missing).toEqual([]);
  });

  it('every non-ASCII character the game shows has a glyph in at least one UI font', () => {
    const missing = [...used].filter((ch) => {
      const cp = ch.codePointAt(0) ?? 0;
      return cp > 0x7e && cp !== 0xfe0f && !/\s/u.test(ch) && !display.has(cp) && !body.has(cp);
    });
    expect(missing).toEqual([]);
  });
});
