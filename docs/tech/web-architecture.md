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
    game.ts             状态机 menu | playing，推进距离，横移目标
    squad.ts            阵型半径、护栏内缩、拖动映射、限速
    level.ts            关卡类型 + 校验加载器
    levels.ts           打包 data/levels/*.json
    weapons.ts          起始武器 → 士兵/武器模型路径
    math.ts             clamp / moveToward
  render/               Three.js，只读 core 的状态
    renderer.ts         创建 WebGLRenderer（失败不抛异常）
    game-renderer.ts    场景、灯光、雾、相机机位与过渡
    highway.ts          公路、护栏、虚线、路边物件（全部 InstancedMesh 循环滚动）
    squad-view.ts       小队 InstancedMesh + 圆片假阴影 + 程序化走路
    palette.ts          美术规范的调色板色值
  ui/                   HTML/CSS 叠层
    overlay.ts          主菜单、HUD、WebGL 不可用提示
    drag-input.ts       Pointer Events 拖动
    audio-unlock.ts     首次触摸解锁 Web Audio
public/assets/          原样拷进 dist/assets/，运行时按相对路径加载
  models/               *.glb（士兵 a/b/c、僵尸、精英、Boss、武器）
  textures/             palette.png（256×256 调色板）
  ui/icons/             128 px 图标
  ui/nine-patch/        Kenney UI Pack 九宫格（按钮、面板、进度条）
  ui/branding/          图标、1080×1920 启动图
  fonts/                ZCOOL 快乐体、思源黑体 SC（已按 charset.txt 子集化）
data/                   关卡、敌人、武器、技能、阶段表（JSON），被 src/core 直接 import
tests/
  core/                 Vitest 单测
  assets/               Vitest 资源检查（字体字符集覆盖）
  e2e/                  Playwright 冒烟
```

分层规则：

- `core` 不 import `three`、`render/`、`ui/`，不碰 `window` / `document`。`tests/core/purity.test.ts` 会扫源码强制这一点。
- `render` 每帧只读 `core` 的快照（`FrameState`），不改游戏状态。
- `ui` 只调 `Game` 的公开方法（`start()` / `backToMenu()` / `drag()`），通过 `game.on()` 订阅变化。
- 构建产物里打包的 JS/CSS 放 `dist/static/`，和拷贝过来的 `dist/assets/` 分开；three.js 单独一个 chunk，游戏代码改了它的缓存仍然有效。

## 3. 移动端竖屏布局

- `html, body` 高度 `100dvh`，`overflow: hidden`、`overscroll-behavior: none`、`touch-action: none`、`user-select: none` / `-webkit-user-select: none`、`-webkit-touch-callout: none`，`body` 再 `position: fixed`。这样在 Chrome Android、小米 HyperOS 浏览器、iOS Safari 上拖动都不会滚动页面、不会下拉刷新、不会回弹，也不会长按选字。
- viewport：`width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover`；另外拦掉 iOS 的 `gesturestart`（双指缩放）和 `contextmenu`。
- 安全区：UI 层的 padding 用 `env(safe-area-inset-top/bottom/left/right)` 加固定边距，刘海和底部手势条不会挡住「返回」按钮和人数。
- 竖屏列：手机全屏；平板和桌面把游戏区限制成 `min(100vw, 100dvh × 0.6)` 的居中竖列，保持竖屏构图。
- 画布尺寸由 `ResizeObserver` 驱动；`devicePixelRatio` 上限 **2**（3x 屏也按 2x 渲染，像素量减少约 55%）。
- 相机保持**水平视角**不变，竖直 FOV 按宽高比反算（夹在 35°–80°）。更瘦长的手机只会多看到纵深，车道宽度不变，和 Godot 版 `keep_width` 的效果一致。

## 4. 输入：Pointer Events 拖动

- 一套 Pointer Events 同时处理触摸和鼠标（`drag-input.ts`），监听 `pointerdown / pointermove / pointerup / pointercancel / lostpointercapture`，按下时 `setPointerCapture`，手指拖出画面也不丢。
- 只跟踪第一根手指，其他手指忽略，直到它抬起。点在按钮上的按下不算拖动。
- 映射规则来自 `squad-and-gates.md`：**手指划过整个屏幕宽度 = 小队中心从一侧极限走到另一侧**，与机型宽高比无关（`applyDrag`）。拖动只改"目标 X"，小队中心以不超过 **14 米/秒** 追目标（`stepSquadX`），防止瞬移。
- 小队中心的可移动范围：`护栏内侧面 (3.75 − 0.175) − 阵型半径 − 单兵半径 0.35`。5 人时约 ±2.44 米；人数变多阵型变宽，范围自动收窄。
- 只有 `playing` 状态接受拖动，菜单上拖动不会移动小队。

## 5. 音频：首次触摸解锁

浏览器（尤其 iOS Safari、Chrome Android）不允许在用户手势前播放声音。策略：

1. 页面加载时**不创建** `AudioContext`，避免控制台出现自动播放警告。
2. 第一次 `pointerdown` 或 `keydown`（捕获阶段，`once`）时创建 `AudioContext`、`resume()`，并播放 1 个采样的静音 buffer 完成解锁。
3. 页面切到后台（`visibilitychange`）时 `suspend()`，回来时 `resume()`。
4. 之后的音效、BGM 统一从 `getAudioContext()` 拿上下文；拿到 `null` 说明还没解锁，静默跳过即可。

点「开始」本身就是一次手势，所以进入第 1 关时音频一定已解锁。

## 6. 人群渲染与动画

目标：低端手机上一屏 40 个可见士兵 + 数百僵尸仍能稳定帧率，并且**不重蹈 VAT 闪退的覆辙**。

- **一类模型 = 一个 `InstancedMesh` = 一次 draw call。** 士兵把身体 GLB（`chr_soldier_a.glb`）和武器 GLB（`wpn_pistol.glb`，已经摆在士兵坐标系里）合并成一个几何体，共用 GLB 里内嵌的调色板贴图（最近邻采样），40 个士兵只有 1 次绘制。脚下圆片假阴影是另一个 `InstancedMesh`。僵尸后续同样按"每种模型一个 InstancedMesh"处理，远处可换 `*_lod1.glb`。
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
| `screen` | `'menu'` 或 `'playing'` |
| `level` | 当前关卡序号（1） |
| `squadX` | 小队中心 X（米） |
| `squadCount` | 当前人数 |
| `rendererReady` | WebGL 渲染器已就绪且上下文未丢失 |
| `glbLoaded` | 士兵 GLB 已加载并替换占位模型 |

只用于自动化测试和排查，不要在游戏代码里读它。

## 9. 测试

| 命令 | 内容 |
| --- | --- |
| `npm run typecheck` | `tsc --noEmit`，覆盖 `src/`、`tests/` 和配置文件 |
| `npm test` | Vitest：状态机转换、阵型/夹紧/拖动映射/限速、关卡 JSON 解析与校验、`core` 层纯净性、字体子集覆盖全部中文字符 |
| `npm run build` | 类型检查 + Vite 打包到 `dist/` |
| `npm run test:e2e` | Playwright：先构建，再用 `vite preview --base /zombie-blaster/` 模拟 Pages 子路径 |

Playwright 冒烟（`tests/e2e/smoke.spec.ts`）：

- 设备：Chromium，390×844，`deviceScaleFactor: 3`，`isMobile`、`hasTouch`；启动参数 `--use-angle=swiftshader --enable-unsafe-swiftshader`，无 GPU 的 CI 也有 WebGL2。
- 任何 `console.error`、`pageerror`、带 WebGL/GL 字样的警告、资源请求失败，测试即失败。
- 流程：等渲染器和 GLB 就绪 → 检查画布非空白（截图后统计颜色种数和与角落像素不同的像素比例）→ 主菜单「高速打僵尸」「开始」「第 1 关」可见 → 存 `menu.png` → 菜单上拖动不移动小队、页面不滚动 → 点「开始」进入 `playing`，HUD 显示「第 1 关」、人数 5、「返回」→ 真实触摸拖动（CDP touch 事件）向右、鼠标拖动向左，断言 `squadX` 随之变化 → 存 `level1.png` → 点「返回」回到菜单。
- 另有两条：WebGL 被禁用时菜单仍可用且显示兜底提示；调试对象确实只读。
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
