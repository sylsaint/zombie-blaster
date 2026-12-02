import type { Element } from '../core/config';

/** Colours from docs/art/style-guide.md §3 and docs/art/web-defense-art-spec.md §3–§5. */
export const PALETTE = {
  navy: 0x1f4e8c,
  gold: 0xf2c14e,
  offWhite: 0xf7f4ec,
  outline: 0x1a1a1f,
  cyan: 0x4cc9f0,
  warning: 0xff6b6b,
  wallDamaged: 0xd8ccc8,
  smoke: 0x8a8f96,
  muzzle: 0xfff9b0,
  bullet: 0xffe66d,
  blastRound: 0xff6b35,
  frostRound: 0x4cc9f0,
  shockRound: 0x8a7cff,
  shard: 0xbff6ff,
  fireShell: 0xff6b35,
  fireCore: 0xfff3c4,
  fireGold: 0xffd166,
  ice: 0x4cc9f0,
  iceLight: 0xe0fbfc,
  frozenTint: 0x7ce8ff,
  arcCore: 0xb8f2ff,
  arcEdge: 0x7b61ff,
  acid: 0x9ef01a,
  hit: 0x7ed957,
  crit: 0xfff06a,
  explosion: 0xff6b35,
  xp: 0x06d6a0,
  halo: 0xf2c14e,
} as const;

export const BULLET_COLORS: Record<Element, number> = {
  physical: PALETTE.bullet,
  fire: PALETTE.blastRound,
  ice: PALETTE.frostRound,
  electric: PALETTE.shockRound,
};

export function hex(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

/** Scales an 0xRRGGBB colour's channels by `k` (for darker shoulders, prop shades). */
export function shade(color: number, k: number): number {
  const r = Math.min(255, Math.round(((color >> 16) & 0xff) * k));
  const g = Math.min(255, Math.round(((color >> 8) & 0xff) * k));
  const b = Math.min(255, Math.round((color & 0xff) * k));
  return (r << 16) | (g << 8) | b;
}

/** Linear mix of two 0xRRGGBB colours. */
export function mix(a: number, b: number, t: number): number {
  const ch = (shift: number): number => Math.round(((a >> shift) & 0xff) * (1 - t) + ((b >> shift) & 0xff) * t);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}
