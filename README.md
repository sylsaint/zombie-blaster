# 高速打僵尸

仓库名是 `zombie-blaster`。竖屏手机车道射击：左右拖动小队，穿过给兵或升级武器的门，迎面是尸潮、精英和 Boss。

现在是浏览器版本：**Three.js + TypeScript + Vite**，部署在 GitHub Pages（合入 `master` 后在 <https://sylsaint.github.io/zombie-blaster/> 试玩）。旧的 Godot 4 工程完整保留在分支 [`archive/godot-v0.1.2`](https://github.com/sylsaint/zombie-blaster/tree/archive/godot-v0.1.2)。

当前进度（Web M1）：第 1 关完整战斗循环。左右拖动小队、自动射击（手枪 → 步枪 → 霰弹枪 → 加特林 → 火箭炮）、6 组门（+ − × ÷ 与武器门）、118 只僵尸和 300 米精英、击杀升级三选一、胜负结算（星级、金币、零件）、本地存档、Web Audio 音效。规则以 `docs/design/` 为准，测试计划见 `docs/qa/web-m1-test-plan.md`。

自动化调试：地址后加 `?speed=4` 可把游戏时钟加速到 4 倍（1–8），Playwright 用它在 CI 上跑完整一局。

## 环境

Node.js 22 及以上。

```bash
npm ci
npm run dev        # 开发服务器，手机连同一 Wi-Fi 可用 Network 地址直接打开
```

## 命令

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | Vite 开发服务器 |
| `npm run build` | 类型检查并打包到 `dist/` |
| `npm run preview` | 本地预览 `dist/` |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest 单测（`tests/core/`、`tests/assets/`） |
| `npm run test:e2e` | Playwright 移动端完整流程（第一次先 `npx playwright install chromium`）。截图 `menu.png` `combat.png` `upgrade.png` `result.png` 在 `test-results/screenshots/` |

## 目录

| 路径 | 内容 |
| --- | --- |
| `src/core/` | 纯 TypeScript 游戏逻辑：状态机、战斗模拟、门、升级、结算、存档格式（不依赖 three.js 和 DOM） |
| `src/render/` | Three.js 渲染：公路、门、小队/僵尸/子弹 InstancedMesh、相机 |
| `src/audio/` | Web Audio 音效（首次触摸解锁、后台静音） |
| `src/storage/` | localStorage 存档适配层 |
| `src/ui/` | HTML/CSS 菜单、HUD、升级弹窗、结算页、触控输入 |
| `public/assets/` | 模型（`.glb`）、调色板、UI 图标与九宫格、品牌图、字体（`.woff2`）、音效（`.mp3`） |
| `data/` | 关卡、敌人、武器、技能、阶段表（JSON） |
| `tests/` | Vitest 单测与 Playwright 端到端测试 |
| `docs/design/` `art/` `qa/` `tech/` | 设计、美术、测试、技术文档 |
| `tools/art/` | 生成模型与品牌图的 Blender / Pillow 脚本 |

技术方案见 [`docs/tech/web-architecture.md`](docs/tech/web-architecture.md)，素材来源与许可见 [`public/assets/CREDITS.md`](public/assets/CREDITS.md)。

## CI 与发布

- `.github/workflows/ci.yml`：PR 和 `master` 上跑类型检查、单测、构建和 Playwright 冒烟，上传主菜单、战斗、升级弹窗和结算截图。
- `.github/workflows/deploy-pages.yml`：推送 `master`（或手动触发）时构建并发布到 GitHub Pages。首次使用需要在仓库 Settings → Pages 把 Source 设为 **GitHub Actions**。
