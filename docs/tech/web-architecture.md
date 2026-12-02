# Web 技术架构（Three.js + TypeScript + Vite）

> v0.3，2026-12。阶段一（PR1）：玩法从"跑酷小队"切到《向僵尸开炮》式**底部固定防线**肉鸽射击（Plan 2）。玩法规则以 `docs/design/` 为准，美术规范以 [`docs/art/web-defense-art-spec.md`](../art/web-defense-art-spec.md) 为准，验收以 [`docs/qa/web-m1-test-plan.md`](../qa/web-m1-test-plan.md) 为准；本文只写"怎么实现"。Godot 旧工程保留在分支 `archive/godot-v0.1.2`。

## 1. 技术栈

| 层 | 选型 | 说明 |
| --- | --- | --- |
| 渲染 | **Three.js**（`WebGLRenderer`，WebGL2） | 只用内置材质（`MeshLambertMaterial` / `MeshBasicMaterial` / 叠加发光 `MeshBasicMaterial`），不写自定义 shader |
| 语言 | **TypeScript**，`strict: true` | 另开 `noUncheckedIndexedAccess`、`exactOptionalPropertyTypes`、`verbatimModuleSyntax` |
| 构建 | **Vite** | `base: './'`，同一份 `dist/` 能放在 GitHub Pages 子路径 `/zombie-blaster/`，也能本地根路径预览 |
| 单测 | **Vitest** | `src/core/` 纯逻辑与数据、`src/render/` 里不依赖 WebGL 的纯函数、资源检查；Node 环境 |
| 端到端 | **Playwright** | Chromium + SwiftShader，390×844 竖屏、触屏 |
| 部署 | **GitHub Pages**（Actions 部署） | 合入 `master` 自动发布 |

## 2. 目录结构

```
index.html              竖屏外壳 + 菜单/HUD/弹窗的静态 DOM（JS 加载前就能显示）
src/
  main.ts               组装：数据加载 → Game + GameRenderer + FxCanvas + Overlay + AimInput + 音频 + 主循环
  debug.ts              window.__ZB_DEBUG__（只读，给 Playwright 用）
  style.css             移动端布局、九宫格按钮、字体、HUD/弹窗/结算
  core/                 纯 TypeScript，零 three.js、零 DOM
    game.ts             状态机 menu | playing | upgrade | paused | result；时钟缓降、精英顿帧、升级队列、结算写存档
    sim.ts              一局防线模拟（Run）：刷怪、推进、攻墙、自动/手动瞄准、射击、子弹、命中、元素、经验、冲击波、胜负
    entities.ts         Enemy / Projectile / Zone / Spit 数据结构
    cards.ts            三选一抽卡（技能、技能进阶、词条、精英轮盘）
    affixes.ts          词条表（齐射、连发、穿甲、次级分裂弹、子弹爆炸、急冻子弹、电磁子弹）与前置门槛
    skills/             主动技能：types.ts（SkillImpl / SkillHost 接口）、registry.ts、thermobaric / dry-ice / emp
    config.ts           combat.json：防线、枪械、经验曲线、技能栏、轮盘、奖励、军械库
    enemies.ts / level.ts / data.ts  敌人表、关卡波次、章节与 GameData 汇总校验
    rewards.ts          星级（按防线剩余血量）与金币/图纸结算
    save.ts             存档 v2：严格校验、损坏兜底、v1 迁移、解锁、军械库、开局核心
    json.ts / rng.ts / math.ts  JSON 字段校验、种子随机数、clamp 等
  data/load.ts          运行时 fetch public/data/*.json（含章节里列出的关卡文件）后交给 core 校验
  render/               Three.js 与 2D Canvas，只读 core 的状态
    renderer.ts         创建 WebGLRenderer（失败不抛异常）
    game-renderer.ts    场景、主题（天空/雾/灯光）、相机机位、震屏、投影工具
    battlefield.ts      公路、路肩、护栏、标线、锥桶、水泥块（InstancedMesh，第 2 关为立交布局）
    wall-view.ts        prop_defense_wall.glb + 三态着色 + 受击闪红 + 烟柱；加载失败时程序化占位
    hero-view.ts        墙后炮手（士兵 + 步枪合并成一个几何体）、转向、后坐力、枪口位置
    enemy-view.ts       僵尸 InstancedMesh（walker / runner / brute）、假阴影、精英光环、冻结冰壳
    enemy-pose.ts       程序化姿态（走路颠簸、受击压扁、闪白、冻结、电击抖动、死亡后仰缩小），纯函数
    effects-view.ts     子弹/元素曳光、枪口闪光、温压火球/火圈、干冰冰锥/冰面、电磁雷柱/电弧、酸液、半环冲击波、准星
    particles.ts        共享方块粒子池（180）
    fx-canvas.ts        2D Canvas 叠层：伤害数字（≤ 30）、经验球、精英头顶血条
    shake.ts            创伤值震屏（上限 1，可关）
    batch.ts            InstancedMesh 批次封装、发光材质、圆片阴影贴图
    assets.ts           共享调色板材质、GLB 几何体缓存与合并
    palette.ts          美术规范色值
  audio/
    audio-engine.ts     Web Audio：首次手势解锁、后台暂停、BGM 循环、连杀升调、并发限制
    sfx-manifest.ts     42 个 MP3 → 音效分组
  storage/
    save-store.ts       localStorage 适配层（只搬字符串，异常全部吞掉）
  ui/
    overlay.ts          主菜单（选关、军械库、开局核心）、HUD、升级弹窗、设置/暂停、结算、飘字、WebGL 兜底提示
    aim-input.ts        Pointer Events 按住拖动瞄准
public/
  data/                 combat / enemies / affixes / skills / chapter / level_01 / level_02（JSON，运行时加载）
  assets/models/        *.glb（士兵、步枪、僵尸、精英、prop_defense_wall、prop_armored_car[PR2]）
  assets/textures/      palette.png（256×256 调色板）
  assets/audio/sfx/     42 个 MP3 音效
  assets/audio/bgm/     bgm_battle_loop.mp3（15 s 无缝循环）
  assets/ui/ fonts/     图标、九宫格、字体子集
tests/
  core/                 Vitest：防线与瞄准、经验与技能、进度与存档、状态机与平衡、数据校验、core 纯净性
  render/               Vitest：打击感纯逻辑（震屏、伤害数字、粒子池、姿态、墙体状态、冲击波、相机）
  assets/               Vitest：WOFF2 字形覆盖、音效与 BGM、页面外壳
  helpers/data.ts       从 public/data 组装 GameData、快速跑一局
  e2e/                  Playwright 完整流程
```

