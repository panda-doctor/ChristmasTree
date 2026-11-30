/**
 * 全局可调参数中心。
 * 记忆星树：深松绿松枝粒子 + 暖金记忆星 + 冰蓝树梢 + 三层星空。
 * 所有视觉、交互、手势与性能参数都在这里调整，模块内不再散落硬编码常量。
 */

export type QualityTier = 'high' | 'mid' | 'low';

export interface TierBudget {
  /** 树体粒子总数 */
  readonly particleCount: number;
  /** 背景星点总数（会按比例分到远 / 中 / 近三层） */
  readonly starCount: number;
  /** 金色螺旋绸带 / 环形光带的粒子数 */
  readonly ribbonCount: number;
  /** 漂浮金色 / 冰蓝光斑数量 */
  readonly bokehCount: number;
  /** 雪花数量（0 表示关闭） */
  readonly snowflakeCount: number;
  /** pixelRatio 上限 */
  readonly pixelRatioMax: number;
  /** 是否开启 MSAA 抗锯齿 */
  readonly antialias: boolean;
  /** 是否启用 Bloom 光晕 */
  readonly bloom: boolean;
  /** Bloom 强度 */
  readonly bloomStrength: number;
  /** 着色器精度 */
  readonly shaderPrecision: 'highp' | 'mediump';
  /** 单张照片纹理的最大边长 */
  readonly photoTextureSize: number;
  /** 最多展示的照片 / 记忆星数量 */
  readonly maxPhotos: number;
  /** 树体粒子世界尺寸（会换算为屏幕像素） */
  readonly pointSize: number;
}

/** 三档性能预算：启动时由 deviceTier.detectTier() 选择一次 */
export const TIER_BUDGETS: Record<QualityTier, TierBudget> = {
  high: {
    particleCount: 26000,
    starCount: 5200,
    ribbonCount: 3400,
    bokehCount: 50,
    snowflakeCount: 60,
    pixelRatioMax: 2,
    antialias: true,
    bloom: true,
    bloomStrength: 0.2,
    shaderPrecision: 'highp',
    photoTextureSize: 1024,
    maxPhotos: 31,
    pointSize: 0.05,
  },
  mid: {
    particleCount: 12000,
    starCount: 2400,
    ribbonCount: 1700,
    bokehCount: 22,
    snowflakeCount: 40,
    pixelRatioMax: 1.5,
    antialias: false,
    bloom: false,
    bloomStrength: 0.26,
    shaderPrecision: 'mediump',
    photoTextureSize: 640,
    maxPhotos: 18,
    pointSize: 0.062,
  },
  low: {
    particleCount: 5200,
    starCount: 1000,
    ribbonCount: 420,
    bokehCount: 0,
    snowflakeCount: 0,
    pixelRatioMax: 1.15,
    antialias: false,
    bloom: false,
    bloomStrength: 0,
    shaderPrecision: 'mediump',
    photoTextureSize: 512,
    maxPhotos: 12,
    pointSize: 0.09,
  },
};

/** 场景基调与星空背景 */
export const SCENE = {
  background: '#05020c',
  gradientBottom: '#03010a',
  gradientTop: '#2a0c3e',
  /** 背景球半径，必须大于最远星空层 */
  skyRadius: 170,
  /** 相机色彩曝光 */
  exposure: 1.0,
};

/** 圣诞树几何：分层裙摆 + 下垂松枝 */
export const TREE = {
  /** 树干底部 y */
  baseY: -5.0,
  /** 主冠底部 y */
  crownBaseY: -3.7,
  /** 树梢 y */
  topY: 5.0,
  /** 主冠最大半径 */
  radius: 4.15,
  /** 树干半径 */
  trunkRadius: 0.26,
  /** 分层数量：每一层是一圈向下垂的裙摆，叠出清晰的锥形层次 */
  whorls: 14,
  /** 最底层每轮的枝条数（向上递减） */
  branchesPerWhorl: 15,
  /** 枝条从树干外缘开始，避免全部穿过树心 */
  branchStartRadius: 0.16,
  /** 枝条长度相对该高度冠层半径的比例 */
  branchLengthRatio: 0.98,
  /** 枝梢下垂量（相对枝长） */
  droop: 0.42,
  /** 枝根轻微上扬量（相对枝长） */
  branchLift: 0.14,
  /** 枝条弯曲程度 */
  branchCurve: 0.26,
  /** 针叶簇抖动幅度（世界单位） */
  needleJitter: 0.1,
  /** 暗核粒子占主冠比例 */
  coreRatio: 0.09,
  /** 树干粒子占比 */
  trunkParticleRatio: 0.05,
  /** 冰蓝树梢粒子占比 */
  tipParticleRatio: 0.012,
  /** 暖金灯点占枝条粒子比例（少量点缀，避免掩盖记忆星） */
  goldRatio: 0.045,
  /** 树顶金色星的高度 */
  topStarY: 5.42,
  /** 树顶金色星尺寸 */
  topStarSize: 1.6,
  /** 树顶星呼吸幅度 */
  topStarPulse: 0.04,
  /** 树顶星基础透明度 */
  topStarOpacity: 0.82,
};

