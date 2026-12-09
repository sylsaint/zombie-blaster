import './style.css';
import { AudioEngine, BGM_RAGE_RATE, comboRate } from './audio/audio-engine';
import { Haptics } from './audio/haptics';
import {
  BOLT_TRAUMA,
  BOSS_KILL_TRAUMA,
  ELITE_KILL_TRAUMA,
  EXPLOSION_TRAUMA,
  SHOCKWAVE_TRAUMA,
  WALL_HIT_TRAUMA,
} from './render/shake';
import type { GameData } from './core/data';
import { Game, MAX_STEP } from './core/game';
import { PerfSession } from './core/perf';
import type { RunEvent } from './core/sim';
import { fetchGameData } from './data/load';
import { exposeDebug } from './debug';
import { FxCanvas, numberStyle, type HpBar } from './render/fx-canvas';
import { GameRenderer } from './render/game-renderer';
import { createRenderer } from './render/renderer';
import { SaveStore } from './storage/save-store';
import { AimInput } from './ui/aim-input';
import { Overlay, type FloatKind, type SkillSlot } from './ui/overlay';
import type { SfxId } from './audio/sfx-manifest';

function requireElement<T extends HTMLElement>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) {
    throw new Error(`missing ${selector}`);
  }
  return el;
}

const BASE = import.meta.env.BASE_URL;
const DISPLAY_FONT = '"ZB Display", "ZB Body", sans-serif';
const app = requireElement<HTMLElement>('#app');
const canvas = requireElement<HTMLCanvasElement>('#scene');
const fxCanvasEl = requireElement<HTMLCanvasElement>('.fx-canvas');

/** `?speed=N` (1–8) runs the game clock faster; a debugging and automation aid only. */
const SPEED = (() => {
  const raw = Number(new URLSearchParams(window.location.search).get('speed'));
  return Number.isFinite(raw) && raw >= 1 ? Math.min(raw, 8) : 1;
})();
/** `?grant=armored_car,fuel_bomb` learns those skills at 0 s. Automation aid, same idea as `?speed`. */
const GRANTS = (new URLSearchParams(window.location.search).get('grant') ?? '')
  .split(',')
  .map((id) => id.trim())
  .filter((id) => id.length > 0);
/**
 * `?drill=iron` or `?drill=mutant` drops that boss under its rage threshold when it appears,
 * and keeps it alive until the charge stun (iron) so the e2e can see the telegraph.
 */
const DRILL = new URLSearchParams(window.location.search).get('drill');
/** `?hold=bolt` freezes the sim once a sky bolt is in its bright strike window, so a screenshot can catch the pillar. */
const HOLD = new URLSearchParams(window.location.search).get('hold');
/**
 * `?lineup=v05` places one of each grunt in front of the wall so a screenshot can check the
 * v0.5 meshes. Optional `?gun=N` sets the power-affix stacks (body a/b/c and the v3 gun).
 */
const LINEUP = new URLSearchParams(window.location.search).get('lineup');
const LINEUP_GUN = Number(new URLSearchParams(window.location.search).get('gun'));
let linedUp = false;

const store = new SaveStore();
const perf = new PerfSession();
const audio = new AudioEngine(BASE);
const fx = new FxCanvas(fxCanvasEl, DISPLAY_FONT);
let game: Game | null = null;
let data: GameData | null = null;
let view: GameRenderer | null = null;
let contextLost = false;
let menuSettings = false;

const initialSave = store.load().data;
audio.setMuted(initialSave.settings.muted);
audio.install(window, document);
const haptics = new Haptics({ enabled: initialSave.settings.haptics });

const tap = (): void => {
  audio.unlock();
  audio.play('tap');
};

