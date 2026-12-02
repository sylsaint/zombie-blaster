import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioEngine, BGM_FILE, BGM_RAGE_RATE, BGM_VOLUME, comboRate, comboSemitones, DETUNE } from '../../src/audio/audio-engine';
import { allSfxFiles, SFX } from '../../src/audio/sfx-manifest';

const SFX_DIR = path.resolve('public/assets/audio/sfx');

describe('SFX manifest', () => {
  const onDisk = readdirSync(SFX_DIR)
    .filter((f) => f.endsWith('.mp3'))
    .map((f) => f.replace(/\.mp3$/, ''))
    .sort();

  it('ships the defense-line MP3s, including the three skill hits', () => {
    expect(onDisk).toHaveLength(45);
    expect(onDisk).toEqual(expect.arrayContaining(['sfx_lightning_crack', 'sfx_thermobaric_boom', 'sfx_ice_shatter']));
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

  it('has the cues the defense line plays (art spec §6.2 mapping)', () => {
    for (const id of ['rifle', 'hit', 'hitMetal', 'iceCrack', 'die', 'explosionS', 'explosionM', 'explosionL', 'warning', 'bossSlam', 'gateGood', 'levelUp', 'coinTally', 'cardPick', 'win', 'lose'] as const) {
      expect(SFX[id].files.length).toBeGreaterThan(0);
    }
    expect(SFX.hit.files).toEqual(['sfx_hit_flesh_01', 'sfx_hit_flesh_02', 'sfx_hit_flesh_03']);
    expect(SFX.die.files).toEqual(['sfx_zombie_die_01', 'sfx_zombie_die_02', 'sfx_zombie_die_03']);
    expect(SFX.iceCrack.files).toEqual(['sfx_hit_metal_02']);
  });

  it('ships the 15 s battle BGM loop', () => {
    const file = path.resolve('public', BGM_FILE);
    const head = readFileSync(file).subarray(0, 3);
    expect(head.toString('latin1') === 'ID3' || head[0] === 0xff).toBe(true);
    expect(readFileSync(file).length).toBeGreaterThan(100_000);
  });
});

describe('combo pitch (AC-FX-04)', () => {
  it('rises one semitone per 8 kills, capped at +12', () => {
    expect(comboRate(0)).toBe(1);
    expect(comboRate(7)).toBe(1);
    expect(comboRate(8)).toBeCloseTo(2 ** (1 / 12));
    expect(comboRate(16)).toBeCloseTo(2 ** (2 / 12));
    expect(comboSemitones(96)).toBe(12);
    expect(comboSemitones(500)).toBe(12);
    expect(comboRate(500)).toBeCloseTo(2);
  });

  it('hits jitter within ±5% (playbackRate 0.95–1.05)', () => {
    expect(DETUNE).toBe(0.05);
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
  disconnect(): void {}
}

class FakeSource extends FakeNode {
  buffer: { duration: number } | null = null;
  playbackRate = new FakeParam();
  loop = false;
  started = 0;
  stopped = false;
  start(): void {
    this.started++;
    started.push(this);
  }
  stop(): void {
    this.stopped = true;
  }
}

let started: FakeSource[] = [];
let contexts: FakeContext[] = [];

class FakeContext {
  state: 'suspended' | 'running' = 'suspended';
  currentTime = 0;
  destination = new FakeNode();
  masterGain: FakeParam | null = null;
  gains: FakeParam[] = [];
  constructor() {
    contexts.push(this);
  }
  createGain(): { gain: FakeParam; connect(): void } {
    const node = { gain: new FakeParam(), connect: () => {} };
    this.masterGain ??= node.gain;
    this.gains.push(node.gain);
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
    expect(fetch).toHaveBeenCalledTimes(46);
    expect(fetch).toHaveBeenCalledWith('/zombie-blaster/assets/audio/sfx/sfx_pistol_shot_01.mp3');
    expect(fetch).toHaveBeenCalledWith('/zombie-blaster/assets/audio/bgm/bgm_battle_loop.mp3');
    expect(engine.loaded).toBe(45);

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

  it('missing files only warn (once for SFX, once for the BGM) and never throw', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve({ ok: false, status: 404 })));
    const engine = new AudioEngine('./');
    engine.unlock();
    await flush();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(() => engine.play('pistol')).not.toThrow();
    expect(() => engine.startBgm()).not.toThrow();
    expect(engine.bgmLoaded).toBe(false);
    expect(engine.bgmPlaying).toBe(false);
  });

  it('the BGM loops at 35% under the master bus, follows mute and has the boss-rage rate hook', async () => {
    const engine = new AudioEngine('./');
    const doc = Object.assign(new EventTarget(), { hidden: false });
    engine.install(new EventTarget(), doc as unknown as Document);
    engine.startBgm();
    expect(engine.bgmPlaying).toBe(false);
    engine.unlock();
    await flush();
    const ctx = contexts[0]!;
    expect(BGM_VOLUME).toBe(0.35);
    expect(ctx.gains[1]?.value).toBe(0.35);
    expect(engine.bgmLoaded).toBe(true);
    expect(engine.bgmPlaying).toBe(true);
    const bgm = started.find((s) => s.loop);
    expect(bgm).toBeDefined();
    engine.setBgmRate(BGM_RAGE_RATE);
    expect(bgm?.playbackRate.value).toBe(1.08);
    expect(engine.bgmPlaybackRate).toBe(1.08);
    engine.setMuted(true);
    expect(ctx.masterGain?.value).toBe(0);
    engine.setMuted(false);
    doc.hidden = true;
    doc.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(ctx.state).toBe('suspended');
    doc.hidden = false;
    doc.dispatchEvent(new Event('visibilitychange'));
    engine.stopBgm();
    expect(bgm?.stopped).toBe(true);
    expect(engine.bgmPlaying).toBe(false);
    engine.startBgm();
    expect(engine.bgmPlaybackRate).toBe(1);
    expect(engine.bgmPlaying).toBe(true);
  });

  it('does nothing without Web Audio support', () => {
    vi.stubGlobal('window', {});
    const engine = new AudioEngine('./');
    engine.unlock();
    expect(engine.state).toBe('locked');
  });
});