/** 树体粒子外观与入场弹簧 */
export const PARTICLES = {
  colors: {
    /** 底部深青 */
    bottom: '#0a8ea6',
    /** 中部翠绿 */
    mid: '#1ed488',
    /** 上部暖金 */
    top: '#ffc96a',
    /** 最顶端的亮白偏金 */
    tip: '#fff3cf',
    /** 暖金灯点 */
    gold: '#ffdf9e',
    /** 树干 */
    trunk: '#9c6b3f',
    /** 暗核 */
    core: '#063a26',
  },
  /** 呼吸起伏幅度（世界单位） */
  breathAmplitude: 0.02,
  /** 呼吸速度 */
  breathSpeed: 0.55,
  /** 入场弹簧刚度 */
  springStiffness: 32,
  /** 入场弹簧阻尼 */
  springDamping: 11.5,
  /** 粒子速度上限 */
  maxVelocity: 44,
  /** 入场时粒子初始星云半径 */
  introMinRadius: 9,
  introMaxRadius: 18,
  /** 入场星云竖直压缩 */
  introYScale: 0.88,
  /** 粒子基础透明度 */
  opacity: 0.88,
  /**
   * 伪景深：镜头焦点距离与虚化范围（世界单位）。
   * 比焦点更远的粒子逐渐换成更柔的光斑贴图并略微放大，
   * 近处粒子保持锐利，形成“前景清晰、背景虚化”的层次。
   */
  dofFocus: 16.8,
  dofRange: 6.5,
  dofStrength: 0.6,
  /** 树冠边缘粒子的向外扩散漂移幅度 */
  edgeDrift: 0.075,
  /** 整树缓慢呼吸的明暗幅度 */
  globalBreath: 0.07,
};

/** 记忆星 / 照片卡片配置 */
export type PhotoPlacement =
  | 'star'
  | {
      /** 0 = 树冠底部，1 = 树梢 */
      heightRatio: number;
      /** 绕树角度（弧度） */
      angle: number;
    };

export interface PhotoLayoutItem {
  /** public/photos 下的文件名 */
  readonly file: string;
  /** 树顶用 'star'，其余用高度 + 角度定位记忆星 */
  readonly position: PhotoPlacement;
  /** 拍立得底部手写文案，不填使用默认文案 */
  readonly caption?: string;
}

/**
 * 照片 / 记忆星映射：每张照片绑定一颗藏在枝叶间的金色记忆星。
 * 最终地址 = public/photos/<file>，缺图时用 Canvas 占位图。
 */
export const PHOTO_LAYOUT: readonly PhotoLayoutItem[] = [
  { file: 'top.jpg', position: 'star', caption: '2026' },
  { file: '1.jpg', position: { heightRatio: 0.2, angle: 0.15 }, caption: '冬日 · 初见' },
  { file: '2.jpg', position: { heightRatio: 0.34, angle: 0.68 }, caption: '一起看雪' },
  { file: '3.jpg', position: { heightRatio: 0.48, angle: 1.2 }, caption: '平安夜' },
  { file: '4.jpg', position: { heightRatio: 0.62, angle: 1.72 }, caption: '热可可' },
  { file: '5.jpg', position: { heightRatio: 0.76, angle: 2.24 }, caption: '那年冬天' },
  { file: '6.jpg', position: { heightRatio: 0.28, angle: 2.76 }, caption: '小确幸' },
  { file: '7.jpg', position: { heightRatio: 0.44, angle: 3.28 }, caption: '一路同行' },
  { file: '8.jpg', position: { heightRatio: 0.58, angle: 3.8 }, caption: '长夜灯火' },
  { file: '9.jpg', position: { heightRatio: 0.72, angle: 4.32 }, caption: '许个愿吧' },
  { file: '10.jpg', position: { heightRatio: 0.15, angle: 4.84 }, caption: '初见雪' },
  { file: '11.jpg', position: { heightRatio: 0.5, angle: 5.36 }, caption: '圣诞市集' },
  { file: '12.jpg', position: { heightRatio: 0.66, angle: 5.88 }, caption: '美好时刻' },
];

