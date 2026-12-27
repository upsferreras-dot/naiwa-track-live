import {
  CanvasTexture,
  ClampToEdgeWrapping,
  EquirectangularReflectionMapping,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  PMREMGenerator,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
  WebGLRenderer,
} from 'three';
import { LANE_COUNT } from './trackMath.js';

/** Deterministic PRNG so procedural surfaces look consistent and art-directed every load. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to create 2D canvas context for procedural texture.');
  }
  return [canvas, ctx];
}

function configureTexture(
  canvas: HTMLCanvasElement,
  colorSpace: typeof SRGBColorSpace | typeof NoColorSpace,
  wrapS: typeof RepeatWrapping | typeof ClampToEdgeWrapping = RepeatWrapping,
  wrapT: typeof RepeatWrapping | typeof ClampToEdgeWrapping = RepeatWrapping,
  maxAnisotropy = 8,
): CanvasTexture {
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = colorSpace;
  tex.wrapS = wrapS;
  tex.wrapT = wrapT;
  tex.magFilter = LinearFilter;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

export interface TrackTextureSet {
  map: CanvasTexture;
  roughnessMap: CanvasTexture;
  bumpMap: CanvasTexture;
  clearcoatRoughnessMap: CanvasTexture;
  textures: Texture[];
}

interface PuddleDef {
  u: number;
  v: number;
  ru: number;
  rv: number;
  strength: number;
}

/**
 * Generates PBR textures for the wet synthetic red rubber running track.
 * UV convention on the track mesh:
 * - U in [0, 1] spans inner edge (lane -0.5) to outer edge (lane 5.5).
 * - V repeats seamlessly around the track perimeter.
 */
