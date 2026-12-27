import {
  ACESFilmicToneMapping,
  PCFSoftShadowMap,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from 'three';
import type {
  CameraFocusTarget,
  CameraMode,
  ISceneController,
  QualityTier,
  WeatherMode,
} from '../contracts/index.js';
import { createCameraDirector, type CameraDirector } from './cameraDirector.js';
import { createEnvironment, type EnvironmentController } from './environment.js';
import { getTrackPoint, getTrackTangent } from './trackMath.js';
import { createWeatherSystem, type WeatherSystem } from './weather.js';

export interface SceneControllerOptions {
  weather?: WeatherMode;
  cameraMode?: CameraMode;
  quality?: QualityTier;
}

const MAX_PIXEL_RATIO_BY_QUALITY: Record<QualityTier, number> = {
  high: 2.0,
  balanced: 1.5,
  lite: 1.0,
};

export class SceneController implements ISceneController {
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly renderer: WebGLRenderer;

  private readonly container: HTMLElement;
  private readonly environment: EnvironmentController;
  private readonly weatherFx: WeatherSystem;
  private readonly director: CameraDirector;
  private readonly rainCenter = new Vector3();

  private weather: WeatherMode;
  private cameraMode: CameraMode;
  private quality: QualityTier;
  private disposed = false;

  constructor(container: HTMLElement, options: SceneControllerOptions = {}) {
    this.container = container;
    this.weather = options.weather ?? 'rainy';
    this.cameraMode = options.cameraMode ?? 'auto';
    this.quality = options.quality ?? 'high';

    const initWidth = Math.max(1, container.clientWidth || window.innerWidth || 1080);
    const initHeight = Math.max(1, container.clientHeight || window.innerHeight || 1920);
    const isPortrait = initWidth / initHeight < 0.85;

    this.scene = new Scene();
    this.camera = new PerspectiveCamera(isPortrait ? 56 : 46, initWidth / initHeight, 0.15, 220);

    this.renderer = new WebGLRenderer({
      antialias: this.quality !== 'lite',
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = this.quality !== 'lite';
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    this.renderer.setPixelRatio(this.computePixelRatio());
    this.renderer.setSize(initWidth, initHeight);

    const canvas = this.renderer.domElement;
    canvas.style.width = '100%';
    canvas.style.height = '100%';
    canvas.style.display = 'block';
    container.appendChild(canvas);

    this.environment = createEnvironment(this.renderer, this.scene, this.weather, this.quality);
    this.weatherFx = createWeatherSystem(this.weather, this.quality);
    this.scene.add(this.weatherFx.group);

    this.director = createCameraDirector(this.camera);
    this.director.setMode(this.cameraMode);
    this.director.updateAspect(initWidth, initHeight);
    this.director.snap();
  }

  private computePixelRatio(): number {
    const raw = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    return Math.min(raw, MAX_PIXEL_RATIO_BY_QUALITY[this.quality]);
  }

  setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.director.setMode(mode);
  }

  getCameraMode(): CameraMode {
    return this.cameraMode;
  }

  setWeather(weather: WeatherMode): void {
    if (this.weather === weather) return;
    this.weather = weather;
    this.environment.setWeather(weather);
    this.weatherFx.setWeather(weather);
  }

  getWeather(): WeatherMode {
    return this.weather;
  }

  setQuality(quality: QualityTier): void {
    if (this.quality === quality) return;
    this.quality = quality;
    this.renderer.shadowMap.enabled = quality !== 'lite';
    this.renderer.setPixelRatio(this.computePixelRatio());
    this.environment.setQuality(quality);
    this.weatherFx.setQuality(quality);
  }

  getQuality(): QualityTier {
    return this.quality;
  }

  setFocusTarget(target: CameraFocusTarget | null): void {
    this.director.setFocusTarget(target);
  }

  setPackAnchor(position: Vector3 | null): void {
    this.director.setPackAnchor(position);
  }

  setTeamHeroActive(active: boolean): void {
    this.director.setTeamHeroActive(active);
  }

  getTrackPoint(progress: number, lane: number, out?: Vector3): Vector3 {
    return getTrackPoint(progress, lane, out);
  }

  getTrackTangent(progress: number, lane: number, out?: Vector3): Vector3 {
    return getTrackTangent(progress, lane, out);
  }

  update(dt: number, elapsedSec: number): void {
    if (this.disposed) return;
    this.director.update(dt, elapsedSec);
    this.environment.update(elapsedSec);
    this.director.getFocusCenter(this.rainCenter);
    this.weatherFx.update(dt, elapsedSec, this.rainCenter);
  }

  render(): void {
    if (this.disposed) return;
    this.renderer.render(this.scene, this.camera);
  }

  resize(width: number, height: number): void {
    if (this.disposed) return;
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.director.updateAspect(w, h);
    this.renderer.setPixelRatio(this.computePixelRatio());
    this.renderer.setSize(w, h);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.remove(this.weatherFx.group);
    this.weatherFx.dispose();
    this.environment.dispose();
    this.renderer.dispose();
    const canvas = this.renderer.domElement;
    if (canvas.parentElement === this.container) {
      this.container.removeChild(canvas);
    }
  }
}
