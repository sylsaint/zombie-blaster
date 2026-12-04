# 素材清单 v0.5（视觉升级，第一轮翻模）

> 2026-12-04。用户已确认精致 Q 版方向、6 关各有独特精英与关底 Boss，以及「短弹头 + 渐淡曳光尾迹」方案。当晚用户确认接入的是多面体切面这一轮（不是更早的大方块备份 `_v05_boxy/`）。本清单对齐 `docs/art/visual-upgrade-v0.5.md`、`docs/art/style-guide.md`、`docs/art/web-defense-art-spec.md` 与策划 `docs/design/visual-identity-v0.4.md`。
>
> **本轮范围**：只交付主角三档精模 + 8 个杂兵独立网格（7 种类型；寒冰/烈焰分两个文件）。精英与 Boss **待技能表审完后再翻模**，本清单只占位。子弹由技术先行用程序几何接入，可选 `fx_bullet_head.glb` 本轮不做。
>
> **不覆盖已出货模型**：现行 v3 网格仍留在 `assets/models/*.glb` 与 `web/models/` 根目录。v0.5 新网格统一放在：
> - 权威目录：`assets/models/_v05/`
> - Web 副本：`web/models/v05/`（接入时可拷到前端 `public/assets/models/v05/`）
>
> 命名沿用现有 `类型_名称_变体.glb`。主角继续叫 `chr_soldier_a` / `_b` / `_c`（对应枪械词条 0 层 / 1–2 层 / 3+ 层），不另起 `chr_hero_t*`，以免和已出货 MultiMesh 槽位对不上。
>
> 生成脚本：`tools/art/gen_characters_v05.py`。预览：`docs/art/concepts/upgrade-v05/previews/`（副本 `/workspace/art-upgrade-v05/previews/`）。

## 0. 共同技术约定

| 项 | 约定 |
| --- | --- |
| 格式 | glTF 2.0（`.glb`），Y 朝上，1 单位 = 1 米，原点在脚底中心，朝向 `-Z` |
| 风格 | 精致 Q 版多面体切面（约 2–2.3 头身、大方头），硬边平面着色；用倒角和切面让剪影远看圆润，禁止退回大方块；不转向写实 |
| 颜色 | 只走共享 `assets/textures/palette.png`（256×256，8×8，UV 落在色块中心）；内嵌贴图必须与磁盘文件逐字节一致；不加独特贴图 |
| 材质 | 每个角色文件恰好 1 个材质 `mat_palette`；禁止顶点色 `COLOR_n`（描边平滑法线由引擎导入时写入顶点色） |
| 法线 | 硬边 / 平面着色；可导出面法线，但三个顶点法线必须等于该三角面法线 |
| 动画 | 本轮只交静态网格（士兵为右胯前双手持枪姿势，与现行 `wpn_*` 偏移 0 对齐）。若继续用 VAT，换网格后需按 `docs/art/vat-format.md` 重烘；本轮 **不带** `TEXCOORD_1` |
| 许可证 | 原创 CC0，造型语言对齐项目既有 Kenney 比例，不复制第三方顶点 |
| 面数 | 主角高模 ≤ **1500**（场上仅 1 人）；杂兵高模 **300–500**，LOD1 ≈ **200**；武器暂沿用 v3（每把 ≤120，后续精修可到 ≤200） |
| 杂兵前伸 | 从原点沿 `-Z` 不超过 **0.6 m**（与现行群体碰撞一致） |
| 缩放 | 导入缩放 **1.0**，不要再乘一层 2× |

### Godot 4 导入

- 使用文本友好的 `.glb`；导入后检查根节点变换已应用（无残留 translation/rotation/scale）。
- 材质：`StandardMaterial3D` 或自定义 palette shader，`texture_filter = nearest`，不生成 mipmap；`shading_mode` 保持可算硬边，粗糙度 1、金属度 0。
- 士兵与杂兵走 `MultiMesh` / 实例化；不要为每种敌人建独立材质球。
- 飞尸网格原点仍在投影点，身体离地约 0.9–1.2 m；游戏内再把实例放到世界 `Y = 1.6 m` 并保留地面圆形投影。

### Three.js 导入

- `GLTFLoader` 加载；抽 `BufferGeometry` 喂给 `InstancedMesh`。
- 调色板：`colorSpace = SRGBColorSpace`，`minFilter = magFilter = NearestFilter`，`generateMipmaps = false`，`flipY = false`。
- 材质：`MeshLambertMaterial({ flatShading: true, map: palette })`。
- 弹头与拖尾由程序几何 / `InstancedMesh` 对象池实现，不必等 `fx_bullet_head.glb`。

