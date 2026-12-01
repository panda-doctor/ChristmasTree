import './styles.css';
import * as THREE from 'three';
import {
  BIRTHDAY,
  BLOOM,
  CAMERA,
  PERF,
  PHOTO,
  SCENE,
  TIER_BUDGETS,
} from './config';
import { detectTier, prefersReducedMotion, tierLabel } from './deviceTier';
import {
  GestureController,
  type GestureSceneState,
  type GestureTone,
  type ScatterShape,
  type TrackingFrame,
} from './gesture/controller';
import { GestureOverlay } from './gesture/overlay';
import { PointerController } from './input/pointerController';
import { createBirthdayDecor } from './scene/birthdayDecor';
import { CameraRig } from './scene/cameraRig';
import { createSceneEffects } from './scene/effects';
import { createGarland } from './scene/garland';
import { createParticleTree } from './scene/particles';
import { createPhotoAlbum } from './scene/photos';
import { FpsMonitor } from './utils/fpsMonitor';
import { attachWebGLRecovery } from './utils/webglRecovery';

function getElement<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`缺少 DOM 节点：${selector}`);
  return element;
}

function createRenderer(
  canvas: HTMLCanvasElement,
  tier: keyof typeof TIER_BUDGETS,
): THREE.WebGLRenderer | null {
  const budget = TIER_BUDGETS[tier];
  try {
    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: budget.antialias,
      powerPreference: 'high-performance',
      precision: budget.shaderPrecision,
      alpha: false,
      stencil: false,
    });
    renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, budget.pixelRatioMax),
    );
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = SCENE.exposure;
    renderer.setClearColor(new THREE.Color(SCENE.background), 1);
    return renderer;
  } catch (error) {
    console.error('[webgl] 初始化失败', error);
    return null;
  }
}

