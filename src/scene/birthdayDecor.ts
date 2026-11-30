import * as THREE from 'three';
import {
  BIRTHDAY,
  BIRTHDAY_DECOR,
  type TierBudget,
} from '../config';

export type BirthdayMode = 'tree' | 'heart' | 'text';

export interface BirthdayDecor {
  /** 挂在 treeRoot 上的树后水印与树体星尘 */
  readonly treeLayer: THREE.Group;
  /** 挂在 scene 上的心形 16 徽记与散开星尘 */
  readonly overlayLayer: THREE.Group;
  setMode(mode: BirthdayMode): void;
  setPhotoPresented(presented: boolean): void;
  update(elapsed: number, delta: number): void;
  setProjectionScale(drawingBufferHeight: number, fovDeg: number): void;
  setReducedMotion(reduced: boolean): void;
  rebuild(): void;
  dispose(): void;
}

function createCanvas(size: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
} {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return { canvas, ctx: canvas.getContext('2d') };
}

function textureFromCanvas(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  return texture;
}

/** 玫瑰金 / 香槟金描边的 16 霓虹数字 */
function createNumberTexture(glow: string, fillTop: string, fillBottom: string): THREE.CanvasTexture {
  const { canvas, ctx } = createCanvas(512);
  if (!ctx) return textureFromCanvas(canvas);

  ctx.clearRect(0, 0, 512, 512);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 330px "Georgia", "Times New Roman", serif';

  const gradient = ctx.createLinearGradient(0, 100, 0, 410);
  gradient.addColorStop(0, fillTop);
  gradient.addColorStop(1, fillBottom);

  ctx.save();
  ctx.shadowColor = glow;
  ctx.shadowBlur = 58;
  ctx.lineWidth = 7;
  ctx.strokeStyle = glow;
  ctx.globalAlpha = 0.9;
  ctx.strokeText(BIRTHDAY.heartNumber, 256, 270);
  ctx.restore();

  ctx.save();
  ctx.shadowColor = glow;
  ctx.shadowBlur = 26;
  ctx.fillStyle = gradient;
  ctx.fillText(BIRTHDAY.heartNumber, 256, 270);
  ctx.restore();

  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  const sheen = ctx.createLinearGradient(90, 120, 430, 400);
  sheen.addColorStop(0, 'rgba(255,255,255,0.55)');
  sheen.addColorStop(0.4, 'rgba(255,255,255,0)');
  sheen.addColorStop(1, 'rgba(255,180,205,0.35)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, 512, 512);
  ctx.restore();

  return textureFromCanvas(canvas);
}

/** 生日星尘使用的十字星芒 */
function createSparkleTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = createCanvas(128);
  if (!ctx) return textureFromCanvas(canvas);

  const glow = ctx.createRadialGradient(64, 64, 0, 64, 64, 62);
  glow.addColorStop(0, 'rgba(255, 255, 255, 0.85)');
  glow.addColorStop(0.24, 'rgba(255, 230, 205, 0.32)');
  glow.addColorStop(1, 'rgba(255, 200, 220, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 128, 128);

  ctx.translate(64, 64);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI) / 4);
    const length = i % 2 === 0 ? 61 : 35;
    const ray = ctx.createLinearGradient(0, 0, 0, -length);
    ray.addColorStop(0, 'rgba(255,255,255,0.95)');
    ray.addColorStop(0.4, 'rgba(255,228,205,0.36)');
    ray.addColorStop(1, 'rgba(255,200,220,0)');
    ctx.fillStyle = ray;
    ctx.beginPath();
    ctx.moveTo(-1.5, 0);
    ctx.lineTo(0, -length);
    ctx.lineTo(1.5, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  return textureFromCanvas(canvas);
}