export function createTrackTextures(maxAnisotropy = 8): TrackTextureSet {
  const w = 1024;
  const h = 1024;
  const rng = mulberry32(20261227);

  const [colorCanvas, cCtx] = makeCanvas(w, h);
  const [roughCanvas, rCtx] = makeCanvas(w, h);
  const [bumpCanvas, bCtx] = makeCanvas(w, h);
  const [coatCanvas, kCtx] = makeCanvas(w, h);

  // Base soaked crimson/terracotta rubber coat.
  cCtx.fillStyle = '#8b2f2d';
  cCtx.fillRect(0, 0, w, h);

  // Wet rubber base roughness (~0.56), clearcoat roughness (~0.42), neutral bump (128).
  rCtx.fillStyle = 'rgb(144,144,144)';
  rCtx.fillRect(0, 0, w, h);
  bCtx.fillStyle = 'rgb(128,128,128)';
  bCtx.fillRect(0, 0, w, h);
  kCtx.fillStyle = 'rgb(112,112,112)';
  kCtx.fillRect(0, 0, w, h);

  // Subtle per-lane tone wear variation so lanes read naturally like a real campus stadium.
  for (let i = 0; i < LANE_COUNT; i++) {
    const x0 = (i / LANE_COUNT) * w;
    const lw = w / LANE_COUNT;
    const grad = cCtx.createLinearGradient(x0, 0, x0 + lw, 0);
    const centerShade = i % 2 === 0 ? 'rgba(164,58,51,0.22)' : 'rgba(140,44,42,0.18)';
    grad.addColorStop(0, 'rgba(65,16,18,0.16)');
    grad.addColorStop(0.28, centerShade);
    grad.addColorStop(0.5, 'rgba(92,28,28,0.20)'); // slight foot-worn track center
    grad.addColorStop(0.72, centerShade);
    grad.addColorStop(1, 'rgba(65,16,18,0.16)');
    cCtx.fillStyle = grad;
    cCtx.fillRect(x0, 0, lw, h);
  }

  // Broad damp water streaks along running direction (tileable in V by drawing wrapped copies).
  for (let i = 0; i < 42; i++) {
    const cx = rng() * w;
    const cy = rng() * h;
    const rx = 28 + rng() * 90;
    const ry = 80 + rng() * 210;
    const alpha = 0.08 + rng() * 0.14;
    for (const dy of [-h, 0, h]) {
      const grad = cCtx.createRadialGradient(cx, cy + dy, 4, cx, cy + dy, Math.max(rx, ry));
      grad.addColorStop(0, `rgba(48,14,16,${alpha})`);
      grad.addColorStop(1, 'rgba(48,14,16,0)');
      cCtx.save();
      cCtx.translate(cx, cy + dy);
      cCtx.scale(rx / Math.max(rx, ry), ry / Math.max(rx, ry));
      cCtx.translate(-cx, -(cy + dy));
      cCtx.fillStyle = grad;
      cCtx.beginPath();
      cCtx.arc(cx, cy + dy, Math.max(rx, ry), 0, Math.PI * 2);
      cCtx.fill();
      cCtx.restore();

      const rGrad = rCtx.createRadialGradient(cx, cy + dy, 4, cx, cy + dy, Math.max(rx, ry));
      rGrad.addColorStop(0, `rgba(68,68,68,${alpha * 2.2})`);
      rGrad.addColorStop(1, 'rgba(68,68,68,0)');
      rCtx.save();
      rCtx.translate(cx, cy + dy);
      rCtx.scale(rx / Math.max(rx, ry), ry / Math.max(rx, ry));
      rCtx.translate(-cx, -(cy + dy));
      rCtx.fillStyle = rGrad;
      rCtx.beginPath();
      rCtx.arc(cx, cy + dy, Math.max(rx, ry), 0, Math.PI * 2);
      rCtx.fill();
      rCtx.restore();
    }
  }

  // Rubber crumb grain speckle for color + roughness + bump.
  for (let i = 0; i < 24000; i++) {
    const px = rng() * w;
    const py = rng() * h;
    const sz = 1 + rng() * 2.2;
    const bright = rng() > 0.45;
    cCtx.fillStyle = bright
      ? `rgba(182,72,62,${0.1 + rng() * 0.14})`
      : `rgba(54,17,19,${0.16 + rng() * 0.18})`;
    cCtx.fillRect(px, py, sz, sz);

    const bVal = bright ? 168 + Math.floor(rng() * 52) : 72 + Math.floor(rng() * 44);
    bCtx.fillStyle = `rgba(${bVal},${bVal},${bVal},0.35)`;
    bCtx.fillRect(px, py, sz, sz);

    const rVal = bright ? 175 : 122;
    rCtx.fillStyle = `rgba(${rVal},${rVal},${rVal},0.16)`;
    rCtx.fillRect(px, py, sz, sz);
  }

  // Hero organic rain puddles: very low roughness (~0.04 -> 10/255), flat bump, darker wet tint!
  const puddles: PuddleDef[] = [
    { u: 0.22, v: 0.18, ru: 0.13, rv: 0.11, strength: 1.0 },
    { u: 0.62, v: 0.28, ru: 0.16, rv: 0.13, strength: 0.95 },
    { u: 0.41, v: 0.52, ru: 0.18, rv: 0.14, strength: 1.0 },
    { u: 0.78, v: 0.66, ru: 0.14, rv: 0.12, strength: 0.9 },
    { u: 0.19, v: 0.77, ru: 0.12, rv: 0.14, strength: 0.92 },
    { u: 0.54, v: 0.9, ru: 0.17, rv: 0.1, strength: 0.94 },
    { u: 0.85, v: 0.08, ru: 0.11, rv: 0.11, strength: 0.82 },
    { u: 0.34, v: 0.37, ru: 0.09, rv: 0.09, strength: 0.8 },
  ];

  for (const p of puddles) {
    const cx = p.u * w;
    const cy = p.v * h;
    const rx = p.ru * w;
    const ry = p.rv * h;
    const maxR = Math.max(rx, ry);

    // Draw wrapped vertically so V tiling stays seamless.
    for (const dy of [-h, 0, h]) {
      const drawEll = (
        ctx: CanvasRenderingContext2D,
        inner: string,
        mid: string,
        outer: string,
        midStop = 0.62,
      ) => {
        ctx.save();
        ctx.translate(cx, cy + dy);
        ctx.scale(rx / maxR, ry / maxR);
        ctx.translate(-cx, -(cy + dy));
        const g = ctx.createRadialGradient(cx, cy + dy, maxR * 0.1, cx, cy + dy, maxR);
        g.addColorStop(0, inner);
        g.addColorStop(midStop, mid);
        g.addColorStop(1, outer);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy + dy, maxR, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      };

      // Slightly darker deep crimson soaked sheen inside puddle.
      drawEll(
        cCtx,
        `rgba(42,16,22,${0.48 * p.strength})`,
        `rgba(52,18,22,${0.32 * p.strength})`,
        'rgba(52,18,22,0)',
        0.58,
      );
      // Very glossy puddle roughness (~0.05 = 13/255).
      drawEll(
        rCtx,
        `rgba(12,12,12,${0.98 * p.strength})`,
        `rgba(24,24,24,${0.86 * p.strength})`,
        'rgba(120,120,120,0)',
        0.56,
      );
      // Mirror-smooth clearcoat over puddles (~0.03 = 8/255).
      drawEll(
        kCtx,
        `rgba(8,8,8,${0.98 * p.strength})`,
        `rgba(18,18,18,${0.84 * p.strength})`,
        'rgba(112,112,112,0)',
        0.56,
      );
      // Smooth flat bump inside puddles so water surface looks crisp, not grainy.
      drawEll(
        bCtx,
        `rgba(128,128,128,${0.96 * p.strength})`,
        `rgba(128,128,128,${0.8 * p.strength})`,
        'rgba(128,128,128,0)',
        0.58,
      );
    }
  }

  // Crisp slightly rain-weathered white lane lines (inner edge, 5 dividers, outer edge).
  const lineWidthPx = 9;
  for (let i = 0; i <= LANE_COUNT; i++) {
    const x =
      i === 0 ? lineWidthPx * 0.5 + 1 : i === LANE_COUNT ? w - lineWidthPx * 0.5 - 1 : (i / LANE_COUNT) * w;
    cCtx.fillStyle = 'rgba(232,238,245,0.92)';
    cCtx.fillRect(x - lineWidthPx * 0.5, 0, lineWidthPx, h);

    // Subtle puddle gloss & wear over painted stripes so they feel wet too.
    rCtx.fillStyle = 'rgba(72,72,72,0.55)';
    rCtx.fillRect(x - lineWidthPx * 0.5, 0, lineWidthPx, h);
    kCtx.fillStyle = 'rgba(42,42,42,0.45)';
    kCtx.fillRect(x - lineWidthPx * 0.5, 0, lineWidthPx, h);
  }

  // Subtle dashed spacing ticks inside lane edges.
  cCtx.fillStyle = 'rgba(230,236,242,0.22)';
  for (let i = 1; i < LANE_COUNT; i++) {
    const x = (i / LANE_COUNT) * w;
    cCtx.fillRect(x - 16, h * 0.5 - 2, 10, 4);
    cCtx.fillRect(x + 6, h * 0.5 - 2, 10, 4);
  }

  const map = configureTexture(colorCanvas, SRGBColorSpace, RepeatWrapping, RepeatWrapping, maxAnisotropy);
  const roughnessMap = configureTexture(roughCanvas, NoColorSpace, RepeatWrapping, RepeatWrapping, maxAnisotropy);
  const bumpMap = configureTexture(bumpCanvas, NoColorSpace, RepeatWrapping, RepeatWrapping, maxAnisotropy);
  const clearcoatRoughnessMap = configureTexture(
    coatCanvas,
    NoColorSpace,
    RepeatWrapping,
    RepeatWrapping,
    maxAnisotropy,
  );

  return {
    map,
    roughnessMap,
    bumpMap,
    clearcoatRoughnessMap,
    textures: [map, roughnessMap, bumpMap, clearcoatRoughnessMap],
  };
}

