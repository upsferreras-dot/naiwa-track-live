# 模型资产来源与版权声明（Model Attribution & Non-Commercial Notice）

## 当前主力角色模型：`naiwa_v9.glb`（奶蛙 · 第九版）

- **上游来源**：`lanlanyangyang` / **`NaiwaFrog_3D_OpenSource`**（第九版，`models/奶蛙.glb`）
  - 仓库地址：`https://github.com/lanlanyangyang/NaiwaFrog_3D_OpenSource`
- **原始规格**（无损直拷，保留全部 35 个 Morph Target 与第九版实机校准法线）：
  - 文件体积：`16,312,496 bytes`（SHA-256：`60ACA0C07F809A04FF40B1FC3E62DC50FD52065565776691C7FB3E2B9F49BE6C`）
  - 网格与材质：1 个连体蒙皮网格（`奶蛙 · 连体蒙皮`），2 个 primitive / 材质（`奶蛙 · 原片配色`、`奶蛙 · 憋笑红晕` `alphaMode: BLEND`），`COLOR_0` 为 `VEC4 / UNSIGNED_SHORT` 归一化顶点色
  - 拓扑与绑定：`103,262` 三角面 / `53,133` 顶点、`21` 个骨骼关节、`35` 个 Morph Target
  - 动画片段（7 段）：`idle`（3.0s）、`walk`（1.0s）、`run`（0.5s）、`stifle`（2.67s）、`laugh`（14.0s）、`palm_fist`（2.67s）、`stumble`（5.375s）
- **许可协议**：
  - 作者 `lanlanyangyang` 对其可授权的原创建模成果、生成脚本与自渲染预览采用 **Creative Commons Attribution-NonCommercial 4.0 International (CC BY-NC 4.0)**：
    - 许可全文：<https://creativecommons.org/licenses/by-nc/4.0/legalcode>
  - **非商业限制**：本模型**仅限个人学习、技术研究与非商业用途**使用；不得用于商业产品、付费分发或商业变现直播（商业化前请替换为原创或获明确商业授权的角色资产）。
  - **原角色权利声明**：原形象及其他第三方权利归各自权利方所有；如权利方对展示或分发有异议，请通过上游仓库 GitHub Issues（<https://github.com/lanlanyangyang/NaiwaFrog_3D_OpenSource/issues>）或本仓库维护途径联系处理。
- **本项目所作改动（Modifications）**：
  1. 将 `models/奶蛙.glb` 原样复制为英文文件名 `public/models/naiwa_v9.glb`（内容字节与 SHA-256 完全一致，**未做减面或重烘焙**，完整保留 35 个 Morph Target 与第九版校准法线）。
  2. 在 Web 渲染引擎运行时执行非破坏性缩放与贴地对齐（`scale = 0.87010565`，缩放前 `groundOffsetY = -0.006`，缩放后总高 `1.40 m`、脚底贴合 `Y = 0`、面部朝向 `+Z`、`needsFlipY180 = false`），并支持挂载程序化 `santa_hat.glb` 与皮肤配色/饰品切换。
  3. 详细尺寸、骨骼锚点与动作参数记录于 [`stats.json`](./stats.json)。

---

## 历史备用静态模型：`naiwa_base.glb` / `naiwa_base.fbx`

- **原始文件**：`Art/Inbox/naiwa-refined.glb`（4,802,508 bytes，glTF 2.0，由 `Khronos glTF Blender I/O v5.2.40` 导出）
- **上游来源仓库**：`gyz6666/naiwa-static-model`
- **原始内嵌版权字段（`asset.copyright`）**：
  > `Learning and practice, non-commercial use only. Character rights remain with their respective owners.`
- **许可与使用限制**：非 MIT、非 CC0，仅限学习练习与非商业用途；原角色版权归各自权利方所有。
- **本仓库所做工程加工**（`Art/Blender/prepare_naiwa.py`）：移除父节点 `-50.4°` 旋转并校正 `+2.35°` 使其朝向 `+Z`；缩放至 `1.40 m` 且 `Y = 0` 贴地；智能减面（`143,650` -> `12,137` 三角面）；保留 `COLOR_0` 顶点色与材质参数。

---

## 程序化原创配件模型（本项目脚本生成）

以下两件配饰由 `Art/Blender/prepare_naiwa.py` 在 Blender 5.3 中从零程序化建模生成，不含第三方模型网格或贴图：

- **`santa_hat.glb`**：圣诞红绒面弯尖帽（白色毛绒帽檐 + 红色弯帽 + 白色绒球），原点精确位于帽檐底面中心 `(0, 0, 0)`。
- **`naidan_egg.glb`**：奶蛋造型圆润黄蛋（高 `0.42 m`，亮面黑豆眼 + 小橙嘴弧线），原点位于壳体几何中心 `(0, 0, 0)`，便于滚动与弹跳物理模拟。
