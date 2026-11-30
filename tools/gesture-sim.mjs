import { build } from 'esbuild';
import { makeHand } from './synthetic-hand.mjs';

const stubMediapipe = {
  name: 'stub-mediapipe',
  setup(buildApi) {
    buildApi.onResolve({ filter: /^@mediapipe\/tasks-vision$/ }, () => ({
      path: 'mediapipe-stub',
      namespace: 'stub',
    }));
    buildApi.onLoad(
      { filter: /^mediapipe-stub$/, namespace: 'stub' },
      () => ({
        contents: `
          export const FilesetResolver = { forVisionTasks: async () => ({}) };
          export class HandLandmarker {
            static async createFromOptions() { return new HandLandmarker(); }
            close() {}
          }
        `,
        loader: 'js',
      }),
    );
  },
};

const result = await build({
  entryPoints: ['src/gesture/controller.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false,
  logLevel: 'silent',
  plugins: [stubMediapipe],
});
const { GestureController } = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`
);

const events = [];
let photoShown = false;
let photoIndex = 0;
let shape = 'heart';
let controller;
const showNext = () => {
  if (photoShown) return false;
  photoShown = true;
  photoIndex += 1;
  events.push({ type: 'show', index: photoIndex });
  return true;
};
const returnPhoto = () => {
  if (!photoShown) return false;
  photoShown = false;
  events.push({ type: 'return', index: photoIndex });
  return true;
};
const toggleShape = () => {
  shape = shape === 'heart' ? 'text' : 'heart';
  controller.setSceneState(shape);
  events.push({ type: 'shape', shape });
};

controller = new GestureController(
  { videoWidth: 640, videoHeight: 480 },
  {
    onStatus: (text) => events.push({ type: 'status', text }),
    onActiveChange: () => {},
    onBloom: (nextShape) => {
      shape = nextShape;
      events.push({ type: 'bloom', shape: nextShape });
    },
    onReset: () => events.push({ type: 'reset' }),
    onShowNextPhoto: showNext,
    onReturnPhoto: returnPhoto,
    onToggleShape: toggleShape,
    onQuality: () => {},
    onTrack: () => {},
  },
);

let now = 10000;
const neutral = makeHand({ angles: [140, 140, 140, 140], jitter: 0 });
const open = makeHand({ angles: [175, 175, 175, 175], jitter: 0 });
const vHand = makeHand({ angles: [175, 175, 60, 60], jitter: 0 });
const three = makeHand({ angles: [175, 175, 175, 60], jitter: 0 });
const fist = makeHand({ angles: [35, 35, 35, 35], jitter: 0 });

const feed = (hand, ms, shiftX = 0) => {
  for (let i = 0; i < Math.ceil(ms / 40); i++) {
    now += 40;
    controller.ingestLandmarks(
      hand.map((p) => ({ x: p.x + shiftX, y: p.y })),
      now,
    );
  }
};
const feedRamp = (hand, frames, dx) => {
  for (let i = 0; i < frames; i++) {
    now += 40;
    controller.ingestLandmarks(
      hand.map((p) => ({ x: p.x + (i + 1) * dx, y: p.y })),
      now,
    );
  }
};
const count = (type) => events.filter((e) => e.type === type).length;
const lastBloom = () => [...events].reverse().find((e) => e.type === 'bloom');

let failed = false;
const check = (name, condition, detail = '') => {
  console.log(`${condition ? 'PASS' : 'FAIL'} ${name}${detail ? ' · ' + detail : ''}`);
  if (!condition) failed = true;
};

// 1. 树状态：V 无动作；张开→心形；三指→文字
feed(vHand, 400);
check('树状态 V 不触发动作', count('bloom') === 0);
feed(open, 300);
check('树状态张开散成心形', count('bloom') === 1 && lastBloom()?.shape === 'heart');
feed(fist, 300);
check('握拳回树', count('reset') === 1 && controller.currentSceneState === 'tree');

feed(three, 300);
check('树状态三指散成文字', count('bloom') === 2 && lastBloom()?.shape === 'text');
feed(fist, 300);

// 2. 散开后 V 展示第一张；保持不重复；展示中 V 不响应
feed(open, 300);
check('重新张开散成心形', count('bloom') === 3 && lastBloom()?.shape === 'heart');
const showStart = count('show');
feed(vHand, 300);
check('散开后 V 展示第一张', count('show') === showStart + 1 && photoShown);
const showHeld = count('show');
feed(vHand, 500);
check('保持 V 不重复展示', count('show') === showHeld);
feed(neutral, 200);
feed(vHand, 300);
check('展示中 V 不切下一张', count('show') === showHeld);

// 3. 张开收回；再次张开无动作
const returnStart = count('return');
feed(open, 300);
check('张开让照片回到环上', count('return') === returnStart + 1 && !photoShown);
feed(neutral, 200);
feed(open, 300);
check('没有照片时张开不触发', count('return') === returnStart + 1);

// 4. 收回后 V 展示下一张
feed(neutral, 200);
feed(vHand, 300);
check('收回后 V 展示下一张', count('show') === showStart + 2 && photoShown);

// 5. 三指切换形态
const shapeStart = count('shape');
feed(three, 300);
check('三指切换心形/文字', count('shape') === shapeStart + 1);
feed(neutral, 200);
feed(three, 300);
check('再次三指切回', count('shape') === shapeStart + 2);

// 6. 握拳回树
feed(fist, 300);
check('散开握拳回树', count('reset') === 3 && controller.currentSceneState === 'tree');

// 7. 运动门控：移动中不触发散开，停稳后触发
const movingBloom = count('bloom');
feedRamp(open, 10, 0.03);
check('移动中不触发散开', count('bloom') === movingBloom);
feed(open, 900, 0.3);
check('停稳后张开触发散开', count('bloom') === movingBloom + 1);

if (failed) {
  console.log('\n事件序列：');
  for (const event of events) console.log(event);
  process.exitCode = 1;
} else {
  console.log('\n手势状态机验收通过。');
}