/**
 * Generates a transparent decal canvas for the start/finish stripe & painted lane numbers (1..6).
 * Drawn across all 6 lanes facing +Z (readable from the front hero camera!).
 */
export function createStartLineDecalTexture(maxAnisotropy = 8): CanvasTexture {
  const w = 1024;
  const h = 384;
  const [canvas, ctx] = makeCanvas(w, h);
  ctx.clearRect(0, 0, w, h);

  // Bold white finish line near top/front edge + subtle checkered band.
  const lineY = 250;
  ctx.fillStyle = 'rgba(236,242,248,0.92)';
  ctx.fillRect(0, lineY, w, 24);

  const sq = 22;
  for (let x = 0; x < w; x += sq) {
    if (Math.floor(x / sq) % 2 === 0) {
      ctx.fillStyle = 'rgba(235,240,245,0.68)';
      ctx.fillRect(x, lineY + 28, sq, 16);
      ctx.fillStyle = 'rgba(24,28,36,0.42)';
      ctx.fillRect(x, lineY + 44, sq, 16);
    } else {
      ctx.fillStyle = 'rgba(24,28,36,0.42)';
      ctx.fillRect(x, lineY + 28, sq, 16);
      ctx.fillStyle = 'rgba(235,240,245,0.68)';
      ctx.fillRect(x, lineY + 44, sq, 16);
    }
  }

  // Painted lane numbers 6 (outer left when camera at +Z faces -Z) down to 1 (inner right = lane 0).
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 118px "Arial Black", "Helvetica Neue", sans-serif';
  ctx.fillStyle = 'rgba(240,244,248,0.88)';
  ctx.strokeStyle = 'rgba(40,14,16,0.32)';
  ctx.lineWidth = 6;
  for (let i = 0; i < LANE_COUNT; i++) {
    const cx = ((i + 0.5) / LANE_COUNT) * w;
    const label = String(LANE_COUNT - i);
    ctx.strokeText(label, cx, 138);
    ctx.fillText(label, cx, 138);
  }

  return configureTexture(canvas, SRGBColorSpace, ClampToEdgeWrapping, ClampToEdgeWrapping, maxAnisotropy);
}

