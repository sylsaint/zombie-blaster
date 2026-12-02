# Web 技术架构（Three.js + TypeScript + Vite）

> v0.2，2026-12。项目从 Godot 4 切到浏览器方案，旧工程完整保留在分支 `archive/godot-v0.1.2`。玩法规则以 `docs/design/` 为准，美术规范以 `docs/art/` 为准；本文只写"怎么实现"。

## 1. 技术栈

| 层 | 选型 | 说明 |
| --- | --- | --- |
| 渲染 | **Three.js**（`WebGLRenderer`，WebGL2） | 只用内置材质（`MeshLambertMaterial` / `MeshBasicMaterial`），不写自定义 shader |
| 语言 | **TypeScript**，`strict: true` | 另开 `noUncheckedIndexedAccess`、`exactOptionalPropertyTypes` |
| 构建 | **Vite** | `base: './'`，同一份 `dist/` 能放在 GitHub Pages 子路径 `/zombie-blaster/`，也能本地根路径预览 |
| 单测 | **Vitest** | 只测 `src/core/` 纯逻辑和数据，Node 环境，不起浏览器 |
| 端到端 | **Playwright** | Chromium + SwiftShader，390×844 竖屏、触屏 |
| 部署 | **GitHub Pages**（Actions 部署） | 合入 `master` 自动发布 |

为什么换：v0.1.1 在小米 15 Pro（Adreno 830）上启动闪退，根因是人群 shader 在顶点阶段采样 VAT 浮点贴图（见 [`android-v011-launch-crash-rca.md`](android-v011-launch-crash-rca.md)）。浏览器方案下 GPU 驱动差异由 ANGLE 和浏览器兜底，发布也只是一个静态站点，不需要签名、商店审核。

## 2. 目录结构

```
index.html              竖屏外壳 + 菜单/HUD 的静态 DOM（JS 加载前就能显示）
src/
  main.ts               组装：Game + GameRenderer + Overlay + 输入 + 主循环
  debug.ts              window.__ZB_DEBUG__（只读，给 Playwright 用）
  style.css             移动端布局、九宫格按钮、字体
  core/                 纯 TypeScript，零 three.js、零 DOM
    game.ts             状态机 menu | playing | upgrade | result，升级前时钟减速，结算写存档
    sim.ts              一局的战斗模拟（Run）：推进、射击、子弹、命中、刷怪、门、精英、胜负
    gates.ts            门的数值规则与标签（+ − × ÷、武器 +1、射速）
    upgrades.ts         升级经验公式、三选一抽卡
    rewards.ts          星级与金币/零件结算
    save.ts             存档格式：版本、严格校验、损坏兜底、局外攻击力升级
    squad.ts            阵型半径、护栏内缩、拖动映射、限速
    level.ts / levels.ts  关卡类型、校验加载器、打包 data/levels/*.json
    weapons.ts / enemies.ts / skills.ts  data/ 里武器、敌人、技能表的加载与校验
    rng.ts / json.ts / math.ts  种子随机数、JSON 字段校验、clamp
  render/               Three.js，只读 core 的状态
    renderer.ts         创建 WebGLRenderer（失败不抛异常）
    game-renderer.ts    场景、天空、灯光、雾、相机机位、震屏
    assets.ts           共享调色板贴图、GLB 几何体缓存与合并
    highway.ts          奶油色公路、青色护栏、虚线、路边物件（全部 InstancedMesh 循环滚动）
    gate-view.ts        3D 门框 + CanvasTexture 描边大字
    squad-view.ts       小队 InstancedMesh（5 档武器外观）+ 圆片假阴影 + 程序化走路
    enemy-view.ts       僵尸 / 精英 InstancedMesh，受击闪白、倒地缩小
    effects-view.ts     子弹、爆炸、精英砸地预警
    palette.ts          美术规范的调色板色值
  audio/
    audio-engine.ts     Web Audio：首次手势解锁、后台静音、每类音效限并发
    sfx-manifest.ts     42 个 MP3 → 音效分组
  storage/
    save-store.ts       localStorage 适配层（只搬字符串，异常全部吞掉）
  ui/                   HTML/CSS 叠层
    overlay.ts          主菜单、HUD、升级弹窗、结算页、飘字、静音按钮、WebGL 不可用提示
    drag-input.ts       Pointer Events 拖动
public/assets/          原样拷进 dist/assets/，运行时按相对路径加载
  models/               *.glb（士兵 a/b/c、僵尸、精英、Boss、武器）
  textures/             palette.png（256×256 调色板）
  audio/sfx/            42 个 MP3 音效（单声道 44.1 kHz）
  ui/icons/             128 px 图标
  ui/nine-patch/        Kenney UI Pack 九宫格（按钮、面板、进度条）
  ui/branding/          图标、1080×1920 启动图
  fonts/                ZCOOL 快乐体、思源黑体 SC 的 WOFF2（已按 charset.txt 子集化）
data/                   关卡、敌人、武器、技能、阶段表（JSON），被 src/core 直接 import
tests/
  core/                 Vitest 单测
  assets/               Vitest 资源检查（WOFF2 字形覆盖、音效清单、页面外壳）
  e2e/                  Playwright 完整流程
```

