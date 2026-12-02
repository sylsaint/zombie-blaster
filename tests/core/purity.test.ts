import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const CORE_DIR = path.resolve('src/core');
const FORBIDDEN_IMPORT = /from\s+['"](three|three\/.*|\.\.\/(render|ui)\/.*)['"]/;
const DOM_GLOBAL = /\b(window|document|navigator|requestAnimationFrame|HTMLElement|localStorage)\b/;

describe('src/core stays engine- and DOM-free', () => {
  const files = readdirSync(CORE_DIR).filter((f) => f.endsWith('.ts'));

  it('has source files to check', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files)('%s imports neither three.js, render/ nor ui/, and touches no DOM globals', (file) => {
    const source = readFileSync(path.join(CORE_DIR, file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    expect(source).not.toMatch(FORBIDDEN_IMPORT);
    expect(source).not.toMatch(DOM_GLOBAL);
  });
});