/**
 * Generates wet dark-emerald mowed stadium infield turf textures.
 */
export function createTurfTextures(maxAnisotropy = 4): {
  map: CanvasTexture;
  roughnessMap: CanvasTexture;
  textures: Texture[];
} {
  const size = 512;
  const rng = mulberry32(88421);
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [rCanvas, rCtx] = makeCanvas(size, size);

  cCtx.fillStyle = '#1b3e28';
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(185,185,185)';
  rCtx.fillRect(0, 0, size, size);

  // Subtle mowed pitch stripes.
  const stripes = 8;
  for (let i = 0; i < stripes; i++) {
    cCtx.fillStyle = i % 2 === 0 ? 'rgba(42,88,52,0.35)' : 'rgba(18,42,26,0.32)';
    cCtx.fillRect(0, (i / stripes) * size, size, size / stripes);
  }

  // Blade/soil damp texture.
  for (let i = 0; i < 16000; i++) {
    const px = rng() * size;
    const py = rng() * size;
    cCtx.fillStyle = rng() > 0.48 ? 'rgba(54,104,64,0.28)' : 'rgba(15,34,21,0.30)';
    cCtx.fillRect(px, py, 1.5, 3.2);
  }

  // Occasional glossy damp grass patches.
  for (let i = 0; i < 14; i++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const rad = 40 + rng() * 90;
    const g = rCtx.createRadialGradient(cx, cy, 4, cx, cy, rad);
    g.addColorStop(0, 'rgba(65,65,65,0.65)');
    g.addColorStop(1, 'rgba(185,185,185,0)');
    rCtx.fillStyle = g;
    rCtx.beginPath();
    rCtx.arc(cx, cy, rad, 0, Math.PI * 2);
    rCtx.fill();
  }

  const map = configureTexture(cCanvas, SRGBColorSpace, RepeatWrapping, RepeatWrapping, maxAnisotropy);
  const roughnessMap = configureTexture(rCanvas, NoColorSpace, RepeatWrapping, RepeatWrapping, maxAnisotropy);
  map.repeat.set(3, 5);
  roughnessMap.repeat.set(3, 5);

  return { map, roughnessMap, textures: [map, roughnessMap] };
}

