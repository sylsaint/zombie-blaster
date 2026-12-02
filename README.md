# 高速打僵尸

仓库名是 `zombie-blaster`。竖屏手机防线肉鸽射击：守住底部的防线，自动射击 + 按住拖动集火，击杀升级三选一，用技能和词条构筑火力，挡住一波波尸潮、精英和 Boss。

现在是浏览器版本：**Three.js + TypeScript + Vite**，部署在 GitHub Pages（合入 `master` 后在 <https://sylsaint.github.io/zombie-blaster/> 试玩）。旧的 Godot 4 工程完整保留在分支 [`archive/godot-v0.1.2`](https://github.com/sylsaint/zombie-blaster/tree/archive/godot-v0.1.2)。

当前进度（Plan 2 阶段二 + v0.3.1 手感）：1000 血防线与 50% 冲击波、自动瞄准与拖动集火、经验三选一（第一次同时出枪械质变和主动技能，技能栏最多 4 格居中）、温压弹 / 干冰弹 / 电磁穿刺（天雷从天空劈下）/ 装甲车 / 燃油弹 / 旋风加农及进阶、枪械词条会换枪模并显示「枪械 Lv.N」、精英轮盘、加强后的命中反馈（普通命中不冻帧）与战斗 BGM（Boss 狂暴时 `playbackRate` 1.08）。第一章 6 关都可玩，杂兵更密：城郊公路、废弃立交、断桥防线（铁甲冲锋巨尸）、夜间高速（飞尸与自爆）、化工园区（冰火抗性）、末日收费站（突变巨兽）。星级结算会写明首通金币，局外军械库和关卡解锁写入本地存档。规则以 `docs/design/` 为准（手感补丁见 `feel-tuning-v0.3.1.md`），美术规范见 `docs/art/web-defense-art-spec.md`，测试计划见 `docs/qa/web-m1-test-plan.md`。

自动化调试：地址后加 `?speed=4` 可把游戏时钟加速到 4 倍（1–8），`?grant=armored_car,fuel_bomb` 会在开局学会这些技能。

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
| `npm test` | Vitest 单测（`tests/core/`、`tests/render/`、`tests/assets/`） |
| `npm run test:e2e` | Playwright 移动端完整流程（第一次先 `npx playwright install chromium`）。截图 `menu.png` `combat-action.png` `upgrade-modal.png` `results.png` 在 `test-results/screenshots/`（可用 `ZB_SHOTS_DIR` 改目录） |

## 目录

| 路径 | 内容 |
| --- | --- |
| `src/core/` | 纯 TypeScript 游戏逻辑：状态机、防线战斗模拟、技能注册表、词条与选卡、结算、存档格式（不依赖 three.js 和 DOM） |
| `src/render/` | Three.js 渲染：战场主题、防线、炮手、僵尸/子弹/技能特效 InstancedMesh、粒子、相机；2D Canvas 伤害数字 |
| `src/audio/` | Web Audio 音效与 BGM（首次触摸解锁、后台暂停） |
| `src/storage/` | localStorage 存档适配层 |
| `src/ui/` | HTML/CSS 菜单与选关、HUD、升级弹窗、设置、结算页、拖动瞄准输入 |
| `src/data/` | 运行时加载 `public/data/` 的 JSON |
| `public/assets/` | 模型（`.glb`）、调色板、UI 图标与九宫格、品牌图、字体（`.woff2`）、音效与 BGM（`.mp3`） |
| `public/data/` | 战斗数值、敌人、词条、技能、章节与关卡表（JSON） |
| `tests/` | Vitest 单测与 Playwright 端到端测试 |
| `docs/design/` `art/` `qa/` `tech/` | 设计、美术、测试、技术文档 |
| `tools/art/` | 生成模型与品牌图的 Blender / Pillow 脚本 |

技术方案见 [`docs/tech/web-architecture.md`](docs/tech/web-architecture.md)，素材来源与许可见 [`public/assets/CREDITS.md`](public/assets/CREDITS.md)。

## CI 与发布

- `.github/workflows/ci.yml`：PR 和 `master` 上跑类型检查、单测、构建和 Playwright 冒烟，上传主菜单、战斗、升级弹窗和结算截图。
- `.github/workflows/deploy-pages.yml`：推送 `master`（或手动触发）时构建并发布到 GitHub Pages。首次使用需要在仓库 Settings → Pages 把 Source 设为 **GitHub Actions**。
