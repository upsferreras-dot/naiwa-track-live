import {
  AdditiveBlending,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  Object3D,
  PlaneGeometry,
  Quaternion,
  Vector3,
} from 'three';
import type { QualityTier, WeatherMode } from '../contracts/index.js';
import { createRainStreakTexture, createRippleTexture } from './textures.js';
import {
  getTrackPoint,
  LANE_COUNT,
  TRACK_SEGMENTS,
} from './trackMath.js';

export interface WeatherSystem {
  readonly group: Group;
  setWeather(weather: WeatherMode): void;
  setQuality(quality: QualityTier): void;
  update(dt: number, elapsedSec: number, focusCenter: Vector3): void;
  dispose(): void;
}

const MAX_RAIN_DROPS = 960;
const MAX_RIPPLES = 76;

const RAIN_COUNTS: Record<QualityTier, Record<WeatherMode, number>> = {
  high: { rainy: 920, drizzle: 360, clear_night: 0 },
  balanced: { rainy: 560, drizzle: 220, clear_night: 0 },
  lite: { rainy: 280, drizzle: 110, clear_night: 0 },
};

const RIPPLE_COUNTS: Record<QualityTier, Record<WeatherMode, number>> = {
  high: { rainy: 72, drizzle: 34, clear_night: 0 },
  balanced: { rainy: 44, drizzle: 20, clear_night: 0 },
  lite: { rainy: 22, drizzle: 10, clear_night: 0 },
};

interface DropState {
  ox: number; // offset relative to focus center
  y: number;
  oz: number;
  speed: number;
  length: number;
  width: number;
}

interface RippleState {
  x: number;
  z: number;
  age: number;
  duration: number;
  maxScale: number;
}

