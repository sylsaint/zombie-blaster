/**
 * Every SFX file shipped in public/assets/audio/sfx/ (docs/art/audio-guide.md), grouped into the
 * cues the game plays. Variants of one cue are picked at random. tests/assets/audio.test.ts checks
 * this list against the folder both ways.
 */
export interface SfxCue {
  files: readonly string[];
  /** Simultaneous voices before the oldest is cut (audio-guide.md: guns 4, hits 6, deaths 6, explosions 3). */
  voices: number;
  /** Minimum seconds between two starts of this cue. */
  minGap: number;
  volume: number;
}

const cue = (files: string[], voices: number, minGap: number, volume: number): SfxCue => ({ files, voices, minGap, volume });

export const SFX = {
  pistol: cue(['sfx_pistol_shot_01', 'sfx_pistol_shot_02', 'sfx_pistol_shot_03'], 4, 0.06, 0.32),
  rifle: cue(['sfx_rifle_shot_01', 'sfx_rifle_shot_02', 'sfx_rifle_shot_03'], 4, 0.06, 0.3),
  shotgun: cue(['sfx_shotgun_shot'], 3, 0.1, 0.38),
  gatling: cue(['sfx_gatling_shot'], 4, 0.07, 0.26),
  gatlingLoop: cue(['sfx_gatling_loop'], 1, 0.5, 0.25),
  rocket: cue(['sfx_rocket_launch'], 3, 0.15, 0.4),
  volley: cue(['sfx_volley_loop'], 1, 0.5, 0.25),
  hit: cue(['sfx_hit_flesh_01', 'sfx_hit_flesh_02', 'sfx_hit_flesh_03'], 6, 0.035, 0.26),
  hitMetal: cue(['sfx_hit_metal_01', 'sfx_hit_metal_02'], 4, 0.06, 0.3),
  iceCrack: cue(['sfx_hit_metal_02'], 3, 0.08, 0.42),
  die: cue(['sfx_zombie_die_01', 'sfx_zombie_die_02', 'sfx_zombie_die_03'], 6, 0.04, 0.34),
  groan: cue(['sfx_zombie_groan_01', 'sfx_zombie_groan_02'], 2, 1.5, 0.3),
  explosionS: cue(['sfx_explosion_s'], 3, 0.08, 0.45),
  explosionM: cue(['sfx_explosion_m'], 3, 0.1, 0.5),
  explosionL: cue(['sfx_explosion_l'], 2, 0.2, 0.6),
  gateGood: cue(['sfx_gate_good'], 2, 0.1, 0.55),
  gateBad: cue(['sfx_gate_bad'], 2, 0.1, 0.55),
  weaponUp: cue(['sfx_combo_milestone'], 2, 0.1, 0.55),
  combo: cue(['sfx_combo_milestone'], 2, 0.3, 0.45),
  levelUp: cue(['sfx_level_up'], 1, 0.2, 0.55),
  cardPick: cue(['sfx_card_pick'], 1, 0.1, 0.55),
  squadLoss: cue(['sfx_squad_loss'], 2, 0.12, 0.45),
  eliteSlam: cue(['sfx_elite_slam'], 1, 0.3, 0.6),
  warning: cue(['sfx_warning_tick'], 2, 0.15, 0.45),
  coin: cue(['sfx_coin'], 3, 0.05, 0.45),
  coinTally: cue(['sfx_coin_tally'], 1, 0.3, 0.45),
  tap: cue(['sfx_ui_tap'], 2, 0.05, 0.4),
  win: cue(['sfx_win_fanfare'], 1, 1, 0.6),
  lose: cue(['sfx_lose_sting'], 1, 1, 0.6),
  bossWarning: cue(['sfx_boss_warning'], 1, 1, 0.55),
  bossRoar: cue(['sfx_boss_roar'], 1, 0.5, 0.6),
  bossSlam: cue(['sfx_boss_slam'], 1, 0.3, 0.6),
  bossCharge: cue(['sfx_boss_charge'], 1, 0.3, 0.6),
  bossStun: cue(['sfx_boss_stun'], 1, 0.3, 0.55),
  lightning: cue(['sfx_lightning_crack'], 2, 0.08, 0.62),
  thermobaric: cue(['sfx_thermobaric_boom'], 2, 0.12, 0.7),
  iceShatter: cue(['sfx_ice_shatter'], 3, 0.06, 0.5),
} as const satisfies Record<string, SfxCue>;

export type SfxId = keyof typeof SFX;

export const SFX_DIR = 'assets/audio/sfx/';

export function allSfxFiles(): string[] {
  return [...new Set(Object.values(SFX).flatMap((c) => c.files))].sort();
}
