import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const CORE_DIR = path.resolve('src/core');
const IMPORT = /(?:import|export)\s[^;]*?from\s+['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
const DOM_GLOBAL =
  /\b(window|document|navigator|requestAnimationFrame|HTMLElement|HTMLCanvasElement|localStorage|sessionStorage|AudioContext|performance|setTimeout|setInterval|fetch)\b/;

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

function importsOf(source: string): string[] {
  return [...source.matchAll(IMPORT)].map((m) => m[1] ?? m[2] ?? '');
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : full.endsWith('.ts') ? [full] : [];
  });
}

describe('src/core stays engine- and DOM-free', () => {
  const files = walk(CORE_DIR).map((f) => path.relative(CORE_DIR, f));

  it('has source files to check', () => {
    expect(files).toEqual(
      expect.arrayContaining(['game.ts', 'sim.ts', 'cards.ts', 'save.ts', 'rewards.ts', 'level.ts', path.join('skills', 'registry.ts'), path.join('skills', 'emp.ts')]),
    );
  });

  it.each(files)('%s only imports other core modules and touches no browser globals', (file) => {
    const full = path.join(CORE_DIR, file);
    const source = stripComments(readFileSync(full, 'utf8'));
    for (const spec of importsOf(source)) {
      const relative = spec.startsWith('./') || spec.startsWith('../');
      const target = path.resolve(path.dirname(full), spec);
      const inside = target === CORE_DIR || target.startsWith(CORE_DIR + path.sep);
      expect(relative && inside, `${file} imports '${spec}'`).toBe(true);
    }
    expect(source).not.toMatch(/['"]three(\/[^'"]*)?['"]/);
    expect(source).not.toMatch(DOM_GLOBAL);
  });
});