const overlay = new Overlay(app, {
  onSelectLevel: (index) => {
    if (game?.selectLevel(index)) {
      audio.play('tap');
    }
  },
  onStart: () => {
    tap();
    game?.start();
  },
  onInfinite: () => {
    if (!game?.infiniteUnlocked()) {
      audio.play('tap');
      banner('通关第 6 关后解锁', 'info', 0.42);
      return;
    }
    tap();
    game.startInfinite();
  },
  onArmory: (track) => {
    if (game?.buyArmory(track)) {
      audio.play('coin');
      overlay.pulseArmory(track);
    }
  },
  onCore: () => {
    if (game?.cycleStartCore()) {
      audio.play('tap');
    }
  },
  onOpenSettings: () => {
    tap();
    menuSettings = true;
    overlay.setSettings('menu');
  },
  onCloseSettings: () => {
    audio.play('tap');
    menuSettings = false;
    overlay.setSettings(null);
  },
  onPause: () => {
    tap();
    game?.openPause();
  },
  onResume: () => {
    audio.play('tap');
    game?.closePause();
  },
  onBack: () => {
    audio.play('tap');
    game?.backToMenu();
  },
  onRetry: () => {
    tap();
    game?.retry();
  },
  onNext: () => {
    tap();
    game?.next();
  },
  onMenu: () => {
    audio.play('tap');
    game?.backToMenu();
  },
  onPick: (index) => game?.pickUpgrade(index),
  onMute: () => game?.setMuted(!game.save.settings.muted),
  onShake: () => {
    game?.setShake(!game.save.settings.shake);
    audio.play('tap');
  },
  onHaptics: () => {
    const next = !(game?.save.settings.haptics ?? true);
    game?.setHaptics(next);
    // Inside the click, so Android Chrome accepts the sample on Xiaomi 15 Pro.
    if (next) {
      haptics.testPulse();
    }
    audio.play('tap');
  },
  onHapticsTest: () => {
    haptics.testPulse();
    audio.play('tap');
  },
});

const aim = new AimInput(app, {
  enabled: () => game?.screen === 'playing' && view !== null,
  onAim: (x, y) => {
    const p = view?.groundAt(x, y);
    if (p && game?.aimAt(p.x, p.z)) {
      overlay.dismissDragHint();
    }
  },
  onRelease: () => game?.releaseAim(),
});
overlay.setMuted(initialSave.settings.muted);
overlay.setShake(initialSave.settings.shake);
overlay.setHaptics(initialSave.settings.haptics);

function stagePoint(x: number, y: number, z: number): { x: number; y: number } {
  if (view) {
    return view.project(x, y, z);
  }
  const rect = app.getBoundingClientRect();
  return { x: rect.width / 2, y: rect.height * 0.5 };
}

function banner(text: string, kind: FloatKind, yRatio = 0.3): void {
  const rect = app.getBoundingClientRect();
  overlay.floatText(text, kind, rect.width / 2, rect.height * yRatio);
}

let xpTarget = { x: 0, y: 0 };
function measureXpTarget(): void {
  const bar = overlay.get('xp-fill').parentElement;
  const appRect = app.getBoundingClientRect();
  if (bar) {
    const r = bar.getBoundingClientRect();
    xpTarget = { x: r.left - appRect.left + r.width * 0.5, y: r.top - appRect.top + r.height / 2 };
  }
}

function skillCue(id: string): SfxId {
  switch (id) {
    case 'thermobaric':
      return 'rocket';
    case 'dry_ice':
      return 'iceCrack';
    case 'armored_car':
      return 'bossSlam';
    case 'fuel_bomb':
      return 'explosionL';
    default:
      return 'warning';
  }
}

