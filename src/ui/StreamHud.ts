import type {
  AnimationClipName,
  GameRules,
  GiftKey,
  GiftRule,
  HudSnapshot,
  ToastLevel,
} from '../contracts/index.js';
import { ICON_SVGS, type IconName } from './icons.js';
import { HUD_CSS, HUD_STYLE_ID, injectStyles } from './styles.js';

export interface StreamHudOptions {
  /** Overrides auto-detection of `?mode=stream`. */
  streamMode?: boolean;
  /** Overrides auto-detection of `?stats=1`. */
  showStats?: boolean;
  /** Target URL for the non-stream quick control panel link. */
  controlUrl?: string;
}

interface GiftLegendSpec {
  key: GiftKey;
  icon: IconName;
  fallbackAction: string;
}

const GIFT_LEGEND_ORDER: readonly GiftLegendSpec[] = [
  { key: 'heart', icon: 'heart', fallbackAction: '冲刺' },
  { key: 'ticket', icon: 'ticket', fallbackAction: '冲刺' },
  { key: 'beer', icon: 'beer', fallbackAction: '爆笑' },
  { key: 'lollipop', icon: 'lollipop', fallbackAction: '上掌下拳' },
  { key: 'flower', icon: 'flower', fallbackAction: '全员爆笑' },
];

const ACTION_DISPLAY_LABELS: Record<GiftRule['action'], string> = {
  sprint: '冲刺',
  laugh_single: '爆笑',
  palm_fist_single: '上掌下拳',
  laugh_team: '全员爆笑',
  change_skin: '换角色',
  stifle_single: '憋笑红晕',
  stumble_single: '踉跄',
};

const TEAM_ACTION_LABELS: Record<AnimationClipName, string> = {
  idle: '待机',
  walk: '慢走',
  run: '奔跑',
  stifle: '憋笑红晕',
  laugh: '爆笑',
  palm_fist: '上掌下拳',
  stumble: '踉跄',
};

function detectQueryFlag(param: string, expected: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get(param) === expected;
  } catch {
    return false;
  }
}

