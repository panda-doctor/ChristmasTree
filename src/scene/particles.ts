import * as THREE from 'three';
import { BLOOM, PARTICLES, TREE, type TierBudget } from '../config';

export type ScatterShape = 'heart' | 'text';

export interface ParticleTree {
  readonly points: THREE.Points;
  /** 树顶那颗克制的金色星 */
  readonly topStar: THREE.Sprite;
  /** 当前实际参与绘制的粒子数（FPS 降级后会减少） */
  readonly visibleCount: number;
  readonly scatterShape: ScatterShape;
  update(delta: number): void;
  setProjectionScale(drawingBufferHeight: number, fovDeg: number): void;
  reduceQuality(factor: number): string;
  /** 选择散开目标：三维心形或 SWEET 16 / HAPPY BIRTHDAY 点阵 */
  setScatterShape(shape: ScatterShape): void;
  /** 按屏幕宽高比缩放散开目标，避免手机竖屏裁切 */
  setScatterScale(scale: number): void;
  /**
   * 当前散开形态的外接尺寸（世界单位）。
   * 主循环用它给照片环留出安全区，避免卡片压在点阵上。
   */
  getScatterExtents(scale?: number): {
    /** 半宽 */
    halfWidth: number;
    /** 半高 */
    halfHeight: number;
    /** 点阵在 Y 轴上的中心偏移（心形/文字整体略偏上或偏下） */
    centerY: number;
  };
  /** 进入 / 退出心形或文字散开 */
  setBloom(active: boolean): void;
  /** 切换照片时的轻微粒子扰动 */
  perturb(strength: number): void;
  setReducedMotion(reduced: boolean): void;
  rebuild(): void;
  dispose(): void;
}



