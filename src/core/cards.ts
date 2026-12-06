import { AFFIX_IDS, GUN_AFFIXES, GUN_QUALITY, type AffixId, type AffixSpec, type Rarity } from './affixes';
import type { CombatConfig, Element } from './config';
import { affixCap, FIREPOWER_INJECT_CHANCE, OVERFLOW_GUN, powerLayerScale, wallRepairRatio } from './infinite';
import { RELEARN_CHANCE, SAP_INJECT_CHANCE } from './infinite/pressure';
import type { Rng } from './rng';
import type { SkillSpec } from './skills/types';

export type CardKind = 'affix' | 'skill' | 'upgrade' | 'overflow';

/** One level-up choice. Ids: `affix:<id>`, `skill:<id>`, `upgrade:<skill>:<upgrade>`. */
export interface Card {
  id: string;
  kind: CardKind;
  rarity: Rarity;
  title: string;
  blurb: string;
  /** Current level (affixes) or 0 for one-off cards. */
  level: number;
  maxLevel: number;
  /** Skill a `skill` / `upgrade` card belongs to, or that an elemental affix needs. */
  skill: string | null;
  element: Element | null;
}

/** What the card pool needs to know about the run's build. */
export interface BuildView {
  affixLevel(id: AffixId): number;
  hasSkill(id: string): boolean;
  readonly skillCount: number;
  hasUpgrade(skill: string, upgrade: string): boolean;
  /** Wall HP / max HP, for the defense-repair weighting. */
  readonly wallRatio: number;
  /** Infinite mode raises the 火力强化 cap and may inject a firepower card. */
  readonly infinite?: boolean;
  /** Run-long weaken debt. Above 0, the firepower inject weight is 30% and still not forced. */
  readonly sapTotal?: number;
  /** Equipped actives removed by SK-FORGET and not yet relearned. */
  readonly forgotten?: readonly string[];
}

export interface CardTables {
  combat: Pick<CombatConfig, 'maxActiveSkills'>;
  affixes: ReadonlyMap<AffixId, AffixSpec>;
  skills: ReadonlyMap<string, SkillSpec>;
}

interface Weighted {
  card: Card;
  weight: number;
}

const RARITY_WEIGHT: Record<Rarity, number> = { blue: 1, purple: 1, gold: 0.8 };
const ELEMENTAL_AFFIX_WEIGHT = 1.3;
const NEW_SKILL_WEIGHT = 1.4;
const UPGRADE_WEIGHT = 1.1;
/** Gun-quality cards forced onto the first offer (feel-tuning v0.3.1 §2). */
const QUALITY: ReadonlySet<string> = new Set(GUN_QUALITY);
const GUN: ReadonlySet<string> = new Set(GUN_AFFIXES);

function repairWeight(wallRatio: number): number {
  if (wallRatio < 0.5) {
    return 3;
  }
  return wallRatio < 0.75 ? 1 : 0;
}

/**
 * Every card that may be offered right now with its draw weight. Maxed affixes, learned skills,
 * picked upgrades, elemental affixes without their skill (AC-SK-03) and new skills beyond the
 * active-skill cap (AC-SK-02) are left out. Weight 0 means "only if nothing else is left".
 */