function formatCountdown(remainingSec: number): string {
  const clamped = Math.max(0, Math.ceil(remainingSec));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatDurationSec(durationSec?: number): string {
  if (typeof durationSec !== 'number' || !Number.isFinite(durationSec) || durationSec <= 0) {
    return '';
  }
  const rounded = Number(durationSec.toFixed(2));
  return `${rounded}s`;
}

function formatGiftRuleAction(rule: GiftRule, fallback: string): string {
  const base = ACTION_DISPLAY_LABELS[rule.action] ?? fallback;
  const dur = formatDurationSec(rule.durationSec);
  return dur ? `${base} ${dur}` : base;
}

function formatJoinTitle(_rules: GameRules): string {
  return '严苛训练 | 点赞和关注加入队伍';
}

/**
 * 9:16 portrait livestream overlay modeled after the "严苛训练 | 奶蛙互动跑步直播间" layout.
 * Mounts a centered 9:16 stage on desktop monitors and fills 100vw x 100vh seamlessly in `?mode=stream`
 * or portrait viewports for borderless OBS / Douyin Live Companion capture.
 */
export class StreamHud {
  private readonly container: HTMLElement;
  private readonly viewportEl: HTMLDivElement;
  private readonly stageEl: HTMLDivElement;
  private readonly hudLayerEl: HTMLDivElement;

  private readonly timerEl: HTMLDivElement;
  private readonly roundBadgeEl: HTMLSpanElement;
  private readonly roundFillEl: HTMLDivElement;

  private readonly queueBadgeEl: HTMLDivElement;
  private readonly queueTextEl: HTMLSpanElement;
  private readonly waitingBadgeEl: HTMLDivElement;
  private readonly singleChipEl: HTMLDivElement;
  private readonly sprintChipEl: HTMLDivElement;
  private readonly teamBannerEl: HTMLDivElement;
  private readonly teamTextEl: HTMLSpanElement;

  private readonly runnerCountEl: HTMLSpanElement;
  private readonly connDotEl: HTMLSpanElement;
  private readonly fpsChipEl: HTMLDivElement;
  private readonly toastEl: HTMLDivElement;

  private readonly streamMode: boolean;
  private readonly showStats: boolean;

  private lastTimerText = '';
  private lastUrgent = false;
  private lastRoundNumber = -1;
  private lastProgressPct = -1;
  private lastQueueDepth = -1;
  private lastWaitingCount = -1;
  private lastSingleCount = -1;
  private lastSprintCount = -1;
  private lastTeamText = '';
  private lastRunnerText = '';
  private lastBasePose = '';
  private lastBgmVolumePct = -1;
  private lastConnShow = false;
  private lastConnState = '';
  private lastFpsText = '';
  private lastFpsTier = '';
  private lastToastMessage: string | null = null;
  private lastToastLevel: ToastLevel = 'info';
  private toastHideTimer: number | null = null;

  constructor(container: HTMLElement, rules: GameRules, options: StreamHudOptions = {}) {
    injectStyles(HUD_STYLE_ID, HUD_CSS);

    this.container = container;
    this.streamMode = options.streamMode ?? detectQueryFlag('mode', 'stream');
    this.showStats = options.showStats ?? detectQueryFlag('stats', '1');
    const controlUrl = options.controlUrl ?? './control.html';

    // Root ambient viewport shell
    this.viewportEl = document.createElement('div');
    this.viewportEl.className = 'nw-viewport';
    this.viewportEl.dataset.streamMode = String(this.streamMode);

    // 9:16 portrait stage container where Three.js canvas will be appended
    this.stageEl = document.createElement('div');
    this.stageEl.className = 'nw-stage';

    // Overlay HUD layer sitting strictly above the WebGL canvas
    this.hudLayerEl = document.createElement('div');
    this.hudLayerEl.className = 'nw-hud-layer';
    this.hudLayerEl.dataset.visible = 'true';

    // ── Top-left rule card & conditional live status stack ──
    const topLeft = document.createElement('div');
    topLeft.className = 'nw-top-left';

    const ruleCard = document.createElement('div');
    ruleCard.className = 'nw-rule-card';

    const titlePill = document.createElement('div');
    titlePill.className = 'nw-title-pill';
    titlePill.textContent = formatJoinTitle(rules);
    ruleCard.appendChild(titlePill);

    const timerRow = document.createElement('div');
    timerRow.className = 'nw-timer-row';

    this.timerEl = document.createElement('div');
    this.timerEl.className = 'nw-timer';
    this.timerEl.dataset.urgent = 'false';
    this.timerEl.textContent = formatCountdown(rules.roundDurationSec);
    timerRow.appendChild(this.timerEl);

    this.roundBadgeEl = document.createElement('span');
    this.roundBadgeEl.className = 'nw-round-badge';
    this.roundBadgeEl.textContent = '第 1 回合';
    timerRow.appendChild(this.roundBadgeEl);

    ruleCard.appendChild(timerRow);

    const roundTrack = document.createElement('div');
    roundTrack.className = 'nw-round-track';
    this.roundFillEl = document.createElement('div');
    this.roundFillEl.className = 'nw-round-fill';
    this.roundFillEl.dataset.urgent = 'false';
    roundTrack.appendChild(this.roundFillEl);
    ruleCard.appendChild(roundTrack);

    const giftList = document.createElement('ul');
    giftList.className = 'nw-gift-list';

    for (const spec of GIFT_LEGEND_ORDER) {
      const rule = rules.gifts[spec.key];
      if (!rule) continue;

      const row = document.createElement('li');
      row.className = 'nw-gift-row';

      const iconEl = document.createElement('span');
      iconEl.className = 'nw-gift-icon';
      iconEl.innerHTML = ICON_SVGS[spec.icon];

      const nameEl = document.createElement('span');
      nameEl.className = 'nw-gift-name';
      nameEl.textContent = rule.label;

      const actionEl = document.createElement('span');
      actionEl.className = 'nw-gift-action';
      actionEl.textContent = formatGiftRuleAction(rule, spec.fallbackAction);

      const priceEl = document.createElement('span');
      priceEl.className = 'nw-gift-price';
      priceEl.textContent = `${rule.diamonds}钻`;

      row.append(iconEl, nameEl, actionEl, priceEl);
      giftList.appendChild(row);
    }

    // Egg rain comment legend row
    const eggKw = rules.eggRain.commentKeywords[0]?.trim() || '666';
    const eggRow = document.createElement('li');
    eggRow.className = 'nw-gift-row';

    const eggIcon = document.createElement('span');
    eggIcon.className = 'nw-gift-icon';
    eggIcon.innerHTML = ICON_SVGS.egg;

    const eggLabel = document.createElement('span');
    eggLabel.className = 'nw-gift-name';
    eggLabel.textContent = `评论 ${eggKw}`;

    const eggAction = document.createElement('span');
    eggAction.className = 'nw-gift-action';
    eggAction.textContent = '天上下奶蛋';

    const eggBadge = document.createElement('span');
    eggBadge.className = 'nw-gift-price nw-cmd-tag';
    eggBadge.textContent = '免费';

    eggRow.append(eggIcon, eggLabel, eggAction, eggBadge);
    giftList.appendChild(eggRow);

    ruleCard.appendChild(giftList);
    topLeft.appendChild(ruleCard);

    // Queue & waiting backlog strip
    const statusStrip = document.createElement('div');
    statusStrip.className = 'nw-status-strip';

    this.queueBadgeEl = document.createElement('div');
    this.queueBadgeEl.className = 'nw-queue-badge';
    this.queueBadgeEl.dataset.active = 'false';
    const pulseDot = document.createElement('span');
    pulseDot.className = 'nw-pulse-dot';
    this.queueTextEl = document.createElement('span');
    this.queueTextEl.textContent = '排队中: 0';
    this.queueBadgeEl.append(pulseDot, this.queueTextEl);

    this.waitingBadgeEl = document.createElement('div');
    this.waitingBadgeEl.className = 'nw-waiting-badge';
    this.waitingBadgeEl.dataset.active = 'false';
    this.waitingBadgeEl.textContent = '候补: 0';

    this.singleChipEl = document.createElement('div');
    this.singleChipEl.className = 'nw-mini-chip';
    this.singleChipEl.dataset.kind = 'single';
    this.singleChipEl.dataset.active = 'false';

    this.sprintChipEl = document.createElement('div');
    this.sprintChipEl.className = 'nw-mini-chip';
    this.sprintChipEl.dataset.kind = 'sprint';
    this.sprintChipEl.dataset.active = 'false';

    statusStrip.append(
      this.queueBadgeEl,
      this.waitingBadgeEl,
      this.singleChipEl,
      this.sprintChipEl,
    );
    topLeft.appendChild(statusStrip);

    // Team action active alert banner
    this.teamBannerEl = document.createElement('div');
    this.teamBannerEl.className = 'nw-team-banner';
    this.teamBannerEl.dataset.active = 'false';
    const teamIcon = document.createElement('span');
    teamIcon.className = 'nw-team-icon';
    teamIcon.innerHTML = ICON_SVGS.flower;
    this.teamTextEl = document.createElement('span');
    this.teamTextEl.textContent = '全队爆笑！剩余 0.0s';
    this.teamBannerEl.append(teamIcon, this.teamTextEl);
    topLeft.appendChild(this.teamBannerEl);

    // ── Top-right micro status pill ──
    const topRight = document.createElement('div');
    topRight.className = 'nw-top-right';

    const microPill = document.createElement('div');
    microPill.className = 'nw-micro-pill';

    this.connDotEl = document.createElement('span');
    this.connDotEl.className = 'nw-conn-dot';
    this.connDotEl.dataset.show = 'false';

    this.runnerCountEl = document.createElement('span');
    this.runnerCountEl.textContent = `人数 0/${rules.maxActiveRunners}`;
    microPill.append(this.connDotEl, this.runnerCountEl);

    this.fpsChipEl = document.createElement('div');
    this.fpsChipEl.className = 'nw-fps-chip';
    this.fpsChipEl.dataset.show = String(this.showStats);
    this.fpsChipEl.textContent = '-- FPS';

    topRight.append(microPill, this.fpsChipEl);

    // ── Bottom-left lightweight event toast ──
    this.toastEl = document.createElement('div');
    this.toastEl.className = 'nw-toast';
    this.toastEl.dataset.visible = 'false';
    this.toastEl.dataset.level = 'info';

    // ── Bottom-right corner control link (strictly hidden in ?mode=stream) ──
    this.hudLayerEl.append(topLeft, topRight, this.toastEl);

    if (!this.streamMode) {
      const controlLink = document.createElement('a');
      controlLink.className = 'nw-control-link';
      controlLink.href = controlUrl;
      controlLink.target = '_blank';
      controlLink.rel = 'noopener';
      controlLink.title = '打开导播与压测控制台';

      const iconWrap = document.createElement('span');
      iconWrap.innerHTML = ICON_SVGS.sliders;
      const label = document.createElement('span');
      label.textContent = '控制台';
      controlLink.append(iconWrap.firstElementChild ?? iconWrap, label);
      this.hudLayerEl.appendChild(controlLink);
    }

    this.stageEl.appendChild(this.hudLayerEl);
    this.viewportEl.appendChild(this.stageEl);
    this.container.appendChild(this.viewportEl);
  }

  /**
   * Returns the 9:16 portrait stage element where the Three.js WebGL canvas should be mounted.
   */
  public getStageElement(): HTMLElement {
    return this.stageEl;
  }

  /**
   * Shows or hides the overlay HUD layer without affecting the underlying 3D stage.
   */
  public setVisible(visible: boolean): void {
    this.hudLayerEl.dataset.visible = String(visible);
  }

  /**
   * Updates overlay fields using diffed DOM writes so 60fps updates stay allocation-light.
   */
  public update(snapshot: HudSnapshot): void {
    // Countdown timer & urgency flash (< 10s)
    const timerText = formatCountdown(snapshot.roundRemainingSec);
    if (timerText !== this.lastTimerText) {
      this.lastTimerText = timerText;
      this.timerEl.textContent = timerText;
    }

    const isUrgent = snapshot.roundRemainingSec > 0 && snapshot.roundRemainingSec <= 10;
    if (isUrgent !== this.lastUrgent) {
      this.lastUrgent = isUrgent;
      const flag = String(isUrgent);
      this.timerEl.dataset.urgent = flag;
      this.roundFillEl.dataset.urgent = flag;
    }

    if (snapshot.roundNumber !== this.lastRoundNumber) {
      this.lastRoundNumber = snapshot.roundNumber;
      this.roundBadgeEl.textContent = `第 ${snapshot.roundNumber} 回合`;
    }

    const duration = snapshot.roundDurationSec > 0 ? snapshot.roundDurationSec : 1;
    const progressPct = Math.round(
      Math.max(0, Math.min(1, snapshot.roundRemainingSec / duration)) * 200,
    );
    if (progressPct !== this.lastProgressPct) {
      this.lastProgressPct = progressPct;
      this.roundFillEl.style.transform = `scaleX(${(progressPct / 200).toFixed(3)})`;
    }

    // Queue backlog badge
    if (snapshot.queueDepth !== this.lastQueueDepth) {
      this.lastQueueDepth = snapshot.queueDepth;
      const active = snapshot.queueDepth > 0;
      this.queueBadgeEl.dataset.active = String(active);
      if (active) {
        this.queueTextEl.textContent = `排队中: ${snapshot.queueDepth}`;
      }
    }

    if (snapshot.waitingCount !== this.lastWaitingCount) {
      this.lastWaitingCount = snapshot.waitingCount;
      const active = snapshot.waitingCount > 0;
      this.waitingBadgeEl.dataset.active = String(active);
      if (active) {
        this.waitingBadgeEl.textContent = `候补: ${snapshot.waitingCount}`;
      }
    }

    if (snapshot.activeSingleActions !== this.lastSingleCount) {
      this.lastSingleCount = snapshot.activeSingleActions;
      const active = snapshot.activeSingleActions > 0;
      this.singleChipEl.dataset.active = String(active);
      if (active) {
        this.singleChipEl.textContent = `动作 ×${snapshot.activeSingleActions}`;
      }
    }

    if (snapshot.activeSprints !== this.lastSprintCount) {
      this.lastSprintCount = snapshot.activeSprints;
      const active = snapshot.activeSprints > 0;
      this.sprintChipEl.dataset.active = String(active);
      if (active) {
        this.sprintChipEl.textContent = `冲刺 ×${snapshot.activeSprints}`;
      }
    }

    // Sync non-visual state attributes for debugging / verification
    if (snapshot.basePose !== this.lastBasePose) {
      this.lastBasePose = snapshot.basePose;
      this.hudLayerEl.dataset.basePose = snapshot.basePose;
    }

    const bgmVolumePct = Math.round(Math.max(0, Math.min(1, snapshot.bgmVolume)) * 100);
    if (bgmVolumePct !== this.lastBgmVolumePct) {
      this.lastBgmVolumePct = bgmVolumePct;
      this.hudLayerEl.dataset.bgmVolume = String(bgmVolumePct);
    }

    // Team action alert banner
    const teamActionLabel = snapshot.activeTeamAction
      ? (TEAM_ACTION_LABELS[snapshot.activeTeamAction] ?? '爆笑')
      : '爆笑';
    const teamActive = snapshot.activeTeamRemainingSec > 0.04;
    const teamText = teamActive
      ? `全队${teamActionLabel}！剩余 ${snapshot.activeTeamRemainingSec.toFixed(1)}s`
      : '';
    if (teamText !== this.lastTeamText) {
      this.lastTeamText = teamText;
      this.teamBannerEl.dataset.active = String(teamActive);
      if (teamActive) {
        this.teamTextEl.textContent = teamText;
      }
    }

    // Top-right runner count & connection dot
    const runnerText = `人数 ${snapshot.activeRunners}/${snapshot.maxRunners}`;
    if (runnerText !== this.lastRunnerText) {
      this.lastRunnerText = runnerText;
      this.runnerCountEl.textContent = runnerText;
    }

    const showConn = snapshot.streamMode !== 'demo';
    if (showConn !== this.lastConnShow) {
      this.lastConnShow = showConn;
      this.connDotEl.dataset.show = String(showConn);
    }
    if (showConn && snapshot.connectionState !== this.lastConnState) {
      this.lastConnState = snapshot.connectionState;
      this.connDotEl.dataset.state = snapshot.connectionState;
    }

    // Optional FPS / egg / BGM chip (`?stats=1`)
    if (this.showStats) {
      const fpsVal = Math.max(0, Math.round(snapshot.fps));
      const parts = [`${fpsVal} FPS`];
      if (snapshot.eggCount > 0) {
        parts.push(`蛋 ${snapshot.eggCount}`);
      }
      if (snapshot.activeBgmLabel) {
        parts.push(`BGM ${snapshot.activeBgmLabel}`);
      } else if (snapshot.audioEnabled) {
        parts.push(`BGM ${bgmVolumePct}%`);
      }
      const fpsText = parts.join(' · ');
      if (fpsText !== this.lastFpsText) {
        this.lastFpsText = fpsText;
        this.fpsChipEl.textContent = fpsText;
      }
      const tier = fpsVal >= 50 ? 'good' : fpsVal >= 30 ? 'mid' : 'low';
      if (tier !== this.lastFpsTier) {
        this.lastFpsTier = tier;
        this.fpsChipEl.dataset.tier = tier;
      }
    }

    // Bottom-left event toast (suppress duplicate team-action toast while the top banner is active)
    const rawToastMsg = snapshot.toastMessage?.trim() || null;
    const isDuplicateTeamToast =
      snapshot.activeTeamRemainingSec > 0 &&
      rawToastMsg !== null &&
      (rawToastMsg.startsWith(`全队${teamActionLabel}`) ||
        rawToastMsg.startsWith(`全员${teamActionLabel}`) ||
        rawToastMsg.startsWith('全队爆笑') ||
        rawToastMsg.startsWith('全员爆笑') ||
        rawToastMsg.startsWith('全队同步'));
    const incomingMsg = isDuplicateTeamToast ? null : rawToastMsg;

    if (incomingMsg !== this.lastToastMessage || snapshot.toastLevel !== this.lastToastLevel) {
      this.lastToastMessage = incomingMsg;
      this.lastToastLevel = snapshot.toastLevel;

      if (this.toastHideTimer !== null) {
        window.clearTimeout(this.toastHideTimer);
        this.toastHideTimer = null;
      }

      if (incomingMsg) {
        this.toastEl.textContent = incomingMsg;
        this.toastEl.dataset.level = snapshot.toastLevel;
        this.toastEl.dataset.visible = 'true';
        this.toastHideTimer = window.setTimeout(() => {
          this.toastEl.dataset.visible = 'false';
          this.toastHideTimer = null;
        }, 4200);
      } else {
        this.toastEl.dataset.visible = 'false';
      }
    }
  }

  /**
   * Removes overlay DOM elements and clears pending timers.
   */
  public dispose(): void {
    if (this.toastHideTimer !== null) {
      window.clearTimeout(this.toastHideTimer);
      this.toastHideTimer = null;
    }
    if (this.viewportEl.parentElement === this.container) {
      this.container.removeChild(this.viewportEl);
    } else {
      this.viewportEl.remove();
    }
  }
}
