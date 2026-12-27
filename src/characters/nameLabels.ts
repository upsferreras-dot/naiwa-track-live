import * as THREE from 'three';
import type { RunnerAnimState } from '../contracts/index.js';

interface CachedLabelTexture {
  texture: THREE.CanvasTexture;
  material: THREE.SpriteMaterial;
  aspect: number;
  refs: number;
}

const FONT_STACK =
  '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", "Hiragino Sans GB", "Segoe UI Emoji", sans-serif';

const MAX_CACHE_SIZE = 96;

function truncateLabel(raw: string, maxChars = 8): string {
  const trimmed = raw.trim() || '匿名奶蛙';
  const chars = Array.from(trimmed);
  if (chars.length <= maxChars) return trimmed;
  return `${chars.slice(0, maxChars - 1).join('')}…`;
}

function statePrefix(
  animState: RunnerAnimState,
  isTeam: boolean,
  isSprinting: boolean,
): string {
  if (isSprinting) return '⚡';
  switch (animState) {
    case 'laugh':
      return isTeam ? '🌹' : '🍺';
    case 'palm_fist':
      return '🍭';
    case 'stifle':
      return '🤭';
    case 'stumble':
      return '💫';
    default:
      return '';
  }
}

function stateTextColor(
  animState: RunnerAnimState,
  isTeam: boolean,
  isSprinting: boolean,
): string {
  if (isSprinting) return '#e0f2fe';
  switch (animState) {
    case 'laugh':
      return isTeam ? '#fbcfe8' : '#fef08a';
    case 'palm_fist':
      return '#fed7aa';
    case 'stifle':
      return '#fce7f3';
    case 'stumble':
      return '#fca5a5';
    default:
      return '#ffffff';
  }
}

/**
 * Pooled sleek Douyin-style floating nickname sprite manager.
 * Renders crisp borderless white text with a dark outline stroke & soft drop shadow
 * scaled cleanly for both 9:16 portrait close-ups and crowded 36-frog packs.
 */
export class NameLabelPool {
  private readonly cache = new Map<string, CachedLabelTexture>();
  private readonly spriteKeys = new WeakMap<THREE.Sprite, string>();
  private readonly canDraw: boolean;
  private readonly dummyMaterial: THREE.SpriteMaterial;

  constructor() {
    this.canDraw = typeof document !== 'undefined' && typeof document.createElement === 'function';
    this.dummyMaterial = new THREE.SpriteMaterial({
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
    });
  }

  public createLabel(
    nickname: string,
    accentHex: string,
    animState: RunnerAnimState = 'run',
    isTeam = false,
    isSprinting = false,
  ): THREE.Sprite {
    const sprite = new THREE.Sprite(this.dummyMaterial);
    sprite.renderOrder = 12;
    sprite.frustumCulled = false;
    this.applyContent(sprite, nickname, accentHex, animState, isTeam, isSprinting);
    return sprite;
  }

  public updateLabel(
    sprite: THREE.Sprite,
    nickname: string,
    accentHex: string,
    animState: RunnerAnimState,
    cameraDistance: number,
    laneStagger: number,
    hatEnabled: boolean,
    isTeam = false,
    lateralOffset = 0,
    isSprinting = false,
  ): void {
    this.applyContent(sprite, nickname, accentHex, animState, isTeam, isSprinting);

    const key = this.spriteKeys.get(sprite);
    const cached = key ? this.cache.get(key) : undefined;
    const aspect = cached?.aspect ?? 3.4;

    const distScale = THREE.MathUtils.clamp(cameraDistance / 9.2, 0.56, 1.12);
    const isAction =
      animState === 'laugh' ||
      animState === 'palm_fist' ||
      animState === 'stifle' ||
      animState === 'stumble';
    const baseHeight = isAction ? 0.155 : isSprinting ? 0.145 : 0.132;
    const h = baseHeight * distScale;
    sprite.scale.set(h * aspect, h, 1);

    const fade =
      cameraDistance > 14
        ? THREE.MathUtils.clamp(1 - (cameraDistance - 14) / 14, 0.2, 1)
        : 1;
    if (sprite.material instanceof THREE.SpriteMaterial) {
      sprite.material.opacity = fade;
    }

    const baseClearance = hatEnabled ? 1.76 : 1.50;
    sprite.position.set(lateralOffset, baseClearance + laneStagger, 0);
  }

