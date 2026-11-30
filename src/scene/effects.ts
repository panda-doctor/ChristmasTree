import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import {
  ATMOSPHERE,
  EFFECTS,
  SCENE,
  STARFIELD,
  TREE,
  type TierBudget,
} from '../config';

export interface SceneEffects {
  /** 每帧更新星空 / 光斑 / 雪花时间；scatterBlend 控制散开时树后暗层淡出 */
  update(elapsed: number, scatterBlend?: number): void;
  render(delta: number): void;
  setSize(cssWidth: number, cssHeight: number): void;
  setBloomEnabled(enabled: boolean): void;
  setReducedMotion(reduced: boolean): void;
  readonly bloomActive: boolean;
  rebuild(): void;
  dispose(): void;
}

const SKY_VERTEX = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const SKY_FRAGMENT = /* glsl */ `
  precision mediump float;
  uniform vec3 uTop;
  uniform vec3 uBottom;
  varying vec3 vDir;

  void main() {
    float h = normalize(vDir).y * 0.5 + 0.5;
    float t = smoothstep(0.02, 1.0, h);
    vec3 color = mix(uBottom, uTop, t);
    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const STAR_VERTEX = /* glsl */ `
  attribute float aPhase;
  attribute float aBright;

  uniform float uTime;
  uniform float uScale;
  uniform float uSize;
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uTwinkle;
  uniform float uLayerPhase;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float wave = 0.5 + 0.5 * sin(
      uTime * 0.75 + aPhase * 6.2831853 + uLayerPhase
    );
    float twinkle = 0.7 + uTwinkle * wave;

    vColor = uColor;
    vAlpha = uOpacity * aBright * twinkle;

    gl_PointSize = clamp(
      uSize * (0.65 + aBright * 0.7) * uScale / max(-mvPosition.z, 0.001),
      1.0,
      6.0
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

    // 中心亮核 + 十字星芒，让背景粒子更像星星而不是灰尘
    float core = smoothstep(0.22, 0.0, d2);
    float crossX =
      max(0.0, 1.0 - abs(uv.x) * 18.0) *
      max(0.0, 1.0 - abs(uv.y) * 2.4);
    float crossY =
      max(0.0, 1.0 - abs(uv.y) * 18.0) *
      max(0.0, 1.0 - abs(uv.x) * 2.4);
    float alpha = (core + (crossX + crossY) * 0.32) * vAlpha;

    gl_FragColor = vec4(vColor, alpha);

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const BOKEH_VERTEX = /* glsl */ `
  attribute float aPhase;
  attribute float aSize;
  attribute vec3 aColor;

  uniform float uTime;
  uniform float uScale;
  uniform float uSize;
  uniform float uOpacity;
  uniform float uMaxSize;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec3 p = position;
    p.x += sin(uTime * 0.16 + aPhase * 6.2831853) * 0.75;
    p.y += cos(uTime * 0.12 + aPhase * 4.0) * 0.5;

    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float pulse = 0.72 + 0.28 * sin(uTime * 0.8 + aPhase * 6.2831853);
    vColor = aColor;
    vAlpha = uOpacity * pulse;

    gl_PointSize = clamp(
      uSize * aSize * uScale / max(-mvPosition.z, 0.001),
      2.0,
      uMaxSize
    );
  }
`;

const BOKEH_FRAGMENT = /* glsl */ `
  precision mediump float;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d2 = dot(uv, uv);
    if (d2 > 0.25) discard;

    float core = smoothstep(0.25, 0.0, d2);
    float alpha = (core * 0.65 + smoothstep(0.25, 0.19, d2) * 0.35) * vAlpha * 0.8;
    gl_FragColor = vec4(vColor, alpha);

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const SNOW_VERTEX = /* glsl */ `
  attribute float aSpeed;
  attribute float aPhase;
  attribute float aSize;

  uniform float uTime;
  uniform float uScale;
  uniform float uSize;
  uniform float uFall;

  varying float vAlpha;

  void main() {
    vec3 p = position;
    float fall = uTime * aSpeed * uFall;
    p.y = mod(position.y - fall + 9.0, 18.0) - 9.0;
    p.x += sin(uTime * 0.34 + aPhase * 6.2831853) * 0.8;
    p.z += cos(uTime * 0.28 + aPhase * 4.0) * 0.55;

    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    vAlpha = 0.34 + 0.26 * (0.5 + 0.5 * sin(uTime * 1.1 + aPhase * 6.2831853));
    gl_PointSize = clamp(
      uSize * aSize * uScale / max(-mvPosition.z, 0.001),
      6.0,
      42.0
    );
  }
`;

const SNOW_FRAGMENT = /* glsl */ `
  precision mediump float;

  uniform sampler2D uMap;
  varying float vAlpha;

  void main() {
    vec4 tex = texture2D(uMap, gl_PointCoord);
    gl_FragColor = vec4(vec3(0.88, 0.96, 1.0), tex.a * vAlpha);

    #include <colorspace_fragment>
  }
`;

function linear(hex: string): THREE.Color {
  // ColorManagement 已处理 sRGB -> linear
  return new THREE.Color(hex);
}

function rgba(hex: string, alpha: number): string {
  const value = parseInt(hex.slice(1), 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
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

/** 星云：多层柔和径向色斑 + 斜向银河带 */
function createNebulaTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) return textureFromCanvas(canvas);

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = 'lighter';

  for (let i = 0; i < 18; i++) {
    const x = Math.random() * 1024;
    const y = Math.random() * 512;
    const radius = 70 + Math.random() * 230;
    const color =
      ATMOSPHERE.nebulaColors[
        Math.floor(Math.random() * ATMOSPHERE.nebulaColors.length)
      ];
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    const alpha = 0.024 + Math.random() * 0.05;
    gradient.addColorStop(0, rgba(color, alpha));
    gradient.addColorStop(0.45, rgba(color, alpha * 0.45));
    gradient.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = gradient;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  // 斜向银河带
  ctx.save();
  ctx.translate(512, 256);
  ctx.rotate(-0.3);
  const band = ctx.createLinearGradient(0, -190, 0, 190);
  band.addColorStop(0, 'rgba(90, 20, 80, 0)');
  band.addColorStop(0.4, 'rgba(200, 70, 120, 0.055)');
  band.addColorStop(0.55, 'rgba(255, 160, 175, 0.08)');
  band.addColorStop(0.7, 'rgba(150, 90, 255, 0.05)');
  band.addColorStop(1, 'rgba(45, 10, 60, 0)');
  ctx.fillStyle = band;
  ctx.fillRect(-720, -190, 1440, 380);
  ctx.restore();

  // 让星云纹理四边自然淡出，避免 Sprite 出现硬边矩形
  ctx.globalCompositeOperation = 'destination-in';
  const fadeX = ctx.createLinearGradient(0, 0, canvas.width, 0);
  fadeX.addColorStop(0, 'rgba(255, 255, 255, 0)');
  fadeX.addColorStop(0.12, 'rgba(255, 255, 255, 1)');
  fadeX.addColorStop(0.88, 'rgba(255, 255, 255, 1)');
  fadeX.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = fadeX;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const fadeY = ctx.createLinearGradient(0, 0, 0, canvas.height);
  fadeY.addColorStop(0, 'rgba(255, 255, 255, 0)');
  fadeY.addColorStop(0.16, 'rgba(255, 255, 255, 1)');
  fadeY.addColorStop(0.84, 'rgba(255, 255, 255, 1)');
  fadeY.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = fadeY;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.globalCompositeOperation = 'source-over';

  return textureFromCanvas(canvas);
}

/** 树体背后的柔光 */
function createHaloTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = createCanvas(256);
  if (!ctx) return textureFromCanvas(canvas);

  const gradient = ctx.createRadialGradient(128, 128, 8, 128, 128, 126);
  gradient.addColorStop(0, rgba(ATMOSPHERE.haloColor, 0.55));
  gradient.addColorStop(0.32, rgba(ATMOSPHERE.haloColor, 0.28));
  gradient.addColorStop(0.68, rgba(ATMOSPHERE.haloColor, 0.07));
  gradient.addColorStop(1, rgba(ATMOSPHERE.haloColor, 0));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 256, 256);

  return textureFromCanvas(canvas);
}

/** 树体背后的暗色对比层 */
function createContrastTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = createCanvas(256);
  if (!ctx) return textureFromCanvas(canvas);

  const gradient = ctx.createRadialGradient(128, 128, 18, 128, 128, 126);
  gradient.addColorStop(0, 'rgba(3, 4, 12, 0.88)');
  gradient.addColorStop(0.45, 'rgba(3, 4, 12, 0.58)');
  gradient.addColorStop(0.75, 'rgba(3, 4, 12, 0.2)');
  gradient.addColorStop(1, 'rgba(3, 4, 12, 0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 256, 256);

  return textureFromCanvas(canvas);
}

/** 地面光环与细碎涟漪 */
function createGroundTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = createCanvas(512);
  if (!ctx) return textureFromCanvas(canvas);

  const glow = ctx.createRadialGradient(256, 256, 10, 256, 256, 252);
  glow.addColorStop(0, 'rgba(255, 232, 216, 0.36)');
  glow.addColorStop(0.28, 'rgba(255, 160, 180, 0.18)');
  glow.addColorStop(0.62, 'rgba(190, 90, 255, 0.06)');
  glow.addColorStop(1, 'rgba(35, 8, 50, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 512, 512);

  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 9; i++) {
    const radius = 45 + i * 23;
    ctx.beginPath();
    ctx.ellipse(
      256,
      256,
      radius,
      radius * 0.62,
      0.22,
      0,
      Math.PI * 2,
    );
    ctx.strokeStyle =
      i % 2 === 0
        ? 'rgba(255, 214, 190, 0.14)'
        : 'rgba(255, 150, 190, 0.07)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  // 几段玫瑰金涟漪
  for (let i = 0; i < 5; i++) {
    ctx.beginPath();
    ctx.ellipse(
      256,
      256,
      90 + i * 28,
      55 + i * 17,
      0.35 + i * 0.04,
      Math.PI * (0.1 + i * 0.08),
      Math.PI * (1.15 + i * 0.1),
    );
    ctx.strokeStyle = 'rgba(255, 196, 186, 0.12)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  return textureFromCanvas(canvas);
}

/** 少数大颗十字星芒，增加星空的层次 */
function createSparkleTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = createCanvas(128);
  if (!ctx) return textureFromCanvas(canvas);

  const glow = ctx.createRadialGradient(64, 64, 0, 64, 64, 62);
  glow.addColorStop(0, 'rgba(255, 255, 255, 0.65)');
  glow.addColorStop(0.3, 'rgba(255, 240, 210, 0.18)');
  glow.addColorStop(1, 'rgba(255, 240, 210, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 128, 128);

  ctx.translate(64, 64);
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI) / 4);
    const length = i % 2 === 0 ? 62 : 34;
    const ray = ctx.createLinearGradient(0, 0, 0, -length);
    ray.addColorStop(0, 'rgba(255, 255, 255, 0.9)');
    ray.addColorStop(0.45, 'rgba(255, 245, 220, 0.35)');
    ray.addColorStop(1, 'rgba(255, 240, 210, 0)');
    ctx.fillStyle = ray;
    ctx.beginPath();
    ctx.moveTo(-1.4, 0);
    ctx.lineTo(0, -length);
    ctx.lineTo(1.4, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  return textureFromCanvas(canvas);
}

/** 六角雪花贴图 */
function createSnowflakeTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = createCanvas(64);
  if (!ctx) return textureFromCanvas(canvas);

  // 先铺一层柔和冷光，让雪花在暗背景里像发光晶体
  const glow = ctx.createRadialGradient(32, 32, 0, 32, 32, 31);
  glow.addColorStop(0, 'rgba(255, 246, 238, 0.62)');
  glow.addColorStop(0.45, 'rgba(255, 194, 210, 0.18)');
  glow.addColorStop(1, 'rgba(255, 170, 200, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 64, 64);

  ctx.translate(32, 32);
  ctx.strokeStyle = 'rgba(255, 246, 238, 0.95)';
  ctx.lineWidth = 2.2;
  ctx.lineCap = 'round';
  ctx.shadowColor = 'rgba(255, 196, 214, 0.95)';
  ctx.shadowBlur = 5;

  for (let i = 0; i < 6; i++) {
    ctx.save();
    ctx.rotate((i / 6) * Math.PI * 2);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, -24);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, -14);
    ctx.lineTo(-6, -20);
    ctx.moveTo(0, -14);
    ctx.lineTo(6, -20);
    ctx.moveTo(0, -20);
    ctx.lineTo(-4, -24);
    ctx.moveTo(0, -20);
    ctx.lineTo(4, -24);
    ctx.stroke();
    ctx.restore();
  }

  return textureFromCanvas(canvas);
}

export function createSceneEffects(
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  renderer: THREE.WebGLRenderer,
  budget: TierBudget,
  reducedMotion: boolean,
): SceneEffects {
  const textureList: THREE.Texture[] = [];
  const materialList: THREE.Material[] = [];
  const geometryList: THREE.BufferGeometry[] = [];
  const objectList: THREE.Object3D[] = [];

  // ---- 深空渐变背景 ----
  const skyGeometry = new THREE.SphereGeometry(SCENE.skyRadius, 24, 16);
  const skyMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uTop: { value: linear(SCENE.gradientTop) },
      uBottom: { value: linear(SCENE.gradientBottom) },
    },
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    toneMapped: false,
  });
  const sky = new THREE.Mesh(skyGeometry, skyMaterial);
  sky.renderOrder = -30;
  sky.frustumCulled = false;
  scene.add(sky);
  geometryList.push(skyGeometry);
  materialList.push(skyMaterial);

  // ---- 三层星空：固定在场景中，不跟随树体旋转 ----
  const starfield = new THREE.Group();
  starfield.name = 'starfield';
  const starMaterials: THREE.ShaderMaterial[] = [];

  STARFIELD.layers.forEach((layer, layerIndex) => {
    const layerCount = Math.max(
      20,
      Math.round(budget.starCount * layer.ratio),
    );
    const positions = new Float32Array(layerCount * 3);
    const phases = new Float32Array(layerCount);
    const brights = new Float32Array(layerCount);

    for (let i = 0; i < layerCount; i++) {
      const offset = i * 3;
      const theta = Math.random() * Math.PI * 2;
      const cosPhi = Math.random() * 2 - 1;
      const sinPhi = Math.sqrt(1 - cosPhi * cosPhi);
      const radius = layer.radius * (1 - layer.shell * Math.random());

      positions[offset] = radius * sinPhi * Math.cos(theta);
      positions[offset + 1] = radius * cosPhi;
      positions[offset + 2] = radius * sinPhi * Math.sin(theta);
      phases[i] = Math.random();
      brights[i] = 0.5 + Math.random() * 0.5;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geometry.setAttribute('aBright', new THREE.BufferAttribute(brights, 1));

    const material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uScale: { value: 1000 },
        uSize: { value: layer.size },
        uColor: { value: linear(layer.color) },
        uOpacity: { value: layer.opacity },
        uTwinkle: { value: layer.twinkle },
        uLayerPhase: { value: layerIndex * 1.7 },
      },
      vertexShader: STAR_VERTEX,
      fragmentShader: STAR_FRAGMENT,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
    });

    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    points.renderOrder = -20 + layerIndex;
    starfield.add(points);
    starMaterials.push(material);
    geometryList.push(geometry);
    materialList.push(material);
  });
  // 少量大颗十字星，固定在同一星空组里
  const sparkleTexture = createSparkleTexture();
  textureList.push(sparkleTexture);
  const sparkleColors = [0xffffff, 0xffb6d2, 0xffd8b8, 0xffe8ca];
  for (let i = 0; i < 30; i++) {
    const material = new THREE.SpriteMaterial({
      map: sparkleTexture,
      transparent: true,
      opacity: 0.6 + Math.random() * 0.3,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      color: sparkleColors[i % sparkleColors.length],
    });
    const sprite = new THREE.Sprite(material);
    const theta = Math.random() * Math.PI * 2;
    const cosPhi = Math.random() * 2 - 1;
    const sinPhi = Math.sqrt(1 - cosPhi * cosPhi);
    const radius = 48 + Math.random() * 52;
    sprite.position.set(
      radius * sinPhi * Math.cos(theta),
      radius * cosPhi,
      radius * sinPhi * Math.sin(theta),
    );
    const scale = 1.5 + Math.random() * 2.4;
    sprite.scale.set(scale, scale, 1);
    sprite.renderOrder = -19;
    sprite.frustumCulled = false;
    starfield.add(sprite);
    materialList.push(material);
  }

  scene.add(starfield);
  objectList.push(starfield);

  // ---- 星云 ----
  const nebulaTextureA = createNebulaTexture();
  const nebulaTextureB = createNebulaTexture();
  const nebulaTextureC = createNebulaTexture();
  textureList.push(nebulaTextureA, nebulaTextureB, nebulaTextureC);

  const nebulaMaterialA = new THREE.SpriteMaterial({
    map: nebulaTextureA,
    transparent: true,
    opacity: ATMOSPHERE.nebulaOpacity,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    color: 0xff9ad8,
  });
  const nebulaA = new THREE.Sprite(nebulaMaterialA);
  nebulaA.position.set(0, 5, -58);
  nebulaA.scale.set(108, 64, 1);
  nebulaA.renderOrder = -25;
  nebulaA.frustumCulled = false;
  scene.add(nebulaA);

  const nebulaMaterialB = new THREE.SpriteMaterial({
    map: nebulaTextureB,
    transparent: true,
    opacity: ATMOSPHERE.nebulaOpacity * 0.62,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    color: 0xc9a6ff,
  });
  const nebulaB = new THREE.Sprite(nebulaMaterialB);
  nebulaB.position.set(-24, -3, -42);
  nebulaB.scale.set(72, 46, 1);
  nebulaB.renderOrder = -24;
  nebulaB.frustumCulled = false;
  scene.add(nebulaB);

  const nebulaMaterialC = new THREE.SpriteMaterial({
    map: nebulaTextureC,
    transparent: true,
    opacity: ATMOSPHERE.nebulaOpacity * 0.8,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
    color: 0xff9ad8,
  });
  const nebulaC = new THREE.Sprite(nebulaMaterialC);
  nebulaC.position.set(31, 7, -52);
  nebulaC.scale.set(64, 42, 1);
  nebulaC.renderOrder = -23;
  nebulaC.frustumCulled = false;
  scene.add(nebulaC);

  objectList.push(nebulaA, nebulaB, nebulaC);
  materialList.push(nebulaMaterialA, nebulaMaterialB, nebulaMaterialC);

  // ---- 树体柔光 ----
  const haloTexture = createHaloTexture();
  const haloMaterial = new THREE.SpriteMaterial({
    map: haloTexture,
    transparent: true,
    opacity: ATMOSPHERE.haloOpacity,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const halo = new THREE.Sprite(haloMaterial);
  halo.position.set(0, 1.2, -3.2);
  halo.scale.set(12.8, 16, 1);
  halo.renderOrder = 1.6;
  halo.frustumCulled = false;
  scene.add(halo);
  textureList.push(haloTexture);
  materialList.push(haloMaterial);
  objectList.push(halo);

  // ---- 地面光环 ----
  const groundTexture = createGroundTexture();
  const groundGeometry = new THREE.PlaneGeometry(
    ATMOSPHERE.groundSize,
    ATMOSPHERE.groundSize,
  );
  const groundMaterial = new THREE.MeshBasicMaterial({
    map: groundTexture,
    transparent: true,
    opacity: ATMOSPHERE.groundOpacity,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const ground = new THREE.Mesh(groundGeometry, groundMaterial);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = TREE.baseY - 0.02;
  ground.renderOrder = 1;
  ground.frustumCulled = false;
  scene.add(ground);
  textureList.push(groundTexture);
  materialList.push(groundMaterial);
  geometryList.push(groundGeometry);
  objectList.push(ground);

  // ---- 树体背后的暗色对比层：压暗星云，让松枝轮廓更清晰 ----
  const contrastTexture = createContrastTexture();
  const contrastMaterial = new THREE.SpriteMaterial({
    map: contrastTexture,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
    depthTest: false,
    blending: THREE.NormalBlending,
    toneMapped: false,
  });
  const contrast = new THREE.Sprite(contrastMaterial);
  contrast.position.set(0, 0.8, -2.6);
  contrast.scale.set(14.6, 17.8, 1);
  contrast.renderOrder = 1.45;
  contrast.frustumCulled = false;
  scene.add(contrast);
  textureList.push(contrastTexture);
  materialList.push(contrastMaterial);
  objectList.push(contrast);

  // ---- 漂浮光斑 ----
  let bokehMaterial: THREE.ShaderMaterial | null = null;
  let bokehPoints: THREE.Points | null = null;

  if (budget.bokehCount > 0) {
    const count = budget.bokehCount;
    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    const sizes = new Float32Array(count);
    const colors = new Float32Array(count * 3);
    const palette = [
      linear('#ffd58a'),
      linear('#9ff4ff'),
      linear('#ffffff'),
      linear('#ffb35c'),
    ];

    for (let i = 0; i < count; i++) {
      const offset = i * 3;
      positions[offset] = (Math.random() - 0.5) * 22;
      positions[offset + 1] = -4.5 + Math.random() * 13;
      positions[offset + 2] = -6 + Math.random() * 12;
      phases[i] = Math.random();
      sizes[i] = 0.4 + Math.pow(Math.random(), 1.8) * 1.2;
      const color = palette[Math.floor(Math.random() * palette.length)];
      colors[offset] = color.r;
      colors[offset + 1] = color.g;
      colors[offset + 2] = color.b;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));

    bokehMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uScale: { value: 1000 },
        uSize: { value: ATMOSPHERE.bokehSize },
        uOpacity: { value: ATMOSPHERE.bokehOpacity },
        uMaxSize: { value: 26 },
      },
      vertexShader: BOKEH_VERTEX,
      fragmentShader: BOKEH_FRAGMENT,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
    });

    bokehPoints = new THREE.Points(geometry, bokehMaterial);
    bokehPoints.frustumCulled = false;
    // 光斑在树后，避免盖住记忆星
    bokehPoints.renderOrder = 1;
    scene.add(bokehPoints);
    geometryList.push(geometry);
    materialList.push(bokehMaterial);
    objectList.push(bokehPoints);
  }

  // ---- 雪花 ----
  let snowMaterial: THREE.ShaderMaterial | null = null;
  let snowPoints: THREE.Points | null = null;
  let snowTexture: THREE.CanvasTexture | null = null;

  if (budget.snowflakeCount > 0) {
    const count = budget.snowflakeCount;
    const positions = new Float32Array(count * 3);
    const speeds = new Float32Array(count);
    const phases = new Float32Array(count);
    const sizes = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const offset = i * 3;
      const angle = Math.random() * Math.PI * 2;
      const radius = Math.sqrt(Math.random()) * ATMOSPHERE.snowRadius;
      positions[offset] = Math.cos(angle) * radius;
      positions[offset + 1] = Math.random() * 18 - 9;
      positions[offset + 2] = Math.sin(angle) * radius;
      speeds[i] = 0.55 + Math.random() * 0.8;
      phases[i] = Math.random();
      sizes[i] = 0.55 + Math.random() * 0.8;
    }

    snowTexture = createSnowflakeTexture();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));

    snowMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uScale: { value: 1000 },
        uSize: { value: ATMOSPHERE.snowSize },
        uFall: { value: ATMOSPHERE.snowSpeed },
        uMap: { value: snowTexture },
      },
      vertexShader: SNOW_VERTEX,
      fragmentShader: SNOW_FRAGMENT,
      transparent: true,
      depthWrite: false,
      depthTest: false,
    });

    snowPoints = new THREE.Points(geometry, snowMaterial);
    snowPoints.frustumCulled = false;
    // 雪花属于星空背景层：排在星点之后、树体之前，
    // 否则大颗雪花会盖在心形/文字点阵和照片卡片上。
    snowPoints.renderOrder = -18;
    snowPoints.visible = !reducedMotion;
    scene.add(snowPoints);
    geometryList.push(geometry);
    materialList.push(snowMaterial);
    objectList.push(snowPoints);
    textureList.push(snowTexture);
  }

  // ---- Bloom 后处理（仅 high 档）----
  let composer: EffectComposer | null = null;
  let bloomPass: UnrealBloomPass | null = null;
  let bloomEnabled = false;

  const buildComposer = (): void => {
    if (!budget.bloom) return;
    const width = Math.max(1, renderer.domElement.clientWidth);
    const height = Math.max(1, renderer.domElement.clientHeight);

    const next = new EffectComposer(renderer);
    next.setPixelRatio(renderer.getPixelRatio());
    next.setSize(width, height);
    next.addPass(new RenderPass(scene, camera));

    const bloom = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      budget.bloomStrength,
      EFFECTS.bloomRadius,
      EFFECTS.bloomThreshold,
    );
    next.addPass(bloom);
    next.addPass(new OutputPass());

    composer = next;
    bloomPass = bloom;
  };

  if (budget.bloom) {
    buildComposer();
    bloomEnabled = true;
  }

  let isReducedMotion = reducedMotion;

  const update = (elapsed: number, scatterBlend = 0): void => {
    // 散开成心形/文字后，树后的暗色对比层与树体柔光会变成画面里的暗斑，
    // 按散开进度平滑淡出，让点阵背后保持干净。
    const blend = Math.min(1, Math.max(0, scatterBlend));
    contrastMaterial.opacity = 0.62 * (1 - 0.92 * blend);
    haloMaterial.opacity = ATMOSPHERE.haloOpacity * (1 - 0.55 * blend);

    if (isReducedMotion) return;
    for (const material of starMaterials) {
      material.uniforms.uTime.value = elapsed;
    }
    if (bokehMaterial) bokehMaterial.uniforms.uTime.value = elapsed;
    if (snowMaterial) snowMaterial.uniforms.uTime.value = elapsed;
  };

  const setReducedMotion = (reduced: boolean): void => {
    isReducedMotion = reduced;
    if (bokehPoints) bokehPoints.visible = !reduced;
    if (snowPoints) snowPoints.visible = !reduced;
  };

  const setSize = (cssWidth: number, cssHeight: number): void => {
    const drawingBufferHeight = Math.max(
      1,
      cssHeight * renderer.getPixelRatio(),
    );
    const fovRad = (camera.fov * Math.PI) / 180;
    const scale = drawingBufferHeight / (2 * Math.tan(fovRad / 2));

    for (const material of starMaterials) {
      material.uniforms.uScale.value = scale;
    }
    if (bokehMaterial) bokehMaterial.uniforms.uScale.value = scale;
    if (snowMaterial) snowMaterial.uniforms.uScale.value = scale;

    if (composer) {
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(cssWidth, cssHeight);
      bloomPass?.setSize(cssWidth, cssHeight);
    }
  };

  const setBloomEnabled = (enabled: boolean): void => {
    if (!composer) return;
    bloomEnabled = enabled;
  };

  const render = (delta: number): void => {
    if (composer && bloomEnabled) {
      composer.render(delta);
    } else {
      renderer.render(scene, camera);
    }
  };

  const rebuild = (): void => {
    skyMaterial.needsUpdate = true;
    for (const material of starMaterials) material.needsUpdate = true;
    if (bokehMaterial) bokehMaterial.needsUpdate = true;
    if (snowMaterial) snowMaterial.needsUpdate = true;
    for (const texture of textureList) texture.needsUpdate = true;
    for (const geometry of geometryList) {
      const position = geometry.getAttribute('position');
      if (position) position.needsUpdate = true;
    }

    if (budget.bloom) {
      composer = null;
      bloomPass = null;
      buildComposer();
    }
    bloomEnabled = Boolean(composer);
  };

  const dispose = (): void => {
    for (const object of objectList) object.removeFromParent();
    for (const geometry of geometryList) geometry.dispose();
    for (const material of materialList) material.dispose();
    for (const texture of textureList) texture.dispose();

    composer?.dispose();
    composer = null;
    bloomPass = null;
  };

  return {
    update,
    render,
    setSize,
    setBloomEnabled,
    setReducedMotion,
    get bloomActive() {
      return bloomEnabled;
    },
    rebuild,
    dispose,
  };
}
