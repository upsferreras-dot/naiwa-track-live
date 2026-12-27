import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { IEggRainSystem, ISceneController, QualityTier } from '../contracts/index.js';
import {
  cloneModelSharingGeometry,
  createProceduralEggFallback,
  disposeObjectTreeResources,
} from '../characters/modelLoader.js';

export interface EggRainSystemOptions {
  maxEggs?: number;
  eggUrl?: string;
  eggTemplate?: THREE.Object3D;
  eggRadius?: number;
  /** When true, skip eager HTTP fetch in constructor (caller will inject via `setEggTemplate`). */
  deferLoad?: boolean;
  quality?: QualityTier;
  getPackAnchor?: () => THREE.Vector3 | null;
  getPackForward?: () => THREE.Vector3 | null;
  onBounce?: (position: THREE.Vector3, impactSpeed: number) => void;
}

interface EggSlot {
  wrapper: THREE.Group;
  model: THREE.Object3D;
  active: boolean;
  spawnSeq: number;
  age: number;
  lifetime: number;
  vx: number;
  vy: number;
  vz: number;
  rxVel: number;
  ryVel: number;
  rzVel: number;
  squash: number;
  bounces: number;
  restitution: number;
}

interface SplashRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  age: number;
  lifetime: number;
}

const MAX_SPLASH_RINGS = 24;
const GRAVITY = -16.8;
const FLOOR_FRICTION = 0.88;

/**
 * Pooled falling `奶蛋` (Naidan egg) rain physics system.
 * Pre-allocates up to `maxEggs` (default 80), recycles the oldest egg cleanly on bursts,
 * shares geometries across every egg instance, and fires puddle splash ripples + `onBounce`.
 */
export class EggRainSystem implements IEggRainSystem {
  private readonly sceneController: ISceneController;
  private readonly maxEggs: number;
  private readonly options: EggRainSystemOptions;

  private readonly eggContainer = new THREE.Group();
  private readonly ringContainer = new THREE.Group();
  private readonly slots: EggSlot[] = [];
  private readonly rings: SplashRing[] = [];
  private readonly ringGeom: THREE.RingGeometry;

  private eggTemplate: THREE.Object3D;
  private ownsTemplate = false;
  private eggRadius: number;
  private quality: QualityTier;
  private activeCount = 0;
  private seqCounter = 0;
  private ringCursor = 0;
  private disposed = false;

  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpCenter = new THREE.Vector3();

