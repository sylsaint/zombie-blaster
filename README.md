# 高速打僵尸

仓库名是 `zombie-blaster`。竖屏手机车道射击：左右拖动小队，穿过给兵或升级武器的门，迎面是尸潮、精英和 Boss。

现在是浏览器版本：**Three.js + TypeScript + Vite**，部署在 GitHub Pages（合入 `master` 后在 <https://sylsaint.github.io/zombie-blaster/> 试玩）。旧的 Godot 4 工程完整保留在分支 [`archive/godot-v0.1.2`](https://github.com/sylsaint/zombie-blaster/tree/archive/godot-v0.1.2)。

当前进度：主菜单（公路 + 5 人小队 + 标题 + 「开始」）和第 1 关占位战斗画面（公路推进、左右拖动小队、HUD、「返回」）。门、尸潮、射击等玩法按 `docs/design/` 在后续 PR 实现。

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
| `npm run test:e2e` | Playwright 移动端冒烟（第一次先 `npx playwright install chromium`）。截图在 `test-results/screenshots/` |

## 目录

| 路径 | 内容 |
| --- | --- |
| `src/core/` | 纯 TypeScript 游戏逻辑：状态机、小队横移、关卡数据加载（不依赖 three.js 和 DOM） |
| `src/render/` | Three.js 渲染：公路、小队 InstancedMesh、相机 |
| `src/ui/` | HTML/CSS 菜单与 HUD、触控输入、音频解锁 |
| `public/assets/` | 模型（`.glb`）、调色板、UI 图标与九宫格、品牌图、字体 |
| `data/` | 关卡、敌人、武器、技能、阶段表（JSON） |
| `tests/` | Vitest 单测与 Playwright 端到端测试 |
| `docs/design/` `art/` `qa/` `tech/` | 设计、美术、测试、技术文档 |
| `tools/art/` | 生成模型与品牌图的 Blender / Pillow 脚本 |

技术方案见 [`docs/tech/web-architecture.md`](docs/tech/web-architecture.md)，素材来源与许可见 [`public/assets/CREDITS.md`](public/assets/CREDITS.md)。

## CI 与发布

- `.github/workflows/ci.yml`：PR 和 `master` 上跑类型检查、单测、构建和 Playwright 冒烟，上传主菜单与第 1 关截图。
- `.github/workflows/deploy-pages.yml`：推送 `master`（或手动触发）时构建并发布到 GitHub Pages。首次使用需要在仓库 Settings → Pages 把 Source 设为 **GitHub Actions**。
