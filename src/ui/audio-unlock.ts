type AudioContextCtor = typeof AudioContext;

let context: AudioContext | null = null;

function audioContextCtor(): AudioContextCtor | null {
  const w = window as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/** The shared AudioContext once a user gesture has unlocked it; null before that. */
export function getAudioContext(): AudioContext | null {
  return context;
}

/**
 * Mobile browsers (iOS Safari, Chrome Android, HyperOS) only allow audio after a user gesture.
 * The AudioContext is created inside the first pointerdown/keydown, resumed, and primed with a
 * one-sample silent buffer. Nothing is created before that, so no autoplay warning is logged.
 */
export function installAudioUnlock(target: EventTarget = window): void {
  const unlock = (): void => {
    const Ctor = audioContextCtor();
    if (!Ctor) {
      return;
    }
    try {
      context ??= new Ctor();
      const silent = context.createBuffer(1, 1, 22050);
      const source = context.createBufferSource();
      source.buffer = silent;
      source.connect(context.destination);
      source.start(0);
      void context.resume().catch(() => undefined);
    } catch {
      context = null;
    }
  };
  const once = { capture: true, once: true, passive: true } as const;
  target.addEventListener('pointerdown', unlock, once);
  target.addEventListener('keydown', unlock, once);

  document.addEventListener('visibilitychange', () => {
    if (!context) {
      return;
    }
    if (document.hidden) {
      void context.suspend().catch(() => undefined);
    } else {
      void context.resume().catch(() => undefined);
    }
  });
}