export const PHOTO = {
  /** 拍立得卡片宽高比（含底部文案区） */
  cardAspect: 1.16,
  /** 闭合状态下的参考宽度（世界单位） */
  cardWidth: 1.15,
  /** 白色边框宽度占卡片宽度比例 */
  borderRatio: 0.06,
  /** 记忆星藏进枝叶内部的半径系数（相对该高度的冠层半径） */
  anchorRadiusFactor: 0.8,
  /** 树顶附近的记忆星最小半径，避免贴在树轴上 */
  minAnchorRadius: 0.4,
  /** 记忆星锚点抖动，让星点更自然地藏在枝叶间 */
  anchorJitter: 0.045,
  /** 照片向镜头前方浮出的距离 */
  revealDistance: 4.4,
  /** 打开后卡片高度占屏幕高度的比例 */
  openHeightFraction: 0.31,
  /** 打开后卡片距屏幕左右的安全边距（NDC） */
  openMarginX: 0.05,
  /** 打开后卡片距屏幕顶部的安全边距 */
  openMarginTop: 0.05,
  /** 打开后卡片距底部的安全边距，避开底部控件 */
  openMarginBottom: 0.36,
  /** 打开 / 收回动画速度 */
  openEase: 8,
  closeEase: 10,
  /** 打开动画起始缩放（相对最终尺寸） */
  startScale: 0.35,
  /** 记忆星点尺寸（世界单位）：比普通灯点明显更大 */
  starSize: 0.3,
  /** 记忆星外圈柔光尺寸与透明度，用来和普通金色灯点区分 */
  starHaloSize: 0.5,
  starHaloOpacity: 0.2,
  /** 记忆星呼吸幅度 */
  starBreath: 0.3,
  /** 聚焦环尺寸 */
  focusRingSize: 0.78,
  /** 聚焦环透明度 */
  focusRingOpacity: 0.72,
  /** 桌面端射线拾取阈值（世界单位） */
  pickThreshold: 0.26,
  /** 触摸端射线拾取阈值，手指更宽容 */
  touchPickThreshold: 0.6,
  /** 默认拍立得文案 */
  defaultCaption: '圣诞快乐',
  /** 纹理硬上限 */
  textureHardLimit: 1024,
  /** 照片解码 / Canvas 合成并发数 */
  loadConcurrency: 2,
  /** 卡片轻微倾斜幅度 */
  tiltMax: 0.035,
  /** 环绕照片的浮动幅度与最大倾斜 */
  orbitFloat: 0.18,
  /** 环绕卡片宽度与最大倾斜 */
  orbitCardWidth: 1.12,
  orbitRotate: 0.06,
  /** 环绕卡片透明度与指尖高亮阈值（NDC） */
  orbitOpacity: 0.7,
  orbitPickThreshold: 0.22,
  /** 环绕椭圆与点阵之间保留的世界间隙 */
  orbitGap: 0.45,
  /** 环绕椭圆与屏幕左右边缘的安全边距（世界单位） */
  orbitEdge: 0.12,
  /** 底部 HUD 占位：照片环向下预留的屏幕比例 */
  orbitBottomReserve: 0.08,
};

/** 相机与树体旋转参数：星空固定，只旋转树 */
export const CAMERA = {
  fov: 45,
  near: 0.1,
  far: 400,
  /** 横屏基准距离 */
  baseDistance: 17.2,
  /** 宽高比补偿基准 */
  baseAspect: 16 / 9,
  /** 距离补偿指数（竖屏补偿水平视野） */
  aspectExponent: 0.85,
  /** 距离补偿上限倍数 */
  maxDistanceFactor: 1.25,
  /** 视线目标高度：让树体整体略高于屏幕中心，给画面底部留呼吸空间 */
  targetY: -0.35,
  /** 竖屏时视线目标上移的系数（把树体整体下移，避开顶部 HUD） */
  portraitLiftFactor: 1.6,
  /** 相机俯仰（仰角）范围 */
  minElevation: -0.06,
  maxElevation: 0.42,
  initialElevation: 0.12,
  /** 初始树体旋转角 */
  initialYaw: 0,
  /** 水平拖拽灵敏度：像素 -> 树体旋转弧度 */
  dragYawSensitivity: 0.0052,
  /** 垂直拖拽灵敏度：像素 -> 相机仰角 */
  dragElevationSensitivity: 0.0028,
  /** 相机阻尼 */
  damping: 8,
  /** 自动缓慢旋转树体的速度（弧度/秒） */
  autoRotateSpeed: 0.045,
  /** 交互结束后多久恢复自动旋转（秒） */
  idleResumeDelay: 2.8,
};

