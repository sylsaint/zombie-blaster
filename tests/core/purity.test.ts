import { readdirSync, readFileSync } from 'node:fs';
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

describe('src/core stays engine- and DOM-free', () => {
  const files = readdirSync(CORE_DIR).filter((f) => f.endsWith('.ts'));

  it('has source files to check', () => {
    expect(files).toEqual(expect.arrayContaining(['game.ts', 'sim.ts', 'gates.ts', 'save.ts', 'rewards.ts', 'upgrades.ts']));
  });

  it.each(files)('%s only imports other core modules or data/ JSON, and touches no browser globals', (file) => {
    const source = stripComments(readFileSync(path.join(CORE_DIR, file), 'utf8'));
    for (const spec of importsOf(source)) {
      const ok = /^\.\/[\w-]+$/.test(spec) || /^(\.\.\/)+data\/[\w/-]+\.json$/.test(spec);
      expect(ok, `${file} imports '${spec}'`).toBe(true);
    }
    expect(source).not.toMatch(/['"]three(\/[^'"]*)?['"]/);
    expect(source).not.toMatch(DOM_GLOBAL);
  });
});
