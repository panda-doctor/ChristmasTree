/**
 * 合成 21 点手部关键点，用于姿态鲁棒性与状态机测试。
 * 坐标是归一化画面坐标，y 向下；所有计算只使用 x/y。
 */

export function rotate2D(x, y, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [x * c - y * s, x * s + y * c];
}

/** 固定种子随机数，保证验收脚本可复现 */
export function createRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @param {object} options
 * @param {number[]} options.angles 四指 PIP 夹角（度），顺序为食指、中指、无名指、小指
 * @param {number} [options.scale]
 * @param {number} [options.rotation] 手掌平面旋转（弧度）
 * @param {number} [options.jitter] 每个关键点的归一化抖动幅度
 * @param {[number, number]} [options.offset] 手腕在画面中的位置
 * @returns {{x:number,y:number}[]}
 */
export function makeHand({
  angles,
  scale = 1,
  rotation = 0,
  jitter = 0,
  offset = [0.5, 0.86],
  rng = Math.random,
}) {
  const mcp = [
    [-0.085, -0.22],
    [0.0, -0.25],
    [0.08, -0.22],
    [0.15, -0.18],
  ];
  const lengths = [
    [0.105, 0.09],
    [0.115, 0.1],
    [0.105, 0.09],
    [0.085, 0.075],
  ];
  const palmX = 0.03;
  const points = new Array(21);

  const place = (index, [x, y]) => {
    const [rx, ry] = rotate2D(x, y, rotation);
    const jx = (rng() * 2 - 1) * jitter;
    const jy = (rng() * 2 - 1) * jitter;
    points[index] = {
      x: offset[0] + (rx + jx) * scale,
      y: offset[1] + (ry + jy) * scale,
    };
  };

  place(0, [0, 0]);
  // 拇指链；姿态判定不使用拇指，但叠加层 / 调试需要完整的 21 点
  place(1, [-0.12, -0.06]);
  place(2, [-0.17, -0.13]);
  place(3, [-0.21, -0.2]);
  place(4, [-0.24, -0.28]);

  const mcpIds = [5, 9, 13, 17];
  const pipIds = [6, 10, 14, 18];
  const dipIds = [7, 11, 15, 19];
  const tipIds = [8, 12, 16, 20];

  for (let finger = 0; finger < 4; finger++) {
    const [mx, my] = mcp[finger];
    const pipAngle = (angles[finger] * Math.PI) / 180;
    const dirX = (palmX - mx) * 0.02;
    const dirY = -1;
    const dirLen = Math.hypot(dirX, dirY);
    const ux = dirX / dirLen;
    const uy = dirY / dirLen;
    const [len1, len2] = lengths[finger];
    const px = mx + ux * len1;
    const py = my + uy * len1;

    // TIP-PIP 与 PIP-MCP 的夹角 = 180° - PIP，把指尖朝掌心方向卷曲
    const bend = Math.PI - pipAngle;
    const sign = mx < palmX ? 1 : -1;
    const [rx, ry] = rotate2D(ux, uy, bend * sign);
    const tx = px + rx * len2;
    const ty = py + ry * len2;

    place(mcpIds[finger], [mx, my]);
    place(pipIds[finger], [px, py]);
    place(dipIds[finger], [px + rx * len2 * 0.55, py + ry * len2 * 0.55]);
    place(tipIds[finger], [tx, ty]);
  }

  return points;
}

/** 五类测试姿态的随机 PIP 角度范围 */
export const POSE_RANGES = {
  open: [[160, 175], [160, 175], [160, 175], [160, 175]],
  fist: [
    [20, 70],
    [20, 70],
    [20, 70],
    [20, 70],
  ],
  v: [
    [160, 175],
    [160, 175],
    [25, 85],
    [25, 85],
  ],
  three: [
    [160, 175],
    [160, 175],
    [160, 175],
    [25, 85],
  ],
  neutral: [
    [125, 158],
    [125, 158],
    [125, 158],
    [125, 158],
  ],
};

export function randomAngles(ranges, rng = Math.random) {
  return ranges.map(
    ([min, max]) => min + rng() * Math.max(0, max - min),
  );
}

export function randomHand(label, { jitter = 0.01, rng = Math.random } = {}) {
  return makeHand({
    angles: randomAngles(POSE_RANGES[label], rng),
    scale: 0.6 + rng() * 0.9,
    rotation: ((rng() * 2 - 1) * 30 * Math.PI) / 180,
    jitter,
    rng,
  });
}