/** 输入层 */
export const INPUT = {
  /** 拖拽超过该像素距离后，抬手不再触发点击 */
  dragThreshold: 8,
  /** 多指时只允许第一根手指参与旋转 */
  singlePointerOnly: true,
};

/** 三层星空：远层冷蓝、中层银白、近层暖金 */
export const STARFIELD = {
  layers: [
    {
      ratio: 0.5,
      radius: 130,
      shell: 0.08,
      size: 0.22,
      color: '#ffb8e8',
      opacity: 0.64,
      twinkle: 0.3,
    },
    {
      ratio: 0.32,
      radius: 92,
      shell: 0.12,
      size: 0.3,
      color: '#ffd9f0',
      opacity: 0.82,
      twinkle: 0.45,
    },
    {
      ratio: 0.18,
      radius: 60,
      shell: 0.16,
      size: 0.45,
      color: '#fff0c8',
      opacity: 0.95,
      twinkle: 0.55,
    },
  ],
  /** 星光闪烁速度 */
  twinkleSpeed: 0.55,
};

/** 手势控制：旋转 + 张开/V/握拳 */
export const GESTURE = {
  detectionWidth: 640,
  detectionHeight: 480,
  /** 手掌位移 -> 树体旋转 / 相机俯仰灵敏度 */
  rotateSensitivityX: 3.2,
  rotateSensitivityY: 2.2,
  /**
   * 姿态分数进入阈值：analyzeHand 给出 0~1 的分数，
   * 超过对应阈值才算识别成功；拇指不参与判定。
   */
  poseEnter: {
    open: 0.8,
    fist: 0.72,
    v: 0.68,
  },
  /** 最高分与第二高分至少差这么多才判定，避免边界姿态来回误触 */
  poseMargin: 0.05,
  /** 低于该分数并持续 poseExitMs 才解除 latch（迟滞，防止抖动重复触发） */
  poseExit: 0.5,
  poseExitMs: 120,
  /** 姿态稳定多久 / 多少帧后才触发 */
  poseStableMs: 110,
  stableFrames: 3,
  /** 一次姿态触发后的冷却时间 */
  poseCooldownMs: 180,
  /** 姿态触发后短暂锁定旋转，避免做手势时把树带歪 */
  gestureRotationLockMs: 300,
  /** 手掌移动速度超过该值（归一化单位/秒）时不触发离散手势 */
  motionGateSpeed: 0.18,
  /** 旋转滤波：One Euro，慢速重平滑、快速低延迟 */
  oneEuro: {
    minCutoff: 1.1,
    beta: 0.015,
    dCutoff: 1.0,
  },
  /** 靠近画面边缘时旋转的柔和衰减区（归一化坐标） */
  edgeSoftness: 0.08,
  /** 手掌静止时的旋转死区 */
  rotationDeadzone: 0.003,
  /** 关键点丢失后的旋转保持时间 */
  handLostHoldMs: 500,
  /** 最多检测手数 */
  numHands: 1,
  /** 检测置信度 */
  minConfidence: 0.55,
  /** 本地模型路径（相对 index.html） */
  modelPath: 'models/hand_landmarker.task',
  /** 本地模型缺失时回退到官方 CDN */
  modelFallbackUrl:
    'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
  /** 本地 WASM 目录（由 npm run prepare:mediapipe 复制） */
  wasmPath: 'wasm',
  /** 本地 WASM 缺失时回退到 CDN，版本必须与 package.json 一致 */
  wasmFallbackUrl:
    'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm',
  /** 检测循环最高频率（毫秒/帧） */
  detectIntervalMs: 16,
  /**
   * 低帧率下的轻量手势模式：把检测频率降到 ~25fps，
   * 单帧识别开销减半，同时保持旋转平滑与姿态判定可用。
   */
  lowPowerDetectIntervalMs: 40,
};