---

## 1. 子弹（程序几何，本轮不交 glb）

技术第一轮即可接入，不必等美术网格。

| 部件 | 锁定规格 | 色（可用调色板近似） | 备注 |
| --- | --- | --- | --- |
| 弹头 | 短圆柱 + 锥头，**总长 0.18–0.28 m**（推荐 **0.22 m**）；默认直径约 **0.16 m**；偏小只加粗直径、不加长弹体 | 铜黄 `#E8C36A` / 调色板 `gold`，弹尖 `#FFF6D0` / `white` 或 `offwhite` | 始终朝向速度；禁止再用 ≥ 1.5 m 实心长条当弹体 |
| 拖尾 | additive 渐变带（拉伸四边面或精灵），**禁止第二根实心长方体** | 普通金黄；火橙红、冰青、电紫换色 | 基础长 1.2 m，随速度拉到 **1.4–2.2 m**，宽约 **0.10 m**（0.08–0.12）；头不透明、尾淡出到 0；命中后 80 ms 内收束 |
| 弹着 | 沿用 v0.4：0.50 m 星片 70 ms + 6 粒火花 180 ms | 黄白 | 弹头在弹着点立刻回收 |
| 对象池 | 弹头 64 + 拖尾 64（1:1），弹着 24，枪口 8 | — | Draw Call 不随弹数线性增加 |

可选后续资产（本轮不做）：`fx_bullet_head.glb`、`vfx_bullet_trail.png`。

---

## 2. 第一轮：主角三档精模

姿势、手部锚点与 v3 完全一致（右胯前双手持枪，`DELTA` 与 `SOLDIER_S = 1.07` 不变），以便继续挂接现有 `wpn_pistol` / `wpn_rifle` / `wpn_shotgun` / `wpn_gatling` / `wpn_rocket`（偏移 0）。武器本轮不重做。目标身高约 **1.62–1.72 m**。

| 文件 | 路径 | 对应档位 | 目标面数 | 剪影与辨识特征 | 调色要点 | 导入要点 |
| --- | --- | --- | --- | --- | --- | --- |
| `chr_soldier_a.glb` | `assets/models/_v05/` 与 `web/models/v05/` | 0 层 · 巡逻 | ≤1500，目标 700–1100 | 蓝色警帽 + 金徽、帽檐下可见棕发、蓝制服、**橙色袖口**、腰间枪套与皮带；五官（眼白+瞳+眉+嘴）比 v3 更清楚 | `blue` / `navy` / `orange` / `skin` / `gold` / `ragbrown` / `black` | 挂 `wpn_pistol`（或局内基础步枪）；单独 1 个实例，不必 InstancedMesh |
| `chr_soldier_b.glb` | 同上 | 1–2 层 · 战术 | ≤1500，目标 800–1200 | 青色头盔 + 立体护目镜框、青绿战术背心与弹匣袋、肩带沙色背包、深青裤、黑靴 | `teal` / `dkteal` / `navy` / `sand` / `gear` / `lightblue` / `black` | 挂 `wpn_rifle` 或 `wpn_shotgun` |
| `chr_soldier_c.glb` | 同上 | 3+ 层 · 重装 | ≤1500，目标 900–1400 | 金色罗马盔 + 冠饰、分块金胸甲/肩甲、金护腿、蓝袖与深蓝关节（调色板金色块，不加新贴图）；54° 机位靠盔顶金色识别 | `gold` / `navy` / `lightblue` / `metal` / `black` | 挂 `wpn_gatling` 或 `wpn_rocket`；已学元素时由程序给枪口环换色，网格不拆 |

三档必须换网格，不能只靠染色。后上方 54° 机位要能靠帽/盔顶色分出 a 蓝、b 青、c 金。

---

## 3. 第一轮：8 个杂兵独立网格

`enemies.md` 把寒冰/烈焰算同一种「元素僵尸」；美术按 **两个独立网格** 交付。每种必须一眼可辨，禁止再拿 walker / runner 换色或 elite 缩放冒充。高模 300–500 面；LOD1 目标 ≈200，且保留招牌剪影（酸囊、膜翼、炸药包、冰晶、火缝、钢板肚等不可省）。

