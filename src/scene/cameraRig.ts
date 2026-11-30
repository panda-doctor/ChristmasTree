import * as THREE from 'three';
import { CAMERA } from '../config';

const clamp = (value: number, min: number, max: number): number =>
  value < min ? min : value > max ? max : value;

/**
 * 树体旋转 + 相机俯仰。
 * - 水平拖拽旋转 treeRoot，而不是旋转相机：星空保持固定，不跟着树转
 * - 垂直拖拽只改变相机仰角，制造轻微俯视 / 仰视
 * - 竖屏按宽高比拉远相机，避免树被水平裁边
 * - 照片展开时暂停自动旋转，方便阅读
 */
export class CameraRig {
  private yaw = CAMERA.initialYaw;
  private targetYaw = CAMERA.initialYaw;
  private elevation = CAMERA.initialElevation;
  private targetElevation = CAMERA.initialElevation;
  private distance = CAMERA.baseDistance;
  /** 竖屏时抬高视线目标，把树整体下移，给顶部 HUD 让位 */
  private portraitLift = 0;
  private idleTime = CAMERA.idleResumeDelay;
  private dragging = false;
  private hold = false;
  private locked = false;
  private savedYaw = CAMERA.initialYaw;
  private savedElevation = CAMERA.initialElevation;
  private reducedMotion: boolean;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly treeRoot: THREE.Object3D,
    reducedMotion: boolean,
  ) {
    this.reducedMotion = reducedMotion;
    this.applyCamera();
    this.treeRoot.rotation.y = this.yaw;
  }

  /** 鼠标 / 触摸拖拽：像素增量，水平旋转树 */
  orbitByPixels(dx: number, dy: number): void {
    if (this.locked) return;
    this.targetYaw += dx * CAMERA.dragYawSensitivity;
    this.targetElevation = clamp(
      this.targetElevation - dy * CAMERA.dragElevationSensitivity,
      CAMERA.minElevation,
      CAMERA.maxElevation,
    );
    this.idleTime = 0;
  }

  /** 手势 / 键盘：弧度增量 */
  orbitByRadians(dx: number, dy: number): void {
    if (this.locked) return;
    this.targetYaw += dx;
    this.targetElevation = clamp(
      this.targetElevation - dy,
      CAMERA.minElevation,
      CAMERA.maxElevation,
    );
    this.idleTime = 0;
  }

  /**
   * 心形/文字散开时锁定正向：
   * - 保存进入前的视角；
   * - 目标角度平滑转到正面，期间忽略拖拽/手势/自动旋转；
   * - 退出时恢复进入前目标，由阻尼平滑转回。
   */
  setSceneLock(locked: boolean): void {
    if (this.locked === locked) return;

    if (locked) {
      // 锁定时记录“当前可见角度”，退出时精确回到用户进入前看到的角度
      this.savedYaw = this.yaw;
      this.savedElevation = this.elevation;
      this.locked = true;
      this.dragging = false;
      // 散开动画期间直接固定正面，不再让树体继续转向
      this.yaw = CAMERA.initialYaw;
      this.elevation = CAMERA.initialElevation;
      this.targetYaw = CAMERA.initialYaw;
      this.targetElevation = CAMERA.initialElevation;
      this.treeRoot.rotation.y = this.yaw;
      this.applyCamera();
      this.idleTime = 0;
      return;
    }

    this.locked = false;
    this.targetYaw = this.savedYaw;
    this.targetElevation = this.savedElevation;
    this.idleTime = 0;
  }

  setDragging(dragging: boolean): void {
    this.dragging = dragging;
    if (dragging) {
      this.idleTime = 0;
      // 锁定时保持正向目标，不被触摸打断；非锁定状态冻结残余缓动
      if (!this.locked) {
        this.targetYaw = this.yaw;
        this.targetElevation = this.elevation;
      }
    }
  }

  /** 照片打开时暂停自动旋转，并把当前角度作为终点，避免卡片漂移 */
  setHold(hold: boolean): void {
    if (this.hold === hold) return;
    this.hold = hold;
    this.idleTime = 0;
    if (hold && !this.locked) {
      this.targetYaw = this.yaw;
      this.targetElevation = this.elevation;
    }
  }

  reset(): void {
    this.targetYaw = CAMERA.initialYaw;
    this.targetElevation = CAMERA.initialElevation;
    this.idleTime = CAMERA.idleResumeDelay;
  }

  /**
   * 手势长时间丢失后的平滑回正：
   * 只改变目标角度，由现有阻尼逐帧收敛，不瞬间跳变。
   */
  smoothRecenter(): void {
    if (this.locked) return;
    this.targetYaw = CAMERA.initialYaw;
    this.targetElevation = CAMERA.initialElevation;
    this.idleTime = 0;
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
  }

  /**
   * 宽高比适配：
   * PerspectiveCamera.fov 是垂直视角，竖屏时水平视野会被压缩，
   * 因此按 (baseAspect / aspect) ** 0.85 增大距离，并限制最大倍数。
   */
  resize(aspect: number): void {
    const baseDistance = CAMERA.baseDistance;
    const isNarrow = aspect < CAMERA.baseAspect;

    this.distance = isNarrow
      ? Math.min(
          baseDistance *
            Math.pow(
              CAMERA.baseAspect / Math.max(aspect, 0.2),
              CAMERA.aspectExponent,
            ),
          baseDistance * CAMERA.maxDistanceFactor,
        )
      : baseDistance;

    // 窄屏构图：视线目标上移，树体在画面里整体下移，避免树顶星压住顶部按钮
    this.portraitLift =
      Math.max(0, 1.5 - aspect) * CAMERA.portraitLiftFactor;

    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.applyCamera();
  }

  update(delta: number): void {
    const dt = Math.min(Math.max(delta, 0), 0.05);
    this.idleTime += dt;

    if (
      !this.reducedMotion &&
      !this.dragging &&
      !this.hold &&
      !this.locked &&
      this.idleTime > CAMERA.idleResumeDelay
    ) {
      this.targetYaw += CAMERA.autoRotateSpeed * dt;
    }

    const ease = 1 - Math.exp(-CAMERA.damping * dt);
    this.yaw += (this.targetYaw - this.yaw) * ease;
    this.elevation += (this.targetElevation - this.elevation) * ease;

    this.treeRoot.rotation.y = this.yaw;
    this.applyCamera();
  }

  private applyCamera(): void {
    const sinElevation = Math.sin(this.elevation);
    const cosElevation = Math.cos(this.elevation);
    const targetY = CAMERA.targetY + this.portraitLift;

    this.camera.position.set(
      0,
      targetY + this.distance * sinElevation,
      this.distance * cosElevation,
    );
    this.camera.lookAt(0, targetY, 0);
  }
}
