# Web M1 测试计划（Three.js + TypeScript + Vite）

> v0.2，2026-12-02，游戏测试。依据 [`../design/acceptance.md`](../design/acceptance.md) 与 M1 里程碑目标（手机浏览器打开 GitHub Pages 链接即可流畅玩通主菜单 + 第 1 关完整流程，零控制台/WebGL 报错）。

## 验证方式

- **Vitest 单元测试**：核心玩法数值与规则（小队人数、门效果叠加与上限、武器升档、局内经验与三选一、刷怪与精英/Boss 逻辑、结算与 `localStorage` 存档），PR 必须附带单测且全绿。
- **Playwright 手机视口 E2E 冒烟**：竖屏移动端视口（默认 `390×844`、`hasTouch: true`）真实浏览器运行 `vite preview` / 静态构建产物，自动校验：
  1. 零 `console.error`、零 `pageerror`、零 WebGL 着色器/上下文报错。
  2. 首屏主菜单加载完整（按钮在安全区内可点，无遮挡/溢出），首次点击后正常解锁 Web Audio 音频上下文。
  3. 点击「开始 → 第 1 关」正常进入战斗并渲染 WebGL 画布（非纯黑/白屏），支持触摸拖拽与鼠标拖拽且页面不触发上下滚动/下拉刷新（`touch-action: none`）。
  4. 实跑主菜单、战斗中（士兵/门/子弹/僵尸同屏）、三选一弹窗、胜负结算四张关键实屏截图。
- **性能与渲染基线**：记录 `renderer.info.render.calls`（`InstancedMesh` 批次不随敌人数线性增长）、帧耗时与 JS 堆内存；后续 PR 帧耗时回退超过 15% 退回。
- **真机试玩复核**：通过后由 GitHub Pages 发布在线试玩链接，请用户在小米 15 Pro 浏览器直接打开确认首屏加载、触控手感、音效与帧率。

## M1 必检清单

| 编号 | 检查项 | 判定标准 | 方式 |
| --- | --- | --- | --- |
| WB-01 (AC-WEB-01) | 首屏与主菜单 | 打开页面无白屏/报错，标题与「开始」按钮在竖屏可视区内完整显示 | Playwright + 截图 |
| WB-02 (AC-WEB-03) | 音频解锁 | 首次用户点击后 `AudioContext.state === "running"`，`.mp3`/`.m4a` 音效可播 | Playwright / 真机 |
| WB-03 (AC-WEB-02) | 触控防滚动 | 战斗中上下左右拖拽小队不触发页面滚动、回弹或缩放，多指/移出画布不跳变 | Playwright + 真机 |
| WB-04 | 第 1 关主循环 | 拖动、自动开火、过门加兵/升武器、僵尸波次与 300m 精英、三选一、结算全通 | Vitest + Playwright |
| WB-05 (AC-WEB-04) | 渲染与错误零容忍 | 全程 `console.error = 0`、`pageerror = 0`、无 WebGL 报错，canvas 非空 | Playwright |
| WB-06 (AC-RW-06) | 存档持久化 | 结算金币、首通标记与攻击力升级写入 `localStorage`，刷新页面后不丢失、不重复发奖 | Vitest + Playwright |
| WB-07 | 切后台 / 失焦恢复 | 触发 `visibilitychange` 隐藏再恢复时暂停且不跳帧、不瞬间触发批量碰撞 | Vitest + Playwright |
| WB-08 | 失败重开清理 | 失败后点击重开，上一局敌人、子弹、门、飘字全部清空，时钟与状态重置 | Vitest + Playwright |
| WB-09 | 性能基线 | 同屏 300 杂兵 + 3 精英压测无报错，`InstancedMesh` draw calls 稳定 | Playwright 压测 |

## 沿用的核心边界用例

沿用原 [`m1-test-plan.md`](m1-test-plan.md) 中的核心逻辑边界用例（ED-01～ED-12，均在 Vitest 与 Playwright 中覆盖）：
- 人数单帧扣到负数夹到 0 且仅结算一次（ED-01）。
- 三选一暂停期间不扣血、不叠弹窗（ED-02/ED-03）。
- 双门分界线只触发一扇、人数上限 150 封顶（ED-05/ED-06）。
- 连续射速门叠加与武器满档切换不增 draw call（ED-11/ED-12）。

## 缺陷流程

退回的问题在 `sylsaint/zombie-blaster` 开 GitHub issue（标签 `bug` + `M1`），写明复现步骤、视口/浏览器环境、控制台日志、期望与实际结果及对应 AC/WB 编号，通知技术负责人修复。