分层规则：

- `core` 只 import 自己目录下的模块和 `data/` 里的 JSON，不 import `three`、`render/`、`ui/`、`audio/`、`storage/`，不碰 `window` / `document` / `localStorage` / 计时器。`tests/core/purity.test.ts` 会扫源码强制这一点。
- `render` 每帧只读 `core` 的快照（`FrameState`），不改游戏状态。
- `ui` 只调 `Game` 的公开方法（`start()` / `retry()` / `backToMenu()` / `drag()` / `pickUpgrade()` …），通过 `game.on()` 订阅变化。
- 存档的序列化和校验在 `core/save.ts`（纯函数，可单测），`storage/save-store.ts` 只负责读写 localStorage。
- 构建产物里打包的 JS/CSS 放 `dist/static/`，和拷贝过来的 `dist/assets/` 分开；three.js 单独一个 chunk，游戏代码改了它的缓存仍然有效。

## 3. 移动端竖屏布局

- `html, body` 高度 `100dvh`，`overflow: hidden`、`overscroll-behavior: none`、`touch-action: none`、`user-select: none` / `-webkit-user-select: none`、`-webkit-touch-callout: none`，`body` 再 `position: fixed`。这样在 Chrome Android、小米 HyperOS 浏览器、iOS Safari 上拖动都不会滚动页面、不会下拉刷新、不会回弹，也不会长按选字。
- viewport：`width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover`；另外拦掉 iOS 的 `gesturestart`（双指缩放）和 `contextmenu`。
- 安全区：UI 层的 padding 用 `env(safe-area-inset-top/bottom/left/right)` 加固定边距，刘海和底部手势条不会挡住「返回」按钮和人数。
- 竖屏列：游戏区高度始终 `100dvh`，宽度 `min(100vw, 100dvh × 9/16)`。手机（比 9:16 更瘦长）全屏铺满；平板和桌面得到居中的 9:16 竖列，两侧是深色侧栏，不拉伸。UI 字号用容器查询单位 `cqi`，跟着竖列宽度缩放。
- 画布尺寸由 `ResizeObserver` 驱动；`devicePixelRatio` 上限 **2**（3x 屏也按 2x 渲染，像素量减少约 55%）。
- 相机保持**水平视角**不变，竖直 FOV 按宽高比反算（夹在 35°–80°）。更瘦长的手机只会多看到纵深，车道宽度不变，和 Godot 版 `keep_width` 的效果一致。

## 4. 输入：Pointer Events 拖动

- 一套 Pointer Events 同时处理触摸和鼠标（`drag-input.ts`），监听 `pointerdown / pointermove / pointerup / pointercancel / lostpointercapture`，按下时 `setPointerCapture`，手指拖出画面也不丢。
- 只跟踪第一根手指，其他手指忽略，直到它抬起。点在按钮上的按下不算拖动。
- 映射规则来自 `squad-and-gates.md`：**手指划过整个屏幕宽度 = 小队中心从一侧极限走到另一侧**，与机型宽高比无关（`applyDrag`）。拖动只改"目标 X"，小队中心以不超过 **14 米/秒** 追目标（`stepSquadX`），防止瞬移。
- 小队中心的可移动范围：`护栏内侧面 (3.75 − 0.175) − 阵型半径 − 单兵半径 0.35`。5 人时约 ±2.44 米；人数变多阵型变宽，范围自动收窄。
- 只有 `playing` 状态接受拖动，菜单上拖动不会移动小队。

## 5. 音频：首次触摸解锁

浏览器（尤其 iOS Safari、Chrome Android）不允许在用户手势前播放声音。`AudioEngine`（`src/audio/audio-engine.ts`）的策略：

