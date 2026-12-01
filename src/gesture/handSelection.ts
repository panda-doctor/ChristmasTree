import { GESTURE, type PrimaryHand } from '../config';
import type { HandLandmark } from './poses';

/** 一帧中来自 MediaPipe 的原始手部候选 */
export interface HandCandidateInput {
  landmarks: readonly HandLandmark[];
  /** MediaPipe handedness.categoryName；可能为空 */
  handedness?: string | null;
  /** 左右手分类置信度 */
  handednessScore?: number;
}

export interface HandCandidate {
  landmarks: readonly HandLandmark[];
  /** 归一化到用户视角的左右手；无法判断时为 null */
  hand: PrimaryHand | null;
  /** 原始 MediaPipe 标签，仅用于调试 */
  rawHandedness: string | null;
  handednessScore: number;
  /** 镜像预览中的掌心 x，0 左 / 1 右 */
  palmX: number;
}

export interface HandSelection {
  /** 当前主手；主手离场等待接管时为 null */
  primary: HandCandidate | null;
  /** 当前帧所有副手，按检测顺序保留 */
  secondary: HandCandidate[];
  /** 主手刚离开、正在 500ms 等待期 */
  primaryMissing: boolean;
  /** 本帧发生了主手切换（接管），调用方应重置姿态时序 */
  switched: boolean;
  /** 当前锁定的主手身份 */
  primaryHand: PrimaryHand | null;
}

/**
 * handedness 归一化。
 * 本项目把未镜像的原始视频帧送入模型，MediaPipe 输出与用户视角一致；
 * CSS 只镜像预览，不改变模型输入，因此默认不翻转标签。
 */
export function normalizeHandedness(
  label: string | null | undefined,
  swap: boolean,
): PrimaryHand | null {
  if (!label) return null;
  const normalized = label.trim().toLowerCase();
  let hand: PrimaryHand | null = null;
  if (normalized.includes('left')) hand = 'left';
  else if (normalized.includes('right')) hand = 'right';
  if (!hand) return null;
  if (!swap) return hand;
  return hand === 'left' ? 'right' : 'left';
}

function inferHandFromPalm(palmX: number): PrimaryHand {
  // 镜像预览中，用户右手出现在画面右侧
  return palmX >= 0.5 ? 'right' : 'left';
}

function palmXOf(landmarks: readonly HandLandmark[]): number {
  const palm = landmarks[9] ?? landmarks[0];
  return 1 - palm.x;
}

/**
 * 稳定的双手主手选择器：
 * - 双手同时出现时优先右手；
 * - 主手存在时绝不抢占；
 * - 主手离开后等待 handTakeoverMs，再按右手优先重新选择；
 * - 等待期内返回 primary=null，调用方不得把副手送入动作状态机。
 */
export class HandSelector {
  private primaryHandKey: PrimaryHand | null = null;
  private primaryMissingSince = 0;

  constructor(
    private readonly preferredHand: PrimaryHand = GESTURE.primaryHand,
    private readonly takeoverMs: number = GESTURE.handTakeoverMs,
    private readonly swapHandedness: boolean = GESTURE.handednessSwap,
  ) {}

  get activeHand(): PrimaryHand | null {
    return this.primaryHandKey;
  }

  reset(): void {
    this.primaryHandKey = null;
    this.primaryMissingSince = 0;
  }

  select(
    inputs: readonly HandCandidateInput[],
    now: number,
  ): HandSelection {
    const candidates: HandCandidate[] = inputs
      .filter((input) => input.landmarks.length >= 21)
      .map((input) => {
        const raw = input.handedness ?? null;
        const palmX = palmXOf(input.landmarks);
        return {
          landmarks: input.landmarks,
          hand: normalizeHandedness(raw, this.swapHandedness) ??
            inferHandFromPalm(palmX),
          rawHandedness: raw,
          handednessScore: input.handednessScore ?? 0,
          palmX,
        };
      });

    if (candidates.length === 0) {
      if (this.primaryHandKey !== null && this.primaryMissingSince === 0) {
        this.primaryMissingSince = now;
      }
      return {
        primary: null,
        secondary: [],
        primaryMissing: this.primaryHandKey !== null,
        switched: false,
        primaryHand: this.primaryHandKey,
      };
    }

    if (this.primaryHandKey === null) {
      const primary = this.choosePreferred(candidates);
      this.primaryHandKey = primary?.hand ?? null;
      this.primaryMissingSince = 0;
      return this.result(primary, candidates, false, true);
    }

    const primary = candidates.find(
      (candidate) => candidate.hand === this.primaryHandKey,
    );
    if (primary) {
      this.primaryMissingSince = 0;
      return this.result(primary, candidates, false, true);
    }

    if (this.primaryMissingSince === 0) {
      this.primaryMissingSince = now;
    }

    const elapsed = now - this.primaryMissingSince;
    if (elapsed < this.takeoverMs) {
      // 等待期内不把任何副手送入姿态判定
      return {
        primary: null,
        secondary: candidates,
        primaryMissing: true,
        switched: false,
        primaryHand: this.primaryHandKey,
      };
    }

    const next = this.choosePreferred(candidates);
    if (!next) {
      return {
        primary: null,
        secondary: candidates,
        primaryMissing: true,
        switched: false,
        primaryHand: this.primaryHandKey,
      };
    }

    const switched = next.hand !== this.primaryHandKey;
    this.primaryHandKey = next.hand;
    this.primaryMissingSince = 0;
    return this.result(next, candidates, switched, true);
  }

  private choosePreferred(
    candidates: readonly HandCandidate[],
  ): HandCandidate | null {
    if (candidates.length === 0) return null;
    const preferred = candidates.find(
      (candidate) => candidate.hand === this.preferredHand,
    );
    if (preferred) return preferred;

    // 标签不可用时按掌心位置兜底；同侧多手取置信度更高的
    return [...candidates].sort(
      (a, b) => b.handednessScore - a.handednessScore,
    )[0];
  }

  private result(
    primary: HandCandidate | null,
    candidates: readonly HandCandidate[],
    switched: boolean,
    hasPrimary: boolean,
  ): HandSelection {
    return {
      primary,
      secondary: hasPrimary
        ? candidates.filter((candidate) => candidate !== primary)
        : [...candidates],
      primaryMissing: !hasPrimary,
      switched,
      primaryHand: this.primaryHandKey,
    };
  }
}