  public releaseLabel(sprite: THREE.Sprite): void {
    const prevKey = this.spriteKeys.get(sprite);
    if (!prevKey) return;
    this.spriteKeys.delete(sprite);
    const entry = this.cache.get(prevKey);
    if (entry) {
      entry.refs = Math.max(0, entry.refs - 1);
      if (entry.refs === 0 && this.cache.size > MAX_CACHE_SIZE) {
        this.disposeEntry(prevKey, entry);
      }
    }
    sprite.material = this.dummyMaterial;
  }

  public getCachedTextureCount(): number {
    return this.cache.size;
  }

  public dispose(): void {
    for (const [key, entry] of this.cache.entries()) {
      this.disposeEntry(key, entry);
    }
    this.dummyMaterial.dispose();
  }

  private applyContent(
    sprite: THREE.Sprite,
    nickname: string,
    accentHex: string,
    animState: RunnerAnimState,
    isTeam: boolean,
    isSprinting: boolean,
  ): void {
    if (!this.canDraw) return;
    const prefix = statePrefix(animState, isTeam, isSprinting);
    const display = `${prefix}${truncateLabel(nickname)}`;
    const key = `${display}|${accentHex}|${animState}|${isTeam ? 'T' : 'S'}|${isSprinting ? 'F' : 'N'}`;
    const prevKey = this.spriteKeys.get(sprite);
    if (prevKey === key) return;

    if (prevKey) {
      const prevEntry = this.cache.get(prevKey);
      if (prevEntry) prevEntry.refs = Math.max(0, prevEntry.refs - 1);
    }

    let entry = this.cache.get(key);
    if (!entry) {
      this.evictUnusedIfNeeded();
      entry = this.buildTexture(display, animState, isTeam, isSprinting);
      this.cache.set(key, entry);
    }

    entry.refs += 1;
    this.spriteKeys.set(sprite, key);
    sprite.material = entry.material;
  }

  private buildTexture(
    text: string,
    animState: RunnerAnimState,
    isTeam: boolean,
    isSprinting: boolean,
  ): CachedLabelTexture {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const fontPx = 44;
    const padX = 16;
    const padY = 12;

    let textWidth = 180;
    if (ctx) {
      ctx.font = `700 ${fontPx}px ${FONT_STACK}`;
      textWidth = Math.ceil(ctx.measureText(text).width);
    }

    const width = Math.max(96, textWidth + padX * 2);
    const height = fontPx + padY * 2;
    canvas.width = width;
    canvas.height = height;

    if (ctx) {
      ctx.clearRect(0, 0, width, height);
      ctx.font = `700 ${fontPx}px ${FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;

      ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
      ctx.shadowBlur = 7;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 2;

      ctx.lineWidth = 7.5;
      ctx.strokeStyle = 'rgba(10, 14, 24, 0.88)';
      ctx.strokeText(text, width / 2, height / 2 + 1);

      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
      ctx.fillStyle = stateTextColor(animState, isTeam, isSprinting);
      ctx.fillText(text, width / 2, height / 2 + 1);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;

    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });

    return {
      texture,
      material,
      aspect: width / height,
      refs: 0,
    };
  }

  private evictUnusedIfNeeded(): void {
    if (this.cache.size < MAX_CACHE_SIZE) return;
    for (const [key, entry] of this.cache.entries()) {
      if (entry.refs <= 0) {
        this.disposeEntry(key, entry);
        if (this.cache.size < MAX_CACHE_SIZE) break;
      }
    }
  }

  private disposeEntry(key: string, entry: CachedLabelTexture): void {
    this.cache.delete(key);
    entry.texture.dispose();
    entry.material.dispose();
  }
}