分层规则：

- `core` 只 import 自己目录（含 `skills/`）下的模块，不 import `three`、`render/`、`ui/`、`audio/`、`storage/`，不碰 `window` / `document` / `localStorage` / `fetch` / 计时器。`tests/core/purity.test.ts` 递归扫源码强制这一点。
- JSON 数据由 `src/data/load.ts` 在浏览器里 `fetch`，再交给 `core/data.ts` 的 `parseGameData` 严格校验；Vitest 用 `tests/helpers/data.ts` 从磁盘读同一批文件。数据改错会在启动时报出具体字段路径。
- `render` 每帧只读 `core` 的快照（`FrameState`），不改游戏状态。
- `ui` 只调 `Game` 的公开方法（`start()` / `aimAt()` / `releaseAim()` / `pickUpgrade()` / `openPause()` …），通过 `game.on()` 订阅事件。
- 构建产物里打包的 JS/CSS 放 `dist/static/`，three.js 单独一个 chunk。

## 3. 移动端竖屏布局

- `html, body` 高度 `100dvh`，`overflow: hidden`、`overscroll-behavior: none`、**`touch-action: none`、`user-select: none`** / `-webkit-user-select: none`、`-webkit-touch-callout: none`，`body` 再 `position: fixed`：拖动瞄准不会滚动页面、下拉刷新或长按选字。按钮单独设 `touch-action: manipulation`。
- viewport：`width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover`；拦掉 iOS `gesturestart` 和 `contextmenu`。
- 安全区：UI padding 用 `env(safe-area-inset-*)` 加固定边距。
- 竖屏列：高度 `100dvh`，宽度 `min(100vw, 100dvh × 9/16)`；桌面得到居中 9:16 竖列。UI 字号用 `cqi` 跟随竖列宽度。
- 画布尺寸由 `ResizeObserver` 驱动，`devicePixelRatio` 上限 2；2D 特效画布（`fx-canvas`）与 WebGL 画布同尺寸叠放、`pointer-events: none`。

## 4. 相机与场景（美术规范 §1–§2）

| 机位 | 位置 | 看向 | 水平 FOV |
| --- | --- | --- | --- |
| 战斗 `PLAY_RIG` | (0, 15.8, 10.2) | (0, 0.3, −8.2) | 36° |
| 菜单 `MENU_RIG` | (0, 5.4, 7.6) | (0, 0.9, −0.5) | 32° |

