import {
  FilesetResolver,
  HandLandmarker,
  type HandLandmarkerResult,
} from '@mediapipe/tasks-vision';
import { GESTURE } from '../config';
import { OneEuroFilter } from '../utils/oneEuroFilter';
import {
  analyzeHand,
  type HandLandmark,
  type HandPose,
  type PoseAnalysis,
} from './poses';

export type GestureTone = 'info' | 'ok' | 'warn';
export type ScatterShape = 'heart' | 'text';
export type GestureSceneState = 'tree' | ScatterShape;
export type GestureMode = 'tree' | 'album';
/** 会触发动作的离散姿态（不含 neutral） */
type DiscretePose = Exclude<HandPose, 'neutral'>;

/** 每帧提供给 UI / 叠加层的跟踪信息 */
export interface TrackingFrame {
  landmarks: readonly HandLandmark[] | null;
  analysis: PoseAnalysis | null;
  pose: HandPose;
  /** 当前姿态达到触发条件的进度 0~1 */
  stableProgress: number;
  mode: GestureMode;
  sceneState: GestureSceneState;
  hasHand: boolean;
}

export interface GestureCallbacks {
  /** 手掌位移 -> 树体旋转 / 相机俯仰增量（弧度） */
  onRotate: (dx: number, dy: number) => void;
  /** 非阻塞文案提示 */
  onStatus: (text: string, tone?: GestureTone) => void;
  /** 摄像头预览是否需要显示 / 按钮状态 */
  onActiveChange: (active: boolean) => void;
  /** 张开手掌：按状态散成心形或文字 */
  onBloom: (shape: ScatterShape) => void;
  /** 握拳：粒子回树、照片环绕收起 */
  onReset: () => void;
  /** 散开状态下张开/V 交替：播放下一张照片 */
  onPlayNext: () => void;
  /** 手部质量提示：太远 / 太近 / 未检测到；null 表示恢复正常 */
  onQuality?: (hint: string | null) => void;
  /** 每帧关键点与姿态，用于骨架叠加层与姿态指示 */
  onTrack?: (frame: TrackingFrame) => void;
  /** 手势丢失超过保持时间后，平滑回正视角 */
  onRecenter?: () => void;
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/**
 * MediaPipe 手势：全局旋转 + 状态专属 open / V / fist。
 * - tree：open→心形，V→文字
 * - heart/text：open 与 V 交替播放下一张；fist 回树
 * - 心形/文字状态锁正向，不响应旋转
 * - 移动中的手掌只旋转，不触发离散动作，避免旋转被手势打断
 */
export class GestureController {
  private landmarker: HandLandmarker | null = null;
  private stream: MediaStream | null = null;
  private rafId = 0;
  private enabled = false;
  private paused = false;
  private disposed = false;
  private loadToken = 0;

  private lastDetectAt = 0;
  private handVisible = false;
  private sceneState: GestureSceneState = 'tree';

  private filterX = new OneEuroFilter(
    GESTURE.oneEuro.minCutoff,
    GESTURE.oneEuro.beta,
    GESTURE.oneEuro.dCutoff,
  );
  private filterY = new OneEuroFilter(
    GESTURE.oneEuro.minCutoff,
    GESTURE.oneEuro.beta,
    GESTURE.oneEuro.dCutoff,
  );
  private prevX = 0;
  private prevY = 0;
  private hasPalmPrev = false;

  private poseCandidate: HandPose | null = null;
  private poseSince = 0;
  private stableFrames = 0;
  private latchedPose: DiscretePose | null = null;
  private poseExitSince = 0;
  private lastActionAt = 0;
  /** 姿态触发后短暂锁定旋转，避免做手势时把树带歪 */
  private rotationLockUntil = 0;

  /** 散开轮播：上一次播放手势，只有 open↔V 切换才前进一张 */
  private lastPlaybackPose: 'open' | 'v' | null = null;

  /** 手掌移动门控：移动中不触发离散动作，避免旋转时误散开 / 误切换 */
  private filteredPalmX = 0;
  private filteredPalmY = 0;
  private motionPrevX = 0;
  private motionPrevY = 0;
  private motionPrevAt = 0;
  private motionSpeed = 0;
  private motionMoving = false;

