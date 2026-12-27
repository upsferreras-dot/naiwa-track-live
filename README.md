# 严苛训练 | 奶蛙互动跑步直播间

基于 **Three.js + TypeScript + Vite + Node.js** 构建的 9:16 竖屏 3D 互动跑步直播间原型，已升级接入 **`NaiwaFrog_3D_OpenSource` 第九版（`naiwa_v9.glb`）** 完整骨骼蒙皮与表情系统（21 根骨骼、35 个 Morph Targets、`奶蛙 · 憋笑红晕` 半透明层、7 段内置动作）。支持观众入场、点赞、评论「666」下奶蛋、5 类礼物联动特写/全队动作及可配置动作 BGM，并在高并发下通过 FIFO 队列与批处理保证画面稳定。

---

## 快速启动

```bash
npm install
npm run dev
```

`npm run dev` 会并行启动：
- **前端开发服务器**（Vite）：`http://127.0.0.1:5173`
- **本地事件网关**（Node HTTP + WebSocket）：`http://127.0.0.1:8787`（`ws://127.0.0.1:8787/ws`）

常用脚本：

| 命令 | 说明 |
| --- | --- |
| `npm run dev` | 同时启动前端页面与本地 WebSocket 网关 |
| `npm run dev:web` | 仅启动前端（可通过 `BroadcastChannel` 与控制台联动） |
| `npm run dev:server` | 仅启动本地网关服务 |
| `npm run typecheck` | TypeScript 类型检查 |
| `npm test` | 运行 Vitest 单元测试 |
| `npm run build` | 类型检查、构建 `dist/` 与编译服务端 `dist-server/` |
| `npm run test:e2e` | 运行无头浏览器 E2E 校验（`tests/e2e/verify.mjs`） |

---

## 礼物与互动玩法表

所有规则由 [`config/rules.json`](config/rules.json) 统一驱动（同时兼容旧版 `玫瑰` / `rose` → `鲜花` / `flower`）：

| 互动 / 礼物 | 价值 | 触发效果 | 内置动作 Clip | 倍速 / 时长 | 并发规则 |
| --- | --- | --- | --- | --- | --- |
| `小心心` | 1 钻 | 个人冲刺特写（可选换装） | `run` | `1.45×` / `1.45s` | 冲刺并发 `3` |
| `人气票` | 1 钻 | 个人冲刺特写 | `run` | `1.45×` / `1.45s` | 冲刺并发 `3` |
| `大啤酒` | 2 钻 | 单人爆笑特写 | `laugh` | `1.0×` / `2.0s` | 单人动作串行 FIFO（并发 `1`） |
| `棒棒糖` | 9 钻 | 单人上掌下拳特写 | `palm_fist` | `1.0×` / `2.67s` | 单人动作串行 FIFO（并发 `1`） |
| `鲜花` | 10 钻 | 全员爆笑广角联动（送礼者领跑） | `laugh` | `1.0×` / `3.0s` | 可叠加延长，上限 `15s` |
| 评论 `666` / `下蛋` / `奶蛋` | 免费 | 天上下奶蛋雨 | — | 250ms 批处理 | 单批上限 `12`，在场上限 `80` |
| 评论 `加入` / 点赞 / 粉丝团 | 免费 | 加入赛道开跑 | 默认 `basePose` (`run`) | — | 赛道上限 `36` + 候补队列 `60` |

内置 7 段骨骼 + Morph Target 动作：`idle`（3s）、`walk`（1s）、`run`（0.5s）、`stifle`（憋笑红晕 2.67s）、`laugh`（爆笑 14s）、`palm_fist`（上掌下拳 2.67s）、`stumble`（踉跄 5.38s）。

---

## 页面与推流用法

### 1. 主舞台与 OBS / 抖音直播伴侣采集

- **预览模式**：`http://127.0.0.1:5173/`（桌面端居中显示 9:16 舞台，右下角提供「控制台」快捷入口）
- **纯净推流模式（无边框 9:16）**：`http://127.0.0.1:5173/?mode=stream`
  - 隐藏右下角控制台按钮，铺满视口供 **OBS Studio** 或 **抖音直播伴侣** 的「浏览器源」直接采集。
  - 推荐浏览器源分辨率：**`1080 × 1920`**（或 `540 × 960`）。
- **调试参数**：
  - `?stats=1`：右上角显示实时 FPS、在场奶蛋数量与当前 BGM 状态（例如 `/?mode=stream&stats=1`）。
  - `?ws=0`：显式禁用 `/ws` 连接，仅使用同源跨标签页 `BroadcastChannel('naiwa-control')`。
  - `?source=live_ws` / `?source=douyin_open`：在右上角显示网关连接状态指示灯。

### 2. 导播与压测控制台（`/control.html`）

打开 `http://127.0.0.1:5173/control.html` 即可在独立标签页或副屏实时操控主舞台（同时通过 `BroadcastChannel('naiwa-control')` 和可选 `/ws` 广播，主端内置去重避免双倍触发）：

- **模拟互动**：观众入场、点赞、加入粉丝团、发送「`666`」触发奶蛋雨、批量 `+6` 名演示奶蛙。
- **5 类礼物与连击（1× / 5× / 10×）**：`小心心`、`人气票`、`大啤酒`、`棒棒糖`、`鲜花`。
- **全队基础姿态切换**：`跑步 (run)` / `慢走 (walk)` / `待机 (idle)`。
- **7 段内置动作一键预览**：`idle` / `walk` / `run` / `stifle` / `laugh` / `palm_fist` / `stumble`（支持 `单人特写` / `全队同步` 切换）。
- **BGM 与音效控制**：音效总开关、`0–100%` BGM 音量滑块、按 `byGift` / `byAction` / `default` 选择目标并支持选取本地音频文件热预览（`blob:` URL）。
- **压测剧本**：轻度（20 条）、中度（80 条）、重度洪峰（300 条）、连击大啤酒排队、`666` 蛋雨风暴。
- **导播控制**：机位（自动导播 / 群像远景 / 低机位反光 / 特写追踪 / 全队广角）、天气（雨夜 / 微雨 / 晴夜）、画质（高 / 均衡 / 流畅）、圣诞帽开关、回合重置。

