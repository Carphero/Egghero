# EggHero 3D 社交预演场景搭建全流程手册（可跨对话直接复刻）

> **用途**：本手册完整打包了「纸艺奶茶店」已验证通过的 **Route B 纯 3D 动森 × 手工水彩轻黏土** 制作管线（GPT 定调生图 → 混元 3D V3.6 建模 → Blender 5.2.5 清洗与 Cycles 光照烘焙 → Three.js 实时引擎 + 动态五官 + 动森云朵 UI → 浏览器视觉验收）。
>
> 开新对话搭建下一个场景（如 `bus-route` 17 路公交车、`park-restroom` 公园银杏步道、`service-counter` 社区办事窗口）时，直接让 Agent 读取本文档即可零损耗续接。

---

## 一、核心技术路线与分工原则

```mermaid
flowchart LR
    A["1. GPT 生图<br/>定调主图 + 白底角色/道具图 + 四态表情"] --> B["2. 混元 3D V3.6<br/>单图生 GLB（仅有机主体）"]
    B --> C["3. Blender 5.2.5<br/>角色清洗平滑 + Cycles 2048 GI/AO 烘焙"]
    C --> D["4. Three.js r170<br/>GLB 加载 + 动态表情 + 3D 点击 + 安全区镜头"]
    D --> E["5. 动森云朵 UI<br/>HTML/CSS/SVG 独立界面层"]
    E --> F["6. 实机浏览器验收<br/>1440x810 与 1024x831 对照定调图"]
```

### 铁律（奶茶店踩坑换来的核心经验）
1. **绝对不要用 Three.js 基础球体/圆柱体拼人物或有机植物**：人物、吉祥物、绿植/树叶等有机造型必须走「白底概念图 → 混元 3D V3.6 → Blender 清洗」。
2. **静态场景壳必须走 Blender Cycles 烘焙，不要靠 Three.js 实时灯光硬凑**：车厢/墙面/吧台/座椅/路牌/树木阴影等建筑与硬表面家具，在 Blender 中做真实倒角（Bevel）并用 Cycles 路径追踪 + OpenImageDenoise 烘焙一张 `2048×2048` 的 `COMBINED`（GI + AO + 斑驳树影）WebP 贴图，导出带 `KHR_materials_unlit` 的 `<scene>-env.glb`（约 1 MB），前端即可 60 FPS 跑出离线渲染级电影光影。
3. **UI 与 3D 彻底解耦**：所有对话气泡、选项云朵、关键词高亮、底部输入胶囊全部由独立 HTML/CSS/SVG 层实现，严禁把 UI 烤进 3D 场景。
4. **先单模验收，再合场景，每步截真实页面图对照定调图**。

---

## 二、现有项目可直接复用的资产与工具（无需重复造轮子）

| 类别 | 文件路径 | 复用方式 |
|---|---|---|
| 已跑通参考成品 | `docs/reference/tea-shop-3d-lookdev.jpg` | 统一美术风格基准（动森 × 哑光手工轻黏土 × 清晨暖冷平衡） |
| 全场景通用蛋蛋 3D | `frontend/public/models/egghero.glb` | **所有新场景直接复用，不消耗混元额度** |
| 零依赖 GLB 2.0 加载器 | `frontend/src/lib/glb-loader.ts` | 已支持 `EXT_texture_webp`、`KHR_materials_unlit`（Cycles 烘焙贴图）、磨砂半透与哑光轻黏土材质 |
| Blender 角色清洗脚本 | `tools/process_glb_character.py` | 通用 CLI，支持任意混元 3D GLB 焊点、去噪、平滑大面片、材质调哑光、统一身高与脚底归零 |
| Blender Cycles 烘焙蓝本 | `tools/build_teashop_cycles.py` | 复制一份改名为 `tools/build_<scene>_cycles.py` 即可复用 Cycles 烘焙管线与导出逻辑 |
| 3D 引擎与动态表情蓝本 | `frontend/src/ui/teashop3d-engine.ts` | 复用连续安全区相机算法、有界拖拽环顾、PMREM 环境光、3D 射线拾取、`renderDynamicClerkFace` 动态表情/眨眼/口型/视线跟随 |
| 动森云朵 UI 组件 | `frontend/src/ui/teashop3d-stage.tsx`<br>`frontend/src/ui/teashop3d-stage.css` | 可直接抽成通用 `<Diorama3DStage>` 或复制后替换场景名、角色名牌、关键词高亮词表 |
| 单体 3D 预览页 | `frontend/src/ui/clerk-stage1-preview.tsx` | 浏览器访问 `/?preview=clerk3d` 可单独检验新角色 GLB 质量 |
| 场景注册与路由入口 | `frontend/src/scenes-catalog.ts`<br>`frontend/src/rehearsal-planet.tsx` | 场景 ID：`tea-shop`、`bus-route`、`park-restroom`、`service-counter` |