function onRunEvent(e: RunEvent): void {
  switch (e.type) {
    case 'fire':
      audio.play('rifle', { volume: e.bullets > 1 ? 1.1 : 1 });
      view?.recoil();
      break;
    case 'hit': {
      const p = stagePoint(e.x, e.elite ? 3.6 : 1.9, e.z);
      fx.numbers.spawn(String(Math.round(e.amount)), p.x, p.y, numberStyle(e.element, e.crit));
      view?.burst('hit', e.x, 1.0, e.z, 6);
      if (e.crit) {
        view?.burst('crit', e.x, 1.15, e.z, 4);
        audio.play('hitMetal');
        haptics.trigger('crit');
      } else {
        haptics.trigger('hit');
      }
      audio.play('hit');
      break;
    }
    case 'kill': {
      audio.play('die', { rate: comboRate(e.combo) });
      view?.burst('kill', e.x, 0.8, e.z);
      const p = stagePoint(e.x, 1, e.z);
      for (let i = 0; i < Math.min(e.xp, 3); i++) {
        fx.orbs.spawn(p.x + i * 6, p.y);
      }
      if (e.elite) {
        view?.burst('gold', e.x, 1.4, e.z, 16);
        audio.play('explosionL');
        banner('精英击杀！', 'info', 0.36);
      } else {
        view?.burst('crit', e.x, 0.9, e.z, 6);
        haptics.trigger('kill');
      }
      break;
    }
    case 'explosion':
      if (e.big) {
        view?.burst('explosion', e.x, 0.6, e.z, e.element === 'fire' ? 16 : 12);
        view?.addTrauma(EXPLOSION_TRAUMA);
        haptics.trigger('explosion');
        audio.play(e.element === 'fire' ? 'thermobaric' : e.radius > 3.5 ? 'explosionL' : 'explosionM');
      } else {
        view?.burst('explosion', e.x, 0.6, e.z, 4);
        audio.play('explosionS', { volume: 0.6 });
      }
      break;
    case 'chain':
      audio.play('lightning', { rate: 1.15, volume: 0.55 });
      break;
    case 'bolt':
      view?.burst('electric', e.x, 1.2, e.z, 8);
      view?.addTrauma(BOLT_TRAUMA);
      haptics.trigger('bolt');
      audio.play('lightning');
      break;
    case 'freeze':
      view?.burst('ice', e.x, 0.9, e.z);
      haptics.trigger('skillHit');
      audio.play('iceCrack', { rate: 1.35, exact: true });
      break;
    case 'spit':
      audio.play('groan', { volume: 0.6 });
      break;
    case 'wallHit': {
      const x = (Math.random() * 2 - 1) * 3.5;
      const p = stagePoint(x, 1.6, -0.6);
      fx.numbers.spawn(`-${Math.round(e.amount)}`, p.x, p.y, 'wall');
      view?.burst(e.ranged ? 'acid' : 'wall', x, 1.2, -0.7);
      view?.wallHit();
      view?.addTrauma(WALL_HIT_TRAUMA);
      haptics.trigger('wallHit');
      overlay.flashDamage();
      audio.play('hitMetal', { volume: 0.8 });
      break;
    }
    case 'shockwave':
      view?.addTrauma(SHOCKWAVE_TRAUMA);
      haptics.trigger('shockwave');
      audio.play('bossSlam');
      audio.play('gateGood');
      banner('防线冲击波！', 'good', 0.42);
      break;
    case 'eliteSpawn':
      audio.play('bossWarning');
      banner('精英来袭！', 'bad', 0.26);
      break;
    case 'eliteKill':
      view?.addTrauma(ELITE_KILL_TRAUMA);
      haptics.trigger('eliteKill');
      if (e.picks > 0) {
        audio.play('levelUp');
        audio.play('coinTally');
        banner(`精英轮盘 ×${e.picks}`, 'info', 0.44);
      }
      break;
    case 'round':
      audio.play('warning', { volume: 0.7 });
      banner(`第 ${e.round} 轮 · ${e.elite}`, 'info', 0.28);
      break;
    case 'crowd':
      banner('尸潮堵塞', 'bad', 0.34);
      break;
    case 'wave':
      banner(`第 ${e.index}/${e.total} 波`, 'info', 0.24);
      if (e.index > 1) {
        audio.play('warning', { volume: 0.7 });
      }
      break;
    case 'skill':
      overlay.castSkill(e.id);
      if (e.id === 'dry_ice') {
        audio.play('iceShatter');
      } else if (e.id === 'armored_car') {
        audio.play('bossSlam');
        haptics.trigger('skillHit');
      } else if (e.id === 'tornado') {
        audio.play('warning');
      } else if (e.id !== 'thermobaric' && e.id !== 'emp' && e.id !== 'fuel_bomb') {
        audio.play(skillCue(e.id));
      }
      break;
    case 'bossSpawn':
      audio.play('bossRoar');
      banner(e.name, 'bad', 0.4);
      break;
    case 'bossPhase':
      audio.setBgmRate(e.rage ? BGM_RAGE_RATE : 1);
      if (e.rage) {
        banner('狂暴！', 'bad', 0.36);
        audio.play('bossWarning');
      }
      break;
    case 'bossWindup':
      audio.play(e.kind === 'charge' ? 'bossCharge' : 'bossWarning', { volume: 0.85 });
      break;
    case 'pressureWindup':
      audio.play('bossWarning', { volume: 0.7 });
      break;
    case 'pressure': {
      if (e.skill === 'SK-SAP') {
        audio.play('gateBad', { rate: 0.85, exact: true });
        view?.sapPulse();
      } else {
        audio.play('iceShatter', { rate: 0.9, exact: true });
      }
      const rect = app.getBoundingClientRect();
      overlay.pressureBanner(e.text, rect.width / 2, rect.height * 0.42);
      break;
    }
    case 'bossInterrupt':
      audio.play('bossStun');
      banner('技能打断！', 'good', 0.4);
      break;
    case 'bossStun':
      audio.play('bossStun');
      banner('眩晕破绽！', 'good', 0.4);
      break;
    case 'bossKill':
      audio.setBgmRate(1);
      audio.play('explosionL');
      view?.addTrauma(BOSS_KILL_TRAUMA);
      haptics.trigger('bossKill');
      view?.burst('gold', 0, 2, -8, 18);
      banner('Boss 击破！', 'good', 0.5);
      break;
    case 'repair':
      banner(`城墙 +${Math.round(e.amount)}`, 'good', 0.6);
      audio.play('gateGood');
      break;
    case 'levelUp':
    case 'hitStop':
    case 'end':
      break;
  }
}