1. 页面加载时**不创建** `AudioContext`，避免控制台出现自动播放警告；解锁前 `play()` 一律静默返回，不报错。
2. 第一次 `pointerdown` / `touchend` / `keydown` / `click`（捕获阶段）时创建 `AudioContext`、`resume()`，播放 1 个采样的静音 buffer 完成解锁，然后并行下载、解码全部 42 个 MP3。单个文件失败只打一条 `console.warn`。
3. 页面切到后台（`visibilitychange`）时主音量归零并 `suspend()`，回来时 `resume()`；同时游戏逻辑也暂停（`Game.pause()`）。
4. HUD 右上角静音按钮切换主音量，设置写进存档。
5. 每类音效有并发上限和最短间隔（枪声 4、命中 6、死亡 6、爆炸 3），每次播放随机 ±6% 变调、±2 dB 音量；连杀每 10 只僵尸死亡音升 1 个半音（最多 12）。

点「开始」本身就是一次手势，所以进入第 1 关时音频一定已解锁。

已接的音效：开火（按当前武器）、命中、僵尸死亡、好门 / 坏门、武器升级、升级弹窗 / 选卡、精英出场与砸地预警、损兵、胜利、失败。

## 6. 人群渲染与动画

目标：低端手机上一屏 40 个可见士兵 + 数百僵尸仍能稳定帧率，并且**不重蹈 VAT 闪退的覆辙**。

- **一类模型 = 一个 `InstancedMesh` = 一次 draw call。** 士兵把身体 GLB 和武器 GLB（已经摆在士兵坐标系里）合并成一个几何体，40 个士兵只有 1 次绘制。5 档武器（手枪 / 步枪 / 霰弹枪 / 加特林 / 火箭炮，对应士兵外观 a / b / b / c / c）在加载时预先合并好，过武器门时只给同一个 `InstancedMesh` 换几何体，draw call 不变。脚下圆片假阴影是另一个 `InstancedMesh`。
- **调色板贴图只有一张。** 所有 GLB 内嵌的都是同一张 `palette.png`，渲染时统一换成单独加载的 `assets/textures/palette.png`：`SRGBColorSpace`、`NearestFilter`（不做 mipmap）、`flipY = false`，材质 `MeshLambertMaterial` + `flatShading`，所有模型共用一个材质。
- **僵尸**：普通僵尸一个 `InstancedMesh`（容量 200），精英一个（容量 4），共用一个阴影 `InstancedMesh`。受击闪白用 `instanceColor` 写入大于 1 的颜色（0.08 秒），死亡先向后倒 0.22 秒再缩小消失。
- **子弹**：一个 `InstancedMesh` 的发光长方块（`MeshBasicMaterial`，不受雾影响），按子弹类型用 `instanceColor` 区分；爆炸是半透明二十面体，精英砸地预警是车道半边的红色地面片。
- **门**：立柱和横梁共用 `InstancedMesh`；每块门板单独一个网格，贴 `CanvasTexture`：半透明发光底色 + 白色大字 + 粗 `#1A1A1F` 描边，字宽约门宽 62%，远处也清楚。门板等字体加载完再重绘一次，穿过后被选中的门板弹一下淡出。
- 一帧 draw call 在 20 左右（`__ZB_DEBUG__.drawCalls`）。
- **动画全部在 CPU 上程序化生成**，每帧只更新实例矩阵：
  - 上下颠：`|sin(t·ω + φᵢ)| × 振幅`，每个士兵相位不同，避免齐步；
  - 左右摇：同相位的小角度 roll；
  - 前倾：推进时整体轻微前倾；
  - 转向倾斜：根据小队横向速度往拖动方向侧倾，跟手感更强；
  - 阴影随"跳起"缩小。
  - 菜单里士兵转身面向镜头、只做轻微呼吸摆动；进入第 1 关时转回面向前方开始行进。
- **明确不做**：自定义 VAT / 顶点纹理采样（vertex texture fetch）shader、浮点纹理、骨骼蒙皮、实时阴影、后处理。旧的 `*_vat.png/json` 没有迁移。
- 公路、护栏立柱、虚线、路边树和石头也是 `InstancedMesh`，按推进距离取模循环摆放；物件的大小和偏移按"世界行号"取随机种子，滚动时不会闪变。
- 灯光按美术规范：一盏不投影的暖白方向光（左后上方）+ 偏青的半球光；远处线性雾。材质全部是 `MeshLambertMaterial`，每像素开销低。
- 后续扩展时的预算沿用 [`architecture.md`](architecture.md)（Godot 时期，历史文档）里的面数和批次预算。