- 相机保持**水平 FOV** 不变，竖直 FOV 按宽高比反算（`verticalFov`），瘦长手机多看到纵深、路宽不变。进出关卡时两套机位平滑插值。
- 战斗机位俯角约 40°（由美术规范给出的位置和看向点决定：atan(15.5 / 18.4)）。Issue #45 里提到的 34–38° 与美术规范冲突，按美术规范实现。
- 雾 38–105 m；天空是一张竖向渐变 `CanvasTexture`。第 1 关「城郊公路」与第 2 关「废弃立交」各有一套天空、雾、半球光/方向光颜色和路面配色（`level_0N.json` 的 `theme`），第 2 关额外切换立交布局（更窄路面 + 两侧高架护栏）。
- 坐标：防线在 **Z = 0**，僵尸从 Z ≈ −22 走向防线，Z 越大越靠近墙；炮手站在墙后 (0, 0.6)。

## 5. 防线与输入（AC-DL）

- **防线**：1000 HP（军械库可加），僵尸到达各自的停步线后按攻击间隔扣血；血量 ≤ 0 时 1 秒内进入失败结算，多怪同帧撞墙只结算一次。血量首次 ≤ 50% 时自动释放一次「防线冲击波」：场上所有存活僵尸受到 4 倍枪伤、击退并麻痹 1.2 s，清掉飞行中的酸液，50 ms 顿帧；整局只触发一次。
- **自动瞄准**：默认锁定 Z 最大（离墙最近）的存活僵尸，枪口按限速转向。
- **按住拖动集火**：`AimInput` 用 Pointer Events（`pointerdown` 时 `setPointerCapture`，只跟踪第一根手指），按下的那一刻就把屏幕点投到地面（`GameRenderer.groundAt`）并调用 `Game.aimAt(x, z)`，枪口立即转向并开火，地面显示准星环 + 虚线瞄准线；松手 `releaseAim()` 回到自动瞄准。点在按钮上的按下不算瞄准；只有 `playing` 状态接受输入。
- 首次拖动后隐藏「按住拖动集火」提示。

## 6. 经验、升级与技能（AC-SK）

- 每只僵尸掉经验，第 k 级需要 **8 + 6(k − 1)**。第 1 关首波 0 s 开刷，首次升级在 10 s 内（平衡测试里约 6–7 s）。
- 攒满后游戏时钟在 **0.15 s** 内缓降到 0，弹出三选一；卡片互不重复、不出满级项。技能栏上限 **4**，满了以后只出已有技能的进阶和词条。同帧多个升级/轮盘排队依次弹出。
- **词条**：齐射、连发、穿甲、次级分裂弹为基础词条；子弹爆炸 / 急冻子弹 / 电磁子弹分别要求先拥有温压弹 / 干冰弹 / 电磁穿刺。
- **技能注册表**（`core/skills/registry.ts`）：每个主动技能是一个实现 `SkillImpl` 的模块（参数清单、进阶清单、冷却、`cast(host, state)`），通过 `SkillHost` 接口调用模拟（找目标、发射、爆炸、连锁、地面区域）。`skills.json` 解析时会逐项核对参数和进阶是否与实现匹配。PR2 加装甲车 / 燃油弹 / 旋风加农只需新增模块、注册一行、`skills.json` 一条。
- 阶段一三个技能：温压弹（火球 + 爆炸，进阶「烈焰火圈」与扩大半径）、干冰弹（冰锥 + 冰冻/减速冰面）、电磁穿刺（雷柱 + 连锁电弧、麻痹）。
- **精英轮盘**：击杀精英后弹出 1–3 次连续选卡（概率见 `combat.json`）。

## 7. 打击感（AC-FX，美术规范 §3–§6）

| 项 | 实现 |
| --- | --- |
| 防线三态 | `wallState`：> 50% 完好（原色）、25–50% 受损（灰红 `#D8CCC8` + 烟柱）、≤ 25% 危急（2.5 Hz 红色脉动 + 屏幕边缘暗红呼吸）；受击 100 ms 闪红、防线血条抖动 |
| 冲击波 | 半环 `RingGeometry`，0.35 s 从 1 m 扩到 18 m 后 0.3 s 淡出 |
| 枪口闪光 | `InstancedMesh` 发光四面片，45 ms |
| 元素曳光 | 普通 `#FFE66D`、火 `#FF6B35`、冰 `#4CC9F0`、电 `#8A7CFF`（`instanceColor`） |
| 受击 | 60 ms 闪白（`instanceColor` 超过 1）、击退速度衰减、80 ms 压扁回弹；全部写实例数据，**运行时不新建材质**（有单测比对材质集合） |
| 粒子 | 一个 180 粒方块 `InstancedMesh` 池，满了回收最老的 |
| 伤害数字 | 2D Canvas，最多 30 个，回收最老的；白 / 暴击金 `#FFD166` 放大 / 元素色 / 墙受击红 `#FF4D4F` |
| 震屏 | 创伤值累加封顶 1，偏移 ∝ trauma²，1.8/s 衰减；设置里可关 |
| 顿帧 | 命中精英 60 ms 只停模拟时钟，UI、震屏、动画照常 |