function start(): void {
  const canvas = getElement<HTMLCanvasElement>('#scene');
  const boot = getElement<HTMLDivElement>('#boot');
  const brand = getElement<HTMLElement>('.brand');
  const hud = getElement<HTMLElement>('.hud');
  const gestureButton = getElement<HTMLButtonElement>('#btn-gesture');
  const resetButton = getElement<HTMLButtonElement>('#btn-reset');
  const memoryButton = getElement<HTMLButtonElement>('#btn-memory');
  const closeButton = getElement<HTMLButtonElement>('#btn-close-photo');
  const gestureVideo = getElement<HTMLVideoElement>('#gesture-video');
  const gestureStatus = getElement<HTMLSpanElement>('#gesture-status');
  const memoryLabel = getElement<HTMLSpanElement>('#memory-label');
  const tierBadge = getElement<HTMLSpanElement>('#tier-badge');
  const hint = getElement<HTMLParagraphElement>('#hint');
  const toast = getElement<HTMLDivElement>('#toast');
  const albumPage = getElement<HTMLDivElement>('#album-page');

  const gesturePreview = getElement<HTMLDivElement>('#gesture-preview');
  const gestureOverlayCanvas =
    getElement<HTMLCanvasElement>('#gesture-overlay');
  const gestureQuality = getElement<HTMLParagraphElement>('#gesture-quality');
  const gestureProgressBar =
    getElement<HTMLElement>('#gesture-progress-bar');
  const scatterButton = getElement<HTMLButtonElement>('#btn-scatter');
  const shapeButton = getElement<HTMLButtonElement>('#btn-shape');
  const nextPhotoButton =
    getElement<HTMLButtonElement>('#btn-next-photo');
  const gestureHelp = getElement<HTMLDivElement>('#gesture-help');
  const gestureHelpButton =
    getElement<HTMLButtonElement>('#btn-gesture-help');
  const gestureHelpClose =
    getElement<HTMLButtonElement>('#btn-gesture-help-close');
  const gestureHelpStart =
    getElement<HTMLButtonElement>('#btn-gesture-help-start');
  const poseChips = new Map<string, HTMLElement>();
  document
    .querySelectorAll<HTMLElement>('#gesture-poses [data-pose]')
    .forEach((element) => {
      const pose = element.dataset.pose;
      if (pose) poseChips.set(pose, element);
    });
  const gestureOverlay = new GestureOverlay(
    gestureOverlayCanvas,
    gestureVideo,
  );
  // 调试：?gesture-debug=1 时即使没开摄像头也显示预览与骨架，
  // 可通过 window.__tree.ingestLandmarks(...) 注入合成关键点。
  const gestureDebug = new URLSearchParams(window.location.search).has(
    'gesture-debug',
  );
  if (gestureDebug) gesturePreview.hidden = false;
  const helpSeenKey = 'mst-gesture-help-seen';
  let activePoseKey: string | null = null;
  let progressPercent = -1;

  const tier = detectTier();
  const budget = TIER_BUDGETS[tier];
  let reducedMotion = prefersReducedMotion();
  const coarsePointer = window.matchMedia('(pointer: coarse)').matches;

  tierBadge.textContent = tierLabel(tier);

  const renderer = createRenderer(canvas, tier);
  if (!renderer) {
    const text = boot.querySelector<HTMLParagraphElement>('.boot__text');
    if (text) {
      text.textContent = '当前浏览器不支持 WebGL，请更换浏览器或开启硬件加速';
    }
    return;
  }

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SCENE.background);

  const camera = new THREE.PerspectiveCamera(
    CAMERA.fov,
    window.innerWidth / window.innerHeight,
    CAMERA.near,
    CAMERA.far,
  );

  // 树体独立旋转，背景星空固定在场景中
  const treeRoot = new THREE.Group();
  treeRoot.name = 'tree-root';
  scene.add(treeRoot);

  const cameraRig = new CameraRig(camera, treeRoot, reducedMotion);
  const particles = createParticleTree(budget, reducedMotion);
  const garland = createGarland(budget, reducedMotion);
  const photos = createPhotoAlbum(budget, reducedMotion);
  const effects = createSceneEffects(
    scene,
    camera,
    renderer,
    budget,
    reducedMotion,
  );
  const birthdayDecor = createBirthdayDecor(budget, reducedMotion);

  treeRoot.add(particles.points);
  treeRoot.add(particles.topStar);
  treeRoot.add(garland.object);
  treeRoot.add(photos.starGlow);
  treeRoot.add(photos.stars);
  treeRoot.add(photos.group);
  treeRoot.add(birthdayDecor.treeLayer);
  // 居中相册与散开装饰不挂 treeRoot，避免跟着树一起旋转
  scene.add(photos.albumGroup);
  scene.add(birthdayDecor.overlayLayer);

  // 只对记忆星做一次射线检测，复用射线与 NDC 工作向量
  const raycaster = new THREE.Raycaster();
  raycaster.params.Points.threshold = coarsePointer
    ? PHOTO.touchPickThreshold
    : PHOTO.pickThreshold;
  const pointerNdc = new THREE.Vector2();

  let gestureActive = false;
  let gestureStatusTimer = 0;
  let toastTimer = 0;
  let hintToastAt = 0;
  let bloomEnabled = budget.bloom;
  let resolutionScale = 1;
  let scatterOpen = false;
  let nextScatterShape: 'heart' | 'text' = 'heart';
  let slideshowIndex = 0;
  let photoPresented = false;
  let hasShownPhoto = false;
  /** 树状态顺序展示的照片索引；-1 表示尚未开始 */
  let treePhotoIndex = -1;
  let garlandBloom = 0;
  let garlandBloomTarget = 0;

  /**
   * 根据相机视野同时排布点阵与照片环：
   * 先用屏幕安全区算出照片椭圆环，再把心形 / 文字缩放到环内。
   * 这样照片始终在点阵外侧漂浮，竖屏也不会把卡片裁到屏幕外。
   */
  const updateScatterScale = (): void => {
    const dist = Math.max(1, camera.position.length());
    const tan = Math.tan((CAMERA.fov * Math.PI) / 360);
    const visibleW = 2 * dist * tan * camera.aspect;
    const visibleH = 2 * dist * tan;

    // 单位缩放下的点阵外接尺寸：心形取公式极值，文字取包围盒
    const unit = particles.getScatterExtents(1);
    const shapeW = unit.halfWidth * 2;
    const shapeH = unit.halfHeight * 2;

    // 卡片宽度随屏幕收窄，窄屏上仍能留出足够的环半径
    const cardWidth = Math.min(PHOTO.orbitCardWidth, visibleW * 0.105);
    const cardHalfW = cardWidth * 0.5;
    const cardHalfH = cardWidth * PHOTO.cardAspect * 0.5;

    // 卡片有前后错落，靠近镜头的一侧会被透视放大，额外留 4% 余量
    const maxRingX = Math.max(
      cardHalfW + 0.4,
      visibleW * 0.5 - cardHalfW * 1.04 - PHOTO.orbitEdge,
    );
    // 环心跟着点阵偏移，上下可用空间不同，取更小的一侧
    const maxRingY = Math.max(
      cardHalfH + 0.4,
      Math.min(
        visibleH * 0.5 - cardHalfH * 1.04 - 0.3 - unit.centerY,
        visibleH * (0.5 - PHOTO.orbitBottomReserve) -
          cardHalfH * 1.04 +
          unit.centerY,
      ),
    );

    // 点阵半宽 + 卡片半宽 + 间隙 = 点阵需要缩到的范围
    const scale = Math.min(
      1,
      Math.max(
        0.2,
        ((maxRingX - cardHalfW - PHOTO.orbitGap) * 2) / Math.max(1, shapeW),
      ),
      Math.max(
        0.2,
        ((maxRingY - cardHalfH - PHOTO.orbitGap) * 2) / Math.max(1, shapeH),
      ),
    );

    particles.setScatterScale(scale);

    const centerY = unit.centerY * scale;
    const ringX = Math.min(
      maxRingX,
      (unit.halfWidth * scale) + cardHalfW + PHOTO.orbitGap,
    );
    const ringY = Math.min(
      maxRingY,
      (unit.halfHeight * scale) + cardHalfH + PHOTO.orbitGap,
    );
    photos.setOrbitFrame(ringX, ringY, cardWidth, centerY);
    // 点击照片后放大到点阵中央：宽度不超过点阵内圈，高度限制在文字高度内
    const focusWidth = Math.min(
      unit.halfWidth * scale * 0.95,
      unit.halfHeight * scale * 1.25,
    );
    photos.setOrbitFocusFrame(focusWidth, centerY);
  };

  const updateHint = (): void => {
    if (scatterOpen) {
      hint.textContent = photoPresented
        ? '张开收回照片 · 三指切换形态 · 握拳回树'
        : 'V 展示下一张 · 三指切换形态 · 握拳回树';
      return;
    }
    if (photos.galleryOpen) {
      hint.textContent = coarsePointer
        ? '拖拽旋转 · 握拳收回后再 V 下一张'
        : '拖拽旋转 · 握拳收回照片 · 再 V 下一张';
      return;
    }
    if (photos.openIndex >= 0) {
      hint.textContent = coarsePointer
        ? '拖拽旋转 · 点空白或「收回照片」'
        : '拖拽旋转 · 点击空白 / Esc 收回照片';
      return;
    }
    hint.textContent = coarsePointer
      ? '单指拖拽旋转 · V 展示照片 · 张开→心形'
      : '拖拽旋转 · V 展示照片 · 张开→心形';
  };

  const showToast = (text: string, duration = 2400): void => {
    toast.textContent = text;
    toast.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toast.classList.remove('is-visible');
    }, duration);
  };

  const syncScatterLabel = (): void => {
    if (!scatterOpen) return;
    if (photoPresented && photos.count > 0) {
      const index = Math.max(0, Math.min(photos.count - 1, slideshowIndex));
      albumPage.textContent = `${index + 1}/${photos.count} · ${photos.getCaption(index)}`;
      return;
    }
    const label =
      particles.scatterShape === 'heart' ? '心形' : BIRTHDAY.shapeLabel;
    albumPage.textContent =
      photos.count > 0
        ? `${label} · V 展示下一张`
        : `${label} · 暂无照片`;
  };

  const syncPhotoUI = (): void => {
    const index = photos.openIndex;
    const galleryOpen = photos.galleryOpen;
    const photoOpen = index >= 0 || galleryOpen;
    const overlayOpen = photoOpen || scatterOpen;
    const visibleIndex = galleryOpen ? photos.galleryIndex : index;

    closeButton.hidden = !overlayOpen;
    closeButton.textContent = scatterOpen ? '回到树形' : '收回照片';
    memoryLabel.hidden = !photoOpen || scatterOpen;
    brand.classList.toggle('is-dimmed', overlayOpen);
    hud.classList.toggle('is-photo-mode', photoOpen && !scatterOpen);
    hud.classList.toggle('is-gallery-mode', scatterOpen);
    // 树前大图展示时保留自动旋转和拖拽；只有单张记忆星浮出与散开锁定相机
    cameraRig.setHold(scatterOpen || index >= 0);

    if (photoOpen && visibleIndex >= 0) {
      memoryLabel.textContent = `${visibleIndex + 1}/${photos.count} · ${photos.getCaption(visibleIndex)}`;
    }

    albumPage.hidden = !scatterOpen;
    scatterButton.hidden = scatterOpen;
    scatterButton.textContent =
      nextScatterShape === 'heart' ? '散开心形' : '散开文字';
    shapeButton.hidden = !scatterOpen;
    nextPhotoButton.hidden = !scatterOpen;
    nextPhotoButton.textContent = photoPresented ? '收回照片' : '下一张';
    birthdayDecor.setPhotoPresented(photoPresented);
    syncScatterLabel();
    updateHint();
  };

  const closePhoto = (): void => {
    if (photos.galleryOpen) {
      photos.closeGallery();
      syncPhotoUI();
      return;
    }
    if (photos.openIndex < 0) return;
    photos.close();
    syncPhotoUI();
  };

  const openPhoto = (index: number): void => {
    if (photos.openIndex === index) {
      closePhoto();
      return;
    }
    if (photos.reveal(index, camera)) {
      syncPhotoUI();
    }
  };

  /** 树状态 V：在镜头前的大卡片中展示下一张，树体继续旋转 */
  const showTreePhoto = (): boolean => {
    if (
      scatterOpen ||
      photos.openIndex >= 0 ||
      photos.galleryOpen ||
      photos.count === 0
    ) {
      return false;
    }
    const next =
      treePhotoIndex < 0
        ? 0
        : (treePhotoIndex + 1) % photos.count;
    const opened = photos.openGallery(next, camera);
    if (opened < 0) return false;
    treePhotoIndex = opened;
    syncPhotoUI();
    return true;
  };

  /** 树状态握拳：把镜头前的大卡片或单张记忆星照片收回 */
  const closeTreePhoto = (): boolean => {
    if (photos.galleryOpen) {
      photos.closeGallery();
      syncPhotoUI();
      return true;
    }
    if (photos.openIndex >= 0) {
      photos.close();
      syncPhotoUI();
      return true;
    }
    return false;
  };

  const revealNext = (): void => {
    if (scatterOpen || photos.galleryOpen) return;
    const next = photos.focusNext();
    if (next < 0) return;
    photos.reveal(next, camera);
    syncPhotoUI();
    showToast(
      `记忆星 ${next + 1} · ${photos.getCaption(next)}`,
      1800,
    );
  };

  const syncGestureScene = (): void => {
    const state: GestureSceneState = !scatterOpen
      ? 'tree'
      : particles.scatterShape;
    gesture.setSceneState(state);
    birthdayDecor.setMode(state);
  };

  /** 散开状态 V：照片从环上飞到中央；展示中 V 不再响应 */
  const showNextPhoto = (): boolean => {
    if (!scatterOpen || photos.count === 0 || photoPresented) {
      return false;
    }
    const index = hasShownPhoto
      ? (slideshowIndex + 1) % photos.count
      : Math.max(0, Math.min(photos.count - 1, slideshowIndex));
    slideshowIndex = index;
    hasShownPhoto = true;
    photoPresented = true;
    photos.focusOrbit(index);
    syncPhotoUI();
    return true;
  };

  /** 散开状态张开：当前照片从中央滑回原来的环上位置 */
  const returnPhoto = (): boolean => {
    if (!scatterOpen || !photoPresented) return false;
    photoPresented = false;
    photos.focusOrbit(-1);
    syncPhotoUI();
    return true;
  };

  /** 下一张按钮：没有展示时展示下一张，展示中则先收回 */
  const togglePhotoPresentation = (): void => {
    if (photoPresented) {
      returnPhoto();
    } else {
      showNextPhoto();
    }
  };

  const closeScatter = (): void => {
    if (!scatterOpen) return;
    scatterOpen = false;
    photoPresented = false;
    hasShownPhoto = false;
    cameraRig.setSceneLock(false);
    photos.focusOrbit(-1);
    photos.exitOrbit();
    photos.highlightOrbit(-1);
    particles.setBloom(false);
    garlandBloomTarget = 0;
    effects.setBloomEnabled(bloomEnabled);
    syncPhotoUI();
    syncGestureScene();
  };

  const openScatterFromGesture = (shape?: ScatterShape): void => {
    if (scatterOpen) return;
    const target = shape ?? nextScatterShape;
    const start = photos.openIndex >= 0 ? photos.openIndex : 0;
    nextScatterShape = target === 'heart' ? 'text' : 'heart';
    particles.setScatterShape(target);
    updateScatterScale();
    particles.setBloom(true);
    if (photos.galleryOpen) photos.closeGallery();
    photos.enterOrbit(camera);
    scatterOpen = true;
    slideshowIndex = Math.max(0, Math.min(photos.count - 1, start));
    photoPresented = false;
    hasShownPhoto = false;
    cameraRig.setSceneLock(true);
    garlandBloomTarget = 1;
    // 文字/心形需要清晰的点阵轮廓，散开期间暂时关闭 Bloom
    effects.setBloomEnabled(false);
    syncPhotoUI();
    syncGestureScene();
  };

  const resetFromGesture = (): void => {
    if (scatterOpen) closeScatter();
    if (photos.galleryOpen) photos.closeGallery();
    if (photos.openIndex >= 0) closePhoto();
    photos.highlightOrbit(-1);
    photoPresented = false;
    hasShownPhoto = false;
    particles.setBloom(false);
    garlandBloomTarget = 0;
    syncGestureScene();
  };

  const switchScatterShape = (): void => {
    if (!scatterOpen) return;
    // 形态切换前先让中央照片回到环上，避免遮住点阵变化
    if (photoPresented) returnPhoto();
    const next =
      particles.scatterShape === 'heart' ? 'text' : 'heart';
    particles.setScatterShape(next);
    updateScatterScale();
    particles.perturb(BLOOM.pagePulse);
    syncPhotoUI();
    syncGestureScene();
  };

  const setGestureStatus = (text: string, tone: GestureTone = 'info'): void => {
    gestureStatus.textContent = text;
    gestureStatus.hidden = false;
    gestureStatus.classList.toggle('chip--warn', tone === 'warn');
    window.clearTimeout(gestureStatusTimer);

    if (text === '手势已关闭') {
      gestureStatusTimer = window.setTimeout(() => {
        gestureStatus.hidden = true;
      }, 1800);
    }
    if (tone === 'warn') {
      showToast(text, 3600);
    }
  };

  new PointerController(canvas, {
    onRotate: (dx, dy) => {
      if (!scatterOpen) cameraRig.orbitByPixels(dx, dy);
    },
    onDragStateChange: (dragging) => cameraRig.setDragging(dragging),
    onTap: (clientX, clientY, pointerType) => {
      const rect = canvas.getBoundingClientRect();
      pointerNdc.set(
        ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
        -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1,
      );

      // 散开模式：点环上照片直接选到中央；点空白回树
      if (scatterOpen) {
        const orbitHit = photos.pickOrbit(
          pointerNdc,
          camera,
          PHOTO.orbitPickThreshold,
        );
        if (orbitHit >= 0) {
          slideshowIndex = orbitHit;
          hasShownPhoto = true;
          photoPresented = true;
          photos.highlightOrbit(orbitHit);
          photos.focusOrbit(orbitHit);
          syncPhotoUI();
          return;
        }
        if (photoPresented) {
          returnPhoto();
          return;
        }
        closeScatter();
        gesture.exitAlbumMode();
        return;
      }

      // 树前大卡片展示中，点击空白先收回照片，树继续保持旋转
      if (photos.galleryOpen) {
        closeTreePhoto();
        return;
      }

      raycaster.params.Points.threshold =
        pointerType === 'mouse'
          ? PHOTO.pickThreshold
          : PHOTO.touchPickThreshold;
      raycaster.setFromCamera(pointerNdc, camera);

      const hit = photos.pick(raycaster);

      if (hit >= 0) {
        openPhoto(hit);
        return;
      }

      if (photos.openIndex >= 0) {
        closePhoto();
        return;
      }

      // 空白点击的轻提示，避免用户不知道要点记忆星
      const now = performance.now();
      if (now - hintToastAt > 5000) {
        hintToastAt = now;
        showToast('点亮树上的金色记忆星，或使用「点亮一颗回忆」', 2600);
      }
    },
  });

  const updatePoseIndicator = (frame: TrackingFrame | null): void => {
    const key =
      !frame || !frame.hasHand || frame.pose === 'neutral'
        ? null
        : frame.pose;
    if (key !== activePoseKey) {
      activePoseKey = key;
      for (const [pose, element] of poseChips) {
        element.classList.toggle('is-active', pose === key);
      }
    }
    const percent = frame?.hasHand
      ? Math.round(Math.min(1, Math.max(0, frame.stableProgress)) * 100)
      : 0;
    if (percent !== progressPercent) {
      progressPercent = percent;
      gestureProgressBar.style.width = `${percent}%`;
    }
  };

  const showGestureHelp = (): void => {
    gestureHelp.hidden = false;
    gestureHelpStart.focus();
  };

  const hideGestureHelp = (): void => {
    gestureHelp.hidden = true;
    try {
      window.localStorage.setItem(helpSeenKey, '1');
    } catch {
      // 隐私模式下 localStorage 可能不可用，忽略即可
    }
  };

  const hasSeenGestureHelp = (): boolean => {
    try {
      return window.localStorage.getItem(helpSeenKey) === '1';
    } catch {
      return true;
    }
  };

  const gesture = new GestureController(gestureVideo, {
    onStatus: (text, tone) => setGestureStatus(text, tone),
    onActiveChange: (active) => {
      gestureActive = active;
      gesturePreview.hidden = !active && !gestureDebug;
      gestureButton.textContent = active ? '关闭手势' : '开启手势';
      gestureButton.classList.toggle('btn--active', active);
      if (active) {
        // 如果用户先用按钮进入点阵，再开启手势，同步控制器的形态
        if (scatterOpen) {
          gesture.enterAlbumMode(particles.scatterShape);
          syncGestureScene();
        }
        gestureOverlay.resize();
      } else {
        photos.highlightOrbit(-1);
        updatePoseIndicator(null);
        gestureOverlay.clear();
        gestureQuality.hidden = true;
        if (scatterOpen) closeScatter();
      }
    },
    onTrack: (frame) => {
      if (gestureDebug) gesturePreview.hidden = false;
      gestureOverlay.draw(frame);
      updatePoseIndicator(frame);
    },
    onQuality: (hint) => {
      gestureQuality.textContent = hint ?? '';
      gestureQuality.hidden = !hint;
    },
    onTreeShowPhoto: showTreePhoto,
    onTreeClosePhoto: closeTreePhoto,
    onShowNextPhoto: showNextPhoto,
    onReturnPhoto: returnPhoto,
    onToggleShape: switchScatterShape,
    onBloom: (shape) => openScatterFromGesture(shape),
    onReset: resetFromGesture,
  });

  // ---- 按钮 ----
  memoryButton.addEventListener('click', revealNext);
  closeButton.addEventListener('click', () => {
    if (scatterOpen) {
      closeScatter();
      gesture.exitAlbumMode();
      return;
    }
    closePhoto();
  });

  gestureButton.addEventListener('click', async () => {
    if (gesture.isEnabled) {
      gesture.disable();
      return;
    }

    gestureButton.disabled = true;
    gestureButton.textContent = '启动中…';
    try {
      const ok = await gesture.enable();
      if (!ok) {
        showToast('手势不可用，已回退到拖拽操作', 3200);
      } else {
        if ((fpsMonitor?.degradeLevel ?? 0) >= 1) {
          // 之前已经因为低帧率降过档，开启手势后直接沿用轻量模式
          gesture.setLowPower(true);
        }
        // 首次开启自动弹出手势指南，之后可随时从「手势帮助」打开
        if (!hasSeenGestureHelp()) showGestureHelp();
      }
    } finally {
      gestureButton.disabled = false;
      gestureButton.textContent = gesture.isEnabled ? '关闭手势' : '开启手势';
    }
  });

  gestureHelpButton.addEventListener('click', showGestureHelp);
  gestureHelpClose.addEventListener('click', hideGestureHelp);
  gestureHelpStart.addEventListener('click', hideGestureHelp);
  gestureHelp.addEventListener('click', (event) => {
    if (event.target === gestureHelp) hideGestureHelp();
  });

  scatterButton.addEventListener('click', () => {
    if (scatterOpen) return;
    const shape = nextScatterShape;
    if (gesture.isEnabled) gesture.enterAlbumMode(shape);
    openScatterFromGesture(shape);
  });

  shapeButton.addEventListener('click', () => {
    switchScatterShape();
  });

  nextPhotoButton.addEventListener('click', togglePhotoPresentation);

  resetButton.addEventListener('click', () => {
    if (scatterOpen) {
      closeScatter();
      gesture.exitAlbumMode();
    }
    cameraRig.reset();
    closePhoto();
    showToast('视角已重置');
  });

  window.addEventListener('keydown', (event) => {
    // 帮助面板打开时，Esc 先关面板
    if (!gestureHelp.hidden) {
      if (event.code === 'Escape') {
        event.preventDefault();
        hideGestureHelp();
      }
      return;
    }

    // ? 随时打开手势指南；S 作为散开的键盘兜底
    if (event.key === '?') {
      event.preventDefault();
      showGestureHelp();
      return;
    }

    if (event.code === 'KeyS' && !scatterOpen) {
      event.preventDefault();
      const shape = nextScatterShape;
      if (gesture.isEnabled) gesture.enterAlbumMode(shape);
      openScatterFromGesture(shape);
      return;
    }

    // Esc 优先收起散开 / 照片，不受按钮焦点影响
    if (event.code === 'Escape') {
      if (scatterOpen) {
        event.preventDefault();
        closeScatter();
        gesture.exitAlbumMode();
      } else if (photos.galleryOpen || photos.openIndex >= 0) {
        event.preventDefault();
        closePhoto();
      }
      return;
    }

    if (scatterOpen) {
      if (event.code === 'ArrowRight' || event.code === 'Enter') {
        event.preventDefault();
        togglePhotoPresentation();
      } else if (event.code === 'KeyH') {
        event.preventDefault();
        switchScatterShape();
      }
      return;
    }

    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === 'BUTTON' || target.tagName === 'INPUT')) {
      return;
    }

    if (event.code === 'Enter' || event.code === 'ArrowRight') {
      event.preventDefault();
      revealNext();
      return;
    }

    if (event.code === 'KeyR') {
      event.preventDefault();
      cameraRig.reset();
      showToast('视角已重置');
    }
  });

  // ---- 尺寸与相机宽高比补偿 ----
  const drawingBufferSize = new THREE.Vector2();

  const handleResize = (): void => {
    const width = window.innerWidth;
    const height = window.innerHeight;

    renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, budget.pixelRatioMax) *
        resolutionScale,
    );
    renderer.setSize(width, height, false);
    cameraRig.resize(width / Math.max(1, height));
    effects.setSize(width, height);

    renderer.getDrawingBufferSize(drawingBufferSize);
    particles.setProjectionScale(drawingBufferSize.y, CAMERA.fov);
    garland.setProjectionScale(drawingBufferSize.y, CAMERA.fov);
    photos.setProjectionScale(drawingBufferSize.y, CAMERA.fov);
    birthdayDecor.setProjectionScale(drawingBufferSize.y, CAMERA.fov);
    updateScatterScale();
    gestureOverlay.resize();

    // 横竖屏切换后重新计算展开照片的安全位置
    if (photos.openIndex >= 0) {
      photos.reveal(photos.openIndex, camera);
    }
  };

  window.addEventListener('resize', handleResize);
  handleResize();

  // ---- FPS 动态降级（?perf=off 可关闭）----
  const perfGuardEnabled =
    new URLSearchParams(window.location.search).get('perf') !== 'off';
  const fpsMonitor: FpsMonitor | null = perfGuardEnabled
    ? new FpsMonitor(PERF, (level, fps) => {
        if (level === 1 && bloomEnabled) {
          bloomEnabled = false;
          effects.setBloomEnabled(false);
          showToast('已关闭光晕以保持流畅');
        } else if (level === 2 && resolutionScale > PERF.resolutionScale) {
          resolutionScale = PERF.resolutionScale;
          handleResize();
          showToast('已降低渲染分辨率以保持流畅');
        } else {
          const count = particles.reduceQuality(PERF.particleReduceFactor);
          showToast(`已降低粒子密度以保持流畅（${count} 个）`);
        }
        // 手势开启时同步切到轻量模式：检测降频，避免 CPU 抢 GPU 的帧
        if (gesture.isEnabled) gesture.setLowPower(true);
        tierBadge.textContent = `${tierLabel(tier)} · 已优化`;
        console.info(`[perf] degrade=${level} fps=${fps.toFixed(1)}`);
      })
    : null;

  // ---- WebGL 上下文丢失 / 恢复 ----
  let contextLost = false;
  let rafId = 0;
  let lastTime = performance.now();
  let elapsed = 0;
  let firstFrame = true;

  const frame = (now: number): void => {
    if (contextLost) {
      rafId = 0;
      return;
    }
    rafId = requestAnimationFrame(frame);

    // 负帧间隔会让弹簧指数发散，必须同时限制上下界
    const rawDelta = Math.max(0, (now - lastTime) / 1000);
    const delta = Math.min(rawDelta, 0.05);
    lastTime = now;
    elapsed += delta;

    cameraRig.update(delta);

    if (reducedMotion) {
      garlandBloom = garlandBloomTarget;
    } else {
      garlandBloom +=
        (garlandBloomTarget - garlandBloom) *
        (1 - Math.exp(-BLOOM.ease * delta));
      if (Math.abs(garlandBloomTarget - garlandBloom) < 0.001) {
        garlandBloom = garlandBloomTarget;
      }
    }
    garland.setBloom(garlandBloom);

    particles.update(delta);
    garland.update(delta);
    // 散开时照片环反向抵消树体旋转，让 13 张卡片始终面向镜头环绕点阵；
    // 收起过程中保持抵消，等卡片淡出后再归零，避免最后一帧跳变。
    photos.group.rotation.y =
      photos.orbitProgress > 0.01 ? -treeRoot.rotation.y : 0;
    photos.update(delta, camera);
    birthdayDecor.update(elapsed, delta);
    effects.update(elapsed, garlandBloom);
    fpsMonitor?.tick(rawDelta);
    effects.render(delta);

    if (firstFrame) {
      firstFrame = false;
      boot.classList.add('is-hidden');
      window.setTimeout(() => boot.remove(), 800);
    }
  };

  const startLoop = (): void => {
    if (rafId !== 0) return;
    lastTime = performance.now();
    rafId = requestAnimationFrame(frame);
  };

  const stopLoop = (): void => {
    if (rafId !== 0) cancelAnimationFrame(rafId);
    rafId = 0;
  };

  let recoveryTimer = 0;

  const recoverRendering = (): void => {
    if (!contextLost) return;
    contextLost = false;
    if (recoveryTimer !== 0) {
      window.clearInterval(recoveryTimer);
      recoveryTimer = 0;
    }

    particles.rebuild();
    garland.rebuild();
    photos.rebuild();
    birthdayDecor.rebuild();
    effects.rebuild();
    effects.setBloomEnabled(scatterOpen ? false : bloomEnabled);
    handleResize();
    fpsMonitor?.reset();

    gesture.resume();
    startLoop();
    showToast('画面已恢复');
    console.info('[webgl] context restored');
  };

  attachWebGLRecovery(canvas, {
    onLost: () => {
      if (contextLost) return;
      contextLost = true;
      stopLoop();
      gesture.pause();
      showToast('图形上下文丢失，正在恢复…', 6000);
      console.warn('[webgl] context lost');

      if (recoveryTimer !== 0) window.clearInterval(recoveryTimer);
      recoveryTimer = window.setInterval(() => {
        if (!contextLost) return;
        const gl = renderer.getContext();
        if (!gl.isContextLost()) {
          canvas.dispatchEvent(new Event('webglcontextrestored'));
        }
      }, 1000);
    },
    onRestored: recoverRendering,
  });

  // ---- 系统“减弱动态效果” ----
  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  motionQuery.addEventListener('change', (event) => {
    reducedMotion = event.matches;
    particles.setReducedMotion(reducedMotion);
    garland.setReducedMotion(reducedMotion);
    photos.setReducedMotion(reducedMotion);
    cameraRig.setReducedMotion(reducedMotion);
    birthdayDecor.setReducedMotion(reducedMotion);
    effects.setReducedMotion(reducedMotion);
    showToast(reducedMotion ? '已减弱动态效果' : '已恢复完整动画');
  });

  // 页面从后台回来时重置时间，避免 delta 过大
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) lastTime = performance.now();
  });

  updateHint();
  startLoop();

  // 便于真机排查
  (window as Window & { __tree?: unknown }).__tree = {
    tier,
    budget,
    scene,
    camera,
    renderer,
    treeRoot,
    particles,
    garland,
    photos,
    cameraRig,
    birthdayDecor,
    gesture,
    get gestureActive() {
      return gestureActive;
    },
    get gestureLowPower() {
      return gesture.isLowPower;
    },
    get scatterOpen() {
      return scatterOpen;
    },
    get scatterShape() {
      return particles.scatterShape;
    },
    get slideshowIndex() {
      return slideshowIndex;
    },
    get photoPresented() {
      return photoPresented;
    },
    get galleryOpen() {
      return photos.galleryOpen;
    },
    get treePhotoIndex() {
      return treePhotoIndex;
    },
    get openIndex() {
      return photos.openIndex;
    },
    // 调试用：不依赖摄像头也可检查树前照片与散开展示循环
    showTreePhoto,
    closeTreePhoto,
    openScatter: openScatterFromGesture,
    closeScatter,
    switchScatterShape,
    showNextPhoto,
    returnPhoto,
    showSlide: (index: number) => {
      if (!scatterOpen || photos.count === 0) return;
      slideshowIndex = Math.max(0, Math.min(photos.count - 1, index));
      photoPresented = true;
      hasShownPhoto = true;
      photos.focusOrbit(slideshowIndex);
      syncPhotoUI();
    },
    ingestLandmarks: (
      landmarks: Parameters<typeof gesture.ingestLandmarks>[0],
      now?: number,
    ) => gesture.ingestLandmarks(landmarks, now),
    ingestHands: (
      hands: Parameters<typeof gesture.ingestHands>[0],
      now?: number,
    ) => gesture.ingestHands(hands, now),
    };
}

try {
  start();
} catch (error) {
  console.error('[app] 启动失败', error);
  const text = document.querySelector<HTMLParagraphElement>('.boot__text');
  if (text) text.textContent = '场景启动失败，请刷新页面重试';
}