| 文件 | 路径 | 类型 | 目标面数 | 身高 / 体量（导入 1.0） | 独特剪影 | 调色要点 | 导入要点 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `enm_walker.glb` | `_v05/` 与 `web/models/v05/` | 行走僵尸 | 300–500（目标 380–460） | 约 1.70 m，宽肩微驼 | 破烂米白衫、棕裤、苔绿肤、浅顶深侧发尖、前伸双臂 | 肤 `green`/`dkgreen`，衫 `cream`，发 `mosstop`/`moss`，裤 `ragbrown` | 第 1 关基本盘；实例化；前伸 ≤0.6 m |
| `enm_walker_lod1.glb` | 同上 | 同上 LOD1 | ≈200（≤200） | 同原点、同剪影、同色 | 去掉衣破、耳、细牙等小零件，保留发尖与体型 | 同高模 | 远距切换 |
| `enm_runner.glb` | 同上 | 快跑僵尸 | 300–500 | 约 1.55–1.60 m，约 0.9 倍体量，前倾 | 瘦长冲刺、裸胸、棕色短裤、尖耳、**洋红/紫褐莫西干**，明显比行走者窄 | 肤 `ltgreen`/`green`，裤 `ragbrown`，发 `plumtop`/`plum`，尖可用 `debuffpink` | 第 1 关后段；跑姿网格；前伸 ≤0.6 m |
| `enm_runner_lod1.glb` | 同上 | 同上 LOD1 | ≈200 | 同左 | 保留前倾、莫西干与步态剪影 | 同高模 | 远距切换 |
| `enm_spitter.glb` | 同上 | 吐酸僵尸 | 300–500 | 略矮略宽，约 1.50–1.60 m | **鼓胀酸囊腹**、张大酸嘴、口沿毒绿、滴落酸液；无衬衫遮挡囊体 | 囊 `ltgreen`/`healgreen`，肤 `green`，口器 `dkgreen` | 第 2 关；立定喷射时可由程序微缩放酸囊；禁用 walker 换色 |
| `enm_spitter_lod1.glb` | 同上 | 同上 LOD1 | ≈200 | 同左 | 必须留下大肚子酸囊 | 同高模 | 远距切换 |
| `enm_armored.glb` | 同上 | 重甲胖子 | 300–500 | 矮壮敦实，约 1.45–1.55 m | **钢板胸甲 + 盔**套在绿皮肉身外（脸、手臂、腿可见），矮壮敦实，不是机器人 | `metal`/`gear`/`asphalt` 甲，肤 `green`，眼 `eyeyellow` | 第 3 关；禁用 elite 缩放；碰撞仍按杂兵半径 |
| `enm_armored_lod1.glb` | 同上 | 同上 LOD1 | ≈200 | 同左 | 保留盔+胸甲+矮胖剪影 | 同高模 | 远距切换 |
| `enm_flyer.glb` | 同上 | 变异飞尸 | 300–500 | 网格内身体离地约 0.9–1.2 m，翼展约 1.4–1.8 m | **展开膜翼**、暗紫躯干、悬空垂腿、尖耳黄眼 | `rotpurple`/`plum`/`plumtop` 翼膜，眼 `eyeyellow` | 引擎把原点放到使身体约在世界 `Y=1.6 m`；加地面圆形投影；禁用 runner 换色 |
| `enm_flyer_lod1.glb` | 同上 | 同上 LOD1 | ≈200 | 同左 | 保留展开的膜翼 | 同高模 | 远距切换 |
| `enm_bomber.glb` | 同上 | 自爆僵尸 | 300–500 | 略矮圆，约 1.45–1.55 m | **胸口炸药包（金箍）+ 头顶引信炸弹与火焰**、红橙躯干 | `elitered`/`orangered`/`orange` 体，`gold` 箍，`fireyellow` 焰，`black` 弹体 | 第 4 关；接近时由程序加速闪烁（顶点色/实例色），网格本身是静态引信 |
| `enm_bomber_lod1.glb` | 同上 | 同上 LOD1 | ≈200 | 同左 | 保留炸药包与头顶炸弹 | 同高模 | 远距切换 |
| `enm_ice.glb` | 同上 | 寒冰僵尸 | 300–500 | 约 1.60–1.70 m | **全身冰晶棱锥、霜雾呼气**，青蓝色块突出 | `water`/`buffcyan`/`lightblue`/`offwhite`/`teal` | 第 5 关；受击冰屑走粒子；免疫冰、弱火由程序处理 |
| `enm_ice_lod1.glb` | 同上 | 同上 LOD1 | ≈200 | 同左 | 保留若干大冰晶 | 同高模 | 远距切换 |
| `enm_fire.glb` | 同上 | 烈焰僵尸 | 300–500 | 约 1.60–1.70 m | **焦炭块状躯干裂开火缝、头顶常明小焰** | `asphalt`/`black` 体，`orangered`/`fireyellow` 缝与焰 | 第 5 关；移动火星走粒子；火抗/弱冰由程序处理 |
| `enm_fire_lod1.glb` | 同上 | 同上 LOD1 | ≈200 | 同左 | 保留火缝色块与头顶焰 | 同高模 | 远距切换 |