/**
 * Generates wet dark campus asphalt/concrete ground apron textures with puddles.
 */
export function createAsphaltTextures(maxAnisotropy = 4): {
  map: CanvasTexture;
  roughnessMap: CanvasTexture;
  textures: Texture[];
} {
  const size = 512;
  const rng = mulberry32(31904);
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [rCanvas, rCtx] = makeCanvas(size, size);

  cCtx.fillStyle = '#202630';
  cCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = 'rgb(156,156,156)';
  rCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < 14000; i++) {
    const px = rng() * size;
    const py = rng() * size;
    const v = 24 + Math.floor(rng() * 34);
    cCtx.fillStyle = `rgba(${v},${v + 5},${v + 12},0.32)`;
    cCtx.fillRect(px, py, 2, 2);
  }

  // Soft wet patches on walkway pavement.
  for (let i = 0; i < 18; i++) {
    const cx = rng() * size;
    const cy = rng() * size;
    const rad = 32 + rng() * 96;
    const cg = cCtx.createRadialGradient(cx, cy, 4, cx, cy, rad);
    cg.addColorStop(0, 'rgba(14,18,24,0.45)');
    cg.addColorStop(1, 'rgba(14,18,24,0)');
    cCtx.fillStyle = cg;
    cCtx.beginPath();
    cCtx.arc(cx, cy, rad, 0, Math.PI * 2);
    cCtx.fill();

    const rg = rCtx.createRadialGradient(cx, cy, 4, cx, cy, rad);
    rg.addColorStop(0, 'rgba(20,20,20,0.9)');
    rg.addColorStop(1, 'rgba(150,150,150,0)');
    rCtx.fillStyle = rg;
    rCtx.beginPath();
    rCtx.arc(cx, cy, rad, 0, Math.PI * 2);
    rCtx.fill();
  }

  const map = configureTexture(cCanvas, SRGBColorSpace, RepeatWrapping, RepeatWrapping, maxAnisotropy);
  const roughnessMap = configureTexture(rCanvas, NoColorSpace, RepeatWrapping, RepeatWrapping, maxAnisotropy);
  map.repeat.set(14, 14);
  roughnessMap.repeat.set(14, 14);

  return { map, roughnessMap, textures: [map, roughnessMap] };
}

/**
 * Generates classic Chinese university red-brick campus teaching building facade textures
 * with recessed classroom windows glowing in a cozy mix of warm amber & cool fluorescent study lights.
 */
