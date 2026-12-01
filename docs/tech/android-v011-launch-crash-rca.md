# v0.1.1 安卓启动闪退 RCA

现象：v0.1.1（`6686245`）在小米 15 Pro（Android 16 / HyperOS，骁龙 8 Elite / Adreno 830，arm64-v8a）上一启动就闪退。v0.1.0（`9a022c1`）在同一台手机上能启动（只画出 3D，菜单不显示，PR #36 修的就是这个）。

## 结论

**最可能的根因：v0.1.1 在主菜单启动时第一次在 Adreno 上跑了人群渲染和 VAT 路径。** `LevelHost._ready()` → `present_menu_lane()` → `_ensure_views()` → `CrowdView.setup()`（`6686245:scripts/level_host.gd` 第 27、48、137 行）。`setup()` 会：

1. 用 `VatClipset.for_model` 加载两张 zb-vat-1 的 EXR（`crowd_view.gd` 第 95、97 行）。包里的 `.ctex` 是 `Image::FORMAT_RGBAH`，没有 mipmap（从 v0.1.1 正式 APK 里读出的头：`enm_walker_vat` 267×48 format=15，`enm_walker_lod1_vat` 116×48 format=15）。Godot 4.7.2 GLES3 驱动把它原样上传为 `GL_RGBA16F / GL_RGBA / GL_HALF_FLOAT`（`drivers/gles3/storage/texture_storage.cpp` 第 584–588 行），没有能力检查，也没有降级。
2. 编译 `crowd_instance` / `crowd_toon` / `outline_hull` 三个 shader。它们都 include `vat_sample.gdshaderinc`，在**顶点阶段**对这张贴图 `texelFetch`。`vat_enabled` 是运行时 uniform，所以即使菜单上的士兵 `vat_enabled = 0`，编进去的程序里仍然有这段顶点采样。
3. 菜单上的 5 个士兵就用这个人群 shader（`crowd_view.gd` 第 119 行 `squad_mat = shared_material`）通过 MultiMesh 画出来。

v0.1.0 的菜单不建 `CrowdView`，菜单在那台手机上又画不出来，所以从来没人在那台手机上进过关卡。**v0.1.1 之前，这条 GLES3 顶点阶段 RGBA16F 采样路径一次都没在 Adreno 830 上执行过。** v0.1.1 让它在启动后的第一帧就执行。

**置信度和缺口：** 没有真机 logcat 或 tombstone。PR #39 的 arm64 模拟器在 GitHub 托管的 macOS 上启动不了（`HV_UNSUPPORTED`），所以也没有拿到回溯。下面四项审查排除了其它候选：包体、`--edge_to_edge`、脚本。这次修复把剩下的唯一可疑路径从启动阶段整个拿掉，并把 VAT 换成 GLES 3.0 核心格式。如果这个修复版在那台手机上仍然闪退，下一步只能拿设备日志：`adb logcat -b main,crash -d | grep -iE "godot|DEBUG|adreno|libGLES|F/libc"`，以及 `adb shell ls /data/tombstones`。

## 审查 1：GPU / VAT / Adreno GLES3

