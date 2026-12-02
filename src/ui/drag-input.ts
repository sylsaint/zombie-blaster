export interface DragHandlers {
  /** Horizontal movement since the previous event, in CSS pixels, plus the surface width. */
  onDrag(dx: number, surfaceWidth: number): void;
  enabled(): boolean;
}

/**
 * One-finger (or mouse) horizontal drag over `surface` via Pointer Events. Only the first
 * active pointer steers; extra fingers are ignored until it lifts. The surface must have
 * `touch-action: none` so the browser never turns the gesture into a scroll or zoom.
 */
export class DragInput {
  private activeId: number | null = null;
  private lastX = 0;
  private readonly abort = new AbortController();

  constructor(
    private readonly surface: HTMLElement,
    private readonly handlers: DragHandlers,
  ) {
    const opts = { signal: this.abort.signal };
    surface.addEventListener('pointerdown', this.onDown, opts);
    surface.addEventListener('pointermove', this.onMove, opts);
    surface.addEventListener('pointerup', this.onEnd, opts);
    surface.addEventListener('pointercancel', this.onEnd, opts);
    surface.addEventListener('lostpointercapture', this.onEnd, opts);
  }

  dispose(): void {
    this.abort.abort();
    this.activeId = null;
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
    this.lastX = e.clientX;
    try {
      this.surface.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic or already-released pointers cannot be captured; moves still arrive while over the surface.
    }
    e.preventDefault();
  };

  private readonly onMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.activeId) {
      return;
    }
    if (!this.handlers.enabled()) {
      this.activeId = null;
      return;
    }
    const dx = e.clientX - this.lastX;
    this.lastX = e.clientX;
    if (dx !== 0) {
      this.handlers.onDrag(dx, this.surface.clientWidth);
    }
    e.preventDefault();
  };

  private readonly onEnd = (e: PointerEvent): void => {
    if (e.pointerId === this.activeId) {
      this.activeId = null;
    }
  };
}
