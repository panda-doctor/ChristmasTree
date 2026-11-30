import type { QualityTier } from './config';

/**
 * 启动时一次性判定设备档位。
 * 之后的渲染代码只读档位预算，不直接判断 isMobile，方便统一调参。
 *
 * URL 参数 ?tier=high|mid|low 可强制指定，便于真机与低端机验证。
 */
export function detectTier(): QualityTier {
  const forced = new URLSearchParams(window.location.search).get('tier');
  if (forced === 'high' || forced === 'mid' || forced === 'low') {
    return forced;
  }

  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean };
  };

  const cores = nav.hardwareConcurrency || 4;
  const memory = nav.deviceMemory || 4;
  const saveData = nav.connection?.saveData === true;
  const coarsePointer = window.matchMedia('(pointer: coarse)').matches;
  const mobileUA = /Android|iPhone|iPad|iPod|HarmonyOS|Mobile/i.test(
    nav.userAgent,
  );
  const isMobile = coarsePointer || mobileUA;

  // 省流量模式直接走最低档
  if (saveData) return 'low';

  if (!isMobile) {
    // 桌面端：核心数过少的老机器降为中档
    return cores >= 4 ? 'high' : 'mid';
  }

  // 手机端：低核心 / 低内存 / 老机型 -> low，其余 -> mid
  if (cores <= 4 || memory <= 2) return 'low';
  return 'mid';
}

export function tierLabel(tier: QualityTier): string {
  switch (tier) {
    case 'high':
      return '画质 · 高';
    case 'mid':
      return '画质 · 标准';
    default:
      return '画质 · 流畅';
  }
}

export const prefersReducedMotion = (): boolean =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;
