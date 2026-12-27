# 奶蛙 3D 资产进阶绑定与 Mixamo 动画替换指南

当前项目使用的 `public/models/naiwa_base.glb` 是**无骨骼的静态减面网格**（由 `Art/Blender/prepare_naiwa.py` 在 Blender 5.3 中从 `Art/Inbox/naiwa-refined.glb` 自动处理并导出）。如果你想为奶蛙加入真实骨骼蒙皮与 `Running` / `Fast Run` / `Silly Dance` 等 Mixamo 动作，可按本指南在 **Blender 5.3** 中完成。

> **合规提醒**：`naiwa-refined.glb` 与 `naiwa_base.fbx` 仅限非商业学习练习使用，角色版权归各自权利方所有（详见 `public/models/ATTRIBUTION.md`）。

---

## 一、推荐输入文件

- **高精度重编辑**：`Art/Inbox/naiwa-refined.glb`（143,650 三角面，保留 `BellyPress`、`GazeX`、`GazeY` 等 Morph Target 形态键，适合先调整姿势再减面）。
- **直接绑定快速流**：`public/models/naiwa_base.fbx`（已对齐 glTF/Unity `+Z` 正面、`Y` 轴朝上、身高 `1.40 m`、脚底贴地 `Y = 0`、12,137 三角面，已保留顶点色）。

---

## 二、在 Blender 5.3 中将“抱肚手势”抬起为 A-Pose

Mixamo 自动绑定器（Auto-Rigger）要求双臂与躯干之间有清晰空隙，而原始奶蛙双手贴在肚子上。如果直接上传 Mixamo，**手臂骨骼会把肚子皮肉拉扯撕裂**。

### 操作步骤：

1. **打开文件与检查朝向**
   - 在 Blender 5.3 中 `File -> Import -> FBX (.fbx)` 导入 `public/models/naiwa_base.fbx`（或打开 `Art/Blender/naiwa_base.blend`）。
   - 按 `Numpad 1` 进入正视图，确认奶蛙正面直视镜头（Blender `-Y` 方向）。

2. **清理形态键（若使用原始 `naiwa-refined.glb`）**
   - 若打算重新减面，先在 `Object Data Properties -> Shape Keys` 中点击 `Delete All Shape Keys`，否则 `Decimate` 修改器无法应用。
   - **重要**：减面时建议像 `prepare_naiwa.py` 一样先将 `Mouth cavity` 材质面片分离出来保护，减面完毕再 `Ctrl + J` 合并，避免嘴部锯齿。

3. **开启 X 轴镜像雕刻/编辑，抬起双臂（形成 A-Pose）**
   - 选中 `Naiwa_Body`，切换到 **Edit Mode**，或在 **Sculpt Mode** 中开启顶部 `X` 镜像对称。
   - 用 `Grab` 笔刷或 `Proportional Editing (O)`（衰减设为 `Smooth`，仅选中手腕/手指区域后按 `R` 旋转抬臂）：
     - 先用套索工具（`Box/Lasso Select`）精细选中**手部棕色 4 指与前臂**顶点（尽量不要选到白色肚皮顶点！）。
     - 若手部顶点与肚皮顶点**未缝合**，先选一个手指顶点按 `L`（Select Linked）看能否独立选中手臂；若连成一体，请在 **Edit Mode** 中按 `X` 视图放大，确认手臂与肚皮之间没有粘连面，必要时沿贴合线做 `Rip (V)` 并简单补洞 `F`（保持顶点色）。
     - 将双臂外展并微抬，与躯干夹角约 **35°～45°（经典 A-Pose）**，手掌略朝下，五指/四指自然舒展。
     - 双脚保持略分开、脚掌平贴 `Z = 0` 地面。

4. **检查顶点色未丢失**
   - 切换着色模式到 `Material Preview`，确认金色皮肤、奶油白肚皮、深棕手脚、橄榄绿眼睛和深绿瞳孔颜色都正常。

---

## 三、清理权重并检查“肚子不撕裂”

无论是自动绑定后还是导入 Mixamo 蒙皮后，圆胖肚蛙最容易出现“抬手带动肚皮凹陷/拉丝”。

1. 在 **Object Mode** 依次选中 `Naiwa_Body`、`Eye.L`、`Eye.R`、`Pupil.L`、`Pupil.R` 和骨架，按 `Ctrl + P -> With Automatic Weights`（或直接使用 Mixamo 返回的蒙皮结果）。
2. 进入 **Weight Paint** 模式检查核心顶点组：
   - `mixamorig:LeftArm` / `LeftForeArm` / `LeftHand`（及 `Right*`）：**白色肚皮区域必须全部为深蓝（权重 `0.0`）**。可用 `Subtract` 笔刷将溅到肚子上的红/黄权重彻底刷掉，再执行一次 `Weights -> Normalize All`。
   - `mixamorig:Spine` / `Spine1` / `Hips`：肚皮主体主要由脊柱与骨盆控制，保证弯腰和扭臀平滑圆润。
   - **`Eye.L` / `Eye.R` / `Pupil.L` / `Pupil.R`**：千万别让它们被自动权重分散给肩膀！把双眼与瞳孔 100% 权重（纯红 `1.0`）绑定到 **`Head`** 骨骼（或在父子层级直接设为 `Bone Parent` 到 `Head`），这样点头眨眼不会滑位。