### 本机工具链路径（已实测可用）
- **Blender 5.2.5 LTS**：`C:\Users\jiong\AppData\Local\Programs\blender-5.2.5-windows-x64\blender.exe`（沙盒内直接可跑 Cycles CPU + OpenImageDenoise）
- **前端检查与构建**（Windows PowerShell 禁止 `npm.ps1`，统一用 `npm.cmd`）：
  ```powershell
  npm.cmd --prefix frontend run typecheck
  npm.cmd --prefix frontend run build
  ```
- **本地开发预览地址**：`http://127.0.0.1:5182/?preview=rehearsal`

---

## 三、阶段 1：GPT 生图清单与提示词模板

每个新场景只需要准备 **4 类图**（以 `17 路公交车` 和 `公园银杏步道` 为例，直接替换括号内场景要素即可）：

### 1.1 场景 16:9 定调主图（Lookdev North Star）
用于锁定色调、构图安全区、光影方向与 UI 位置，存入 `docs/reference/<scene>-3d-lookdev.jpg`。

> **可直接发给 GPT 的提示词模板**：
> ```text
> 请生成一张 16:9 横屏 3D 微缩场景游戏截图定调图，严格延续「动物森友会 × 手工哑光水彩轻黏土/纸艺微缩模型」统一画风（参考图：清晨纸艺奶茶店）。
>
> 【场景设定】：[例如：清晨 17 路公交车前门驾驶位与投币刷卡区 / 秋日公园银杏步道入口与路标木牌]
> 【构图与安全区】：
> - 第一人称微微俯视的柔和正面机位，画面中上部为清晰完整的场景主体与 NPC 角色，底部 28% 留出干净简练的前景（如木纹护栏/车厢前板/浅石阶），用于承接游戏对话框。
> - 中央偏右或居中：[NPC 角色，例如：戴深蓝鸭舌帽、穿浅蓝条纹衬衫与针织马甲的温和公交司机师傅，身体微侧回头微笑挥手 / 穿薄荷绿围裙、拿软木扫帚微笑指路的公园保洁阿姨]。
> - 画面左侧安全区内：坐着圆润米白色轻黏土吉祥物「蛋蛋」（围着带黄色小星星的蓝色毛线围巾，双手捧着小小提示卡），以及场景核心交互标识（如：清晰中文「17路 · 人民广场东门」线路牌 / 「红房子公厕 → 过黄滑梯」木质路标牌）。
> - 画面右侧：2～3 个可点击的微缩 3D 交互道具（如：发光的绿色「刷乘车码」扫码机、红色下车按铃、路线图 / 银杏叶长椅、纸巾包、远处的黄色滑梯与小红房子轮廓）。
> 【光影与材质】：
> - 清晨暖冷平衡光影：左侧大片透亮蓝天晨光与斑驳树叶投影，阴影通透偏淡天蓝，绝不发灰发脏；局部一点点暖色灯光点缀。
> - 全场景均为手工轻黏土、羊毛毡、磨砂原木与水彩粗纹纸的柔和哑光质感，边缘圆润有厚度，带柔和环境遮蔽接触阴影（AO）。
> 【游戏 UI 预览】：
> - 左上角圆润木质返回按钮与场景名胶囊；右上角声音与暂停圆钮。
> - 底部中央是一朵带赤陶色斜角名牌的米白花边云朵对话框，内有大号深棕文字与青绿/橙色关键词高亮，底部正中嵌入「按住说话 | ⌨」小胶囊；右上方悬浮一朵淡薄荷奶绿云朵选项卡片（3 个清晰中文短选项）。
> - 画面中文字体清晰端正、无乱码、无多余英文水印。
> ```

