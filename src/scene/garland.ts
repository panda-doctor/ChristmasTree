import * as THREE from 'three';
import { GARLAND, TREE, type TierBudget } from '../config';

export interface Garland {
  /** 包含金色粒子与连续光带线的组 */
  readonly object: THREE.Group;
  update(delta: number): void;
  setProjectionScale(drawingBufferHeight: number, fovDeg: number): void;
  /** 0 = 树形完整，1 = 完全淡出 */
  setBloom(progress: number): void;
  setReducedMotion(reduced: boolean): void;
  rebuild(): void;
  dispose(): void;
}

const VERTEX_SHADER = /* glsl */ `
  attribute float aPhase;
  attribute float aSize;
  attribute vec3 aColor;
  // aFlow：沿整条光带的位置（0~1）；uFlowSpeed 驱动亮斑沿轨迹扫过
  attribute float aFlow;
  attribute float aSpeed;

  uniform float uTime;
  uniform float uSize;
  uniform float uScale;
  uniform float uBloom;
  uniform float uFlowSpeed;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec3 p = position;
    // 沿轨迹轻微起伏，光带不会像硬线
    p.y += sin(uTime * 0.8 + aPhase * 6.2831853) * 0.03;

    vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    // 3 个亮斑沿轨迹高速流动，后面拖一段渐弱的尾迹
    float travel = fract(aFlow - uTime * uFlowSpeed * aSpeed);
    float head = pow(0.5 + 0.5 * sin(travel * 6.2831853 * 3.0), 7.0);
    float trail = pow(
      0.5 + 0.5 * sin((travel - 0.055) * 6.2831853 * 3.0),
      3.0
    );
    float twinkle = 0.6 + 0.4 * sin(uTime * 2.1 + aPhase * 6.2831853);

    vColor =
      aColor * (0.55 + 1.3 * head + 0.45 * trail) * (0.85 + 0.15 * twinkle);
    vAlpha = (0.12 + 0.62 * head + 0.22 * trail) * (1.0 - uBloom);

    gl_PointSize = clamp(
      uSize * aSize * (0.75 + 0.75 * head) * uScale /
        max(-mvPosition.z, 0.001),
      1.0,
      20.0
    );
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  precision mediump float;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d2 = dot(uv, uv);
    if (d2 > 0.25) discard;

    float core = smoothstep(0.25, 0.0, d2);
    float alpha = core * core * vAlpha;

    gl_FragColor = vec4(vColor, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const LINE_VERTEX = /* glsl */ `
  attribute float aProgress;
  varying float vProgress;

  void main() {
    vProgress = aProgress;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const LINE_FRAGMENT = /* glsl */ `
  precision mediump float;

  uniform vec3 uColor;
  uniform float uFlowTime;
  uniform float uBloom;
  uniform float uOpacity;

  varying float vProgress;

  void main() {
    // 连续光带上的流动亮斑，比粒子更“线”一点
    float travel = fract(vProgress - uFlowTime);
    float head = pow(0.5 + 0.5 * sin(travel * 6.2831853 * 3.0), 6.0);
    float alpha = (0.05 + 0.55 * head) * uOpacity * (1.0 - uBloom);
    vec3 color = uColor * (0.65 + 1.5 * head);
    gl_FragColor = vec4(color, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function linear(hex: string): THREE.Color {
  // ColorManagement 已处理 sRGB -> linear
  return new THREE.Color(hex);
}

/** 环形光带上的亮斑簇中心：让粒子密度不均匀，像一串串流动的光珠 */
function createClusterCenters(count: number): number[] {
  const centers: number[] = [];
  for (let i = 0; i < count; i++) {
    centers.push(Math.random());
  }
  return centers;
}

function pickClusterFlow(centers: number[]): number {
  const center = centers[Math.floor(Math.random() * centers.length)];
  const spread = 0.035 + Math.random() * 0.05;
  return (center + (Math.random() - 0.5) * spread * 2 + 1) % 1;
}

export function createGarland(
  budget: TierBudget,
  reducedMotion: boolean,
): Garland {
  const total = budget.ribbonCount;
  const positions = new Float32Array(total * 3);
  const phases = new Float32Array(total);
  const sizes = new Float32Array(total);
  const colors = new Float32Array(total * 3);
  const flows = new Float32Array(total);
  const speeds = new Float32Array(total);

  const gold = linear(GARLAND.colors.gold);
  const warm = linear(GARLAND.colors.warm);
  const spark = linear(GARLAND.colors.spark);

  const crownHeight = TREE.topY - TREE.crownBaseY;
  const loopStart = GARLAND.tightRatio;
  const loopEnd = loopStart + GARLAND.loopRatio;
  const loopClusters = createClusterCenters(5);

  for (let i = 0; i < total; i++) {
    const offset = i * 3;
    const phase = Math.random();
    const pick = Math.random();

    let angle = 0;
    let y = 0;
    let radius = 0;
    let flow = 0;

    if (pick < loopStart) {
      // ---- 细螺旋：贴着松枝从底绕到顶 ----
      const t = Math.random();
      angle = t * Math.PI * 2 * GARLAND.tightTurns + 0.35;
      y = TREE.crownBaseY + 0.15 + t * (crownHeight - 0.3);
      const canopy = TREE.radius * Math.pow(1 - t, 1.08);
      radius = canopy + GARLAND.tightPadding;
      flow = t;
    } else {
      // ---- 两圈外环：参考图里环绕树体的金色光带 ----
      const isFirstLoop = pick < loopEnd;
      const loopPhase = isFirstLoop ? 0.35 : 2.55;
      // 六成粒子聚成流动光珠，四成均匀铺开，密度自然不均
      const clustered = Math.random() < 0.62;
      const t = clustered ? pickClusterFlow(loopClusters) : Math.random();
      angle = t * Math.PI * 2;
      radius =
        GARLAND.loopRadius +
        GARLAND.loopRadiusWave * Math.sin(angle * 2 + loopPhase);
      y =
        GARLAND.loopYCenter +
        GARLAND.loopYAmplitude * Math.sin(angle + loopPhase) +
        (isFirstLoop ? 0 : 0.35);
      flow = t;
    }

    const jitter = GARLAND.jitter;
    const jAngle = (Math.random() - 0.5) * jitter * 0.7;
    const jRadius = (Math.random() - 0.5) * jitter;
    const jY = (Math.random() - 0.5) * jitter;

    positions[offset] =
      Math.cos(angle + jAngle) * (radius + jRadius);
    positions[offset + 1] = y + jY;
    positions[offset + 2] =
      Math.sin(angle + jAngle) * (radius + jRadius);

    phases[i] = phase;
    flows[i] = (flow + 1) % 1;
    speeds[i] = 0.95 + Math.random() * 0.1;

    // 少量白色亮点，让光带像星尘而不是实线
    const colorRoll = Math.random();
    const color = colorRoll < 0.78 ? gold : colorRoll < 0.96 ? warm : spark;
    colors[offset] = color.r;
    colors[offset + 1] = color.g;
    colors[offset + 2] = color.b;

    sizes[i] =
      color === spark
        ? 1.3 + Math.random() * 0.7
        : 0.55 + Math.random() * 0.65;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aFlow', new THREE.BufferAttribute(flows, 1));
  geometry.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uSize: { value: GARLAND.size },
      uScale: { value: 1000 },
      uBloom: { value: 0 },
      uFlowSpeed: { value: GARLAND.flowSpeed },
    },
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 3;
  points.name = 'golden-garland-particles';

  const group = new THREE.Group();
  group.name = 'golden-garland';

  // 连续光带：同样的流动亮斑，让光轨在粒子之间保持连贯
  const lineMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: linear(GARLAND.colors.gold) },
      uFlowTime: { value: 0 },
      uBloom: { value: 0 },
      uOpacity: { value: 1 },
    },
    vertexShader: LINE_VERTEX,
    fragmentShader: LINE_FRAGMENT,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
  });
  const lineGeometries: THREE.BufferGeometry[] = [];
  const lineObjects: THREE.Line[] = [];

  const addLine = (
    kind: 'tight' | 'loopA' | 'loopB',
    segments: number,
  ): void => {
    const linePositions = new Float32Array((segments + 1) * 3);
    const lineProgress = new Float32Array(segments + 1);

    for (let i = 0; i <= segments; i++) {
      let angle = 0;
      let y = 0;
      let radius = 0;

      if (kind === 'tight') {
        const t = i / segments;
        angle = t * Math.PI * 2 * GARLAND.tightTurns + 0.35;
        y = TREE.crownBaseY + 0.15 + t * (crownHeight - 0.3);
        const canopy = TREE.radius * Math.pow(1 - t, 1.08);
        radius = canopy + GARLAND.tightPadding;
      } else {
        const phase = kind === 'loopA' ? 0.35 : 2.55;
        const a = (i / segments) * Math.PI * 2;
        angle = a;
        radius =
          GARLAND.loopRadius +
          GARLAND.loopRadiusWave * Math.sin(a * 2 + phase);
        y =
          GARLAND.loopYCenter +
          GARLAND.loopYAmplitude * Math.sin(a + phase) +
          (kind === 'loopA' ? 0 : 0.35);
      }

      const offset = i * 3;
      linePositions[offset] = Math.cos(angle) * radius;
      linePositions[offset + 1] = y;
      linePositions[offset + 2] = Math.sin(angle) * radius;
      lineProgress[i] = i / segments;
    }

    const lineGeometry = new THREE.BufferGeometry();
    lineGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(linePositions, 3),
    );
    lineGeometry.setAttribute(
      'aProgress',
      new THREE.BufferAttribute(lineProgress, 1),
    );
    const line = new THREE.Line(lineGeometry, lineMaterial);
    line.frustumCulled = false;
    line.renderOrder = 2.8;
    group.add(line);
    lineGeometries.push(lineGeometry);
    lineObjects.push(line);
  };

  // 细螺旋只保留粒子，外环保留连续光带
  addLine('loopA', 260);
  addLine('loopB', 260);
  group.add(points);

  let isReducedMotion = reducedMotion;

  const update = (delta: number): void => {
    if (isReducedMotion) return;
    const dt = Math.min(Math.max(delta, 0), 0.05);
    material.uniforms.uTime.value += dt;
    // 连续光带与粒子共用同一流动速度，亮斑才会同步扫过
    lineMaterial.uniforms.uFlowTime.value += dt * GARLAND.flowSpeed;
  };

  const setProjectionScale = (
    drawingBufferHeight: number,
    fovDeg: number,
  ): void => {
    const fovRad = (fovDeg * Math.PI) / 180;
    material.uniforms.uScale.value =
      drawingBufferHeight / (2 * Math.tan(fovRad / 2));
  };

  const setReducedMotion = (reduced: boolean): void => {
    isReducedMotion = reduced;
  };

  const setBloom = (progress: number): void => {
    const value = Math.min(1, Math.max(0, progress));
    material.uniforms.uBloom.value = value;
    lineMaterial.uniforms.uBloom.value = value;
    points.visible = value < 0.995;
    for (const line of lineObjects) line.visible = value < 0.995;
  };

  const rebuild = (): void => {
    geometry.getAttribute('position').needsUpdate = true;
    geometry.getAttribute('aPhase').needsUpdate = true;
    geometry.getAttribute('aSize').needsUpdate = true;
    geometry.getAttribute('aColor').needsUpdate = true;
    geometry.getAttribute('aFlow').needsUpdate = true;
    geometry.getAttribute('aSpeed').needsUpdate = true;
    material.needsUpdate = true;
    lineMaterial.needsUpdate = true;
    for (const lineGeometry of lineGeometries) {
      lineGeometry.getAttribute('position').needsUpdate = true;
      lineGeometry.getAttribute('aProgress').needsUpdate = true;
    }
  };

  const dispose = (): void => {
    geometry.dispose();
    material.dispose();
    for (const lineGeometry of lineGeometries) lineGeometry.dispose();
    lineMaterial.dispose();
  };

  return {
    object: group,
    update,
    setProjectionScale,
    setBloom,
    setReducedMotion,
    rebuild,
    dispose,
  };
}