function refreshMenu(): void {
  if (game && data) {
    overlay.setMenu(data, game.save, game.level);
  }
}

function bindGame(g: Game): void {
  g.on((event) => {
    switch (event.type) {
      case 'screen':
        if (event.to === 'paused' || event.to === 'upgrade' || event.to === 'result' || event.to === 'menu') {
          haptics.stop();
        }
        overlay.showScreen(event.to);
        if (event.to === 'playing' && event.from === 'menu' && g.mode === 'infinite') {
          perf.reset();
        }
        if (event.to === 'playing' && (event.from === 'menu' || event.from === 'result')) {
          overlay.resetHud();
          fx.clear();
          view?.clearTransient();
          audio.startBgm();
          requestAnimationFrame(measureXpTarget);
        }
        if (event.to !== 'playing') {
          aim.cancel();
        }
        if (event.to === 'menu') {
          audio.stopBgm();
          fx.clear();
          refreshMenu();
        } else if (event.to === 'result') {
          audio.stopBgm();
          audio.setBgmRate(1);
          fx.clear();
          view?.clearTransient();
        }
        break;
      case 'run':
        onRunEvent(event.event);
        break;
      case 'offer':
        haptics.stop();
        overlay.showOffer(event.offer);
        audio.play('levelUp');
        break;
      case 'picked':
        audio.play('cardPick');
        break;
      case 'result':
        overlay.showResult(event.result, g.level, g.save.infiniteBest);
        audio.play(event.result.summary.outcome === 'win' ? 'win' : 'lose');
        if (event.result.reward.coins > 0) {
          audio.play('coinTally');
        }
        break;
      case 'level':
        refreshMenu();
        break;
      case 'save':
        store.save(event.save);
        audio.setMuted(event.save.settings.muted);
        overlay.setMuted(event.save.settings.muted);
        overlay.setShake(event.save.settings.shake);
        overlay.setHaptics(event.save.settings.haptics);
        haptics.enabled = event.save.settings.haptics;
        if (!event.save.settings.haptics) {
          haptics.stop();
        }
        if (view) {
          view.shake.enabled = event.save.settings.shake;
          if (!event.save.settings.shake) {
            view.shake.reset();
          }
        }
        if (g.screen === 'menu') {
          refreshMenu();
        }
        break;
    }
  });
}

document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());