### 1.2 混元 3D 专用：NPC 单体白底正视图（最关键！）
**核心要求**：纯白无缝背景、正面平视、站姿自然微展开、无遮挡、无夸张投影、不要画台子或背景物体，否则混元 3D 会把道具粘在身上。

> **可直接发给 GPT 的提示词模板**：
> ```text
> 请生成一张 1:1 正方形 3D Q版盲盒轻黏土角色单体设定图，用于图生 3D（混元 3D 建模）：
>
> 【角色】：[例如：17 路公交车温和司机师傅，2.5 头身 Q 版，戴圆润藏青色帆布鸭舌帽，柔和微卷短发，穿米白与淡天蓝条纹针织衫配暖卡其背带裤/马甲，胸口有小小「17」公交徽章，温暖亲切的圆脸微笑，眼神温和有交流感 / 公园温和保洁阿姨，戴米白遮阳渔夫帽，圆润扎低发髻，穿草绿条纹针织衫配暖卡其围裙]
> 【构图与姿势要求（严格遵守以便 3D 建模）】：
> - 全身正面直立（front view, full body, standing symmetrically with natural gentle pose），双脚稳稳站立，双臂在身体两侧微微自然张开呈温柔迎接姿态（手臂不要紧贴躯干，也不要交叉遮挡胸口，手掌有简化圆润拇指和手指）。
> - 头部、帽子、头发轮廓饱满立体，不要有悬空细丝、发光粒子、飘带或单独道具。
> 【材质与光照】：
> - 手工哑光轻黏土与羊毛毡质感，服装有清晰立体厚度、纽扣、缝线和针织纹理。
> - 均匀柔和的无阴影棚拍白光（soft even studio lighting, no harsh cast shadow）。
> - 纯净纯白色背景（solid pure white background #FFFFFF），画面居中，四周留出 10% 白边，无文字无水印。
> ```

### 1.3 混元 3D 专用：核心有机道具白底图（每场景 0～1 个）
比如公园里的**迷你银杏小树/盆景**、公交车头的**软萌车载小绿植或特色扫码机**（硬几何道具可以直接在 Blender 脚本里用倒角建模，把混元额度留给最难手工建的有机曲面）。

> **提示词要点**：`1:1 正方形，纯白背景 #FFFFFF，轻微 3/4 正面平视，手工哑光轻黏土微缩摆件，轮廓完整封闭无悬浮碎叶，均匀无阴影柔光，无文字`。

### 1.4 动态表情贴片 + 环境辅图（供前端与 Blender 复用）
参考 `frontend/public/art/tea-shop-3d/` 目录结构，每个新角色准备一组 **4 张 512×512 透明底 PNG 表情贴片**（放在 `frontend/public/art/<scene>-3d/sprites/<npc>/`）：
- `smile.png`：默认温柔微笑（带高光圆眼、淡腮红）
- `speak.png`：张嘴温和说话
- `listen.png`：认真倾听（微弯眉眼、小嘴）
- `laugh.png`：开心眯眼笑

以及（可选）1 张 **窗外/远景风景贴图**（如公交车窗外清晨街道树影、公园远处柔和银杏林，用于 3D 视差背景板）。木纹、水彩纸墙面可直接复用 `frontend/public/art/tea-shop-3d/png/` 现有贴图。

---

## 四、阶段 2：混元 3D Studio 建模参数与每日 5 次额度策略

### 额度分配建议（每天 5 次免费生成）
- **每个新场景仅需 1～2 次额度**：
  - 第 1 次：**NPC 主角**（如公交司机 / 保洁阿姨）
  - 第 2 次（可选）：**1 个最出彩的有机道具**（如银杏树簇 / 特色道具）
  - **蛋蛋 `egghero.glb` 全项目共用，不重生成**
  - 剩余额度留给挑到最满意的一版抽卡（如果第一版手部或脸部有轻微畸变，可直接重抽一版）

