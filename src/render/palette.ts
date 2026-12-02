/** Colours from docs/art/style-guide.md §3 and docs/art/web-asset-migration.md §4.1. */
export const PALETTE = {
  navy: 0x1f4e8c,
  blue: 0x2f6fd0,
  skyBlue: 0x6fa8f0,
  gearGrey: 0x5b6770,
  metal: 0x9aa5ad,
  gold: 0xf2c14e,
  offWhite: 0xf7f4ec,
  deepTeal: 0x1f6f6b,
  teal: 0x2a9d8f,
  water: 0x5cc6c0,
  cream: 0xf1e3c6,
  sand: 0xd9c49a,
  rock: 0xb7a98e,
  grass: 0x8dbf5a,
  orange: 0xf4a261,
  buffCyan: 0x4cc9f0,
  debuffPink: 0xef476f,
  outline: 0x1a1a1f,
  sunWarm: 0xfff4e0,
  hemiSky: 0xb8e6e0,
  bullet: 0xfff06a,
  warning: 0xe63946,
} as const;

/** Sky gradient stops, top → horizon: clear bright blue fading to a warm haze that matches the fog. */
export const SKY = {
  top: '#2f8fe8',
  mid: '#6cbcf2',
  horizon: '#e9f1e6',
  fog: 0xe9f1e6,
} as const;

export function hex(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}
