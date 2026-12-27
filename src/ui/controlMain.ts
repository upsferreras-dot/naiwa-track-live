import rulesData from '../../config/rules.json';
import {
  ANIMATION_CLIP_NAMES,
  BASE_POSES,
  CAMERA_MODES,
  GIFT_KEYS,
  QUALITY_TIERS,
  WEATHER_MODES,
  type AnimationClipName,
  type BasePose,
  type CameraMode,
  type ControlAction,
  type ControlEnvelope,
  type GameRules,
  type GiftKey,
  type GiftRule,
  type LiveEvent,
  type QualityTier,
  type StressTestPreset,
  type WeatherMode,
} from '../contracts/index.js';
import { ICON_SVGS, type IconName } from './icons.js';
import { CONTROL_CSS, CONTROL_STYLE_ID, injectStyles } from './styles.js';

const rules = rulesData as GameRules;
const CONTROL_CHANNEL = 'naiwa-control';
const MAX_LOG_ENTRIES = 60;

const RANDOM_NICKNAMES = [
  '熬夜跑王',
  '雨夜奶蛙',
  '小李想下班',
  '跑道第一帅',
  '大啤酒选手',
  '奶茶不加冰',
  '阿强坚持住',
  '蛙系少女',
  '北风呼呼吹',
  '666气氛组',
  '追风小陈',
  '隔壁老周',
  '星星点灯',
  '夜跑小分队',
  '早睡早起失败',
  '番茄炒蛋',
  '快乐打工人',
  '柠檬气泡水',
  '风里雨里跑',
  '加倍猛冲',
];

const CAMERA_LABELS: Record<CameraMode, string> = {
  auto: '自动导播',
  wide: '群像远景',
  low_puddle: '低机位反光',
  closeup: '特写追踪',
  team_hero: '全队广角',
};

const WEATHER_LABELS: Record<WeatherMode, string> = {
  rainy: '雨夜',
  drizzle: '微雨',
  clear_night: '晴夜',
};

const QUALITY_LABELS: Record<QualityTier, string> = {
  high: '高',
  balanced: '均衡',
  lite: '流畅',
};

const BASE_POSE_LABELS: Record<BasePose, string> = {
  run: '跑步 (run)',
  walk: '慢走 (walk)',
  idle: '待机 (idle)',
};

const CLIP_SPECS: ReadonlyArray<{
  clip: AnimationClipName;
  label: string;
  singleDurationSec: number;
  teamDurationSec: number;
}> = [
  { clip: 'idle', label: '待机', singleDurationSec: 2.5, teamDurationSec: 2.5 },
  { clip: 'walk', label: '行走', singleDurationSec: 2.5, teamDurationSec: 2.5 },
  { clip: 'run', label: '跑步', singleDurationSec: 2.5, teamDurationSec: 2.5 },
  { clip: 'stifle', label: '憋笑红晕', singleDurationSec: 2.5, teamDurationSec: 3.0 },
  { clip: 'laugh', label: '爆笑', singleDurationSec: 2.0, teamDurationSec: 3.0 },
  { clip: 'palm_fist', label: '上掌下拳', singleDurationSec: 2.67, teamDurationSec: 2.67 },
  { clip: 'stumble', label: '踉跄', singleDurationSec: 2.2, teamDurationSec: 2.2 },
];

const CLIP_LABELS: Record<AnimationClipName, string> = {
  idle: '待机',
  walk: '行走',
  run: '跑步',
  stifle: '憋笑红晕',
  laugh: '爆笑',
  palm_fist: '上掌下拳',
  stumble: '踉跄',
};

const GIFT_ACTION_LABELS: Record<GiftRule['action'], string> = {
  sprint: '冲刺',
  laugh_single: '爆笑',
  palm_fist_single: '上掌下拳',
  laugh_team: '全员爆笑',
  change_skin: '换角色',
  stifle_single: '憋笑红晕',
  stumble_single: '踉跄',
};

const GIFT_SPECS: ReadonlyArray<{
  key: GiftKey;
  icon: IconName;
  desc: string;
}> = [
  { key: 'heart', icon: 'heart', desc: '触发 1.45× 加速冲刺' },
  { key: 'ticket', icon: 'ticket', desc: '触发 1.45× 加速冲刺' },
  { key: 'beer', icon: 'beer', desc: '单人排队爆笑动作' },
  { key: 'lollipop', icon: 'lollipop', desc: '单人上掌下拳动作' },
  { key: 'flower', icon: 'flower', desc: '全员爆笑联动特效' },
];

const STRESS_PRESETS: ReadonlyArray<{
  preset: StressTestPreset;
  label: string;
  count?: number;
  variant?: 'default' | 'accent' | 'danger';
}> = [
  { preset: 'light', label: '轻度互动 (20条)', count: 20, variant: 'default' },
  { preset: 'medium', label: '中度热场 (80条)', count: 80, variant: 'default' },
  { preset: 'heavy', label: '重度洪峰 (300条)', count: 300, variant: 'danger' },
  { preset: 'burst_gifts', label: '连击大啤酒排队', variant: 'accent' },
  { preset: 'egg_flood', label: '666 蛋雨风暴', variant: 'accent' },
];

type BgmScope = 'action' | 'gift' | 'default';

interface BridgeTransport {
  bcAvailable: boolean;
  wsState: 'connecting' | 'connected' | 'offline';
  send(action: ControlAction): string[];
  reconnectWs(): void;
  dispose(): void;
}

function formatDurationCompact(durationSec?: number): string {
  if (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec <= 0) {
    return '';
  }
  return `${Number(durationSec.toFixed(2))}s`;
}