let last = performance.now();
let drilled = false;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    haptics.stop();
    game?.pause();
    aim.cancel();
  } else {
    game?.resume();
    last = performance.now();
  }
});
window.addEventListener('blur', () => {
  haptics.stop();
});

const created = createRenderer(canvas);
if (created.ok) {
  const renderer = new GameRenderer(created.renderer);
  renderer.shake.enabled = initialSave.settings.shake;
  view = renderer;
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    contextLost = true;
  });
  canvas.addEventListener('webglcontextrestored', () => {
    contextLost = false;
  });
  void renderer.load(BASE);
} else {
  console.warn(`[zombie-blaster] WebGL unavailable (${created.reason}); UI only.`);
  canvas.hidden = true;
  overlay.showWebGLFallback();
}

const resize = (): void => {
  const rect = app.getBoundingClientRect();
  view?.resize(rect.width, rect.height, window.devicePixelRatio);
  fx.resize(rect.width, rect.height, window.devicePixelRatio);
  measureXpTarget();
};
new ResizeObserver(resize).observe(app);
resize();

function livingGrunts(run: { enemies: readonly { state: string; spec: { boss: string; elite: boolean } }[] }): number {
  let n = 0;
  for (const e of run.enemies) {
    if (e.state === 'alive' && e.spec.boss === 'none' && !e.spec.elite) {
      n++;
    }
  }
  return n;
}

function skillSlots(g: Game): SkillSlot[] {
  const slots = g.run.loadout.length > 0 ? g.run.loadout : g.run.skills.map((s) => s.spec.id);
  return slots.map((id) => {
    if (!id) {
      return { id: '', name: '', element: 'physical', cooldown: 0, upgrades: 0, maxUpgrades: 0, empty: true };
    }
    const s = g.run.skills.find((skill) => skill.spec.id === id);
    if (!s) {
      return { id: '', name: '', element: 'physical', cooldown: 0, upgrades: 0, maxUpgrades: 0, empty: true };
    }
    const cd = s.spec.cooldown > 0 ? s.cooldownT / s.spec.cooldown : 0;
    return { id: s.spec.id, name: s.spec.name, element: s.spec.element, cooldown: cd, upgrades: s.upgrades.size, maxUpgrades: s.spec.upgrades.length };
  });
}

const bars: HpBar[] = [];

function holdReleased(): boolean {
  return (window as Window & { __ZB_RELEASE_HOLD__?: boolean }).__ZB_RELEASE_HOLD__ === true;
}