---

## 自定义动作与礼物 BGM

项目默认**不内嵌任何受版权保护的商业音乐**，[`config/rules.json`](config/rules.json) 中所有 `bgm` URL 初始均为 `null`（零 404 报错）。

1. 将 `.mp3` / `.ogg` / `.wav` 音频文件放入 [`public/audio/bgm/`](public/audio/bgm/README.md) 目录（例如 `public/audio/bgm/laugh.mp3`）。
2. 在 [`config/rules.json`](config/rules.json) 的 `bgm` 字段配置映射（优先级：`byGift` → `byAction` → `defaultUrl`）：

```json
"bgm": {
  "volume": 0.7,
  "fadeMs": 220,
  "duckAmbientRatio": 0.25,
  "defaultUrl": null,
  "byAction": {
    "idle": null,
    "walk": null,
    "run": null,
    "stifle": "/audio/bgm/stifle.mp3",
    "laugh": "/audio/bgm/laugh.mp3",
    "palm_fist": "/audio/bgm/palm_fist.mp3",
    "stumble": "/audio/bgm/stumble.mp3"
  },
  "byGift": {
    "heart": null,
    "ticket": null,
    "beer": null,
    "lollipop": null,
    "flower": null
  }
}
```

3. 播放 BGM 时雨夜环境底噪会按 `duckAmbientRatio` 自动压低，并在动作结束时平滑淡出恢复。也可以直接打开 `/control.html` 通过本地文件热预览即时试听（无需重启服务）。

---

## 3D 资产与非商业版权声明

> [!WARNING]
> **角色模型许可为 CC BY-NC 4.0（仅限非商业用途），商业变现前请务必替换为原创或已获商业授权的角色资产。**

- **奶蛙主体模型**（`public/models/naiwa_v9.glb`，无损复制自 `NaiwaFrog_3D_OpenSource/models/奶蛙.glb`）：
  - **来源仓库**：`NaiwaFrog_3D_OpenSource`（第九版）
  - **作者**：`lanlanyangyang`
  - **开源许可协议**：**CC BY-NC 4.0**（署名 - 非商业性使用 4.0 国际）— [`https://creativecommons.org/licenses/by-nc/4.0/legalcode`](https://creativecommons.org/licenses/by-nc/4.0/legalcode)
  - **本项目所做的修改**：仅做英文文件名拷贝（`naiwa_v9.glb`），未做减面或破坏 Morph Targets；在 Web 端运行时按实测尺寸缩放至 `1.40 m`（脚底 `Y = 0`）、保留 `+Z` 正面朝向、正确配置 `奶蛙 · 憋笑红晕` 半透明顶点色层，并将 `santa_hat.glb` 与皮肤头饰绑定至 `head` 骨骼。
  - **版权提示**：角色形象相关版权归各自权利方所有；本项目不声明对该角色模型享有原创版权，亦不宣称其为 MIT/CC0。
- 详细参数（包围盒、骨骼锚点、7 段动作时长、材质属性）与完整归属说明见 [`public/models/ATTRIBUTION.md`](public/models/ATTRIBUTION.md) 与 [`public/models/stats.json`](public/models/stats.json)。
- `santa_hat.glb`、`naidan_egg.glb` 由本仓库脚本程序化原创建模生成，基础音效由 Web Audio API 纯代码实时合成（默认静音）。
- 如需进一步在 Blender 5.3 中自定义绑定或替换为自有模型，可参考 [`Art/ASSET_GUIDE.md`](Art/ASSET_GUIDE.md)。

---

## 合规接入抖音开放平台官方 Webhook

本仓库**不包含任何非官方抓包、逆向协议或爬虫脚本**。`server/douyinOpenWebhook.ts` 仅提供符合**抖音开放平台官方「直播小玩法」**规范的 Webhook 接收骨架：

- `GET /api/health`：健康检查与在线 WS 客户端计数
- `POST /api/event`：本地调试事件注入接口（接收 `LiveEvent` / `ControlAction` / `ControlEnvelope`）
- `POST /api/douyin/webhook`：官方推送骨架接口，标准化处理 `live_comment`、`live_gift`、`live_like`、`live_fansclub` 四类事件，内置每 IP 令牌桶限流与时间戳防重放校验
- `WS /ws`：向前端与控制台广播归一化事件

环境变量配置参考 `.env.example`：

```bash
PORT=8787
DOUYIN_APP_ID=
DOUYIN_APP_SECRET=
DOUYIN_WEBHOOK_SECRET=
DOUYIN_SIGN_VERIFY=false
```

接入正式线上应用前：
1. 在抖音开放平台完成应用审核与「直播互动/小玩法」官方 `live_data` 推送能力申请。
2. 填入真实的 `DOUYIN_APP_ID`、`DOUYIN_APP_SECRET`、`DOUYIN_WEBHOOK_SECRET`，并将 `DOUYIN_SIGN_VERIFY=true`。
3. 依据当期官方 Webhook 文档核对 `server/douyinOpenWebhook.ts` 中的规范签名串、请求头字段与摘要算法。
