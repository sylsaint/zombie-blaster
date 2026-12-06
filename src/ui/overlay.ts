import type { Card } from '../core/cards';
import { infiniteUnlocked } from '../core/infinite';
import type { Element } from '../core/config';
import type { Chapter, GameData } from '../core/data';
import type { Offer, RunResult, Screen } from '../core/game';
import type { LevelData } from '../core/level';
import { formatRewardLines } from '../core/rewards';
import { activeStartCore, armoryCost, ARMORY_TRACKS, canBuyArmory, levelRecord, unlockedCores, type ArmoryTrackId, type SaveData } from '../core/save';
import { campaignLevelLabel, campaignWaveLabel, infiniteBossLabel, infiniteMenuLabel, infiniteRecordLine, infiniteRoundLabel } from './hud-copy';

export interface OverlayHandlers {
  onSelectLevel(index: number): void;
  onStart(): void;
  onInfinite(): void;
  onArmory(track: ArmoryTrackId): void;
  onCore(): void;
  onOpenSettings(): void;
  onCloseSettings(): void;
  onPause(): void;
  onResume(): void;
  onBack(): void;
  onRetry(): void;
  onNext(): void;
  onMenu(): void;
  onPick(index: number): void;
  onMute(): void;
  onShake(): void;
  onHaptics(): void;
  onHapticsTest(): void;
}

export interface SkillSlot {
  id: string;
  name: string;
  element: Element;
  /** 0 = ready, 1 = just cast. */
  cooldown: number;
  upgrades: number;
  maxUpgrades: number;
  /** Dashed hole left by SK-FORGET. No name and no icon. */
  empty?: boolean;
}

export interface HudView {
  wave: number;
  waveCount: number;
  xpLevel: number;
  /** Sum of gun-affix stacks this run. */
  gunLevel: number;
  xpRatio: number;
  progress: number;
  elite: number | null;
  wallHp: number;
  wallMax: number;
  skills: readonly SkillSlot[];
  /** Infinite mode replaces the wave chip with the current round and the middle line with the boss name. */
  infinite: boolean;
  round: number;
  /** This round's boss name. Campaign ignores it. */
  preview: string;
  /** Sap debt in percentage points. 0 hides the chip. */
  sapTotal?: number;
}

export type FloatKind = 'good' | 'bad' | 'info';

const TRACK_NAMES: Record<ArmoryTrackId, string> = { gun: '枪械', wall: '城墙', crit: '暴击' };
const ELEMENT_NAMES: Record<Element, string> = { physical: '物理', fire: '火', ice: '冰', electric: '电' };
const SKILL_SHORT: Record<string, string> = { thermobaric: '温压', dry_ice: '干冰', emp: '电磁', armored_car: '装甲', fuel_bomb: '燃油', tornado: '旋风' };
const SKILL_SHARD: Record<string, string> = {
  thermobaric: '#e2552a',
  dry_ice: '#2a9fd0',
  emp: '#7b61ff',
  armored_car: '#c4b08a',
  fuel_bomb: '#e76f51',
  tornado: '#8ecae6',
};
const MAX_FLOATERS = 8;

function byTestId<T extends HTMLElement>(root: ParentNode, id: string): T {
  const el = root.querySelector<T>(`[data-testid="${id}"]`);
  if (!el) {
    throw new Error(`missing UI element [data-testid="${id}"]`);
  }
  return el;
}