const VERTEX_SHADER = /* glsl */ `
  attribute float aPhase;
  attribute float aHeight;
  attribute float aKind; // 0 松枝 / 1 树干 / 2 暖金灯点 / 3 暗核
  attribute float aBreathFreq;
  attribute float aEdge; // 0 内部 / 1 树冠外缘

  uniform float uTime;
  uniform float uBreath;
  uniform float uBreathSpeed;
  uniform float uSize;
  uniform float uScale;
  uniform float uOpacity;
  uniform float uBloom;
  uniform float uBloomDrop;
  uniform float uScatterSize;
  uniform float uScatterMix;
  uniform float uScatterMode; // 0 心形 / 1 文字
  uniform float uHeartPulse;
  uniform float uHeartPulseSpeed;
  uniform vec3 uScatterColorA;
  uniform vec3 uScatterColorB;
  uniform float uEdgeDrift;
  uniform float uGlobalBreath;
  uniform float uDofFocus;
  uniform float uDofRange;
  uniform float uDofStrength;
  uniform float uLayerCount;
  uniform vec3 uColorBottom;
  uniform vec3 uColorMid;
  uniform vec3 uColorTop;
  uniform vec3 uColorTip;
  uniform vec3 uColorGold;
  uniform vec3 uColorTrunk;
  uniform vec3 uColorCore;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vBlur;

  void main() {
    vec3 base;
    if (aKind > 2.5) {
      base = uColorCore;
    } else if (aKind > 1.5) {
      base = uColorGold;
    } else if (aKind > 0.5) {
      base = uColorTrunk;
    } else {
      // 按树高：深青 -> 翠绿 -> 暖金 -> 亮白（金色只留在树冠顶部）
      base = mix(uColorBottom, uColorMid, smoothstep(0.02, 0.45, aHeight));
      base = mix(base, uColorTop, smoothstep(0.72, 0.94, aHeight));
      base = mix(base, uColorTip, smoothstep(0.95, 1.0, aHeight));
    }

    float twinkle = 0.82 + 0.18 * sin(uTime * 1.45 + aPhase * 6.2831853);
    // 每颗粒子的呼吸频率随机错开，避免整树同步闪烁
    float breath =
      0.5 + 0.5 * sin(
        uTime * uBreathSpeed * 1.7 * aBreathFreq +
        aPhase * 6.2831853
      );
    // 整树缓慢的明暗起伏，让画面像在呼吸
    float globalPulse = 1.0 + uGlobalBreath * sin(uTime * 0.55);
    float goldBoost = aKind > 1.5 && aKind < 2.5 ? 0.45 : 0.0;
    vColor = base * (twinkle + goldBoost * sin(uTime * 2.3 + aPhase * 9.0)) * globalPulse;

    // 立体明暗：朝向镜头的前侧更亮、背侧沉入暗部，叠出体积感
    vec3 lightPos = position;
    float frontLight = smoothstep(-3.6, 4.2, lightPos.z);
    float sideLight = smoothstep(-3.6, 4.2, -lightPos.x * 0.55 + lightPos.z);
    vColor *= 0.54 + 0.54 * frontLight + 0.1 * aHeight;
    // 底部略微压暗，避免树根处糊成一片亮斑；树干保留自身亮度
    float verticalLight = smoothstep(-4.6, 4.0, position.y);
    if (aKind < 0.5 || aKind > 2.5) {
      vColor *= 0.6 + 0.45 * verticalLight;
    } else if (aKind > 1.5) {
      vColor *= 0.85 + 0.3 * verticalLight;
    }
    vColor *= 0.94 + 0.12 * sideLight;
    // 每层裙摆的上沿略暗、下缘略亮，强化横向分层
    float tierPhase = fract(aHeight * uLayerCount + 0.08);
    vColor *= mix(0.78, 1.08, smoothstep(0.0, 0.42, tierPhase));
    // 外缘粒子更亮一点，勾勒树冠轮廓
    vColor *= 1.0 + aEdge * 0.16;
    // 散开成心形/文字时使用粉金渐变，并叠加细碎星芒
    float scatterT = mix(
      smoothstep(-4.2, 4.2, position.y),
      smoothstep(-2.2, 2.6, position.y),
      uScatterMode
    );
    vec3 scatterColor = mix(uScatterColorA, uScatterColorB, scatterT);
    float glint = pow(
      max(0.0, sin(uTime * 1.35 + aPhase * 37.0)),
      16.0
    ) * uBloom;
    scatterColor += vec3(1.0, 0.88, 0.78) * glint * mix(0.1, 0.2, uScatterMode);
    vColor = mix(vColor, scatterColor, uBloom * uScatterMix);
    vAlpha =
      uOpacity *
      (aKind > 2.5 ? 0.62 : (aKind > 1.5 ? 1.0 : 0.9)) *
      (0.82 + 0.18 * breath) *
      (1.0 - uBloom * uBloomDrop) *
      // 外缘粒子更通透，内核更实
      (1.0 - aEdge * 0.22);
    // 树冠最底部柔和淡出，和地面光晕自然衔接（树干保持完整）
    if (aKind < 0.5 || aKind > 1.5) {
      vAlpha *= smoothstep(-4.5, -3.9, position.y);
    }

    vec3 p = position;
    p.x += sin(uTime * uBreathSpeed + aPhase * 6.2831853) * uBreath;
    p.z += cos(uTime * uBreathSpeed * 0.85 + aPhase * 4.0) * uBreath;
    p.y += sin(uTime * uBreathSpeed * 0.6 + aPhase * 3.0) * uBreath * 0.55;

    // 树冠外缘粒子向外微微扩散，边缘不再是一刀切
    vec2 radial = p.xz;
    float radialLength = length(radial);
    if (radialLength > 0.0001) {
      vec2 radialDir = radial / radialLength;
      float drift =
        sin(uTime * 0.42 + aPhase * 6.2831853) * uEdgeDrift * aEdge;
      p.x += radialDir.x * drift;
      p.z += radialDir.y * drift;
      p.y += sin(uTime * 0.33 + aPhase * 5.0) * uEdgeDrift * 0.55 * aEdge;
    }

    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    // 伪景深：越远离焦平面的粒子越柔；散开点阵时强制清晰
    float camDist = -mvPosition.z;
    vBlur = clamp((camDist - uDofFocus) / uDofRange, 0.0, 1.0);
    vBlur *= uDofStrength * (1.0 - uBloom);

    float sizeMul = 1.0;
    if (aKind > 2.5) sizeMul = 0.72;
    else if (aKind > 1.5) sizeMul = 1.5;
    else if (aKind > 0.5) sizeMul = 0.9;
    // 树梢略大一点，但避免顶部糊成白色光团
    sizeMul *= 1.0 + aHeight * 0.2;
    // 外缘粒子更大更虚，形成蓬松的光晕轮廓
    sizeMul *= 1.0 + aEdge * 0.28;
    sizeMul *= 1.0 + (breath - 0.5) * 0.16;
    // 背景粒子放大成柔光斑，配合 vBlur 做出散景层次
    sizeMul *= 1.0 + vBlur * 0.45;
    // 散开成心形/文字时按形态切换光斑大小；心形带双拍心跳
    float heartBeat =
      1.0 +
      uHeartPulse *
      uBloom *
      (1.0 - uScatterMode) *
      (0.72 * sin(uTime * uHeartPulseSpeed) +
        0.28 * sin(uTime * uHeartPulseSpeed * 2.0 + 0.7));
    sizeMul *= mix(1.0, uScatterSize, uBloom) * heartBeat;

    gl_PointSize = clamp(
      uSize * sizeMul * uScale / max(camDist, 0.001),
      1.0,
      26.0
    );
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  precision mediump float;

  uniform sampler2D uSprite;
  uniform sampler2D uSoftSprite;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vBlur;

  void main() {
    // 锐利光斑与柔化光斑按景深混合，远处粒子自然虚化
    vec4 sharp = texture2D(uSprite, gl_PointCoord);
    vec4 soft = texture2D(uSoftSprite, gl_PointCoord);
    vec4 sprite = mix(sharp, soft, vBlur);
    if (sprite.a < 0.01) discard;

    // Canvas 贴图提供柔光 + 十字星芒，颜色仍由树高渐变决定
    float alpha = sprite.a * vAlpha;
    gl_FragColor = vec4(vColor * (0.82 + sprite.r * 0.35), alpha);

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * 树体粒子贴图：柔和光斑中带一个很淡的十字星芒。
 * soft = true 时加大光晕、弱化星芒，用作背景粒子的虚化版本。
 */
function createParticleSpriteTexture(soft = false): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return new THREE.CanvasTexture(canvas);

  const cx = size / 2;
  const cy = size / 2;
  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 0.5);
  if (soft) {
    glow.addColorStop(0, 'rgba(255, 255, 255, 0.42)');
    glow.addColorStop(0.22, 'rgba(255, 255, 255, 0.3)');
    glow.addColorStop(0.52, 'rgba(255, 255, 255, 0.12)');
    glow.addColorStop(0.8, 'rgba(255, 255, 255, 0.03)');
    glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
  } else {
    glow.addColorStop(0, 'rgba(255, 255, 255, 1)');
    glow.addColorStop(0.18, 'rgba(255, 255, 255, 0.9)');
    glow.addColorStop(0.42, 'rgba(255, 255, 255, 0.28)');
    glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
  }
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = soft ? 0.28 : 1;
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI) / 4);
    const length =
      (i % 2 === 0 ? size * 0.46 : size * 0.3) * (soft ? 0.72 : 1);
    const baseHalfWidth = soft ? 2.2 : 0.8;
    const ray = ctx.createLinearGradient(0, 0, 0, -length);
    ray.addColorStop(0, 'rgba(255, 255, 255, 0.85)');
    ray.addColorStop(0.5, 'rgba(255, 255, 255, 0.18)');
    ray.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = ray;
    ctx.beginPath();
    ctx.moveTo(-baseHalfWidth, 0);
    ctx.lineTo(0, -length);
    ctx.lineTo(baseHalfWidth, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  return texture;
}

function linearColor(hex: string): THREE.Color {
  // ColorManagement 默认开启，Color 构造时会自动把 sRGB 转成线性，
  // 不能再次 convertSRGBToLinear，否则绿色会被压成近黑。
  return new THREE.Color(hex);
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

interface Branch {
  angle: number;
  y: number;
  length: number;
  droop: number;
  lift: number;
  curve: number;
  weight: number;
}

function buildBranches(): { branches: Branch[]; cumulative: Float32Array } {
  const branches: Branch[] = [];
  const crownHeight = TREE.topY - TREE.crownBaseY;

  for (let w = 0; w < TREE.whorls; w++) {
    // 越靠下枝轮越密、越长
    const h = Math.pow((w + 0.65) / TREE.whorls, 0.92);
    const y = TREE.crownBaseY + h * crownHeight;
    const canopyRadius = TREE.radius * Math.pow(1 - h, 1.08);
    if (canopyRadius < 0.08) continue;

    const count = Math.max(
      3,
      Math.round(
        TREE.branchesPerWhorl * (0.5 + 0.5 * (1 - h)),
      ),
    );
    const whorlAngle = w * 0.42;

    for (let b = 0; b < count; b++) {
      const angle =
        (b / count) * Math.PI * 2 +
        whorlAngle +
        (Math.random() - 0.5) * 0.18;
      const length =
        canopyRadius *
        TREE.branchLengthRatio *
        (0.82 + Math.random() * 0.24);

      branches.push({
        angle,
        y: y + (Math.random() - 0.5) * 0.06,
        length,
        droop: length * TREE.droop * (0.8 + Math.random() * 0.35),
        lift: length * TREE.branchLift,
        curve: (Math.random() - 0.5) * TREE.branchCurve,
        // 指数放平，让树梢枝条也能分到足够粒子
        weight: Math.pow(length, 0.8) + 0.07,
      });
    }
  }

  const cumulative = new Float32Array(branches.length);
  let total = 0;
  for (let i = 0; i < branches.length; i++) {
    total += branches[i].weight;
    cumulative[i] = total;
  }
  // 归一化到 1，方便用 Math.random() 直接采样
  for (let i = 0; i < cumulative.length; i++) {
    cumulative[i] /= total;
  }

  return { branches, cumulative };
}

function pickBranch(
  branches: Branch[],
  cumulative: Float32Array,
): Branch {
  const r = Math.random();
  let lo = 0;
  let hi = cumulative.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cumulative[mid] < r) lo = mid + 1;
    else hi = mid;
  }
  return branches[lo];
}

/** 锥形树冠的一层“裙摆” */
interface CrownLayer {
  /** 该层底部基准 y */
  y: number;
  /** 该层最大半径 */
  radius: number;
  /** 层高 */
  height: number;
  /** 面积权重，层越大分到越多粒子 */
  weight: number;
}

/**
 * 沿高度切出若干层，每层是一圈向外下垂的裙摆。
 * 相比纯随机松枝，分层裙摆能叠出清晰、饱满的锥形树冠轮廓。
 */
function buildCrownLayers(): {
  layers: CrownLayer[];
  cumulative: Float32Array;
} {
  const crownHeight = TREE.topY - TREE.crownBaseY;
  const layers: CrownLayer[] = [];

  for (let i = 0; i < TREE.whorls; i++) {
    const t = (i + 0.5) / TREE.whorls;
    const y = TREE.crownBaseY + t * crownHeight * 0.97;
    const radius = Math.max(
      0.12,
      TREE.radius * Math.pow(1 - t * 0.985, 1.04),
    );
    layers.push({
      y,
      radius,
      height: crownHeight / TREE.whorls,
      weight: Math.pow(radius, 0.62) + 0.03,
    });
  }

  const cumulative = new Float32Array(layers.length);
  let sum = 0;
  for (let i = 0; i < layers.length; i++) {
    sum += layers[i].weight;
    cumulative[i] = sum;
  }
  for (let i = 0; i < cumulative.length; i++) cumulative[i] /= sum;

  return { layers, cumulative };
}

function pickLayer(
  layers: CrownLayer[],
  cumulative: Float32Array,
): CrownLayer {
  const r = Math.random();
  let lo = 0;
  let hi = cumulative.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cumulative[mid] < r) lo = mid + 1;
    else hi = mid;
  }
  return layers[lo];
}

/** 树顶星外围缓慢旋转的星芒（不含五角星本体） */
function createStarRaysTexture(): HTMLCanvasElement {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const cx = size / 2;
  const cy = size / 2;
  const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 0.5);
  glow.addColorStop(0, 'rgba(255, 238, 214, 0.32)');
  glow.addColorStop(0.3, 'rgba(255, 190, 170, 0.11)');
  glow.addColorStop(1, 'rgba(255, 160, 180, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 8; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI) / 4);
    const long = i % 2 === 0;
    const length = size * (long ? 0.48 : 0.28);
    const halfWidth = long ? 1.6 : 1.0;
    const ray = ctx.createLinearGradient(0, 0, 0, -length);
    ray.addColorStop(0, `rgba(255, 250, 236, ${long ? 0.82 : 0.42})`);
    ray.addColorStop(0.45, `rgba(255, 203, 183, ${long ? 0.2 : 0.1})`);
    ray.addColorStop(1, 'rgba(255, 160, 180, 0)');
    ctx.fillStyle = ray;
    ctx.beginPath();
    ctx.moveTo(-halfWidth, 0);
    ctx.lineTo(0, -length);
    ctx.lineTo(halfWidth, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  return canvas;
}

/** 树顶星背后的暖金光晕 */
function createTopStarHaloTexture(): HTMLCanvasElement {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const gradient = ctx.createRadialGradient(
    size / 2,
    size / 2,
    4,
    size / 2,
    size / 2,
    size * 0.5,
  );
  gradient.addColorStop(0, 'rgba(255, 246, 226, 0.62)');
  gradient.addColorStop(0.25, 'rgba(255, 204, 190, 0.34)');
  gradient.addColorStop(0.6, 'rgba(255, 160, 180, 0.1)');
  gradient.addColorStop(1, 'rgba(255, 140, 170, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);

  return canvas;
}

/** 绘制树顶的 5 角金星（Canvas 贴图，Sprite 始终面向相机） */
function createTopStarTexture(): HTMLCanvasElement {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const cx = size / 2;
  const cy = size / 2;
  const glow = ctx.createRadialGradient(cx, cy, 2, cx, cy, size * 0.46);
  glow.addColorStop(0, 'rgba(255, 250, 238, 0.78)');
  glow.addColorStop(0.28, 'rgba(255, 218, 194, 0.32)');
  glow.addColorStop(0.62, 'rgba(255, 176, 190, 0.09)');
  glow.addColorStop(1, 'rgba(255, 150, 180, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);

  // 十字星芒，接近参考图里树顶星的放射光
  ctx.save();
  ctx.translate(cx, cy);
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI) / 4);
    const rayLength = size * (i % 2 === 0 ? 0.46 : 0.34);
    const ray = ctx.createLinearGradient(0, 0, 0, -rayLength);
    ray.addColorStop(0, 'rgba(255, 252, 240, 0.65)');
    ray.addColorStop(1, 'rgba(255, 200, 190, 0)');
    ctx.fillStyle = ray;
    ctx.beginPath();
    ctx.moveTo(-size * 0.013, 0);
    ctx.lineTo(0, -rayLength);
    ctx.lineTo(size * 0.013, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();

  // 克制的五角星：清晰的星芒 + 很弱的外晕
  const spikes = 5;
  const outer = size * 0.31;
  const inner = outer * 0.4;

  ctx.beginPath();
  for (let i = 0; i < spikes * 2; i++) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = (i / (spikes * 2)) * Math.PI * 2 - Math.PI / 2;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = 'rgba(255, 238, 190, 0.98)';
  ctx.shadowColor = 'rgba(255, 210, 120, 0.75)';
  ctx.shadowBlur = size * 0.06;
  ctx.fill();

  // 中心小高光
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.045, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255, 255, 245, 0.95)';
  ctx.fill();

  return canvas;
}

/** 固定种子，保证每次刷新心形/文字点阵密度稳定 */
function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 心形曲线采样点数：足够密，弧长反查误差肉眼不可见 */
const HEART_CURVE_SAMPLES = 720;
/** 心形公式在 y 方向的实际取值范围，用于给照片环预留安全区 */
const HEART_CURVE_MIN_Y = -17;
const HEART_CURVE_MAX_Y = 11.923;

/**
 * 三维心形点阵：2D 心形公式 + 厚度方向分层。
 * 直接对参数 t 均匀取样会在顶部凹口与底部尖点（曲线竖直切线处）
 * 堆出一根根亮针，因此先按弧长建表、再反查均匀弧长对应的曲线点，
 * 让粒子沿轮廓线均匀分布，尖点只保留自然收束。
 */
function buildHeartTargets(total: number): Float32Array {
  const rng = createRandom(0x51ed270b);
  const targets = new Float32Array(total * 3);

  const curveX = new Float32Array(HEART_CURVE_SAMPLES + 1);
  const curveY = new Float32Array(HEART_CURVE_SAMPLES + 1);
  const arcLengths = new Float32Array(HEART_CURVE_SAMPLES + 1);
  let totalLength = 0;

  for (let i = 0; i <= HEART_CURVE_SAMPLES; i++) {
    const t = (i / HEART_CURVE_SAMPLES) * Math.PI * 2;
    const sin = Math.sin(t);
    curveX[i] = 16 * sin * sin * sin;
    curveY[i] =
      13 * Math.cos(t) -
      5 * Math.cos(2 * t) -
      2 * Math.cos(3 * t) -
      Math.cos(4 * t);
    if (i > 0) {
      totalLength += Math.hypot(
        curveX[i] - curveX[i - 1],
        curveY[i] - curveY[i - 1],
      );
      arcLengths[i] = totalLength;
    }
  }
  if (totalLength <= 0) totalLength = 1;

  const sampleAt = (distance: number): { x: number; y: number } => {
    let lo = 1;
    let hi = HEART_CURVE_SAMPLES;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (arcLengths[mid] < distance) lo = mid + 1;
      else hi = mid;
    }
    const span = arcLengths[lo] - arcLengths[lo - 1];
    const frac = span > 1e-6 ? (distance - arcLengths[lo - 1]) / span : 0;
    return {
      x: curveX[lo - 1] + (curveX[lo] - curveX[lo - 1]) * frac,
      y: curveY[lo - 1] + (curveY[lo] - curveY[lo - 1]) * frac,
    };
  };

  for (let i = 0; i < total; i++) {
    const point = sampleAt(rng() * totalLength);
    // 双层心形：外轮廓 + 内轮廓 + 轻薄填充，投影后像一圈柔光花边
    const roll = rng();
    const isOuter = roll < BLOOM.heartOuterRatio;
    const isInner =
      !isOuter && roll < BLOOM.heartOuterRatio + BLOOM.heartInnerRatio;
    const outline = isOuter || isInner;
    const fill = isOuter
      ? 0.94 + rng() * 0.06
      : isInner
        ? BLOOM.heartInnerScale + (rng() - 0.5) * 0.028
        : 0.16 + rng() * 0.44;
    const offset = i * 3;
    targets[offset] =
      point.x * BLOOM.heartScale * fill +
      (rng() - 0.5) * BLOOM.scatterJitter;
    targets[offset + 1] =
      point.y * BLOOM.heartScale * fill +
      BLOOM.heartOffsetY +
      (rng() - 0.5) * BLOOM.scatterJitter;
    // 轮廓薄、内部厚；内层轮廓也保持很薄的纵深
    targets[offset + 2] =
      (rng() * 2 - 1) *
      BLOOM.heartDepth *
      (outline ? (isInner ? 0.18 : 0.28) : 0.55 + fill * 0.7);
  }
  return targets;
}

/**
 * SWEET 16 / HAPPY BIRTHDAY 文字点阵：
 * Canvas 绘制两行生日文字 -> 按步长采样 alpha -> 映射到世界坐标。
 */
function buildTextTargets(total: number): Float32Array {
  const targets = new Float32Array(total * 3);
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return buildHeartTargets(total);

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'italic 700 184px "Georgia", "Times New Roman", serif';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 8;
  ctx.strokeText('SWEET 16', 512, 154);
  ctx.fillText('SWEET 16', 512, 154);
  ctx.font = '800 104px "Trebuchet MS", "Microsoft YaHei", sans-serif';
  ctx.lineWidth = 7;
  ctx.strokeText('HAPPY  BIRTHDAY', 512, 356);
  ctx.fillText('HAPPY  BIRTHDAY', 512, 356);

  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const step = Math.max(1, Math.round(BLOOM.textSampleStep));
  const points: number[] = [];
  let minX = canvas.width;
  let maxX = 0;
  let minY = canvas.height;
  let maxY = 0;
  for (let y = 0; y < canvas.height; y += step) {
    for (let x = 0; x < canvas.width; x += step) {
      if (data[(y * canvas.width + x) * 4 + 3] > 128) {
        points.push(x, y);
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (points.length < 2 || maxX <= minX || maxY <= minY) {
    return buildHeartTargets(total);
  }

  // 按文字实际包围盒归一化，避免 Canvas 留白把字压扁成一条线
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  // 单行文字为了可读性允许适度纵向拉伸，优先保证点阵清晰
  const worldHeight = BLOOM.textHeight;

  const rng = createRandom(0x2f6e2b1d);
  const pointCount = points.length / 2;
  for (let i = 0; i < total; i++) {
    // 按粒子序号均匀扫过文字像素，避免随机取样留下空洞
    const pick =
      Math.floor(((i + rng() * 0.9) / total) * pointCount) % pointCount;
    const u = (points[pick * 2] - minX) / spanX;
    const v = (points[pick * 2 + 1] - minY) / spanY;
    const offset = i * 3;
    targets[offset] =
      (u - 0.5) * BLOOM.textWidth + (rng() - 0.5) * BLOOM.scatterJitter;
    targets[offset + 1] =
      -(v - 0.5) * worldHeight +
      BLOOM.textOffsetY +
      (rng() - 0.5) * BLOOM.scatterJitter;
    targets[offset + 2] = (rng() * 2 - 1) * BLOOM.textDepth;
  }
  return targets;
}

export function createParticleTree(
  budget: TierBudget,
  reducedMotion: boolean,
): ParticleTree {
  const total = budget.particleCount;

  const trunkCount = Math.floor(total * TREE.trunkParticleRatio);
  const tipCount = Math.floor(total * TREE.tipParticleRatio);
  const coreCount = Math.floor(total * TREE.coreRatio);
  const canopyCount = total - trunkCount - tipCount - coreCount;

  const positions = new Float32Array(total * 3);
  const targets = new Float32Array(total * 3);
  const heartTargets = buildHeartTargets(total);
  const textTargets = buildTextTargets(total);
  let scatterShape: ScatterShape = 'heart';
  let scatterScale = 1;
  const velocities = new Float32Array(total * 3);
  const speedFactors = new Float32Array(total);
  const phases = new Float32Array(total);
  const heights = new Float32Array(total);
  const kinds = new Float32Array(total);
  const breathFreqs = new Float32Array(total);
  const edges = new Float32Array(total);

  const crownHeight = TREE.topY - TREE.crownBaseY;
  const { branches, cumulative } = buildBranches();
  const { layers, cumulative: layerCumulative } = buildCrownLayers();

  let index = 0;

  // ---- 1. 树干（先写入，降级时最后才被裁掉）----
  for (let i = 0; i < trunkCount; i++, index++) {
    const angle = Math.random() * Math.PI * 2;
    const h = Math.random();
    // 越靠下越粗，树干轮廓更明确
    const radius =
      TREE.trunkRadius *
      (1.08 - h * 0.3) *
      Math.sqrt(Math.random());
    const offset = index * 3;
    targets[offset] = Math.cos(angle) * radius;
    targets[offset + 1] = TREE.baseY + h * (TREE.crownBaseY - TREE.baseY + 0.55);
    targets[offset + 2] = Math.sin(angle) * radius;
    kinds[index] = 1;
    heights[index] = 0;
    edges[index] = 0;
  }

  // ---- 2. 冰蓝树梢 ----
  for (let i = 0; i < tipCount; i++, index++) {
    const angle = Math.random() * Math.PI * 2;
    const radius = Math.pow(Math.random(), 0.65) * 0.42;
    const offset = index * 3;
    targets[offset] = Math.cos(angle) * radius;
    targets[offset + 1] = TREE.topY + (Math.random() - 0.5) * 0.5;
    targets[offset + 2] = Math.sin(angle) * radius;
    kinds[index] = 0;
    heights[index] = 1;
    edges[index] = 1;
  }

  // ---- 3. 分层树冠：裙摆为主、松枝为辅 ----
  for (let i = 0; i < canopyCount; i++, index++) {
    const offset = index * 3;
    const layer = pickLayer(layers, layerCumulative);
    const skirt = Math.random() < 0.66;

    let x = 0;
    let y = 0;
    let z = 0;
    let radius = 0;
    let local = 0.7;
    let rimBand = false;

    if (skirt) {
      // 15% 的粒子压在最外缘，勾出每层清晰的裙摆边线
      rimBand = Math.random() < 0.2;
      if (rimBand) {
        local = 1;
        radius = layer.radius * (0.985 + Math.random() * 0.03);
        const angle = Math.random() * Math.PI * 2;
        x = Math.cos(angle) * radius;
        z = Math.sin(angle) * radius;
        y =
          layer.y -
          layer.height * 0.66 +
          (Math.random() - 0.5) * layer.height * 0.07;
      } else {
        // 裙摆：内圈高、外圈低；密度向外缘递增，边缘更密更亮
        local = 0.42 + 0.58 * Math.pow(Math.random(), 0.9);
        radius = layer.radius * local;
        const angle = Math.random() * Math.PI * 2;
        x = Math.cos(angle) * radius;
        z = Math.sin(angle) * radius;
        y =
          layer.y +
          layer.height * 0.55 * (1 - local) -
          layer.height * 0.66 * local * local +
          (Math.random() - 0.5) * layer.height * 0.2;
      }
    } else {
      // 自然下垂的松枝，给裙摆叠出针叶质感
      const branch = pickBranch(branches, cumulative);
      const t = 0.15 + 0.85 * Math.pow(Math.random(), 0.55);
      const startR = TREE.branchStartRadius;
      const baseRadius = startR + (branch.length - startR) * t;

      const twigSide =
        Math.random() < 0.32 ? (Math.random() < 0.5 ? -1 : 1) : 0;
      const twigT = 0.3 + Math.random() * 0.7;
      const twigOffset = twigSide * branch.length * 0.12 * twigT;
      const twigDroop =
        twigSide !== 0 ? branch.length * 0.1 * twigT * twigT : 0;

      const angle =
        branch.angle +
        branch.curve * t * t +
        twigOffset / Math.max(baseRadius, 0.3) +
        ((Math.random() - 0.5) * TREE.needleJitter * 2) /
          Math.max(baseRadius, 0.6);

      radius =
        baseRadius +
        (Math.random() - 0.5) * TREE.needleJitter * (0.5 + t);
      y =
        branch.y +
        branch.lift * t -
        (branch.droop + twigDroop) * Math.pow(t, 1.75) +
        (Math.random() - 0.5) * TREE.needleJitter * (0.6 + t);
      x = Math.cos(angle) * radius;
      z = Math.sin(angle) * radius;
    }

    targets[offset] = x;
    targets[offset + 1] = y;
    targets[offset + 2] = z;

    const heightRatio = clamp01((y - TREE.crownBaseY) / crownHeight);
    heights[index] = heightRatio;

    // 相对该高度冠层半径的位置：越靠外缘，粒子越大越虚、越容易漂散
    const canopyRadius = Math.max(
      0.25,
      TREE.radius * Math.pow(1 - heightRatio, 1.04),
    );
    edges[index] = clamp01((radius / canopyRadius - 0.5) / 0.5);

    // 裙摆最外圈点缀更多暖金灯点，勾出每层的层次线
    const rimSparkle = rimBand || (skirt && local > 0.9);
    const goldChance = rimSparkle
      ? 0.28
      : skirt
        ? TREE.goldRatio * 0.75
        : TREE.goldRatio;
    kinds[index] = Math.random() < goldChance ? 2 : 0;
  }

  // ---- 4. 暗核：填充树身内部，增加体积与深色层次 ----
  for (let i = 0; i < coreCount; i++, index++) {
    const h = Math.pow(Math.random(), 0.7);
    const y = TREE.crownBaseY + h * crownHeight;
    const canopyRadius = TREE.radius * Math.pow(1 - h, 1.08);
    const radius =
      canopyRadius * 0.55 * Math.sqrt(Math.random());
    const angle = Math.random() * Math.PI * 2;
    const offset = index * 3;
    targets[offset] = Math.cos(angle) * radius;
    targets[offset + 1] = y + (Math.random() - 0.5) * 0.12;
    targets[offset + 2] = Math.sin(angle) * radius;
    kinds[index] = 3;
    heights[index] = h;
    edges[index] = 0;
  }

  // ---- 5. 入场位置、速度与相位 ----
  for (let i = 0; i < total; i++) {
    const offset = i * 3;
    const theta = Math.random() * Math.PI * 2;
    const cosPhi = Math.random() * 2 - 1;
    const sinPhi = Math.sqrt(1 - cosPhi * cosPhi);
    const radius =
      PARTICLES.introMinRadius +
      Math.pow(Math.random(), 0.7) *
        (PARTICLES.introMaxRadius - PARTICLES.introMinRadius);

    positions[offset] = radius * sinPhi * Math.cos(theta);
    positions[offset + 1] =
      radius * cosPhi * PARTICLES.introYScale;
    positions[offset + 2] = radius * sinPhi * Math.sin(theta);

    speedFactors[i] = 0.7 + Math.random() * 0.65;
    phases[i] = Math.random();
    breathFreqs[i] = 0.72 + Math.random() * 0.95;
  }

  const geometry = new THREE.BufferGeometry();
  const positionAttr = new THREE.BufferAttribute(positions, 3);
  positionAttr.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', positionAttr);
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geometry.setAttribute('aHeight', new THREE.BufferAttribute(heights, 1));
  geometry.setAttribute('aKind', new THREE.BufferAttribute(kinds, 1));
  geometry.setAttribute('aEdge', new THREE.BufferAttribute(edges, 1));
  geometry.setAttribute(
    'aBreathFreq',
    new THREE.BufferAttribute(breathFreqs, 1),
  );

  const particleSpriteTexture = createParticleSpriteTexture();
  const softParticleSpriteTexture = createParticleSpriteTexture(true);

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uBreath: { value: reducedMotion ? 0 : PARTICLES.breathAmplitude },
      uBreathSpeed: { value: PARTICLES.breathSpeed },
      uSize: { value: budget.pointSize },
      uScale: { value: 1000 },
      uOpacity: { value: PARTICLES.opacity },
      uBloom: { value: 0 },
      uBloomDrop: { value: BLOOM.opacityDrop },
      uScatterSize: { value: BLOOM.heartPointScale },
      uScatterMix: { value: BLOOM.scatterColorMix },
      uScatterMode: { value: 0 },
      uHeartPulse: { value: reducedMotion ? 0 : BLOOM.heartPulse },
      uHeartPulseSpeed: { value: BLOOM.heartPulseSpeed },
      uScatterColorA: { value: linearColor(BLOOM.heartColorBottom) },
      uScatterColorB: { value: linearColor(BLOOM.heartColorTop) },
      uEdgeDrift: { value: reducedMotion ? 0 : PARTICLES.edgeDrift },
      uGlobalBreath: { value: reducedMotion ? 0 : PARTICLES.globalBreath },
      uDofFocus: { value: PARTICLES.dofFocus },
      uDofRange: { value: PARTICLES.dofRange },
      uDofStrength: { value: reducedMotion ? 0 : PARTICLES.dofStrength },
      uLayerCount: { value: TREE.whorls },
      uSprite: { value: particleSpriteTexture },
      uSoftSprite: { value: softParticleSpriteTexture },
      uColorBottom: { value: linearColor(PARTICLES.colors.bottom) },
      uColorMid: { value: linearColor(PARTICLES.colors.mid) },
      uColorTop: { value: linearColor(PARTICLES.colors.top) },
      uColorTip: { value: linearColor(PARTICLES.colors.tip) },
      uColorGold: { value: linearColor(PARTICLES.colors.gold) },
      uColorTrunk: { value: linearColor(PARTICLES.colors.trunk) },
      uColorCore: { value: linearColor(PARTICLES.colors.core) },
    },
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 2;

  // ---- 树顶金色星 ----
  const topStarTexture = new THREE.CanvasTexture(createTopStarTexture());
  topStarTexture.colorSpace = THREE.SRGBColorSpace;
  topStarTexture.generateMipmaps = false;
  topStarTexture.minFilter = THREE.LinearFilter;
  topStarTexture.magFilter = THREE.LinearFilter;

  const topStarMaterial = new THREE.SpriteMaterial({
    map: topStarTexture,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    opacity: TREE.topStarOpacity,
  });
  const topStar = new THREE.Sprite(topStarMaterial);
  topStar.position.set(0, TREE.topStarY, 0);
  topStar.scale.set(TREE.topStarSize, TREE.topStarSize, 1);
  topStar.renderOrder = 2;
  topStar.frustumCulled = false;

  const topStarHaloTexture = new THREE.CanvasTexture(
    createTopStarHaloTexture(),
  );
  topStarHaloTexture.colorSpace = THREE.SRGBColorSpace;
  topStarHaloTexture.generateMipmaps = false;
  topStarHaloTexture.minFilter = THREE.LinearFilter;
  topStarHaloTexture.magFilter = THREE.LinearFilter;
  const topStarHaloMaterial = new THREE.SpriteMaterial({
    map: topStarHaloTexture,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    opacity: 0.28,
  });
  const topStarHalo = new THREE.Sprite(topStarHaloMaterial);
  topStarHalo.scale.set(2.5, 2.5, 1);
  topStarHalo.renderOrder = 1;
  topStarHalo.frustumCulled = false;
  topStar.add(topStarHalo);

  // 缓慢旋转的长星芒，让树顶星像在呼吸发光
  const starRaysTexture = new THREE.CanvasTexture(createStarRaysTexture());
  starRaysTexture.colorSpace = THREE.SRGBColorSpace;
  starRaysTexture.generateMipmaps = false;
  starRaysTexture.minFilter = THREE.LinearFilter;
  starRaysTexture.magFilter = THREE.LinearFilter;

  const starRaysMaterial = new THREE.SpriteMaterial({
    map: starRaysTexture,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    opacity: 0.3,
    rotation: 0,
  });
  const starRays = new THREE.Sprite(starRaysMaterial);
  starRays.scale.set(3.1, 3.1, 1);
  starRays.renderOrder = 1.4;
  starRays.frustumCulled = false;
  topStar.add(starRays);

  let visibleCount = total;
  let moving = true;
  let isReducedMotion = reducedMotion;
  let bloomProgress = 0;
  let bloomTarget = 0;

  const updateTopStarOpacity = (): void => {
    const fade = 1 - bloomProgress * 0.98;
    topStarMaterial.opacity = TREE.topStarOpacity * fade;
    topStarHaloMaterial.opacity = 0.38 * fade;
    starRaysMaterial.opacity = 0.4 * fade;
  };

  const applyReducedTargets = (): void => {
    bloomProgress = bloomTarget;
    material.uniforms.uBloom.value = bloomProgress;
    const scatter = scatterShape === 'text' ? textTargets : heartTargets;
    for (let i = 0; i < visibleCount; i++) {
      const offset = i * 3;
      const sx = scatter[offset] * scatterScale;
      const sy = scatter[offset + 1] * scatterScale;
      const sz = scatter[offset + 2] * scatterScale;
      positions[offset] =
        targets[offset] + (sx - targets[offset]) * bloomProgress;
      positions[offset + 1] =
        targets[offset + 1] + (sy - targets[offset + 1]) * bloomProgress;
      positions[offset + 2] =
        targets[offset + 2] + (sz - targets[offset + 2]) * bloomProgress;
      velocities[offset] = 0;
      velocities[offset + 1] = 0;
      velocities[offset + 2] = 0;
    }
    positionAttr.needsUpdate = true;
    updateTopStarOpacity();
    moving = false;
  };

  const update = (delta: number): void => {
    // 负 dt 会让阻尼式弹簧发散
    const dt = Math.min(Math.max(delta, 0), 0.05);

    if (!isReducedMotion) {
      material.uniforms.uTime.value += dt;
      const time = material.uniforms.uTime.value;
      const pulse = 1 + Math.sin(time * 0.8) * TREE.topStarPulse;
      topStar.scale.set(
        TREE.topStarSize * pulse,
        TREE.topStarSize * pulse,
        1,
      );
      const topFade = 1 - bloomProgress * 0.98;
      topStarMaterial.opacity =
        TREE.topStarOpacity *
        (0.9 + 0.1 * Math.sin(time * 1.1)) *
        topFade;
      topStarHaloMaterial.opacity =
        (0.32 + 0.09 * Math.sin(time * 0.9 + 0.6)) * topFade;
      // 星芒缓慢旋转并轻微呼吸
      starRaysMaterial.rotation = time * 0.13;
      starRaysMaterial.opacity =
        (0.34 + 0.1 * Math.sin(time * 0.7 + 1.1)) * topFade;
    }

    if (isReducedMotion) {
      if (moving) applyReducedTargets();
      return;
    }

    // 首帧 RAF 时间戳可能等于 / 早于 startLoop 的 lastTime，
    // dt 为 0 时不能把 moving 置为 false，否则入场动画会永久冻结。
    if (dt <= 0) return;

    const bloomDiff = bloomTarget - bloomProgress;
    if (Math.abs(bloomDiff) > 0.0002) {
      bloomProgress +=
        bloomDiff * (1 - Math.exp(-BLOOM.ease * dt));
      if (Math.abs(bloomTarget - bloomProgress) < 0.0002) {
        bloomProgress = bloomTarget;
      }
      material.uniforms.uBloom.value = bloomProgress;
      updateTopStarOpacity();
      moving = true;
    }

    if (!moving) return;

    const k = PARTICLES.springStiffness;
    const damping = Math.exp(-PARTICLES.springDamping * dt);
    const maxV = PARTICLES.maxVelocity;
    const bloom = bloomProgress;
    const scatter = scatterShape === 'text' ? textTargets : heartTargets;
    let maxSpeedSq = 0;
    let anyClamped = false;

    for (let i = 0; i < visibleCount; i++) {
      const offset = i * 3;
      const stiffness = k * speedFactors[i];

      const tx =
        targets[offset] +
        (scatter[offset] * scatterScale - targets[offset]) * bloom;
      const ty =
        targets[offset + 1] +
        (scatter[offset + 1] * scatterScale - targets[offset + 1]) * bloom;
      const tz =
        targets[offset + 2] +
        (scatter[offset + 2] * scatterScale - targets[offset + 2]) * bloom;

      let vx =
        velocities[offset] + (tx - positions[offset]) * stiffness * dt;
      let vy =
        velocities[offset + 1] +
        (ty - positions[offset + 1]) * stiffness * dt;
      let vz =
        velocities[offset + 2] +
        (tz - positions[offset + 2]) * stiffness * dt;

      vx *= damping;
      vy *= damping;
      vz *= damping;

      const speedSq = vx * vx + vy * vy + vz * vz;
      if (speedSq > maxV * maxV) {
        anyClamped = true;
        const scale = maxV / Math.sqrt(speedSq);
        vx *= scale;
        vy *= scale;
        vz *= scale;
        velocities[offset] = vx;
        velocities[offset + 1] = vy;
        velocities[offset + 2] = vz;
      } else {
        velocities[offset] = vx;
        velocities[offset + 1] = vy;
        velocities[offset + 2] = vz;
        if (speedSq > maxSpeedSq) maxSpeedSq = speedSq;
      }

      positions[offset] += vx * dt;
      positions[offset + 1] += vy * dt;
      positions[offset + 2] += vz * dt;
    }

    positionAttr.needsUpdate = true;
    moving =
      Math.abs(bloomTarget - bloomProgress) > 0.002 ||
      anyClamped ||
      maxSpeedSq > 0.0007;
  };

  const setScatterShape = (shape: ScatterShape): void => {
    if (scatterShape === shape) return;
    scatterShape = shape;
    // 心形是长曲线、文字是二维面，光斑大小需要按形态切换
    material.uniforms.uScatterSize.value =
      shape === 'text' ? BLOOM.textPointScale : BLOOM.heartPointScale;
    material.uniforms.uScatterMode.value = shape === 'text' ? 1 : 0;
    material.uniforms.uScatterColorA.value.copy(
      linearColor(
        shape === 'text' ? BLOOM.textColorBottom : BLOOM.heartColorBottom,
      ),
    );
    material.uniforms.uScatterColorB.value.copy(
      linearColor(
        shape === 'text' ? BLOOM.textColorTop : BLOOM.heartColorTop,
      ),
    );
    // 已散开时切换心形/文字会重新插值到新目标
    moving = true;
    if (isReducedMotion && bloomProgress > 0) {
      applyReducedTargets();
    }
  };

  const setScatterScale = (scale: number): void => {
    const next = Math.min(1.35, Math.max(0.35, scale));
    if (Math.abs(next - scatterScale) < 0.001) return;
    scatterScale = next;
    moving = true;
    if (isReducedMotion && bloomProgress > 0) {
      applyReducedTargets();
    }
  };

  const getScatterExtents = (
    scale: number = scatterScale,
  ): { halfWidth: number; halfHeight: number; centerY: number } => {
    if (scatterShape === 'heart') {
      return {
        halfWidth: 16 * BLOOM.heartScale * scale,
        halfHeight:
          ((HEART_CURVE_MAX_Y - HEART_CURVE_MIN_Y) / 2) *
          BLOOM.heartScale *
          scale,
        centerY:
          (BLOOM.heartOffsetY +
            ((HEART_CURVE_MAX_Y + HEART_CURVE_MIN_Y) / 2) *
              BLOOM.heartScale) *
          scale,
      };
    }
    return {
      halfWidth: (BLOOM.textWidth / 2) * scale,
      halfHeight: (BLOOM.textHeight / 2) * scale,
      centerY: BLOOM.textOffsetY * scale,
    };
  };

  const setBloom = (active: boolean): void => {
    bloomTarget = active ? 1 : 0;
    if (isReducedMotion) {
      applyReducedTargets();
    } else {
      moving = true;
    }
  };

  const perturb = (strength: number): void => {
    for (let i = 0; i < visibleCount; i++) {
      const offset = i * 3;
      const phase = phases[i] * Math.PI * 2;
      const push = strength * (0.45 + phases[i] * 0.55);
      velocities[offset] += Math.cos(phase) * push;
      velocities[offset + 1] += (phases[i] - 0.5) * push * 0.35;
      velocities[offset + 2] += Math.sin(phase) * push;
    }
    moving = true;
  };

  const setProjectionScale = (
    drawingBufferHeight: number,
    fovDeg: number,
  ): void => {
    const fovRad = (fovDeg * Math.PI) / 180;
    material.uniforms.uScale.value =
      drawingBufferHeight / (2 * Math.tan(fovRad / 2));
  };

  const reduceQuality = (factor: number): string => {
    const next = Math.max(600, Math.floor(visibleCount * (1 - factor)));
    if (next >= visibleCount) return `${visibleCount}`;
    visibleCount = next;
    geometry.setDrawRange(0, visibleCount);
    moving = true;
    return `${visibleCount}`;
  };

  const setReducedMotion = (reduced: boolean): void => {
    isReducedMotion = reduced;
    material.uniforms.uBreath.value = reduced
      ? 0
      : PARTICLES.breathAmplitude;
    // 减弱动态效果时同时关掉边缘漂散、整树呼吸与景深
    material.uniforms.uEdgeDrift.value = reduced ? 0 : PARTICLES.edgeDrift;
    material.uniforms.uGlobalBreath.value = reduced
      ? 0
      : PARTICLES.globalBreath;
    material.uniforms.uDofStrength.value = reduced ? 0 : PARTICLES.dofStrength;
    material.uniforms.uHeartPulse.value = reduced ? 0 : BLOOM.heartPulse;
    if (reduced) {
      applyReducedTargets();
      topStar.scale.set(TREE.topStarSize, TREE.topStarSize, 1);
      updateTopStarOpacity();
    } else {
      moving = true;
    }
  };

  const rebuild = (): void => {
    positionAttr.needsUpdate = true;
    geometry.getAttribute('aPhase').needsUpdate = true;
    geometry.getAttribute('aHeight').needsUpdate = true;
    geometry.getAttribute('aKind').needsUpdate = true;
    geometry.getAttribute('aEdge').needsUpdate = true;
    geometry.getAttribute('aBreathFreq').needsUpdate = true;
    material.needsUpdate = true;
    particleSpriteTexture.needsUpdate = true;
    softParticleSpriteTexture.needsUpdate = true;
    topStarTexture.needsUpdate = true;
    topStarMaterial.needsUpdate = true;
    topStarHaloTexture.needsUpdate = true;
    topStarHaloMaterial.needsUpdate = true;
    starRaysTexture.needsUpdate = true;
    starRaysMaterial.needsUpdate = true;
    moving = true;
  };

  const dispose = (): void => {
    geometry.dispose();
    material.dispose();
    particleSpriteTexture.dispose();
    softParticleSpriteTexture.dispose();
    topStarTexture.dispose();
    topStarMaterial.dispose();
    topStarHaloTexture.dispose();
    topStarHaloMaterial.dispose();
    starRaysTexture.dispose();
    starRaysMaterial.dispose();
  };

  return {
    points,
    topStar,
    get visibleCount() {
      return visibleCount;
    },
    update,
    setProjectionScale,
    reduceQuality,
    get scatterShape() {
      return scatterShape;
    },
    setScatterShape,
    setScatterScale,
    getScatterExtents,
    setBloom,
    perturb,
    setReducedMotion,
    rebuild,
    dispose,
  };
}