function createSparklePoints(
  count: number,
  positions: Float32Array,
  texture: THREE.CanvasTexture,
  color: string,
): {
  points: THREE.Points;
  material: THREE.ShaderMaterial;
  geometry: THREE.BufferGeometry;
} {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));

  const phases = new Float32Array(count);
  const sizes = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    phases[i] = Math.random() * Math.PI * 2;
    sizes[i] = 0.55 + Math.random() * 1.15;
  }
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uScale: { value: 1000 },
      uSize: { value: BIRTHDAY_DECOR.sparkleSize },
      uOpacity: { value: 0 },
      uReduced: { value: 0 },
      uColor: { value: new THREE.Color(color) },
      uMap: { value: texture },
    },
    vertexShader: /* glsl */ `
      attribute float aPhase;
      attribute float aSize;
      uniform float uTime;
      uniform float uScale;
      uniform float uSize;
      uniform float uOpacity;
      uniform float uReduced;
      varying float vAlpha;
      varying float vPhase;

      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        float twinkle = mix(
          0.45 + 0.55 * (0.5 + 0.5 * sin(uTime * 1.65 + aPhase * 1.7)),
          0.82,
          uReduced
        );
        vAlpha = uOpacity * twinkle;
        vPhase = aPhase;
        gl_PointSize = clamp(
          uSize * aSize * uScale / max(-mv.z, 0.001),
          1.0,
          22.0
        );
      }
    `,
    fragmentShader: /* glsl */ `
      precision mediump float;
      uniform sampler2D uMap;
      uniform vec3 uColor;
      varying float vAlpha;
      varying float vPhase;

      void main() {
        vec4 tex = texture2D(uMap, gl_PointCoord);
        if (tex.a < 0.01) discard;
        float warm = 0.85 + 0.15 * sin(vPhase * 3.1);
        gl_FragColor = vec4(uColor * warm, tex.a * vAlpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 4;
  return { points, material, geometry };
}

export function createBirthdayDecor(
  budget: TierBudget,
  reducedMotion: boolean,
): BirthdayDecor {
  const treeLayer = new THREE.Group();
  treeLayer.name = 'birthday-tree-decor';
  const overlayLayer = new THREE.Group();
  overlayLayer.name = 'birthday-overlay-decor';

  const treeNumberTexture = createNumberTexture(
    '#ff7fa6',
    '#fff0d8',
    '#ff9ab4',
  );
  const heartNumberTexture = createNumberTexture(
    '#ffd1a6',
    '#fffaf1',
    '#ffbfc8',
  );
  const sparkleTexture = createSparkleTexture();
  const sparkleTextures = [treeNumberTexture, heartNumberTexture, sparkleTexture];

  const treeNumberMaterial = new THREE.SpriteMaterial({
    map: treeNumberTexture,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    opacity: 0,
  });
  const treeNumber = new THREE.Sprite(treeNumberMaterial);
  treeNumber.position.set(
    BIRTHDAY_DECOR.treeNumberX,
    BIRTHDAY_DECOR.treeNumberY,
    BIRTHDAY_DECOR.treeNumberZ,
  );
  treeNumber.scale.set(
    BIRTHDAY_DECOR.treeNumberSize,
    BIRTHDAY_DECOR.treeNumberSize,
    1,
  );
  treeNumber.renderOrder = 6;
  treeNumber.frustumCulled = false;
  overlayLayer.add(treeNumber);

  const heartNumberMaterial = new THREE.SpriteMaterial({
    map: heartNumberTexture,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    opacity: 0,
  });
  const heartNumber = new THREE.Sprite(heartNumberMaterial);
  heartNumber.position.set(0, BIRTHDAY_DECOR.heartNumberY, BIRTHDAY_DECOR.heartNumberZ);
  heartNumber.scale.set(
    BIRTHDAY_DECOR.heartNumberSize,
    BIRTHDAY_DECOR.heartNumberSize,
    1,
  );
  heartNumber.renderOrder = 6;
  heartNumber.frustumCulled = false;
  overlayLayer.add(heartNumber);

  const totalSparkles = Math.max(0, Math.min(budget.sparkleCount, 260));
  const treeSparkleCount = Math.floor(totalSparkles * 0.55);
  const overlaySparkleCount = totalSparkles - treeSparkleCount;
  const treeSparklePositions = new Float32Array(treeSparkleCount * 3);
  const overlaySparklePositions = new Float32Array(overlaySparkleCount * 3);

  for (let i = 0; i < treeSparkleCount; i++) {
    const angle = Math.random() * Math.PI * 2;
    const radius =
      2.1 + Math.sqrt(Math.random()) * BIRTHDAY_DECOR.treeSparkleRadius;
    const offset = i * 3;
    treeSparklePositions[offset] = Math.cos(angle) * radius;
    treeSparklePositions[offset + 1] = -3.8 + Math.random() * 9.4;
    treeSparklePositions[offset + 2] = Math.sin(angle) * radius;
  }
  for (let i = 0; i < overlaySparkleCount; i++) {
    const offset = i * 3;
    overlaySparklePositions[offset] =
      (Math.random() - 0.5) * BIRTHDAY_DECOR.overlaySparkleWidth * 2;
    overlaySparklePositions[offset + 1] =
      (Math.random() - 0.5) * BIRTHDAY_DECOR.overlaySparkleHeight * 2 + 0.6;
    overlaySparklePositions[offset + 2] = (Math.random() - 0.5) * 2.2;
  }

  const treeSparkles = createSparklePoints(
    treeSparkleCount,
    treeSparklePositions,
    sparkleTexture,
    BIRTHDAY.colors.champagne,
  );
  treeSparkles.points.renderOrder = 3;
  treeLayer.add(treeSparkles.points);

  const overlaySparkles = createSparklePoints(
    overlaySparkleCount,
    overlaySparklePositions,
    sparkleTexture,
    BIRTHDAY.colors.roseGold,
  );
  overlaySparkles.points.renderOrder = 5;
  overlayLayer.add(overlaySparkles.points);

  let mode: BirthdayMode = 'tree';
  let photoPresented = false;
  let isReducedMotion = reducedMotion;
  let treeNumberOpacity = 0;
  let heartNumberOpacity = 0;
  let treeSparkleOpacity = 0;
  let overlaySparkleOpacity = 0;

  const applyReducedMotion = (): void => {
    treeSparkles.material.uniforms.uReduced.value = isReducedMotion ? 1 : 0;
    overlaySparkles.material.uniforms.uReduced.value = isReducedMotion ? 1 : 0;
    if (isReducedMotion) {
      treeNumber.scale.set(
        BIRTHDAY_DECOR.treeNumberSize,
        BIRTHDAY_DECOR.treeNumberSize,
        1,
      );
      heartNumber.scale.set(
        BIRTHDAY_DECOR.heartNumberSize,
        BIRTHDAY_DECOR.heartNumberSize,
        1,
      );
    }
  };

  const setMode = (next: BirthdayMode): void => {
    mode = next;
  };

  const setPhotoPresented = (presented: boolean): void => {
    photoPresented = presented;
  };

  const setProjectionScale = (
    drawingBufferHeight: number,
    fovDeg: number,
  ): void => {
    const fovRad = (fovDeg * Math.PI) / 180;
    const scale = drawingBufferHeight / (2 * Math.tan(fovRad / 2));
    treeSparkles.material.uniforms.uScale.value = scale;
    overlaySparkles.material.uniforms.uScale.value = scale;
  };

  const update = (elapsed: number, delta: number): void => {
    const dt = Math.min(Math.max(delta, 0), 0.05);
    const targetTreeNumber = mode === 'tree' ? BIRTHDAY_DECOR.treeNumberOpacity : 0;
    const targetHeartNumber =
      mode === 'heart' && !photoPresented
        ? BIRTHDAY_DECOR.heartNumberOpacity
        : 0;
    const targetTreeSparkles =
      mode === 'tree' ? BIRTHDAY_DECOR.sparkleOpacity : 0;
    const targetOverlaySparkles =
      mode === 'tree' ? 0 : BIRTHDAY_DECOR.sparkleOpacity * 0.52;

    const alpha = isReducedMotion ? 1 : 1 - Math.exp(-5 * dt);
    treeNumberOpacity += (targetTreeNumber - treeNumberOpacity) * alpha;
    heartNumberOpacity += (targetHeartNumber - heartNumberOpacity) * alpha;
    treeSparkleOpacity += (targetTreeSparkles - treeSparkleOpacity) * alpha;
    overlaySparkleOpacity += (targetOverlaySparkles - overlaySparkleOpacity) * alpha;

    treeNumberMaterial.opacity = treeNumberOpacity;
    heartNumberMaterial.opacity = heartNumberOpacity;
    treeSparkles.material.uniforms.uOpacity.value = treeSparkleOpacity;
    overlaySparkles.material.uniforms.uOpacity.value = overlaySparkleOpacity;

    if (!isReducedMotion) {
      treeSparkles.material.uniforms.uTime.value = elapsed;
      overlaySparkles.material.uniforms.uTime.value = elapsed;
      const beat =
        1 +
        Math.sin(elapsed * 1.2) * 0.025 +
        Math.sin(elapsed * 2.4 + 0.8) * 0.012;
      treeNumber.scale.set(
        BIRTHDAY_DECOR.treeNumberSize * beat,
        BIRTHDAY_DECOR.treeNumberSize * beat,
        1,
      );
      const heartBeat =
        1 +
        Math.sin(elapsed * 2.1) * 0.04 +
        Math.sin(elapsed * 3.8) * 0.018;
      heartNumber.scale.set(
        BIRTHDAY_DECOR.heartNumberSize * heartBeat,
        BIRTHDAY_DECOR.heartNumberSize * heartBeat,
        1,
      );
      treeNumberMaterial.rotation = Math.sin(elapsed * 0.18) * 0.03;
      heartNumberMaterial.rotation = Math.sin(elapsed * 0.22) * 0.035;
    } else {
      treeSparkles.material.uniforms.uTime.value = 0;
      overlaySparkles.material.uniforms.uTime.value = 0;
    }
  };

  const setReducedMotion = (reduced: boolean): void => {
    isReducedMotion = reduced;
    applyReducedMotion();
  };

  const rebuild = (): void => {
    for (const texture of sparkleTextures) texture.needsUpdate = true;
    treeNumberMaterial.needsUpdate = true;
    heartNumberMaterial.needsUpdate = true;
    treeSparkles.material.needsUpdate = true;
    overlaySparkles.material.needsUpdate = true;
  };

  const dispose = (): void => {
    treeSparkles.geometry.dispose();
    treeSparkles.material.dispose();
    overlaySparkles.geometry.dispose();
    overlaySparkles.material.dispose();
    treeNumberMaterial.dispose();
    heartNumberMaterial.dispose();
    for (const texture of sparkleTextures) texture.dispose();
  };

  applyReducedMotion();

  return {
    treeLayer,
    overlayLayer,
    setMode,
    setPhotoPresented,
    update,
    setProjectionScale,
    setReducedMotion,
    rebuild,
    dispose,
  };
}