function clockText(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function starsText(stars: number): string {
  return '★'.repeat(stars) + '☆'.repeat(Math.max(0, 3 - stars));
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

/** Card level line: affix level, "主动技能" or the upgrade's parent skill. */
export function cardLevelText(card: Card): string {
  if (card.kind === 'affix') {
    return `Lv.${card.level} → ${card.level + 1}`;
  }
  if (card.kind === 'overflow') {
    return '溢出转化';
  }
  return card.kind === 'skill' ? '主动技能' : '技能进阶';
}

export function cardTagText(card: Card): string {
  if (card.kind === 'skill') {
    return `${ELEMENT_NAMES[card.element ?? 'physical']}系 · 自动释放`;
  }
  if (card.kind === 'upgrade') {
    return `${ELEMENT_NAMES[card.element ?? 'physical']}系进阶`;
  }
  return card.element ? `${ELEMENT_NAMES[card.element]}附魔 · 枪械词条` : '枪械词条';
}

/** HTML/CSS layer over the canvas: menu, HUD, modals, result screen and fallback notice. */
export class Overlay {
  private readonly root: HTMLElement;
  private readonly handlers: OverlayHandlers;
  private readonly cards: HTMLButtonElement[];
  private readonly armory: Record<ArmoryTrackId, HTMLButtonElement>;
  private levelButtons: HTMLButtonElement[] = [];
  private skillKey = '';
  private skillEls: { cd: HTMLElement; root: HTMLElement }[] = [];
  private readonly last: Record<string, string> = {};

  constructor(root: HTMLElement, handlers: OverlayHandlers) {
    this.root = root;
    this.handlers = handlers;
    this.cards = [0, 1, 2].map((i) => byTestId<HTMLButtonElement>(root, `upgrade-card-${i}`));
    this.armory = Object.fromEntries(ARMORY_TRACKS.map((t) => [t, byTestId<HTMLButtonElement>(root, `armory-${t}`)])) as Record<ArmoryTrackId, HTMLButtonElement>;

    this.on('start-btn', handlers.onStart);
    this.on('infinite-btn', handlers.onInfinite);
    this.on('core-btn', handlers.onCore);
    this.on('settings-btn', handlers.onOpenSettings);
    this.on('close-settings-btn', handlers.onCloseSettings);
    this.on('pause-btn', handlers.onPause);
    this.on('resume-btn', handlers.onResume);
    this.on('back-btn', handlers.onBack);
    this.on('retry-btn', handlers.onRetry);
    this.on('next-btn', handlers.onNext);
    this.on('menu-btn', handlers.onMenu);
    this.on('mute-btn', handlers.onMute);
    this.on('sound-toggle', handlers.onMute);
    this.on('shake-toggle', handlers.onShake);
    this.on('haptics-toggle', handlers.onHaptics);
    this.on('haptics-test', handlers.onHapticsTest);
    for (const t of ARMORY_TRACKS) {
      this.armory[t].addEventListener('click', () => handlers.onArmory(t));
    }
    this.cards.forEach((card, i) => card.addEventListener('click', () => handlers.onPick(i)));
  }

  get(id: string): HTMLElement {
    return byTestId(this.root, id);
  }

  private on(id: string, fn: () => void): void {
    this.get(id).addEventListener('click', () => fn());
  }

  /** Writes text only when it changed (the HUD updates every frame). */
  private text(id: string, value: string): void {
    if (this.last[id] !== value) {
      this.last[id] = value;
      this.get(id).textContent = value;
    }
  }

  private width(id: string, ratio: number): void {
    const pct = `${Math.round(Math.min(Math.max(ratio, 0), 1) * 1000) / 10}%`;
    const key = `w:${id}`;
    if (this.last[key] !== pct) {
      this.last[key] = pct;
      this.get(id).style.width = pct;
    }
  }

  buildLevels(chapter: Chapter): void {
    const list = this.get('level-list');
    this.levelButtons = chapter.levels.map((level) => {
      const li = document.createElement('li');
      const btn = el('button', 'level');
      btn.type = 'button';
      btn.dataset.testid = `level-${level.index}`;
      btn.dataset.level = String(level.index);
      btn.addEventListener('click', () => this.handlers.onSelectLevel(level.index));
      li.append(btn);
      list.append(li);
      return btn;
    });
  }

  showScreen(screen: Screen): void {
    const inRun = screen === 'playing' || screen === 'upgrade' || screen === 'paused';
    this.get('menu').hidden = screen !== 'menu';
    this.get('hud').hidden = !inRun;
    this.get('upgrade-modal').hidden = screen !== 'upgrade';
    this.get('result').hidden = screen !== 'result';
    this.setSettings(screen === 'paused' ? 'pause' : null);
    document.body.dataset.screen = screen;
    if (!inRun) {
      this.get('floaters').replaceChildren();
      this.setCritical(false);
    }
    if (screen === 'playing') {
      this.get('pause-btn').focus({ preventScroll: true });
    } else if (screen === 'menu') {
      this.get('drag-hint').classList.remove('is-done');
      this.setElite(null);
      this.get('start-btn').focus({ preventScroll: true });
    } else if (screen === 'upgrade') {
      this.cards[0]?.focus({ preventScroll: true });
    } else if (screen === 'result') {
      const next = this.get('next-btn');
      (next.hidden ? this.get('retry-btn') : next).focus({ preventScroll: true });
    }
  }

  /** Settings panel: 'pause' in a run (继续 / 退出关卡), 'menu' from the main menu (关闭), null hides. */
  setSettings(mode: 'pause' | 'menu' | null): void {
    this.get('settings-modal').hidden = mode === null;
    this.get('settings-title').textContent = mode === 'menu' ? '设置' : '暂停';
    this.get('resume-btn').hidden = mode !== 'pause';
    this.get('back-btn').hidden = mode !== 'pause';
    this.get('close-settings-btn').hidden = mode !== 'menu';
    document.body.dataset.settings = mode === null ? 'closed' : 'open';
    if (mode === 'pause') {
      this.get('resume-btn').focus({ preventScroll: true });
    } else if (mode === 'menu') {
      this.get('close-settings-btn').focus({ preventScroll: true });
    }
  }

  setMenu(data: GameData, save: SaveData, selected: LevelData): void {
    this.text('coins', String(save.coins));
    this.text('blueprints', String(save.blueprints));
    for (const btn of this.levelButtons) {
      const index = Number(btn.dataset.level);
      const entry = data.chapter.levels.find((l) => l.index === index);
      const shipped = data.levels.has(index);
      const open = shipped && index <= save.unlocked;
      btn.disabled = !open;
      btn.classList.toggle('is-selected', open && index === selected.levelIndex);
      btn.dataset.state = open ? 'open' : shipped ? 'locked' : 'soon';
      btn.setAttribute('aria-label', `第 ${index} 关 ${entry?.title ?? ''}`);
      const stars = levelRecord(save, index)?.bestStars ?? 0;
      const children: HTMLElement[] = [el('span', 'level__num', String(index))];
      if (open) {
        children.push(el('span', 'level__stars', starsText(stars)));
      } else {
        const lock = el('img', 'level__lock');
        lock.src = `${import.meta.env.BASE_URL}assets/ui/icons/icon_lock.png`;
        lock.alt = '';
        children.push(lock, el('span', 'level__soon', shipped ? '未解锁' : '即将开放'));
      }
      btn.replaceChildren(...children);
    }
    const stars = levelRecord(save, selected.levelIndex)?.bestStars ?? 0;
    this.text('menu-level', `第 ${selected.levelIndex} 关 · ${selected.title}`);
    const starsEl = this.get('menu-stars');
    starsEl.textContent = starsText(stars);
    starsEl.dataset.stars = String(stars);
    this.text('level-featured', `${selected.featured} · ${selected.recommend}`);
    this.text('hud-level', campaignLevelLabel(selected.levelIndex));

    for (const t of ARMORY_TRACKS) {
      const btn = this.armory[t];
      const level = save.armory[t];
      const max = data.combat.armory[t].maxLevel;
      btn.dataset.level = String(level);
      if (level >= max) {
        btn.replaceChildren(el('span', '', `${TRACK_NAMES[t]} Lv.${level}`), el('small', '', '已满级'));
        btn.disabled = true;
        continue;
      }
      const cost = armoryCost(data.combat, t, level + 1);
      const price = cost.blueprints > 0 ? `${cost.coins}金 · ${cost.blueprints}图纸` : `${cost.coins}金`;
      btn.replaceChildren(el('span', '', `${TRACK_NAMES[t]} Lv.${level}`), el('small', '', price));
      btn.disabled = !canBuyArmory(data.combat, save, t);
    }
    const core = activeStartCore(data.combat, save);
    const cores = unlockedCores(data.combat, save);
    const coreBtn = this.get('core-btn') as HTMLButtonElement;
    const coreName = core ? (data.combat.armory.cores.find((c) => c.skill === core)?.name ?? core) : cores.length > 0 ? '不携带' : '通关解锁';
    coreBtn.textContent = `开局核心：${coreName}`;
    coreBtn.disabled = cores.length === 0;
    coreBtn.dataset.core = core ?? '';
    const infiniteBtn = this.get('infinite-btn') as HTMLButtonElement;
    const open = infiniteUnlocked(save.levels);
    infiniteBtn.classList.toggle('is-locked', !open);
    infiniteBtn.dataset.state = open ? 'open' : 'locked';
    infiniteBtn.title = open ? '一直打下去' : '通关第 6 关后解锁';
    infiniteBtn.textContent = infiniteMenuLabel(open, save.infiniteBest);
    this.setMuted(save.settings.muted);
    this.setShake(save.settings.shake);
    this.setHaptics(save.settings.haptics);
  }

  pulseArmory(track: ArmoryTrackId): void {
    const btn = this.armory[track];
    btn.classList.remove('is-bought');
    void btn.offsetWidth;
    btn.classList.add('is-bought');
  }

  setHud(view: HudView): void {
    const wave = view.infinite ? infiniteRoundLabel(view.round) : campaignWaveLabel(view.wave, view.waveCount);
    if (view.infinite) {
      this.text('hud-level', infiniteBossLabel(view.preview));
    }
    if (this.last['wave-chip'] !== wave) {
      this.text('wave-chip', wave);
      this.pop('wave-chip');
    }
    const lv = `Lv.${view.xpLevel}`;
    if (this.last['xp-level'] !== lv) {
      const first = this.last['xp-level'] === undefined;
      this.text('xp-level', lv);
      if (!first) {
        this.pop('xp-level');
      }
    }
    this.text('gun-level', `枪械 Lv.${view.gunLevel}`);
    this.width('xp-fill', view.xpRatio);
    this.width('progress-fill', view.progress);
    this.setElite(view.elite);
    const ratio = view.wallMax > 0 ? view.wallHp / view.wallMax : 0;
    this.width('wall-fill', ratio);
    this.text('wall-hp', `${Math.ceil(view.wallHp)}/${Math.round(view.wallMax)}`);
    const state = ratio > 0.5 ? 'intact' : ratio > 0.25 ? 'damaged' : 'critical';
    const bar = this.get('wall-bar');
    if (bar.dataset.state !== state) {
      bar.dataset.state = state;
    }
    this.setCritical(state === 'critical' && view.wallHp > 0);
    this.setSkills(view.skills);
    this.setSap(view.sapTotal ?? 0);
  }

  /** “攻击削弱 N%” under the top bar. Hidden, after a short fade, once the debt is 0. */
  private setSap(total: number): void {
    const chip = this.get('sap-chip');
    this.drawSapArrow();
    if (total > 0.001) {
      chip.hidden = false;
      chip.classList.remove('is-hiding');
      this.text('sap-chip-text', `攻击削弱 ${Math.round(total * 100)}%`);
      return;
    }
    if (chip.hidden || chip.classList.contains('is-hiding')) {
      return;
    }
    chip.classList.add('is-hiding');
    chip.addEventListener(
      'animationend',
      () => {
        chip.hidden = true;
        chip.classList.remove('is-hiding');
      },
      { once: true },
    );
  }

  private sapArrowDrawn = false;

  /** 18 px downward chevron, drawn once. No extra texture. */
  private drawSapArrow(): void {
    if (this.sapArrowDrawn) {
      return;
    }
    const canvas = this.get('sap-chip').querySelector('canvas');
    if (!(canvas instanceof HTMLCanvasElement)) {
      return;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }
    const dpr = 2;
    canvas.width = 18 * dpr;
    canvas.height = 18 * dpr;
    ctx.scale(dpr, dpr);
    ctx.strokeStyle = '#F4A261';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(9, 3);
    ctx.lineTo(9, 13);
    ctx.moveTo(4, 9);
    ctx.lineTo(9, 14);
    ctx.lineTo(14, 9);
    ctx.stroke();
    this.sapArrowDrawn = true;
  }

  private pop(id: string): void {
    const node = this.get(id);
    node.classList.remove('is-new');
    void node.offsetWidth;
    node.classList.add('is-new');
  }

  private slotIds: string[] = [];

  private setSkills(skills: readonly SkillSlot[]): void {
    const key = skills.map((s) => (s.empty ? 'empty' : `${s.id}:${s.upgrades}`)).join('|');
    const bar = this.get('skill-bar');
    if (key !== this.skillKey) {
      const prev = this.slotIds;
      const next = skills.map((s) => (s.empty ? '' : s.id));
      this.skillKey = key;
      this.slotIds = next;
      this.skillEls = skills.map((s, i) => {
        if (s.empty) {
          const root = el('div', 'skill skill--empty');
          root.dataset.empty = '1';
          if (prev[i]) {
            this.shatterSlot(root, prev[i] ?? '');
          }
          return { root, cd: el('div', 'skill__cd') };
        }
        const root = el('div', `skill skill--${s.element}`);
        root.dataset.skill = s.id;
        if (prev[i] === '' && s.id) {
          root.classList.add('is-relearn');
        }
        const cd = el('div', 'skill__cd');
        root.append(cd, el('span', 'skill__name', SKILL_SHORT[s.id] ?? s.name), el('span', 'skill__pips', '◆'.repeat(s.upgrades) + '◇'.repeat(Math.max(0, s.maxUpgrades - s.upgrades))));
        return { root, cd };
      });
      bar.replaceChildren(...this.skillEls.map((s) => s.root));
    }
    skills.forEach((s, i) => {
      const slot = this.skillEls[i];
      if (slot && !s.empty) {
        slot.cd.style.height = `${Math.round(Math.min(Math.max(s.cooldown, 0), 1) * 100)}%`;
      }
    });
  }

  /** Six shards fly out over 280 ms. The dashed frame is the slot itself. */
  private shatterSlot(root: HTMLElement, skillId: string): void {
    root.classList.add('is-shatter');
    const color = SKILL_SHARD[skillId] ?? '#7B61FF';
    for (let i = 0; i < 6; i++) {
      const shard = el('span', 'skill__shard');
      const angle = (Math.PI * 2 * i) / 6;
      shard.style.setProperty('--dx', `${Math.cos(angle) * 22}px`);
      shard.style.setProperty('--dy', `${Math.sin(angle) * 22}px`);
      shard.style.background = color;
      root.append(shard);
    }
  }

  castSkill(id: string): void {
    const slot = this.skillEls.find((s) => s.root.dataset.skill === id);
    if (slot) {
      slot.root.classList.remove('is-cast');
      void slot.root.offsetWidth;
      slot.root.classList.add('is-cast');
    }
  }

  resetHud(): void {
    for (const key of Object.keys(this.last)) {
      if (key !== 'coins' && key !== 'blueprints') {
        delete this.last[key];
      }
    }
    this.skillKey = '';
    this.slotIds = [];
    this.get('skill-bar').replaceChildren();
    this.get('wall-bar').dataset.state = 'intact';
    this.get('sap-chip').hidden = true;
  }

  /** Elite health bar; `null` hides it. */
  setElite(ratio: number | null): void {
    const bar = this.get('elite-bar');
    bar.hidden = ratio === null;
    if (ratio !== null) {
      this.width('elite-fill', ratio);
    }
  }

  setCritical(on: boolean): void {
    const v = String(on);
    if (document.body.dataset.critical !== v) {
      document.body.dataset.critical = v;
    }
  }

  setMuted(muted: boolean): void {
    const btn = this.get('mute-btn');
    btn.setAttribute('aria-pressed', String(muted));
    btn.setAttribute('aria-label', muted ? '打开声音' : '静音');
    btn.classList.toggle('is-muted', muted);
    this.get('sound-toggle').setAttribute('aria-pressed', String(!muted));
  }

  setShake(shake: boolean): void {
    this.get('shake-toggle').setAttribute('aria-pressed', String(shake));
  }

  setHaptics(on: boolean): void {
    this.get('haptics-toggle').setAttribute('aria-pressed', String(on));
    const test = this.get('haptics-test') as HTMLButtonElement;
    test.disabled = !on;
    test.classList.toggle('is-off', !on);
  }

  showOffer(offer: Offer): void {
    const modal = this.get('upgrade-modal');
    modal.dataset.source = offer.source;
    const roulette = offer.source === 'roulette';
    this.get('upgrade-title').textContent = roulette ? '精英轮盘！' : '升级！选择一项';
    const sub = this.get('upgrade-sub');
    sub.hidden = !roulette;
    sub.textContent = roulette ? `连抽 ${offer.index}/${offer.total}` : '';
    this.cards.forEach((btn, i) => {
      const card = offer.cards[i];
      btn.hidden = !card;
      if (!card) {
        return;
      }
      btn.dataset.card = card.id;
      btn.dataset.kind = card.kind;
      btn.dataset.rarity = card.rarity;
      btn.dataset.element = card.element ?? 'physical';
      btn.replaceChildren(
        el('span', 'card__title', card.title),
        el('span', 'card__level', cardLevelText(card)),
        el('span', 'card__blurb', card.blurb),
        el('span', 'card__tag', cardTagText(card)),
      );
    });
    this.cards[0]?.focus({ preventScroll: true });
  }

  showResult(result: RunResult, level: LevelData, bestRound = 0): void {
    const { summary, reward } = result;
    const infinite = summary.mode === 'infinite';
    const win = summary.outcome === 'win';
    this.get('result-title').textContent = infinite ? '无限模式结束' : win ? '防线守住了！' : '防线失守';
    this.get('result').dataset.outcome = summary.outcome;
    const stars = this.get('result-stars');
    stars.hidden = infinite;
    stars.textContent = infinite ? '' : starsText(reward.stars);
    stars.dataset.stars = String(infinite ? 0 : reward.stars);
    const wavesDt = this.get('result-waves').previousElementSibling;
    const wallDt = this.get('result-wall').previousElementSibling;
    if (wavesDt) {
      wavesDt.textContent = infinite ? '轮次' : '波次';
    }
    if (wallDt) {
      wallDt.textContent = infinite ? '用时' : '城墙';
    }
    this.get('result-waves').textContent = infinite ? String(summary.roundsCompleted ?? 0) : `${summary.wavesReached}/${summary.waveCount}`;
    this.get('result-kills').textContent = String(summary.kills);
    const ratio = summary.wallMax > 0 ? summary.wallHp / summary.wallMax : 0;
    this.get('result-wall').textContent = infinite ? clockText(summary.time) : `${Math.round(ratio * 100)}%`;
    const rows = formatRewardLines(reward);
    if (infinite) {
      rows.push(`最高连杀 ${summary.maxCombo ?? 0}`);
      const recordLine = infiniteRecordLine(result.record, summary.roundReached ?? 0, bestRound);
      if (recordLine) {
        rows.push(recordLine);
      }
    } else if (!win) {
      rows.push(`按进度结算 · 第 ${level.levelIndex} 关 ${level.title}`);
    }
    this.get('result-rewards').replaceChildren(...rows.map((text) => el('li', '', text)));
    this.get('next-btn').hidden = result.nextLevel === null;
  }

  /**
   * One sap/forget line at a time. 100 ms fade, 1 s hold, 100 ms fade — 1.2 s total.
   * A newer line replaces the one still on screen.
   */
  pressureBanner(text: string, x: number, y: number): void {
    const layer = this.get('floaters');
    for (const node of layer.querySelectorAll('.floater--pressure')) {
      node.remove();
    }
    const banner = el('span', 'floater floater--pressure', text);
    banner.style.left = `${x}px`;
    banner.style.top = `${y}px`;
    banner.addEventListener('animationend', () => banner.remove(), { once: true });
    layer.append(banner);
  }

  /** Big floating text near a screen point (wave banners, shockwave, repair). */
  floatText(text: string, kind: FloatKind, x: number, y: number): void {
    const layer = this.get('floaters');
    while (layer.childElementCount >= MAX_FLOATERS) {
      layer.firstElementChild?.remove();
    }
    const node = el('span', `floater floater--${kind}`, text);
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;
    node.addEventListener('animationend', () => node.remove(), { once: true });
    layer.append(node);
  }

  flashDamage(): void {
    const flash = this.get('damage-flash');
    flash.classList.remove('is-on');
    void flash.offsetWidth;
    flash.classList.add('is-on');
    const bar = this.get('wall-bar');
    bar.classList.remove('is-hit');
    void bar.offsetWidth;
    bar.classList.add('is-hit');
  }

  /** Fades the drag hint after the first real drag. */
  dismissDragHint(): void {
    this.get('drag-hint').classList.add('is-done');
  }

  showWebGLFallback(): void {
    this.get('webgl-fallback').hidden = false;
  }
}