## 7. WebGL 兜底

- 启动时先用 `WebGL.isWebGL2Available()` 检查，再在 `try/catch` 里创建 `WebGLRenderer`。失败时不抛异常：隐藏画布、显示"当前设备无法启用 WebGL"提示，菜单和 HUD 仍然可以操作（`rendererReady = false`）。
- GLB 加载失败时保留几何体占位小兵（胶囊身体 + 方块头 + 枪），只打一条 `console.warn`，游戏照常运行（`glbLoaded = false`）。
- 监听 `webglcontextlost` 并 `preventDefault()`，上下文丢失期间暂停绘制，恢复后继续。

## 8. 调试接口

`window.__ZB_DEBUG__` 是冻结的只读对象（全部是 getter，不能赋值），字段：

| 字段 | 含义 |
| --- | --- |
| `screen` | `'menu'` / `'playing'` / `'upgrade'` / `'result'` |
| `level` | 当前关卡序号（1） |
| `distance` | 本局推进距离（米） |
| `squadX` | 小队中心 X（米） |
| `squadCount` | 当前人数 |
| `weaponId` | 当前武器（`pistol` … `rocket`） |
| `wornWeaponTier` | 士兵模型当前穿戴的武器档位（应始终等于 `weaponId` 的档位） |
| `enemiesAlive` | 场上存活的敌人数 |
| `kills` | 本局击杀数 |
| `gatesPassed` | 已经过的门组数 |
| `upgradesOffered` | 本局弹出过的升级弹窗次数 |
| `offer` | 当前弹窗里的技能 id，没有弹窗时为空数组 |
| `result` | `'win'` / `'fail'` / `null` |
| `stars` / `coins` | 本局星级、存档金币 |
| `paused` | 是否因切到后台而暂停 |
| `audioUnlocked` / `audioState` / `sfxLoaded` / `muted` | 音频是否已解锁、`AudioContext` 状态、已解码音效数、是否静音 |
| `drawCalls` | 上一帧的 draw call 数 |
| `rendererReady` | WebGL 渲染器已就绪且上下文未丢失 |
| `glbLoaded` | 士兵、僵尸 GLB 已加载并替换占位模型 |

只用于自动化测试和排查，不要在游戏代码里读它。

## 9. 测试

| 命令 | 内容 |
| --- | --- |
| `npm run typecheck` | `tsc --noEmit`，覆盖 `src/`、`tests/` 和配置文件 |
| `npm test` | Vitest：门的数值、武器表与射击公式、升级抽卡、118 只僵尸的完整一局、三选一暂停与选卡、胜负与结算、存档读写与损坏兜底、`core` 层纯净性、WOFF2 字形覆盖、音效清单与解锁规则、页面外壳 |
| `npm run build` | 类型检查 + Vite 打包到 `dist/` |
| `npm run test:e2e` | Playwright：先构建，再用 `vite preview --base /zombie-blaster/` 模拟 Pages 子路径 |

Playwright（`tests/e2e/smoke.spec.ts`）：

- 设备：Chromium，390×844，`deviceScaleFactor: 3`，`isMobile`、`hasTouch`；启动参数 `--use-angle=swiftshader --enable-unsafe-swiftshader`，无 GPU 的 CI 也有 WebGL2。
- 任何 `console.error`、`pageerror`、带 WebGL/GL 字样的警告、请求失败或 HTTP ≥ 400，测试即失败。
- 完整流程用 `./?speed=4`（游戏时钟 4 倍速）：主菜单检查、音频仍锁定 → `menu.png` → 点「开始」，音频解锁、42 个音效解码完 → 触摸拖到左侧吃武器门（断言武器和士兵外观一起升级）→ 鼠标拖到右侧 → 第二根手指拖动不能让小队瞬移 → 等到有击杀且场上有僵尸 → `combat.png` → 每次升级弹窗都断言 3 张卡、游戏冻结，然后选第一张（第一次存 `upgrade.png`）→ 结算页 `result.png`，存档金币 / 星级写进 localStorage → 「再来一次」从头开始 → 「返回」→ 切静音 → 刷新页面后金币、星级、静音设置都还在。
- 另有三条：localStorage 里是损坏数据时回退到新存档且无报错；WebGL 被禁用时菜单仍可用且显示兜底提示；调试对象只读并包含 M1 字段。
- 截图在 `test-results/screenshots/`，CI 上作为 artifact `playwright-screenshots` 上传。