function frame(now: number): void {
  const real = Math.min(Math.max((now - last) / 1000, 0), 0.25);
  last = now;
  const g = game;
  if (!g) {
    requestAnimationFrame(frame);
    return;
  }
  const scale = g.timeScale;
  const strike = HOLD === 'bolt' && !holdReleased() && g.run.bolts.some((bolt) => bolt.t >= 0.18 && bolt.t <= 0.28);
  const held = (window as Window & { __ZB_HOLD__?: boolean }).__ZB_HOLD__ === true;
  if (!strike && !held) {
    let remaining = real * SPEED;
    // Creep while a bolt is charging so a long frame cannot skip the bright strike.
    if (HOLD === 'bolt' && !holdReleased() && g.run.bolts.some((bolt) => bolt.t < 0.18)) {
      remaining = Math.min(remaining, 0.02);
    }
    while (remaining > 1e-6) {
      const step = Math.min(remaining, MAX_STEP);
      g.update(step);
      remaining -= step;
    }
  }
  if (DRILL === 'iron' || DRILL === 'mutant') {
    const boss = g.run.boss();
    if (boss && boss.spec.boss === DRILL) {
      const gate = DRILL === 'iron' ? 0.49 : 0.64;
      if (!drilled) {
        boss.hp = Math.min(boss.hp, boss.maxHp * gate);
        drilled = true;
      } else if (boss.bossPhase >= 2 && boss.vulnerableT <= 0 && boss.hp < boss.maxHp * 0.4) {
        boss.hp = boss.maxHp * 0.4;
      }
    }
  }
  const run = g.run;
  const inRun = g.screen !== 'menu';
  bars.length = 0;
  if (inRun) {
    const elite = run.enemies.find((e) => e.state === 'alive' && e.spec.elite);
    overlay.setHud({
      wave: run.wavesStarted,
      waveCount: run.waveCount,
      xpLevel: run.levelUps + 1,
      gunLevel: run.gunLevel,
      xpRatio: run.xp / run.xpToNext,
      progress: run.progress,
      elite: elite ? elite.hp / elite.maxHp : null,
      wallHp: run.wallHp,
      wallMax: run.wallMax,
      skills: skillSlots(g),
      infinite: g.mode === 'infinite',
      round: run.round,
      preview: run.infinitePreview,
      sapTotal: run.sapTotal,
    });
    if (view) {
      for (const e of run.enemies) {
        if (e.state === 'alive' && e.spec.elite) {
          const p = view.projectEnemyHead(e.spec.model, e.spec.scale, e.x, e.z);
          bars.push({ x: p.x, y: p.y - 6, ratio: e.hp / e.maxHp });
        }
      }
    }
  }
  if (LINEUP === 'v05' && g.screen === 'playing' && !linedUp) {
    linedUp = true;
    const row = ['walker', 'runner', 'spitter', 'armored', 'flyer', 'bomber', 'ice', 'flame'] as const;
    row.forEach((id, i) => {
      g.run.spawnEnemy(id, { x: -3.15 + i * 0.9, z: -8 });
    });
    if (Number.isFinite(LINEUP_GUN) && LINEUP_GUN > 0) {
      g.run.affixLevels.power = Math.min(8, Math.floor(LINEUP_GUN));
    }
  }
  if (view && !contextLost && data) {
    view.frame({
      screen: g.screen,
      run: inRun ? run : null,
      theme: g.level.theme,
      levelIndex: g.level.levelIndex,
      time: now / 1000,
      dt: g.hidden ? 0 : real,
      simDt: g.hidden ? 0 : real * SPEED * scale,
    });
  }
  if (g.mode === 'infinite' && g.screen !== 'menu' && g.screen !== 'result' && !g.hidden) {
    const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
    const heap = typeof memory?.usedJSHeapSize === 'number' ? memory.usedJSHeapSize : null;
    const marks = perf.note(real, {
      drawCalls: view?.drawCalls ?? 0,
      round: run.round,
      grunts: livingGrunts(run),
      heap,
      enemyPool: run.enemyCensus,
      bulletPool: run.bulletCensus,
    });
    for (const mark of marks) {
      console.info('[zb-session] [zombie-blaster] infinite perf', mark);
    }
  }
  fx.frame(g.hidden ? 0 : real, xpTarget, bars);
  requestAnimationFrame(frame);
}