LOD1 与高模必须：同一原点、同一朝向、同一前伸上限、招牌剪影可辨。本轮若个别 LOD1 未完成，接入时可暂用高模，但清单已预留文件名。

---


## 3.1 第一轮实测与交付状态（2026-12-04，多面体切面确认稿）

用户已确认接入这一轮。权威目录 `assets/models/_v05/`，Web 副本已同步到 `web/models/v05/`。接入时可拷到前端 `public/assets/models/v05/`。19 个 glb 均已通过 `tools/art/verify_glb.py`（硬边、调色板 UV、无顶点色、内嵌 palette 一致、前伸上限）。已出货 v3 的 `assets/models/*.glb` 未被覆盖。更早的大方块备份在 `assets/models/_v05_boxy/`，不要拿去接入。

| 文件 | 实测三角面 | 身高 | 前伸 (-Z) | 状态 |
| --- | --- | --- | --- | --- |
| `chr_soldier_a.glb` | **954** | 1.621 m | 0.610 m（双手，不含枪） | 已确认，可接入 |
| `chr_soldier_b.glb` | **1138** | 1.607 m | 0.610 m | 已确认，可接入 |
| `chr_soldier_c.glb` | **1240** | 1.798 m（含冠饰） | 0.610 m | 已确认，可接入 |
| `enm_walker.glb` | **346** | 1.709 m | 0.522 m | 已确认，可接入 |
| `enm_walker_lod1.glb` | **150** | 1.539 m | 0.500 m | 已确认，可接入 |
| `enm_runner.glb` | **428** | 1.504 m | 0.553 m | 已确认，可接入 |
| `enm_runner_lod1.glb` | **172** | 1.504 m | 0.485 m | 已确认，可接入 |
| `enm_spitter.glb` | **354** | 1.462 m | 0.513 m | 已确认，可接入 |
| `enm_spitter_lod1.glb` | **144** | 1.498 m | 0.449 m | 已确认，可接入 |
| `enm_armored.glb` | **484** | 1.407 m | 0.341 m | 已确认，可接入 |
| `enm_armored_lod1.glb` | **170** | 1.407 m | 0.334 m | 已确认，可接入 |
| `enm_flyer.glb` | **426** | 顶 1.483 m，翼展 1.60 m；身体离地约 0.9–1.2 m | 0.261 m（翼主要向两侧） | 已确认，可接入 |
| `enm_flyer_lod1.glb` | **176** | 同原点；身体离地约 0.9–1.2 m | 0.220 m | 已确认，可接入 |
| `enm_bomber.glb` | **398** | 1.745 m（含引信火焰） | 0.349 m | 已确认，可接入 |
| `enm_bomber_lod1.glb` | **190** | 1.702 m | 0.341 m | 已确认，可接入 |
| `enm_ice.glb` | **404** | 1.637 m | 0.526 m | 已确认，可接入 |
| `enm_ice_lod1.glb` | **162** | 1.637 m | 0.463 m | 已确认，可接入 |
| `enm_fire.glb` | **324** | 1.764 m（含顶焰） | 0.439 m | 已确认，可接入 |
| `enm_fire_lod1.glb` | **170** | 1.679 m | 0.393 m | 已确认，可接入 |

预览接触表：`docs/art/concepts/upgrade-v05/previews/soldiers-v05-preview.png`、`minions-v05-preview.png`（副本 `/workspace/art-upgrade-v05/previews/`）。生成脚本：`tools/art/gen_characters_v05.py`、`tools/art/facet_lib.py`。

士兵手部锚点、`SOLDIER_S = 1.07`、右胯前双手持枪姿势未改，现有 `wpn_*` 仍是偏移 0 挂接。预览/局内挂枪：A → `wpn_pistol`，B → `wpn_rifle`，C → `wpn_gatling`。枪是独立网格，没有焊进身体。

本轮未做：VAT 重烘、武器精修、`fx_bullet_head.glb`、精英与 Boss 翻模。换网格后若还要用 VAT，需按 `docs/art/vat-format.md` 重烘。飞尸网格原点在投影点，身体离地约 0.9–1.2 m；对局内请把实例放到使身体约在世界 `Y = 1.6 m`，并保留地面圆形投影，不要把网格往下吸到脚底。


## 4. 第二轮占位：每关精英（待翻模）

技能表仍待用户审阅，**先不建模**。名称与文件对齐 `visual-identity-v0.4.md` / `visual-upgrade-v0.5.md`。面数 ≤1500；保留顶部血条与脚底金环的程序特效位，不进网格。