## 10. CI 与 GitHub Pages 发布

- `.github/workflows/ci.yml`：PR 和推送 `master` 时运行，Node 22：`npm ci` → `npm run typecheck` → `npm test` → `npm run build` → `npx playwright install --with-deps chromium` → `npm run test:e2e`，上传截图（失败时额外上传报告和 trace）。
- `.github/workflows/deploy-pages.yml`：推送 `master` 或手动触发时，`configure-pages` → 构建 `dist/` → `upload-pages-artifact` → `deploy-pages`。权限 `contents: read, pages: write, id-token: write`，同一时间只发布一次。
- **首次启用**：仓库 Settings → Pages → Build and deployment → Source 选 **GitHub Actions**。之后访问 `https://sylsaint.github.io/zombie-blaster/`。
- 因为 `base: './'`，所有资源（JS、CSS、字体、GLB）都是相对路径；换仓库名或自定义域名不用改配置。

## 11. 本地开发

```bash
npm ci
npm run dev          # http://localhost:5173 ，同一局域网的手机可直接访问（server.host = true）
npm run build && npm run preview
npx playwright install chromium   # 第一次跑 e2e 前
npm run test:e2e
```

手机真机调试：电脑和手机连同一 Wi-Fi，`npm run dev` 打印的 Network 地址在手机浏览器打开；Chrome Android 用 `chrome://inspect` 远程调试。

## 12. 第 1 关战斗循环（`src/core/sim.ts`、`game.ts`）

数值全部来自 `docs/design/` 和 `data/` 的 JSON，代码里只有引擎层常量。

- **固定步长**：`Run.advance(dt)` 拆成 1/60 秒的子步。子弹每步最多走 0.5 米，命中用线段–圆求交，不会穿过僵尸。同一种子、不同帧长结果一致。主循环每帧最多推进 0.25 秒真实时间，再按 `MAX_STEP = 0.1` 切给 `Game.update`。
- **推进与门**：小队 4 米/秒前进；跨过门组的那一帧按小队中心 X 选门（中线算右侧），每组只触发一次。人数上限 150，满员时加人门显示「已满」；除法门至少留 1 人；武器满级后的武器门改为伤害 +20%。人数变成 0 立即失败。
- **射击**：单发伤害 = 武器伤害 × 人数^0.7 × (1 + 伤害加成)，射击间隔 = 武器间隔 / (1 + 射速加成)。霰弹枪 5 颗扇形弹丸，加特林小散布，火箭炮命中后范围爆炸。技能：分裂（命中后裂成 n+1 颗 50% 伤害的碎片）、穿透、连发、火力强化、射速、紧急增援（+5 人）。
- **僵尸**：按关卡表在小队前方 35 米成队出现（第 1 关 9 波共 118 只），近处会慢慢向小队横向靠拢；碰到小队就各死一个。跑到小队身后的算逃脱。
- **精英**：300 米处小队停下，精英从前方 22 米走来，贴身每 0.5 秒吃掉 2 人；每 4 秒砸地一次，提前 1 秒在小队所在的半边车道显示红色预警，砸中损失 20%（至少 3 人）并记一次"技能命中"。击杀精英即胜利。
- **升级**：第 k 次升级需要 10 + 8(k−1) 经验（每只僵尸 1 点）。攒够后游戏时钟在 0.15 秒内线性降到 0，弹出三选一；弹窗期间模拟完全停止，拖动无效。第一次弹窗必含一张清怪核心卡（分裂 / 穿透 / 连发），满级的卡不再出现。
- **结算**（`rewards.ts`）：★1 通关，★2 剩余人数 ≥ 20，★3 精英技能命中不超过 1 次，各自独立判定；金币 = 基础 × 星级倍率（1 / 1.2 / 1.5）+ 拾取金币；首通 5 零件；首次三星额外宝箱（2 倍基础金币 + 5 零件）；失败按进度给 基础 × 0.3 × 进度。
- **存档**（`save.ts` + `storage/save-store.ts`）：键 `zombie-blaster.save`，带版本号，任何字段不合法就整个回退为默认存档并打一条 `console.warn`（不是 error），再写回一份干净的。存金币、零件、解锁关卡、每关最佳星级和宝箱状态、局外攻击力等级、静音设置。主菜单的攻击力升级在第 1 关首通后开放：每级 +8% 伤害，费用 50 × 1.25^(k−1) 向下取整到 10。
