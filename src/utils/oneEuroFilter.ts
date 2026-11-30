/**
 * One Euro Filter：低速时重平滑、快速移动时低延迟。
 * 手势旋转用它替代固定 EMA，兼顾“静止不抖”和“移动跟手”。
 */
export class OneEuroFilter {
  private xPrev: number | null = null;
  private dxPrev = 0;
  private tPrev = 0;

  constructor(
    private readonly minCutoff = 1.1,
    private readonly beta = 0.015,
    private readonly dCutoff = 1.0,
  ) {}

  reset(): void {
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = 0;
  }

  filter(value: number, timestampSeconds: number): number {
    if (this.xPrev === null) {
      this.xPrev = value;
      this.tPrev = timestampSeconds;
      return value;
    }

    const dt = Math.max(1 / 240, timestampSeconds - this.tPrev);
    this.tPrev = timestampSeconds;

    const delta = (value - this.xPrev) / dt;
    const filteredDelta = this.lowpass(
      delta,
      this.dxPrev,
      this.alpha(this.dCutoff, dt),
    );
    this.dxPrev = filteredDelta;

    const cutoff = this.minCutoff + this.beta * Math.abs(filteredDelta);
    const filtered = this.lowpass(
      value,
      this.xPrev,
      this.alpha(cutoff, dt),
    );
    this.xPrev = filtered;
    return filtered;
  }

  private alpha(cutoff: number, dt: number): number {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }

  private lowpass(value: number, previous: number, alpha: number): number {
    return alpha * value + (1 - alpha) * previous;
  }
}