exposeDebug(() => {
  const g = game;
  const run = g?.run;
  return {
    screen: g?.screen ?? 'menu',
    level: g?.level.levelIndex ?? 1,
    time: run?.time ?? 0,
    wallHp: run?.wallHp ?? 0,
    wallMax: run?.wallMax ?? 0,
    shockwaveFired: run?.shockwaveFired ?? false,
    aimMode: run?.aimMode ?? 'auto',
    aimAngle: run?.aimAngle ?? 0,
    enemiesAlive: run?.enemiesAlive ?? 0,
    spawned: run?.spawned ?? 0,
    kills: run?.kills ?? 0,
    shotsFired: run?.shotsFired ?? 0,
    wave: run?.wavesStarted ?? 0,
    waveCount: run?.waveCount ?? 0,
    xp: run?.xp ?? 0,
    xpToNext: run?.xpToNext ?? 0,
    levelUps: run?.levelUps ?? 0,
    gunLevel: run?.gunLevel ?? 0,
    upgradesOffered: g?.upgradesOffered ?? 0,
    offer: g?.offer?.cards.map((c) => c.id) ?? [],
    offerSource: g?.offer?.source ?? null,
    skills: run?.skills.map((s) => s.spec.id) ?? [],
    affixes: run ? Object.entries(run.affixLevels).flatMap(([id, lv]) => (lv > 0 ? [`${id}:${lv}`] : [])) : [],
    timeScale: g?.timeScale ?? 0,
    hitStopping: g?.hitStopping ?? false,
    result: g?.outcome ?? null,
    stars: g?.result?.reward.stars ?? 0,
    coins: g?.save.coins ?? 0,
    blueprints: g?.save.blueprints ?? 0,
    unlocked: g?.save.unlocked ?? 1,
    paused: g?.hidden ?? false,
    audioUnlocked: audio.unlocked,
    audioState: audio.state,
    sfxLoaded: audio.loaded,
    bgmLoaded: audio.bgmLoaded,
    bgmPlaying: audio.bgmPlaying,
    bgmRate: audio.bgmPlaybackRate,
    muted: audio.muted,
    shake: view?.shake.enabled ?? false,
    trauma: view?.shake.trauma ?? 0,
    damageNumbers: fx.numbers.active,
    particles: view?.particleCount ?? 0,
    drawCalls: view?.drawCalls ?? 0,
    rendererReady: view !== null && !contextLost && game !== null,
    glbLoaded: view?.glbLoaded ?? false,
    wallGlbLoaded: view?.wallGlbLoaded ?? false,
    dataReady: game !== null,
    bossPhase: run?.boss()?.bossPhase ?? 0,
    bossWindup: run?.boss()?.windup ? Math.max(0, (run.boss()?.windup?.duration ?? 0) - (run.boss()?.windup?.t ?? 0)) : 0,
    bossWindupKind: run?.boss()?.windup?.kind ?? '',
    bossVulnerable: (run?.boss()?.vulnerableT ?? 0) > 0,
    bossRage: (run?.boss()?.bossPhase ?? 0) >= 2,
    airAlive: run?.enemies.filter((e) => e.state === 'alive' && e.spec.category === 'air').length ?? 0,
    bombersAlive: run?.enemies.filter((e) => e.state === 'alive' && e.spec.role === 'bomber').length ?? 0,
    rams: run?.projectiles.filter((p) => p.alive && p.kind === 'ram').length ?? 0,
    bolts: run?.bolts.length ?? 0,
    boltAge: run && run.bolts.length > 0 ? run.bolts.reduce((max, bolt) => Math.max(max, bolt.t), 0) : -1,
    zones: run?.zones.length ?? 0,
    mode: g?.mode ?? 'campaign',
    round: run?.round ?? 0,
    roundsCompleted: run?.roundsCompleted ?? 0,
    queue: run?.queueLength ?? 0,
    grunts: run ? livingGrunts(run) : 0,
    bossModules: run?.bossModuleList.join(',') ?? '',
    bossBody: run?.bossBodyId ?? '',
    perfHeap: perf.markLog.at(-1)?.heap ?? null,
    infiniteBest: g?.save.infiniteBest ?? 0,
    perfAvgFps: perf.avgFps,
    perfLowFps: perf.low1Fps,
    perfPeakDraw: perf.peakDrawCalls,
    perfTemperatureC: null,
    perfBatteryPercent: null,
    enemyPoolLive: run?.enemyCensus.live ?? 0,
    enemyPoolFree: run?.enemyCensus.free ?? 0,
    enemyPoolAllocated: run?.enemyCensus.allocated ?? 0,
    enemyPoolOff: run?.enemyCensus.offPool ?? 0,
    bulletPoolLive: run?.bulletCensus.live ?? 0,
    bulletPoolFree: run?.bulletCensus.free ?? 0,
    bulletPoolAllocated: run?.bulletCensus.allocated ?? 0,
    bulletPoolOff: run?.bulletCensus.offPool ?? 0,
  };
});

async function boot(): Promise<void> {
  try {
    data = await fetchGameData(BASE);
  } catch (err) {
    console.error('[zombie-blaster] game data failed to load:', err);
    overlay.showWebGLFallback();
    return;
  }
  const g = new Game(data, { save: initialSave, seed: Math.floor(Math.random() * 2 ** 31), grants: GRANTS });
  bindGame(g);
  overlay.buildLevels(data.chapter);
  game = g;
  refreshMenu();
  overlay.showScreen(g.screen);
  if (menuSettings) {
    overlay.setSettings('menu');
  }
}

requestAnimationFrame(frame);
void boot();
