export interface WebGLRecoveryHandlers {
  /** 上下文丢失：必须调用 preventDefault，随后停止 RAF 与手势循环 */
  onLost: () => void;
  /** 上下文恢复：重新上传纹理 / 重建后处理 / 恢复循环 */
  onRestored: () => void;
}

/**
 * WebGL 上下文丢失恢复。
 * Three.js 自身会处理一部分状态恢复，但纹理、BufferGeometry 与后处理
 * 的 GPU 资源需要业务层主动标记重新上传，否则容易黑屏。
 */
export function attachWebGLRecovery(
  canvas: HTMLCanvasElement,
  handlers: WebGLRecoveryHandlers,
): () => void {
  const handleLost = (event: Event): void => {
    // 关键：阻止浏览器永久丢弃上下文
    event.preventDefault();
    handlers.onLost();
  };

  const handleRestored = (): void => {
    handlers.onRestored();
  };

  canvas.addEventListener('webglcontextlost', handleLost, false);
  canvas.addEventListener('webglcontextrestored', handleRestored, false);

  return () => {
    canvas.removeEventListener('webglcontextlost', handleLost, false);
    canvas.removeEventListener('webglcontextrestored', handleRestored, false);
  };
}
