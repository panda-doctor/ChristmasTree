import type { HandLandmark, HandPose } from './poses';
import type { TrackingFrame } from './controller';

/** MediaPipe 手部 21 点的骨架连接 */
const CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const FINGERTIPS = [4, 8, 12, 16, 20];

const POSE_COLORS: Record<HandPose, string> = {
  open: 'rgba(74, 222, 128, 0.95)',
  fist: 'rgba(251, 191, 36, 0.95)',
  v: 'rgba(192, 132, 252, 0.95)',
  three: 'rgba(45, 212, 191, 0.95)',
  neutral: 'rgba(226, 232, 240, 0.85)',
};

/**
 * 在摄像头预览上绘制手部骨架。
 * 预览视频用 CSS 镜像 + object-fit: cover，这里按同样的裁剪/镜像规则
 * 把归一化关键点映射到 canvas，保证骨架和手完全重合。
 */
export class GestureOverlay {
  private readonly ctx: CanvasRenderingContext2D | null;
  private dpr = 1;
  private width = 0;
  private height = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly video: HTMLVideoElement,
  ) {
    this.ctx = canvas.getContext('2d');
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.dpr = dpr;
    this.width = Math.round(rect.width * dpr);
    this.height = Math.round(rect.height * dpr);
    if (
      this.canvas.width !== this.width ||
      this.canvas.height !== this.height
    ) {
      this.canvas.width = this.width;
      this.canvas.height = this.height;
    }
  }

  clear(): void {
    if (!this.ctx || this.width === 0) return;
    this.ctx.clearRect(0, 0, this.width, this.height);
  }

  draw(frame: TrackingFrame | null): void {
    const ctx = this.ctx;
    if (!ctx) return;
    if (this.width === 0 || this.height === 0) this.resize();
    if (this.width === 0 || this.height === 0) return;

    ctx.clearRect(0, 0, this.width, this.height);
    const landmarks = frame?.landmarks;
    const secondary = frame?.secondaryLandmarks ?? [];
    if (
      (!landmarks || landmarks.length < 21) &&
      secondary.length === 0
    ) {
      return;
    }

    const videoWidth = this.video.videoWidth || 640;
    const videoHeight = this.video.videoHeight || 480;
    const scale = Math.max(
      this.width / videoWidth,
      this.height / videoHeight,
    );
    const drawWidth = videoWidth * scale;
    const drawHeight = videoHeight * scale;
    const offsetX = (this.width - drawWidth) / 2;
    const offsetY = (this.height - drawHeight) / 2;

    // 视频是水平镜像显示的，骨架也要镜像
    const map = (landmark: HandLandmark) => ({
      x: offsetX + (1 - landmark.x) * drawWidth,
      y: offsetY + landmark.y * drawHeight,
    });
    const dpr = this.dpr;

    const drawSkeleton = (
      points: { x: number; y: number }[],
      color: string,
      alpha: number,
      width: number,
      shadowBlur: number,
    ): void => {
      if (points.length < 21) return;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = Math.max(1, width * dpr);
      ctx.shadowColor = shadowBlur > 0 ? color : 'transparent';
      ctx.shadowBlur = shadowBlur * dpr;

      for (const [from, to] of CONNECTIONS) {
        ctx.beginPath();
        ctx.moveTo(points[from].x, points[from].y);
        ctx.lineTo(points[to].x, points[to].y);
        ctx.stroke();
      }

      ctx.shadowBlur = 0;
      for (let i = 0; i < points.length; i++) {
        const radius = FINGERTIPS.includes(i) ? 3.2 * dpr : 2.1 * dpr;
        ctx.beginPath();
        ctx.arc(points[i].x, points[i].y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    };

    // 副手先画、降灰且不发光；主手后画，确保视觉焦点只在主手
    for (const hand of secondary) {
      drawSkeleton(
        hand.map(map),
        'rgba(198, 204, 224, 0.9)',
        0.26,
        1.1,
        0,
      );
    }

    if (!landmarks || landmarks.length < 21) return;
    drawSkeleton(
      landmarks.map(map),
      POSE_COLORS[frame?.pose ?? 'neutral'],
      0.9,
      1.6,
      6,
    );
  }
}