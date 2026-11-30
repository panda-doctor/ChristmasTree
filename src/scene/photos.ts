import * as THREE from 'three';
import {
  ALBUM,
  PHOTO,
  PHOTO_LAYOUT,
  TREE,
  type PhotoLayoutItem,
  type TierBudget,
} from '../config';

/**
 * 记忆星树：
 * - 每张照片绑定一颗藏在枝叶间的金色记忆星（Points）
 * - 照片默认完全隐藏，点亮记忆星后只有这一张向镜头前方浮出
 * - 射线检测只针对记忆星 Points，不检测粒子 / 星空 / 照片
 */

export interface PhotoAlbum {
  /** 照片 Sprite 与聚焦环（需要挂到 treeRoot 下） */
  readonly group: THREE.Group;
  /** 记忆星锚点（需要挂到 treeRoot 下） */
  readonly stars: THREE.Points;
  /** 记忆星外圈柔光，同一批锚点，单独一层 */
  readonly starGlow: THREE.Points;
  /** 3D 居中相册组（挂到 scene，不随树旋转） */
  readonly albumGroup: THREE.Group;
  readonly count: number;
  readonly openIndex: number;
  readonly focusedIndex: number;
  readonly galleryOpen: boolean;
  readonly galleryIndex: number;
  /** 心形 / 文字散开时，照片是否在环绕漂浮 */
  readonly orbitActive: boolean;
  /** 环绕插值进度 0~1，主循环用它决定何时反向抵消树体旋转 */
  readonly orbitProgress: number;
  /** 当前在心形/文字中央放大的照片索引，-1 表示没有 */
  readonly orbitFocusIndex: number;
  readonly orbitHighlightIndex: number;
  update(delta: number, camera: THREE.PerspectiveCamera): void;
  setProjectionScale(drawingBufferHeight: number, fovDeg: number): void;
  /** 只对记忆星做一次射线检测，返回照片索引；未命中返回 -1 */
  pick(raycaster: THREE.Raycaster): number;
  /** 点亮一颗记忆星，照片从该处浮出；同一时间只保留一张 */
  reveal(index: number, camera: THREE.PerspectiveCamera): boolean;
  close(): void;
  /** 聚焦下一颗记忆星，供“寻找一束回忆”按钮 / 键盘使用 */
  focusNext(): number;
  setFocused(index: number): void;
  /** 进入居中相册模式；会先收起单张记忆星照片 */
  openGallery(index: number, camera: THREE.PerspectiveCamera): number;
  closeGallery(): void;
  /** 左右挥手翻页：left 为视觉向左（下一张），right 为上一张 */
  nextGallery(direction: 'left' | 'right'): number;
  /** 散开成心形/文字时，让全部照片向外漂浮环绕 */
  enterOrbit(camera: THREE.PerspectiveCamera): void;
  exitOrbit(): void;
  /**
   * 用世界单位直接指定环绕椭圆：主循环根据点阵尺寸与屏幕安全区算出，
   * 保证照片环落在心形 / 文字之外且不会被屏幕边缘裁切。
   */
  setOrbitFrame(
    radiusX: number,
    radiusY: number,
    cardWidth: number,
    centerY: number,
  ): void;
  /** 指尖 NDC 最近照片；没有命中返回 -1 */
  pickOrbit(
    ndc: THREE.Vector2,
    camera: THREE.PerspectiveCamera,
    threshold: number,
  ): number;
  /** 高亮照片：-1 清除 */
  highlightOrbit(index: number): void;
  /**
   * 点击环绕照片：飞到点阵中央放大展示；传 -1 收回。
   * 放大尺寸与垂直中心由主循环按当前心形/文字尺寸算好后传入。
   */
  focusOrbit(index: number): void;
  setOrbitFocusFrame(width: number, centerY: number): void;
  getCaption(index: number): string;
  setReducedMotion(reduced: boolean): void;
  rebuild(): void;
  dispose(): void;
}

interface PhotoCard {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  texture: THREE.CanvasTexture | null;
  canvas: HTMLCanvasElement | null;
  item: PhotoLayoutItem;
  index: number;
  anchor: THREE.Vector3;
  revealPos: THREE.Vector3;
  orbitPos: THREE.Vector3;
  orbitPhase: number;
  amount: number;
  /** 单卡飞入中央的独立进度，保证收回时也能平滑回到环上 */
  focusAmount: number;
  open: boolean;
  tilt: number;
  floatPhase: number;
  loadRequested: boolean;
  alive: boolean;
}

const clamp01 = (value: number): number =>
  value < 0 ? 0 : value > 1 ? 1 : value;

