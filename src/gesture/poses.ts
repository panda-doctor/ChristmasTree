import { GESTURE } from '../config';

/** MediaPipe 手部 21 个归一化 landmark 的最小结构 */
export interface HandLandmark {
  x: number;
  y: number;
  z?: number;
}

export type HandPose = 'open' | 'fist' | 'v' | 'three' | 'neutral';

/** 离散姿态的得分（0~1），供状态机做迟滞与调试 */
export interface PoseScores {
  open: number;
  fist: number;
  v: number;
  three: number;
}

export interface PoseAnalysis {
  pose: HandPose;
  scores: PoseScores;
  /** 四指 PIP 夹角（度）：食指、中指、无名指、小指 */
  fingerAngles: [number, number, number, number];
  /** 拇指是否伸展，仅用于提示与叠加层，不参与姿态判定 */
  thumbExtended: boolean;
  /** 镜像后的掌心视觉 x（0 左，1 右） */
  palmX: number;
  /** 掌心原始 y（0 上，1 下） */
  palmY: number;
  handScale: number;
  /** 相邻指尖平均距离 / 手掌尺度，与手部朝向无关 */
  spread: number;
  /** 拇指尖到掌心距离 / 手掌尺度，仅作调试 */
  thumbReach: number;
}

const TIP = { thumb: 4, index: 8, middle: 12, ring: 16, pinky: 20 } as const;
const PIP = { thumb: 3, index: 6, middle: 10, ring: 14, pinky: 18 } as const;
const MCP = { thumb: 2, index: 5, middle: 9, ring: 13, pinky: 17 } as const;

/** 食指、中指、无名指、小指的 MCP / PIP / TIP 关节 */
const FINGERS = [
  [MCP.index, PIP.index, TIP.index],
  [MCP.middle, PIP.middle, TIP.middle],
  [MCP.ring, PIP.ring, TIP.ring],
  [MCP.pinky, PIP.pinky, TIP.pinky],
] as const;

function distance(a: HandLandmark, b: HandLandmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function averagePoint(
  landmarks: readonly HandLandmark[],
  ids: readonly number[],
): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (const id of ids) {
    x += landmarks[id].x;
    y += landmarks[id].y;
  }
  return { x: x / ids.length, y: y / ids.length };
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** 平滑阶跃：edge0 处为 0，edge1 处为 1 */
function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge0 === edge1) return value < edge0 ? 0 : 1;
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/** 关节 b 处的夹角，单位度；退化情况返回 0 */
function angleAt(
  a: HandLandmark,
  b: HandLandmark,
  c: HandLandmark,
): number {
  const v1x = a.x - b.x;
  const v1y = a.y - b.y;
  const v2x = c.x - b.x;
  const v2y = c.y - b.y;
  const m1 = Math.hypot(v1x, v1y);
  const m2 = Math.hypot(v2x, v2y);
  if (m1 < 1e-6 || m2 < 1e-6) return 0;
  const cosine = (v1x * v2x + v1y * v2y) / (m1 * m2);
  return (Math.acos(Math.min(1, Math.max(-1, cosine))) * 180) / Math.PI;
}

/**
 * 21 个 landmark -> 张开 / 握拳 / V / 中性。
 *
 * 用 PIP 关节夹角判断手指伸展，而不是“指尖 y 是否高于指根”，
 * 因此手掌旋转、倾斜时不会误判；拇指只提供调试信息，不参与判定。
 */
export function analyzeHand(
  landmarks: readonly HandLandmark[],
): PoseAnalysis | null {
  if (!landmarks || landmarks.length < 21) return null;

  const wrist = landmarks[0];
  const middleMcp = landmarks[MCP.middle];
  const handScale = Math.max(0.035, distance(wrist, middleMcp));
  const palm = averagePoint(landmarks, [0, 5, 9, 13, 17]);

  const angles = FINGERS.map(([mcp, pip, tip]) =>
    angleAt(landmarks[mcp], landmarks[pip], landmarks[tip]),
  );
  // 伸展度与蜷曲度互补，和手掌朝向无关：
  // PIP 夹角 120° 以下视为蜷曲，165° 以上视为完全伸展。
  const extended = angles.map((angle) => smoothstep(120, 165, angle));
  const curled = extended.map((value) => 1 - value);

  const tips = [
    landmarks[TIP.index],
    landmarks[TIP.middle],
    landmarks[TIP.ring],
    landmarks[TIP.pinky],
  ];
  const spread =
    (distance(tips[0], tips[1]) +
      distance(tips[1], tips[2]) +
      distance(tips[2], tips[3])) /
    3 /
    handScale;
  const spreadScore = smoothstep(0.18, 0.4, spread);

  const average = (values: readonly number[]): number =>
    values.reduce((sum, value) => sum + value, 0) / values.length;

  const openScore =
    average(extended) * (0.6 + 0.4 * spreadScore);

  // 指尖离掌心越近，握拳分越高；与手指蜷曲度一起决定拳头的可信度
  const tipCloseness = tips.map((tip) => {
    const ratio = distance(tip, palm) / handScale;
    return smoothstep(1.0, 0.7, ratio);
  });
  // 握拳必须四指都蜷曲：用最小值而不是均值，避免“V”被读成拳头
  const fistScore =
    0.65 * Math.min(...curled) + 0.35 * average(tipCloseness);

  const thumbAngle = angleAt(
    landmarks[MCP.thumb],
    landmarks[PIP.thumb],
    landmarks[TIP.thumb],
  );
  const thumbExtended = thumbAngle > 140;
  const thumbTip = landmarks[TIP.thumb];
  const thumbReach = distance(thumbTip, palm) / handScale;

  // V / 剪刀手：食指 + 中指伸展，无名指 + 小指蜷曲，且两指分开。
  const fingerGap = distance(tips[0], tips[1]) / handScale;
  const vScore =
    Math.min(extended[0], extended[1]) *
    Math.min(curled[2], curled[3]) *
    smoothstep(0.12, 0.3, fingerGap);

  // 三指：食指 + 中指 + 无名指伸展，小指蜷曲；与张开/V 明显区分。
  const threeScore =
    Math.min(extended[0], extended[1], extended[2]) * curled[3];

  const scores: PoseScores = {
    open: openScore,
    fist: fistScore,
    v: vScore,
    three: threeScore,
  };

  // 选最高分；若前两名太接近则保持 neutral，避免在边界姿态间来回误触。
  const enter = GESTURE.poseEnter;
  const candidates: Array<{
    pose: Exclude<HandPose, 'neutral'>;
    score: number;
  }> = [
    { pose: 'v', score: vScore },
    { pose: 'three', score: threeScore },
    { pose: 'fist', score: fistScore },
    { pose: 'open', score: openScore },
  ];
  let best: { pose: Exclude<HandPose, 'neutral'>; score: number } | null =
    null;
  let secondScore = 0;
  for (const candidate of candidates) {
    if (candidate.score < enter[candidate.pose]) continue;
    if (!best || candidate.score > best.score) {
      if (best) secondScore = Math.max(secondScore, best.score);
      best = candidate;
    } else {
      secondScore = Math.max(secondScore, candidate.score);
    }
  }

  let pose: HandPose = 'neutral';
  if (best && best.score - secondScore >= GESTURE.poseMargin) {
    pose = best.pose;
  }

  return {
    pose,
    scores,
    fingerAngles: angles as [number, number, number, number],
    thumbExtended,
    // 视频预览做了水平镜像，视觉坐标需要翻转 x
    palmX: 1 - palm.x,
    palmY: palm.y,
    handScale,
    spread,
    thumbReach,
  };
}