/** 张开手掌后粒子向心形 / 文字点阵绽开的参数 */
export const BLOOM = {
  /** 粒子散开 / 回树的缓动速度 */
  ease: 2.6,
  /** 散开时粒子透明度下降比例（点阵要亮，只做轻微衰减） */
  opacityDrop: 0.08,
  /** 翻页 / 切换形态时粒子扰动强度 */
  pagePulse: 0.9,
  /** 心形与文字点阵参数 */
  heartScale: 0.38,
  heartDepth: 0.9,
  heartOffsetY: 0.7,
  textWidth: 14.0,
  textHeight: 4.6,
  textDepth: 0.16,
  textOffsetY: 0.6,
  textSampleStep: 2,
  scatterJitter: 0.025,
  /**
   * 散开时光斑尺寸系数。
   * 心形是长曲线、粒子天然密集，保持小光斑才锐利；
   * 文字是二维面、同样粒子数会显得稀疏，需要更大的光斑补足覆盖率。
   */
  heartPointScale: 0.56,
  textPointScale: 1.12,
  /** 散开后点阵颜色提亮比例 */
  scatterColorMix: 0.88,
};

/** 3D 居中相册 */
export const ALBUM = {
  /** 相册卡片距离相机的世界距离 */
  distance: 4.3,
  /** 卡片高度占屏幕高度的比例 */
  heightFraction: 0.44,
  /** 相册淡入 / 淡出速度 */
  openEase: 7,
  /** 翻页交叉淡入淡出速度 */
  pageEase: 8,
  /** 后方柔光相对卡片的放大倍数 */
  glowScale: 1.38,
  /** 后方柔光透明度 */
  glowOpacity: 0.34,
  /** 预加载相邻页数 */
  preloadRadius: 1,
};

/** 运行时性能监控与渐进降级 */
export const PERF = {
  sampleWindowMs: 1000,
  lowFps: 45,
  lowDurationMs: 2000,
  warmupMs: 2500,
  /** 1 关 Bloom，2/3 各减 20% 粒子 */
  maxDegradeSteps: 3,
  particleReduceFactor: 0.2,
  /** 低帧时渲染分辨率缩放，减轻 GPU 填充压力 */
  resolutionScale: 0.8,
};

/** Bloom 参数 */
export const EFFECTS = {
  /** Bloom 扩散半径 */
  bloomRadius: 0.3,
  /** Bloom 亮度阈值：避免白色拍立得卡片过度泛光 */
  bloomThreshold: 0.95,
};

/** 金色螺旋绸带：参考图里环绕树体的两圈光带 + 一条细螺旋 */
export const GARLAND = {
  /** 细螺旋粒子占比 */
  tightRatio: 0.34,
  /** 第一圈外环的粒子占比（剩余给第二圈） */
  loopRatio: 0.38,
  /** 细螺旋圈数 */
  tightTurns: 2.4,
  /** 细螺旋相对树冠表面的外扩 */
  tightPadding: 0.16,
  /** 外环半径与波动：环绕在树冠外侧 */
  loopRadius: 4.9,
  loopRadiusWave: 0.4,
  /** 外环高度中心与振幅 */
  loopYCenter: 0.7,
  loopYAmplitude: 2.1,
  /** 粒子抖动，让光带像星尘而不是硬线 */
  jitter: 0.04,
  /** 粒子世界尺寸 */
  size: 0.048,
  /** 光带亮斑沿轨迹流动的速度（每秒扫过轨迹的比例） */
  flowSpeed: 0.22,
  /** 颜色：暖金 / 香槟白 / 亮白 */
  colors: {
    gold: '#ffc76a',
    warm: '#ffe8b8',
    spark: '#fff6dd',
  },
};

/** 星云、地面光晕、光斑与雪花 */
export const ATMOSPHERE = {
  /** 星云 Sprite 透明度 */
  nebulaOpacity: 0.52,
  /** 星云颜色：粉红、紫、少量蓝 */
  nebulaColors: ['#ff5ec4', '#ff86d6', '#9b5cff', '#7b4dff', '#ff9ad8'],
  /** 树体背后的柔光 */
  haloOpacity: 0.22,
  haloColor: '#38e0a0',
  /** 地面光晕 */
  groundOpacity: 0.24,
  groundSize: 22,
  /** 漂浮光斑：少量，主要靠星芒表现星空 */
  bokehOpacity: 0.16,
  bokehSize: 0.055,
  /** 雪花 */
  snowOpacity: 0.9,
  snowSize: 0.13,
  snowSpeed: 0.38,
  snowRadius: 13,
};