一帧 draw call：菜单约 16；战斗随场上特效种类变化（E2E 断言 < 60，`__ZB_DEBUG__.drawCalls`）。

## 8. 音频

浏览器不允许在手势前出声。`AudioEngine`：

1. 页面加载时**不创建** `AudioContext`；解锁前 `play()` 静默返回。
2. 第一次 `pointerdown` / `touchend` / `keydown` / `click`（捕获阶段）创建并 `resume()`，播放静音 buffer，然后并行下载解码 42 个 SFX + 1 个 BGM。单个文件失败只打一条 `console.warn`（SFX 一条、BGM 一条）。
3. **BGM**：`bgm_battle_loop.mp3` 以 `loop = true` 播放，独立增益 **0.35** 接在主音量之下，所以静音按钮同时静音 BGM；进入关卡开始、离开关卡停止；`setBgmRate(1.08)` 预留给 PR2 Boss 狂暴阶段。BGM 加载失败不影响游戏。
4. 页面切到后台（`visibilitychange`）：游戏暂停（`Game.pause()`）、主音量归零并 `suspend()`；回来时恢复。
5. 静音按钮切换主音量并写进存档。
6. 每类音效有并发上限和最短间隔；命中类随机 ±5% 变调。连杀每 **8** 只升 1 个半音（上限 12），1.8 s 没有击杀归零。事件与音效对应见美术规范 §6.2（开火、命中肉/金属、冰裂、击杀、三档爆炸、防线受击、冲击波、升级、选卡、精英出场/砸地、胜负、金币）。

## 9. 关卡、进度与存档（AC-RW）

- `chapter.json` 列出第一章 6 关；阶段一只发布 `level_01.json`（城郊公路，220 只普通 + 1 精英）和 `level_02.json`（废弃立交，含奔跑者和吐酸者）。主菜单选关：1–2 关可玩（第 2 关通关第 1 关后解锁），3–6 关显示「即将开放」。
- 波次表：每波 `at`（秒）+ 若干组 `{enemy, count, delay, over}`，`over` 秒内均匀刷出；全部刷完且全部死亡即胜利。
- **星级**：★1 通关、★2 防线剩余 ≥ 50%、★3 ≥ 85%。
- **奖励**：胜利 = 基础金币 × 星级倍率，首通额外 +100% 金币和图纸；失败 = 基础 × 35% × 波次进度，外加 1–2 张图纸。
- **存档**（键 `zombie-blaster.save`，`version: 2`）：金币、图纸、已解锁关卡、选中关卡、每关通关与最佳星级、军械库（枪械 / 防线 / 暴击）、开局核心、静音与震屏设置。任何字段不合法就整体回退为默认存档并写回干净的一份；v1（跑酷版）存档保留金币和静音设置。

## 10. WebGL 兜底

- 先 `WebGL.isWebGL2Available()`，再在 `try/catch` 里创建 `WebGLRenderer`；失败时隐藏画布、显示提示，菜单和 HUD 照常可用（`rendererReady = false`）。
- GLB 加载失败时保留程序化占位（防线是按 GLB 外形拼的方块），只打一条 `console.warn`（`glbLoaded` / `wallGlbLoaded = false`）。
- 监听 `webglcontextlost` 并 `preventDefault()`，丢失期间暂停绘制。

## 11. 调试接口

`window.__ZB_DEBUG__` 是冻结的只读对象（全部 getter）。主要字段：