| 项 | 证据 |
| --- | --- |
| VAT 贴图格式 | v0.1.1 的 APK 里是 `FORMAT_RGBAH`，修复后是 `FORMAT_RGBA8`（ctex 头 format=5，无损 WebP，没有 mipmap）。`GL_RGBA8` 是 ES 3.0 核心格式（`texture_storage.cpp` 第 494–498 行），和 `palette.png` 等其它贴图走同一条路 |
| 编码精度 | 用 Godot 把 Art 的 PNG 按 `mix(offset_min, offset_max, rgb)` 解码，再和旧 EXR 逐像素比：LOD0 最大误差 X 1.03 / Y 4.04 / Z 4.58 mm，LOD1 X 1.00 / Y 4.00 / Z 4.76 mm。JSON 的 `offset_min/max` 和 EXR 的实际最小/最大值逐位相同。PNG 只有 `IHDR/IDAT/IEND`，没有 sRGB / gAMA 块 |
| 导入 | `compress/mode=0`，`mipmaps/generate=false`，`detect_3d/compress_to=0`，`vram_texture: false`。测试确认导入后的像素和源 PNG 逐字节一致 |
| Shader | `vat_positions` 仍是 `hint_default_black, filter_nearest, repeat_disable`，没有 `source_color`（线性）。新增 `uniform vec3 vat_offset_min / vat_offset_max`，`vat_sample` 返回 `mix(vat_offset_min, vat_offset_max, texelFetch(vat_positions, ivec2(col, row), 0).rgb)` |
| 渲染对比 | 用同一个固定机位、固定相位的脚本（行走、受击、死亡各一）分别在 v0.1.1（EXR）和本分支（PNG）上用桌面 GL Compatibility 渲染：1080×1920 里只有 0.25% 的像素差超过 8/255，都在轮廓边上，姿势一致 |
| 菜单 | 修复后菜单不建 `CrowdView`。5 个士兵是普通 `MeshInstance3D`，材质是 `StandardMaterial3D` + `palette.png`，脚下是 v0.1.0 已经在这台手机上画过的 `blob_shadow.gdshader`。菜单阶段不编译任何含 VAT 的 shader，也不加载 VAT 贴图。`CrowdView` 在第一次 `start_level` 时才建 |

## 审查 2：APK 打包（Android 16）

对 GitHub Release 上的两份 arm64 正式包（v0.1.0 是 Godot 原生导出，v0.1.1 是删掉 profile 再重签的结果）和本分支本地原生导出的包逐项比对：

| 检查 | v0.1.0 | v0.1.1 | 本分支 |
| --- | --- | --- | --- |
| `zipalign -c -P 16 -v 4` | 通过 | 通过 | 通过 |
| `zipalign -c -v 4` | 通过 | 通过 | 通过 |
| `apksigner verify --verbose` | v2、v3 都是 true | v2、v3 都是 true | v2、v3 都是 true |
| `assets/dexopt/baseline.prof(m)` | 有 | **没有**（被删） | 有 |
| `lib/arm64-v8a/*.so` | DEFLATE | DEFLATE | DEFLATE，偏移和 v0.1.0 完全相同 |
| `extractNativeLibs` | true | true | true |
| minSdk / targetSdk | 24 / 36 | 24 / 36 | 24 / 36 |
| `assets/_cl_` | `--fullscreen` | `--edge_to_edge` | `--edge_to_edge` |

条目逐一比较：v0.1.1 相对 v0.1.0 少了两个 profile 文件。内容不同的是 manifest（版本号）、签名、`_cl_`、导出的场景 / `.gdc` 和 `assets.sparsepck`。`.so`、`classes.dex`、`resources.arsc`、`project.binary` 逐字节相同。

