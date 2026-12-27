import {
  AdditiveBlending,
  BackSide,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  FogExp2,
  Group,
  HemisphereLight,
  IcosahedronGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  PointLight,
  RingGeometry,
  Scene,
  ShaderMaterial,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Texture,
  WebGLRenderer,
} from 'three';
import type { QualityTier, WeatherMode } from '../contracts/index.js';
import {
  createAsphaltTextures,
  createBrickFacadeTextures,
  createGlowTexture,
  createOvercastEnvMap,
  createReflectionStreakTexture,
  createStartLineDecalTexture,
  createTrackTextures,
  createTurfTextures,
} from './textures.js';
import {
  TRACK_HALF_STRAIGHT,
  TRACK_INNER_RADIUS,
  TRACK_MID_RADIUS,
  TRACK_OUTER_RADIUS,
  TRACK_PERIMETER,
  TRACK_STRAIGHT_LEN,
  TRACK_WIDTH,
} from './trackMath.js';

export interface EnvironmentController {
  readonly group: Group;
  readonly envMap: Texture;
  setWeather(weather: WeatherMode): void;
  setQuality(quality: QualityTier): void;
  update(elapsedSec: number): void;
  dispose(): void;
}

interface WeatherVisualConfig {
  fogColor: number;
  fogDensity: number;
  skyTop: number;
  skyMid: number;
  skyHorizon: number;
  hemiIntensity: number;
  keyIntensity: number;
  rimIntensity: number;
  floodGlowOpacity: number;
  beamOpacity: number;
  puddleReflectOpacity: number;
  exposureBoost: number;
  envIntensity: number;
}

const WEATHER_CONFIGS: Record<WeatherMode, WeatherVisualConfig> = {
  rainy: {
    fogColor: 0x1c2b3d,
    fogDensity: 0.0112,
    skyTop: 0x0b1524,
    skyMid: 0x1f354e,
    skyHorizon: 0x3b546f,
    hemiIntensity: 1.08,
    keyIntensity: 2.05,
    rimIntensity: 0.95,
    floodGlowOpacity: 0.92,
    beamOpacity: 0.16,
    puddleReflectOpacity: 0.56,
    exposureBoost: 1.12,
    envIntensity: 1.25,
  },
  drizzle: {
    fogColor: 0x203247,
    fogDensity: 0.0082,
    skyTop: 0x0e1a2c,
    skyMid: 0x253e59,
    skyHorizon: 0x45607c,
    hemiIntensity: 1.2,
    keyIntensity: 2.25,
    rimIntensity: 0.85,
    floodGlowOpacity: 0.78,
    beamOpacity: 0.11,
    puddleReflectOpacity: 0.42,
    exposureBoost: 1.14,
    envIntensity: 1.08,
  },
  clear_night: {
    fogColor: 0x111d2f,
    fogDensity: 0.0052,
    skyTop: 0x060d19,
    skyMid: 0x13243b,
    skyHorizon: 0x273f5c,
    hemiIntensity: 0.95,
    keyIntensity: 2.45,
    rimIntensity: 1.05,
    floodGlowOpacity: 0.65,
    beamOpacity: 0.07,
    puddleReflectOpacity: 0.24,
    exposureBoost: 1.16,
    envIntensity: 0.85,
  },
};

