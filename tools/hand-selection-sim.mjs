import { build } from 'esbuild';

const result = await build({
  entryPoints: ['src/gesture/handSelection.ts'],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  write: false,
  logLevel: 'silent',
});
const { HandSelector, normalizeHandedness } = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`
);

let failed = false;
const check = (name, condition, detail = '') => {
  console.log(`${condition ? 'PASS' : 'FAIL'} ${name}${detail ? ' · ' + detail : ''}`);
  if (!condition) failed = true;
};

const landmarksAt = (x) =>
  Array.from({ length: 21 }, (_, index) => ({
    x: index === 9 ? x : 0.5,
    y: 0.5,
    z: 0,
  }));

const hand = (rawLabel, x = 0.5) => ({
  landmarks: landmarksAt(x),
  handedness: rawLabel,
  handednessScore: 0.98,
});

// 原始视频帧未镜像：raw Right 对应用户右手
check('handedness 归一化', normalizeHandedness('Right', false) === 'right');
const selector = new HandSelector();

let now = 1000;
const both = selector.select(
  [hand('Right', 0.28), hand('Left', 0.72)],
  now,
);
check('双手时右手优先', both.primary?.hand === 'right');
check('左手作为副手保留', both.secondary.length === 1 && both.secondary[0].hand === 'left');

const leftOnlyDuringHold = selector.select([hand('Left', 0.72)], now + 200);
check(
  '右手离开 500ms 内不让左手接管',
  leftOnlyDuringHold.primary === null && leftOnlyDuringHold.primaryMissing,
  `secondary=${leftOnlyDuringHold.secondary.length}`,
);

const leftTakeover = selector.select([hand('Left', 0.72)], now + 701);
check(
  '右手离开超过 500ms 后左手接管',
  leftTakeover.primary?.hand === 'left' && leftTakeover.switched,
);

const rightReturns = selector.select(
  [hand('Right', 0.28), hand('Left', 0.72)],
  now + 1000,
);
check(
  '已锁定左手后右手回归不抢占',
  rightReturns.primary?.hand === 'left' && !rightReturns.switched,
);

// 没有 handedness 时，用镜像预览的掌心 x 兜底
const fallbackSelector = new HandSelector();
const fallback = fallbackSelector.select(
  [hand(null, 0.25), hand(null, 0.75)],
  now,
);
check(
  '无 handedness 时按镜像掌心位置选择右手',
  fallback.primary?.hand === 'right',
);

// 单独出现左手时仍可正常控制
const soloLeftSelector = new HandSelector();
const soloLeft = soloLeftSelector.select([hand('Left', 0.72)], now);
check('单手左手可控制', soloLeft.primary?.hand === 'left');

// 等待期内副手可以被显示，但绝不能成为 primary
const holdSelector = new HandSelector();
holdSelector.select([hand('Right', 0.28)], now);
const hold = holdSelector.select([hand('Left', 0.72)], now + 300);
check(
  '等待接管期间副手不进入动作状态',
  hold.primary === null && hold.secondary.length === 1 && hold.primaryMissing,
);

console.log('主手选择器基线：右手优先 / 500ms 接管 / 禁止抢占 / 副手不动作');
if (failed) process.exitCode = 1;
else console.log('双手主手选择验收通过。');
