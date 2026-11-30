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

const video = { videoWidth: 640, videoHeight: 480 };
const events = [];
const controller = new GestureController(video, {
  onRotate: (dx, dy) => events.push({ type: 'rotate', dx, dy }),
  onStatus: (text) => events.push({ type: 'status', text }),
  onActiveChange: () => {},
  onBloom: (shape) => events.push({ type: 'bloom', shape }),
  onReset: () => events.push({ type: 'reset' }),
  onPlayNext: () => events.push({ type: 'next' }),
  onQuality: (hint) => events.push({ type: 'quality', hint }),
  onTrack: () => {},
  onRecenter: () => events.push({ type: 'recenter' }),
});

let now = 10000;
const neutral = makeHand({ angles: [140, 140, 140, 140], jitter: 0 });
const open = makeHand({ angles: [175, 175, 175, 175], jitter: 0 });
const vHand = makeHand({ angles: [175, 175, 60, 60], jitter: 0 });
const fist = makeHand({ angles: [35, 35, 35, 35], jitter: 0 });
const point = makeHand({ angles: [175, 60, 60, 60], jitter: 0 });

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
const feedLoss = (ms) => {
  for (let i = 0; i < Math.ceil(ms / 40); i++) {
    now += 40;
    controller.ingestLandmarks(null, now);
  }
};
const count = (type) => events.filter((e) => e.type === type).length;
const lastBloom = () => [...events].reverse().find((e) => e.type === 'bloom');

let failed = false;
const check = (name, condition, detail = '') => {
  console.log(`${condition ? 'PASS' : 'FAIL'} ${name}${detail ? ' · ' + detail : ''}`);
  if (!condition) failed = true;
};

// 1. 树状态旋转：中性 / 握拳
for (const [name, hand] of [
  ['neutral', neutral],
  ['fist', fist],
]) {
  feed(hand, 200);
  const before = count('rotate');
  feedRamp(hand, 4, 0.02);
  check(`${name} 姿态可旋转`, count('rotate') > before, `${count('rotate') - before} 次`);
}

// 2. 树状态 open / V 选择形态，并显示第一张
const beforeHeart = count('bloom');
feed(open, 300);
check('树状态张开散成心形', count('bloom') - beforeHeart === 1 && lastBloom()?.shape === 'heart');
check('散开后进入 heart 上下文', controller.currentSceneState === 'heart');
feed(neutral, 200);
feed(fist, 300);
check('握拳回树', count('reset') >= 1 && controller.currentSceneState === 'tree');

const beforeText = count('bloom');
feed(vHand, 300);
check('树状态 V 直接散成文字', count('bloom') - beforeText === 1 && lastBloom()?.shape === 'text');
check('散开后进入 text 上下文', controller.currentSceneState === 'text');

// 3. 散开后 open↔V 交替前进；保持同一手势不重复
const playStart = count('next');
feed(open, 300);
check('文字状态 open 前进一张', count('next') - playStart === 1);
const held = count('next');
feed(open, 600);
check('保持 open 不重复前进', count('next') === held);

feed(neutral, 200);
const sameAfterNeutral = count('next');
feed(open, 300);
check('neutral 后回到 open 不前进', count('next') === sameAfterNeutral);

feed(neutral, 200);
feed(vHand, 300);
check('open→V 前进第二张', count('next') === sameAfterNeutral + 1);

feed(neutral, 200);
feed(open, 300);
check('V→open 前进第三张', count('next') === sameAfterNeutral + 2);

// 4. 散开状态没有旋转；握拳退出
const rotateInScatter = count('rotate');
feed(neutral, 200);
feedRamp(neutral, 4, 0.02);
check('散开状态手不旋转', count('rotate') === rotateInScatter);

const resetBefore = count('reset');
feed(fist, 300);
check('散开握拳回树', count('reset') - resetBefore === 1 && controller.currentSceneState === 'tree');

// 5. 不再有单指事件，也不会误触发播放
feed(point, 500);
check('单指不再触发任何动作', count('next') === sameAfterNeutral + 2 && count('reset') === resetBefore + 1);

// 6. 无长按张开退出；散开后保持 open 不应回树
feed(open, 300);
feed(open, 1600);
check('移除长按张开退出', controller.currentSceneState === 'heart');
feed(fist, 300);

// 7. 运动门控：移动中不触发散开，停稳后触发
const movingBloom = count('bloom');
feedRamp(open, 10, 0.03);
check('移动中不触发散开', count('bloom') === movingBloom);
feed(open, 900, 0.3);
check('停稳后张开触发散开', count('bloom') === movingBloom + 1);
check('散开状态固定沿用 heart', controller.currentSceneState === 'heart');
feed(fist, 300);

// 8. 贴边保持与 500ms 丢帧保持
const recenterBefore = count('recenter');
const edgeHand = makeHand({
  angles: [140, 140, 140, 140],
  jitter: 0,
  offset: [0.86, 0.86],
});
feed(edgeHand, 500, 0.01);
check('贴边不丢手', count('recenter') === recenterBefore);
feedLoss(300);
check('短丢帧不立即回正', count('recenter') === recenterBefore);
feedLoss(800);
check('超时平滑回正一次', count('recenter') - recenterBefore === 1);

if (failed) {
  console.log('\n事件序列：');
  for (const event of events) console.log(event);
  process.exitCode = 1;
} else {
  console.log('\n手势状态机验收通过。');
}
