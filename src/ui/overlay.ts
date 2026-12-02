import type { RunResult, Screen } from '../core/game';
import { ATTACK, attackCost, attackUnlocked, canBuyAttack, levelRecord, type SaveData } from '../core/save';
import type { SkillSpec } from '../core/skills';

export interface OverlayHandlers {
  onStart(): void;
  onBack(): void;
  onRetry(): void;
  onMenu(): void;
  onPick(index: number): void;
  onAttack(): void;
  onMute(): void;
}

export interface CardView {
  spec: SkillSpec;
  level: number;
}

export type FloatKind = 'good' | 'bad' | 'info';

function byTestId<T extends HTMLElement>(root: ParentNode, id: string): T {
  const el = root.querySelector<T>(`[data-testid="${id}"]`);
  if (!el) {
    throw new Error(`missing UI element [data-testid="${id}"]`);
  }
  return el;
}

function starsText(stars: number): string {
  return '★'.repeat(stars) + '☆'.repeat(Math.max(0, 3 - stars));
}

const MAX_FLOATERS = 12;

/** HTML/CSS layer over the canvas: menu, HUD, upgrade modal, result screen and fallback notice. */
export class Overlay {
  private readonly el: Record<string, HTMLElement>;
  private readonly cards: HTMLButtonElement[];
  private lastProgress = -1;
  private lastElite = -2;

  constructor(root: HTMLElement, handlers: OverlayHandlers) {
    const ids = [
      'menu', 'hud', 'start-btn', 'back-btn', 'menu-level', 'hud-level', 'squad-count', 'webgl-fallback', 'drag-hint',
      'coins', 'parts', 'menu-stars', 'attack-btn', 'attack-label', 'progress-fill', 'weapon-name', 'elite-bar',
      'elite-name', 'elite-fill', 'squad-tag', 'floaters', 'damage-flash', 'upgrade-modal', 'result', 'result-title',
      'result-stars', 'result-distance', 'result-kills', 'result-squad', 'result-rewards', 'retry-btn', 'menu-btn',
      'mute-btn',
    ];
    this.el = Object.fromEntries(ids.map((id) => [id, byTestId(root, id)]));
    this.cards = [0, 1, 2].map((i) => byTestId<HTMLButtonElement>(root, `upgrade-card-${i}`));

    this.on('start-btn', handlers.onStart);
    this.on('back-btn', handlers.onBack);
    this.on('retry-btn', handlers.onRetry);
    this.on('menu-btn', handlers.onMenu);
    this.on('attack-btn', handlers.onAttack);
    this.on('mute-btn', handlers.onMute);
    this.cards.forEach((card, i) => card.addEventListener('click', () => handlers.onPick(i)));
  }

  private on(id: string, fn: () => void): void {
    this.get(id).addEventListener('click', () => fn());
  }

  private get(id: string): HTMLElement {
    const el = this.el[id];
    if (!el) {
      throw new Error(`missing UI element ${id}`);
    }
    return el;
  }

  showScreen(screen: Screen): void {
    const inRun = screen === 'playing' || screen === 'upgrade';
    this.get('menu').hidden = screen !== 'menu';
    this.get('hud').hidden = !inRun;
    this.get('upgrade-modal').hidden = screen !== 'upgrade';
    this.get('result').hidden = screen !== 'result';
    this.get('squad-tag').hidden = !inRun;
    document.body.dataset.screen = screen;
    if (screen !== 'playing' && screen !== 'upgrade') {
      this.get('floaters').replaceChildren();
    }
    if (screen === 'playing') {
      this.get('back-btn').focus({ preventScroll: true });
    } else if (screen === 'menu') {
      this.get('drag-hint').classList.remove('is-done');
      this.setElite(null);
      this.get('start-btn').focus({ preventScroll: true });
    } else if (screen === 'upgrade') {
      this.cards[0]?.focus({ preventScroll: true });
    } else {
      this.get('retry-btn').focus({ preventScroll: true });
    }
  }

  setLevelTitle(title: string): void {
    this.get('menu-level').textContent = title;
    this.get('hud-level').textContent = title;
  }

  setSquadCount(count: number): void {
    this.get('squad-count').textContent = String(count);
    this.get('squad-tag').textContent = String(count);
  }

  setProgress(ratio: number): void {
    const pct = Math.round(Math.min(Math.max(ratio, 0), 1) * 1000) / 10;
    if (pct !== this.lastProgress) {
      this.lastProgress = pct;
      this.get('progress-fill').style.width = `${pct}%`;
    }
  }

  setWeapon(name: string): void {
    const chip = this.get('weapon-name');
    if (chip.textContent !== name) {
      chip.textContent = name;
      chip.classList.remove('is-new');
      void chip.offsetWidth;
      chip.classList.add('is-new');
    }
  }