结论：`.so` 是压缩存储，`extractNativeLibs=true`，安装器会把它解压到 `/data/app/.../lib/arm64`，所以 ZIP 里的 16 KB 对齐对 `dlopen` 没有影响。重签的包签名有效。少了 baseline profile 只是让 ART 少一份 AOT 提示，不会造成闪退。打包不是闪退原因。同一套后处理（删 profile、`-P 16`、重签）的 x86_64 smoke APK 在 API 34 模拟器上进菜单、进第 1 关都正常（v0.1.1 的 Release run [38033837615](https://github.com/sylsaint/zombie-blaster/actions/runs/38033837615)）。

尽管如此，后处理还是撤掉了：正式包、debug、profile 和 x86_64 smoke APK 现在都是 Godot 原生签名的结果，不再解包、删除条目、zipalign 或重签。`tools/release/strip_baseline_profile.py` 已删除。Godot 4.7.2 的非 Gradle 导出沿用模板的压缩方式（`platform/android/export/export_plugin.cpp`：“Respect decision on compression made by AAPT for the export template”）。它自己的对齐步骤会把不压缩的 `.so` 补到 `PAGE_SIZE_KB = 16 * 1024`（同文件第 4378、4432 行），所以原生导出不需要任何处理就能通过 `-P 16`。新增的 `tools/release/verify_android_apk.sh` 在 `export_android.sh` 里检查四个原生包，CI 里还有一步单独检查 arm64 正式包。它会因为以下任一项失败：`-P 16` 或 4 字节对齐不过、v2 / v3 签名不在、profile 缺失、ABI 不对、存储方式的 `.so` 不在 16 KB 页上、`extractNativeLibs=false` 但 `.so` 被压缩。用它检查 v0.1.1 的正式包会因为缺 `baseline.profm` 而失败。只有 6 份呈现对照包（只给 CI 用，改过 `_cl_` / `project.binary`）仍然重签。

## 审查 3：Godot 4.7.2 的 `--edge_to_edge` 与 `classes.dex`

- `classes.dex` 在 v0.1.0 和 v0.1.1 之间逐字节相同。区别只在 `_cl_` 里的参数。
- 用 `dexdump -d` 看 v0.1.1 包里的字节码：`Godot` 解析参数时，`"--edge_to_edge"` 只执行 `isEdgeToEdge.set(true)`，`"--fullscreen"` 执行 `useImmersive.set(true)`（和 `Godot.kt` 第 282–286 行一致），都不碰原生层。
- `Godot.enableEdgeToEdge` 的字节码先检查 `getActivity()`，为空时直接返回（`if-eqz v0, 0090`）。`getRootWindowInsets()` 也有判空（`if-eqz v4`）。剩下的调用都是 `WindowCompat.setDecorFitsSystemWindows`、`ViewCompat.setOnApplyWindowInsetsListener`、`View.setPadding`。这条路径上没有能抛 NPE 的地方。
- `GodotApp.onCreate` 不管参数是什么，都会调用 `androidx.activity.EdgeToEdge.enable(this)`（`GodotApp.java` 第 71 行）。targetSdk 36 在 Android 15+ 上本来就强制 edge-to-edge，`--edge_to_edge` 只是让 Godot 不再加系统栏 padding，并按 insets 报安全区。
- x86_64 模拟器用的就是 `--edge_to_edge`、沉浸关的同一套参数，能打印 `MENU_ENGINE name=edge` 并截到菜单。

结论：`--edge_to_edge` 不是闪退原因。正式包保持 `screen/edge_to_edge=true`、`screen/immersive_mode=false`。`Android Profile` 预设改成同一套，`tests/test_android_presets.gd` 会检查所有 Android 预设。

## 审查 4：改过的脚本（release 才会出的问题）

逐个看了 `git diff 9a022c1 6686245 -- scripts/`：

| 文件 | 改动 | 结论 |
| --- | --- | --- |
| `campaign_flow.gd` | 截图、导出冒烟、canvas 探针、`MENU_*` 日志 | 都靠 `OS.get_cmdline_user_args()` 或 `--smoke-canvas` 打开。手机包的 `_cl_` 里没有 `--`，用户参数为空，这些代码都不会跑。`DirAccess.make_dir_recursive_absolute` 只在截图路径上用。`_tick_smoke_census` 在 `host.session == null` 的提前返回之后，`CrowdView` 改成懒加载以后也不会在菜单上解引用空指针 |
| `level_host.gd` | 菜单车道、`_ensure_views` 提前到菜单 | 这就是根因路径，已修 |
| `crowd_view.gd` | `clear_draws`、`show_idle_squad` | `show_idle_squad` 已删（菜单不再用 `CrowdView`） |
| `gate_view.gd` | `preload` 字体 `NotoSansSC-Medium.otf` | UI 主题已经在用这份字体，导出检查确认它在包里 |
| `combat_sim.gd` / `lane_motion.gd` / `level_session.gd` | 轨道内夹紧敌人位置 | 纯数学，只在关卡里跑；`_elite` 为空时有兜底 |
| `player.gd` | 拖动转给小队 | `get_node_or_null(...) as LevelHost` 之后逐级判空 |

`save_store.gd` 和 `vat_sample.gdshaderinc`（修复之前）从 v0.1.0 起没改过。新安装没有 `user://save.json`，读取缺失、空或损坏的文件都返回新档，不会抛错。`export_filter=all_resources`，导出后会检查 `data/levels/` 和 `assets/` 在不在。导出冒烟（`tools/smoke_exported_menu.sh`）在打出来的 pck 上跑通菜单和第 1 关，没有 `ERROR` / `WARNING`。没有找到只在 release 才会出的脚本问题。

## 修复内容

- **菜单和 VAT 解耦**：菜单用 5 个静态 `MeshInstance3D` 士兵，`CrowdView` 在 `start_level` 时才建。`test_menu_does_not_build_crowd_or_vat` 断言菜单上没有 `CrowdView`、没有 MultiMesh、没有引用 VAT 的 shader。导出冒烟在点「开始」之前检查 `host.crowd == null`、两张 VAT 贴图没进 `ResourceLoader` 缓存（`SMOKE_MENU_NO_VAT_OK`），进第 1 关后再检查它们已经加载。
- **VAT 换成 zb-vat-2**：两张 RGBA8 PNG 和新 JSON（`offset_min / offset_max`），EXR 和对应的 `.import` 删除，仓库和 APK 里都没有浮点 EXR 了（`test_no_float_exr_ships`）。`VatClipset` 读 offset，没有 offset 时退回静态姿势；`apply_to` 写入 `vat_offset_min / max`。格式说明在 [../art/vat-format.md](../art/vat-format.md) 第 7 节。
- **打包**：撤掉删 profile 再重签的步骤，加上 `verify_android_apk.sh` 和 CI 里的 arm64 正式包校验。
- **预设**：两个 Android 预设都是 edge-to-edge 开、沉浸关，有测试。

## 代价：shader 编译挪到进关那一帧

菜单不再画人群以后，人群、描边和门的 shader 在第 1 关第一帧才编译（Compatibility 渲染器同步编译）。本地 API 34 x86_64 模拟器（`swangle_indirect`，软件 GPU）上测得 `start_level` 本身（含 `CrowdView.setup()` 和 VAT 加载）210–301 ms，第一帧约 10 秒。之后正常推进。硬件 GPU 上这是一次性编译。第一次 CI（[run 46696919630](https://github.com/sylsaint/zombie-blaster/actions/runs/46696919630)）的模拟器 job 因此失败：脚本点完「第 1 关」只固定等 15 秒，截图时只走完这一帧，census 里还没有行走僵尸。脚本现在先等 15 秒，再最多等 90 秒直到 census 里出现行走僵尸。smoke APK 会打印 `LEVEL_START setup_ms` / `LEVEL_FIRST_FRAME ms`，记录在 `level-start.txt`。检查标准没有放宽。

## 验证

- GUT：`godot --headless` 跑全部测试通过，日志里没有 `ERROR` / `WARNING`。
- `tools/smoke_exported_menu.sh`：`SMOKE_MENU_OK`、`SMOKE_MENU_NO_VAT_OK`、`SMOKE_LEVEL1_OK`。
- 本地 `tools/release/export_android.sh`（JDK 21、build-tools 36.0.0）：release、profile、debug、x86_64 smoke 四个原生包全部通过 `verify_android_apk.sh`。
- CI：Test workflow（GUT）和 Release workflow（Android 导出、arm64 正式包校验、导出冒烟、API 34 x86_64 模拟器的菜单 / 安全区 / 第 1 关 `LEVEL1_CENSUS` 截图）。提交 `03862fb` 上：
  - [Test run 46702008150](https://github.com/sylsaint/zombie-blaster/actions/runs/46702008150)：148/148，主场景 30 帧无错误无警告。
  - [Release run 46702008168](https://github.com/sylsaint/zombie-blaster/actions/runs/46702008168)：arm64 正式包 `zipalign -c -P 16 -v 4: ok`、`zipalign -c -v 4: ok`，v2 / v3 签名为 true，`baseline.prof` / `baseline.profm` 都在。导出冒烟出现三个 `SMOKE_*`。模拟器上 safe area 是 `y=63 h=1794`，菜单截图通过；`LEVEL_START setup_ms=632`，`LEVEL_FIRST_FRAME ms=18950`，`LEVEL1_CENSUS soldiers=15 walkers=15 gates=12`。
- 真机：还需要 QA 在小米 15 Pro 上装 PR 产物 `android-apks` 里的 release APK 确认。