export function createBrickFacadeTextures(
  seed = 7711,
  cols = 10,
  rows = 4,
): {
  map: CanvasTexture;
  emissiveMap: CanvasTexture;
  roughnessMap: CanvasTexture;
  textures: Texture[];
} {
  const w = 1024;
  const h = 512;
  const rng = mulberry32(seed);

  const [cCanvas, cCtx] = makeCanvas(w, h);
  const [eCanvas, eCtx] = makeCanvas(w, h);
  const [rCanvas, rCtx] = makeCanvas(w, h);

  // Damp red-brick base.
  cCtx.fillStyle = '#5e2722';
  cCtx.fillRect(0, 0, w, h);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, w, h);
  rCtx.fillStyle = 'rgb(208,208,208)';
  rCtx.fillRect(0, 0, w, h);

  // Brick courses.
  const brickH = 12;
  const brickW = 32;
  for (let row = 0; row < h / brickH; row++) {
    const offset = row % 2 === 0 ? 0 : brickW * 0.5;
    for (let col = -1; col < w / brickW + 1; col++) {
      const shade = rng();
      const rr = Math.floor(82 + shade * 42);
      const gg = Math.floor(34 + shade * 18);
      const bb = Math.floor(28 + shade * 16);
      cCtx.fillStyle = `rgb(${rr},${gg},${bb})`;
      cCtx.fillRect(col * brickW + offset + 1, row * brickH + 1, brickW - 2, brickH - 2);
    }
  }

  // Horizontal cream concrete floor bands & darker damp base plinth.
  const bandPositions = [0.06, 0.28, 0.5, 0.72, 0.9];
  for (const frac of bandPositions) {
    const y = frac * h;
    cCtx.fillStyle = '#4c4648';
    cCtx.fillRect(0, y - 5, w, 10);
    cCtx.fillStyle = '#6f6664';
    cCtx.fillRect(0, y - 5, w, 3);
  }
  cCtx.fillStyle = '#2d282c';
  cCtx.fillRect(0, h * 0.9, w, h * 0.1);

  // Vertical rain streaking on brick.
  for (let i = 0; i < 65; i++) {
    const x = rng() * w;
    const len = 80 + rng() * 340;
    const sw = 4 + rng() * 14;
    const g = cCtx.createLinearGradient(0, 0, 0, len);
    g.addColorStop(0, 'rgba(18,16,22,0.38)');
    g.addColorStop(1, 'rgba(18,16,22,0)');
    cCtx.fillStyle = g;
    cCtx.fillRect(x, 0, sw, len);
  }

  // Classroom windows grid.
  const cellW = w / cols;
  const usableTop = h * 0.09;
  const usableBot = h * 0.87;
  const cellH = (usableBot - usableTop) / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const wx = c * cellW + cellW * 0.16;
      const wy = usableTop + r * cellH + cellH * 0.18;
      const ww = cellW * 0.68;
      const wh = cellH * 0.64;

      // Stone window surround & sill.
      cCtx.fillStyle = '#706866';
      cCtx.fillRect(wx - 4, wy - 4, ww + 8, wh + 9);

      const litRoll = rng();
      let glassColor = '#121d2d';
      let glowColor: string | null = null;
      if (litRoll > 0.34) {
        if (litRoll > 0.62) {
          // Warm amber study glow.
          glassColor = '#e8b36b';
          glowColor = `rgb(${215 + Math.floor(rng() * 35)},${155 + Math.floor(rng() * 30)},${80 + Math.floor(rng() * 25)})`;
        } else {
          // Cool fluorescent classroom glow.
          glassColor = '#b4d8f2';
          glowColor = `rgb(${155 + Math.floor(rng() * 35)},${196 + Math.floor(rng() * 35)},${228 + Math.floor(rng() * 22)})`;
        }
      }

      cCtx.fillStyle = glassColor;
      cCtx.fillRect(wx, wy, ww, wh);
      rCtx.fillStyle = 'rgb(28,28,28)'; // glossy window glass
      rCtx.fillRect(wx, wy, ww, wh);

      if (glowColor) {
        const g = eCtx.createLinearGradient(wx, wy, wx, wy + wh);
        g.addColorStop(0, glowColor);
        g.addColorStop(0.55, glowColor);
        g.addColorStop(1, 'rgba(20,16,12,0.75)');
        eCtx.fillStyle = g;
        eCtx.fillRect(wx, wy, ww, wh);

        // Soft interior ceiling-light band & silhouette desk tint.
        eCtx.fillStyle = 'rgba(255,250,235,0.45)';
        eCtx.fillRect(wx + ww * 0.12, wy + 5, ww * 0.76, 6);
      }

      // Crisp dark mullions dividing classroom pane.
      cCtx.fillStyle = '#242026';
      cCtx.fillRect(wx + ww * 0.5 - 2, wy, 4, wh);
      cCtx.fillRect(wx, wy + wh * 0.34, ww, 3);
      eCtx.fillStyle = '#000000';
      eCtx.fillRect(wx + ww * 0.5 - 2, wy, 4, wh);
      eCtx.fillRect(wx, wy + wh * 0.34, ww, 3);
    }
  }

  const map = configureTexture(cCanvas, SRGBColorSpace, RepeatWrapping, RepeatWrapping, 4);
  const emissiveMap = configureTexture(eCanvas, SRGBColorSpace, RepeatWrapping, RepeatWrapping, 4);
  const roughnessMap = configureTexture(rCanvas, NoColorSpace, RepeatWrapping, RepeatWrapping, 4);

  return { map, emissiveMap, roughnessMap, textures: [map, emissiveMap, roughnessMap] };
}

