import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine, comboRate } from '../../src/audio/audio-engine';
import { allSfxFiles, SFX } from '../../src/audio/sfx-manifest';

const SFX_DIR = path.resolve('public/assets/audio/sfx');

describe('SFX manifest', () => {
  const onDisk = readdirSync(SFX_DIR)
    .filter((f) => f.endsWith('.mp3'))
    .map((f) => f.replace(/\.mp3$/, ''))
    .sort();

  it('ships the 42 MP3s from the handoff', () => {
    expect(onDisk).toHaveLength(42);
  });

  it('lists exactly the files on disk', () => {
    expect(allSfxFiles()).toEqual(onDisk);
  });

  it.each(onDisk)('%s.mp3 is an MP3 stream', (name) => {
    const head = readFileSync(path.join(SFX_DIR, `${name}.mp3`)).subarray(0, 3);
    const id3 = head.toString('latin1') === 'ID3';
    const sync = head[0] === 0xff && ((head[1] ?? 0) & 0xe0) === 0xe0;
    expect(id3 || sync).toBe(true);
  });

  it('has the cues the level 1 loop plays', () => {
    for (const id of ['pistol', 'rifle', 'shotgun', 'gatling', 'rocket', 'hit', 'die', 'gateGood', 'gateBad', 'weaponUp', 'levelUp', 'cardPick', 'win', 'lose'] as const) {
      expect(SFX[id].files.length).toBeGreaterThan(0);
    }
  });
});

describe('combo pitch', () => {
  it('rises one semitone per 10 kills, capped at an octave', () => {
    expect(comboRate(0)).toBe(1);
    expect(comboRate(9)).toBe(1);
    expect(comboRate(10)).toBeCloseTo(2 ** (1 / 12));
    expect(comboRate(500)).toBeCloseTo(2);
  });
});

class FakeParam {
  value = 1;
  setValueAtTime(v: number): void {
    this.value = v;
  }
}

class FakeNode {
  connect(): void {}
}

class FakeSource extends FakeNode {
  buffer: { duration: number } | null = null;
  playbackRate = new FakeParam();
  started = 0;
  start(): void {
    this.started++;
    started.push(this);
  }
  stop(): void {}
}

let started: FakeSource[] = [];
let contexts: FakeContext[] = [];

class FakeContext {
  state: 'suspended' | 'running' = 'suspended';
  currentTime = 0;
  destination = new FakeNode();
  masterGain: FakeParam | null = null;
  constructor() {
    contexts.push(this);
  }
  createGain(): { gain: FakeParam; connect(): void } {
    const node = { gain: new FakeParam(), connect: () => {} };
    this.masterGain ??= node.gain;
    return node;
  }
  createBuffer(): { duration: number } {
    return { duration: 0 };
  }
  createBufferSource(): FakeSource {
    return new FakeSource();
  }
  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }
  suspend(): Promise<void> {
    this.state = 'suspended';
    return Promise.resolve();
  }
  decodeAudioData(): Promise<{ duration: number }> {
    return Promise.resolve({ duration: 0.3 });
  }
}

describe('AudioEngine unlock and mute rules', () => {
  beforeEach(() => {
    started = [];
    contexts = [];
    vi.stubGlobal('window', { AudioContext: FakeContext });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve({ ok: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(8)) })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('is silent and creates no context before the first gesture', () => {
    const engine = new AudioEngine('./');
    engine.play('pistol');
    engine.setMuted(true);
    engine.setHidden(true);
    engine.setHidden(false);
    expect(contexts).toHaveLength(0);
    expect(engine.unlocked).toBe(false);
    expect(engine.state).toBe('locked');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('a gesture unlocks once, primes a silent buffer and loads every SFX', async () => {
    const engine = new AudioEngine('/zombie-blaster/');
    const target = new EventTarget();
    const doc = Object.assign(new EventTarget(), { hidden: false }) as unknown as Document;
    engine.install(target, doc);
    target.dispatchEvent(new Event('pointerdown'));
    target.dispatchEvent(new Event('touchend'));
    await flush();
    expect(contexts).toHaveLength(1);
    expect(engine.unlocked).toBe(true);
    expect(started).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(42);
    expect(fetch).toHaveBeenCalledWith('/zombie-blaster/assets/audio/sfx/sfx_pistol_shot_01.mp3');
    expect(engine.loaded).toBe(42);

    engine.play('gateGood');
    expect(started).toHaveLength(2);
    engine.play('gateGood');
    expect(started).toHaveLength(2);
  });

  it('mute and hidden tabs silence the master bus; visibility suspends the context', async () => {
    const engine = new AudioEngine('./');
    const doc = Object.assign(new EventTarget(), { hidden: false });
    engine.install(new EventTarget(), doc as unknown as Document);
    engine.unlock();
    await flush();
    const ctx = contexts[0]!;
    engine.setMuted(true);
    expect(ctx.masterGain?.value).toBe(0);
    engine.play('win');
    expect(started).toHaveLength(1);
    engine.setMuted(false);
    expect(ctx.masterGain?.value).toBe(1);

    doc.hidden = true;
    doc.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(ctx.state).toBe('suspended');
    expect(ctx.masterGain?.value).toBe(0);
    engine.play('win');
    expect(started).toHaveLength(1);

    doc.hidden = false;
    doc.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(ctx.state).toBe('running');
    engine.play('win');
    expect(started).toHaveLength(2);
  });

  it('caps simultaneous voices per cue', async () => {
    const engine = new AudioEngine('./');
    engine.unlock();
    await flush();
    const ctx = contexts[0]!;
    const stop = vi.spyOn(FakeSource.prototype, 'stop');
    for (let i = 0; i < 10; i++) {
      ctx.currentTime += 0.04;
      engine.play('hit');
    }
    expect(stop.mock.calls.length).toBeGreaterThan(0);
  });

  it('a missing file only warns once and never throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: false, status: 404 })));
    const engine = new AudioEngine('./');
    engine.unlock();
    await flush();
    expect(warn).toHaveBeenCalledOnce();
    expect(() => engine.play('pistol')).not.toThrow();
  });

  it('does nothing without Web Audio support', () => {
    vi.stubGlobal('window', {});
    const engine = new AudioEngine('./');
    engine.unlock();
    expect(engine.state).toBe('locked');
  });
});
