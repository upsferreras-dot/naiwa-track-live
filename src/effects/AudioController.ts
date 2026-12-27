import {
  ANIMATION_CLIP_NAMES,
  GIFT_KEYS,
  type AnimationClipName,
  type BgmConfig,
  type GiftKey,
  type IAudioController,
  type WeatherMode,
} from '../contracts/index.js';

function getAudioContextCtor(): (new () => AudioContext) | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

const WEATHER_RAIN_GAIN: Record<WeatherMode, number> = {
  rainy: 0.085,
  drizzle: 0.036,
  clear_night: 0.008,
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function normalizeUrl(url: string | null | undefined): string | null {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function createEmptyBgmConfig(): BgmConfig {
  const byAction = {} as Record<AnimationClipName, string | null>;
  for (const name of ANIMATION_CLIP_NAMES) {
    byAction[name] = null;
  }
  const byGift = {} as Record<GiftKey, string | null>;
  for (const key of GIFT_KEYS) {
    byGift[key] = null;
  }
  return {
    volume: 0.7,
    fadeMs: 220,
    duckAmbientRatio: 0.25,
    defaultUrl: null,
    byAction,
    byGift,
  };
}

/**
 * Pure Web Audio API procedural SFX + optional user-configured action/gift BGM player.
 * Starts muted (`enabled = false`), never emits 404 console spam when BGM URLs are null
 * or absent, auto-ducks ambient rain while BGM plays, and supports live URL registration.
 */
export class AudioController implements IAudioController {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private rainSource: AudioBufferSourceNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;

  private enabled = false;
  private weather: WeatherMode = 'rainy';
  private lastBounceAtMs = 0;

  private bgmConfig: BgmConfig = createEmptyBgmConfig();
  private bgmVolume = 0.7;
  private defaultBgmEl: HTMLAudioElement | null = null;
  private defaultBgmUrl: string | null = null;
  private pendingDefaultAutoplay = false;
  private activeBgmEl: HTMLAudioElement | null = null;
  private activeBgmUrl: string | null = null;
  private activeBgmLabel: string | null = null;
  private bgmDuckActive = false;
  private bgmFadeTimer: ReturnType<typeof setInterval> | null = null;
  private bgmStopTimer: ReturnType<typeof setTimeout> | null = null;
  private defaultFadeTimer: ReturnType<typeof setInterval> | null = null;
  private readonly bgmCache = new Map<string, HTMLAudioElement>();
  private readonly failedBgmUrls = new Set<string>();
  private disposed = false;

  public configureBgm(config: BgmConfig): void {
    const byAction = createEmptyBgmConfig().byAction;
    for (const [k, v] of Object.entries(config.byAction ?? {})) {
      byAction[k as AnimationClipName] = normalizeUrl(v);
    }
    const byGift = createEmptyBgmConfig().byGift;
    for (const [k, v] of Object.entries(config.byGift ?? {})) {
      byGift[k as GiftKey] = normalizeUrl(v);
    }
    this.bgmConfig = {
      volume: clamp01(config.volume ?? 0.7),
      fadeMs: Math.max(0, config.fadeMs ?? 220),
      duckAmbientRatio: clamp01(config.duckAmbientRatio ?? 0.25),
      defaultUrl: normalizeUrl(config.defaultUrl),
      byAction,
      byGift,
    };
    this.bgmVolume = this.bgmConfig.volume;
    // Warm up configured audio elements so short gift clips cut in with zero decode delay.
    if (typeof window !== 'undefined' && typeof Audio !== 'undefined') {
      const urls = new Set<string>();
      if (this.bgmConfig.defaultUrl) urls.add(this.bgmConfig.defaultUrl);
      for (const u of Object.values(this.bgmConfig.byAction)) if (u) urls.add(u);
      for (const u of Object.values(this.bgmConfig.byGift)) if (u) urls.add(u);
      for (const u of urls) this.getOrCreateAudioElement(u);
    }
    if (this.activeBgmEl && this.bgmDuckActive) {
      this.rampAudioVolume(this.activeBgmEl, this.bgmVolume, 100);
    } else if (this.defaultBgmEl && this.enabled && !this.defaultBgmEl.paused) {
      this.rampDefaultVolume(this.defaultBgmEl, this.bgmVolume, 100);
    }
  }

  public registerBgmUrl(
    scope: 'action' | 'gift' | 'default',
    key: string,
    url: string | null,
  ): void {
    const normalized = normalizeUrl(url);
    if (normalized) {
      this.failedBgmUrls.delete(normalized);
    }
    if (scope === 'default') {
      this.bgmConfig.defaultUrl = normalized;
      if (!normalized) {
        this.stopDefaultBgm(120);
      } else if (this.enabled && !this.activeBgmEl) {
        this.startOrResumeDefaultBgm(true);
      }
    } else if (scope === 'action') {
      (this.bgmConfig.byAction as Record<string, string | null>)[key] = normalized;
    } else if (scope === 'gift') {
      (this.bgmConfig.byGift as Record<string, string | null>)[key] = normalized;
    }
  }

  public setBgmVolume(volume: number): void {
    const next = clamp01(volume);
    this.bgmVolume = next;
    this.bgmConfig.volume = next;
    if (this.activeBgmEl && this.bgmDuckActive) {
      this.rampAudioVolume(this.activeBgmEl, next, 90);
    } else if (this.defaultBgmEl && this.enabled && !this.defaultBgmEl.paused) {
      this.rampDefaultVolume(this.defaultBgmEl, next, 90);
    }
  }

  public getBgmVolume(): number {
    return this.bgmVolume;
  }

  public getActiveBgmLabel(): string | null {
    return this.activeBgmLabel;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.pendingDefaultAutoplay = false;
      this.stopActionBgm(80, false);
      this.stopDefaultBgm(80);
      if (this.masterGain && this.ctx) {
        this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.06);
      }
      return;
    }

    this.ensureContext();
    if (this.ctx && this.masterGain) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => undefined);
      }
      this.masterGain.gain.setTargetAtTime(0.65, this.ctx.currentTime, 0.08);
      this.applyWeatherGain();
    }
    if (!this.activeBgmEl) {
      this.startOrResumeDefaultBgm(false);
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setWeather(weather: WeatherMode): void {
    this.weather = weather;
    this.applyWeatherGain();
  }

  public async unlock(): Promise<void> {
    if (this.disposed) return;
    this.ensureContext();
    if (this.ctx) {
      try {
        if (this.ctx.state === 'suspended') {
          await this.ctx.resume();
        }
        if (this.enabled) {
          this.applyWeatherGain();
        }
      } catch {
        // Autoplay policies may still block until next gesture; stay silent gracefully.
      }
    }
    if (this.enabled && !this.activeBgmEl) {
      const hasDefault = Boolean(normalizeUrl(this.bgmConfig.defaultUrl));
      const defaultPaused = !this.defaultBgmEl || this.defaultBgmEl.paused;
      if (hasDefault && (this.pendingDefaultAutoplay || defaultPaused)) {
        this.startOrResumeDefaultBgm(false);
      }
    }
  }

  public playJoin(): void {
    if (!this.canPlay()) return;
    const now = this.ctx!.currentTime;
    this.playTone(523.25, 0.08, 'sine', 0.14, now);
    this.playTone(783.99, 0.11, 'triangle', 0.13, now + 0.065);
  }

  public playEggBounce(): void {
    if (!this.canPlay()) return;
    const nowMs = Date.now();
    if (nowMs - this.lastBounceAtMs < 48) return;
    this.lastBounceAtMs = nowMs;

    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const startFreq = 290 + Math.random() * 190;

    osc.type = 'sine';
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(startFreq * 1.65, now + 0.055);
    osc.frequency.exponentialRampToValueAtTime(startFreq * 0.78, now + 0.12);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);

    osc.connect(gain);
    gain.connect(this.masterGain!);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  public playSkinChange(): void {
    if (!this.canPlay()) return;
    const now = this.ctx!.currentTime;
    this.playTone(659.25, 0.11, 'triangle', 0.12, now);
    this.playTone(830.61, 0.12, 'triangle', 0.12, now + 0.055);
    this.playTone(987.77, 0.22, 'sine', 0.14, now + 0.11);
  }

  public playSprint(): void {
    if (!this.canPlay()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(2480, now);
    osc.frequency.linearRampToValueAtTime(2720, now + 0.05);
    osc.frequency.setValueAtTime(2660, now + 0.28);

    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(34, now);
    lfoGain.gain.setValueAtTime(110, now);
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.085, now + 0.02);
    gain.gain.setValueAtTime(0.075, now + 0.22);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);

    osc.connect(gain);
    gain.connect(this.masterGain!);
    osc.start(now);
    lfo.start(now);
    osc.stop(now + 0.36);
    lfo.stop(now + 0.36);
  }

  public playActionBgm(
    actionName: string,
    options?: { giftKey?: GiftKey; durationSec?: number; volume?: number },
  ): void {
    if (this.disposed || !this.enabled) return;
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return;

    // Resolve ONLY gift/action-specific overrides here.
    // Default BGM runs continuously as a background bed and must not restart or stop per gift.
    const resolved = this.resolveSpecificBgm(actionName, options?.giftKey);
    if (!resolved) {
      if (!this.activeBgmEl && normalizeUrl(this.bgmConfig.defaultUrl)) {
        this.startOrResumeDefaultBgm(false);
      }
      return;
    }
    if (this.failedBgmUrls.has(resolved.url)) return;

    const fadeMs = this.bgmConfig.fadeMs;
    const targetVol = clamp01(options?.volume ?? this.bgmVolume);
    this.clearBgmTimers();

    // Pause default bed immediately (preserving playback position) so action BGM cuts in cleanly.
    this.pauseDefaultBgmForOverride();

    // Stop any previous different track without leaving stale overlap.
    if (this.activeBgmEl && this.activeBgmUrl !== resolved.url) {
      this.activeBgmEl.pause();
      this.activeBgmEl.currentTime = 0;
    }

    const el = this.getOrCreateAudioElement(resolved.url);
    if (!el) return;

    this.activeBgmEl = el;
    this.activeBgmUrl = resolved.url;
    this.activeBgmLabel = resolved.label;
    this.bgmDuckActive = true;
    this.applyWeatherGain();

    try {
      el.loop = true;
      // Set full target volume immediately so short 1.45s–3s action clips never start muted during busy frames.
      el.volume = targetVol;
      el.currentTime = 0;
    } catch {
      // Ignore seek errors on uninitialized media elements.
    }

    const playPromise = el.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      void playPromise.catch((err) => {
        console.warn('[audio] action BGM play blocked/failed:', resolved.label, resolved.url, err);
        // Autoplay blocked or broken source: resume default bed if possible.
        if (this.activeBgmEl === el) {
          this.activeBgmEl = null;
          this.activeBgmUrl = null;
          this.activeBgmLabel = null;
          this.bgmDuckActive = false;
          this.startOrResumeDefaultBgm(false);
        }
      });
    }

    if (typeof options?.durationSec === 'number' && options.durationSec > 0) {
      const stopDelayMs = Math.max(80, options.durationSec * 1000);
      this.bgmStopTimer = setTimeout(() => {
        this.bgmStopTimer = null;
        this.stopActionBgm(fadeMs);
      }, stopDelayMs);
    }
  }

  public stopActionBgm(fadeMs?: number, resumeDefault = true): void {
    this.clearBgmTimers();
    const el = this.activeBgmEl;
    const dur = Math.max(0, fadeMs ?? this.bgmConfig.fadeMs);

    if (!el) {
      if (resumeDefault && this.enabled && normalizeUrl(this.bgmConfig.defaultUrl)) {
        this.startOrResumeDefaultBgm(false);
      } else {
        this.activeBgmLabel = null;
        this.bgmDuckActive = false;
        this.applyWeatherGain();
      }
      return;
    }

    const finish = (): void => {
      el.pause();
      if (this.activeBgmEl === el) {
        this.activeBgmEl = null;
        this.activeBgmUrl = null;
      }
      if (resumeDefault && this.enabled && normalizeUrl(this.bgmConfig.defaultUrl)) {
        this.startOrResumeDefaultBgm(false);
      } else {
        this.activeBgmLabel = null;
        this.bgmDuckActive = false;
        this.applyWeatherGain();
      }
    };

    if (dur === 0 || typeof setInterval === 'undefined') {
      el.volume = 0;
      finish();
      return;
    }

    // Resume default bed immediately at target volume after short fade-out finishes.
    this.rampAudioVolume(el, 0, Math.min(120, dur), finish);
  }

  /** @deprecated Prefer `playActionBgm`. */
  public playBengbuzhu(team = false): void {
    this.playActionBgm('laugh', {
      giftKey: team ? 'flower' : 'beer',
      durationSec: team ? 3.0 : 2.0,
    });
  }

  public playRoundReset(): void {
    if (!this.canPlay()) return;
    const now = this.ctx!.currentTime;
    const chord = [523.25, 659.25, 783.99, 1046.5];
    chord.forEach((freq, idx) => {
      this.playTone(freq, 0.34, 'triangle', 0.11, now + idx * 0.08);
    });
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopActionBgm(0, false);
    this.stopDefaultBgm(0);
    for (const el of this.bgmCache.values()) {
      try {
        el.pause();
        el.src = '';
      } catch {
        // ignore teardown errors
      }
    }
    this.bgmCache.clear();
    this.failedBgmUrls.clear();
    try {
      this.rainSource?.stop();
    } catch {
      // ignore if already stopped
    }
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
    this.masterGain = null;
    this.rainGain = null;
    this.rainSource = null;
    this.rainFilter = null;
  }

  private resolveSpecificBgm(
    actionName: string,
    giftKey?: GiftKey,
  ): { url: string; label: string } | null {
    if (giftKey) {
      const byGiftUrl = normalizeUrl(this.bgmConfig.byGift[giftKey]);
      if (byGiftUrl) {
        return { url: byGiftUrl, label: `gift:${giftKey}` };
      }
    }
    const byActionUrl = normalizeUrl(
      (this.bgmConfig.byAction as Record<string, string | null>)[actionName],
    );
    if (byActionUrl) {
      return { url: byActionUrl, label: `action:${actionName}` };
    }
    return null;
  }

  private startOrResumeDefaultBgm(restart: boolean): void {
    if (this.disposed || !this.enabled) return;
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return;
    const url = normalizeUrl(this.bgmConfig.defaultUrl);
    if (!url || this.failedBgmUrls.has(url)) {
      this.stopDefaultBgm(0);
      return;
    }

    if (this.defaultBgmEl && this.defaultBgmUrl !== url) {
      this.stopDefaultBgm(0);
    }

    const el = this.getOrCreateAudioElement(url);
    if (!el) return;

    this.defaultBgmEl = el;
    this.defaultBgmUrl = url;
    el.loop = true;

    if (restart) {
      try {
        el.currentTime = 0;
      } catch {
        // ignore seek errors
      }
    }

    if (!el.paused && !restart) {
      this.activeBgmLabel = 'default';
      this.bgmDuckActive = true;
      this.pendingDefaultAutoplay = false;
      this.applyWeatherGain();
      this.rampDefaultVolume(el, this.bgmVolume, Math.min(200, this.bgmConfig.fadeMs));
      return;
    }

    // Start/resume immediately at target volume so heavy WebGL frames never leave BGM muted.
    el.volume = this.bgmVolume;
    const playPromise = el.play();
    this.activeBgmLabel = 'default';
    this.bgmDuckActive = true;
    this.pendingDefaultAutoplay = false;
    this.applyWeatherGain();

    if (playPromise && typeof playPromise.catch === 'function') {
      void playPromise.catch(() => {
        if (this.defaultBgmEl === el) {
          this.pendingDefaultAutoplay = true;
          this.activeBgmLabel = '待点击开启';
          this.bgmDuckActive = false;
          this.applyWeatherGain();
        }
      });
    }
  }

  private pauseDefaultBgmForOverride(): void {
    if (this.defaultFadeTimer !== null) {
      clearInterval(this.defaultFadeTimer);
      this.defaultFadeTimer = null;
    }
    const el = this.defaultBgmEl;
    if (!el || el.paused) return;
    el.pause();
  }

  private stopDefaultBgm(fadeMs: number): void {
    if (this.defaultFadeTimer !== null) {
      clearInterval(this.defaultFadeTimer);
      this.defaultFadeTimer = null;
    }
    const el = this.defaultBgmEl;
    if (!el) return;
    const finish = (): void => {
      el.pause();
      try {
        el.currentTime = 0;
      } catch {
        // ignore seek errors
      }
      if (this.defaultBgmEl === el) {
        this.defaultBgmEl = null;
        this.defaultBgmUrl = null;
      }
      if (!this.activeBgmEl) {
        this.activeBgmLabel = null;
        this.bgmDuckActive = false;
        this.applyWeatherGain();
      }
    };
    if (fadeMs <= 16 || el.paused || typeof setInterval === 'undefined') {
      el.volume = 0;
      finish();
      return;
    }
    this.rampDefaultVolume(el, 0, fadeMs, finish);
  }

  private rampDefaultVolume(
    el: HTMLAudioElement,
    targetVol: number,
    fadeMs: number,
    onDone?: () => void,
  ): void {
    if (this.defaultFadeTimer !== null) {
      clearInterval(this.defaultFadeTimer);
      this.defaultFadeTimer = null;
    }
    const startVol = clamp01(el.volume);
    const destVol = clamp01(targetVol);
    if (fadeMs <= 16 || Math.abs(destVol - startVol) < 0.005 || typeof setInterval === 'undefined') {
      el.volume = destVol;
      onDone?.();
      return;
    }
    // Use wall-clock time so slow WebGL frames never leave BGM stuck at low volume.
    const startedAt = Date.now();
    this.defaultFadeTimer = setInterval(() => {
      const ratio = Math.min(1, (Date.now() - startedAt) / fadeMs);
      el.volume = clamp01(startVol + (destVol - startVol) * ratio);
      if (ratio >= 1) {
        if (this.defaultFadeTimer !== null) {
          clearInterval(this.defaultFadeTimer);
          this.defaultFadeTimer = null;
        }
        onDone?.();
      }
    }, 30);
  }

  private getOrCreateAudioElement(url: string): HTMLAudioElement | null {
    const existing = this.bgmCache.get(url);
    if (existing) return existing;
    try {
      const el = new Audio(url);
      el.preload = 'auto';
      el.loop = true;
      el.volume = 0;
      el.addEventListener('error', () => {
        this.failedBgmUrls.add(url);
        this.bgmCache.delete(url);
        if (this.defaultBgmEl === el) {
          if (this.defaultFadeTimer !== null) {
            clearInterval(this.defaultFadeTimer);
            this.defaultFadeTimer = null;
          }
          this.defaultBgmEl = null;
          this.defaultBgmUrl = null;
        }
        if (this.activeBgmEl === el) {
          this.clearBgmTimers();
          this.activeBgmEl = null;
          this.activeBgmUrl = null;
          this.activeBgmLabel = null;
          this.bgmDuckActive = false;
          this.applyWeatherGain();
        } else if (!this.activeBgmEl && !this.defaultBgmEl) {
          this.activeBgmLabel = null;
          this.bgmDuckActive = false;
          this.applyWeatherGain();
        }
      });
      this.bgmCache.set(url, el);
      return el;
    } catch {
      this.failedBgmUrls.add(url);
      return null;
    }
  }

  private rampAudioVolume(
    el: HTMLAudioElement,
    targetVol: number,
    fadeMs: number,
    onDone?: () => void,
  ): void {
    if (this.bgmFadeTimer !== null) {
      clearInterval(this.bgmFadeTimer);
      this.bgmFadeTimer = null;
    }
    const startVol = clamp01(el.volume);
    const destVol = clamp01(targetVol);
    if (fadeMs <= 16 || Math.abs(destVol - startVol) < 0.005) {
      el.volume = destVol;
      onDone?.();
      return;
    }

    const startedAt = Date.now();
    this.bgmFadeTimer = setInterval(() => {
      const ratio = Math.min(1, (Date.now() - startedAt) / fadeMs);
      el.volume = clamp01(startVol + (destVol - startVol) * ratio);
      if (ratio >= 1) {
        if (this.bgmFadeTimer !== null) {
          clearInterval(this.bgmFadeTimer);
          this.bgmFadeTimer = null;
        }
        onDone?.();
      }
    }, 30);
  }

  private clearBgmTimers(): void {
    if (this.bgmFadeTimer !== null) {
      clearInterval(this.bgmFadeTimer);
      this.bgmFadeTimer = null;
    }
    if (this.bgmStopTimer !== null) {
      clearTimeout(this.bgmStopTimer);
      this.bgmStopTimer = null;
    }
  }

  private ensureContext(): void {
    if (this.ctx || this.disposed) return;
    const Ctor = getAudioContextCtor();
    if (!Ctor) return;

    try {
      const ctx = new Ctor();
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -16;
      compressor.knee.value = 18;
      compressor.ratio.value = 6;

      const master = ctx.createGain();
      master.gain.value = this.enabled ? 0.65 : 0;

      master.connect(compressor);
      compressor.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = master;

      this.initRainBed(ctx, master);
    } catch {
      this.ctx = null;
    }
  }

  private initRainBed(ctx: AudioContext, destination: AudioNode): void {
    const sampleRate = ctx.sampleRate;
    const length = sampleRate * 2;
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);

    let lastOut = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.04 * white) / 1.04;
      data[i] = lastOut * 2.4 + white * 0.22;
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value =
      this.weather === 'rainy' ? 2100 : this.weather === 'drizzle' ? 1400 : 700;

    const gain = ctx.createGain();
    gain.gain.value = this.enabled ? this.getEffectiveRainGain() : 0;

    source.connect(filter);
    filter.connect(gain);
    gain.connect(destination);
    source.start();

    this.rainSource = source;
    this.rainFilter = filter;
    this.rainGain = gain;
  }

  private getEffectiveRainGain(): number {
    const base = WEATHER_RAIN_GAIN[this.weather];
    if (!this.bgmDuckActive) return base;
    return base * this.bgmConfig.duckAmbientRatio;
  }

  private applyWeatherGain(): void {
    if (!this.ctx || !this.rainGain || !this.rainFilter) return;
    const now = this.ctx.currentTime;
    const targetGain = this.enabled ? this.getEffectiveRainGain() : 0;
    const targetFreq =
      this.weather === 'rainy' ? 2100 : this.weather === 'drizzle' ? 1400 : 700;
    this.rainGain.gain.setTargetAtTime(targetGain, now, 0.2);
    this.rainFilter.frequency.setTargetAtTime(targetFreq, now, 0.2);
  }

  private playTone(
    freq: number,
    durationSec: number,
    type: OscillatorType,
    volume: number,
    startTime: number,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.masterGain) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);

    gain.gain.setValueAtTime(0.001, startTime);
    gain.gain.linearRampToValueAtTime(volume, startTime + 0.014);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + durationSec);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.02);
  }

  private canPlay(): boolean {
    return (
      !this.disposed &&
      this.enabled &&
      this.ctx !== null &&
      this.masterGain !== null &&
      this.ctx.state === 'running'
    );
  }
}
