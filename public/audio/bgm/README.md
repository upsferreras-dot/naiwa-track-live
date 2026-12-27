# 动作 / 礼物专属 BGM 放置与配置说明

本目录（`public/audio/bgm/`）用于存放各动作、礼物或默认背景音乐音频文件。默认状态下 **`config/rules.json` 中所有 BGM URL 均为 `null`**，因此不会触发任何音频 404 请求，也不会未经配置自动播放版权音乐。

## 1. 放置音频文件

将你**拥有合法使用权**的音频文件直接放入本目录（推荐 `.mp3`、`.ogg` 或 `.wav`，建议使用英文/数字/下划线文件名，避免路径编码问题）：

```text
public/audio/bgm/
├── README.md
├── default_track.mp3      # 可选：默认跑步循环 BGM
├── laugh.mp3              # 可选：大笑（大啤酒 / 鲜花）
├── palm_fist.mp3          # 可选：上掌下拳（棒棒糖）
├── stifle.mp3             # 可选：憋笑动作
├── stumble.mp3            # 可选：踉跄动作
└── ticket_sprint.mp3      # 可选：指定礼物（人气票）触发
```

在 Vite 开发服务器及 `dist/` 生产构建中，`public/audio/bgm/<文件名>` 会自动通过 **`/audio/bgm/<文件名>`** 对外提供访问。

## 2. 在 `config/rules.json` 中绑定 BGM

打开项目根目录的 `config/rules.json`，在 `bgm` 字段中填写对应路径（留 `null` 表示该项不播放独立 BGM）：

```json
"bgm": {
  "volume": 0.7,
  "fadeMs": 220,
  "duckAmbientRatio": 0.25,
  "defaultUrl": "/audio/bgm/default_track.mp3",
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
    "ticket": "/audio/bgm/ticket_sprint.mp3",
    "beer": null,
    "lollipop": null,
    "flower": null
  }
}
```

### 字段说明

| 字段 | 说明 |
| --- | --- |
| `bgm.volume` | BGM 主音量（`0.0` ~ `1.0`，默认 `0.7`） |
| `bgm.fadeMs` | 切换与淡出时长（毫秒，默认 `220`） |
| `bgm.duckAmbientRatio` | 播放动作/礼物 BGM 时，环境音（如雨声/脚步）压低比例（默认 `0.25`） |
| `bgm.defaultUrl` | 默认背景音乐 URL，留 `null` 则无默认背景音乐 |
| `bgm.byAction` | 按动作片段名绑定（支持 `idle`、`walk`、`run`、`stifle`、`laugh`、`palm_fist`、`stumble`） |
| `bgm.byGift` | 按礼物 key 绑定（支持 `heart`、`ticket`、`beer`、`lollipop`、`flower`）；同时配置时礼物专属音乐优先于动作音乐 |

## 3. 播放与调试提示

1. 浏览器存在自动播放限制：请在主画面开启**声音开关**或点击任意交互按钮后再测试 BGM 播放。
2. 控制台 `/control.html` 中可实时调整 BGM 音量、预览各动作，并支持通过控制命令动态注册/覆盖 `default` / `action` / `gift` 对应的 BGM URL。
3. **版权提示**：请仅放入原创、免版税或已获得直播播放授权的音频文件，勿将受版权保护的商业歌曲提交至公开仓库。