function buildTrackStripGeometry(
  innerR: number,
  outerR: number,
  straightSteps = 12,
  curveSteps = 64,
  repeatV = 12,
  y = 0,
): BufferGeometry {
  const spine: Array<{ xIn: number; zIn: number; xOut: number; zOut: number; s: number }> = [];
  const curveMidLen = Math.PI * TRACK_MID_RADIUS;
  let sAcc = 0;

  // Straight 1: x = -r, z: -12 -> +12
  for (let i = 0; i < straightSteps; i++) {
    const t = i / straightSteps;
    const z = -TRACK_HALF_STRAIGHT + t * TRACK_STRAIGHT_LEN;
    spine.push({ xIn: -innerR, zIn: z, xOut: -outerR, zOut: z, s: sAcc + t * TRACK_STRAIGHT_LEN });
  }
  sAcc += TRACK_STRAIGHT_LEN;

  // Curve 1: center (0, +12), theta: pi -> 0
  for (let i = 0; i < curveSteps; i++) {
    const t = i / curveSteps;
    const theta = Math.PI * (1 - t);
    const c = Math.cos(theta);
    const sn = Math.sin(theta);
    spine.push({
      xIn: c * innerR,
      zIn: TRACK_HALF_STRAIGHT + sn * innerR,
      xOut: c * outerR,
      zOut: TRACK_HALF_STRAIGHT + sn * outerR,
      s: sAcc + t * curveMidLen,
    });
  }
  sAcc += curveMidLen;

  // Straight 2: x = +r, z: +12 -> -12
  for (let i = 0; i < straightSteps; i++) {
    const t = i / straightSteps;
    const z = TRACK_HALF_STRAIGHT - t * TRACK_STRAIGHT_LEN;
    spine.push({ xIn: innerR, zIn: z, xOut: outerR, zOut: z, s: sAcc + t * TRACK_STRAIGHT_LEN });
  }
  sAcc += TRACK_STRAIGHT_LEN;

  // Curve 2: center (0, -12), theta: 0 -> -pi
  for (let i = 0; i < curveSteps; i++) {
    const t = i / curveSteps;
    const theta = -Math.PI * t;
    const c = Math.cos(theta);
    const sn = Math.sin(theta);
    spine.push({
      xIn: c * innerR,
      zIn: -TRACK_HALF_STRAIGHT + sn * innerR,
      xOut: c * outerR,
      zOut: -TRACK_HALF_STRAIGHT + sn * outerR,
      s: sAcc + t * curveMidLen,
    });
  }

  // Close loop seamlessly with exact repeatV.
  spine.push({
    xIn: spine[0].xIn,
    zIn: spine[0].zIn,
    xOut: spine[0].xOut,
    zOut: spine[0].zOut,
    s: TRACK_PERIMETER,
  });

  const vertCount = spine.length * 2;
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  for (let i = 0; i < spine.length; i++) {
    const p = spine[i];
    const v = (p.s / TRACK_PERIMETER) * repeatV;

    const vi = i * 2;
    // Inner vertex (u = 0)
    positions[vi * 3] = p.xIn;
    positions[vi * 3 + 1] = y;
    positions[vi * 3 + 2] = p.zIn;
    normals[vi * 3 + 1] = 1;
    uvs[vi * 2] = 0;
    uvs[vi * 2 + 1] = v;

    // Outer vertex (u = 1)
    positions[(vi + 1) * 3] = p.xOut;
    positions[(vi + 1) * 3 + 1] = y;
    positions[(vi + 1) * 3 + 2] = p.zOut;
    normals[(vi + 1) * 3 + 1] = 1;
    uvs[(vi + 1) * 2] = 1;
    uvs[(vi + 1) * 2 + 1] = v;

    if (i < spine.length - 1) {
      const a = vi;
      const b = vi + 1;
      const c = vi + 2;
      const d = vi + 3;
      // Verified CCW winding yielding normal (0, +1, 0).
      indices.push(a, b, c);
      indices.push(b, d, c);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(positions, 3));
  geo.setAttribute('normal', new BufferAttribute(normals, 3));
  geo.setAttribute('uv', new BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

function buildCurbWallGeometry(
  innerR: number,
  outerR: number,
  height: number,
  straightSteps = 10,
  curveSteps = 48,
): BufferGeometry {
  const ringPts: Array<{ xIn: number; zIn: number; xOut: number; zOut: number }> = [];

  for (let i = 0; i < straightSteps; i++) {
    const z = -TRACK_HALF_STRAIGHT + (i / straightSteps) * TRACK_STRAIGHT_LEN;
    ringPts.push({ xIn: -innerR, zIn: z, xOut: -outerR, zOut: z });
  }
  for (let i = 0; i < curveSteps; i++) {
    const theta = Math.PI * (1 - i / curveSteps);
    const c = Math.cos(theta);
    const sn = Math.sin(theta);
    ringPts.push({
      xIn: c * innerR,
      zIn: TRACK_HALF_STRAIGHT + sn * innerR,
      xOut: c * outerR,
      zOut: TRACK_HALF_STRAIGHT + sn * outerR,
    });
  }
  for (let i = 0; i < straightSteps; i++) {
    const z = TRACK_HALF_STRAIGHT - (i / straightSteps) * TRACK_STRAIGHT_LEN;
    ringPts.push({ xIn: innerR, zIn: z, xOut: outerR, zOut: z });
  }
  for (let i = 0; i < curveSteps; i++) {
    const theta = -Math.PI * (i / curveSteps);
    const c = Math.cos(theta);
    const sn = Math.sin(theta);
    ringPts.push({
      xIn: c * innerR,
      zIn: -TRACK_HALF_STRAIGHT + sn * innerR,
      xOut: c * outerR,
      zOut: -TRACK_HALF_STRAIGHT + sn * outerR,
    });
  }
  ringPts.push(ringPts[0]);

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const pushQuad = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    dx: number, dy: number, dz: number,
    u0: number, u1: number,
  ) => {
    const base = positions.length / 3;
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz);
    uvs.push(u0, 0, u1, 0, u0, 1, u1, 1);
    indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  };

  for (let i = 0; i < ringPts.length - 1; i++) {
    const p = ringPts[i];
    const n = ringPts[i + 1];
    const u0 = i / 8;
    const u1 = (i + 1) / 8;
    // Top cap (+Y)
    pushQuad(p.xIn, height, p.zIn, p.xOut, height, p.zOut, n.xIn, height, n.zIn, n.xOut, height, n.zOut, u0, u1);
    // Inner face
    pushQuad(p.xIn, 0, p.zIn, p.xIn, height, p.zIn, n.xIn, 0, n.zIn, n.xIn, height, n.zIn, u0, u1);
    // Outer face
    pushQuad(p.xOut, height, p.zOut, p.xOut, 0, p.zOut, n.xOut, height, n.zOut, n.xOut, 0, n.zOut, u0, u1);
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildOvalInfieldGeometry(radius: number): BufferGeometry {
  const shape = new Shape();
  const curveSteps = 48;

  // In Shape XY (which rotates -PI/2 around X to XZ).
  shape.moveTo(-radius, -TRACK_HALF_STRAIGHT);
  shape.lineTo(-radius, TRACK_HALF_STRAIGHT);
  for (let i = 1; i <= curveSteps; i++) {
    const theta = Math.PI * (1 - i / curveSteps);
    shape.lineTo(Math.cos(theta) * radius, TRACK_HALF_STRAIGHT + Math.sin(theta) * radius);
  }
  shape.lineTo(radius, -TRACK_HALF_STRAIGHT);
  for (let i = 1; i <= curveSteps; i++) {
    const theta = -Math.PI * (i / curveSteps);
    shape.lineTo(Math.cos(theta) * radius, -TRACK_HALF_STRAIGHT + Math.sin(theta) * radius);
  }

  const geo = new ShapeGeometry(shape, 1);
  geo.rotateX(-Math.PI / 2);

  // Normalize planar UVs to [0,1] across the stadium width/length so grass stripes stay straight.
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  const spanX = radius * 2;
  const spanZ = (TRACK_HALF_STRAIGHT + radius) * 2;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, (pos.getX(i) + radius) / spanX, (pos.getZ(i) + TRACK_HALF_STRAIGHT + radius) / spanZ);
  }
  uv.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function createClockTexture(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const cx = 128;
  const cy = 128;

  const bg = ctx.createRadialGradient(cx, cy, 10, cx, cy, 118);
  bg.addColorStop(0, '#fff5dc');
  bg.addColorStop(0.84, '#f2dfba');
  bg.addColorStop(1, '#c9ab78');
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.arc(cx, cy, 116, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#332922';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(cx, cy, 112, 0, Math.PI * 2);
  ctx.stroke();

  // Hour marks.
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(a);
    ctx.fillStyle = '#2a201b';
    ctx.fillRect(i % 3 === 0 ? -5 : -3, -98, i % 3 === 0 ? 10 : 6, i % 3 === 0 ? 22 : 14);
    ctx.restore();
  }

  // Evening training time (~9:18 PM).
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((9.3 / 12) * Math.PI * 2);
  ctx.fillStyle = '#221a16';
  ctx.fillRect(-5, -58, 10, 66);
  ctx.restore();

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((18 / 60) * Math.PI * 2);
  ctx.fillStyle = '#221a16';
  ctx.fillRect(-3.5, -82, 7, 92);
  ctx.restore();

  ctx.fillStyle = '#8b2626';
  ctx.beginPath();
  ctx.arc(cx, cy, 8, 0, Math.PI * 2);
  ctx.fill();

  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSkyDome(initial: WeatherVisualConfig): {
  mesh: Mesh;
  material: ShaderMaterial;
} {
  const geo = new SphereGeometry(130, 32, 20);
  const material = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTopColor: { value: new Color(initial.skyTop) },
      uMidColor: { value: new Color(initial.skyMid) },
      uHorizonColor: { value: new Color(initial.skyHorizon) },
      uTime: { value: 0 },
      uCloudStrength: { value: 0.24 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform float uTime;
      uniform float uCloudStrength;
      varying vec3 vWorldDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash(i);
        float b = hash(i + vec2(1.0, 0.0));
        float c = hash(i + vec2(0.0, 1.0));
        float d = hash(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      void main() {
        float h = clamp(vWorldDir.y, 0.0, 1.0);
        vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.28, h));
        col = mix(col, uTopColor, smoothstep(0.24, 0.85, h));

        // Subtle drifting storm clouds above the horizon.
        vec2 cloudUv = vWorldDir.xz / (h + 0.22) * 1.45 + vec2(uTime * 0.014, -uTime * 0.008);
        float n = noise(cloudUv) * 0.65 + noise(cloudUv * 2.3 + vec2(4.2, 1.7)) * 0.35;
        float band = smoothstep(0.04, 0.32, h) * (1.0 - smoothstep(0.65, 0.98, h));
        col += vec3(0.14, 0.20, 0.28) * (n - 0.35) * uCloudStrength * band;

        // Soft diffused moonlight/city-glow scatter behind the North campus building (-Z).
        vec3 glowDir = normalize(vec3(-0.22, 0.24, -0.94));
        float glow = pow(max(dot(normalize(vWorldDir), glowDir), 0.0), 8.0);
        col += vec3(0.24, 0.30, 0.42) * glow * 0.55;

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  return { mesh: new Mesh(geo, material), material };
}

function createVolumetricBeamMaterial(colorHex: number, opacity: number): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    side: DoubleSide,
    uniforms: {
      uColor: { value: new Color(colorHex) },
      uOpacity: { value: opacity },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalV = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalV;
      varying vec3 vViewPos;
      void main() {
        float vertical = pow(clamp(vUv.y, 0.0, 1.0), 1.65) * smoothstep(0.0, 0.14, 1.0 - vUv.y);
        float facing = abs(dot(normalize(vNormalV), normalize(vViewPos)));
        float edge = pow(facing, 1.45);
        float alpha = vertical * edge * uOpacity;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });
}

function buildCampusBuilding(
  width: number,
  height: number,
  depth: number,
  brickSet: ReturnType<typeof createBrickFacadeTextures>,
  withClockTower: boolean,
  clockTex?: CanvasTexture,
): Group {
  const g = new Group();
  const bodyGeo = new BoxGeometry(width, height, depth);
  const sideMat = new MeshStandardMaterial({ color: 0x4c2220, roughness: 0.88, metalness: 0.04 });
  const roofMat = new MeshStandardMaterial({ color: 0x222832, roughness: 0.65, metalness: 0.18 });
  const facadeMat = new MeshStandardMaterial({
    map: brickSet.map,
    emissive: new Color(0xffffff),
    emissiveMap: brickSet.emissiveMap,
    emissiveIntensity: 1.08,
    roughnessMap: brickSet.roughnessMap,
    roughness: 0.78,
    metalness: 0.08,
  });

  // Front (+Z) & Back (-Z) get glowing classroom windows; sides/top/bottom use muted damp brick/slate.
  const body = new Mesh(bodyGeo, [sideMat, sideMat, roofMat, roofMat, facadeMat, facadeMat]);
  body.position.y = height * 0.5;
  body.castShadow = false;
  body.receiveShadow = true;
  g.add(body);

  // Dark overhanging slate cornice & parapet trim.
  const cornice = new Mesh(new BoxGeometry(width + 1.0, 0.65, depth + 0.9), roofMat);
  cornice.position.y = height + 0.25;
  g.add(cornice);

  // Shallow pitched campus roof cap.
  const roofRidge = new Mesh(new BoxGeometry(width - 1.2, 1.6, depth * 0.65), roofMat);
  roofRidge.position.y = height + 1.15;
  g.add(roofRidge);

  // Subtle entrance canopy spilling warm campus porch glow.
  const awning = new Mesh(new BoxGeometry(7.2, 0.35, 2.4), new MeshStandardMaterial({ color: 0x3b3536, roughness: 0.6 }));
  awning.position.set(withClockTower ? -4.5 : 0, 3.2, depth * 0.5 + 1.1);
  g.add(awning);

  const porchLight = new Mesh(
    new PlaneGeometry(5.6, 0.2),
    new MeshBasicMaterial({ color: 0xffd194 }),
  );
  porchLight.rotation.x = Math.PI / 2;
  porchLight.position.set(withClockTower ? -4.5 : 0, 3.01, depth * 0.5 + 1.2);
  g.add(porchLight);

  if (withClockTower && clockTex) {
    // Handsome central clocktower pediment right behind straightaway runner sightline!
    const towerX = -4.5;
    const towerW = 7.4;
    const towerH = height + 5.2;
    const tower = new Mesh(
      new BoxGeometry(towerW, towerH, depth * 0.38),
      new MeshStandardMaterial({ color: 0x5c2924, roughness: 0.85, metalness: 0.05 }),
    );
    tower.position.set(towerX, towerH * 0.5, depth * 0.33);
    g.add(tower);

    const towerCap = new Mesh(new BoxGeometry(towerW + 0.8, 0.85, depth * 0.42), roofMat);
    towerCap.position.set(towerX, towerH + 0.3, depth * 0.33);
    g.add(towerCap);

    const clockSpire = new Mesh(new ConeGeometry(3.8, 3.2, 4), roofMat);
    clockSpire.rotation.y = Math.PI / 4;
    clockSpire.position.set(towerX, towerH + 2.2, depth * 0.33);
    g.add(clockSpire);

    const dialBezel = new Mesh(
      new CylinderGeometry(1.62, 1.62, 0.16, 28),
      new MeshStandardMaterial({ color: 0x332c28, roughness: 0.65 }),
    );
    dialBezel.rotation.x = Math.PI / 2;
    dialBezel.position.set(towerX, height + 2.1, depth * 0.52 + 0.02);
    g.add(dialBezel);

    const dial = new Mesh(
      new CircleGeometry(1.52, 32),
      new MeshBasicMaterial({ map: clockTex }),
    );
    dial.position.set(towerX, height + 2.1, depth * 0.52 + 0.11);
    g.add(dial);

    // Subtle soft warm rim around the clock face.
    const dialHalo = new Mesh(
      new RingGeometry(1.48, 1.72, 28),
      new MeshBasicMaterial({ color: 0xfbe2b2, side: DoubleSide }),
    );
    dialHalo.position.set(towerX, height + 2.1, depth * 0.52 + 0.12);
    g.add(dialHalo);
  }

  return g;
}

function buildFloodlightTower(
  x: number,
  z: number,
  targetX: number,
  targetZ: number,
  glowTex: Texture,
  colorHex: number,
  beamOpacity: number,
  glowOpacity: number,
): { group: Group; glowSprite: Sprite; beamMat: ShaderMaterial } {
  const g = new Group();
  g.position.set(x, 0, z);
  const yaw = Math.atan2(targetX - x, targetZ - z);
  g.rotation.y = yaw;

  const poleMat = new MeshStandardMaterial({ color: 0x3b444f, roughness: 0.45, metalness: 0.72 });
  const base = new Mesh(new CylinderGeometry(0.45, 0.62, 1.1, 10), new MeshStandardMaterial({ color: 0x4b515a, roughness: 0.85 }));
  base.position.y = 0.55;
  g.add(base);

  const height = 14.5;
  const mast = new Mesh(new CylinderGeometry(0.16, 0.34, height, 10), poleMat);
  mast.position.y = height * 0.5 + 0.5;
  g.add(mast);

  // Head mounting rack slightly tilted down toward track center.
  const head = new Group();
  head.position.set(0, height + 0.4, 0.25);
  head.rotation.x = 0.48;

  const frame = new Mesh(new BoxGeometry(3.5, 1.55, 0.38), poleMat);
  head.add(frame);

  const lampMat = new MeshBasicMaterial({ color: colorHex });
  for (let row = -0.35; row <= 0.35; row += 0.7) {
    for (let col = -1.2; col <= 1.21; col += 0.8) {
      const panel = new Mesh(new PlaneGeometry(0.62, 0.48), lampMat);
      panel.position.set(col, row, 0.21);
      head.add(panel);
    }
  }
  g.add(head);

  // Soft radiant floodlight halo facing the viewer.
  const spriteMat = new SpriteMaterial({
    map: glowTex,
    color: colorHex,
    transparent: true,
    opacity: glowOpacity,
    depthWrite: false,
    blending: AdditiveBlending,
  });
  const glowSprite = new Sprite(spriteMat);
  glowSprite.position.set(0, height + 0.35, 0.85);
  glowSprite.scale.set(9.5, 9.5, 1);
  g.add(glowSprite);

  // Atmospheric volumetric downward rain cone.
  const beamMat = createVolumetricBeamMaterial(colorHex, beamOpacity);
  const beamLen = 21;
  const beamGeo = new ConeGeometry(6.8, beamLen, 20, 1, true);
  // Shift cone so apex starts at lamp head.
  beamGeo.translate(0, -beamLen * 0.5, 0);
  const beam = new Mesh(beamGeo, beamMat);
  beam.position.set(0, height + 0.35, 0.5);
  beam.rotation.x = -0.52;
  g.add(beam);

  return { group: g, glowSprite, beamMat };
}

function buildStreetLamp(
  x: number,
  z: number,
  faceDirX: number,
  glowTex: Texture,
  glowOpacity: number,
): { group: Group; glowSprite: Sprite } {
  const g = new Group();
  g.position.set(x, 0, z);

  const metalMat = new MeshStandardMaterial({ color: 0x262d36, roughness: 0.45, metalness: 0.7 });
  const pole = new Mesh(new CylinderGeometry(0.06, 0.1, 5.4, 8), metalMat);
  pole.position.y = 2.7;
  g.add(pole);

  const arm = new Mesh(new BoxGeometry(1.15, 0.08, 0.08), metalMat);
  arm.position.set(faceDirX * 0.55, 5.25, 0);
  g.add(arm);

  const lamp = new Mesh(new BoxGeometry(0.46, 0.12, 0.24), new MeshBasicMaterial({ color: 0xffd089 }));
  lamp.position.set(faceDirX * 1.0, 5.18, 0);
  g.add(lamp);

  const sprite = new Sprite(
    new SpriteMaterial({
      map: glowTex,
      color: 0xffb969,
      transparent: true,
      opacity: glowOpacity * 0.78,
      depthWrite: false,
      blending: AdditiveBlending,
    }),
  );
  sprite.position.set(faceDirX * 1.0, 5.1, 0);
  sprite.scale.set(4.6, 4.6, 1);
  g.add(sprite);

  return { group: g, glowSprite: sprite };
}

function buildTreeCluster(group: Group): void {
  const trunkMat = new MeshStandardMaterial({ color: 0x2c221d, roughness: 0.92 });
  const pineMats = [
    new MeshStandardMaterial({ color: 0x162f23, roughness: 0.78 }),
    new MeshStandardMaterial({ color: 0x1d3b2b, roughness: 0.75 }),
    new MeshStandardMaterial({ color: 0x224432, roughness: 0.72 }),
  ];
  const pineGeo1 = new ConeGeometry(2.1, 4.2, 8);
  const pineGeo2 = new ConeGeometry(1.6, 3.6, 8);
  const pineGeo3 = new ConeGeometry(1.1, 2.8, 7);
  const crownGeo = new IcosahedronGeometry(1.75, 1);
  const trunkGeo = new CylinderGeometry(0.18, 0.3, 3.0, 7);

  const addPine = (x: number, z: number, scale: number, seed: number) => {
    const t = new Group();
    t.position.set(x, 0, z);
    t.scale.setScalar(scale);
    const trunk = new Mesh(trunkGeo, trunkMat);
    trunk.position.y = 1.5;
    t.add(trunk);
    const mat = pineMats[seed % pineMats.length];
    const c1 = new Mesh(pineGeo1, mat);
    c1.position.y = 3.9;
    t.add(c1);
    const c2 = new Mesh(pineGeo2, pineMats[(seed + 1) % pineMats.length]);
    c2.position.y = 5.9;
    t.add(c2);
    const c3 = new Mesh(pineGeo3, pineMats[(seed + 2) % pineMats.length]);
    c3.position.y = 7.6;
    t.add(c3);
    t.rotation.y = seed * 1.1;
    group.add(t);
  };

  const addBroadleaf = (x: number, z: number, scale: number, seed: number) => {
    const t = new Group();
    t.position.set(x, 0, z);
    t.scale.setScalar(scale);
    const trunk = new Mesh(trunkGeo, trunkMat);
    trunk.position.y = 1.6;
    t.add(trunk);
    const main = new Mesh(crownGeo, pineMats[(seed + 1) % pineMats.length]);
    main.position.set(0, 4.2, 0);
    main.scale.set(1.25, 0.96, 1.15);
    t.add(main);
    const subA = new Mesh(crownGeo, pineMats[seed % pineMats.length]);
    subA.position.set(1.1, 3.6, 0.5);
    subA.scale.set(0.76, 0.68, 0.72);
    t.add(subA);
    const subB = new Mesh(crownGeo, pineMats[(seed + 2) % pineMats.length]);
    subB.position.set(-1.05, 3.8, -0.4);
    subB.scale.set(0.82, 0.72, 0.75);
    t.add(subB);
    group.add(t);
  };

  // Curated perimeter positions that keep the hero camera -> North clocktower sightline open
  // while framing the wet red track richly from every 360° orbit angle.
  const placements: Array<[number, number, number, 'pine' | 'leaf']> = [
    // Flanking left & right behind the North curve.
    [-25.5, -21.0, 1.18, 'pine'],
    [-26.8, -28.0, 1.32, 'leaf'],
    [-21.8, -30.5, 1.05, 'pine'],
    [-6.2, -31.0, 0.95, 'leaf'],
    [2.8, -31.5, 1.15, 'pine'],
    [10.2, -30.0, 1.25, 'leaf'],
    [18.5, -27.5, 1.28, 'pine'],
    [23.8, -22.2, 1.1, 'leaf'],
    // West outer side behind Hero Straight walkway (creates rich depth behind fence).
    [-25.5, -10.5, 1.12, 'leaf'],
    [-26.2, -2.5, 1.24, 'pine'],
    [-25.4, 5.5, 1.08, 'leaf'],
    [-26.0, 13.5, 1.2, 'pine'],
    [-23.5, 22.0, 1.18, 'leaf'],
    // South perimeter curve.
    [-16.0, 31.5, 1.25, 'pine'],
    [-6.5, 34.0, 1.15, 'leaf'],
    [5.0, 34.2, 1.2, 'pine'],
    [15.5, 31.0, 1.12, 'leaf'],
    // East outer edge behind bleachers.
    [32.0, -14.0, 1.3, 'pine'],
    [33.5, -2.0, 1.2, 'leaf'],
    [32.5, 10.5, 1.26, 'pine'],
    [28.5, 22.5, 1.18, 'leaf'],
  ];

  placements.forEach(([x, z, s, kind], idx) => {
    if (kind === 'pine') addPine(x, z, s, idx);
    else addBroadleaf(x, z, s, idx);
  });
}

function buildFenceAndBleachers(group: Group): void {
  const postMat = new MeshStandardMaterial({ color: 0x3b434d, roughness: 0.48, metalness: 0.65 });
  const railMat = new MeshStandardMaterial({ color: 0x525d69, roughness: 0.42, metalness: 0.68 });
  const postGeo = new CylinderGeometry(0.04, 0.04, 1.18, 6);

  // Outer perimeter low stadium railing at r = TRACK_OUTER_RADIUS + 0.9 = 19.5 m.
  const fenceR = TRACK_OUTER_RADIUS + 0.95;
  const totalPosts = 72;
  const fenceRingPts: Array<[number, number]> = [];
  for (let i = 0; i < totalPosts; i++) {
    const u = i / totalPosts;
    let x = 0;
    let z = 0;
    const s = u * TRACK_PERIMETER;
    const curveLen = Math.PI * TRACK_MID_RADIUS;
    if (s < TRACK_STRAIGHT_LEN) {
      x = -fenceR;
      z = -TRACK_HALF_STRAIGHT + s;
    } else if (s < TRACK_STRAIGHT_LEN + curveLen) {
      const th = Math.PI * (1 - (s - TRACK_STRAIGHT_LEN) / curveLen);
      x = Math.cos(th) * fenceR;
      z = TRACK_HALF_STRAIGHT + Math.sin(th) * fenceR;
    } else if (s < TRACK_STRAIGHT_LEN * 2 + curveLen) {
      x = fenceR;
      z = TRACK_HALF_STRAIGHT - (s - TRACK_STRAIGHT_LEN - curveLen);
    } else {
      const th = -Math.PI * ((s - TRACK_STRAIGHT_LEN * 2 - curveLen) / curveLen);
      x = Math.cos(th) * fenceR;
      z = -TRACK_HALF_STRAIGHT + Math.sin(th) * fenceR;
    }
    fenceRingPts.push([x, z]);
    const post = new Mesh(postGeo, postMat);
    post.position.set(x, 0.59, z);
    group.add(post);
  }

  // Top & mid horizontal rails connecting fence posts.
  const railGeo = new BoxGeometry(0.04, 0.04, 1.0);
  for (let i = 0; i < fenceRingPts.length; i++) {
    const [x0, z0] = fenceRingPts[i];
    const [x1, z1] = fenceRingPts[(i + 1) % fenceRingPts.length];
    const len = Math.hypot(x1 - x0, z1 - z0);
    const yaw = Math.atan2(x1 - x0, z1 - z0);
    for (const ry of [0.58, 1.12]) {
      const rail = new Mesh(railGeo, railMat);
      rail.scale.set(1, 1, len);
      rail.position.set((x0 + x1) * 0.5, ry, (z0 + z1) * 0.5);
      rail.rotation.y = yaw;
      group.add(rail);
    }
  }

  // East-side covered stadium bleachers facing the track (-X) so back/orbit shots feel lush.
  const stand = new Group();
  stand.position.set(24.6, 0, 0);
  const concMat = new MeshStandardMaterial({ color: 0x3b4048, roughness: 0.78 });
  const roofMat = new MeshStandardMaterial({ color: 0x263240, roughness: 0.52, metalness: 0.35 });
  for (let step = 0; step < 5; step++) {
    const bench = new Mesh(new BoxGeometry(1.1, 0.52 + step * 0.45, 24.0), concMat);
    bench.position.set(step * 1.0, (0.52 + step * 0.45) * 0.5, 0);
    stand.add(bench);
  }
  for (const pz of [-10.5, 0, 10.5]) {
    const col = new Mesh(new CylinderGeometry(0.14, 0.16, 6.4, 8), postMat);
    col.position.set(4.5, 3.2, pz);
    stand.add(col);
  }
  const canopy = new Mesh(new BoxGeometry(7.2, 0.25, 26.0), roofMat);
  canopy.position.set(2.3, 6.4, 0);
  canopy.rotation.z = -0.14;
  stand.add(canopy);
  group.add(stand);

  // Subtle wet infield training markings (center line, center circle, cones).
  const lineMat = new MeshBasicMaterial({
    color: 0xcfe0ec,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
  });
  const midLine = new Mesh(new PlaneGeometry(21.2, 0.14), lineMat);
  midLine.rotation.x = -Math.PI / 2;
  midLine.position.y = -0.002;
  group.add(midLine);

  const centerRing = new Mesh(new RingGeometry(3.45, 3.6, 40), lineMat);
  centerRing.rotation.x = -Math.PI / 2;
  centerRing.position.y = -0.002;
  group.add(centerRing);

  const coneMat = new MeshStandardMaterial({ color: 0xf46d2c, roughness: 0.45 });
  const coneGeo = new ConeGeometry(0.18, 0.38, 10);
  for (let i = 0; i < 6; i++) {
    const cone = new Mesh(coneGeo, coneMat);
    cone.position.set(-10.6, 0.19, -7.5 + i * 3.0);
    group.add(cone);
  }
}

export function createEnvironment(
  renderer: WebGLRenderer,
  scene: Scene,
  initialWeather: WeatherMode,
  initialQuality: QualityTier,
): EnvironmentController {
  const group = new Group();
  group.name = 'StadiumEnvironment';

  const disposableTextures: Texture[] = [];
  const disposableGeometries: BufferGeometry[] = [];
  const disposableMaterials: Array<{ dispose: () => void }> = [];

  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 4);
  const env = createOvercastEnvMap(renderer);
  scene.environment = env.envMap;

  const wCfg = WEATHER_CONFIGS[initialWeather];
  const fog = new FogExp2(wCfg.fogColor, wCfg.fogDensity);
  scene.fog = fog;
  scene.background = new Color(wCfg.fogColor);

  // Sky dome.
  const sky = createSkyDome(wCfg);
  group.add(sky.mesh);
  disposableGeometries.push(sky.mesh.geometry);
  disposableMaterials.push(sky.material);

  // Lights.
  const hemiLight = new HemisphereLight(0x8bb4e0, 0x452428, wCfg.hemiIntensity);
  group.add(hemiLight);

  const keyLight = new DirectionalLight(0xe6f2ff, wCfg.keyIntensity);
  keyLight.position.set(-18, 26, 22);
  keyLight.target.position.set(-12, 0, -2);
  keyLight.castShadow = initialQuality !== 'lite';
  const shadowSize = initialQuality === 'high' ? 2048 : 1024;
  keyLight.shadow.mapSize.set(shadowSize, shadowSize);
  keyLight.shadow.camera.near = 4;
  keyLight.shadow.camera.far = 92;
  keyLight.shadow.camera.left = -26;
  keyLight.shadow.camera.right = 26;
  keyLight.shadow.camera.top = 28;
  keyLight.shadow.camera.bottom = -28;
  keyLight.shadow.bias = -0.0004;
  keyLight.shadow.normalBias = 0.03;
  group.add(keyLight);
  group.add(keyLight.target);

  // Warm-amber campus back rim light carving crisp silhouettes against rain mist!
  const rimLight = new DirectionalLight(0xffdfb3, wCfg.rimIntensity);
  rimLight.position.set(12, 16, -32);
  group.add(rimLight);

  // Subtle strategic point lights along hero straight for real wet-puddle specular pools.
  const heroPoolLightCool = new PointLight(0xd2e9ff, 18, 28, 1.5);
  heroPoolLightCool.position.set(-19.5, 11.5, -14.5);
  group.add(heroPoolLightCool);

  const heroPoolLightWarm = new PointLight(0xffbe74, 14, 22, 1.6);
  heroPoolLightWarm.position.set(-20.2, 5.2, 1.5);
  group.add(heroPoolLightWarm);


  // Surrounding wet campus asphalt ground apron (prevents floating edges anywhere).
  const asphaltTex = createAsphaltTextures(Math.min(4, maxAniso));
  disposableTextures.push(...asphaltTex.textures);
  const apronGeo = new PlaneGeometry(180, 180);
  apronGeo.rotateX(-Math.PI / 2);
  const apronMat = new MeshStandardMaterial({
    map: asphaltTex.map,
    roughnessMap: asphaltTex.roughnessMap,
    roughness: 0.72,
    metalness: 0.14,
    envMapIntensity: wCfg.envIntensity * 0.75,
  });
  const apron = new Mesh(apronGeo, apronMat);
  apron.position.y = -0.03;
  apron.receiveShadow = true;
  group.add(apron);
  disposableGeometries.push(apronGeo);
  disposableMaterials.push(apronMat);

  // Wet green turf infield.
  const turfTex = createTurfTextures(Math.min(4, maxAniso));
  disposableTextures.push(...turfTex.textures);
  const infieldGeo = buildOvalInfieldGeometry(TRACK_INNER_RADIUS - 0.14);
  const infieldMat = new MeshStandardMaterial({
    map: turfTex.map,
    roughnessMap: turfTex.roughnessMap,
    roughness: 0.82,
    metalness: 0.05,
    envMapIntensity: wCfg.envIntensity * 0.6,
  });
  const infield = new Mesh(infieldGeo, infieldMat);
  infield.position.y = -0.008;
  infield.receiveShadow = true;
  group.add(infield);
  disposableGeometries.push(infieldGeo);
  disposableMaterials.push(infieldMat);

  // Hero wet red synthetic rubber track at EXACT Y = 0.0.
  const trackTex = createTrackTextures(maxAniso);
  disposableTextures.push(...trackTex.textures);
  const trackGeo = buildTrackStripGeometry(TRACK_INNER_RADIUS, TRACK_OUTER_RADIUS, 14, 64, 12, 0);
  const trackMat = new MeshPhysicalMaterial({
    map: trackTex.map,
    roughnessMap: trackTex.roughnessMap,
    bumpMap: trackTex.bumpMap,
    bumpScale: 0.015,
    clearcoat: initialQuality === 'lite' ? 0.35 : 1.0,
    clearcoatRoughness: 0.12,
    clearcoatRoughnessMap: trackTex.clearcoatRoughnessMap,
    roughness: 0.82,
    metalness: 0.08,
    envMapIntensity: wCfg.envIntensity,
  });
  const trackMesh = new Mesh(trackGeo, trackMat);
  trackMesh.name = 'WetRedTrack';
  trackMesh.receiveShadow = true;
  group.add(trackMesh);
  disposableGeometries.push(trackGeo);
  disposableMaterials.push(trackMat);

  // Crisp start/finish stripe & painted lane numbers (1..6) on the hero straight.
  const startDecalTex = createStartLineDecalTexture(maxAniso);
  disposableTextures.push(startDecalTex);
  const startDecalGeo = new PlaneGeometry(TRACK_WIDTH - 0.14, 2.75);
  startDecalGeo.rotateX(-Math.PI / 2);
  const startDecalMat = new MeshStandardMaterial({
    map: startDecalTex,
    transparent: true,
    opacity: 0.9,
    roughness: 0.32,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const startDecal = new Mesh(startDecalGeo, startDecalMat);
  startDecal.position.set(-TRACK_MID_RADIUS, 0.004, -1.5);
  startDecal.receiveShadow = true;
  group.add(startDecal);
  disposableGeometries.push(startDecalGeo);
  disposableMaterials.push(startDecalMat);

  // Elongated shimmering puddle reflection streaks aligned under floodlights & campus lights.
  const streakTex = createReflectionStreakTexture();
  disposableTextures.push(streakTex);
  const puddleSheens: Array<{ mat: MeshBasicMaterial; baseScale: number; phase: number; weight: number }> = [];
  const streakSpecs: Array<[number, number, number, number, number, number, number]> = [
    // [x, z, width, length, color, weight, rotY]
    [-16.4, -6.5, 2.8, 12.5, 0xd8ecff, 0.72, 0.12],
    [-13.8, -1.0, 2.4, 9.5, 0xffc67d, 0.56, -0.08],
    [-15.6, 5.2, 3.0, 11.5, 0xcbe4ff, 0.68, 0.05],
    [-17.5, 1.2, 2.0, 8.2, 0xffb869, 0.52, -0.04],
    [-14.2, -13.0, 2.8, 10.0, 0xbfdfff, 0.6, 0.35],
    [-11.8, 14.5, 3.0, 9.5, 0xd8ecff, 0.45, -0.62],
    [15.2, 0.0, 2.8, 12.0, 0xd4e8ff, 0.4, 0.0],
  ];
  const streakGeo = new PlaneGeometry(1, 1);
  streakGeo.rotateX(-Math.PI / 2);
  disposableGeometries.push(streakGeo);
  streakSpecs.forEach(([sx, sz, sw, sl, col, weight, rotY], idx) => {
    const mat = new MeshBasicMaterial({
      map: streakTex,
      color: col,
      transparent: true,
      opacity: wCfg.puddleReflectOpacity * weight,
      blending: AdditiveBlending,
      depthWrite: false,
    });
    const m = new Mesh(streakGeo, mat);
    m.position.set(sx, 0.0035, sz);
    m.scale.set(sw, 1, sl);
    m.rotation.y = rotY;
    group.add(m);
    disposableMaterials.push(mat);
    puddleSheens.push({ mat, baseScale: wCfg.puddleReflectOpacity * weight, phase: idx * 1.37, weight });
  });

  // Raised concrete inner & outer track curbs.
  const curbMat = new MeshStandardMaterial({ color: 0x767f8a, roughness: 0.66, metalness: 0.06 });
  const innerCurbGeo = buildCurbWallGeometry(TRACK_INNER_RADIUS - 0.16, TRACK_INNER_RADIUS - 0.01, 0.12);
  const outerCurbGeo = buildCurbWallGeometry(TRACK_OUTER_RADIUS + 0.01, TRACK_OUTER_RADIUS + 0.18, 0.14);
  const innerCurb = new Mesh(innerCurbGeo, curbMat);
  const outerCurb = new Mesh(outerCurbGeo, curbMat);
  innerCurb.receiveShadow = true;
  outerCurb.receiveShadow = true;
  group.add(innerCurb, outerCurb);
  disposableGeometries.push(innerCurbGeo, outerCurbGeo);
  disposableMaterials.push(curbMat);

  // Fence, bleachers, infield markings & training cones.
  buildFenceAndBleachers(group);

  // Campus red-brick teaching buildings framing the rainy stadium skyline.
  const mainBrick = createBrickFacadeTextures(7711, 12, 4);
  const wingBrick = createBrickFacadeTextures(9923, 9, 3);
  const southBrick = createBrickFacadeTextures(4417, 10, 3);
  const clockTex = createClockTexture();
  disposableTextures.push(...mainBrick.textures, ...wingBrick.textures, ...southBrick.textures, clockTex);

  const northBuilding = buildCampusBuilding(50, 15.6, 10.5, mainBrick, true, clockTex);
  northBuilding.position.set(-10.5, 0, -39.5);
  group.add(northBuilding);

  const westAnnex = buildCampusBuilding(38, 12.6, 9.0, wingBrick, false);
  westAnnex.rotation.y = Math.PI / 2;
  westAnnex.position.set(-34.5, 0, -2.5);
  group.add(westAnnex);

  const southBuilding = buildCampusBuilding(44, 13.0, 9.0, southBrick, false);
  southBuilding.rotation.y = Math.PI;
  southBuilding.position.set(-4.0, 0, 41.5);
  group.add(southBuilding);

  // Lush wet dark campus pines & broadleaf trees.
  buildTreeCluster(group);

  // 4 stadium floodlight towers + 4 warm amber campus streetlamps.
  const glowTex = createGlowTexture();
  disposableTextures.push(glowTex);

  const floodSpecs: Array<[number, number, number, number, number]> = [
    [-22.8, -24.8, -12.0, -4.0, 0xe8f3ff], // NW hero cool-white floodlight
    [13.0, -30.5, 0.0, -8.0, 0xfff0d6],    // NE warm-white floodlight
    [-22.8, 22.8, -12.0, 4.0, 0xdceeff],   // SW front-fill floodlight
    [22.5, 22.5, 4.0, 4.0, 0xfff0d6],      // SE balance floodlight
  ];
  const floodLights = floodSpecs.map(([x, z, tx, tz, col]) => {
    const tower = buildFloodlightTower(x, z, tx, tz, glowTex, col, wCfg.beamOpacity, wCfg.floodGlowOpacity);
    group.add(tower.group);
    return tower;
  });

  const streetLamps = [
    buildStreetLamp(-21.2, -10.0, 1, glowTex, wCfg.floodGlowOpacity),
    buildStreetLamp(-21.2, 2.5, 1, glowTex, wCfg.floodGlowOpacity),
    buildStreetLamp(21.2, -8.5, -1, glowTex, wCfg.floodGlowOpacity),
    buildStreetLamp(21.2, 10.5, -1, glowTex, wCfg.floodGlowOpacity),
  ];
  streetLamps.forEach((l) => group.add(l.group));

  let activeWeather = initialWeather;
  let activeQuality = initialQuality;

  const applyWeatherAndQuality = () => {
    const cfg = WEATHER_CONFIGS[activeWeather];
    fog.color.setHex(cfg.fogColor);
    fog.density = cfg.fogDensity;
    (scene.background as Color).setHex(cfg.fogColor);

    sky.material.uniforms.uTopColor.value.setHex(cfg.skyTop);
    sky.material.uniforms.uMidColor.value.setHex(cfg.skyMid);
    sky.material.uniforms.uHorizonColor.value.setHex(cfg.skyHorizon);
    sky.material.uniforms.uCloudStrength.value =
      activeWeather === 'rainy' ? 0.28 : activeWeather === 'drizzle' ? 0.18 : 0.08;

    hemiLight.intensity = cfg.hemiIntensity;
    keyLight.intensity = cfg.keyIntensity;
    rimLight.intensity = cfg.rimIntensity;

    const qualityPointLightMult = activeQuality === 'lite' ? 0 : activeQuality === 'balanced' ? 0.72 : 1.0;
    heroPoolLightCool.intensity = 18 * qualityPointLightMult;
    heroPoolLightWarm.intensity = 14 * qualityPointLightMult;

    keyLight.castShadow = activeQuality !== 'lite';
    const nextShadowSize = activeQuality === 'high' ? 2048 : 1024;
    if (keyLight.shadow.mapSize.x !== nextShadowSize) {
      keyLight.shadow.mapSize.set(nextShadowSize, nextShadowSize);
      keyLight.shadow.map?.dispose();
      keyLight.shadow.map = null;
    }

    trackMat.clearcoat = activeQuality === 'lite' ? 0.35 : 1.0;
    trackMat.envMapIntensity = cfg.envIntensity * (activeQuality === 'lite' ? 0.7 : 1.0);
    apronMat.envMapIntensity = cfg.envIntensity * 0.7;
    infieldMat.envMapIntensity = cfg.envIntensity * 0.55;

    renderer.toneMappingExposure = cfg.exposureBoost;

    floodLights.forEach((t) => {
      (t.glowSprite.material as SpriteMaterial).opacity = cfg.floodGlowOpacity;
      t.beamMat.uniforms.uOpacity.value = activeQuality === 'lite' ? cfg.beamOpacity * 0.45 : cfg.beamOpacity;
    });
    streetLamps.forEach((l) => {
      (l.glowSprite.material as SpriteMaterial).opacity = cfg.floodGlowOpacity * 0.78;
    });
    puddleSheens.forEach((s) => {
      s.baseScale = cfg.puddleReflectOpacity * s.weight;
      s.mat.opacity = s.baseScale;
    });
  };

  scene.add(group);
  applyWeatherAndQuality();

  return {
    group,
    envMap: env.envMap,
    setWeather(weather: WeatherMode) {
      activeWeather = weather;
      applyWeatherAndQuality();
    },
    setQuality(quality: QualityTier) {
      activeQuality = quality;
      applyWeatherAndQuality();
    },
    update(elapsedSec: number) {
      sky.material.uniforms.uTime.value = elapsedSec;
      // Subtle shimmering ripple modulation on wet puddle floodlight reflection streaks.
      const shimmerAmp = activeWeather === 'rainy' ? 0.14 : activeWeather === 'drizzle' ? 0.08 : 0.03;
      for (const s of puddleSheens) {
        const wave = 1 + Math.sin(elapsedSec * 4.2 + s.phase) * shimmerAmp * 0.65
          + Math.sin(elapsedSec * 7.8 + s.phase * 1.9) * shimmerAmp * 0.35;
        s.mat.opacity = s.baseScale * wave;
      }
    },
    dispose() {
      scene.remove(group);
      if (scene.environment === env.envMap) {
        scene.environment = null;
      }
      env.dispose();
      const geoSet = new Set<BufferGeometry>(disposableGeometries);
      const matSet = new Set<{ dispose: () => void }>(disposableMaterials);
      group.traverse((obj) => {
        if ((obj as Mesh).isMesh) {
          const mesh = obj as Mesh;
          if (mesh.geometry) geoSet.add(mesh.geometry);
          if (Array.isArray(mesh.material)) {
            mesh.material.forEach((mat) => matSet.add(mat));
          } else if (mesh.material) {
            matSet.add(mesh.material);
          }
        } else if ((obj as Sprite).isSprite && (obj as Sprite).material) {
          matSet.add((obj as Sprite).material);
        }
      });
      geoSet.forEach((g) => g.dispose());
      matSet.forEach((m) => m.dispose());
      disposableTextures.forEach((t) => t.dispose());
    },
  };
}
