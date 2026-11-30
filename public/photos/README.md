# 照片目录

把照片放在这个目录，文件名与 `src/config.ts` 的 `PHOTO_LAYOUT` 对应：

- `top.jpg`：树顶附近记忆星的照片
- `1.jpg`、`2.jpg` …：挂在树冠不同高度 / 角度的记忆星

照片默认完全隐藏，只有点亮对应金色记忆星时才加载并浮出。

建议：

- 正方形或接近正方形构图，长边 800–1200px；
- 单张压缩到 500KB 以内；
- 缺图会显示「照片待放入」占位图，不会白屏；
- 想增加照片，在 `PHOTO_LAYOUT` 中追加一条并调整
  `position.heightRatio`（0 树冠底部，1 树梢）和 `position.angle`（弧度）。

示例：

```ts
export const PHOTO_LAYOUT = [
  { file: 'top.jpg', position: 'star', caption: 'Sweet 16' },
  { file: '2023-trip.jpg', position: { heightRatio: 0.7, angle: 0.2 }, caption: '旅行' },
  { file: 'family.jpg', position: { heightRatio: 0.4, angle: 1.1 }, caption: '家人' },
];
```
