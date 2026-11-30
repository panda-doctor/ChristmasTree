import { build } from 'esbuild';
import { createRandom, randomHand } from './synthetic-hand.mjs';

const result = await build({
  entryPoints: ['src/gesture/poses.ts'],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  write: false,
  logLevel: 'silent',
});
const { analyzeHand } = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`
);

const CLASSES = ['open', 'fist', 'v', 'three', 'neutral'];
const ACTIVE = ['open', 'fist', 'v', 'three'];
const SAMPLES = Number(process.env.POSE_SAMPLES ?? 1000);
const matrix = Object.fromEntries(
  CLASSES.map((name) => [name, Object.fromEntries(CLASSES.map((c) => [c, 0]))]),
);
const stats = Object.fromEntries(
  CLASSES.map((name) => [
    name,
    { spread: 0, open: 0, fist: 0, v: 0, three: 0 },
  ]),
);

const rng = createRandom(0x7a11c0de);
for (const label of CLASSES) {
  for (let i = 0; i < SAMPLES; i++) {
    const analysis = analyzeHand(randomHand(label, { rng }));
    const predicted = analysis?.pose ?? 'neutral';
    matrix[label][predicted]++;
    if (analysis) {
      stats[label].spread += analysis.spread;
      stats[label].open += analysis.scores.open;
      stats[label].fist += analysis.scores.fist;
      stats[label].v += analysis.scores.v;
      stats[label].three += analysis.scores.three;
    }
  }
}

console.log(`合成姿态混淆矩阵（${SAMPLES} 样本 / 类，±30° 平面旋转，0.6–1.5 尺度，1% 抖动）`);
const header = ['真实\\预测', ...CLASSES.map((c) => c.padStart(8))].join('');
console.log(header);
for (const label of CLASSES) {
  const row = CLASSES.map((c) => String(matrix[label][c]).padStart(8)).join('');
  console.log(label.padEnd(8) + row);
}
for (const label of CLASSES) {
  const s = stats[label];
  console.log(
    `  ${label.padEnd(7)} spread=${(s.spread / SAMPLES).toFixed(2)} ` +
      `score(open/fist/v/three)=${(s.open / SAMPLES).toFixed(2)}/` +
      `${(s.fist / SAMPLES).toFixed(2)}/${(s.v / SAMPLES).toFixed(2)}/` +
      `${(s.three / SAMPLES).toFixed(2)}`,
  );
}

let failed = false;
for (const label of ACTIVE) {
  const recall = matrix[label][label] / SAMPLES;
  const falseTarget = ACTIVE.filter((c) => c !== label).reduce(
    (sum, c) => sum + matrix[label][c],
    0,
  ) / SAMPLES;
  console.log(
    `${label}: recall=${(recall * 100).toFixed(1)}% 互相误判=${(falseTarget * 100).toFixed(1)}%`,
  );
  if (recall < 0.95 || falseTarget > 0.02) failed = true;
}

const neutralRecall = matrix.neutral.neutral / SAMPLES;
const neutralFalseActive = ACTIVE.reduce(
  (sum, c) => sum + matrix.neutral[c],
  0,
) / SAMPLES;
console.log(
  `neutral: 保持中性=${(neutralRecall * 100).toFixed(1)}% 误触发姿态=${(neutralFalseActive * 100).toFixed(1)}%`,
);
// 中性样本与“略张开的放松手”存在天然重叠，允许 3% 误触发
if (neutralFalseActive > 0.03) failed = true;

if (failed) {
  console.error('姿态鲁棒性未达到验收线（≥95% 召回，≤2% 互相误判）。');
  process.exitCode = 1;
} else {
  console.log('姿态鲁棒性通过验收。');
}
