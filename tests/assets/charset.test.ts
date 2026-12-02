import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The UI fonts are subset to public/assets/fonts/charset.txt. Any CJK character shown by the
 * game (HTML, source strings, data tables) that is missing from the subset would render as tofu.
 */
const CHARSET = new Set(readFileSync(path.resolve('public/assets/fonts/charset.txt'), 'utf8'));
const SCAN = ['index.html', 'src', 'data'];
const CJK = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]/gu;

function walk(target: string): string[] {
  if (!existsSync(target)) {
    return [];
  }
  if (statSync(target).isFile()) {
    return [target];
  }
  return readdirSync(target).flatMap((name) => walk(path.join(target, name)));
}

describe('font subset covers every displayed character', () => {
  const files = SCAN.flatMap((p) => walk(path.resolve(p))).filter((f) => /\.(html|ts|css|json)$/.test(f));

  it('the charset file is loaded', () => {
    expect(CHARSET.size).toBeGreaterThan(1000);
    for (const ch of '高速打僵尸开始第关返回') {
      expect(CHARSET.has(ch)).toBe(true);
    }
  });

  it.each(files.map((f) => [path.relative(process.cwd(), f), f]))('%s', (_rel, file) => {
    const text = readFileSync(file, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    const missing = [...new Set(text.match(CJK) ?? [])].filter((ch) => !CHARSET.has(ch));
    expect(missing).toEqual([]);
  });
});