3. 进入 **Pose Mode** 测试极端动作：把双手举高、大腿前抬 `90°`、腰部大幅左右扭转，观察肚子边缘与嘴角是否拉丝穿模。

---

## 四、上传 Mixamo 获取动画

1. 将 A-Pose 奶蛙导出为临时 FBX（仅选网格，`Apply Transform` 勾选，`Forward: -Z`、`Up: Y`，**导出时注意保留 Vertex Colors：`Colors: sRGB`**）。
   - *提示*：Mixamo 在预览界面不一定显示顶点色（可能显示为纯白/纯灰），**这不影响骨骼权重与动画**，只要后续把动画动作回导 Blender 合并到保留了 `COLOR_0` 的模型上即可。
2. 访问 [mixamo.com](https://www.mixamo.com/) -> `Upload Character`，上传 FBX。
3. 拖动关键定位点（注意奶蛙脖子短、头与躯干顺滑相连）：
   - **Chin（下巴）**：放在深色嘴缝正下方。
   - **Wrists（手腕）**：放在棕色手掌与黄臂交界处。
   - **Elbows（手肘）**：放在手臂弯曲中点。
   - **Knees（膝盖）**：放在短腿中段偏上一点。
   - **Groin（裆部）**：放在肚皮最下缘两腿分叉处。
   - Skeleton LOD 选 **Standard Skeleton (65)** 或 **No Fingers (25)**（4 指手掌建议用 `No Fingers` 或 `2 Finger Chain`，避免手指抽搐）。
4. 下载以下动画（格式选 `FBX Binary`，`30 FPS`，`Keyframe Reduction: None`）：
   - **`Running`**（勾选 `In Place`！用于常规奔跑）
   - **`Fast Run`**（勾选 `In Place`！用于加速冲刺）
   - **`Silly Dance`**（用于触发彩蛋/胜利魔性舞蹈）
   - *技巧*：第一个动作选 **With Skin** 下载基准蒙皮；后续动作选 **Without Skin** 下载纯动作骨架，文件更小。

---

## 五、在 Blender 5.3 回导顶点色、合并多动作并导出 `.glb`

1. 在 Blender 5.3 导入 Mixamo 的 `Running`（With Skin）作为主骨架与网格。
2. **恢复顶点色**（如果 Mixamo 导出的 FBX 丢失或洗白了 `COLOR_0`）：
   - 同时保留原始有顶点色的 A-Pose 网格与 Mixamo 蒙皮网格。
   - 给原始网格挂上 `Data Transfer` 修改器（或把 Mixamo 的 `Armature` 修改器与顶点组拷贝给原始有 `COLOR_0` 的网格，且保持两者的网格顶点顺序一致）。
   - 检查 `Object Data -> Color Attributes` 仍有 `Color` 且已连入材质 `Principled BSDF -> Base Color`。
3. **合并 `Fast Run` 与 `Silly Dance` 动作到 NLA Track**：
   - 导入另外两个 FBX（Without Skin），在 **Dope Sheet -> Action Editor** 中分别重命名为 `Running`、`FastRun`、`SillyDance`。
   - 点击每个动作的盾牌图标（`Fake User`），或在 **Nonlinear Animation (NLA)** 编辑器中逐个 `Push Down` 为独立轨道（保持不同动作轨道名清晰）。
   - 删除临时导入的多余空骨架，只保留主骨架与 5 个网格（`Naiwa_Body`、`Eye.L`、`Eye.R`、`Pupil.L`、`Pupil.R`）。
4. **导出 `public/models/naiwa_rigged.glb`（或替换 `naiwa_base.glb`）**：
   - `File -> Export -> glTF 2.0 (.glb/.gltf)`
   - 勾选：`Format: glTF Binary (.glb)`、`+Y Up`、`Include -> Selected Objects`
   - `Data -> Mesh -> Vertex Colors`: 设为 **`Material`**（或 **`Active`**），确保 `COLOR_0` 被导出
   - `Animation`: 勾选 `Animation`、`Export Animations Mode: Actions`（或 `NLA Tracks`）
   - `Copyright`: 填入：
     `Learning and practice, non-commercial use only. Character rights remain with their respective owners.`
5. **验收核查清单**：
   - 身高仍为 `1.40 m`，脚底 `minY ≈ 0.000`。
   - 角色正面朝向 glTF **`+Z`**。
   - `COLOR_0` 顶点色与 `baseColorFactor` 全部完好。
   - 总三角面建议控制在 `10,500 – 14,000` 左右，保证 WebGL 实时渲染流畅。
   - 替换完成后，在 `characters-fx` 加载逻辑里通过 `THREE.AnimationMixer` 播放 `Running` / `FastRun` / `SillyDance` 即可！
   - 圣诞帽 `santa_hat.glb` 可直接挂载到 **`mixamorig:Head`** 骨骼节点上，并用 `stats.json` 中的 `headAnchorY` 作为参考偏移微调。