  /** UI 收起散开后，避免仍张开的手掌立刻再次触发 */
  private suppressOpen = false;

  private lastStatusText = '';
  private lastHandAt = 0;
  private hasValidHand = false;
  private handLostRecentered = true;
  /** 低帧率轻量模式：降低检测频率，保住旋转与姿态判定 */
  private lowPower = false;
  private qualityHint: string | null = null;

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly callbacks: GestureCallbacks,
  ) {}

  get isEnabled(): boolean {
    return this.enabled;
  }

  get isAlbumMode(): boolean {
    return this.sceneState !== 'tree';
  }

  get currentSceneState(): GestureSceneState {
    return this.sceneState;
  }

  get isLowPower(): boolean {
    return this.lowPower;
  }

  /**
   * 低帧率下的轻量手势模式：
   * 把检测周期从 16ms 放宽到 ~40ms（约 25fps），
   * MediaPipe 单帧推理与关键点后处理开销接近减半，
   * 旋转仍由滤波补齐，手感不会明显变钝。
   */
  setLowPower(enabled: boolean): void {
    if (this.lowPower === enabled) return;
    this.lowPower = enabled;
    this.lastDetectAt = 0;
    if (!this.enabled) return;
    this.emitStatus(
      enabled
        ? '低帧率 · 手势已切到轻量模式'
        : '手势检测已恢复高精度',
      'info',
    );
  }

  private get detectIntervalMs(): number {
    return this.lowPower
      ? GESTURE.lowPowerDetectIntervalMs
      : GESTURE.detectIntervalMs;
  }