### 混元 3D Studio 实测最优参数（已验证）
1. 页签选：**高模生成** → **图生 3D** → **上传单图**
2. 选择模型：**`3D生成 - V3.6`**
3. 模型面数：选 **`500k`**（角色推荐 `500k`；小道具 `500k` 足够。`2M` 不会显著提升轻黏土造型，只会拉长下载与 Blender 处理时间）
4. 纹理生成：**开启**
5. 生成完成后下载 **`.glb`** 格式，建议放到项目里命名：
   - `frontend/public/models/<name>-raw.glb`（保留原始备份，最终提交前可删除以减包体积）

---

## 五、阶段 3：Blender 5.2.5 清洗、平滑与标准化（1 条命令）

混元 3D 导出的原生 `.glb` 有 3 个通病：**顶点未焊接导致表面呈低模折面感、偶发漂浮碎点、高光偏塑料感且尺寸/朝向不统一**。
直接运行已写好的通用脚本 `tools/process_glb_character.py` 一键修复：

```powershell
# 示例 1：清洗 NPC 角色（身高归一化 1.80m，目标上限约 55k~110k 面）
& "C:\Users\jiong\AppData\Local\Programs\blender-5.2.5-windows-x64\blender.exe" `
  --background --python "d:\EggHero2.0\tools\process_glb_character.py" -- `
  "d:\EggHero2.0\frontend\public\models\driver-raw.glb" `
  "d:\EggHero2.0\frontend\public\models\driver.glb" `
  --height 1.80 --max-tris 65000 --yaw-deg 0

# 示例 2：清洗配角道具（如绿植/盆景，按场景实际高度设 --height）
& "C:\Users\jiong\AppData\Local\Programs\blender-5.2.5-windows-x64\blender.exe" `
  --background --python "d:\EggHero2.0\tools\process_glb_character.py" -- `
  "d:\EggHero2.0\frontend\public\models\ginkgo-raw.glb" `
  "d:\EggHero2.0\frontend\public\models\ginkgo.glb" `
  --height 1.40 --max-tris 48000 --yaw-deg 0
```

### 参数与避坑备忘
- `--yaw-deg`：如果导入后发现角色背对镜头或侧身，调成 `180` / `90` / `-90` 重跑即可。
- **脚本内部避坑保护（已固化在代码中，切勿回退）**：
  - 先清自定义拆分法线 + `remove_doubles(1e-4)` 焊点；
  - 删除 `<1.5%` 顶点的悬浮碎岛；
  - 只对超大面积平面执行 `subdivide(number_cuts=2, smoothness=0.62)`，**严禁使用 `vertices_smooth`**（否则会拉歪五官 UV 贴图）；
  - 材质强制 `Metallic = 0`、`Roughness ∈ [0.85, 0.98]`、`Specular IOR Level = 0.14`，导出 WebP 纹理压缩 GLB。

---

## 六、阶段 4：Blender Cycles 场景搭建与 2048×2048 GI/AO 烘焙

以 `tools/build_teashop_cycles.py` 为蓝本，新建 `tools/build_<scene>_cycles.py`，遵循以下标准流程：

1. **坐标系铁律**：Blender 是 Z-up，glTF 导出开启 `export_yup=True` 后：
   - **Blender `(X, Y, Z)` → Three.js `(X, Z, -Y)`**
   - 例如 Three.js 中 `y = 0.80` 的台面，在 Blender 中就是 `Z = 0.80`；Three.js 中 `z = -1.2` 的后墙，在 Blender 中就是 `Y = +1.2`。
2. **硬表面建模要点**：
   - 所有方体（车厢壁、仪表台、栏杆、路牌、木框架、座椅）全部用 `make_beveled_box(..., bevel_w=0.025..0.04, bevel_seg=3)` 加圆润倒角 + `cube_project` UV，告别锋利 CG 硬边。
   - 拼接框体（如黑板框、窗框、站牌框）采用**净尺寸平接（butt-joint）**，避免四角方块互相重叠穿模导致 Cycles 烘焙出黑斑。
