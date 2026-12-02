import type { Screen } from '../core/game';

export interface OverlayHandlers {
  onStart(): void;
  onBack(): void;
}

function byTestId<T extends HTMLElement>(root: ParentNode, id: string): T {
  const el = root.querySelector<T>(`[data-testid="${id}"]`);
  if (!el) {
    throw new Error(`missing UI element [data-testid="${id}"]`);
  }
  return el;
}

/** HTML/CSS layer over the canvas: main menu, gameplay HUD and the WebGL fallback notice. */
export class Overlay {
  private readonly menu: HTMLElement;
  private readonly hud: HTMLElement;
  private readonly startBtn: HTMLButtonElement;
  private readonly backBtn: HTMLButtonElement;
  private readonly menuLevel: HTMLElement;
  private readonly hudLevel: HTMLElement;
  private readonly squadCount: HTMLElement;
  private readonly fallback: HTMLElement;
  private readonly dragHint: HTMLElement;

  constructor(root: HTMLElement, handlers: OverlayHandlers) {
    this.menu = byTestId(root, 'menu');
    this.hud = byTestId(root, 'hud');
    this.startBtn = byTestId(root, 'start-btn');
    this.backBtn = byTestId(root, 'back-btn');
    this.menuLevel = byTestId(root, 'menu-level');
    this.hudLevel = byTestId(root, 'hud-level');
    this.squadCount = byTestId(root, 'squad-count');
    this.fallback = byTestId(root, 'webgl-fallback');
    this.dragHint = byTestId(root, 'drag-hint');

    this.startBtn.addEventListener('click', () => handlers.onStart());
    this.backBtn.addEventListener('click', () => handlers.onBack());
  }

  showScreen(screen: Screen): void {
    const playing = screen === 'playing';
    this.menu.hidden = playing;
    this.hud.hidden = !playing;
    document.body.dataset.screen = screen;
    if (playing) {
      this.dragHint.classList.remove('is-done');
      this.backBtn.focus({ preventScroll: true });
    } else {
      this.startBtn.focus({ preventScroll: true });
    }
  }

  setLevelTitle(title: string): void {
    this.menuLevel.textContent = title;
    this.hudLevel.textContent = title;
  }

  setSquadCount(count: number): void {
    this.squadCount.textContent = String(count);
  }

  /** Fades the "drag to move" hint after the first real drag. */
  dismissDragHint(): void {
    this.dragHint.classList.add('is-done');
  }

  showWebGLFallback(): void {
    this.fallback.hidden = false;
  }
}