  /** Elite health bar; `null` hides it. */
  setElite(ratio: number | null, name?: string): void {
    const bar = this.get('elite-bar');
    if (ratio === null) {
      bar.hidden = true;
      this.lastElite = -2;
      return;
    }
    bar.hidden = false;
    if (name !== undefined) {
      this.get('elite-name').textContent = name;
    }
    const pct = Math.round(Math.min(Math.max(ratio, 0), 1) * 1000) / 10;
    if (pct !== this.lastElite) {
      this.lastElite = pct;
      this.get('elite-fill').style.width = `${pct}%`;
    }
  }

  setSave(save: SaveData, levelIndex: number): void {
    this.get('coins').textContent = String(save.coins);
    this.get('parts').textContent = String(save.parts);
    const stars = levelRecord(save, levelIndex)?.bestStars ?? 0;
    const starsEl = this.get('menu-stars');
    starsEl.textContent = starsText(stars);
    starsEl.dataset.stars = String(stars);
    const btn = this.get('attack-btn') as HTMLButtonElement;
    const label = this.get('attack-label');
    const level = save.upgrades.attack;
    if (!attackUnlocked(save)) {
      label.textContent = '攻击力 · 通关后开放';
      btn.disabled = true;
    } else if (level >= ATTACK.maxLevel) {
      label.textContent = `攻击力 Lv.${level} · 已满级`;
      btn.disabled = true;
    } else {
      label.textContent = `攻击力 Lv.${level} → ${level + 1} · ${attackCost(level + 1)} 金币`;
      btn.disabled = !canBuyAttack(save);
    }
    btn.dataset.level = String(level);
    this.setMuted(save.settings.muted);
  }

  setMuted(muted: boolean): void {
    const btn = this.get('mute-btn');
    btn.setAttribute('aria-pressed', String(muted));
    btn.setAttribute('aria-label', muted ? '打开声音' : '静音');
    btn.classList.toggle('is-muted', muted);
  }

  showOffer(cards: readonly CardView[]): void {
    this.cards.forEach((btn, i) => {
      const card = cards[i];
      btn.hidden = !card;
      if (!card) {
        return;
      }
      const { spec, level } = card;
      const lv = spec.maxLevel < 0 ? '可重复' : `Lv.${level} → ${level + 1}`;
      btn.dataset.skill = spec.id;
      btn.classList.toggle('card--core', spec.core);
      btn.replaceChildren(
        Object.assign(document.createElement('span'), { className: 'card__title', textContent: spec.title }),
        Object.assign(document.createElement('span'), { className: 'card__blurb', textContent: spec.blurb }),
        Object.assign(document.createElement('span'), { className: 'card__level', textContent: lv }),
      );
    });
    this.cards[0]?.focus({ preventScroll: true });
  }

  showResult(result: RunResult): void {
    const { summary, reward } = result;
    const win = summary.outcome === 'win';
    const title = this.get('result-title');
    title.textContent = win ? '胜利！' : '失败';
    this.get('result').dataset.outcome = summary.outcome;
    const stars = this.get('result-stars');
    stars.textContent = starsText(reward.stars);
    stars.dataset.stars = String(reward.stars);
    this.get('result-distance').textContent = `${Math.floor(summary.distance)} 米`;
    this.get('result-kills').textContent = String(summary.kills);
    this.get('result-squad').textContent = String(summary.squadCount);
    const rows: string[] = [`金币 +${reward.coins}`];
    if (reward.parts > 0) {
      rows.push(`零件 +${reward.parts}（首通）`);
    }
    if (reward.chestCoins > 0 || reward.chestParts > 0) {
      rows.push(`三星宝箱：金币 +${reward.chestCoins}，零件 +${reward.chestParts}`);
    }
    this.get('result-rewards').replaceChildren(...rows.map((text) => Object.assign(document.createElement('li'), { textContent: text })));
  }

  /** Short floating text near a screen point (gate results, losses). */
  floatText(text: string, kind: FloatKind, x: number, y: number): void {
    const layer = this.get('floaters');
    while (layer.childElementCount >= MAX_FLOATERS) {
      layer.firstElementChild?.remove();
    }
    const el = document.createElement('span');
    el.className = `floater floater--${kind}`;
    el.textContent = text;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.addEventListener('animationend', () => el.remove(), { once: true });
    layer.append(el);
  }

  setSquadTag(x: number, y: number): void {
    const tag = this.get('squad-tag');
    tag.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -100%)`;
  }

  flashDamage(): void {
    const flash = this.get('damage-flash');
    flash.classList.remove('is-on');
    void flash.offsetWidth;
    flash.classList.add('is-on');
  }

  /** Fades the "drag to move" hint after the first real drag. */
  dismissDragHint(): void {
    this.get('drag-hint').classList.add('is-done');
  }

  showWebGLFallback(): void {
    this.get('webgl-fallback').hidden = false;
  }
}
