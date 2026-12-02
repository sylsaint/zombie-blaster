# Web（Three.js）素材复用与动画方案

> 2026-12-02：项目切换为 Three.js + TypeScript + Vite 浏览器方案。本文档汇总现有美术与音频素材的复用路径、新增 Web 转换产物，以及替代 VAT 的浏览器端动画方案。

## 1. 直接复用清单（无需重做）

以下文件全部在仓库 `assets/`（或暂存区 `/workspace/zombie-blaster-art/assets/`）内，Three.js 可原生加载：

| 类别 | 路径 | 数量 / 规格 | Three.js 接入要点 |
| --- | --- | --- | --- |
| 3D 模型 | `assets/models/*.glb` | 14 个（士兵、装备档位、武器、普通/快跑/精英僵尸、Boss） | 标准 glTF 2.0，Y 朝上、原点在脚底、朝向 `-Z`；用 `GLTFLoader` 加载，人群网格抽 `BufferGeometry` 喂给 `InstancedMesh` |
| 调色板贴图 | `assets/textures/palette.png` | 256×256（8×8 色块） | `colorSpace = THREE.SRGBColorSpace`，`minFilter = magFilter = THREE.NearestFilter`，`generateMipmaps = false`，`flipY = false`（glTF UV 约定）；材质用 `MeshLambertMaterial` 或 `MeshToonMaterial`（`flatShading: true`） |
| 特效贴图 | `assets/vfx/*.png` | 16 张 2 的幂 PNG | 直接用于 `Points` / `Sprite` / `InstancedMesh` 粒子 |
| UI 贴图与图标 | `assets/ui/textures/*.png`、`assets/ui/icons/*.png` | 15 张九宫格 + 7 张图标 | 直接用于 HTML/CSS UI（`border-image` / `<img>`），丢弃 Godot 专用的 `zb_theme.tres` |
| 品牌与启动图 | `assets/branding/*.png` | 图标与 1080×1920 启动图 | 用于页面 favicon、PWA 图标和加载页背景 |

## 2. Web 端新增转换产物（已就绪）

放在 `/workspace/zombie-blaster-art/web/` 下，可直接拷进前端 `public/assets/`：

- **音效（`.mp3`）**：`/workspace/zombie-blaster-art/web/audio/sfx/`，42 个单声道 44.1 kHz 96 kbps MP3，总大小 **540 KB**。替代原 `.ogg`（iOS Safari 不支持 OGG Vorbis），确保安卓 Chrome 与 iOS Safari 都能正常播放（需在用户首次点击/触摸时解锁 `AudioContext`）。
- **字体（`.woff2`）**：`/workspace/zombie-blaster-art/web/ui/fonts/`
  - `ZCOOLKuaiLe-Regular.woff2`（440 KB，主标题/按钮字体）
  - `NotoSansSC-Medium.woff2`（572 KB，生僻字回退字体）
  - 许可证文件沿用 `assets/ui/fonts/OFL.txt` 与 `NotoSansSC-OFL.txt`。

## 3. 放弃 VAT，改用 Web 端稳妥动画方案

- **不再使用 VAT（EXR/PNG 顶点贴图）**，避免任何自定义顶点纹理采样在移动端 WebGL 驱动上的兼容风险；旧 `assets/models/anim/` 下的 VAT 贴图和 JSON 可从 Web 分支移除。
- **人群动画（士兵 / 僵尸 `InstancedMesh`）**：采用 **实例矩阵程序动画**（纯 CPU 更新实例矩阵 + `instanceColor`），零自定义 shader 风险：
  - 移动：按相位做左右小幅摇摆（roll ±6°）+ 上下轻弹（squash/stretch 或 Y 轴 0.04m 跳跃），模拟 Q 版卡通小步快跑。
  - 受击：短时 `instanceColor` 闪白（80ms）+ 轻微后仰。
  - 死亡：向后倾倒 90° 后快速缩放消失（0.35s），配合血迹/粒子贴图。
- **Boss 动画（单个实体）**：M1 先用同样的程序动画（重步晃动 + 弱点发光呼吸 + 眩晕前倾），需要时再直接从 `tools/art/vat_rigs/` 导出标准 glTF 骨骼动画给 Three.js `AnimationMixer` 播放。

## 4. 视觉升级待办（随 Web 版 M1 一起收口）

- 跑道配色按效果图：奶油色路面 + 青色护栏 + 蓝天渐变背景（Three.js 里直接用材质色 + 天空色即可，零额外贴图）。
- 门模型与大字号标签：用发光边框 + CanvasTexture 或 HTML 叠层清晰显示 `+10`、`武器+1` 等大号带描边数字。

### 4.1 场景与门视觉参数（直接按此一步到位）
- **路面**：奶油色 `#F1E3C6`（车道中线用浅沙 `#D9C49A` 或米白 `#F7F4EC`）。
- **护栏**：青色 `#2A9D8F`，顶边/底座用深青 `#1F6F6B`，高度低于镜头视线不挡门数字。
- **天空与灯光**：清亮蓝天渐变背景（顶部 `#5CC6C0` → 地平线 `#F1E3C6` 雾效可选），暖白方向光 `#FFF4E0`（不投影）+ 偏青半球/环境光（`#B8E6E0` / `#D9C49A`）。
- **正式门框与大号数字**：
  - 门框：深青/金属框架（`#1F6F6B` / `#5B6770`）+ 半透明发光门面（增益门青 `#4CC9F0`、武器门橙 `#F4A261`、减益门粉红 `#EF476F`）。
  - 门上数字：宽占单扇门宽约 50%–65%，使用 `ZCOOLKuaiLe` 粗体纯白 `#FFFFFF` + 粗深色描边 `#1A1A1F`（`CanvasTexture` 清晰绘制），确保在 390×844 手机竖屏一眼可读。
