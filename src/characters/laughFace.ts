import * as THREE from 'three';

export type LaughExpression = 'neutral' | 'wide' | 'gasp' | 'squint_wide';

/**
 * Shared procedural textures & geometry for the comedic "奶蛙笑" facial overlay.
 * Because `naiwa_base.glb` is a static closed-mouth mesh, these contour-fitted planes
 * mount directly on `bodyPivot` to animate squinting happy eyelids and a giant
 * laughing mouth (dark red throat, white upper teeth, coral-pink tongue) synced
 * with the head-back / belly-clutch / collapse-laugh motion cycle.
 */
export interface SharedLaughFaceAssets {
  eyePatchGeom: THREE.PlaneGeometry;
  mouthGeom: THREE.PlaneGeometry;
  eyeOpenLeftTex: THREE.CanvasTexture | null;
  eyeOpenRightTex: THREE.CanvasTexture | null;
  mouthWideTex: THREE.CanvasTexture | null;
  mouthGaspTex: THREE.CanvasTexture | null;
  eyeBackMatBase: THREE.MeshStandardMaterial;
  dispose(): void;
}

export interface LaughFaceRig {
  root: THREE.Group;
  setExpression(expr: LaughExpression, skinTintHex?: number): void;
  dispose(): void;
}

function makeCanvas(w: number, h: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function drawSquintEyeTexture(side: 'left' | 'right'): THREE.CanvasTexture | null {
  const c = makeCanvas(128, 128);
  if (!c) return null;
  const ctx = c.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, 128, 128);

  // Soft warm-yellow eyelid disc blending into the exact GLB forehead tone (#f9d140).
  const grad = ctx.createRadialGradient(64, 64, 24, 64, 64, 60);
  grad.addColorStop(0, 'rgba(249, 209, 64, 1)');
  grad.addColorStop(0.76, 'rgba(249, 209, 64, 0.96)');
  grad.addColorStop(1, 'rgba(249, 209, 64, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.ellipse(64, 64, 58, 56, 0, 0, Math.PI * 2);
  ctx.fill();

  // Subtle lower laugh crease shadow under eyelid.
  ctx.strokeStyle = 'rgba(130, 86, 12, 0.35)';
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(64, 86, 28, Math.PI * 1.15, Math.PI * 1.85);
  ctx.stroke();

  // Classic curved squinting laugh arc matching "奶蛙笑" frames.
  ctx.strokeStyle = '#1b1408';
  ctx.lineWidth = 14;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  if (side === 'left') {
    ctx.moveTo(28, 70);
    ctx.quadraticCurveTo(64, 34, 98, 66);
  } else {
    ctx.moveTo(30, 66);
    ctx.quadraticCurveTo(64, 34, 100, 70);
  }
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function drawMouthTexture(variant: 'wide' | 'gasp'): THREE.CanvasTexture | null {
  const c = makeCanvas(256, 224);
  if (!c) return null;
  const ctx = c.getContext('2d');
  if (!ctx) return null;

  ctx.clearRect(0, 0, 256, 224);

  const rx = variant === 'wide' ? 92 : 68;
  const ry = variant === 'wide' ? 78 : 84;
  const cx = 128;
  const cy = variant === 'wide' ? 108 : 112;

  // Soft dark-yellow skin shadow rim around laughing mouth corners.
  ctx.save();
  ctx.fillStyle = 'rgba(176, 124, 18, 0.45)';
  ctx.beginPath();
  ctx.ellipse(cx, cy + 4, rx + 12, ry + 10, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Outer mouth clip silhouette (rounded laughing D-shape / roaring oval).
  const defineMouthPath = () => {
    ctx.beginPath();
    if (variant === 'wide') {
      ctx.moveTo(cx - rx, cy - ry * 0.42);
      ctx.quadraticCurveTo(cx, cy - ry * 1.15, cx + rx, cy - ry * 0.42);
      ctx.bezierCurveTo(
        cx + rx * 1.06,
        cy + ry * 0.85,
        cx + rx * 0.45,
        cy + ry * 1.08,
        cx,
        cy + ry * 1.08,
      );
      ctx.bezierCurveTo(
        cx - rx * 0.45,
        cy + ry * 1.08,
        cx - rx * 1.06,
        cy + ry * 0.85,
        cx - rx,
        cy - ry * 0.42,
      );
    } else {
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    }
    ctx.closePath();
  };

  ctx.save();
  defineMouthPath();
  const throatGrad = ctx.createRadialGradient(cx, cy + 8, 12, cx, cy, rx + 20);
  throatGrad.addColorStop(0, '#0d0405');
  throatGrad.addColorStop(0.65, '#2b090d');
  throatGrad.addColorStop(1, '#4c1118');
  ctx.fillStyle = throatGrad;
  ctx.fill();
  ctx.clip();

  // Upper bright white teeth band.
  ctx.fillStyle = '#f8f5ec';
  ctx.beginPath();
  if (variant === 'wide') {
    ctx.moveTo(cx - rx * 0.96, cy - ry * 0.25);
    ctx.quadraticCurveTo(cx, cy - ry * 1.02, cx + rx * 0.96, cy - ry * 0.25);
    ctx.quadraticCurveTo(cx, cy - ry * 0.42, cx - rx * 0.96, cy - ry * 0.25);
  } else {
    ctx.ellipse(cx, cy - ry * 0.66, rx * 0.82, ry * 0.32, 0, 0, Math.PI * 2);
  }
  ctx.fill();

  // Faint tooth shading lines.
  ctx.strokeStyle = 'rgba(190, 180, 160, 0.55)';
  ctx.lineWidth = 2.5;
  for (let i = -2; i <= 2; i += 1) {
    const tx = cx + i * (variant === 'wide' ? 28 : 20);
    ctx.beginPath();
    ctx.moveTo(tx, cy - ry * 0.88);
    ctx.lineTo(tx, cy - ry * 0.36);
    ctx.stroke();
  }

  // Lower coral-pink rounded tongue.
  const tongueGrad = ctx.createRadialGradient(cx, cy + ry * 0.72, 10, cx, cy + ry * 0.78, rx * 0.85);
  tongueGrad.addColorStop(0, '#ff8d9a');
  tongueGrad.addColorStop(0.7, '#df4f64');
  tongueGrad.addColorStop(1, '#9f263b');
  ctx.fillStyle = tongueGrad;
  ctx.beginPath();
  ctx.ellipse(cx, cy + ry * 0.92, rx * 0.76, ry * 0.52, 0, 0, Math.PI * 2);
  ctx.fill();

  // Lower teeth peek strip on wide grin.
  if (variant === 'wide') {
    ctx.fillStyle = 'rgba(248, 245, 236, 0.9)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + ry * 1.12, rx * 0.56, ry * 0.22, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();

  // Clean crisp dark lip outline.
  ctx.strokeStyle = '#24140a';
  ctx.lineWidth = 9;
  defineMouthPath();
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createSharedLaughFaceAssets(): SharedLaughFaceAssets {
  const eyePatchGeom = new THREE.PlaneGeometry(0.088, 0.086);
  const mouthGeom = new THREE.PlaneGeometry(0.165, 0.142);

  const eyeOpenLeftTex = drawSquintEyeTexture('left');
  const eyeOpenRightTex = drawSquintEyeTexture('right');
  const mouthWideTex = drawMouthTexture('wide');
  const mouthGaspTex = drawMouthTexture('gasp');

  const eyeBackMatBase = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.62,
    metalness: 0,
    transparent: true,
    alphaTest: 0.05,
    depthWrite: true,
    side: THREE.DoubleSide,
  });

  return {
    eyePatchGeom,
    mouthGeom,
    eyeOpenLeftTex,
    eyeOpenRightTex,
    mouthWideTex,
    mouthGaspTex,
    eyeBackMatBase,
    dispose() {
      eyePatchGeom.dispose();
      mouthGeom.dispose();
      eyeOpenLeftTex?.dispose();
      eyeOpenRightTex?.dispose();
      mouthWideTex?.dispose();
      mouthGaspTex?.dispose();
      eyeBackMatBase.dispose();
    },
  };
}

/**
 * Exact surface coordinates measured from public/models/naiwa_base.glb:
 *   Eye.L center: (-0.077, 1.321, Zmax 0.186)
 *   Eye.R center: (+0.066, 1.321, Zmax 0.188)
 *   Mouth cavity: (-0.000, 1.258, Zmax 0.217)
 */
export function createLaughFaceRig(shared: SharedLaughFaceAssets): LaughFaceRig {
  const root = new THREE.Group();
  root.name = 'LaughFaceRig';

  const leftEyeMat = shared.eyeBackMatBase.clone();
  leftEyeMat.map = shared.eyeOpenLeftTex;
  const rightEyeMat = shared.eyeBackMatBase.clone();
  rightEyeMat.map = shared.eyeOpenRightTex;

  const mouthMat = new THREE.MeshStandardMaterial({
    map: shared.mouthWideTex,
    roughness: 0.45,
    metalness: 0,
    transparent: true,
    alphaTest: 0.08,
    depthWrite: true,
    side: THREE.DoubleSide,
  });

  const leftEye = new THREE.Mesh(shared.eyePatchGeom, leftEyeMat);
  leftEye.position.set(-0.074, 1.323, 0.193);
  leftEye.rotation.set(-0.46, -0.22, 0.08);
  leftEye.renderOrder = 3;
  root.add(leftEye);

  const rightEye = new THREE.Mesh(shared.eyePatchGeom, rightEyeMat);
  rightEye.position.set(0.065, 1.323, 0.195);
  rightEye.rotation.set(-0.46, 0.22, -0.08);
  rightEye.renderOrder = 3;
  root.add(rightEye);

  const mouth = new THREE.Mesh(shared.mouthGeom, mouthMat);
  mouth.position.set(-0.004, 1.236, 0.236);
  mouth.rotation.set(-0.36, 0, 0);
  mouth.renderOrder = 4;
  root.add(mouth);

  root.visible = false;
  let currentExpr: LaughExpression = 'neutral';
  let currentTint = 0xffffff;

  return {
    root,
    setExpression(expr: LaughExpression, skinTintHex = 0xffffff) {
      if (skinTintHex !== currentTint) {
        currentTint = skinTintHex;
        leftEyeMat.color.setHex(skinTintHex);
        rightEyeMat.color.setHex(skinTintHex);
      }

      if (expr === currentExpr) return;
      currentExpr = expr;

      if (expr === 'neutral') {
        root.visible = false;
        return;
      }

      root.visible = true;
      const squint = expr === 'wide' || expr === 'squint_wide';
      leftEye.visible = squint;
      rightEye.visible = squint;

      const useWide = expr === 'wide' || expr === 'squint_wide';
      mouthMat.map = useWide ? shared.mouthWideTex : shared.mouthGaspTex;
      mouthMat.needsUpdate = true;

      if (useWide) {
        mouth.scale.set(1.06, 1.08, 1);
      } else {
        mouth.scale.set(0.86, 1.02, 1);
      }
    },
    dispose() {
      leftEyeMat.dispose();
      rightEyeMat.dispose();
      mouthMat.dispose();
    },
  };
}