/**
 * Generates a soft concentric ring sprite for expanding rain puddle ripples.
 */
export function createRippleTexture(): CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size, size);
  ctx.clearRect(0, 0, size, size);

  const cx = size * 0.5;
  const cy = size * 0.5;

  // Primary bright outer ring.
  const drawRing = (r: number, width: number, alpha: number) => {
    const g = ctx.createRadialGradient(cx, cy, Math.max(0, r - width), cx, cy, r + width);
    g.addColorStop(0, 'rgba(215,235,255,0)');
    g.addColorStop(0.5, `rgba(225,240,255,${alpha})`);
    g.addColorStop(1, 'rgba(215,235,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r + width, 0, Math.PI * 2);
    ctx.fill();
  };

  drawRing(96, 12, 0.85);
  drawRing(64, 8, 0.42);

  return configureTexture(canvas, SRGBColorSpace, ClampToEdgeWrapping, ClampToEdgeWrapping, 2);
}

/**
 * Generates a tapered raindrop streak sprite (bright head near bottom, soft fade upward).
 */
export function createRainStreakTexture(): CanvasTexture {
  const w = 32;
  const h = 256;
  const [canvas, ctx] = makeCanvas(w, h);
  ctx.clearRect(0, 0, w, h);

  const vGrad = ctx.createLinearGradient(0, 0, 0, h);
  vGrad.addColorStop(0, 'rgba(200,225,255,0)');
  vGrad.addColorStop(0.55, 'rgba(210,232,255,0.42)');
  vGrad.addColorStop(0.88, 'rgba(235,246,255,0.92)');
  vGrad.addColorStop(1, 'rgba(255,255,255,0)');

  const hGrad = ctx.createLinearGradient(0, 0, w, 0);
  hGrad.addColorStop(0, 'rgba(255,255,255,0)');
  hGrad.addColorStop(0.5, 'rgba(255,255,255,1)');
  hGrad.addColorStop(1, 'rgba(255,255,255,0)');

  ctx.fillStyle = vGrad;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = hGrad;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';

  return configureTexture(canvas, SRGBColorSpace, ClampToEdgeWrapping, ClampToEdgeWrapping, 1);
}

/**
 * Smooth radial falloff halo for stadium floodlights and streetlamps.
 */
export function createGlowTexture(): CanvasTexture {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size, size);
  const cx = size * 0.5;
  const g = ctx.createRadialGradient(cx, cx, 0, cx, cx, cx);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.18, 'rgba(240,248,255,0.72)');
  g.addColorStop(0.45, 'rgba(180,215,255,0.22)');
  g.addColorStop(1, 'rgba(120,165,220,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return configureTexture(canvas, SRGBColorSpace, ClampToEdgeWrapping, ClampToEdgeWrapping, 1);
}

/**
 * Soft elongated light streak texture for puddle specular reflections under floodlights & lamps.
 */