function createBridge(onStatus: (state: BridgeTransport['wsState']) => void): BridgeTransport {
  const bc =
    typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CONTROL_CHANNEL) : null;

  let ws: WebSocket | null = null;
  let wsState: BridgeTransport['wsState'] = 'offline';
  let retryAttempt = 0;
  let retryTimer: number | null = null;
  let disposed = false;

  const canUseWs =
    typeof window !== 'undefined' &&
    typeof WebSocket !== 'undefined' &&
    (window.location.protocol === 'http:' || window.location.protocol === 'https:');

  const setWsState = (next: BridgeTransport['wsState']): void => {
    if (wsState === next) return;
    wsState = next;
    onStatus(next);
  };

  const clearRetry = (): void => {
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const scheduleReconnect = (): void => {
    if (disposed || !canUseWs) return;
    clearRetry();
    // Gentle exponential backoff (5s -> 10s -> 20s -> 30s) so local-only dev stays quiet
    const delayMs = Math.min(30000, 5000 * 2 ** Math.min(retryAttempt, 3));
    retryAttempt += 1;
    retryTimer = window.setTimeout(() => {
      connectWs();
    }, delayMs);
  };

  const connectWs = (): void => {
    if (disposed || !canUseWs) {
      setWsState('offline');
      return;
    }
    clearRetry();
    if (ws) {
      try {
        ws.onopen = null;
        ws.onclose = null;
        ws.onerror = null;
        ws.close();
      } catch {
        // Ignore close errors from stale sockets
      }
      ws = null;
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws`;
    setWsState('connecting');

    try {
      const socket = new WebSocket(wsUrl);
      ws = socket;

      socket.onopen = () => {
        if (disposed) {
          socket.close();
          return;
        }
        retryAttempt = 0;
        setWsState('connected');
      };

      socket.onclose = () => {
        if (ws === socket) {
          ws = null;
        }
        setWsState('offline');
        scheduleReconnect();
      };

      socket.onerror = () => {
        // Graceful degrade to BroadcastChannel; close handler schedules gentle retry
      };
    } catch {
      setWsState('offline');
      scheduleReconnect();
    }
  };

  connectWs();

  return {
    bcAvailable: bc !== null,
    get wsState() {
      return wsState;
    },
    send(action: ControlAction): string[] {
      const envelope: ControlEnvelope = {
        channel: CONTROL_CHANNEL,
        payload: action,
        timestamp: Date.now(),
      };
      const via: string[] = [];

      if (bc) {
        try {
          bc.postMessage(envelope);
          via.push('BC');
        } catch {
          // Ignore transient BroadcastChannel failure
        }
      }

      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify(envelope));
          via.push('WS');
        } catch {
          // WS dropped mid-flight; BC already delivered
        }
      }

      return via;
    },
    reconnectWs() {
      retryAttempt = 0;
      connectWs();
    },
    dispose() {
      disposed = true;
      clearRetry();
      if (ws) {
        ws.onopen = null;
        ws.onclose = null;
        ws.onerror = null;
        try {
          ws.close();
        } catch {
          // ignore
        }
        ws = null;
      }
      if (bc) {
        bc.close();
      }
    },
  };
}

function stableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function formatClock(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function makeEventId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function pickRandomNickname(): string {
  return RANDOM_NICKNAMES[Math.floor(Math.random() * RANDOM_NICKNAMES.length)] ?? '热心观众';
}

function mountControlConsole(root: HTMLElement): void {
  injectStyles(CONTROL_STYLE_ID, CONTROL_CSS);

  // Local UI state initialized from rules.defaults
  let comboCount: 1 | 5 | 10 = 1;
  let cameraMode: CameraMode = rules.defaults.cameraMode;
  let weatherMode: WeatherMode = rules.defaults.weather;
  let qualityTier: QualityTier = rules.defaults.quality;
  let basePose: BasePose = rules.defaults.basePose;
  let previewScope: 'single' | 'team' = 'single';
  let activePreviewClip: AnimationClipName | null = null;
  let hatEnabled = rules.defaults.hatEnabled;
  let audioEnabled = rules.defaults.audioEnabled;
  let bgmVolume = Math.max(0, Math.min(1, rules.defaults.bgmVolume ?? rules.bgm.volume));
  let bgmScope: BgmScope = 'action';
  let bgmKey = 'laugh';
  let sentTotal = 0;
  let randomUserSeq = 1;
  let autoDemoTimer: number | null = null;
  let autoDemoStep = 0;

  // Track custom BGM preview bindings & object URLs created in this session
  const bgmBindings = new Map<string, { label: string; url: string; isBlob: boolean }>();
  const createdBlobUrls = new Set<string>();
  let volumeEmitTimer: number | null = null;
  let pendingVolumeToEmit: number | null = null;

  const shell = document.createElement('div');
  shell.className = 'nc-shell';

  // ── Header ──
  const header = document.createElement('header');
  header.className = 'nc-header';

  const brand = document.createElement('div');
  brand.className = 'nc-brand';
  const titleEl = document.createElement('h1');
  titleEl.textContent = '严苛训练 · 导播与压测控制台';
  const badge = document.createElement('span');
  badge.className = 'nc-brand-badge';
  badge.textContent = '奶蛙田径场';
  titleEl.appendChild(badge);
  const subEl = document.createElement('p');
  subEl.textContent = '通过 BroadcastChannel (naiwa-control) 与可选 WebSocket (/ws) 实时驱动直播主屏';
  brand.append(titleEl, subEl);

  const headerRight = document.createElement('div');
  headerRight.className = 'nc-header-right';

  const bcChip = document.createElement('span');
  bcChip.className = 'nc-conn-chip';
  const bcDot = document.createElement('span');
  bcDot.className = 'nc-dot';
  const bcLabel = document.createElement('span');
  bcChip.append(bcDot, bcLabel);

  const wsChip = document.createElement('span');
  wsChip.className = 'nc-conn-chip';
  const wsDot = document.createElement('span');
  wsDot.className = 'nc-dot';
  const wsLabel = document.createElement('span');
  wsChip.append(wsDot, wsLabel);

  const reconnectBtn = document.createElement('button');
  reconnectBtn.type = 'button';
  reconnectBtn.className = 'nc-btn small';
  reconnectBtn.textContent = '重连 WS';

  const openStreamLink = document.createElement('a');
  openStreamLink.className = 'nc-link-btn';
  openStreamLink.href = './?mode=stream';
  openStreamLink.target = '_blank';
  openStreamLink.rel = 'noopener';
  const extIcon = document.createElement('span');
  extIcon.innerHTML = ICON_SVGS.external;
  const openText = document.createElement('span');
  openText.textContent = '打开纯净推流窗口';
  openStreamLink.append(extIcon.firstElementChild ?? extIcon, openText);

  const openPreviewLink = document.createElement('a');
  openPreviewLink.className = 'nc-link-btn secondary';
  openPreviewLink.href = './?stats=1';
  openPreviewLink.target = '_blank';
  openPreviewLink.rel = 'noopener';
  openPreviewLink.textContent = '预览 + FPS';

  headerRight.append(bcChip, wsChip, reconnectBtn, openPreviewLink, openStreamLink);
  header.append(brand, headerRight);

  // ── Log helper ──
  const logList = document.createElement('ul');
  logList.className = 'nc-log';
  const emptyLog = document.createElement('li');
  emptyLog.className = 'nc-log-empty';
  emptyLog.textContent = '尚未发出动作。请先打开推流窗口或预览窗口，再点击上方按钮模拟互动。';
  logList.appendChild(emptyLog);

  const sentCountLabel = document.createElement('span');
  sentCountLabel.className = 'nc-card-sub';
  sentCountLabel.textContent = '已发送 0 条';

  const appendLog = (text: string, via: string[]): void => {
    if (emptyLog.parentElement === logList) {
      logList.removeChild(emptyLog);
    }
    sentTotal += 1;
    sentCountLabel.textContent = `已发送 ${sentTotal} 条`;

    const li = document.createElement('li');
    li.className = 'nc-log-item';

    const timeSpan = document.createElement('span');
    timeSpan.className = 'nc-log-time';
    timeSpan.textContent = formatClock(Date.now());

    const viaSpan = document.createElement('span');
    viaSpan.className = 'nc-log-via';
    viaSpan.textContent = via.length > 0 ? via.join('+') : 'NONE';

    const msgSpan = document.createElement('span');
    msgSpan.className = 'nc-log-text';
    msgSpan.textContent = text;

    li.append(timeSpan, viaSpan, msgSpan);
    logList.prepend(li);

    while (logList.children.length > MAX_LOG_ENTRIES) {
      const last = logList.lastElementChild;
      if (last) logList.removeChild(last);
    }
  };

  const updateWsChip = (state: BridgeTransport['wsState']): void => {
    if (state === 'connected') {
      wsChip.dataset.state = 'ok';
      wsLabel.textContent = 'WS: 已连接';
    } else if (state === 'connecting') {
      wsChip.dataset.state = 'warn';
      wsLabel.textContent = 'WS: 连接中';
    } else {
      wsChip.dataset.state = 'off';
      wsLabel.textContent = 'WS: 未连接 (仅本地)';
    }
  };

  const bridge = createBridge(updateWsChip);
  bcChip.dataset.state = bridge.bcAvailable ? 'ok' : 'off';
  bcLabel.textContent = bridge.bcAvailable ? 'BC: 已就绪' : 'BC: 不支持';
  updateWsChip(bridge.wsState);

  reconnectBtn.addEventListener('click', () => {
    bridge.reconnectWs();
  });

  const dispatch = (action: ControlAction, summary: string): void => {
    const via = bridge.send(action);
    appendLog(summary, via);
  };

  // ── Main 2-column grid ──
  const grid = document.createElement('div');
  grid.className = 'nc-grid';

  const leftCol = document.createElement('div');
  leftCol.className = 'nc-col';

  const rightCol = document.createElement('div');
  rightCol.className = 'nc-col';

  // ── Section 1: 实时模拟互动 ──
  const interactCard = document.createElement('section');
  interactCard.className = 'nc-card';

  const interactHead = document.createElement('div');
  interactHead.className = 'nc-card-head';
  const interactTitle = document.createElement('h2');
  interactTitle.className = 'nc-card-title';
  interactTitle.textContent = '实时模拟互动';
  const interactSub = document.createElement('span');
  interactSub.className = 'nc-card-sub';
  interactSub.textContent = '留空昵称将自动随机生成新观众';
  interactHead.append(interactTitle, interactSub);

  const inputRow = document.createElement('div');
  inputRow.className = 'nc-input-row';

  const nickInput = document.createElement('input');
  nickInput.type = 'text';
  nickInput.className = 'nc-input';
  nickInput.maxLength = 24;
  nickInput.placeholder = '输入自定义观众昵称（留空则随机）';

  const randomNickBtn = document.createElement('button');
  randomNickBtn.type = 'button';
  randomNickBtn.className = 'nc-btn';
  randomNickBtn.textContent = '随机昵称';
  randomNickBtn.addEventListener('click', () => {
    nickInput.value = pickRandomNickname();
  });

  const clearNickBtn = document.createElement('button');
  clearNickBtn.type = 'button';
  clearNickBtn.className = 'nc-btn';
  clearNickBtn.textContent = '清空';
  clearNickBtn.addEventListener('click', () => {
    nickInput.value = '';
  });

  inputRow.append(nickInput, randomNickBtn, clearNickBtn);

  const resolveViewer = (): { userId: string; nickname: string } => {
    const custom = nickInput.value.trim();
    if (custom) {
      return {
        userId: `sim_u_${stableHash(custom)}`,
        nickname: custom,
      };
    }
    const nickname = pickRandomNickname();
    const userId = `sim_r_${randomUserSeq}_${Date.now().toString(36).slice(-4)}`;
    randomUserSeq += 1;
    return { userId, nickname };
  };

  const emitLiveEvent = (event: LiveEvent, summary: string): void => {
    dispatch({ kind: 'live_event', event }, summary);
  };

  // Basic interaction buttons
  const actionBtnRow = document.createElement('div');
  actionBtnRow.className = 'nc-btn-row';

  const eggKw = rules.eggRain.commentKeywords[0] ?? '666';

  const basicButtons: ReadonlyArray<{ label: string; cls: string; onClick: () => void }> = [
    {
      label: '观众入场',
      cls: 'nc-btn primary',
      onClick: () => {
        const viewer = resolveViewer();
        emitLiveEvent(
          {
            id: makeEventId('join'),
            type: 'join',
            userId: viewer.userId,
            nickname: viewer.nickname,
            timestamp: Date.now(),
            source: 'mock',
          },
          `入场: ${viewer.nickname}`,
        );
      },
    },
    {
      label: '点赞',
      cls: 'nc-btn',
      onClick: () => {
        const viewer = resolveViewer();
        emitLiveEvent(
          {
            id: makeEventId('like'),
            type: 'like',
            userId: viewer.userId,
            nickname: viewer.nickname,
            likeCount: 1,
            timestamp: Date.now(),
            source: 'mock',
          },
          `点赞: ${viewer.nickname} (+1)`,
        );
      },
    },
    {
      label: '加入粉丝团',
      cls: 'nc-btn',
      onClick: () => {
        const viewer = resolveViewer();
        emitLiveEvent(
          {
            id: makeEventId('fan'),
            type: 'fansclub',
            userId: viewer.userId,
            nickname: viewer.nickname,
            timestamp: Date.now(),
            source: 'mock',
          },
          `加入粉丝团: ${viewer.nickname}`,
        );
      },
    },
    {
      label: `发评论「${eggKw}」下奶蛋`,
      cls: 'nc-btn accent',
      onClick: () => {
        const viewer = resolveViewer();
        emitLiveEvent(
          {
            id: makeEventId('cmt'),
            type: 'comment',
            userId: viewer.userId,
            nickname: viewer.nickname,
            content: eggKw,
            timestamp: Date.now(),
            source: 'mock',
          },
          `评论「${eggKw}」: ${viewer.nickname} → 触发下奶蛋`,
        );
      },
    },
    {
      label: '批量 +6 人',
      cls: 'nc-btn primary',
      onClick: () => {
        dispatch({ kind: 'spawn_demo_pack', count: 6 }, '批量入场 +6 名演示奶蛙');
      },
    },
  ];

  for (const spec of basicButtons) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = spec.cls;
    btn.textContent = spec.label;
    btn.addEventListener('click', spec.onClick);
    actionBtnRow.appendChild(btn);
  }

  // Gift combo selector header
  const giftHead = document.createElement('div');
  giftHead.className = 'nc-card-head';
  const giftLabel = document.createElement('span');
  giftLabel.className = 'nc-group-label';
  giftLabel.textContent = '礼物模拟（5 款礼物 · 点击发送）';

  const comboBar = document.createElement('div');
  comboBar.className = 'nc-combo-bar';
  const comboPrefix = document.createElement('span');
  comboPrefix.className = 'nc-card-sub';
  comboPrefix.style.padding = '0 6px';
  comboPrefix.textContent = '连击';
  comboBar.appendChild(comboPrefix);

  const comboButtons: HTMLButtonElement[] = [];
  for (const mult of [1, 5, 10] as const) {
    const cBtn = document.createElement('button');
    cBtn.type = 'button';
    cBtn.className = 'nc-combo-btn';
    cBtn.dataset.active = String(mult === comboCount);
    cBtn.textContent = `${mult}×`;
    cBtn.addEventListener('click', () => {
      comboCount = mult;
      comboButtons.forEach((b, idx) => {
        b.dataset.active = String(([1, 5, 10][idx] ?? 1) === comboCount);
      });
    });
    comboButtons.push(cBtn);
    comboBar.appendChild(cBtn);
  }
  giftHead.append(giftLabel, comboBar);

  // 5 Gift buttons derived from config/rules.json
  const giftGrid = document.createElement('div');
  giftGrid.className = 'nc-gift-grid';

  for (const spec of GIFT_SPECS) {
    const gRule = rules.gifts[spec.key];
    if (!gRule) continue;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nc-gift-btn';
    btn.dataset.gift = spec.key;

    const iconWrap = document.createElement('span');
    iconWrap.className = 'nc-gift-btn-icon';
    iconWrap.innerHTML = ICON_SVGS[spec.icon];

    const body = document.createElement('div');
    body.className = 'nc-gift-btn-body';
    const title = document.createElement('span');
    title.className = 'nc-gift-btn-title';
    const actionLabel = GIFT_ACTION_LABELS[gRule.action] ?? '';
    const durLabel = formatDurationCompact(gRule.durationSec);
    title.textContent = `${gRule.label} ${actionLabel}${durLabel}`;
    const desc = document.createElement('span');
    desc.className = 'nc-gift-btn-desc';
    desc.textContent = spec.desc;
    body.append(title, desc);

    const price = document.createElement('span');
    price.className = 'nc-gift-btn-price';
    price.textContent = `${gRule.diamonds}钻`;

    btn.append(iconWrap, body, price);
    btn.addEventListener('click', () => {
      const viewer = resolveViewer();
      const count = comboCount;
      const diamonds = gRule.diamonds * count;
      emitLiveEvent(
        {
          id: makeEventId('gift'),
          type: 'gift',
          userId: viewer.userId,
          nickname: viewer.nickname,
          giftKey: spec.key,
          giftName: gRule.label,
          giftCount: count,
          diamondCount: diamonds,
          timestamp: Date.now(),
          source: 'mock',
        },
        `礼物 ${gRule.label} ×${count} (${diamonds}钻) · ${viewer.nickname}`,
      );
    });
    giftGrid.appendChild(btn);
  }

  interactCard.append(interactHead, inputRow, actionBtnRow, giftHead, giftGrid);

  // ── Section 2: 压力测试剧本 ──
  const stressCard = document.createElement('section');
  stressCard.className = 'nc-card';

  const stressHead = document.createElement('div');
  stressHead.className = 'nc-card-head';
  const stressTitle = document.createElement('h2');
  stressTitle.className = 'nc-card-title';
  stressTitle.textContent = '压力测试剧本';
  const stressSub = document.createElement('span');
  stressSub.className = 'nc-card-sub';
  stressSub.textContent = '验证队列限流、蛋雨批处理与渲染帧率稳定性';
  stressHead.append(stressTitle, stressSub);

  const stressGrid = document.createElement('div');
  stressGrid.className = 'nc-stress-grid';

  for (const item of STRESS_PRESETS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className =
      item.variant === 'danger'
        ? 'nc-btn danger'
        : item.variant === 'accent'
          ? 'nc-btn accent'
          : 'nc-btn';
    btn.textContent = item.label;
    btn.addEventListener('click', () => {
      const action: ControlAction =
        item.count !== undefined
          ? { kind: 'stress_test', preset: item.preset, count: item.count }
          : { kind: 'stress_test', preset: item.preset };
      dispatch(action, `压测剧本: ${item.label}`);
    });
    stressGrid.appendChild(btn);
  }

  const stressBtnRow = document.createElement('div');
  stressBtnRow.className = 'nc-btn-row';
  const autoDemoBtn = document.createElement('button');
  autoDemoBtn.type = 'button';
  autoDemoBtn.className = 'nc-btn';
  const stopAutoDemo = (): void => {
    if (autoDemoTimer !== null) {
      window.clearInterval(autoDemoTimer);
      autoDemoTimer = null;
    }
    autoDemoBtn.className = 'nc-btn';
    autoDemoBtn.textContent = '自动演示轮播: 关';
  };
  const runAutoDemoTick = (): void => {
    const step = autoDemoStep % 6;
    autoDemoStep += 1;
    const viewer = resolveViewer();
    if (step === 0) {
      emitLiveEvent(
        { id: makeEventId('auto_cmt'), type: 'comment', userId: viewer.userId, nickname: viewer.nickname, content: eggKw, timestamp: Date.now(), source: 'mock' },
        `[自动演示] ${viewer.nickname} 发评论「${eggKw}」下奶蛋`,
      );
      return;
    }
    const order: GiftKey[] = ['heart', 'lollipop', 'ticket', 'beer', 'flower'];
    const gKey = order[(step - 1) % order.length] ?? 'beer';
    const gRule = rules.gifts[gKey];
    if (!gRule) return;
    emitLiveEvent(
      {
        id: makeEventId('auto_gift'),
        type: 'gift',
        userId: viewer.userId,
        nickname: viewer.nickname,
        giftKey: gKey,
        giftName: gRule.label,
        giftCount: 1,
        diamondCount: gRule.diamonds,
        timestamp: Date.now(),
        source: 'mock',
      },
      `[自动演示] ${viewer.nickname} 送出 ${gRule.label}`,
    );
  };
  stopAutoDemo();
  autoDemoBtn.addEventListener('click', () => {
    if (autoDemoTimer !== null) {
      stopAutoDemo();
      appendLog('已停止自动演示轮播', ['AUTO']);
    } else {
      autoDemoBtn.className = 'nc-btn active';
      autoDemoBtn.textContent = '自动演示轮播: 开 (3.2s/次)';
      appendLog('已开启自动演示轮播（每 3.2s 模拟不同观众下蛋/送礼）', ['AUTO']);
      runAutoDemoTick();
      autoDemoTimer = window.setInterval(runAutoDemoTick, 3200);
    }
  });
  stressBtnRow.appendChild(autoDemoBtn);

  stressCard.append(stressHead, stressBtnRow, stressGrid);

  // ── Section 3 (Left bottom): BGM 与音效控制 ──
  const bgmCard = document.createElement('section');
  bgmCard.className = 'nc-card';

  const bgmHead = document.createElement('div');
  bgmHead.className = 'nc-card-head';
  const bgmTitle = document.createElement('h2');
  bgmTitle.className = 'nc-card-title';
  bgmTitle.textContent = 'BGM 与音效控制';
  const bgmStatusPill = document.createElement('span');
  bgmStatusPill.className = 'nc-bgm-status';
  bgmHead.append(bgmTitle, bgmStatusPill);

  const refreshBgmStatus = (): void => {
    const pct = Math.round(bgmVolume * 100);
    const activeBindingKey = `${bgmScope}:${bgmScope === 'default' ? 'default' : bgmKey}`;
    const current = bgmBindings.get(activeBindingKey);
    const count = bgmBindings.size;
    if (current) {
      bgmStatusPill.dataset.state = 'custom';
      bgmStatusPill.textContent = `${audioEnabled ? '已开启' : '静音'} · ${pct}% · ${current.label} (共${count}条)`;
    } else if (audioEnabled) {
      bgmStatusPill.dataset.state = 'on';
      bgmStatusPill.textContent = count > 0 ? `已开启 · ${pct}% · 自定义${count}条` : `已开启 · ${pct}% · 默认音轨`;
    } else {
      bgmStatusPill.dataset.state = 'off';
      bgmStatusPill.textContent = count > 0 ? `静音 · ${pct}% · 已挂载${count}条` : `静音 · ${pct}%`;
    }
  };

  // Audio toggle + volume slider row
  const sliderRow = document.createElement('div');
  sliderRow.className = 'nc-slider-row';

  const audioBtn = document.createElement('button');
  audioBtn.type = 'button';
  const syncAudioBtn = (): void => {
    audioBtn.className = audioEnabled ? 'nc-btn active' : 'nc-btn';
    audioBtn.textContent = `音效: ${audioEnabled ? '开' : '关'}`;
  };
  syncAudioBtn();
  audioBtn.addEventListener('click', () => {
    audioEnabled = !audioEnabled;
    syncAudioBtn();
    refreshBgmStatus();
    dispatch(
      { kind: 'set_audio', enabled: audioEnabled },
      `音效 → ${audioEnabled ? '开启' : '静音'}`,
    );
  });

  const sliderWrap = document.createElement('div');
  sliderWrap.className = 'nc-slider-wrap';
  const sliderLbl = document.createElement('span');
  sliderLbl.className = 'nc-slider-label';
  sliderLbl.textContent = 'BGM 音量';

  const volumeSlider = document.createElement('input');
  volumeSlider.type = 'range';
  volumeSlider.className = 'nc-range';
  volumeSlider.min = '0';
  volumeSlider.max = '100';
  volumeSlider.step = '1';
  volumeSlider.value = String(Math.round(bgmVolume * 100));

  const volumeValue = document.createElement('span');
  volumeValue.className = 'nc-slider-value';
  volumeValue.textContent = `${Math.round(bgmVolume * 100)}%`;

  const flushVolumeEmit = (logIt: boolean): void => {
    if (volumeEmitTimer !== null) {
      window.clearTimeout(volumeEmitTimer);
      volumeEmitTimer = null;
    }
    const val = pendingVolumeToEmit ?? bgmVolume;
    pendingVolumeToEmit = null;
    if (logIt) {
      dispatch({ kind: 'set_bgm_volume', volume: val }, `BGM 音量 → ${Math.round(val * 100)}%`);
    } else {
      bridge.send({ kind: 'set_bgm_volume', volume: val });
    }
  };

  volumeSlider.addEventListener('input', () => {
    const pct = Math.max(0, Math.min(100, Number(volumeSlider.value) || 0));
    bgmVolume = Number((pct / 100).toFixed(2));
    volumeValue.textContent = `${pct}%`;
    refreshBgmStatus();
    pendingVolumeToEmit = bgmVolume;
    if (volumeEmitTimer === null) {
      volumeEmitTimer = window.setTimeout(() => flushVolumeEmit(false), 60);
    }
  });

  volumeSlider.addEventListener('change', () => {
    const pct = Math.max(0, Math.min(100, Number(volumeSlider.value) || 0));
    bgmVolume = Number((pct / 100).toFixed(2));
    pendingVolumeToEmit = bgmVolume;
    flushVolumeEmit(true);
  });

  sliderWrap.append(sliderLbl, volumeSlider, volumeValue);
  sliderRow.append(audioBtn, sliderWrap);

  // Subtle BGM target selector + local file / URL hot-preview
  const bgmBindBox = document.createElement('div');
  bgmBindBox.className = 'nc-bgm-bind';
  bgmBindBox.dataset.dragging = 'false';

  const bgmTargetRow = document.createElement('div');
  bgmTargetRow.className = 'nc-bgm-row';

  const scopeSelect = document.createElement('select');
  scopeSelect.className = 'nc-select';
  const scopeOptions: ReadonlyArray<{ value: BgmScope; label: string }> = [
    { value: 'action', label: '按动作 (byAction)' },
    { value: 'gift', label: '按礼物 (byGift)' },
    { value: 'default', label: '默认背景 (default)' },
  ];
  for (const opt of scopeOptions) {
    const o = document.createElement('option');
    o.value = opt.value;
    o.textContent = opt.label;
    scopeSelect.appendChild(o);
  }
  scopeSelect.value = bgmScope;

  const keySelect = document.createElement('select');
  keySelect.className = 'nc-select';

  const populateBgmKeyOptions = (): void => {
    keySelect.innerHTML = '';
    if (bgmScope === 'action') {
      keySelect.disabled = false;
      for (const clip of ANIMATION_CLIP_NAMES) {
        const o = document.createElement('option');
        o.value = clip;
        o.textContent = `${CLIP_LABELS[clip]} (${clip})`;
        keySelect.appendChild(o);
      }
      if (!ANIMATION_CLIP_NAMES.includes(bgmKey as AnimationClipName)) {
        bgmKey = 'laugh';
      }
      keySelect.value = bgmKey;
    } else if (bgmScope === 'gift') {
      keySelect.disabled = false;
      for (const gKey of GIFT_KEYS) {
        const o = document.createElement('option');
        o.value = gKey;
        o.textContent = `${rules.gifts[gKey]?.label ?? gKey} (${gKey})`;
        keySelect.appendChild(o);
      }
      if (!GIFT_KEYS.includes(bgmKey as GiftKey)) {
        bgmKey = 'beer';
      }
      keySelect.value = bgmKey;
    } else {
      const o = document.createElement('option');
      o.value = 'default';
      o.textContent = '全局默认音轨 (default)';
      keySelect.appendChild(o);
      keySelect.value = 'default';
      keySelect.disabled = true;
      bgmKey = 'default';
    }
  };

  scopeSelect.addEventListener('change', () => {
    bgmScope = scopeSelect.value as BgmScope;
    populateBgmKeyOptions();
    refreshBgmStatus();
  });

  keySelect.addEventListener('change', () => {
    bgmKey = keySelect.value;
    refreshBgmStatus();
  });

  populateBgmKeyOptions();

  const fileLabel = document.createElement('label');
  fileLabel.className = 'nc-file-label';
  fileLabel.textContent = '选择本地音频';
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.className = 'nc-file-input';
  fileInput.accept = 'audio/*';
  fileLabel.appendChild(fileInput);

  const clearBgmBtn = document.createElement('button');
  clearBgmBtn.type = 'button';
  clearBgmBtn.className = 'nc-btn small';
  clearBgmBtn.textContent = '清除绑定';

  bgmTargetRow.append(scopeSelect, keySelect, fileLabel, clearBgmBtn);

  const bgmUrlRow = document.createElement('div');
  bgmUrlRow.className = 'nc-bgm-row';

  const bgmUrlInput = document.createElement('input');
  bgmUrlInput.type = 'text';
  bgmUrlInput.className = 'nc-input';
  bgmUrlInput.placeholder = '输入音频 URL（例如 /audio/bgm/laugh.mp3 或 https://...）或直接拖拽音频到此';

  const applyUrlBtn = document.createElement('button');
  applyUrlBtn.type = 'button';
  applyUrlBtn.className = 'nc-btn primary small';
  applyUrlBtn.textContent = '应用 URL';

  const applyBgmBinding = (url: string | null, label: string, isBlob: boolean): void => {
    const resolvedKey = bgmScope === 'default' ? 'default' : bgmKey;
    const mapKey = `${bgmScope}:${resolvedKey}`;
    if (url === null) {
      bgmBindings.delete(mapKey);
      dispatch(
        { kind: 'set_bgm_url', scope: bgmScope, key: resolvedKey, url: null },
        `BGM 解除绑定 [${bgmScope}:${resolvedKey}]`,
      );
    } else {
      bgmBindings.set(mapKey, { label, url, isBlob });
      dispatch(
        { kind: 'set_bgm_url', scope: bgmScope, key: resolvedKey, url },
        `BGM 热预览 [${bgmScope}:${resolvedKey}] ← ${label}`,
      );
    }
    refreshBgmStatus();
  };

  const loadLocalAudioFile = (file: File): void => {
    const blobUrl = URL.createObjectURL(file);
    createdBlobUrls.add(blobUrl);
    bgmUrlInput.value = file.name;
    applyBgmBinding(blobUrl, file.name, true);
    if (!audioEnabled) {
      appendLog('提示：当前处于静音状态，请点击「音效: 关 → 开」并在主画面点击一次以解锁浏览器播放', ['TIP']);
    }
  };

  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) {
      loadLocalAudioFile(file);
    }
    fileInput.value = '';
  });

  applyUrlBtn.addEventListener('click', () => {
    const raw = bgmUrlInput.value.trim();
    if (!raw) return;
    if (/^[a-zA-Z]:[\\/]/.test(raw) || raw.startsWith('file://')) {
      appendLog('浏览器安全限制无法直接读取本地路径，请点「选择本地音频」或放到 public/audio/bgm/ 后填 /audio/bgm/文件名.mp3', ['ERR']);
      return;
    }
    const label = raw.length > 36 ? `${raw.slice(0, 33)}...` : raw;
    applyBgmBinding(raw, label, false);
    if (!audioEnabled) {
      appendLog('提示：当前处于静音状态，请点击「音效: 关 → 开」并在主画面点击一次以解锁浏览器播放', ['TIP']);
    }
  });

  clearBgmBtn.addEventListener('click', () => {
    bgmUrlInput.value = '';
    applyBgmBinding(null, '', false);
  });

  // Drag-and-drop local audio hot preview
  bgmBindBox.addEventListener('dragover', (e) => {
    e.preventDefault();
    bgmBindBox.dataset.dragging = 'true';
  });
  bgmBindBox.addEventListener('dragleave', () => {
    bgmBindBox.dataset.dragging = 'false';
  });
  bgmBindBox.addEventListener('drop', (e) => {
    e.preventDefault();
    bgmBindBox.dataset.dragging = 'false';
    const file = e.dataTransfer?.files?.[0];
    if (file && (file.type.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|aac|flac|webm)$/i.test(file.name))) {
      loadLocalAudioFile(file);
    }
  });

  bgmUrlRow.append(bgmUrlInput, applyUrlBtn);
  const bgmHint = document.createElement('p');
  bgmHint.className = 'nc-hint';
  bgmHint.textContent =
    '本地音频通过 blob: URL 热预览，仅在同源浏览器标签页（BroadcastChannel）内有效；上线前请写入 config/rules.json 的 bgm 配置。';

  bgmBindBox.append(bgmTargetRow, bgmUrlRow, bgmHint);
  bgmCard.append(bgmHead, sliderRow, bgmBindBox);
  refreshBgmStatus();

  leftCol.append(interactCard, stressCard, bgmCard);

  // ── Helper to build segmented selector group ──
  function buildSegGroup<T extends string>(
    labelText: string,
    values: readonly T[],
    labels: Record<T, string>,
    initial: T,
    onSelect: (value: T) => void,
  ): HTMLDivElement {
    const group = document.createElement('div');
    group.className = 'nc-group';
    const lbl = document.createElement('div');
    lbl.className = 'nc-group-label';
    lbl.textContent = labelText;

    const row = document.createElement('div');
    row.className = 'nc-seg-group';
    const buttons: Array<{ value: T; el: HTMLButtonElement }> = [];

    for (const val of values) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'nc-seg-btn';
      b.textContent = labels[val];
      b.dataset.active = String(val === initial);
      b.addEventListener('click', () => {
        for (const item of buttons) {
          item.el.dataset.active = String(item.value === val);
        }
        onSelect(val);
      });
      buttons.push({ value: val, el: b });
      row.appendChild(b);
    }

    group.append(lbl, row);
    return group;
  }

  // ── Section 4 (Right top): 姿态与 7 段内置动作一键预览 ──
  const animCard = document.createElement('section');
  animCard.className = 'nc-card';

  const animHead = document.createElement('div');
  animHead.className = 'nc-card-head';
  const animTitle = document.createElement('h2');
  animTitle.className = 'nc-card-title';
  animTitle.textContent = '姿态与 7 段动作预览';
  const animSub = document.createElement('span');
  animSub.className = 'nc-card-sub';
  animSub.textContent = '直连角色骨架内置动作片段';
  animHead.append(animTitle, animSub);

  const basePoseGroup = buildSegGroup(
    '全队基础姿态切换',
    BASE_POSES,
    BASE_POSE_LABELS,
    basePose,
    (pose) => {
      basePose = pose;
      dispatch({ kind: 'set_base_pose', pose }, `全队基础姿态 → ${BASE_POSE_LABELS[pose]}`);
    },
  );

  // Preview scope bar + 7 clip buttons
  const previewHeader = document.createElement('div');
  previewHeader.className = 'nc-card-head';
  const previewLabel = document.createElement('span');
  previewLabel.className = 'nc-group-label';
  previewLabel.textContent = '7 段内置动作一键预览';

  const scopeToggle = document.createElement('div');
  scopeToggle.className = 'nc-combo-bar';
  const scopeBtnSingle = document.createElement('button');
  scopeBtnSingle.type = 'button';
  scopeBtnSingle.className = 'nc-combo-btn';
  scopeBtnSingle.textContent = '单人特写';
  const scopeBtnTeam = document.createElement('button');
  scopeBtnTeam.type = 'button';
  scopeBtnTeam.className = 'nc-combo-btn';
  scopeBtnTeam.textContent = '全队同步';

  const syncScopeButtons = (): void => {
    scopeBtnSingle.dataset.active = String(previewScope === 'single');
    scopeBtnTeam.dataset.active = String(previewScope === 'team');
  };
  syncScopeButtons();

  const clipMetaEls: Array<{ spec: (typeof CLIP_SPECS)[number]; metaEl: HTMLSpanElement }> = [];
  const updateClipMetaTexts = (): void => {
    for (const item of clipMetaEls) {
      const dur =
        previewScope === 'team' ? item.spec.teamDurationSec : item.spec.singleDurationSec;
      item.metaEl.textContent = `${item.spec.clip} · ${formatDurationCompact(dur)}`;
    }
  };

  scopeBtnSingle.addEventListener('click', () => {
    previewScope = 'single';
    syncScopeButtons();
    updateClipMetaTexts();
  });
  scopeBtnTeam.addEventListener('click', () => {
    previewScope = 'team';
    syncScopeButtons();
    updateClipMetaTexts();
  });

  scopeToggle.append(scopeBtnSingle, scopeBtnTeam);
  previewHeader.append(previewLabel, scopeToggle);

  const previewGrid = document.createElement('div');
  previewGrid.className = 'nc-preview-grid';
  const clipButtons: Array<{ clip: AnimationClipName; el: HTMLButtonElement }> = [];

  for (const spec of CLIP_SPECS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nc-clip-btn';
    btn.dataset.active = String(spec.clip === activePreviewClip);

    const nameEl = document.createElement('span');
    nameEl.className = 'nc-clip-name';
    nameEl.textContent = spec.label;

    const metaEl = document.createElement('span');
    metaEl.className = 'nc-clip-meta';
    clipMetaEls.push({ spec, metaEl });

    btn.append(nameEl, metaEl);
    btn.addEventListener('click', () => {
      activePreviewClip = spec.clip;
      for (const item of clipButtons) {
        item.el.dataset.active = String(item.clip === activePreviewClip);
      }
      const durationSec = previewScope === 'team' ? spec.teamDurationSec : spec.singleDurationSec;
      const scopeLabel = previewScope === 'team' ? '全队同步' : '单人特写';
      dispatch(
        {
          kind: 'preview_action',
          action: spec.clip,
          scope: previewScope,
          durationSec,
        },
        `预览动作 [${scopeLabel}] ${spec.label} (${spec.clip}) ${formatDurationCompact(durationSec)}`,
      );
    });
    clipButtons.push({ clip: spec.clip, el: btn });
    previewGrid.appendChild(btn);
  }
  updateClipMetaTexts();

  animCard.append(animHead, basePoseGroup, previewHeader, previewGrid);

  // ── Section 5: 导播与画面控制 ──
  const directorCard = document.createElement('section');
  directorCard.className = 'nc-card';

  const dirHead = document.createElement('div');
  dirHead.className = 'nc-card-head';
  const dirTitle = document.createElement('h2');
  dirTitle.className = 'nc-card-title';
  dirTitle.textContent = '导播与画面控制';
  const dirSub = document.createElement('span');
  dirSub.className = 'nc-card-sub';
  dirSub.textContent = '即时切换镜头、天气与画质';
  dirHead.append(dirTitle, dirSub);

  const cameraGroup = buildSegGroup('镜头模式', CAMERA_MODES, CAMERA_LABELS, cameraMode, (mode) => {
    cameraMode = mode;
    dispatch({ kind: 'set_camera', mode }, `切换镜头 → ${CAMERA_LABELS[mode]}`);
  });

  const weatherGroup = buildSegGroup(
    '天气氛围',
    WEATHER_MODES,
    WEATHER_LABELS,
    weatherMode,
    (weather) => {
      weatherMode = weather;
      dispatch({ kind: 'set_weather', weather }, `切换天气 → ${WEATHER_LABELS[weather]}`);
    },
  );

  const qualityGroup = buildSegGroup(
    '画质档位',
    QUALITY_TIERS,
    QUALITY_LABELS,
    qualityTier,
    (quality) => {
      qualityTier = quality;
      dispatch({ kind: 'set_quality', quality }, `切换画质 → ${QUALITY_LABELS[quality]}`);
    },
  );

  // Switches & Reset round
  const switchGroup = document.createElement('div');
  switchGroup.className = 'nc-group';
  const switchLbl = document.createElement('div');
  switchLbl.className = 'nc-group-label';
  switchLbl.textContent = '开关与回合';

  const switchRow = document.createElement('div');
  switchRow.className = 'nc-btn-row';

  const hatBtn = document.createElement('button');
  hatBtn.type = 'button';
  const syncHatBtn = (): void => {
    hatBtn.className = hatEnabled ? 'nc-btn active' : 'nc-btn';
    hatBtn.textContent = `圣诞帽: ${hatEnabled ? '开' : '关'}`;
  };
  syncHatBtn();
  hatBtn.addEventListener('click', () => {
    hatEnabled = !hatEnabled;
    syncHatBtn();
    dispatch({ kind: 'set_hat', enabled: hatEnabled }, `圣诞帽 → ${hatEnabled ? '开启' : '关闭'}`);
  });

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'nc-btn danger';
  resetBtn.textContent = '重置回合';
  resetBtn.addEventListener('click', () => {
    dispatch({ kind: 'reset_round' }, '重置回合（清空当前排队并开始新回合）');
  });

  switchRow.append(hatBtn, resetBtn);
  switchGroup.append(switchLbl, switchRow);

  directorCard.append(dirHead, cameraGroup, weatherGroup, qualityGroup, switchGroup);

  // ── Section 6: 最近动作日志 ──
  const logCard = document.createElement('section');
  logCard.className = 'nc-card';

  const logHead = document.createElement('div');
  logHead.className = 'nc-card-head';
  const logTitle = document.createElement('h2');
  logTitle.className = 'nc-card-title';
  logTitle.textContent = '最近发出动作日志';

  const logActions = document.createElement('div');
  logActions.className = 'nc-btn-row';
  logActions.style.alignItems = 'center';

  const clearLogBtn = document.createElement('button');
  clearLogBtn.type = 'button';
  clearLogBtn.className = 'nc-btn small';
  clearLogBtn.textContent = '清空日志';
  clearLogBtn.addEventListener('click', () => {
    logList.innerHTML = '';
    logList.appendChild(emptyLog);
  });

  logActions.append(sentCountLabel, clearLogBtn);
  logHead.append(logTitle, logActions);
  logCard.append(logHead, logList);

  rightCol.append(animCard, directorCard, logCard);
  grid.append(leftCol, rightCol);

  // ── Footer hint ──
  const footer = document.createElement('footer');
  footer.className = 'nc-footer';
  const tipLeft = document.createElement('span');
  tipLeft.textContent =
    '提示：无网关时控制台仅通过 BroadcastChannel 与同源主屏标签页通信；启动 Node 网关后自动升级双通道 (/ws)。';
  const tipRight = document.createElement('span');
  tipRight.textContent = `上限 ${rules.maxActiveRunners} 人 · 单回合 ${rules.roundDurationSec}s · 最大蛋数 ${rules.maxEggs}`;
  footer.append(tipLeft, tipRight);

  shell.append(header, grid, footer);
  root.appendChild(shell);

  window.addEventListener('beforeunload', () => {
    stopAutoDemo();
    if (volumeEmitTimer !== null) {
      window.clearTimeout(volumeEmitTimer);
      volumeEmitTimer = null;
    }
    for (const url of createdBlobUrls) {
      URL.revokeObjectURL(url);
    }
    createdBlobUrls.clear();
    bridge.dispose();
  });
}

const controlRoot = document.getElementById('control-app');
if (controlRoot) {
  mountControlConsole(controlRoot);
}