3. **晨光与斑驳树影配方**：
   - 左侧/侧前方放置真实 `SUN` 光源（暖白、角度 `4.5°~6°` 柔边阴影），在窗外或高处放若干真实 3D 叶片模型作为遮光投影体（`camera = False` 或在视野外），即可在墙面/地板烘焙出真实的清晨斑驳树影。
   - 世界环境光设淡天蓝冷色柔和补光（`strength ~0.50`），形成通透的清晨暖冷平衡。
   - **隐形 AO 投影代理**：在最终要放动态角色（NPC、蛋蛋、可点击道具）的位置放一个略微收缩的哑光代理形体并设置 `obj.visible_camera = False`，这样静态地面/台面就能烘焙出真实的柔和接触阴影！
   - **灯具/发光体**：使用低饱和暖色微弱自发光（`emission_strength = 0.4 ~ 0.85`），避免 Filmic 下过曝成一片死白。
4. **烘焙与导出**：
   - 合并静态环境物体 → `smart_project` 生成非重叠烘焙 UV → Cycles `COMBINED` 2048×2048 烘焙 + `use_denoising = True`（OpenImageDenoise）→ 将烘焙图连入 `ShaderNodeBackground`（导出为 `KHR_materials_unlit`）→ 导出 `frontend/public/models/<scene>-env.glb`（WebP 质量 88，约 1 MB，耗时约 40～50 秒）。
   - 运行命令：
     ```powershell
     & "C:\Users\jiong\AppData\Local\Programs\blender-5.2.5-windows-x64\blender.exe" `
       --background --python "d:\EggHero2.0\tools\build_<scene>_cycles.py"
     ```

---

## 七、阶段 5：Three.js 3D 引擎、动态五官与动森 UI 接入

参照 `teashop3d-engine.ts`、`teashop3d-stage.tsx`、`teashop3d-stage.css` 与 `rehearsal-planet.tsx`：

1. **连续安全区镜头适配（必留）**：
   - 设定目标安全半宽/半高（如 `safeHalfW = 2.95, safeHalfH = 1.66`），在 `resize()` 中按当前画布宽高比连续反推相机距离，确保 `1920×1080`、`1440×810`、`1280×800`、`1024×831` 第一帧都不裁切两侧关键信息。
   - 保留柔和有界鼠标拖拽环顾（如 `yaw ∈ [-0.34, 0.34]`、`pitch ∈ [-0.08, 0.16]`）并支持 `reduceMotion` 无障碍模式。
2. **解决 3D 角色「表情呆滞」的已验证方案**：
   - 在角色头部正面贴合一枚轻微前凸的羽化曲面贴片（`PlaneGeometry` 弯曲贴合脸部弧度），底色取与角色脸部一致的暖桃色轻黏土径向渐变（边缘羽化透明），**完全盖住原 GLB 静态五官**（避免重影）。
   - 用离屏 2D Canvas 绘制 4 态手绘表情贴片（`smile / speak / listen / laugh`，并对外部透明边距裁切约 `8%` 放大五官比例）+ 定时自然眨眼闭眼弧线 + 说话节奏口型切换 + 跟随鼠标/点击物件的柔和头部转向与微微呼吸起伏。
   - **坐标快速校准法**：若新 NPC 脸部高度与店员不同，先用 Blender 一行脚本打印新 GLB 头部正面 `y/z` 包围盒，再把贴片挂在对应 `(0, faceY, faceZ)` 即可一次对齐，无需盲猜。
3. **3D 可点击物件**：
   - 给需要互动的 3D 物件（如扫码机、路线牌、下车铃、蛋蛋、路标）调用 `registerInteractable(id, group)`，悬停显示轻巧提示、轻弹跳反馈、点击直接触发对应的预演动作或对白。
4. **动森云朵 UI 注意事项**：
   - 全局 `frontend/src/style.css` 里有 `.app-shell svg { width: 1.2em; height: 1.2em; }`，所以云朵 SVG 背景必须使用更高优先级规则 `.app-shell .ac-cloud-svg, .app-shell .ac-choice-svg { width: 100%; height: 100%; }`。
   - 接入 `rehearsal-planet.tsx` 时，对该 3D 场景隐藏重叠的 2D 角落蛋蛋卡片（`rehearsal-buddy-corner`），由 3D 场景内真实的 `egghero.glb` 承担蛋蛋交互。

---

## 八、阶段 6：编译与视觉验收闭环（每阶段必做）

1. **静态校验与构建**：
   ```powershell
   npm.cmd --prefix frontend run typecheck; if ($LASTEXITCODE -eq 0) { npm.cmd --prefix frontend run build }
   ```
2. **真机浏览器验收（禁止只看代码脑补）**：
   - 硬刷新 `http://127.0.0.1:5182/?preview=rehearsal` 进入对应场景，等待所有 GLB 返回 `200 OK` 且控制台 **0 报错**。
   - 分别在 `1440×810`（16:9）与 `1024×831`（偏方屏）截实机图，与 `docs/reference/<scene>-3d-lookdev.jpg` 逐项核对：
     - [ ] 角色无双层五官/重影、无低模折面、无漂浮碎点
     - [ ] 关键文字标识（线路牌/路标/菜单）100% 未被灯具、遮阳棚或角色遮挡
     - [ ] 蛋蛋、NPC、交互道具全部落在安全区内且带自然接触阴影
     - [ ] 画面暖冷光影通透、有真实 Cycles AO 立体感，无灰蒙过曝
     - [ ] 动森云朵对话框、选项云朵、底部胶囊与 3D 主体无互遮