export function eligibleCards(tables: CardTables, build: BuildView): Weighted[] {
  const out: Weighted[] = [];
  for (const id of AFFIX_IDS) {
    const spec = tables.affixes.get(id);
    if (!spec) {
      continue;
    }
    const level = build.affixLevel(id);
    const infinite = build.infinite === true;
    const cap = affixCap(id, spec.maxLevel, infinite);
    if (level >= cap) {
      if (infinite && Number.isFinite(cap) && (spec.requires === null || build.hasSkill(spec.requires))) {
        out.push(overflowRow(spec.name, `affix:${id}`, spec.requires, spec.rarity, spec.requires ? (tables.skills.get(spec.requires)?.element ?? null) : null, false));
      }
      continue;
    }
    if (spec.requires !== null && !build.hasSkill(spec.requires)) {
      continue;
    }
    const skill = spec.requires !== null ? tables.skills.get(spec.requires) : undefined;
    const repair = id === 'repair' ? (infinite ? Math.max(0.35, repairWeight(build.wallRatio)) : repairWeight(build.wallRatio)) : 0;
    const weight = id === 'repair' ? repair : spec.requires !== null ? ELEMENTAL_AFFIX_WEIGHT : RARITY_WEIGHT[spec.rarity];
    const per = spec.params.damage_bonus ?? 0.6;
    const blurb = infinite && id === 'power'
      ? `枪械伤害 +${Math.round(powerLayerScale(level + 1) * per * 100)}%`
      : infinite && id === 'repair'
        ? `立刻恢复 ${Math.round(wallRepairRatio(level + 1) * 1000) / 10}% 防线最大血量`
        : spec.blurb;
    out.push({
      weight,
      card: {
        id: `affix:${id}`,
        kind: 'affix',
        rarity: spec.rarity,
        title: spec.name,
        blurb,
        level,
        maxLevel: Number.isFinite(cap) ? cap : 0,
        skill: spec.requires,
        element: skill?.element ?? null,
      },
    });
  }
  const canLearn = build.skillCount < tables.combat.maxActiveSkills;
  const forgotten = new Set(build.forgotten ?? []);
  for (const skill of tables.skills.values()) {
    if (!build.hasSkill(skill.id)) {
      // A forgotten skill returns only as the weighted relearn card, not as a fresh learn.
      if (canLearn && !forgotten.has(skill.id)) {
        out.push({
          weight: NEW_SKILL_WEIGHT,
          card: { id: `skill:${skill.id}`, kind: 'skill', rarity: 'gold', title: skill.name, blurb: skill.blurb, level: 0, maxLevel: 1, skill: skill.id, element: skill.element },
        });
      }
      continue;
    }
    for (const up of skill.upgrades) {
      if (!build.hasUpgrade(skill.id, up.id)) {
        out.push({
          weight: UPGRADE_WEIGHT,
          card: {
            id: `upgrade:${skill.id}:${up.id}`,
            kind: 'upgrade',
            rarity: 'purple',
            title: `${skill.name}·${up.name}`,
            blurb: up.blurb,
            level: 0,
            maxLevel: 1,
            skill: skill.id,
            element: skill.element,
          },
        });
      } else if (build.infinite === true) {
        out.push(overflowRow(`${skill.name}·${up.name}`, `upgrade:${skill.id}:${up.id}`, skill.id, 'purple', skill.element, true));
      }
    }
  }
  return out;
}

function overflowRow(title: string, source: string, skillId: string | null, rarity: Rarity, element: Element | null, cooldown: boolean): Weighted {
  const pct = Math.round((cooldown ? 0.05 : OVERFLOW_GUN) * 1000) / 10;
  return {
    weight: UPGRADE_WEIGHT,
    card: {
      id: `overflow:${cooldown ? 'cd' : 'gun'}:${source}`,
      kind: 'overflow',
      rarity,
      title,
      blurb: cooldown ? `冷却 −${pct}%` : `枪械伤害 +${pct}%`,
      level: 0,
      maxLevel: 0,
      skill: skillId,
      element,
    },
  };
}

function takeWeighted(rng: Rng, pool: Weighted[]): Card | null {
  const total = pool.reduce((s, w) => s + w.weight, 0);
  if (pool.length === 0) {
    return null;
  }
  let roll = rng.next() * total;
  let index = pool.length - 1;
  if (total > 0) {
    for (let i = 0; i < pool.length; i++) {
      roll -= pool[i]?.weight ?? 0;
      if (roll < 0) {
        index = i;
        break;
      }
    }
  } else {
    index = rng.int(pool.length);
  }
  const [picked] = pool.splice(index, 1);
  return picked?.card ?? null;
}

const FIREPOWER_CARDS = new Set(['affix:power', 'affix:burst', 'affix:volley']);

export function isFirepowerCard(card: Card): boolean {
  return FIREPOWER_CARDS.has(card.id);
}