function smoothstep01(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

function linear(hex: string): THREE.Color {
  // ColorManagement 已处理 sRGB -> linear，避免二次转换
  return new THREE.Color(hex);
}

// 复用工作向量，避免每帧分配
const _camLocal = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _world = new THREE.Vector3();
const _ndc = new THREE.Vector3();
const _albumForward = new THREE.Vector3();
const _focusPos = new THREE.Vector3();

function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

/** 缺图时绘制占位卡，避免白屏 */
function drawPlaceholder(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  item: PhotoLayoutItem,
  index: number,
): void {
  const gradient = ctx.createLinearGradient(x, y, x, y + size);
  gradient.addColorStop(0, index % 2 === 0 ? '#0f2f2a' : '#0e2436');
  gradient.addColorStop(1, '#04080d');
  ctx.fillStyle = gradient;
  ctx.fillRect(x, y, size, size);

  ctx.fillStyle = 'rgba(200, 230, 255, 0.35)';
  for (let i = 0; i < 46; i++) {
    const px = x + ((i * 97.13 + index * 31) % 100) * (size / 100);
    const py = y + ((i * 53.71 + index * 17) % 100) * (size / 100);
    const pr = (i % 3) * 0.5 + 0.55;
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fill();
  }

  // 松枝剪影
  const cx = x + size / 2;
  const baseY = y + size * 0.72;
  const unit = size * 0.22;
  ctx.strokeStyle = 'rgba(72, 196, 140, 0.45)';
  ctx.lineCap = 'round';
  for (let layer = 0; layer < 4; layer++) {
    const halfWidth = unit * (1 - layer * 0.16);
    const topY = baseY - unit * (0.55 + layer * 0.42);
    ctx.lineWidth = Math.max(1, size * 0.004);
    ctx.beginPath();
    ctx.moveTo(cx, topY - unit * 0.25);
    ctx.quadraticCurveTo(
      cx - halfWidth * 0.35,
      topY + unit * 0.18,
      cx - halfWidth,
      topY + unit * 0.42,
    );
    ctx.moveTo(cx, topY - unit * 0.25);
    ctx.quadraticCurveTo(
      cx + halfWidth * 0.35,
      topY + unit * 0.18,
      cx + halfWidth,
      topY + unit * 0.42,
    );
    ctx.stroke();
  }

  ctx.fillStyle = 'rgba(255, 214, 140, 0.9)';
  ctx.beginPath();
  ctx.arc(cx, baseY - unit * 0.1, size * 0.018, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(240, 248, 255, 0.82)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `500 ${Math.round(size * 0.045)}px "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`;
  ctx.fillText('照片待放入', cx, y + size * 0.83);
  ctx.fillStyle = 'rgba(200, 220, 240, 0.45)';
  ctx.font = `400 ${Math.round(size * 0.032)}px system-ui, sans-serif`;
  ctx.fillText(
    `public/photos/${item.file}`,
    cx,
    y + size * 0.9,
  );
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  x: number,
  y: number,
  size: number,
): void {
  const iw = image.naturalWidth || image.width;
  const ih = image.naturalHeight || image.height;
  if (iw === 0 || ih === 0) return;

  const scale = Math.max(size / iw, size / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  ctx.drawImage(image, x + (size - dw) / 2, y + (size - dh) / 2, dw, dh);
}

/** 白边 + 照片 + 底部文案，合成拍立得 Canvas */
function createPolaroidCanvas(
  image: HTMLImageElement | null,
  item: PhotoLayoutItem,
  index: number,
  textureSize: number,
): HTMLCanvasElement {
  const width = Math.max(256, Math.round(textureSize));
  const height = Math.round(width * PHOTO.cardAspect);
  const margin = Math.round(width * PHOTO.borderRatio);
  const photoSize = width - margin * 2;
  const captionTop = margin + photoSize;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.clearRect(0, 0, width, height);
  const paper = ctx.createLinearGradient(0, 0, 0, height);
  paper.addColorStop(0, '#f6f0e3');
  paper.addColorStop(1, '#e4dac8');
  ctx.fillStyle = paper;
  roundedRect(ctx, 0, 0, width, height, width * 0.025);
  ctx.fill();

  ctx.save();
  roundedRect(ctx, margin, margin, photoSize, photoSize, width * 0.012);
  ctx.clip();
  if (image) drawCoverImage(ctx, image, margin, margin, photoSize);
  else drawPlaceholder(ctx, margin, margin, photoSize, item, index);
  ctx.restore();

  ctx.save();
  roundedRect(ctx, margin, margin, photoSize, photoSize, width * 0.012);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.12)';
  ctx.lineWidth = Math.max(1, width * 0.002);
  ctx.stroke();
  ctx.restore();

  const caption = item.caption ?? PHOTO.defaultCaption;
  ctx.fillStyle = '#453d33';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `600 ${Math.round(width * 0.042)}px "PingFang SC", "Microsoft YaHei", "Segoe UI", system-ui, sans-serif`;
  ctx.fillText(
    caption,
    width / 2,
    captionTop + (height - captionTop) * 0.58,
    photoSize * 0.9,
  );

  ctx.strokeStyle = 'rgba(190, 145, 78, 0.5)';
  ctx.lineWidth = Math.max(1, width * 0.0016);
  ctx.beginPath();
  ctx.moveTo(width * 0.43, captionTop + (height - captionTop) * 0.28);
  ctx.lineTo(width * 0.57, captionTop + (height - captionTop) * 0.28);
  ctx.stroke();

  return canvas;
}

function createTexture(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 1;
  return texture;
}

/** 照片展开时的暖金柔光 */
function createPhotoGlowTexture(): HTMLCanvasElement {
  const { canvas, ctx } = (() => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    return { canvas: c, ctx: c.getContext('2d') };
  })();
  if (!ctx) return canvas;

  const gradient = ctx.createRadialGradient(128, 128, 20, 128, 128, 126);
  gradient.addColorStop(0, 'rgba(255, 232, 180, 0.5)');
  gradient.addColorStop(0.35, 'rgba(255, 210, 130, 0.26)');
  gradient.addColorStop(0.7, 'rgba(255, 190, 100, 0.08)');
  gradient.addColorStop(1, 'rgba(255, 170, 70, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 256, 256);

  return canvas;
}

/** 金色聚焦环 */
function createFocusTexture(): HTMLCanvasElement {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const cx = size / 2;
  const cy = size / 2;
  const glow = ctx.createRadialGradient(cx, cy, size * 0.22, cx, cy, size * 0.48);
  glow.addColorStop(0, 'rgba(255, 214, 150, 0)');
  glow.addColorStop(0.65, 'rgba(255, 206, 128, 0.22)');
  glow.addColorStop(1, 'rgba(255, 196, 110, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);

  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.37, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255, 226, 170, 0.95)';
  ctx.lineWidth = size * 0.014;
  ctx.shadowColor = 'rgba(255, 200, 110, 0.9)';
  ctx.shadowBlur = size * 0.08;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.44, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255, 210, 140, 0.28)';
  ctx.lineWidth = size * 0.005;
  ctx.stroke();

  return canvas;
}

const STAR_VERTEX = /* glsl */ `
  attribute float aPhase;
  attribute float aIndex;

  uniform float uTime;
  uniform float uSize;
  uniform float uScale;
  uniform float uActiveIndex;
  uniform float uBreath;
  uniform vec3 uColor;
  uniform vec3 uColorActive;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float isActive = 1.0 - step(0.5, abs(aIndex - uActiveIndex));
    float breath = 1.0 - uBreath * 0.5 + uBreath * 0.5 *
      sin(uTime * 1.25 + aPhase * 6.2831853);

    vColor = mix(uColor, uColorActive, isActive);
    vAlpha = (0.72 + 0.18 * breath) * (1.0 + isActive * 0.25);

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = clamp(
      uSize * (1.0 + isActive * 0.6 + (breath - 0.8) * 0.5) * uScale /
        max(-mvPosition.z, 0.001),
      3.0,
      26.0
    );
  }
`;

const STAR_FRAGMENT = /* glsl */ `
  precision mediump float;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d2 = dot(uv, uv);
    if (d2 > 0.25) discard;

    // 亮核 + 较宽的柔光 + 很淡的十字星芒，让记忆星在松枝里更容易被看到
    float core = smoothstep(0.12, 0.0, d2);
    float halo = smoothstep(0.25, 0.01, d2);
    float crossX =
      max(0.0, 1.0 - abs(uv.x) * 16.0) *
      max(0.0, 1.0 - abs(uv.y) * 2.2);
    float crossY =
      max(0.0, 1.0 - abs(uv.y) * 16.0) *
      max(0.0, 1.0 - abs(uv.x) * 2.2);

    float alpha =
      (pow(core, 1.15) * 0.95 + halo * 0.26 + (crossX + crossY) * 0.14) *
      vAlpha;
    gl_FragColor = vec4(vColor, alpha);

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const GLOW_VERTEX = /* glsl */ `
  attribute float aPhase;
  attribute float aIndex;

  uniform float uTime;
  uniform float uSize;
  uniform float uScale;
  uniform float uOpacity;
  uniform float uActiveIndex;

  varying float vAlpha;

  void main() {
    float isActive = 1.0 - step(0.5, abs(aIndex - uActiveIndex));
    float breath = 0.85 + 0.15 * sin(
      uTime * 1.25 + aPhase * 6.2831853
    );

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    gl_PointSize = clamp(
      uSize * (1.0 + isActive * 0.35) * uScale /
        max(-mvPosition.z, 0.001),
      5.0,
      64.0
    );
    vAlpha = uOpacity * breath * (1.0 + isActive * 0.3);
  }
`;

const GLOW_FRAGMENT = /* glsl */ `
  precision mediump float;

  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d2 = dot(uv, uv);
    if (d2 > 0.25) discard;

    float halo = smoothstep(0.25, 0.0, d2);
    gl_FragColor = vec4(1.0, 0.72, 0.28, halo * halo * vAlpha);

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function computeAnchor(item: PhotoLayoutItem, index: number): THREE.Vector3 {
  const isStar = item.position === 'star';
  const heightRatio = isStar
    ? 0.955
    : clamp01(item.position.heightRatio);
  const angle = isStar ? 0.4 : item.position.angle;

  const crownHeight = TREE.topY - TREE.crownBaseY;
  const canopyRadius =
    TREE.radius * Math.pow(1 - heightRatio, 1.08);
  const radius = Math.max(
    PHOTO.minAnchorRadius,
    canopyRadius * PHOTO.anchorRadiusFactor,
  );

  // 稳定的小幅抖动：星点藏在枝叶间，而不是整齐排成圆柱
  const jitterAngle = Math.sin(index * 91.73) * PHOTO.anchorJitter;
  const jitterY = Math.sin(index * 47.21 + 1.7) * PHOTO.anchorJitter;
  const jitterRadius = Math.sin(index * 23.11 + 0.6) * PHOTO.anchorJitter * 0.8;

  const a = angle + jitterAngle;
  const r = Math.max(0.05, radius + jitterRadius);
  const h = clamp01(heightRatio + jitterY * 0.35);

  return new THREE.Vector3(
    Math.cos(a) * r,
    TREE.crownBaseY + h * crownHeight,
    Math.sin(a) * r,
  );
}

/**
 * 圆角矩形环绕环：
 * 椭圆在四角会切进文字的包围盒，导致卡片压在点阵上；
 * 圆角矩形把照片均匀铺在点阵外接框之外，任何角度都不会遮挡。
 */
function createOrbitRing(halfWidth: number, halfHeight: number) {
  const radius = Math.max(
    0.001,
    Math.min(
      halfWidth * 0.5,
      halfHeight * 0.5,
      Math.min(halfWidth, halfHeight) * 0.38,
    ),
  );
  const straightX = Math.max(0, halfWidth - radius);
  const straightY = Math.max(0, halfHeight - radius);
  const arc = (Math.PI * radius) / 2;
  const perimeter = 4 * (straightX + straightY + arc);

  /**
   * 从顶部中点开始顺时针取点。
   * distance 以左上角为 0，内部加 straightX 偏移让 0 正好落在顶部中点。
   */
  const at = (distance: number): { x: number; y: number } => {
    let d = (((distance + straightX) % perimeter) + perimeter) % perimeter;

    if (d <= straightX * 2) return { x: -straightX + d, y: -halfHeight };
    d -= straightX * 2;

    if (d <= arc) {
      const angle = -Math.PI / 2 + d / radius;
      return {
        x: straightX + Math.cos(angle) * radius,
        y: -straightY + Math.sin(angle) * radius,
      };
    }
    d -= arc;

    if (d <= straightY * 2) return { x: halfWidth, y: -straightY + d };
    d -= straightY * 2;

    if (d <= arc) {
      const angle = d / radius;
      return {
        x: straightX + Math.cos(angle) * radius,
        y: straightY + Math.sin(angle) * radius,
      };
    }
    d -= arc;

    if (d <= straightX * 2) return { x: straightX - d, y: halfHeight };
    d -= straightX * 2;

    if (d <= arc) {
      const angle = Math.PI / 2 + d / radius;
      return {
        x: -straightX + Math.cos(angle) * radius,
        y: straightY + Math.sin(angle) * radius,
      };
    }
    d -= arc;

    if (d <= straightY * 2) return { x: -halfWidth, y: straightY - d };
    d -= straightY * 2;

    const angle = Math.PI + d / radius;
    return {
      x: -straightX + Math.cos(angle) * radius,
      y: -straightY + Math.sin(angle) * radius,
    };
  };

  return { perimeter, at };
}

export function createPhotoAlbum(
  budget: TierBudget,
  reducedMotion: boolean,
): PhotoAlbum {
  const group = new THREE.Group();
  group.name = 'photo-album';

  const textureSize = Math.min(
    budget.photoTextureSize,
    PHOTO.textureHardLimit,
  );
  const items = PHOTO_LAYOUT.slice(0, budget.maxPhotos);
  const count = items.length;
  const cards: PhotoCard[] = [];

  let elapsed = 0;
  let openIndex = -1;
  let focusedIndex = -1;
  let isReducedMotion = reducedMotion;
  let disposed = false;

  // ---- 记忆星锚点 ----
  const starPositions = new Float32Array(count * 3);
  const starPhases = new Float32Array(count);
  const starIndices = new Float32Array(count);
  const anchors: THREE.Vector3[] = [];

  for (let i = 0; i < count; i++) {
    const anchor = computeAnchor(items[i], i);
    anchors.push(anchor);
    starPositions[i * 3] = anchor.x;
    starPositions[i * 3 + 1] = anchor.y;
    starPositions[i * 3 + 2] = anchor.z;
    starPhases[i] = Math.random();
    starIndices[i] = i;
  }

  const starGeometry = new THREE.BufferGeometry();
  starGeometry.setAttribute(
    'position',
    new THREE.BufferAttribute(starPositions, 3),
  );
  starGeometry.setAttribute(
    'aPhase',
    new THREE.BufferAttribute(starPhases, 1),
  );
  starGeometry.setAttribute(
    'aIndex',
    new THREE.BufferAttribute(starIndices, 1),
  );

  const starMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSize: { value: PHOTO.starSize },
      uScale: { value: 1000 },
      uActiveIndex: { value: -1 },
      uBreath: { value: PHOTO.starBreath },
      uColor: { value: linear('#ffd166') },
      uColorActive: { value: linear('#fff0b0') },
    },
    vertexShader: STAR_VERTEX,
    fragmentShader: STAR_FRAGMENT,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
  });

  const stars = new THREE.Points(starGeometry, starMaterial);
  stars.frustumCulled = false;
  stars.renderOrder = 4;
  stars.name = 'memory-stars';

  // 同一批锚点的外圈柔光：让“存放照片的星”明显大于普通金色灯点
  const starGlowMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSize: { value: PHOTO.starHaloSize },
      uScale: { value: 1000 },
      uOpacity: { value: PHOTO.starHaloOpacity },
      uActiveIndex: { value: -1 },
    },
    vertexShader: GLOW_VERTEX,
    fragmentShader: GLOW_FRAGMENT,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
  });

  const starGlow = new THREE.Points(starGeometry, starGlowMaterial);
  starGlow.frustumCulled = false;
  starGlow.renderOrder = 3.9;
  starGlow.name = 'memory-star-glow';

  // ---- 聚焦环 ----
  const focusTexture = new THREE.CanvasTexture(createFocusTexture());
  focusTexture.colorSpace = THREE.SRGBColorSpace;
  focusTexture.generateMipmaps = false;
  focusTexture.minFilter = THREE.LinearFilter;
  focusTexture.magFilter = THREE.LinearFilter;

  const focusMaterial = new THREE.SpriteMaterial({
    map: focusTexture,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    opacity: 0,
  });
  const focusRing = new THREE.Sprite(focusMaterial);
  focusRing.scale.set(
    PHOTO.focusRingSize,
    PHOTO.focusRingSize,
    1,
  );
  focusRing.visible = false;
  focusRing.renderOrder = 5;
  focusRing.frustumCulled = false;
  group.add(focusRing);

  // ---- 照片背后的暖金柔光 ----
  const photoGlowTexture = new THREE.CanvasTexture(createPhotoGlowTexture());
  photoGlowTexture.colorSpace = THREE.SRGBColorSpace;
  photoGlowTexture.generateMipmaps = false;
  photoGlowTexture.minFilter = THREE.LinearFilter;
  photoGlowTexture.magFilter = THREE.LinearFilter;

  const photoGlowMaterial = new THREE.SpriteMaterial({
    map: photoGlowTexture,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    opacity: 0,
  });
  const photoGlow = new THREE.Sprite(photoGlowMaterial);
  photoGlow.visible = false;
  photoGlow.renderOrder = 9;
  photoGlow.frustumCulled = false;
  group.add(photoGlow);

  // 环绕照片被指尖指向时的金色高亮环
  const orbitHighlightMaterial = new THREE.SpriteMaterial({
    map: focusTexture,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    opacity: 0,
  });
  const orbitHighlight = new THREE.Sprite(orbitHighlightMaterial);
  orbitHighlight.visible = false;
  orbitHighlight.renderOrder = 11;
  orbitHighlight.frustumCulled = false;
  group.add(orbitHighlight);

  // ---- 照片纹理按需创建：默认完全隐藏，不启动 13 张图的解码 ----
  const MAX_PARALLEL_LOADS = PHOTO.loadConcurrency;
  let activeLoads = 0;
  const loadQueue: Array<() => void> = [];

  const pumpLoads = (): void => {
    while (
      !disposed &&
      activeLoads < MAX_PARALLEL_LOADS &&
      loadQueue.length > 0
    ) {
      const task = loadQueue.shift();
      if (!task) break;
      activeLoads++;
      task();
    }
  };

  const enqueueLoad = (task: () => void): void => {
    loadQueue.push(task);
    pumpLoads();
  };

  const finishCardLoad = (card: PhotoCard): void => {
    activeLoads = Math.max(0, activeLoads - 1);
    if (!card.alive) return;
    pumpLoads();
  };

  const ensureTexture = (card: PhotoCard): void => {
    if (!card.canvas) {
      card.canvas = createPolaroidCanvas(
        null,
        card.item,
        card.index,
        textureSize,
      );
      card.texture = createTexture(card.canvas);
      card.material.map = card.texture;
      card.material.needsUpdate = true;
    }

    if (card.loadRequested) return;
    card.loadRequested = true;

    const url = new URL(
      `photos/${encodeURI(card.item.file)}`,
      document.baseURI,
    ).toString();

    enqueueLoad(() => {
      if (disposed || !card.alive) {
        activeLoads = Math.max(0, activeLoads - 1);
        return;
      }

      const image = new Image();
      image.decoding = 'async';
      image.onload = () => {
        if (!disposed && card.alive) {
          const nextCanvas = createPolaroidCanvas(
            image,
            card.item,
            card.index,
            textureSize,
          );
          card.canvas = nextCanvas;
          const nextTexture = createTexture(nextCanvas);
          card.material.map = nextTexture;
          card.material.needsUpdate = true;
          card.texture?.dispose();
          card.texture = nextTexture;
        }
        finishCardLoad(card);
      };
      image.onerror = () => {
        // 静默失败，保留占位图
        finishCardLoad(card);
      };
      image.src = url;
    });
  };

  // ---- 照片卡片 ----
  for (let i = 0; i < count; i++) {
    const item = items[i];
    const anchor = anchors[i];

    const material = new THREE.SpriteMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      toneMapped: false,
      opacity: 0,
      sizeAttenuation: true,
    });

    const sprite = new THREE.Sprite(material);
    sprite.position.copy(anchor);
    sprite.scale.setScalar(PHOTO.cardWidth * PHOTO.startScale);
    sprite.visible = false;
    sprite.renderOrder = 10;
    sprite.frustumCulled = false;
    group.add(sprite);

    cards.push({
      sprite,
      material,
      texture: null,
      canvas: null,
      item,
      index: i,
      anchor,
      revealPos: anchor.clone(),
      orbitPos: anchor.clone(),
      orbitPhase: i * 1.37,
      amount: 0,
      focusAmount: 0,
      open: false,
      tilt: (Math.random() * 2 - 1) * PHOTO.tiltMax,
      floatPhase: Math.random() * Math.PI * 2,
      loadRequested: false,
      alive: true,
    });
  }

  // ---- 居中 3D 相册 ----
  const albumGroup = new THREE.Group();
  albumGroup.name = 'center-album';
  albumGroup.visible = false;

  let albumOpenTarget = 0;
  let albumAmount = 0;
  let albumIndex = 0;
  let albumFromIndex = 0;
  let albumTransition = 1;

  let orbitTarget = 0;
  let orbitAmount = 0;
  let orbitHighlightIndex = -1;
  let orbitRadiusX = 8.6;
  let orbitRadiusY = 6.6;
  let orbitCenterY = 0;
  let orbitCardWidth = PHOTO.orbitCardWidth;
  /** 点击照片后飞向画面中央的目标：尺寸与垂直位置由主循环给出 */
  let orbitFocusIndex = -1;
  let orbitFocusWidth = 4.2;
  let orbitFocusY = 0;
  /** 放大卡片停在心形前方一点，避免和点阵粒子重叠 */
  const ORBIT_FOCUS_Z = 3.2;

  const albumBackMaterial = new THREE.SpriteMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    toneMapped: false,
    opacity: 0,
  });
  const albumFrontMaterial = new THREE.SpriteMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    toneMapped: false,
    opacity: 0,
  });

  const albumBack = new THREE.Sprite(albumBackMaterial);
  albumBack.renderOrder = 30;
  albumBack.frustumCulled = false;
  albumGroup.add(albumBack);

  const albumFront = new THREE.Sprite(albumFrontMaterial);
  albumFront.renderOrder = 31;
  albumFront.frustumCulled = false;
  albumGroup.add(albumFront);

  const albumGlowMaterial = new THREE.SpriteMaterial({
    map: photoGlowTexture,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    opacity: 0,
  });
  const albumGlow = new THREE.Sprite(albumGlowMaterial);
  albumGlow.renderOrder = 29;
  albumGlow.frustumCulled = false;
  albumGroup.add(albumGlow);

  const preloadAlbumNeighbors = (centerIndex: number): void => {
    if (count === 0) return;
    const radius = Math.max(0, Math.floor(ALBUM.preloadRadius));
    for (let offset = -radius; offset <= radius; offset++) {
      const index = (centerIndex + offset + count) % count;
      ensureTexture(cards[index]);
    }
  };

  const openGallery = (
    index: number,
    _camera: THREE.PerspectiveCamera,
  ): number => {
    if (count === 0) return -1;

    close();
    const next = ((index % count) + count) % count;
    albumIndex = next;
    albumFromIndex = next;
    albumTransition = 1;
    albumOpenTarget = 1;
    albumGroup.visible = true;
    stars.visible = false;
    starGlow.visible = false;
    focusRing.visible = false;
    focusMaterial.opacity = 0;

    ensureTexture(cards[next]);
    preloadAlbumNeighbors(next);

    if (isReducedMotion) {
      albumAmount = 1;
    }
    return next;
  };

  const closeGallery = (): void => {
    albumOpenTarget = 0;
    if (isReducedMotion) {
      albumAmount = 0;
      albumGroup.visible = false;
      stars.visible = true;
      starGlow.visible = true;
    }
  };

  const nextGallery = (direction: 'left' | 'right'): number => {
    if (count === 0) return -1;
    const delta = direction === 'left' ? 1 : -1;
    const next = (albumIndex + delta + count) % count;
    if (next === albumIndex) return albumIndex;

    albumFromIndex = albumIndex;
    albumIndex = next;
    albumTransition = 0;
    ensureTexture(cards[next]);
    preloadAlbumNeighbors(next);
    return next;
  };

  const layoutOrbit = (): void => {
    const total = Math.max(1, cards.length);
    const ring = createOrbitRing(orbitRadiusX, orbitRadiusY);
    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      // 半槽偏移让卡片避开正上/正下，防止压住底部 HUD 和页码
      const point = ring.at(((i + 0.5) / total) * ring.perimeter);
      card.orbitPos.set(
        point.x,
        orbitCenterY + point.y,
        // 轻微前后错落，避免 13 张卡片像贴在同一平面
        Math.sin(i * 1.9) * 0.45,
      );
      card.orbitPhase = i * 1.37;
    }
  };

  const enterOrbit = (_camera: THREE.PerspectiveCamera): void => {
    if (count === 0) return;
    close();
    albumOpenTarget = 0;
    albumAmount = 0;
    albumGroup.visible = false;
    orbitTarget = 1;
    orbitHighlightIndex = -1;
    orbitFocusIndex = -1;
    orbitHighlight.visible = false;
    orbitHighlightMaterial.opacity = 0;
    stars.visible = false;
    starGlow.visible = false;
    focusRing.visible = false;
    focusMaterial.opacity = 0;
    layoutOrbit();
    for (const card of cards) {
      ensureTexture(card);
      card.sprite.visible = true;
      card.focusAmount = 0;
      card.sprite.position.copy(card.anchor);
    }
    if (isReducedMotion) {
      orbitAmount = 1;
    }
  };

  const setOrbitFrame = (
    radiusX: number,
    radiusY: number,
    cardWidth: number,
    centerY: number,
  ): void => {
    const nextX = Math.max(1.2, radiusX);
    const nextY = Math.max(1.2, radiusY);
    const nextWidth = Math.max(0.4, cardWidth);
    if (
      Math.abs(nextX - orbitRadiusX) < 0.01 &&
      Math.abs(nextY - orbitRadiusY) < 0.01 &&
      Math.abs(nextWidth - orbitCardWidth) < 0.001 &&
      Math.abs(centerY - orbitCenterY) < 0.01
    ) {
      return;
    }
    orbitRadiusX = nextX;
    orbitRadiusY = nextY;
    orbitCardWidth = nextWidth;
    orbitCenterY = centerY;
    if (cards.length > 0) layoutOrbit();
  };

  const exitOrbit = (): void => {
    orbitTarget = 0;
    orbitHighlightIndex = -1;
    orbitFocusIndex = -1;
    for (const card of cards) card.focusAmount = 0;
    orbitHighlight.visible = false;
    if (isReducedMotion) {
      orbitAmount = 0;
      for (const card of cards) card.sprite.visible = false;
      stars.visible = true;
      starGlow.visible = true;
    }
  };

  const pickOrbit = (
    ndc: THREE.Vector2,
    camera: THREE.PerspectiveCamera,
    threshold: number,
  ): number => {
    if (orbitAmount <= 0.05 || cards.length === 0) return -1;
    group.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();

    let best = -1;
    let bestDist = threshold * threshold;
    for (const card of cards) {
      // 用当前实际位置（含放大动画），点中央的大图也能命中
      _world.copy(card.sprite.position);
      group.localToWorld(_world);
      _ndc.copy(_world).project(camera);
      if (_ndc.z < -1 || _ndc.z > 1) continue;
      const dx = _ndc.x - ndc.x;
      const dy = _ndc.y - ndc.y;
      const dist = dx * dx + dy * dy;
      if (dist < bestDist) {
        bestDist = dist;
        best = card.index;
      }
    }
    return best;
  };

  const highlightOrbit = (index: number): void => {
    orbitHighlightIndex = index;
    if (index < 0 || index >= cards.length) {
      orbitHighlight.visible = false;
      orbitHighlightMaterial.opacity = 0;
      return;
    }
    orbitHighlight.visible = true;
  };

  const focusOrbit = (index: number): void => {
    const next = index >= 0 && index < cards.length ? index : -1;
    orbitFocusIndex = next;
    if (next < 0) {
      orbitHighlightIndex = -1;
      orbitHighlight.visible = false;
      orbitHighlightMaterial.opacity = 0;
    }
  };

  const setOrbitFocusFrame = (width: number, centerY: number): void => {
    orbitFocusWidth = Math.max(0.6, width);
    orbitFocusY = centerY;
  };

  const setActiveStar = (index: number): void => {
    starMaterial.uniforms.uActiveIndex.value = index;
    starGlowMaterial.uniforms.uActiveIndex.value = index;
  };

  const setFocused = (index: number): void => {
    if (index < 0 || index >= count) {
      focusedIndex = -1;
      focusRing.visible = false;
      focusMaterial.opacity = 0;
      return;
    }
    focusedIndex = index;
    focusRing.position.copy(anchors[index]);
    focusRing.visible = true;
    focusMaterial.opacity = PHOTO.focusRingOpacity;
  };

  const focusNext = (): number => {
    if (count === 0) return -1;
    const next = (focusedIndex + 1) % count;
    setFocused(next);
    return next;
  };

  const reveal = (
    index: number,
    camera: THREE.PerspectiveCamera,
  ): boolean => {
    if (index < 0 || index >= count) return false;

    const card = cards[index];
    ensureTexture(card);

    // 先更新世界矩阵，才能把相机位置换算到树体局部空间
    group.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();
    _camLocal.copy(camera.position);
    group.worldToLocal(_camLocal);

    _dir.copy(_camLocal).sub(card.anchor);
    _dir.y *= 0.72;
    if (_dir.lengthSq() < 0.0001) _dir.set(0, 0.15, 1);
    _dir.normalize();

    card.revealPos
      .copy(card.anchor)
      .addScaledVector(_dir, PHOTO.revealDistance);

    // 避免卡片跑到取景框外太高或太低
    if (card.revealPos.y < TREE.crownBaseY + 0.4) {
      card.revealPos.y = TREE.crownBaseY + 0.4;
    } else if (card.revealPos.y > TREE.topY - 0.1) {
      card.revealPos.y = TREE.topY - 0.1;
    }

    // 投影到屏幕空间，把整张卡限制在安全区域内，
    // 顶部记忆星的照片不会被屏幕上边缘裁掉。
    _world.copy(card.revealPos);
    group.localToWorld(_world);
    _ndc.copy(_world).project(camera);

    const halfHeight = PHOTO.openHeightFraction;
    const halfWidth =
      halfHeight /
      Math.max(0.2, camera.aspect * PHOTO.cardAspect);
    const maxX = Math.max(0.05, 1 - halfWidth - PHOTO.openMarginX);
    const maxY = Math.max(0.05, 1 - halfHeight - PHOTO.openMarginTop);
    const minY = -Math.max(0.05, 1 - halfHeight - PHOTO.openMarginBottom);

    const clampedX = Math.max(-maxX, Math.min(maxX, _ndc.x));
    const clampedY = Math.max(minY, Math.min(maxY, _ndc.y));

    if (clampedX !== _ndc.x || clampedY !== _ndc.y) {
      _ndc.set(clampedX, clampedY, 0.5).unproject(camera);
      _dir.copy(_ndc).sub(camera.position).normalize();
      const distance = camera.position.distanceTo(_world);
      _world.copy(camera.position).addScaledVector(_dir, distance);
      group.worldToLocal(_world);
      card.revealPos.copy(_world);
    }

    for (const other of cards) {
      other.open = other.index === index;
    }
    openIndex = index;
    setActiveStar(index);
    setFocused(index);

    if (isReducedMotion) {
      for (const other of cards) {
        other.amount = other.open ? 1 : 0;
        if (other.open) other.sprite.visible = true;
      }
    }

    return true;
  };

  const close = (): void => {
    openIndex = -1;
    setActiveStar(-1);
    setFocused(-1);
    for (const card of cards) {
      card.open = false;
      if (isReducedMotion) {
        card.amount = 0;
        card.sprite.visible = false;
      }
    }
  };

  const update = (
    delta: number,
    camera: THREE.PerspectiveCamera,
  ): void => {
    const dt = Math.min(Math.max(delta, 0), 0.05);
    elapsed += dt;

    if (!isReducedMotion) {
      starMaterial.uniforms.uTime.value = elapsed;
      starGlowMaterial.uniforms.uTime.value = elapsed;
    }

    // 树体会旋转，换算照片世界位置前更新一次矩阵
    group.updateWorldMatrix(true, false);

    const fovRad = (camera.fov * Math.PI) / 180;
    const tanHalfFov = Math.tan(fovRad / 2);

    // ---- 3D 居中相册 ----
    if (!isReducedMotion) {
      albumAmount +=
        (albumOpenTarget - albumAmount) *
        (1 - Math.exp(-ALBUM.openEase * dt));
      if (albumOpenTarget === 0 && albumAmount < 0.002) albumAmount = 0;
      if (albumOpenTarget === 1 && albumAmount > 0.998) albumAmount = 1;
    } else {
      albumAmount = albumOpenTarget;
    }

    if (albumAmount > 0.001 || albumOpenTarget > 0.5) {
      albumGroup.visible = true;
      camera.getWorldDirection(_albumForward);
      const reveal = smoothstep01(albumAmount);
      albumGroup.position
        .copy(camera.position)
        .addScaledVector(_albumForward, ALBUM.distance);
      // 从下方轻轻上浮并摆正，让每张树前照片都有完整的展示过程
      albumGroup.position.y -= (1 - reveal) * ALBUM.revealSlide;
      albumGroup.rotation.z = (1 - reveal) * ALBUM.revealTilt;

      const baseHeight =
        2 * ALBUM.distance * tanHalfFov * ALBUM.heightFraction;
      // 极窄竖屏时按宽度反推上限，避免卡片左右被裁切
      const widthLimitHeight =
        2 *
        ALBUM.distance *
        tanHalfFov *
        Math.max(0.2, camera.aspect) *
        0.9 *
        PHOTO.cardAspect;
      const height = Math.min(baseHeight, widthLimitHeight);
      const width = height / PHOTO.cardAspect;
      const scale = 0.86 + 0.14 * reveal;

      albumFront.scale.set(width * scale, height * scale, 1);
      albumBack.scale.set(width * scale, height * scale, 1);
      albumGlow.scale.set(
        width * ALBUM.glowScale * scale,
        height * ALBUM.glowScale * scale,
        1,
      );

      if (!isReducedMotion && albumTransition < 1) {
        albumTransition +=
          (1 - albumTransition) *
          (1 - Math.exp(-ALBUM.pageEase * dt));
        if (albumTransition > 0.998) albumTransition = 1;
      } else if (isReducedMotion) {
        albumTransition = 1;
      }

      const frontCard = cards[albumIndex];
      const backCard = cards[albumFromIndex];
      if (frontCard?.texture && albumFrontMaterial.map !== frontCard.texture) {
        albumFrontMaterial.map = frontCard.texture;
        albumFrontMaterial.needsUpdate = true;
      }
      if (backCard?.texture && albumBackMaterial.map !== backCard.texture) {
        albumBackMaterial.map = backCard.texture;
        albumBackMaterial.needsUpdate = true;
      }

      const pageFade = smoothstep01(albumTransition);
      albumFrontMaterial.opacity =
        albumAmount * (albumTransition >= 1 ? 1 : pageFade);
      albumBackMaterial.opacity =
        albumFromIndex === albumIndex
          ? 0
          : albumAmount * (1 - pageFade);
      albumGlowMaterial.opacity = albumAmount * ALBUM.glowOpacity;

      stars.visible = false;
      starGlow.visible = false;
    } else {
      albumGroup.visible = false;
      albumFrontMaterial.opacity = 0;
      albumBackMaterial.opacity = 0;
      albumGlowMaterial.opacity = 0;
      stars.visible = true;
      starGlow.visible = true;
    }

    if (!isReducedMotion) {
      orbitAmount +=
        (orbitTarget - orbitAmount) * (1 - Math.exp(-PHOTO.openEase * dt));
      if (orbitTarget === 0 && orbitAmount < 0.002) orbitAmount = 0;
      if (orbitTarget === 1 && orbitAmount > 0.998) orbitAmount = 1;
    } else {
      orbitAmount = orbitTarget;
    }

    let glowCard: PhotoCard | null = null;
    let glowAmount = 0;
    const orbitVisible = orbitAmount > 0.001;

    if (orbitVisible) {
      // 心形 / 文字散开时：照片向外漂浮环绕，轻微旋转与上下浮动
      stars.visible = false;
      starGlow.visible = false;
      focusRing.visible = false;
      focusMaterial.opacity = 0;
      albumGroup.visible = false;
      const ease = smoothstep01(orbitAmount);

      // 每张卡独立插值：展示时从环上飞到中央，收回时沿原路滑回
      _focusPos.set(0, orbitFocusY, ORBIT_FOCUS_Z);
      const focusCard =
        orbitFocusIndex >= 0 ? cards[orbitFocusIndex] : null;
      const focusEase = focusCard
        ? smoothstep01(focusCard.focusAmount)
        : 0;

      for (const card of cards) {
        ensureTexture(card);
        card.sprite.visible = true;
        const isFocus = card.index === orbitFocusIndex;
        const focusTarget = isFocus ? 1 : 0;
        if (isReducedMotion) {
          card.focusAmount = focusTarget;
        } else {
          // 返环比入场略慢，让“照片回到原位”的过程看得清
          const focusRate = focusTarget > 0 ? 9 : 6;
          card.focusAmount +=
            (focusTarget - card.focusAmount) * (1 - Math.exp(-focusRate * dt));
          if (focusTarget === 0 && card.focusAmount < 0.002) {
            card.focusAmount = 0;
          }
          if (focusTarget === 1 && card.focusAmount > 0.998) {
            card.focusAmount = 1;
          }
        }
        const focusWeight = smoothstep01(card.focusAmount);

        card.sprite.position.lerpVectors(
          card.anchor,
          card.orbitPos,
          ease,
        );
        // 散开状态固定正向：照片不再上下漂浮
        if (focusWeight > 0.0001) {
          card.sprite.position.lerp(_focusPos, focusWeight);
        }

        const depth =
          Math.max(-1, Math.min(1, card.orbitPos.z / 1.6)) * 0.5 + 0.5;
        const width = orbitCardWidth * (0.88 + 0.12 * ease);
        const focusWidth =
          focusWeight > 0.0001
            ? width + (orbitFocusWidth - width) * focusWeight
            : width * (1 - 0.06 * focusEase);
        card.sprite.scale.set(
          focusWidth,
          focusWidth * PHOTO.cardAspect,
          1,
        );

        const baseOpacity = PHOTO.orbitOpacity * (0.6 + 0.4 * depth);
        const opacity =
          focusWeight > 0.0001
            ? baseOpacity + (1 - baseOpacity) * focusWeight
            : baseOpacity * (1 - 0.58 * focusEase);
        card.material.opacity = orbitAmount * opacity;

        // 固定正向：环绕卡片和中央大图都不再倾斜/自转
        card.material.rotation = 0;
        // 放大 / 返回中的卡片盖在点阵粒子之上
        card.sprite.renderOrder = focusWeight > 0.001 ? 12 : 1;

        if (focusWeight > glowAmount) {
          glowCard = card;
          glowAmount = focusWeight;
        }
      }

      const highlighted =
        orbitFocusIndex < 0 && orbitHighlightIndex >= 0
          ? cards[orbitHighlightIndex]
          : null;
      if (highlighted) {
        orbitHighlight.visible = true;
        orbitHighlight.position.copy(highlighted.sprite.position);
        orbitHighlight.scale.set(
          highlighted.sprite.scale.x * 1.35,
          highlighted.sprite.scale.y * 1.22,
          1,
        );
        orbitHighlightMaterial.opacity =
          orbitAmount * (0.62 + 0.14 * Math.sin(elapsed * 2.2));
      } else {
        orbitHighlight.visible = false;
        orbitHighlightMaterial.opacity = 0;
      }
    } else {
      orbitHighlight.visible = false;
      orbitHighlightMaterial.opacity = 0;
      for (const card of cards) {
      // 不环绕时照片回到粒子前方，保证浮出的记忆星照片不会被树体盖住
      if (card.sprite.renderOrder !== 10) card.sprite.renderOrder = 10;
      const target = card.open ? 1 : 0;
      if (isReducedMotion) {
        card.amount = target;
      } else {
        const rate = target > card.amount ? PHOTO.openEase : PHOTO.closeEase;
        card.amount += (target - card.amount) * (1 - Math.exp(-rate * dt));
        if (target === 0 && card.amount < 0.004) card.amount = 0;
        if (target === 1 && card.amount > 0.996) card.amount = 1;
      }

      if (card.amount <= 0.001) {
        if (card.sprite.visible) card.sprite.visible = false;
        continue;
      }

      const ease = smoothstep01(card.amount);
      card.sprite.visible = true;
      card.material.opacity = ease;
      card.sprite.position.lerpVectors(
        card.anchor,
        card.revealPos,
        ease,
      );

      // 换算到世界空间求相机距离，再按屏幕高度比例决定卡片尺寸
      _world.copy(card.sprite.position);
      group.localToWorld(_world);
      const dist = Math.max(1, camera.position.distanceTo(_world));
      const openHeight =
        2 * dist * tanHalfFov * PHOTO.openHeightFraction;
      const openWidth = openHeight / PHOTO.cardAspect;
      const width =
        openWidth *
        (PHOTO.startScale + (1 - PHOTO.startScale) * ease);

      card.sprite.scale.set(width, width * PHOTO.cardAspect, 1);
      card.material.rotation =
        card.tilt +
        Math.sin(elapsed * 0.35 + card.floatPhase) * 0.008;

      if (card.amount > glowAmount) {
        glowAmount = card.amount;
        glowCard = card;
      }
      }
    }

    // 照片背后的暖金柔光
    if (glowCard && glowAmount > 0.01) {
      photoGlow.visible = true;
      photoGlow.position.copy(glowCard.sprite.position);
      photoGlow.scale.set(
        glowCard.sprite.scale.x * 1.7,
        glowCard.sprite.scale.y * 1.55,
        1,
      );
      photoGlowMaterial.opacity = smoothstep01(glowAmount) * 0.32;
    } else if (photoGlow.visible) {
      photoGlow.visible = false;
      photoGlowMaterial.opacity = 0;
    }

    // 聚焦环轻微呼吸
    if (focusedIndex >= 0 && focusRing.visible) {
      if (isReducedMotion) {
        focusRing.scale.set(
          PHOTO.focusRingSize,
          PHOTO.focusRingSize,
          1,
        );
        focusMaterial.opacity = PHOTO.focusRingOpacity;
      } else {
        const pulse = 1 + Math.sin(elapsed * 1.8) * 0.07;
        const size = PHOTO.focusRingSize * pulse;
        focusRing.scale.set(size, size, 1);
        focusMaterial.opacity =
          PHOTO.focusRingOpacity * (0.82 + 0.18 * Math.sin(elapsed * 1.8));
      }
    }
  };

  const pick = (raycaster: THREE.Raycaster): number => {
    if (count === 0) return -1;
    stars.updateWorldMatrix(true, false);
    const hits = raycaster.intersectObject(stars, false);
    if (hits.length === 0) return -1;
    const hitIndex = hits[0].index;
    return typeof hitIndex === 'number' ? hitIndex : -1;
  };

  const setProjectionScale = (
    drawingBufferHeight: number,
    fovDeg: number,
  ): void => {
    const fovRad = (fovDeg * Math.PI) / 180;
    const scale = drawingBufferHeight / (2 * Math.tan(fovRad / 2));
    starMaterial.uniforms.uScale.value = scale;
    starGlowMaterial.uniforms.uScale.value = scale;
  };

  const setReducedMotion = (reduced: boolean): void => {
    isReducedMotion = reduced;
    if (reduced) {
      orbitAmount = orbitTarget;
      if (orbitTarget > 0.5) {
        stars.visible = false;
        starGlow.visible = false;
      }
      albumAmount = albumOpenTarget;
      albumTransition = 1;
      if (albumOpenTarget > 0.5) {
        albumGroup.visible = true;
        stars.visible = false;
        starGlow.visible = false;
      } else {
        albumGroup.visible = false;
        stars.visible = true;
        starGlow.visible = true;
      }
      for (const card of cards) {
        card.amount = card.open ? 1 : 0;
        card.sprite.visible = card.open;
      }
      focusRing.visible = focusedIndex >= 0;
    }
  };

  const rebuild = (): void => {
    starMaterial.needsUpdate = true;
    starGlowMaterial.needsUpdate = true;
    focusTexture.needsUpdate = true;
    focusMaterial.needsUpdate = true;
    photoGlowTexture.needsUpdate = true;
    photoGlowMaterial.needsUpdate = true;
    albumFrontMaterial.needsUpdate = true;
    albumBackMaterial.needsUpdate = true;
    albumGlowMaterial.needsUpdate = true;
    orbitHighlightMaterial.needsUpdate = true;

    for (const card of cards) {
      if (!card.canvas) continue;
      const nextTexture = createTexture(card.canvas);
      card.material.map = nextTexture;
      card.material.needsUpdate = true;
      // 上下文丢失后旧纹理的 GPU 资源已被回收，不再 dispose
      card.texture = nextTexture;
    }
  };

  const dispose = (): void => {
    disposed = true;
    loadQueue.length = 0;
    activeLoads = 0;

    for (const card of cards) {
      card.alive = false;
      card.texture?.dispose();
      card.material.dispose();
      group.remove(card.sprite);
    }
    cards.length = 0;

    group.remove(focusRing);
    focusTexture.dispose();
    focusMaterial.dispose();

    group.remove(photoGlow);
    photoGlowTexture.dispose();
    photoGlowMaterial.dispose();

    albumGroup.removeFromParent();
    albumFrontMaterial.dispose();
    albumBackMaterial.dispose();
    albumGlowMaterial.dispose();

    group.remove(orbitHighlight);
    orbitHighlightMaterial.dispose();

    stars.removeFromParent();
    starGlow.removeFromParent();
    starGeometry.dispose();
    starMaterial.dispose();
    starGlowMaterial.dispose();
  };

  return {
    group,
    stars,
    starGlow,
    albumGroup,
    count,
    get openIndex() {
      return openIndex;
    },
    get focusedIndex() {
      return focusedIndex;
    },
    get galleryOpen() {
      return albumOpenTarget > 0.5;
    },
    get galleryIndex() {
      return albumIndex;
    },
    get orbitActive() {
      return orbitTarget > 0.5;
    },
    get orbitProgress() {
      return orbitAmount;
    },
    get orbitHighlightIndex() {
      return orbitHighlightIndex;
    },
    get orbitFocusIndex() {
      return orbitFocusIndex;
    },
    update,
    setProjectionScale,
    pick,
    reveal,
    close,
    focusNext,
    setFocused,
    openGallery,
    closeGallery,
    nextGallery,
    enterOrbit,
    exitOrbit,
    setOrbitFrame,
    pickOrbit,
    highlightOrbit,
    focusOrbit,
    setOrbitFocusFrame,
    getCaption(index: number): string {
      return items[index]?.caption ?? PHOTO.defaultCaption;
    },
    setReducedMotion,
    rebuild,
    dispose,
  };
}