---

## 九、后续两个推荐场景资产规划表

| 场景 ID | 场景名 | 复用资产（0 额度） | 新建混元 3D 资产 | Blender Cycles 烘焙环境 | 3D 可点击交互物件 |
|---|---|---|---|---|---|
| `bus-route` | **17 路公交车** | `egghero.glb`、GLB 加载器、动森 UI、相机/表情引擎 | 1. `bus-driver.glb`（公交司机师傅）<br>2. 可选 1 个车载小绿植或挂件 | 车头驾驶舱、木/浅蓝车厢壁、透亮前窗与左侧树影、投币箱与扫码机台、上方「17 路 5 站」路线灯箱 | 刷乘车码机（滴一声）、路线灯箱、下车按铃、蛋蛋（备忘录） |
| `park-restroom` | **公园银杏步道** | `egghero.glb`、GLB 加载器、动森 UI、相机/表情引擎 | 1. `park-auntie.glb`（保洁阿姨）<br>2. `ginkgo-tree.glb`（微缩轻黏土银杏树丛） | 木质步道护栏、石阶与草坪台座、木质指路牌框、长椅、远景黄滑梯与红房子微缩剪影、金秋斑驳银杏叶影 | 指路木牌、纸巾盒/手机便签、远处红房子方向指示、蛋蛋 |

---

## 十、新对话「一键启动提示词」（直接复制发到新对话）

```text
请先读取 d:\EggHero2.0\docs\workflows\rehearsal-3d-scene-pipeline.md，我们今天沿着纸艺奶茶店已经跑通的「纯 3D 动森×手工轻黏土 + 混元 3D V3.6 + Blender 5.2.5 Cycles 烘焙 + Three.js + 动森云朵 UI」整套管线，搭建下一个预演场景：【填：17 路公交车（bus-route） 或 公园银杏步道（park-restroom）】。

请按手册步骤推进，严格遵守：
1. 绝不使用 Three.js 基础球体/圆柱体拼人物或有机植物；蛋蛋直接复用现有的 frontend/public/models/egghero.glb。
2. 先帮我输出本场景的「GPT 生图清单与定制提示词」（16:9 定调主图 + 混元 3D 专用 NPC 白底正视图 + 四态透明表情贴片 + 必要的有机道具白底图），等我生好图并走混元 3D V3.6 导出 GLB 发给你后，再进入 Blender 清洗与 Cycles 烘焙。
3. 后续每个阶段完成后都要执行 npm.cmd --prefix frontend run typecheck/build 并在真实浏览器中截图对照定调图验收。
```
