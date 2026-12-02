/** Small validating readers for the snake_case JSON tables in data/. */

export class DataParseError extends Error {
  constructor(path: string, message: string) {
    super(`${path}: ${message}`);
    this.name = 'DataParseError';
  }
}

export type Json = Record<string, unknown>;

export function asObject(value: unknown, path: string): Json {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new DataParseError(path, 'expected an object');
  }
  return value as Json;
}

export function num(obj: Json, key: string, path: string, opts: { min?: number; integer?: boolean } = {}): number {
  const value = obj[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new DataParseError(`${path}.${key}`, 'expected a finite number');
  }
  if (opts.integer && !Number.isInteger(value)) {
    throw new DataParseError(`${path}.${key}`, 'expected an integer');
  }
  if (opts.min !== undefined && value < opts.min) {
    throw new DataParseError(`${path}.${key}`, `expected >= ${opts.min}`);
  }
  return value;
}

export function str(obj: Json, key: string, path: string): string {
  const value = obj[key];
  if (typeof value !== 'string') {
    throw new DataParseError(`${path}.${key}`, 'expected a string');
  }
  return value;
}

export function bool(obj: Json, key: string, path: string): boolean {
  const value = obj[key];
  if (typeof value !== 'boolean') {
    throw new DataParseError(`${path}.${key}`, 'expected a boolean');
  }
  return value;
}

export function oneOf<T extends string>(obj: Json, key: string, allowed: readonly T[], path: string): T {
  const value = str(obj, key, path);
  if (!(allowed as readonly string[]).includes(value)) {
    throw new DataParseError(`${path}.${key}`, `expected one of ${allowed.join(', ')}, got "${value}"`);
  }
  return value as T;
}

export function arr(obj: Json, key: string, path: string): unknown[] {
  const value = obj[key];
  if (!Array.isArray(value)) {
    throw new DataParseError(`${path}.${key}`, 'expected an array');
  }
  return value;
}

export function obj(parent: Json, key: string, path: string): Json {
  return asObject(parent[key], `${path}.${key}`);
}

export function strOrNull(obj: Json, key: string, path: string): string | null {
  return obj[key] === null ? null : str(obj, key, path);
}

/** `#RRGGBB` → 0xRRGGBB. */
export function hexColor(obj: Json, key: string, path: string): number {
  const value = str(obj, key, path);
  if (!/^#[0-9a-fA-F]{6}$/.test(value)) {
    throw new DataParseError(`${path}.${key}`, `expected #RRGGBB, got "${value}"`);
  }
  return Number.parseInt(value.slice(1), 16);
}

/** An object whose values are all finite numbers, e.g. a skill's free-form `params`. */
export function numRecord(obj: Json, key: string, path: string): Record<string, number> {
  const raw = asObject(obj[key], `${path}.${key}`);
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new DataParseError(`${path}.${key}.${k}`, 'expected a finite number');
    }
    out[k] = v;
  }
  return out;
}

/** Reads a required numeric parameter out of a `numRecord`. */
export function param(params: Readonly<Record<string, number>>, key: string, path: string): number {
  const value = params[key];
  if (value === undefined) {
    throw new DataParseError(`${path}.${key}`, 'missing parameter');
  }
  return value;
}

export function numArray(obj: Json, key: string, path: string, length?: number): number[] {
  const value = obj[key];
  if (!Array.isArray(value)) {
    throw new DataParseError(`${path}.${key}`, 'expected an array');
  }
  if (length !== undefined && value.length !== length) {
    throw new DataParseError(`${path}.${key}`, `expected ${length} entries`);
  }
  return value.map((v, i) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new DataParseError(`${path}.${key}[${i}]`, 'expected a finite number');
    }
    return v;
  });
}
