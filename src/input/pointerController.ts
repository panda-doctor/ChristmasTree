import { INPUT } from '../config';

export interface PointerControllerOptions {
  /** 旋转增量（CSS 像素） */
  onRotate: (dx: number, dy: number) => void;
  /** 未拖拽的点击 / 轻触，坐标用于记忆星射线检测 */
  onTap: (clientX: number, clientY: number, pointerType: string) => void;
  /** 拖拽开始 / 结束，用于暂停自动旋转 */
  onDragStateChange?: (dragging: boolean) => void;
}

interface PointerRecord {
  x: number;
  y: number;
  startX: number;
  startY: number;
  dragged: boolean;
}

/**
 * 统一鼠标 / 触摸输入。
 * - pointerId 区分手指，setPointerCapture 保证滑出 canvas 后仍能继续拖拽
 * - 拖拽距离超过阈值后，抬手不再触发点击，避免误开照片
 * - 场景层只收到“旋转增量”和“点击坐标”两类信号
 */
export class PointerController {
  private readonly pointers = new Map<number, PointerRecord>();
  private activePointerId: number | null = null;
  private disposed = false;

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (this.disposed) return;

    // 只响应主键鼠标 / 触摸 / 手写笔
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (INPUT.singlePointerOnly && this.activePointerId !== null) {
      // 双指时忽略第二根手指，避免画面抖动
      return;
    }

    this.activePointerId = event.pointerId;
    this.pointers.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
      startX: event.clientX,
      startY: event.clientY,
      dragged: false,
    });

    try {
      this.element.setPointerCapture(event.pointerId);
    } catch {
      // 某些旧浏览器不支持捕获，仍可依赖 window 上的 move 事件
    }

    event.preventDefault();
    this.options.onDragStateChange?.(true);
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (this.disposed) return;
    if (event.pointerId !== this.activePointerId) return;

    const record = this.pointers.get(event.pointerId);
    if (!record) return;

    const dx = event.clientX - record.x;
    const dy = event.clientY - record.y;
    record.x = event.clientX;
    record.y = event.clientY;

    if (
      !record.dragged &&
      Math.hypot(
        event.clientX - record.startX,
        event.clientY - record.startY,
      ) > INPUT.dragThreshold
    ) {
      record.dragged = true;
    }

    if (dx !== 0 || dy !== 0) {
      this.options.onRotate(dx, dy);
    }

    event.preventDefault();
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.activePointerId) return;
    const record = this.pointers.get(event.pointerId);

    // 没有拖拽才算点击；触摸、鼠标、手写笔都支持
    if (
      record &&
      !record.dragged &&
      (event.pointerType !== 'mouse' || event.button === 0)
    ) {
      this.options.onTap(event.clientX, event.clientY, event.pointerType);
    }

    this.endPointer(event.pointerId);
  };

  private readonly onPointerCancel = (event: PointerEvent): void => {
    if (event.pointerId !== this.activePointerId) return;
    this.endPointer(event.pointerId);
  };

  private readonly onLostCapture = (event: PointerEvent): void => {
    if (event.pointerId !== this.activePointerId) return;
    this.endPointer(event.pointerId);
  };

  private readonly onContextMenu = (event: MouseEvent): void => {
    // 长按 / 右键不弹出菜单，保持沉浸感
    event.preventDefault();
  };

  constructor(
    private readonly element: HTMLCanvasElement,
    private readonly options: PointerControllerOptions,
  ) {
    element.addEventListener('pointerdown', this.onPointerDown, {
      passive: false,
    });
    element.addEventListener('pointermove', this.onPointerMove, {
      passive: false,
    });
    element.addEventListener('pointerup', this.onPointerUp);
    element.addEventListener('pointercancel', this.onPointerCancel);
    element.addEventListener('lostpointercapture', this.onLostCapture);
    element.addEventListener('contextmenu', this.onContextMenu);
  }

  private endPointer(pointerId: number): void {
    // 先清空 activePointerId，避免 releasePointerCapture 触发的
    // lostpointercapture 再次进入 endPointer。
    this.activePointerId = null;
    this.pointers.delete(pointerId);
    try {
      if (this.element.hasPointerCapture(pointerId)) {
        this.element.releasePointerCapture(pointerId);
      }
    } catch {
      // ignore
    }
    this.options.onDragStateChange?.(false);
  }

  dispose(): void {
    this.disposed = true;
    this.element.removeEventListener('pointerdown', this.onPointerDown);
    this.element.removeEventListener('pointermove', this.onPointerMove);
    this.element.removeEventListener('pointerup', this.onPointerUp);
    this.element.removeEventListener('pointercancel', this.onPointerCancel);
    this.element.removeEventListener('lostpointercapture', this.onLostCapture);
    this.element.removeEventListener('contextmenu', this.onContextMenu);
    this.pointers.clear();
    this.activePointerId = null;
  }
}