/**
 * Damage cards repay sap before their own effect (infinite-boss-pressure.md §4.2).
 * Firepower tiers, overflow gun damage, and skill upgrades whose text raises that skill's damage.
 * Cooldown, projectile count, pierce, vehicles, repair, and control/AoE-only text do not.
 */
export function cardRepaysSap(cardId: string, blurb = ''): boolean {
  if (cardId === 'affix:power' || cardId.startsWith('overflow:gun:')) {
    return true;
  }
  return cardId.startsWith('upgrade:') && /伤害|枪伤/.test(blurb);
}

export function isDamageCard(card: Card): boolean {
  return cardRepaysSap(card.id, card.blurb);
}

/**
 * Infinite-mode pity (infinite-mode.md §5). A roll under `chance` swaps one non-skill card for
 * 火力强化 or 连发/齐射 when the offer did not already contain one and that card is still legal.
 * `chance` is 15%, or 30% while sap debt is unpaid. A miss stays a miss; nothing counts failures.
 * Returns the same cards when the roll misses, the offer already has a firepower card, or nothing is legal.
 * While the raised weight is in use, an offer that already rolled a damage card is left alone.
 */
export function injectFirepower(roll: number, picked: readonly Card[], choice: Card | null, chance = FIREPOWER_INJECT_CHANCE): Card[] {
  if (!(roll < chance) || choice === null || picked.length === 0 || picked.some(isFirepowerCard)) {
    return [...picked];
  }
  if (chance > FIREPOWER_INJECT_CHANCE && picked.some(isDamageCard)) {
    return [...picked];
  }
  const next = [...picked];
  let idx = next.length - 1;
  for (let i = next.length - 1; i >= 0; i--) {
    if (next[i]?.kind !== 'skill') {
      idx = i;
      break;
    }
  }
  next[idx] = choice;
  return next;
}

/**
 * 40% chance to put one relearn card into an existing slot. A miss leaves the offer unchanged.
 * `avoid` slots (a just-injected firepower card, or the first offer's guaranteed cards) are kept
 * when another slot is free, so the two weights can land together without reserving seats up front.
 */
export function offerRelearn(roll: number, picked: readonly Card[], card: Card | null, avoid: readonly string[] = []): Card[] {
  if (!(roll < RELEARN_CHANCE) || card === null || picked.length === 0 || picked.some((row) => row.id === card.id)) {
    return [...picked];
  }
  const next = [...picked];
  const open: number[] = [];
  for (let i = 0; i < next.length; i++) {
    const id = next[i]?.id ?? '';
    if (!avoid.includes(id)) {
      open.push(i);
    }
  }
  if (open.length === 0) {
    return next;
  }
  const index = open[Math.min(open.length - 1, Math.max(0, Math.floor(roll * open.length / RELEARN_CHANCE)))] ?? open[0] ?? 0;
  next[index] = card;
  return next;
}

function isGunCard(card: Card): boolean {
  return card.kind === 'affix' && GUN.has(card.id.slice('affix:'.length));
}

function isQualityCard(card: Card): boolean {
  return card.kind === 'affix' && QUALITY.has(card.id.slice('affix:'.length));
}

/** Sum of gun-affix stacks currently on the build. */
export function gunAffixStacks(build: BuildView): number {
  return GUN_AFFIXES.reduce((sum, id) => sum + build.affixLevel(id), 0);
}

/** Pull one weighted card matching `pred` out of `pool` (and out of the pool). */
function pullWhere(rng: Rng, pool: Weighted[], pred: (card: Card) => boolean): Card | null {
  const index: number[] = [];
  for (let i = 0; i < pool.length; i++) {
    const row = pool[i];
    if (row && pred(row.card)) {
      index.push(i);
    }
  }
  if (index.length === 0) {
    return null;
  }
  const total = index.reduce((s, i) => s + (pool[i]?.weight ?? 0), 0);
  let roll = total > 0 ? rng.next() * total : 0;
  let pick = index[index.length - 1] ?? 0;
  if (total > 0) {
    for (const i of index) {
      roll -= pool[i]?.weight ?? 0;
      if (roll < 0) {
        pick = i;
        break;
      }
    }
  } else {
    pick = index[rng.int(index.length)] ?? pick;
  }
  const [row] = pool.splice(pick, 1);
  return row?.card ?? null;
}

