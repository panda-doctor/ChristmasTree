import { access, cp, mkdir, open, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 把 @mediapipe/tasks-vision 的 WASM 运行时复制到 public/wasm，
 * 让生产构建可以完全静态托管、不依赖 CDN。
 *
 * `npm run setup:gesture` 额外下载 hand_landmarker.task 模型到 public/models。
 * 模型缺失时代码会自动回退到官方 CDN。
 */
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);
const wasmSource = path.join(
  root,
  'node_modules',
  '@mediapipe',
  'tasks-vision',
  'wasm',
);
const wasmTarget = path.join(root, 'public', 'wasm');
const modelTarget = path.join(root, 'public', 'models', 'hand_landmarker.task');
const modelUrl =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

async function exists(target) {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

async function copyWasm() {
  if (!(await exists(wasmSource))) {
    console.warn(
      '[mediapipe] 未找到 node_modules/@mediapipe/tasks-vision/wasm，跳过本地 WASM 复制；运行时将回退 CDN。',
    );
    return;
  }
  await mkdir(wasmTarget, { recursive: true });
  await cp(wasmSource, wasmTarget, { recursive: true });
  console.log('[mediapipe] WASM 已复制到 public/wasm');
}

async function isModelValid() {
  if (!(await exists(modelTarget))) return false;
  try {
    const info = await stat(modelTarget);
    // 官方 float16 模型约 7.8MB；明显偏小视为下载中断
    if (info.size < 7_000_000) return false;
    const handle = await open(modelTarget, 'r');
    const header = Buffer.alloc(16);
    await handle.read(header, 0, header.length, 0);
    await handle.close();
    // .task 是 zip 包；官方文件前面可能带 2 个版本字节，
    // 因此不要求首字节就是 PK，只要前 16 字节里出现 PK 即可。
    return header.includes('PK');
  } catch {
    return false;
  }
}

async function downloadModel() {
  if (await isModelValid()) {
    console.log('[mediapipe] 本地手部模型校验通过，跳过下载');
    return;
  }

  console.log('[mediapipe] 正在下载 hand_landmarker.task …');
  await mkdir(path.dirname(modelTarget), { recursive: true });
  try {
    const response = await fetch(modelUrl, {
      // 国内网络下载 7.8MB 可能需要几分钟
      signal: AbortSignal.timeout(300_000),
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    await writeFile(modelTarget, buffer);
    console.log(
      `[mediapipe] 模型已保存到 public/models（${(buffer.length / 1024 / 1024).toFixed(1)} MB）`,
    );
  } catch (error) {
    console.warn(
      `[mediapipe] 模型下载失败：${error instanceof Error ? error.message : error}`,
    );
    console.warn(
      '[mediapipe] 不影响使用：开启手势时会自动回退到官方 CDN 模型。',
    );
  }
}

await copyWasm();
if (process.argv.includes('--with-model')) {
  await downloadModel();
}
