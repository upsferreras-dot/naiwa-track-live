import * as THREE from 'three';
import rulesData from '../config/rules.json';
import { MockEventAdapter, WsEventAdapter } from './adapters/index.js';
import { RunnerSystem } from './characters/index.js';
import type {
  BasePose,
  ControlAction,
  GameCommand,
  GameRules,
  LiveEvent,
  SkinId,
  StreamMode,
} from './contracts/index.js';
import { GameplayCore } from './core/index.js';
import { AudioController, EggRainSystem } from './effects/index.js';
import { createSceneController, LANE_COUNT } from './scene/index.js';
import { StreamHud } from './ui/index.js';

const rules = rulesData as GameRules;

const MAX_SEEN_EVENTS = 512;
const ACTION_DEDUPE_WINDOW_MS = 250;
const FPS_SAMPLE_WINDOW_MS = 400;

interface RuntimeParams {
  streamView: boolean;
  showStats: boolean;
  enableWs: boolean;
  streamMode: StreamMode;
}

function readRuntimeParams(): RuntimeParams {
  const params = new URLSearchParams(window.location.search);
  const streamView = params.get('mode') === 'stream';
  const showStats = params.get('stats') === '1';
  const enableWs =
    params.get('ws') !== '0' &&
    (window.location.protocol === 'http:' || window.location.protocol === 'https:');
  const sourceParam = params.get('source');
  const streamMode: StreamMode =
    sourceParam === 'live_ws'
      ? 'live_ws'
      : sourceParam === 'douyin_open'
        ? 'douyin_open'
        : 'demo';

  return { streamView, showStats, enableWs, streamMode };
}

function makeActionFingerprint(action: ControlAction): string {
  switch (action.kind) {
    case 'set_camera':
      return `set_camera:${action.mode}`;
    case 'set_weather':
      return `set_weather:${action.weather}`;
    case 'set_quality':
      return `set_quality:${action.quality}`;
    case 'set_audio':
      return `set_audio:${action.enabled}`;
    case 'set_hat':
      return `set_hat:${action.enabled}`;
    case 'set_base_pose':
      return `set_base_pose:${action.pose}`;
    case 'preview_action':
      return `preview_action:${action.action}:${action.scope ?? 'single'}:${action.durationSec ?? ''}`;
    case 'set_bgm_volume':
      return `set_bgm_volume:${action.volume}`;
    case 'set_bgm_url':
      return `set_bgm_url:${action.scope}:${action.key}:${action.url ?? ''}`;
    case 'reset_round':
      return 'reset_round';
    case 'spawn_demo_pack':
      return `spawn_demo_pack:${action.count ?? 'default'}`;
    case 'stress_test':
      return `stress_test:${action.preset}:${action.count ?? ''}:${action.durationSec ?? ''}`;
    case 'live_event':
      return `live_event:${action.event.id}`;
  }
}

