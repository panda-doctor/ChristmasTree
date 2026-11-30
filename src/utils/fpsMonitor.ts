export interface FpsMonitorConfig {
  readonly sampleWindowMs: number;
  readonly lowFps: number;
  readonly lowDurationMs: number;
  readonly warmupMs: number;
  readonly maxDegradeSteps: number;
}

/**
 * 运行时 FPS 监控。
 * 连续 2 秒低于 45fps 才触发降级，并限制最多降级次数，
 * 避免画面因为瞬时抖动而突然跳档。
 */
export class FpsMonitor {
  private frames = 0;
  private windowMs = 0;
  private elapsedMs = 0;
  private lowMs = 0;
  private level = 0;
  private lastFps = 60;
  private stopped = false;

  constructor(
    private readonly config: FpsMonitorConfig,
    private readonly onDegrade: (level: number, fps: number) => void,
  ) {}

  get fps(): number {
    return this.lastFps;
  }

  get degradeLevel(): number {
    return this.level;
  }

  tick(deltaSeconds: number): void {
    if (this.stopped) return;

    const deltaMs = Math.min(deltaSeconds, 0.1) * 1000;
    this.elapsedMs += deltaMs;
    this.windowMs += deltaMs;
    this.frames++;

    if (this.windowMs < this.config.sampleWindowMs) return;

    const fps = (this.frames * 1000) / this.windowMs;
    this.lastFps = fps;
    this.frames = 0;
    this.windowMs = 0;

    // 启动预热：跳过着色器编译 / 纹理上传造成的低帧
    if (this.elapsedMs < this.config.warmupMs) {
      this.lowMs = 0;
      return;
    }

    if (fps < this.config.lowFps) {
      this.lowMs += this.config.sampleWindowMs;
    } else {
      this.lowMs = 0;
    }

    if (
      this.lowMs >= this.config.lowDurationMs &&
      this.level < this.config.maxDegradeSteps
    ) {
      this.level++;
      this.lowMs = 0;
      this.onDegrade(this.level, fps);
      if (this.level >= this.config.maxDegradeSteps) {
        this.stopped = true;
      }
    }
  }

  reset(): void {
    this.frames = 0;
    this.windowMs = 0;
    this.elapsedMs = 0;
    this.lowMs = 0;
  }
}
