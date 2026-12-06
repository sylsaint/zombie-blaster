/**
 * Combat HUD, menu, and result strings for campaign levels and infinite mode.
 * Round 20 is an HpMul formula node, not a round cap. Copy must not read like one.
 */

/** "最高 N 轮" / "上限 N 轮" read as a round cap. "最高连杀" does not match. */
export const ROUND_CAP_COPY = /最高\s*\d+\s*轮|上限\s*\d+\s*轮/;

export function mentionsRoundCap(text: string): boolean {
  return ROUND_CAP_COPY.test(text);
}

/** No record yet, or the mode is still locked: "无限模式". Otherwise "无限模式 · 纪录 N 轮". */
export function infiniteMenuLabel(unlocked: boolean, best: number): string {
  const n = Math.floor(best);
  if (unlocked && n > 0) {
    return `无限模式 · 纪录 ${n} 轮`;
  }
  return '无限模式';
}

export function campaignLevelLabel(levelIndex: number): string {
  return `第 ${Math.max(1, Math.floor(levelIndex))} 关`;
}

export function campaignWaveLabel(wave: number, waveCount: number): string {
  return `波次 ${Math.max(1, Math.floor(wave))}/${Math.max(1, Math.floor(waveCount))}`;
}

/** Current infinite round only. Never the stored best and never a cap. */
export function infiniteRoundLabel(round: number): string {
  return `第 ${Math.max(1, Math.floor(round))} 轮`;
}

/** This round's boss name, one line. Empty falls back to the mode name, not an elite preview. */
export function infiniteBossLabel(bossName: string): string {
  const name = bossName.trim();
  return name.length > 0 ? name : '无限模式';
}

/**
 * Settlement line for the stored best. A new record may say "新纪录 · 第 N 轮".
 * Otherwise "纪录 N 轮". Returns null when there is no record to show.
 */
export function infiniteRecordLine(isNew: boolean, reached: number, best: number): string | null {
  if (isNew) {
    return `新纪录 · 第 ${Math.max(0, Math.floor(reached))} 轮`;
  }
  const n = Math.floor(best);
  return n > 0 ? `纪录 ${n} 轮` : null;
}
