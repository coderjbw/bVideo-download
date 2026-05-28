// 把 @ffmpeg/core 的 dist 文件拷到 public/vendor，让扩展能通过 chrome.runtime.getURL 读到
// MV3 不允许从远程加载 wasm/worker，必须打包进扩展自身。
import { mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const projectRoot = join(__dirname, '..');
const targetDir = join(projectRoot, 'public', 'vendor');

let coreDir;
try {
  // 必须用 ESM 版: @ffmpeg/ffmpeg 0.12 的 module worker 通过 dynamic import() 加载 core,
  // UMD 版会因 document.currentScript / window 不可用而失败。
  // 直接拼路径,避免 package.json exports 限制
  coreDir = join(projectRoot, 'node_modules', '@ffmpeg', 'core', 'dist', 'esm');
  if (!existsSync(coreDir)) throw new Error('esm dir not found');
} catch (e) {
  console.warn('[copy-ffmpeg-core] @ffmpeg/core 未安装或结构变化,跳过:', e.message);
  process.exit(0);
}

const files = ['ffmpeg-core.js', 'ffmpeg-core.wasm'];
// 0.12.x 的 core 默认 single-thread,不带 worker。如果将来切到 mt 版本再加 worker。

mkdirSync(targetDir, { recursive: true });

let copied = 0;
for (const f of files) {
  const src = join(coreDir, f);
  if (!existsSync(src)) {
    console.warn(`[copy-ffmpeg-core] 缺少 ${f},跳过`);
    continue;
  }
  copyFileSync(src, join(targetDir, f));
  copied++;
}

console.log(`[copy-ffmpeg-core] 已拷贝 ${copied} 个文件到 ${targetDir}`);
