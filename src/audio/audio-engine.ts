import { allSfxFiles, SFX, SFX_DIR, type SfxId } from './sfx-manifest';

type AudioContextCtor = typeof AudioContext;

function audioContextCtor(): AudioContextCtor | null {
  const w = window as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

export interface PlayOptions {
  /** Playback-rate multiplier before the random ±6% detune (e.g. combo pitch). */
  rate?: number;
  volume?: number;
}

interface Voice {
  source: AudioBufferSourceNode;
  started: number;
}

/**
 * Web Audio SFX. Mobile browsers only allow audio after a user gesture, so nothing is created
 * until the first pointerdown / keydown / touchend: the context is created there, resumed and
 * primed with a one-sample silent buffer, then the MP3s are fetched and decoded. Before that every
 * `play()` is a silent no-op. Hidden tabs suspend the context and mute the master bus.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly voices = new Map<SfxId, Voice[]>();
  private readonly lastStart = new Map<SfxId, number>();
  private _muted = false;
  private hidden = false;
  private loading = false;
  private failed = 0;

  constructor(private readonly baseUrl: string) {}

  get unlocked(): boolean {
    return this.ctx !== null && this.ctx.state === 'running';
  }

  get state(): AudioContextState | 'locked' {
    return this.ctx?.state ?? 'locked';
  }

  get muted(): boolean {
    return this._muted;
  }

  /** Decoded SFX files so far. */
  get loaded(): number {
    return this.buffers.size;
  }

  install(target: EventTarget = window, doc: Document = document): void {
    const unlock = (): void => this.unlock();
    const opts = { capture: true, passive: true } as const;
    for (const type of ['pointerdown', 'touchend', 'keydown', 'click']) {
      target.addEventListener(type, unlock, opts);
    }
    doc.addEventListener('visibilitychange', () => this.setHidden(doc.hidden));
  }

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended' && !this.hidden) {
        void this.ctx.resume().catch(() => undefined);
      }
      return;
    }
    const Ctor = audioContextCtor();
    if (!Ctor) {
      return;
    }
    try {
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.connect(ctx.destination);
      this.ctx = ctx;
      this.master = master;
      this.applyGain();
      const silent = ctx.createBuffer(1, 1, 22050);
      const source = ctx.createBufferSource();
      source.buffer = silent;
      source.connect(ctx.destination);
      source.start(0);
      void ctx.resume().catch(() => undefined);
      void this.loadAll();
    } catch (err) {
      console.warn('[zombie-blaster] Web Audio unavailable:', err);
      this.ctx = null;
      this.master = null;
    }
  }

  setMuted(muted: boolean): void {
    this._muted = muted;
    this.applyGain();
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    this.applyGain();
    if (!this.ctx) {
      return;
    }
    if (hidden) {
      void this.ctx.suspend().catch(() => undefined);
    } else {
      void this.ctx.resume().catch(() => undefined);
    }
  }

  play(id: SfxId, opts: PlayOptions = {}): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || this._muted || this.hidden || ctx.state !== 'running') {
      return;
    }
    const cue = SFX[id];
    const now = ctx.currentTime;
    if (now - (this.lastStart.get(id) ?? -Infinity) < cue.minGap) {
      return;
    }
    const file = cue.files[Math.floor(Math.random() * cue.files.length)];
    const buffer = file ? this.buffers.get(file) : undefined;
    if (!buffer) {
      return;
    }
    this.lastStart.set(id, now);
    const active = (this.voices.get(id) ?? []).filter((v) => now - v.started < (v.source.buffer?.duration ?? 0));
    while (active.length >= cue.voices) {
      const oldest = active.shift();
      try {
        oldest?.source.stop();
      } catch {
        // Already stopped.
      }
    }
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = (opts.rate ?? 1) * (1 + (Math.random() * 2 - 1) * 0.06);
    const gain = ctx.createGain();
    const jitterDb = (Math.random() * 2 - 1) * 2;
    gain.gain.value = (opts.volume ?? 1) * cue.volume * 10 ** (jitterDb / 20);
    source.connect(gain);
    gain.connect(this.master);
    source.start(now);
    active.push({ source, started: now });
    this.voices.set(id, active);
  }

  private applyGain(): void {
    if (this.master && this.ctx) {
      this.master.gain.setValueAtTime(this._muted || this.hidden ? 0 : 1, this.ctx.currentTime);
    }
  }

  private async loadAll(): Promise<void> {
    if (this.loading || !this.ctx) {
      return;
    }
    this.loading = true;
    const ctx = this.ctx;
    await Promise.all(
      allSfxFiles().map(async (name) => {
        try {
          const res = await fetch(`${this.baseUrl}${SFX_DIR}${name}.mp3`);
          if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
          }
          const data = await res.arrayBuffer();
          this.buffers.set(name, await ctx.decodeAudioData(data));
        } catch (err) {
          this.failed++;
          if (this.failed === 1) {
            console.warn(`[zombie-blaster] could not load ${name}.mp3:`, err);
          }
        }
      }),
    );
  }
}

/** Semitone shift for the kill sound: +1 per 10-kill combo, capped at 12 (feel.md). */
export function comboRate(combo: number): number {
  const semis = Math.min(Math.floor(Math.max(combo, 0) / 10), 12);
  return 2 ** (semis / 12);
}