  /** 用户点击后才调用：申请摄像头 + 初始化模型 */
  async enable(): Promise<boolean> {
    if (this.enabled || this.disposed) return this.enabled;
    const token = ++this.loadToken;

    if (!navigator.mediaDevices?.getUserMedia) {
      this.emitStatus('当前环境不支持摄像头（需要 HTTPS 或 localhost）', 'warn');
      this.callbacks.onActiveChange(false);
      return false;
    }

    this.emitStatus('正在启动摄像头…', 'info');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: 'user',
          width: { ideal: GESTURE.detectionWidth },
          height: { ideal: GESTURE.detectionHeight },
        },
      });

      if (token !== this.loadToken || this.disposed) {
        stream.getTracks().forEach((track) => track.stop());
        return false;
      }

      this.stream = stream;
      this.video.srcObject = stream;
      this.video.muted = true;
      await this.video.play();
      if (token !== this.loadToken || this.disposed) {
        this.releaseCamera();
        return false;
      }
    } catch {
      this.releaseCamera();
      this.emitStatus('摄像头不可用，已回退到拖拽操作', 'warn');
      this.callbacks.onActiveChange(false);
      return false;
    }

    this.emitStatus('正在加载手势模型…', 'info');

    try {
      const landmarker = await this.createLandmarker(token);
      if (token !== this.loadToken || this.disposed) {
        landmarker?.close();
        this.releaseCamera();
        return false;
      }
      if (!landmarker) throw new Error('landmarker init failed');
      this.landmarker = landmarker;
    } catch {
      this.releaseCamera();
      this.landmarker = null;
      this.emitStatus('手势模型加载失败，已回退到拖拽操作', 'warn');
      this.callbacks.onActiveChange(false);
      return false;
    }

    this.enabled = true;
    this.paused = false;
    this.sceneState = 'tree';
    this.handVisible = false;
    this.hasValidHand = false;
    this.handLostRecentered = true;
    this.resetMotion();
    this.resetPoseTracking();
    this.callbacks.onActiveChange(true);
    this.emitStatus('移动手掌旋转 · 张开心形 · V 文字 · 握拳回树', 'ok');
    this.loop();
    return true;
  }

  /** 关闭摄像头、停止检测、释放模型 */
  disable(): void {
    this.loadToken++;
    this.enabled = false;
    this.paused = false;
    cancelAnimationFrame(this.rafId);

    this.landmarker?.close();
    this.landmarker = null;
    this.releaseCamera();

    this.sceneState = 'tree';
    this.handVisible = false;
    this.hasValidHand = false;
    this.handLostRecentered = true;
    this.suppressOpen = false;
    this.qualityHint = null;
    this.callbacks.onQuality?.(null);
    this.resetMotion();
    this.resetPoseTracking();

    this.lastStatusText = '';
    this.callbacks.onActiveChange(false);
    this.callbacks.onTrack?.({
      landmarks: null,
      analysis: null,
      pose: 'neutral',
      stableProgress: 0,
      mode: 'tree',
      sceneState: 'tree',
      hasHand: false,
    });
    this.emitStatus('手势已关闭', 'info');
  }

  /** 主界面点击“散开”时进入散开模式（按钮兜底） */
  enterAlbumMode(shape: ScatterShape = 'heart'): void {
    if (this.sceneState !== 'tree') return;
    this.sceneState = shape;
    this.lastPlaybackPose = null;
    this.suppressOpen = false;
    this.lastActionAt = performance.now();
    this.resetPoseTracking();
    this.emitStatus(this.scatterStatus(), 'ok');
  }

  /** 主界面点击“回到树形”时同步状态 */
  exitAlbumMode(): void {
    if (this.sceneState === 'tree') return;
    this.sceneState = 'tree';
    this.lastPlaybackPose = null;
    this.suppressOpen = true;
    this.lastActionAt = performance.now();
    this.resetPoseTracking();
    this.emitStatus('已回到树形', 'info');
  }

  /**
   * 主程序切换心形/文字形态时同步上下文。
   * 只更新形态，不影响当前轮播手势。
   */
  setSceneState(state: GestureSceneState): void {
    if (this.sceneState === state) return;
    this.sceneState = state;
  }

  private get mode(): GestureMode {
    return this.sceneState === 'tree' ? 'tree' : 'album';
  }

  private scatterStatus(): string {
    return `${this.sceneState === 'heart' ? '心形' : '文字'} · 张开/V 交替播放 · 握拳回树`;
  }

  /** WebGL 上下文丢失时暂停检测循环 */
  pause(): void {
    if (!this.enabled || this.paused) return;
    this.paused = true;
    cancelAnimationFrame(this.rafId);
  }

  /** 上下文恢复后继续检测 */
  resume(): void {
    if (!this.enabled || !this.paused || this.disposed) return;
    this.paused = false;
    this.lastDetectAt = 0;
    this.hasValidHand = false;
    this.handLostRecentered = true;
    this.resetMotion();
    this.resetPoseTracking();
    this.loop();
  }

  dispose(): void {
    this.disposed = true;
    this.disable();
  }

  /**
   * 测试 / 调试用：绕过摄像头直接喂一帧关键点。
   * 不改变摄像头状态，仅复用 handleResult 的状态机。
   */
  ingestLandmarks(
    landmarks: readonly HandLandmark[] | null,
    now = performance.now(),
  ): void {
    const result = {
      landmarks: landmarks ? [landmarks] : [],
    } as unknown as HandLandmarkerResult;
    this.handleResult(result, now);
  }

  private async createLandmarker(
    token: number,
  ): Promise<HandLandmarker | null> {
    const vision = await this.loadVision();
    if (token !== this.loadToken) return null;

    const localModel = new URL(GESTURE.modelPath, document.baseURI).toString();
    const attempts: { model: string; delegate: 'GPU' | 'CPU' }[] = [
      { model: localModel, delegate: 'GPU' },
      { model: localModel, delegate: 'CPU' },
      { model: GESTURE.modelFallbackUrl, delegate: 'GPU' },
      { model: GESTURE.modelFallbackUrl, delegate: 'CPU' },
    ];

    let lastError: unknown = null;
    for (const attempt of attempts) {
      if (token !== this.loadToken) return null;
      try {
        return await HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: attempt.model,
            delegate: attempt.delegate,
          },
          runningMode: 'VIDEO',
          numHands: GESTURE.numHands,
          minHandDetectionConfidence: GESTURE.minConfidence,
          minHandPresenceConfidence: GESTURE.minConfidence,
          minTrackingConfidence: GESTURE.minConfidence,
        });
      } catch (error) {
        lastError = error;
      }
    }

    throw lastError ?? new Error('HandLandmarker 初始化失败');
  }

  private async loadVision() {
    const localWasm = new URL(
      `${GESTURE.wasmPath.replace(/\/$/, '')}/`,
      document.baseURI,
    ).toString();
    try {
      return await FilesetResolver.forVisionTasks(localWasm);
    } catch {
      // 本地 wasm 未复制时回退到 CDN，保证开箱可用
      return FilesetResolver.forVisionTasks(GESTURE.wasmFallbackUrl);
    }
  }

  private loop = (): void => {
    if (!this.enabled || this.paused || this.disposed) return;
    this.rafId = requestAnimationFrame(this.loop);

    const video = this.video;
    if (!this.landmarker || video.readyState < 2 || video.videoWidth === 0) {
      return;
    }

    const now = performance.now();
    if (now - this.lastDetectAt < this.detectIntervalMs) return;
    this.lastDetectAt = now;

    try {
      const result = this.landmarker.detectForVideo(video, now);
      this.handleResult(result, now);
    } catch {
      this.emitStatus('手势识别暂时不稳定…', 'warn');
    }
  };

  private handleResult(
    result: HandLandmarkerResult,
    now: number,
  ): void {
    const landmarks = result.landmarks?.[0];

    if (!landmarks || landmarks.length < 21) {
      this.handleSignalLoss(now, '未检测到手');
      return;
    }

    const analysis = analyzeHand(landmarks);
    if (!analysis) {
      this.handleSignalLoss(now, '关键点缺失');
      return;
    }

    this.lastHandAt = now;
    this.hasValidHand = true;
    this.handLostRecentered = false;
    this.updateQuality(analysis);

    if (!this.handVisible) {
      this.handVisible = true;
      this.hasPalmPrev = false;
      this.filterX.reset();
      this.filterY.reset();
      this.resetMotion();
      this.emitStatus(
        this.sceneState === 'tree'
          ? '已识别到手 · 移动手掌旋转 · 张开/V/握拳'
          : this.scatterStatus(),
        'ok',
      );
    }

    // 先更新手掌滤波/速度，运动门控据此决定是否允许离散手势触发。
    this.updateMotion(analysis, now);
    this.updatePose(analysis, now);
    this.updateRotation(analysis, now);
    this.emitTrack(landmarks, analysis, now);
  }

  /**
   * 关键点丢失时的缓冲：
   * - 500ms 内只暂停旋转更新，保持相机当前朝向；
   * - 超过 500ms 才平滑回正，并重置姿态与运动门控。
   */
  private handleSignalLoss(now: number, text: string): void {
    this.resetMotion();
    this.updateQuality(null);
    this.callbacks.onTrack?.({
      landmarks: null,
      analysis: null,
      pose: 'neutral',
      stableProgress: 0,
      mode: this.mode,
      sceneState: this.sceneState,
      hasHand: false,
    });

    if (!this.hasValidHand) {
      if (this.handVisible) {
        this.handVisible = false;
      }
      return;
    }

    const elapsed = now - this.lastHandAt;
    if (elapsed < GESTURE.handLostHoldMs) {
      if (this.handVisible) {
        this.handVisible = false;
        this.emitStatus(`${text} · 短暂保持视角`, 'info');
      }
      return;
    }

    if (this.handLostRecentered) return;
    this.handLostRecentered = true;
    this.resetPoseTracking();
    this.filterX.reset();
    this.filterY.reset();
    this.callbacks.onRecenter?.();
    this.emitStatus('手势丢失 · 视角平滑回正', 'info');
  }

  private updateQuality(analysis: PoseAnalysis | null): void {
    let hint: string | null = null;
    if (!analysis) {
      hint = '把整只手放进画面中央';
    } else if (analysis.handScale < 0.085) {
      hint = '手离镜头远一点';
    } else if (analysis.handScale > 0.5) {
      hint = '手离镜头近一点';
    }
    if (hint === this.qualityHint) return;
    this.qualityHint = hint;
    this.callbacks.onQuality?.(hint);
  }

  private updatePose(analysis: PoseAnalysis, now: number): void {
    const pose = analysis.pose;

    if (pose !== 'open') this.suppressOpen = false;

    // 迟滞：已 latch 的姿态只有分数跌破 poseExit 并持续 poseExitMs 才解除，
    // 避免姿态在阈值附近抖动时重复触发。
    if (this.latchedPose) {
      const latchedScore = analysis.scores[this.latchedPose];
      // 已 latch 的姿态分数跌破退出阈值，或识别到一个明确不同的姿态，
      // 持续 poseExitMs 后都解除 latch。后者避免“张开 → V”时 V 手的
      // openScore 恰好停在 0.5 附近而永远无法切换。
      const switchedPose =
        pose !== 'neutral' && pose !== this.latchedPose;
      if (switchedPose || latchedScore < GESTURE.poseExit) {
        if (this.poseExitSince === 0) {
          this.poseExitSince = now;
        } else if (now - this.poseExitSince >= GESTURE.poseExitMs) {
          this.latchedPose = null;
          this.poseExitSince = 0;
        }
      } else {
        this.poseExitSince = 0;
      }
    } else {
      this.poseExitSince = 0;
    }

    // 运动门控：手掌在旋转/移动时不触发离散动作，避免误散开、误切歌。
    if (this.motionMoving) {
      this.poseCandidate = pose;
      this.poseSince = now;
      this.stableFrames = 0;
      return;
    }

    if (pose !== this.poseCandidate) {
      this.poseCandidate = pose;
      this.poseSince = now;
      this.stableFrames = 1;
      return;
    }
    this.stableFrames += 1;

    if (this.latchedPose) return;

    const stable =
      now - this.poseSince >= GESTURE.poseStableMs &&
      this.stableFrames >= GESTURE.stableFrames;
    if (!stable || now - this.lastActionAt < GESTURE.poseCooldownMs) {
      return;
    }

    switch (pose) {
      case 'open': {
        if (this.sceneState === 'tree') {
          if (this.suppressOpen) return;
          this.triggerScatter('heart', now);
          return;
        }
        this.playNextOnSwitch('open', now);
        return;
      }
      case 'v': {
        if (this.sceneState === 'tree') {
          if (this.suppressOpen) return;
          this.triggerScatter('text', now);
          return;
        }
        this.playNextOnSwitch('v', now);
        return;
      }
      case 'fist': {
        // 树状态已经是目标状态，不在树状态触发重置，避免旋转时被握拳打断
        if (this.sceneState !== 'tree') {
          this.resetToTree(now, 'fist', '已回到圣诞树 · 移动手掌旋转');
        }
        return;
      }
      case 'neutral':
        return;
    }
  }

  /**
   * 散开轮播：只有 open↔V 切换才前进一张。
   * 保持同一手势不重复；neutral 不推进。
   */
  private playNextOnSwitch(pose: 'open' | 'v', now: number): void {
    if (this.lastPlaybackPose === pose) {
      // 保持当前手势：latch 住，避免每帧重复进入稳定判定
      this.latchedPose = pose;
      return;
    }
    this.lastPlaybackPose = pose;
    this.latchedPose = pose;
    this.lastActionAt = now;
    this.rotationLockUntil = now + GESTURE.gestureRotationLockMs;
    this.emitStatus('播放下一张照片', 'ok');
    this.callbacks.onPlayNext();
  }

  /** 从树状态散开：open 固定心形，V 固定文字 */
  private triggerScatter(shape: ScatterShape, now: number): void {
    const entryPose: 'open' | 'v' = shape === 'heart' ? 'open' : 'v';
    this.sceneState = shape;
    this.lastPlaybackPose = entryPose;
    this.latchedPose = entryPose;
    this.lastActionAt = now;
    this.rotationLockUntil = now + GESTURE.gestureRotationLockMs;
    this.hasPalmPrev = false;
    this.emitStatus(this.scatterStatus(), 'ok');
    this.callbacks.onBloom(shape);
  }

  /** 回到树形：握拳退出 */
  private resetToTree(
    now: number,
    latch: DiscretePose,
    status: string,
  ): void {
    this.sceneState = 'tree';
    this.lastPlaybackPose = null;
    this.latchedPose = latch;
    this.lastActionAt = now;
    this.rotationLockUntil = now + GESTURE.gestureRotationLockMs;
    this.hasPalmPrev = false;
    this.emitStatus(status, 'ok');
    this.callbacks.onReset();
  }

  /**
   * 手掌移动速度：用于运动门控。使用 One Euro 后的掌心坐标，
   * 移动中只旋转，不触发散开/切换/握拳/捏合。
   */
  private updateMotion(analysis: PoseAnalysis, now: number): void {
    const time = now / 1000;
    this.filteredPalmX = this.filterX.filter(analysis.palmX, time);
    this.filteredPalmY = this.filterY.filter(analysis.palmY, time);

    if (this.motionPrevAt === 0) {
      this.motionPrevX = this.filteredPalmX;
      this.motionPrevY = this.filteredPalmY;
      this.motionPrevAt = now;
      this.motionSpeed = 0;
      this.motionMoving = false;
      return;
    }

    const dt = Math.max(1 / 120, (now - this.motionPrevAt) / 1000);
    const dx = this.filteredPalmX - this.motionPrevX;
    const dy = this.filteredPalmY - this.motionPrevY;
    const instantSpeed = Math.hypot(dx, dy) / dt;
    this.motionPrevX = this.filteredPalmX;
    this.motionPrevY = this.filteredPalmY;
    this.motionPrevAt = now;

    const alpha = 1 - Math.exp(-8 * dt);
    this.motionSpeed += (instantSpeed - this.motionSpeed) * alpha;
    this.motionMoving = this.motionSpeed > GESTURE.motionGateSpeed;
  }

  private resetMotion(): void {
    this.motionPrevAt = 0;
    this.motionSpeed = 0;
    this.motionMoving = false;
  }

  /**
   * 任意姿态都可以旋转；只有姿态触发后的短暂锁定会暂停。
   * 靠近画面边缘时旋转平滑衰减。
   */
  private updateRotation(analysis: PoseAnalysis, now: number): void {
    if (
      this.sceneState !== 'tree' ||
      now < this.rotationLockUntil
    ) {
      this.hasPalmPrev = false;
      return;
    }

    const aspect =
      this.video.videoWidth / Math.max(1, this.video.videoHeight);
    const filteredX = this.filteredPalmX;
    const filteredY = this.filteredPalmY;

    if (!this.hasPalmPrev) {
      this.prevX = filteredX;
      this.prevY = filteredY;
      this.hasPalmPrev = true;
      return;
    }

    const dx = (filteredX - this.prevX) * aspect;
    const dy = filteredY - this.prevY;
    this.prevX = filteredX;
    this.prevY = filteredY;

    // 边缘柔和衰减：越靠近画面边缘，旋转越慢，但不会突然失去控制
    const edge = Math.min(
      analysis.palmX,
      1 - analysis.palmX,
      analysis.palmY,
      1 - analysis.palmY,
    );
    const edgeFactor = clamp01(edge / GESTURE.edgeSoftness);
    if (edgeFactor <= 0.001) return;

    const moveX = dx * edgeFactor;
    const moveY = dy * edgeFactor;
    const deadzone = GESTURE.rotationDeadzone;
    if (Math.abs(moveX) <= deadzone && Math.abs(moveY) <= deadzone) {
      return;
    }

    this.callbacks.onRotate(
      moveX * GESTURE.rotateSensitivityX,
      moveY * GESTURE.rotateSensitivityY,
    );
  }

  private emitTrack(
    landmarks: readonly HandLandmark[],
    analysis: PoseAnalysis,
    now: number,
  ): void {
    const pose = analysis.pose;
    let stableProgress = 0;
    if (this.latchedPose && pose === this.latchedPose) {
      stableProgress = 1;
    } else if (pose !== 'neutral' && !this.latchedPose) {
      stableProgress = Math.min(
        clamp01((now - this.poseSince) / GESTURE.poseStableMs),
        clamp01(this.stableFrames / GESTURE.stableFrames),
      );
    }

    this.callbacks.onTrack?.({
      landmarks,
      analysis,
      pose,
      stableProgress,
      mode: this.mode,
      sceneState: this.sceneState,
      hasHand: true,
    });
  }

  private resetPoseTracking(): void {
    this.poseCandidate = null;
    this.poseSince = 0;
    this.stableFrames = 0;
    this.latchedPose = null;
    this.poseExitSince = 0;
    this.lastActionAt = 0;
    this.hasPalmPrev = false;
    this.resetMotion();
  }

  private releaseCamera(): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    if (this.video.srcObject) {
      this.video.srcObject = null;
    }
  }

  private emitStatus(text: string, tone: GestureTone = 'info'): void {
    if (text === this.lastStatusText) return;
    this.lastStatusText = text;
    this.callbacks.onStatus(text, tone);
  }
}