/**
 * Once the run already has 3 gun affixes, gun cards keep at least 30% of the live weight
 * (feel-tuning §2). Scaling up is a no-op when they are already that common.
 */
function ensureGunWeight(pool: Weighted[]): void {
  let gun = 0;
  let rest = 0;
  for (const row of pool) {
    if (isGunCard(row.card)) {
      gun += row.weight;
    } else {
      rest += row.weight;
    }
  }
  if (gun <= 0 || rest <= 0 || gun / (gun + rest) >= 0.3) {
    return;
  }
  const scale = ((0.3 / 0.7) * rest) / gun;
  for (const row of pool) {
    if (isGunCard(row.card)) {
      row.weight *= scale;
    }
  }
}

/**
 * Draws up to `count` distinct cards (AC-SK-06). The first offer holds one gun-quality affix
 * (连发 / 齐射 / 分裂) and one new active skill. Later offers hold a gun affix until the run has
 * three of them. Zero-weight cards only fill slots nothing else can.
 */
export function drawOffer(rng: Rng, tables: CardTables, build: BuildView, first: boolean, count = 3): Card[] {
  const all = eligibleCards(tables, build);
  const live = all.filter((w) => w.weight > 0);
  const spare = all.filter((w) => w.weight <= 0);
  const picked: Card[] = [];
  if (first) {
    const quality = pullWhere(rng, live, isQualityCard);
    if (quality) {
      picked.push(quality);
    }
    const skill = pullWhere(rng, live, (card) => card.kind === 'skill');
    if (skill) {
      picked.push(skill);
    }
  } else if (gunAffixStacks(build) < 3) {
    const gun = pullWhere(rng, live, isGunCard);
    if (gun) {
      picked.push(gun);
    }
  } else {
    ensureGunWeight(live);
  }
  while (picked.length < count) {
    const card = takeWeighted(rng, live.length > 0 ? live : spare);
    if (!card) {
      break;
    }
    picked.push(card);
  }
  let injectedId: string | null = null;
  const sapDebt = (build.sapTotal ?? 0) > 0;
  if (build.infinite === true && !picked.some(isFirepowerCard) && !(sapDebt && picked.some(isDamageCard))) {
    const options = all.filter((row) => isFirepowerCard(row.card));
    const choice = options.length > 0 ? (options[rng.int(options.length)]?.card ?? null) : null;
    const before = picked.map((card) => card.id).join('|');
    const injected = injectFirepower(rng.next(), picked, choice, sapDebt ? SAP_INJECT_CHANCE : FIREPOWER_INJECT_CHANCE);
    picked.length = 0;
    picked.push(...injected);
    const after = picked.map((card) => card.id).join('|');
    if (choice && after !== before) {
      injectedId = choice.id;
    }
  }
  const forgotten = build.infinite === true ? (build.forgotten ?? []) : [];
  if (forgotten.length > 0 && picked.length > 0) {
    const skillId = forgotten[rng.int(forgotten.length)] ?? forgotten[0];
    const spec = skillId ? tables.skills.get(skillId) : undefined;
    if (spec && skillId) {
      const avoid: string[] = [];
      if (injectedId) {
        avoid.push(injectedId);
      }
      if (first) {
        for (const card of picked) {
          if (isQualityCard(card) || card.kind === 'skill') {
            avoid.push(card.id);
          }
        }
      }
      const relearn: Card = {
        id: `relearn:${skillId}`,
        kind: 'skill',
        rarity: 'gold',
        title: `重学：${spec.name}`,
        blurb: '取回 1 级基础形态，进阶与溢出转化已清零',
        level: 0,
        maxLevel: 1,
        skill: skillId,
        element: spec.element,
      };
      const next = offerRelearn(rng.next(), picked, relearn, avoid);
      picked.length = 0;
      picked.push(...next);
    }
  }
  // Shuffle so the guaranteed card is not always on the left.
  for (let i = picked.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    const a = picked[i] as Card;
    picked[i] = picked[j] as Card;
    picked[j] = a;
  }
  return picked;
}