  constructor(sceneController: ISceneController, options: EggRainSystemOptions = {}) {
    this.sceneController = sceneController;
    this.options = options;
    this.maxEggs = Math.max(1, Math.floor(options.maxEggs ?? 80));
    this.eggRadius = options.eggRadius ?? 0.168;
    this.quality = options.quality ?? 'balanced';

    this.eggContainer.name = 'EggRainSystem';
    this.ringContainer.name = 'EggSplashRings';
    this.sceneController.scene.add(this.eggContainer);
    this.sceneController.scene.add(this.ringContainer);

    if (options.eggTemplate) {
      this.eggTemplate = options.eggTemplate;
      this.ownsTemplate = false;
    } else {
      this.eggTemplate = createProceduralEggFallback();
      this.ownsTemplate = true;
    }

    for (let i = 0; i < this.maxEggs; i += 1) {
      const wrapper = new THREE.Group();
      wrapper.visible = false;
      const model = cloneModelSharingGeometry(this.eggTemplate);
      this.applyShadowPolicy(model);
      wrapper.add(model);
      this.eggContainer.add(wrapper);

      this.slots.push({
        wrapper,
        model,
        active: false,
        spawnSeq: 0,
        age: 0,
        lifetime: 7.5,
        vx: 0,
        vy: 0,
        vz: 0,
        rxVel: 0,
        ryVel: 0,
        rzVel: 0,
        squash: 0,
        bounces: 0,
        restitution: 0.54,
      });
    }

    this.ringGeom = new THREE.RingGeometry(0.14, 0.24, 18);
    this.ringGeom.rotateX(-Math.PI / 2);
    for (let i = 0; i < MAX_SPLASH_RINGS; i += 1) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xfef08a,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.ringGeom, mat);
      mesh.visible = false;
      this.ringContainer.add(mesh);
      this.rings.push({
        mesh,
        mat,
        active: false,
        age: 0,
        lifetime: 0.45,
      });
    }

    // Lazily load `naidan_egg.glb` unless caller defers injection via `setEggTemplate`.
    if (
      !options.eggTemplate &&
      !options.deferLoad &&
      typeof window !== 'undefined' &&
      typeof fetch === 'function'
    ) {
      void this.loadDefaultEggModel(options.eggUrl ?? '/models/naidan_egg.glb');
    }
  }

  /**
   * Upgrades the shared egg template (e.g. from `RunnerSystem`'s already-loaded asset bundle)
   * with zero duplicate network downloads and zero geometry duplication per egg slot.
   */
  public setEggTemplate(template: THREE.Object3D, eggRadius?: number): void {
    if (this.disposed) return;
    const prev = this.ownsTemplate ? this.eggTemplate : null;
    this.eggTemplate = template;
    this.ownsTemplate = false;
    if (typeof eggRadius === 'number' && eggRadius > 0.05) {
      this.eggRadius = eggRadius;
    }

    for (const slot of this.slots) {
      slot.wrapper.remove(slot.model);
      const nextModel = cloneModelSharingGeometry(template);
      this.applyShadowPolicy(nextModel);
      slot.model = nextModel;
      slot.wrapper.add(nextModel);
    }

    if (prev) {
      disposeObjectTreeResources(prev);
    }
  }

  public spawnEggs(count: number, origin?: THREE.Vector3): number {
    if (this.disposed) return 0;
    const requested = Math.floor(count);
    if (requested <= 0) return 0;

    // Determine overhead center ahead of the visible runner pack for crisp 9:16 framing.
    if (origin) {
      this.tmpCenter.copy(origin);
      if (this.tmpCenter.y < 3.5) {
        this.tmpCenter.y = 7.2;
      }
      this.tmpForward.set(0, 0, 1);
    } else {
      const anchor = this.options.getPackAnchor?.();
      const fwd = this.options.getPackForward?.();
      if (anchor) {
        this.tmpCenter.copy(anchor);
        if (fwd && fwd.lengthSq() > 0.001) {
          this.tmpForward.copy(fwd).normalize();
        } else {
          this.tmpForward.set(0, 0, 1);
        }
        // Lead slightly ahead of pack so eggs rain right across runners' field of view.
        this.tmpCenter.addScaledVector(this.tmpForward, 1.8);
        this.tmpCenter.y = 6.8;
      } else {
        this.sceneController.camera.getWorldDirection(this.tmpForward);
        this.tmpForward.y = 0;
        if (this.tmpForward.lengthSq() < 0.001) this.tmpForward.set(0, 0, -1);
        this.tmpForward.normalize();
        this.tmpCenter.copy(this.sceneController.camera.position).addScaledVector(this.tmpForward, 9);
        this.tmpCenter.y = 7.5;
      }
    }

    this.tmpRight.set(-this.tmpForward.z, 0, this.tmpForward.x).normalize();

    const toSpawn = Math.min(requested, this.maxEggs);
    for (let i = 0; i < toSpawn; i += 1) {
      const slot = this.acquireSlot();
      const spreadX = (Math.random() - 0.5) * 6.8;
      const spreadZ = (Math.random() - 0.5) * 6.2;
      const heightBoost = Math.random() * 4.8 + i * 0.14;

      slot.active = true;
      slot.spawnSeq = ++this.seqCounter;
      slot.age = 0;
      slot.lifetime = 6.2 + Math.random() * 2.8;
      slot.bounces = 0;
      slot.squash = 0;
      slot.restitution = 0.48 + Math.random() * 0.14;

      slot.wrapper.visible = true;
      slot.wrapper.position.set(
        this.tmpCenter.x + this.tmpRight.x * spreadX + this.tmpForward.x * spreadZ,
        this.tmpCenter.y + heightBoost,
        this.tmpCenter.z + this.tmpRight.z * spreadX + this.tmpForward.z * spreadZ,
      );
      slot.wrapper.rotation.set(
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2,
      );
      const baseScale = 0.92 + Math.random() * 0.28;
      slot.wrapper.scale.setScalar(baseScale);
      slot.wrapper.userData.baseScale = baseScale;

      slot.vx = (Math.random() - 0.5) * 2.4;
      slot.vy = -1.2 - Math.random() * 2.5;
      slot.vz = (Math.random() - 0.5) * 2.4;
      slot.rxVel = (Math.random() - 0.5) * 7.5;
      slot.ryVel = (Math.random() - 0.5) * 6.5;
      slot.rzVel = (Math.random() - 0.5) * 7.5;
    }

    this.recomputeActiveCount();
    return toSpawn;
  }

  public getActiveEggCount(): number {
    return this.activeCount;
  }

  public getMaxEggs(): number {
    return this.maxEggs;
  }

  public setQuality(quality: QualityTier): void {
    this.quality = quality;
    for (const slot of this.slots) {
      this.applyShadowPolicy(slot.model);
    }
  }

  public clear(): void {
    for (const slot of this.slots) {
      slot.active = false;
      slot.wrapper.visible = false;
    }
    for (const ring of this.rings) {
      ring.active = false;
      ring.mesh.visible = false;
    }
    this.activeCount = 0;
  }

  public update(dt: number, _elapsedSec: number): void {
    if (this.disposed) return;
    const clampedDt = Math.min(0.08, Math.max(0, dt));
    const minY = this.eggRadius;
    let count = 0;

    for (const slot of this.slots) {
      if (!slot.active) continue;
      slot.age += clampedDt;
      if (slot.age >= slot.lifetime) {
        slot.active = false;
        slot.wrapper.visible = false;
        continue;
      }

      count += 1;
      slot.vy += GRAVITY * clampedDt;

      slot.wrapper.position.x += slot.vx * clampedDt;
      slot.wrapper.position.y += slot.vy * clampedDt;
      slot.wrapper.position.z += slot.vz * clampedDt;

      slot.wrapper.rotation.x += slot.rxVel * clampedDt;
      slot.wrapper.rotation.y += slot.ryVel * clampedDt;
      slot.wrapper.rotation.z += slot.rzVel * clampedDt;

      if (slot.wrapper.position.y <= minY) {
        const impactSpeed = Math.abs(slot.vy);
        slot.wrapper.position.y = minY;

        if (impactSpeed > 1.35) {
          slot.vy = impactSpeed * slot.restitution;
          slot.vx = slot.vx * FLOOR_FRICTION + (Math.random() - 0.5) * 1.1;
          slot.vz = slot.vz * FLOOR_FRICTION + (Math.random() - 0.5) * 1.1;
          slot.rxVel = (Math.random() - 0.5) * 9.0;
          slot.rzVel = (Math.random() - 0.5) * 9.0;
          slot.squash = Math.min(0.32, impactSpeed * 0.032);
          slot.bounces += 1;

          this.emitSplashRing(slot.wrapper.position.x, slot.wrapper.position.z);
          this.options.onBounce?.(slot.wrapper.position, impactSpeed);
        } else {
          // Gentle settling & rolling damping
          slot.vy = 0;
          slot.vx *= 0.92;
          slot.vz *= 0.92;
          slot.rxVel *= 0.85;
          slot.ryVel *= 0.85;
          slot.rzVel *= 0.85;
        }
      }

      // Smooth squash-stretch pulse + graceful shrink-out during last 1.2s
      slot.squash = Math.max(0, slot.squash - clampedDt * 2.2);
      const baseScale = (slot.wrapper.userData.baseScale as number | undefined) ?? 1;
      const remain = slot.lifetime - slot.age;
      const lifeScale = remain < 1.2 ? THREE.MathUtils.clamp(remain / 1.2, 0.001, 1) : 1;
      const sy = (1 - slot.squash) * baseScale * lifeScale;
      const sxz = (1 + slot.squash * 0.65) * baseScale * lifeScale;
      slot.wrapper.scale.set(sxz, sy, sxz);
    }

    this.activeCount = count;
    this.updateSplashRings(clampedDt);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clear();
    this.sceneController.scene.remove(this.eggContainer);
    this.sceneController.scene.remove(this.ringContainer);
    this.ringGeom.dispose();
    for (const ring of this.rings) {
      ring.mat.dispose();
    }
    if (this.ownsTemplate) {
      disposeObjectTreeResources(this.eggTemplate);
    }
  }

  private acquireSlot(): EggSlot {
    let oldest = this.slots[0];
    for (const slot of this.slots) {
      if (!slot.active) return slot;
      if (slot.spawnSeq < oldest.spawnSeq) {
        oldest = slot;
      }
    }
    // Pool full: recycle oldest active egg cleanly so bursts never grow memory!
    return oldest;
  }

  private recomputeActiveCount(): void {
    let count = 0;
    for (const slot of this.slots) {
      if (slot.active) count += 1;
    }
    this.activeCount = count;
  }

  private emitSplashRing(x: number, z: number): void {
    const cap =
      this.quality === 'lite' ? 8 : this.quality === 'balanced' ? 16 : MAX_SPLASH_RINGS;
    const ring = this.rings[this.ringCursor % cap];
    this.ringCursor = (this.ringCursor + 1) % cap;

    ring.active = true;
    ring.age = 0;
    ring.lifetime = 0.42;
    ring.mesh.visible = true;
    ring.mesh.position.set(x, 0.025, z);
    ring.mesh.scale.setScalar(0.5);
    ring.mat.opacity = 0.72;
  }

  private updateSplashRings(dt: number): void {
    for (const ring of this.rings) {
      if (!ring.active) continue;
      ring.age += dt;
      if (ring.age >= ring.lifetime) {
        ring.active = false;
        ring.mesh.visible = false;
        continue;
      }
      const u = ring.age / ring.lifetime;
      ring.mesh.scale.setScalar(0.5 + u * 2.4);
      ring.mat.opacity = (1 - u) * 0.65;
    }
  }

  private applyShadowPolicy(model: THREE.Object3D): void {
    const cast = this.quality === 'high';
    model.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = cast;
        obj.receiveShadow = true;
      }
    });
  }

  private async loadDefaultEggModel(url: string): Promise<void> {
    try {
      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(url);
      if (this.disposed) {
        disposeObjectTreeResources(gltf.scene);
        return;
      }
      gltf.scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const mat of mats) {
            mat.vertexColors = Boolean(obj.geometry.getAttribute('color'));
            mat.needsUpdate = true;
          }
        }
      });
      this.setEggTemplate(gltf.scene, this.eggRadius);
      this.ownsTemplate = true;
    } catch {
      // Procedural egg fallback is already active and rendering cleanly.
    }
  }
}