function mountApp(root: HTMLElement): () => void {
  const runtime = readRuntimeParams();

  // 1. Mount 9:16 portrait HUD & stage container
  const hud = new StreamHud(root, rules, {
    streamMode: runtime.streamView,
    showStats: runtime.showStats,
    controlUrl: './control.html',
  });
  const stageEl = hud.getStageElement();

  // 2. Initialize 3D scene, audio (with BGM config), runners (v9 GLB), and egg rain physics
  const sceneController = createSceneController(stageEl, {
    weather: rules.defaults.weather,
    cameraMode: rules.defaults.cameraMode,
    quality: rules.defaults.quality,
  });

  const audio = new AudioController();
  audio.configureBgm?.(rules.bgm);
  audio.setBgmVolume(rules.defaults.bgmVolume);
  audio.setWeather(rules.defaults.weather);
  audio.setEnabled(rules.defaults.audioEnabled);

  let eggRain!: EggRainSystem;

  const runnerSystem = new RunnerSystem(sceneController, {
    maxRunners: rules.maxActiveRunners,
    laneCount: LANE_COUNT,
    hatEnabled: rules.defaults.hatEnabled,
    baseModelUrl: rules.defaults.modelUrl,
    skins: rules.skins,
    onAssetsLoaded: (bundle) => {
      // Reuse the already-loaded GLB template so zero duplicate requests/geometries occur.
      eggRain.setEggTemplate(bundle.naidanEgg.template, bundle.stats.eggRadius);
    },
  });
  let currentBasePose: BasePose = rules.defaults.basePose;
  runnerSystem.setBasePose(currentBasePose);

  eggRain = new EggRainSystem(sceneController, {
    maxEggs: rules.maxEggs,
    quality: rules.defaults.quality,
    deferLoad: true,
    getPackAnchor: () => runnerSystem.getPackAnchor(),
    getPackForward: () => runnerSystem.getPackForward(),
    onBounce: () => audio.playEggBounce(),
  });

  void runnerSystem.init().catch((err) => {
    console.warn('[naiwa-track-live] asset load fallback active:', err);
  });

  // 3. Gameplay rules core & camera focus state
  const gameplay = new GameplayCore(rules, {
    streamMode: runtime.streamMode,
  });

  let focusUserId: string | null = null;
  let focusMode: 'auto' | 'single' | 'team' = 'auto';
  let focusRemainingSec = 0;
  let lastBgmLabel: string | null = null;

  const focusPos = new THREE.Vector3();
  const packAnchor = new THREE.Vector3();

  const clearFocus = (): void => {
    focusUserId = null;
    focusMode = 'auto';
    focusRemainingSec = 0;
    runnerSystem.setSpotlightRunner?.(null, 0);
    audio.stopActionBgm();
    sceneController.setTeamHeroActive(false);
    sceneController.setFocusTarget(null);
  };

  // Ensure visual track slot stays within maxActiveRunners when GameplayCore evicts LRU runners.
  const ensureVisualRunner = (userId: string, nickname: string, skinId?: SkinId): void => {
    if (runnerSystem.addOrGetRunner(userId, nickname, skinId)) {
      return;
    }
    const summaries = runnerSystem.getSummaries();
    const candidate =
      summaries.find(
        (r) =>
          r.userId.startsWith('demo_') &&
          !r.isFocused &&
          (r.animState === currentBasePose ||
            r.animState === 'run' ||
            r.animState === 'walk' ||
            r.animState === 'idle'),
      ) ??
      summaries.find((r) => !r.isFocused && r.animState === currentBasePose) ??
      summaries.find((r) => !r.isFocused);
    if (candidate) {
      runnerSystem.removeRunner(candidate.userId);
      runnerSystem.addOrGetRunner(userId, nickname, skinId);
    }
  };

  const dispatchCommand = (cmd: GameCommand): void => {
    switch (cmd.kind) {
      case 'join_runner':
        ensureVisualRunner(cmd.userId, cmd.nickname, cmd.skinId);
        audio.playJoin();
        break;
      case 'spawn_eggs':
        eggRain.spawnEggs(cmd.count);
        break;
      case 'change_skin':
        if (cmd.skinId) {
          if (!runnerSystem.hasRunner(cmd.userId)) {
            ensureVisualRunner(cmd.userId, cmd.nickname, cmd.skinId);
          } else {
            runnerSystem.setRunnerSkin(cmd.userId, cmd.skinId);
          }
          audio.playSkinChange();
        }
        break;
      case 'sprint':
        if (!runnerSystem.hasRunner(cmd.userId)) {
          ensureVisualRunner(cmd.userId, cmd.nickname);
        }
        runnerSystem.triggerSprint(cmd.userId, cmd.durationSec, cmd.timeScale ?? 1.45);
        audio.playSprint();
        audio.playActionBgm('run', { giftKey: cmd.giftKey, durationSec: cmd.durationSec });
        break;
      case 'play_action_single':
        if (!runnerSystem.hasRunner(cmd.userId)) {
          ensureVisualRunner(cmd.userId, cmd.nickname);
        }
        runnerSystem.triggerAction(
          cmd.userId,
          cmd.action,
          cmd.durationSec,
          cmd.timeScale ?? 1.0,
        );
        audio.playActionBgm(cmd.action, { giftKey: cmd.giftKey, durationSec: cmd.durationSec });
        if (!audio.getActiveBgmLabel()) {
          audio.playBengbuzhu?.(false);
        }
        break;
      case 'play_action_team':
        runnerSystem.triggerTeamAction(cmd.action, cmd.durationSec, cmd.timeScale ?? 1.0);
        if (cmd.userId) {
          if (!runnerSystem.hasRunner(cmd.userId)) {
            ensureVisualRunner(cmd.userId, cmd.nickname);
          }
          runnerSystem.setSpotlightRunner?.(cmd.userId, Math.min(cmd.durationSec, 4.0), 2.8);
        }
        audio.playActionBgm(cmd.action, { giftKey: cmd.giftKey, durationSec: cmd.durationSec });
        if (!audio.getActiveBgmLabel()) {
          audio.playBengbuzhu?.(true);
        }
        break;
      case 'set_base_pose':
        currentBasePose = cmd.pose;
        runnerSystem.setBasePose(cmd.pose);
        break;
      case 'focus_runner':
        focusMode = cmd.mode;
        focusUserId = cmd.userId;
        focusRemainingSec = Math.max(0, cmd.durationSec);
        sceneController.setTeamHeroActive(cmd.mode === 'team');
        if (cmd.mode === 'single' && cmd.userId) {
          const leadMeters = cmd.action === 'run' ? 4.2 : 3.6;
          runnerSystem.setSpotlightRunner?.(cmd.userId, cmd.durationSec, leadMeters);
        } else if (cmd.mode === 'auto') {
          clearFocus();
        }
        break;
      case 'round_reset':
        // GameplayCore keeps active runners on the track and resets round scores, so clear effects/actions only.
        runnerSystem.clearActions();
        eggRain.clear();
        clearFocus();
        audio.playRoundReset();
        break;
    }
  };

  const unsubCommands = gameplay.onCommands((commands) => {
    for (const cmd of commands) {
      dispatchCommand(cmd);
    }
  });

  const unsubSnapshot = gameplay.onSnapshot((snapshot) => {
    hud.update(snapshot);
  });

  // Seed initial demo runners through GameplayCore so roster & 3D scene match immediately.
  if (rules.defaults.seedDemoRunners > 0) {
    gameplay.applyControlAction({
      kind: 'spawn_demo_pack',
      count: rules.defaults.seedDemoRunners,
    });
  }
  hud.update(gameplay.getSnapshot());

  // 4. Event & control adapters (BroadcastChannel + optional WS gateway with dedupe)
  const seenEventIds = new Set<string>();
  const seenEventQueue: string[] = [];
  const recentActions = new Map<string, number>();

  const shouldProcessEvent = (eventId: string): boolean => {
    if (!eventId) return true;
    if (seenEventIds.has(eventId)) return false;
    seenEventIds.add(eventId);
    seenEventQueue.push(eventId);
    if (seenEventQueue.length > MAX_SEEN_EVENTS) {
      const oldest = seenEventQueue.shift();
      if (oldest) seenEventIds.delete(oldest);
    }
    return true;
  };

  const shouldProcessAction = (action: ControlAction): boolean => {
    const now = performance.now();
    for (const [key, ts] of recentActions) {
      if (now - ts > ACTION_DEDUPE_WINDOW_MS) {
        recentActions.delete(key);
      }
    }
    const fingerprint = makeActionFingerprint(action);
    const prev = recentActions.get(fingerprint);
    if (prev !== undefined && now - prev <= ACTION_DEDUPE_WINDOW_MS) {
      return false;
    }
    recentActions.set(fingerprint, now);
    return true;
  };

  const handleLiveEvent = (event: LiveEvent): void => {
    if (!shouldProcessEvent(event.id)) return;
    gameplay.ingestEvent(event);
  };

  const mockAdapter = new MockEventAdapter({
    autoHandleStressTest: false,
  });

  const handleControlAction = (action: ControlAction): void => {
    if (action.kind === 'live_event') {
      handleLiveEvent(action.event);
      return;
    }
    if (!shouldProcessAction(action)) return;

    switch (action.kind) {
      case 'set_camera':
        sceneController.setCameraMode(action.mode);
        gameplay.applyControlAction(action);
        break;
      case 'set_weather':
        sceneController.setWeather(action.weather);
        audio.setWeather(action.weather);
        gameplay.applyControlAction(action);
        break;
      case 'set_quality':
        sceneController.setQuality(action.quality);
        eggRain.setQuality(action.quality);
        gameplay.applyControlAction(action);
        break;
      case 'set_audio':
        audio.setEnabled(action.enabled);
        if (action.enabled) {
          void audio.unlock();
        }
        gameplay.applyControlAction(action);
        break;
      case 'set_hat':
        runnerSystem.setHatEnabled(action.enabled);
        gameplay.applyControlAction(action);
        break;
      case 'set_bgm_volume':
        audio.setBgmVolume(action.volume);
        gameplay.applyControlAction(action);
        break;
      case 'set_bgm_url':
        audio.registerBgmUrl(action.scope, action.key, action.url);
        gameplay.applyControlAction(action);
        break;
      case 'set_base_pose':
      case 'preview_action':
      case 'reset_round':
      case 'spawn_demo_pack':
        gameplay.applyControlAction(action);
        break;
      case 'stress_test':
        gameplay.applyControlAction(action);
        void mockAdapter.runStressTest(action.preset, action.count, action.durationSec);
        break;
    }
  };

  const unsubMockEvent = mockAdapter.onEvent(handleLiveEvent);
  const unsubMockControl = mockAdapter.onControlAction(handleControlAction);
  mockAdapter.start();

  let wsAdapter: WsEventAdapter | null = null;
  let unsubWsEvent: (() => void) | null = null;
  let unsubWsControl: (() => void) | null = null;
  let unsubWsState: (() => void) | null = null;

  if (runtime.enableWs) {
    wsAdapter = new WsEventAdapter({
      reconnectBaseMs: 3000,
      reconnectMaxMs: 15000,
      autoReconnect: true,
    });
    unsubWsEvent = wsAdapter.onEvent(handleLiveEvent);
    unsubWsControl = wsAdapter.onControlAction(handleControlAction);
    unsubWsState = wsAdapter.onConnectionChange((state) => {
      if (runtime.streamMode !== 'demo' || state === 'connected') {
        gameplay.setConnectionState(state);
      }
    });
    wsAdapter.start();
  }

  // Unlock Web Audio + default BGM on first user interaction when sound is enabled.
  const unlockBanner = document.createElement('button');
  unlockBanner.type = 'button';
  unlockBanner.textContent = '点一下开启 BGM 声音';
  unlockBanner.style.cssText = [
    'position:fixed',
    'left:50%',
    'bottom:28px',
    'transform:translateX(-50%)',
    'z-index:9999',
    'padding:10px 18px',
    'border-radius:999px',
    'border:1px solid rgba(255,255,255,0.28)',
    'background:rgba(15,23,42,0.82)',
    'backdrop-filter:blur(8px)',
    'color:#fde047',
    'font:600 14px/1 "PingFang SC","Microsoft YaHei",sans-serif',
    'cursor:pointer',
    'box-shadow:0 8px 24px rgba(0,0,0,0.35)',
    'display:none',
  ].join(';');
  unlockBanner.addEventListener('click', () => {
    void audio.unlock();
  });
  document.body.appendChild(unlockBanner);

  const handleUserGesture = (): void => {
    if (audio.isEnabled()) {
      void audio.unlock();
    }
  };
  window.addEventListener('pointerdown', handleUserGesture, { passive: true });
  window.addEventListener('keydown', handleUserGesture, { passive: true });

  // 5. Responsive resize observer for the 9:16 portrait stage
  const syncStageSize = (): void => {
    const width = Math.max(1, stageEl.clientWidth || window.innerWidth);
    const height = Math.max(1, stageEl.clientHeight || window.innerHeight);
    sceneController.resize(width, height);
  };
  const resizeObserver =
    typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncStageSize) : null;
  resizeObserver?.observe(stageEl);
  window.addEventListener('resize', syncStageSize, { passive: true });
  syncStageSize();

  // 6. Main render & simulation loop with FPS sampling & live BGM label sync
  let disposed = false;
  let rafId = 0;
  let lastFrameMs = performance.now();
  let elapsedSec = 0;
  let fpsFrameCount = 0;
  let fpsWindowStartMs = lastFrameMs;

  const updateCameraFocus = (dt: number): void => {
    const livePackAnchor = runnerSystem.getPackAnchor(packAnchor);
    sceneController.setPackAnchor?.(livePackAnchor);

    if (focusRemainingSec > 0) {
      focusRemainingSec = Math.max(0, focusRemainingSec - dt);
      if (focusRemainingSec === 0) {
        clearFocus();
        return;
      }
    }

    if (focusMode === 'single' && focusUserId) {
      const target = runnerSystem.getRunnerWorldPosition(focusUserId, focusPos);
      if (target) {
        sceneController.setFocusTarget({ position: target, mode: 'single' });
        return;
      }
      if (livePackAnchor) {
        sceneController.setFocusTarget({ position: livePackAnchor, mode: 'team' });
        return;
      }
    } else if (focusMode === 'team') {
      if (livePackAnchor) {
        sceneController.setFocusTarget({ position: livePackAnchor, mode: 'team' });
        return;
      }
    }

    sceneController.setFocusTarget(null);
  };

  const frame = (nowMs: number): void => {
    if (disposed) return;
    rafId = window.requestAnimationFrame(frame);

    const rawDt = (nowMs - lastFrameMs) / 1000;
    lastFrameMs = nowMs;
    const dt = Math.min(0.1, Math.max(0, rawDt));
    elapsedSec += dt;

    fpsFrameCount += 1;
    const fpsElapsedMs = nowMs - fpsWindowStartMs;
    if (fpsElapsedMs >= FPS_SAMPLE_WINDOW_MS) {
      const measuredFps = (fpsFrameCount * 1000) / Math.max(1, fpsElapsedMs);
      gameplay.setFps(measuredFps);
      fpsFrameCount = 0;
      fpsWindowStartMs = nowMs;
    }

    runnerSystem.update(dt, elapsedSec);
    eggRain.update(dt, elapsedSec);
    updateCameraFocus(dt);

    const bgmLabel = audio.getActiveBgmLabel();
    if (bgmLabel !== lastBgmLabel) {
      lastBgmLabel = bgmLabel;
      gameplay.setActiveBgmLabel?.(bgmLabel);
      unlockBanner.style.display = bgmLabel === '待点击开启' ? 'block' : 'none';
    }

    gameplay.setEggCount(eggRain.getActiveEggCount());
    gameplay.tick(dt);

    sceneController.update(dt, elapsedSec);
    sceneController.render();
  };

  rafId = window.requestAnimationFrame(frame);

  // 7. Clean teardown (dispose eggRain BEFORE runnerSystem to avoid double-disposing shared template)
  const dispose = (): void => {
    if (disposed) return;
    disposed = true;

    window.cancelAnimationFrame(rafId);
    window.removeEventListener('resize', syncStageSize);
    window.removeEventListener('pointerdown', handleUserGesture);
    window.removeEventListener('keydown', handleUserGesture);
    resizeObserver?.disconnect();

    unsubMockEvent();
    unsubMockControl();
    mockAdapter.stop();

    unsubWsEvent?.();
    unsubWsControl?.();
    unsubWsState?.();
    wsAdapter?.stop();

    unsubCommands();
    unsubSnapshot();

    eggRain.dispose();
    runnerSystem.dispose();
    audio.dispose();
    unlockBanner.remove();
    hud.dispose();
    sceneController.dispose();
  };

  const onUnload = (): void => dispose();
  window.addEventListener('pagehide', onUnload, { once: true });
  window.addEventListener('beforeunload', onUnload, { once: true });

  return () => {
    window.removeEventListener('pagehide', onUnload);
    window.removeEventListener('beforeunload', onUnload);
    dispose();
  };
}

const appRoot = document.getElementById('app');
if (appRoot) {
  mountApp(appRoot);
}

export { rules };
