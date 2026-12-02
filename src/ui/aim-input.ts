export interface AimHandlers {
  /** Finger down or moved: stage-relative CSS pixels. */
  onAim(x: number, y: number): void;
  /** Finger lifted or cancelled: back to auto-aim. */
  onRelease(): void;
  enabled(): boolean;
}

/**
 * Press-and-drag focus fire (AC-DL-02) via Pointer Events. Only the first active pointer aims;
 * extra fingers are ignored until it lifts. Aiming starts on the press itself (no drag threshold),
 * so a tap fires at once. The surface must have `touch-action: none`.
 */
export class AimInput {
  private activeId: number | null = null;
  private readonly abort = new AbortController();

  constructor(
    private readonly surface: HTMLElement,
    private readonly handlers: AimHandlers,
  ) {
    const opts = { signal: this.abort.signal };
    surface.addEventListener('pointerdown', this.onDown, opts);
    surface.addEventListener('pointermove', this.onMove, opts);
    surface.addEventListener('pointerup', this.onEnd, opts);
    surface.addEventListener('pointercancel', this.onEnd, opts);
    surface.addEventListener('lostpointercapture', this.onEnd, opts);
  }

  get active(): boolean {
    return this.activeId !== null;
  }

  dispose(): void {
    this.abort.abort();
    this.activeId = null;
  }

  /** Drops the current gesture (screen change); the next press starts a new one. */
  cancel(): void {
    if (this.activeId !== null) {
      this.activeId = null;
      this.handlers.onRelease();
    }
  }

  private point(e: PointerEvent): { x: number; y: number } {
    const rect = this.surface.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  private readonly onDown = (e: PointerEvent): void => {
    if (this.activeId !== null || !this.handlers.enabled()) {
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) {
      return;
    }
    if (e.target instanceof Element && e.target.closest('button, a, [data-no-drag]')) {
      return;
    }
    this.activeId = e.pointerId;
    try {
      this.surface.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic or already-released pointers cannot be captured; moves still arrive while over the surface.
    }
    const p = this.point(e);
    this.handlers.onAim(p.x, p.y);
    e.preventDefault();
  };

  private readonly onMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.activeId) {
      return;
    }
    if (!this.handlers.enabled()) {
      this.cancel();
      return;
    }
    const p = this.point(e);
    this.handlers.onAim(p.x, p.y);
    e.preventDefault();
  };

  private readonly onEnd = (e: PointerEvent): void => {
    if (e.pointerId === this.activeId) {
      this.activeId = null;
      this.handlers.onRelease();
    }
  };
}