function seededRand(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createWeatherSystem(
  initialWeather: WeatherMode,
  initialQuality: QualityTier,
): WeatherSystem {
  const group = new Group();
  group.name = 'WeatherFX';
  const rng = seededRand(55109);

  // ---- Falling Rain Streaks (instanced thin ribbons oriented to wind slant) ----
  const rainTex = createRainStreakTexture();
  const rainGeo = new PlaneGeometry(1, 1);
  const rainMat = new MeshBasicMaterial({
    map: rainTex,
    color: 0xd8ebff,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
    side: DoubleSide,
    blending: AdditiveBlending,
  });

  const rainMesh = new InstancedMesh(rainGeo, rainMat, MAX_RAIN_DROPS);
  rainMesh.frustumCulled = false;
  rainMesh.instanceMatrix.setUsage(DynamicDrawUsage);
  group.add(rainMesh);

  const boxW = 24;
  const boxH = 19;
  const boxD = 26;
  const drops: DropState[] = [];
  for (let i = 0; i < MAX_RAIN_DROPS; i++) {
    drops.push({
      ox: (rng() - 0.5) * boxW,
      y: rng() * boxH,
      oz: (rng() - 0.5) * boxD,
      speed: 14.5 + rng() * 8.5,
      length: 0.95 + rng() * 1.15,
      width: 0.016 + rng() * 0.018,
    });
  }

  // ---- Expanding Ground Puddle Ripples (flush at Y = 0.006 on wet red track) ----
  const rippleTex = createRippleTexture();
  const rippleGeo = new PlaneGeometry(1, 1);
  rippleGeo.rotateX(-Math.PI / 2);
  const rippleMat = new MeshBasicMaterial({
    map: rippleTex,
    color: 0xffffff,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
    blending: AdditiveBlending,
  });

  const rippleMesh = new InstancedMesh(rippleGeo, rippleMat, MAX_RIPPLES);
  rippleMesh.frustumCulled = false;
  rippleMesh.instanceMatrix.setUsage(DynamicDrawUsage);
  const initRippleColor = new Color(0x000000);
  for (let i = 0; i < MAX_RIPPLES; i++) {
    rippleMesh.setColorAt(i, initRippleColor);
  }
  if (rippleMesh.instanceColor) {
    rippleMesh.instanceColor.setUsage(DynamicDrawUsage);
  }
  group.add(rippleMesh);

  const tmpPos = new Vector3();
  const pickTrackRippleSpot = (out: RippleState) => {
    // Bias 65% of puddle ripples onto the Hero Straight so the foreground always sparkles richly.
    const onHeroStraight = rng() < 0.65;
    const progress = onHeroStraight
      ? rng() * TRACK_SEGMENTS.s1End * 1.12
      : rng();
    const lane = rng() * (LANE_COUNT - 0.4) - 0.2;
    getTrackPoint(progress, lane, tmpPos);
    out.x = tmpPos.x;
    out.z = tmpPos.z;
    out.age = 0;
    out.duration = 0.72 + rng() * 0.62;
    out.maxScale = 0.36 + rng() * 0.48;
  };

  const ripples: RippleState[] = [];
  for (let i = 0; i < MAX_RIPPLES; i++) {
    const r: RippleState = { x: 0, z: 0, age: 0, duration: 1, maxScale: 0.5 };
    pickTrackRippleSpot(r);
    r.age = rng() * r.duration;
    ripples.push(r);
  }

  const dummy = new Object3D();
  const hiddenMat = new Matrix4().makeScale(0, 0, 0);
  const windTiltQuat = new Quaternion();
  const zAxis = new Vector3(0, 0, 1);
  const tmpColor = new Color();
  const rippleBaseColor = new Color(0xdceeff);

  let activeWeather = initialWeather;
  let activeQuality = initialQuality;

  const syncVisibility = () => {
    const rCount = RAIN_COUNTS[activeQuality][activeWeather];
    const pCount = RIPPLE_COUNTS[activeQuality][activeWeather];
    rainMesh.count = rCount;
    rippleMesh.count = pCount;
    rainMesh.visible = rCount > 0;
    rippleMesh.visible = pCount > 0;

    rainMat.opacity = activeWeather === 'rainy' ? 0.46 : 0.28;
    rippleMat.opacity = activeWeather === 'rainy' ? 0.58 : 0.36;
  };

  syncVisibility();

  return {
    group,
    setWeather(weather: WeatherMode) {
      activeWeather = weather;
      syncVisibility();
    },
    setQuality(quality: QualityTier) {
      activeQuality = quality;
      syncVisibility();
    },
    update(dt: number, elapsedSec: number, focusCenter: Vector3) {
      const clampedDt = Math.min(0.05, Math.max(0, dt));
      const windX = activeWeather === 'rainy' ? -2.2 : -1.0;
      const windZ = activeWeather === 'rainy' ? 0.9 : 0.3;

      const rCount = rainMesh.count;
      if (rCount > 0) {
        // Gentle tilt matching falling velocity vector (slant ~8 degrees).
        windTiltQuat.setFromAxisAngle(zAxis, activeWeather === 'rainy' ? -0.14 : -0.07);
        const speedMult = activeWeather === 'rainy' ? 1.0 : 0.72;

        for (let i = 0; i < rCount; i++) {
          const d = drops[i];
          d.y -= d.speed * speedMult * clampedDt;
          d.ox += windX * clampedDt;
          d.oz += windZ * clampedDt;

          if (d.y < 0.05) {
            d.y += boxH;
            d.ox = (rng() - 0.5) * boxW;
            d.oz = (rng() - 0.5) * boxD;
          }
          if (d.ox < -boxW * 0.5) d.ox += boxW;
          if (d.ox > boxW * 0.5) d.ox -= boxW;
          if (d.oz < -boxD * 0.5) d.oz += boxD;
          if (d.oz > boxD * 0.5) d.oz -= boxD;

          dummy.position.set(focusCenter.x + d.ox, d.y, focusCenter.z + d.oz);
          // Slight subtle yaw wobble so streaks catch light from varying camera angles.
          dummy.quaternion.copy(windTiltQuat);
          dummy.rotateY((i & 1) === 0 ? 0.3 : -0.95);
          dummy.scale.set(d.width, d.length * (activeWeather === 'rainy' ? 1.0 : 0.78), 1);
          dummy.updateMatrix();
          rainMesh.setMatrixAt(i, dummy.matrix);
        }
        rainMesh.instanceMatrix.needsUpdate = true;
      }

      const pCount = rippleMesh.count;
      if (pCount > 0) {
        for (let i = 0; i < pCount; i++) {
          const rp = ripples[i];
          rp.age += clampedDt;
          if (rp.age >= rp.duration) {
            pickTrackRippleSpot(rp);
          }
          const t = rp.age / rp.duration;
          if (t < 0 || t > 1) {
            rippleMesh.setMatrixAt(i, hiddenMat);
            continue;
          }
          // Expand smoothly and modulate instance color intensity under additive blending so ripples fade out cleanly.
          const scale = Math.max(0.02, rp.maxScale * (0.14 + Math.pow(t, 0.72) * 0.92));
          const fadeIn = Math.min(1, t / 0.14);
          const fadeOut = Math.pow(Math.max(0, 1 - t), 1.45);
          const intensity = fadeIn * fadeOut;
          dummy.position.set(rp.x, 0.006, rp.z);
          dummy.rotation.set(0, (i * 0.9 + elapsedSec * 0.1) % (Math.PI * 2), 0);
          dummy.scale.set(scale, 1, scale);
          dummy.updateMatrix();
          rippleMesh.setMatrixAt(i, dummy.matrix);
          tmpColor.copy(rippleBaseColor).multiplyScalar(intensity);
          rippleMesh.setColorAt(i, tmpColor);
        }
        rippleMesh.instanceMatrix.needsUpdate = true;
        if (rippleMesh.instanceColor) {
          rippleMesh.instanceColor.needsUpdate = true;
        }
      }
    },
    dispose() {
      rainGeo.dispose();
      rainMat.dispose();
      rainTex.dispose();
      rippleGeo.dispose();
      rippleMat.dispose();
      rippleTex.dispose();
    },
  };
}