| 关 | 名称 | 建议文件 | 视觉要点 | 状态 |
| --- | --- | --- | --- | --- |
| 1 | 腐路暴徒 | `enm_elite_l1_highway.glb` | 公路尘土、残破护具，约 1.6 倍行走者 | **待翻模** |
| 2 | 酸囊射手 | `enm_elite_l2_spitter.glb` | 巨大背囊 + 加长口器，毒绿淋漓 | **待翻模** |
| 3 | 铁骨卫士 | `enm_elite_l3_iron.glb` | 厚钢板，比杂兵重甲更修长的「队长」轮廓 | **待翻模** |
| 4 | 翼膜撕裂者 | `enm_elite_l4_flyer.glb` | 精英体量飞尸，翼展明显更大 | **待翻模** |
| 5 | 霜火使徒 | `enm_elite_l5_elemental.glb` | 半身结霜、半身燃烧，中央分界裂纹 | **待翻模** |
| 6 | 畸变先锋 | `enm_elite_l6_mutant.glb` | 小型突变巨兽轮廓，胸口微弱晶体 | **待翻模** |

路径预定：`assets/models/_v05/` 与 `web/models/v05/`。在此之前，游戏可继续暂用 `enm_elite_brute.glb`。

---

## 5. 第二轮占位：6 关关底 Boss（待翻模 / 待打磨）

第 1、2、4、5 关能力以策划正式文档为准，确认后再翻。第 3、6 关已有独立模型，第二轮只打磨。面数：第 1–5 关 ≤2500，第 6 关 ≤5000。每个文件必须有独立节点 `weakpoint`（材质 `mat_weakpoint`），54° 机位可见。

| 关 | 名称 | 建议文件 | 视觉要点 | 状态 |
| --- | --- | --- | --- | --- |
| 1 | 腐路领主 | `boss_l1_highway.glb` | 臃肿路政残骸、歪斜施工帽、隔离墩盾；教学向剪影单纯 | **待翻模** |
| 2 | 酸雨巨尸 | `boss_l2_acid.glb` | 撑开的伞状酸囊、滴落毒液 | **待翻模** |
| 3 | 铁甲冲锋巨尸 | `boss_iron_charger.glb`（打磨替换） | 补盔甲分缝、排气筒；牛角冲槌中央金/火黄弱点更醒目 | **待打磨**（现行 `web/models/boss_iron_charger.glb` 可继续用） |
| 4 | 翼膜爆裂兽 | `boss_l4_skyraker.glb` | 巨大膜翼、腹下挂弹，飞行剪影 | **待翻模** |
| 5 | 冰火共生体 | `boss_l5_twincore.glb` | 左右不对称冰晶/熔岩躯干，当前核心高亮 | **待翻模** |
| 6 | 突变巨兽 | `boss_mutant_beast.glb`（打磨替换） | 强化胸口朝向镜头的橙黄晶体簇弱点；巨臂与驼峰分块更清楚 | **待打磨**（现行 `web/models/boss_mutant_beast.glb` 可继续用） |

---

## 6. 仍沿用、本轮不重做的资源

| 资源 | 路径 | 说明 |
| --- | --- | --- |
| 共享调色板 | `assets/textures/palette.png` | 位置不可挪动；v0.5 模型 UV 必须对齐现有色块 |
| 武器 v3 | `assets/models/wpn_*.glb` | 手枪/步枪/霰弹/加特林/火箭，偏移 0 挂到新士兵手上 |
| 场景与道具 | `web/models/prop_*.glb` | 防线、装甲车、第 3–6 关路边组合包 |
| 特效贴图与音效 | `assets/vfx/`、`assets/audio/`、`web/audio/` | 枪口/弹着/预警等规则不改 |
| 已出货 v3 角色 | `assets/models/chr_*.glb`、`enm_walker.glb` 等 | 作为回滚与对照，勿删 |

---

## 7. 交付顺序

1. **已完成规范**：本清单 + 子弹程序规格（交技术先行）。
2. **第一轮翻模（本轮）**：`chr_soldier_a/b/c` + 8 个杂兵高模（优先序：士兵 a → walker → runner → spitter → bomber → flyer → armored → ice → fire → 士兵 b → 士兵 c），能做则补 LOD1。
3. **第二轮**：6 精英 + 4 个新 Boss 翻模，并打磨第 3、6 关 Boss（等技能表拍板）。

验收对照：`AC-VIS-01`、`AC-VIS-02`、`AC-FX-08`（子弹由技术实现）。`AC-VIS-03`、`AC-EN-06` 属第二轮。