| 字段 | 含义 |
| --- | --- |
| `screen` / `level` / `time` / `paused` | 当前界面、关卡序号、本局游戏时间、是否因后台暂停 |
| `wallHp` / `wallMax` / `shockwaveFired` | 防线血量、上限、冲击波是否已触发 |
| `aimMode` / `aimAngle` | `'auto'` / `'manual'`，枪口朝向（弧度，0 = 正前方） |
| `spawned` / `enemiesAlive` / `kills` / `shotsFired` / `wave` / `waveCount` | 刷怪、存活、击杀、开火、波次 |
| `xp` / `xpToNext` / `levelUps` / `upgradesOffered` / `offer` / `offerSource` | 经验与选卡 |
| `skills` / `affixes` / `timeScale` / `hitStopping` | 已有技能、词条等级、时钟倍率、是否在顿帧 |
| `result` / `stars` / `coins` / `blueprints` / `unlocked` | 结算与存档 |
| `audioUnlocked` / `audioState` / `sfxLoaded` / `bgmLoaded` / `bgmPlaying` / `bgmRate` / `muted` | 音频 |
| `shake` / `trauma` / `damageNumbers` / `particles` / `drawCalls` | 打击感与渲染计数 |
| `rendererReady` / `glbLoaded` / `wallGlbLoaded` / `dataReady` | 启动状态 |

URL 参数 `?speed=N`（1–8）让游戏时钟加速，只用于自动化和排查。

## 12. 主循环

- `requestAnimationFrame` 每帧最多推进 0.25 s 真实时间（× `speed`），按 `MAX_STEP = 0.1` 切给 `Game.update`；`Run` 内部再拆成 1/60 s 固定子步，同一种子结果一致。
- `Game` 在模拟时钟上叠加两层：升级前的 0.15 s 缓降、命中精英的 60 ms 顿帧（只影响模拟，不影响 UI 与震屏）。
- 每帧顺序：输入 → `Game.update` → 消费 `Run` 事件（音效、粒子、伤害数字、飘字、震屏）→ HUD → `GameRenderer.frame` → `FxCanvas.frame`。

## 13. 测试

| 命令 | 内容 |
| --- | --- |
| `npm run typecheck` | `tsc --noEmit`，覆盖 `src/`、`tests/` 和配置文件 |
| `npm test` | Vitest：AC-DL-01~03（防线、冲击波、瞄准）、AC-SK-01~05（经验曲线、时钟缓降、三选一、技能栏上限、词条门槛、三技能进阶、注册表扩展、精英轮盘）、AC-FX-01~04 纯逻辑、AC-RW-01~04（星级、失败奖励、解锁、存档）、关卡 JSON 校验、状态机与第 1 关可通关平衡、`core` 纯净性、字形覆盖、音效与 BGM |
| `npm run build` | 类型检查 + Vite 打包 |
| `npm run test:e2e` | Playwright：先构建，再用 `vite preview --base /zombie-blaster/` 模拟 Pages 子路径 |

Playwright（`tests/e2e/smoke.spec.ts`，390×844）：

- 任何 `console.error`、`pageerror`、带 WebGL/GL 字样的警告、请求失败或 HTTP ≥ 400 都判失败。
- **AC-WEB-01~04 主流程**（真实速度）：主菜单（选关状态、音频未解锁、触摸不滚动）→ `menu.png` → 「开战」进入第 1 关，2 s 内刷怪并开火、音频解锁、BGM 播放 → 按住拖动：`aimMode` 变 `manual`、枪口跟手 → `combat-action.png` → 松手回到自动 → 10 s 内首次升级，3 张不同的卡、时钟冻结 → `upgrade-modal.png` → 选卡 → 后台暂停与恢复 → 一路选卡直到结算 → `results.png`，存档写入 → 再来一次 → 暂停退出 → 刷新后金币、星级、解锁的第 2 关和静音设置都还在。
- 另有：第 2 关 4 倍速实跑、损坏存档兜底、禁用 WebGL 兜底、桌面 9:16 布局、调试对象只读。
- 截图默认写到 `test-results/screenshots/`，可用环境变量 `ZB_SHOTS_DIR` 改目录；CI 作为 artifact 上传。

## 14. CI 与 GitHub Pages 发布

- `.github/workflows/ci.yml`：PR 和推送 `master` 时运行：`npm ci` → `npm run typecheck` → `npm test` → `npm run build` → `npx playwright install --with-deps chromium` → `npm run test:e2e`。
- `.github/workflows/deploy-pages.yml`：推送 `master` 或手动触发时构建并发布到 `https://sylsaint.github.io/zombie-blaster/`。
- `base: './'`，所有资源（JS、CSS、JSON、字体、GLB、音频）都走相对路径。

## 15. 本地开发

```bash
npm ci
npm run dev          # http://localhost:5173 ，同一局域网的手机可直接访问
npm run build && npm run preview
npx playwright install chromium   # 第一次跑 e2e 前
npm run test:e2e
```