export function createReflectionStreakTexture(): CanvasTexture {
  const w = 128;
  const h = 512;
  const [canvas, ctx] = makeCanvas(w, h);
  ctx.clearRect(0, 0, w, h);

  const g = ctx.createRadialGradient(w * 0.5, h * 0.5, 4, w * 0.5, h * 0.5, h * 0.5);
  g.addColorStop(0, 'rgba(255,255,255,0.85)');
  g.addColorStop(0.32, 'rgba(235,244,255,0.38)');
  g.addColorStop(0.7, 'rgba(195,218,245,0.10)');
  g.addColorStop(1, 'rgba(195,218,245,0)');

  ctx.save();
  ctx.translate(w * 0.5, h * 0.5);
  ctx.scale((w * 0.45) / (h * 0.5), 1);
  ctx.translate(-w * 0.5, -h * 0.5);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();

  return configureTexture(canvas, SRGBColorSpace, ClampToEdgeWrapping, ClampToEdgeWrapping, 2);
}

/**
 * Builds a fast procedural PMREM environment texture matching the moody overcast rainy night sky,
 * bright stadium floodlights, warm campus windows, and wet crimson ground bounce so puddles
 * exhibit genuine HDR-like reflections on every quality tier with zero extra scene passes.
 */
export function createOvercastEnvMap(renderer: WebGLRenderer): {
  envMap: Texture;
  dispose: () => void;
} {
  const w = 512;
  const h = 256;
  const [canvas, ctx] = makeCanvas(w, h);

  // Sky -> wet horizon -> crimson-dark ground equirectangular gradient.
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0.0, '#16283e');
  g.addColorStop(0.28, '#2d4766');
  g.addColorStop(0.46, '#52708f');
  g.addColorStop(0.52, '#3a4a5e');
  g.addColorStop(0.62, '#2d1c22');
  g.addColorStop(1.0, '#150d10');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // Soft bright cloud glow patches in upper sky.
  const clouds: Array<[number, number, number, number, string]> = [
    [130, 56, 120, 32, 'rgba(175,205,235,0.42)'],
    [360, 48, 150, 38, 'rgba(155,190,225,0.34)'],
    [255, 92, 190, 26, 'rgba(130,165,202,0.35)'],
  ];
  for (const [cx, cy, rx, ry, col] of clouds) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    const cg = ctx.createRadialGradient(0, 0, 2, 0, 0, rx);
    cg.addColorStop(0, col);
    cg.addColorStop(1, 'rgba(120,150,190,0)');
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Intense stadium floodlight pools & warm campus window glints reflected in wet track puddles!
  const spots: Array<[number, number, number, string]> = [
    [95, 76, 30, 'rgba(255,255,255,0.98)'],
    [235, 78, 34, 'rgba(235,248,255,0.96)'],
    [405, 80, 28, 'rgba(240,248,255,0.92)'],
    [168, 108, 22, 'rgba(255,205,130,0.85)'],
    [310, 110, 24, 'rgba(255,195,120,0.78)'],
    [212, 116, 18, 'rgba(180,225,255,0.72)'],
    [48, 104, 18, 'rgba(255,200,130,0.72)'],
  ];
  for (const [sx, sy, rad, col] of spots) {
    const sg = ctx.createRadialGradient(sx, sy, 2, sx, sy, rad);
    sg.addColorStop(0, col);
    sg.addColorStop(0.35, col.replace(/0\.\d+\)$/, '0.45)'));
    sg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.arc(sx, sy, rad, 0, Math.PI * 2);
    ctx.fill();
  }

  const equirect = new CanvasTexture(canvas);
  equirect.colorSpace = SRGBColorSpace;
  equirect.mapping = EquirectangularReflectionMapping;
  equirect.needsUpdate = true;

  const pmrem = new PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const target = pmrem.fromEquirectangular(equirect);

  equirect.dispose();
  pmrem.dispose();

  return {
    envMap: target.texture,
    dispose: () => target.dispose(),
  };
}
