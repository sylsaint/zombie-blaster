# 无限模式真机记录（AC-INF-06）

本文件留给小米 15 Pro / HyperOS / Android Chrome 的真机填写。构建只提供计数和日志，**不写温度、不写电量**。峰值 < 48°C、12 分钟耗电 ≤ 18% 由测试在设备上测量后补进下表。未填的格子保持空白，不要用估计值代替。

## 怎么取数

1. 通关第 6 关后从主菜单进入无限模式。
2. 连续玩满 12 分钟，且该局（或另一次）至少打完 6 轮。
3. 桌面调试对象 `window.__ZB_DEBUG__` 在局内提供：
   - `perfAvgFps`：到目前为止的平均帧率
   - `perfLowFps`：已采样帧里最慢 1% 的平均帧率
   - `perfPeakDraw`：本局见过的最大 Draw Call
   - `round` / `roundsCompleted` / `grunts` / `queue`
   - `enemyPoolLive` / `enemyPoolFree` / `enemyPoolAllocated` / `enemyPoolOff`
   - `bulletPoolLive` / `bulletPoolFree` / `bulletPoolAllocated` / `bulletPoolOff`
   - `perfTemperatureC`、`perfBatteryPercent`：恒为 `null`
4. 会话走到 0 秒、第 2 分钟（堆基线 H0）、6 分钟、12 分钟时，控制台打出 `[zb-session] [zombie-blaster] infinite perf`。每条都带 `avgFps`、`low1Fps`、`peakDrawCalls`、`round`、`grunts`、`heap`、`enemyPool`、`bulletPool`。第 6 和第 12 分钟带 `fpsFirst`，第 12 分钟另带 `fpsLast`。温度和电量字段是 `null`。`enemyPool.offPool` 与 `bulletPool.offPool` 不应随轮次往上爬。把这四条和真机读数一起抄下来。不要在本文件里填估计值。

Draw Call 预算仍是 38。平均帧率门槛 ≥ 45，1% low ≥ 25。

## 真机表（待填）

| 时刻 | 平均 FPS | 1% low | 峰值 Draw Call | 轮次 | 温度 °C | 温度来源（机身 / 电池） | 电量 % |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 开始 |  |  |  |  |  |  |  |
| 6 分钟 |  |  |  |  |  |  |  |
| 12 分钟 |  |  |  |  |  |  |  |

- 机型：小米 15 Pro
- 系统：
- 浏览器：
- 是否打满至少 6 轮：
- 是否崩溃：
- 12 分钟耗电（开始电量 − 结束电量）：
- 温度是否曾持续 ≥ 60 秒超过 48°C：
