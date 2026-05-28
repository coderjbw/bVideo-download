// Offscreen Document
// 职责: 跑 ffmpeg.wasm + 完成 fetch(下载) + 合流 + 输出 mp4 blob URL。
// 选择放在 offscreen 而不是 background:
//   - background SW 不支持 URL.createObjectURL,无法生成下载 mp4 的 blob URL
//   - background SW 会休眠中断长任务
//   - offscreen 是 DOM 环境,fetch / Blob / URL 都齐备

import { FFmpeg } from '@ffmpeg/ffmpeg';
import type { Message } from '@/shared/messages';

let ffmpegInstance: FFmpeg | null = null;
let ffmpegLoading: Promise<FFmpeg> | null = null;
const logs: string[] = [];

function pushLog(s: string) {
  logs.push(s);
  if (logs.length > 200) logs.splice(0, logs.length - 200);
  console.log('[ffmpeg]', s);
}

async function getFFmpeg(): Promise<FFmpeg> {
  if (ffmpegInstance) return ffmpegInstance;
  if (ffmpegLoading) return ffmpegLoading;

  ffmpegLoading = (async () => {
    const ff = new FFmpeg();
    ff.on('log', ({ message }) => pushLog(message));
    await ff.load({
      coreURL: chrome.runtime.getURL('vendor/ffmpeg-core.js'),
      wasmURL: chrome.runtime.getURL('vendor/ffmpeg-core.wasm'),
    });
    console.log('[offscreen] ffmpeg loaded');
    ffmpegInstance = ff;
    return ff;
  })();

  return ffmpegLoading;
}

async function fetchBytes(url: string): Promise<Uint8Array> {
  const r = await fetch(url, { credentials: 'omit' });
  if (!r.ok) throw new Error(`fetch ${url} -> ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

/** 带进度的下载,通过 port 推送 DOWNLOAD_PROGRESS */
async function fetchBytesWithProgress(
  url: string,
  port: chrome.runtime.Port,
  taskId: string,
  phase: 'fetch-video' | 'fetch-audio',
  headers?: Record<string, string>,
): Promise<Uint8Array> {
  const r = await fetch(url, {
    credentials: 'omit',
    headers: headers || undefined,
  });
  if (!r.ok) throw new Error(`fetch ${url} -> ${r.status}`);
  const total = Number(r.headers.get('content-length') || 0);

  if (!r.body) {
    // 回退: 一次性读完
    const buf = new Uint8Array(await r.arrayBuffer());
    port.postMessage({
      type: 'DOWNLOAD_PROGRESS',
      taskId,
      phase,
      loaded: buf.byteLength,
      total: buf.byteLength,
    } satisfies Message);
    return buf;
  }

  const reader = r.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    port.postMessage({
      type: 'DOWNLOAD_PROGRESS',
      taskId,
      phase,
      loaded,
      total,
    } satisfies Message);
  }

  const out = new Uint8Array(loaded);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

// ---------- M0: 简单合流(本地两个文件) ----------

async function mergeTest(taskId: string, videoUrl: string, audioUrl: string): Promise<Message> {
  logs.length = 0;
  try {
    if (!videoUrl || !audioUrl) throw new Error('videoUrl 或 audioUrl 为空');

    const [videoBytes, audioBytes] = await Promise.all([
      fetchBytes(videoUrl),
      fetchBytes(audioUrl),
    ]);

    const ff = await getFFmpeg();
    await ff.writeFile('v.input', videoBytes);
    await ff.writeFile('a.input', audioBytes);

    const code = await ff.exec(['-i', 'v.input', '-i', 'a.input', '-c', 'copy', '-y', 'out.mp4']);
    if (code !== 0) {
      return {
        type: 'MERGE_TEST_RESULT',
        taskId,
        ok: false,
        error: `ffmpeg exited with code ${code}`,
        logs: [...logs],
      };
    }

    const data = (await ff.readFile('out.mp4')) as Uint8Array;
    await ff.deleteFile('v.input').catch(() => {});
    await ff.deleteFile('a.input').catch(() => {});
    await ff.deleteFile('out.mp4').catch(() => {});

    const mp4Bytes = new Uint8Array(data.byteLength);
    mp4Bytes.set(data);
    const mp4Blob = new Blob([mp4Bytes], { type: 'video/mp4' });
    const mp4Url = URL.createObjectURL(mp4Blob);

    return {
      type: 'MERGE_TEST_RESULT',
      taskId,
      ok: true,
      mp4Url,
      mp4Size: data.byteLength,
      logs: [...logs],
    };
  } catch (err) {
    return {
      type: 'MERGE_TEST_RESULT',
      taskId,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      logs: [...logs],
    };
  }
}

// ---------- M1: 真实下载流程 ----------

async function downloadVideo(
  port: chrome.runtime.Port,
  msg: Extract<Message, { type: 'DOWNLOAD_VIDEO' }>,
): Promise<Message> {
  logs.length = 0;
  const { taskId, source } = msg;

  try {
    if (!source.audioUrl) {
      // 单文件直下(本身已含音轨,无需 ffmpeg)
      const videoBytes = await fetchBytesWithProgress(
        source.videoUrl,
        port,
        taskId,
        'fetch-video',
        source.headers,
      );
      const mp4Bytes = new Uint8Array(videoBytes.byteLength);
      mp4Bytes.set(videoBytes);
      const mp4Blob = new Blob([mp4Bytes], { type: 'video/mp4' });
      const mp4Url = URL.createObjectURL(mp4Blob);
      port.postMessage({
        type: 'DOWNLOAD_PROGRESS',
        taskId,
        phase: 'merge',
        loaded: 1,
        total: 1,
      } satisfies Message);
      return {
        type: 'DOWNLOAD_RESULT',
        taskId,
        ok: true,
        mp4Url,
        mp4Size: videoBytes.byteLength,
        logs: [...logs],
      };
    }

    // 拉视频流
    const videoBytes = await fetchBytesWithProgress(
      source.videoUrl,
      port,
      taskId,
      'fetch-video',
      source.headers,
    );

    // 拉音频流
    const audioBytes = await fetchBytesWithProgress(
      source.audioUrl,
      port,
      taskId,
      'fetch-audio',
      source.headers,
    );

    // 合流阶段进度发个 0/1 标识切换 phase
    port.postMessage({
      type: 'DOWNLOAD_PROGRESS',
      taskId,
      phase: 'merge',
      loaded: 0,
      total: 1,
    } satisfies Message);

    const ff = await getFFmpeg();
    await ff.writeFile('v.input', videoBytes);
    await ff.writeFile('a.input', audioBytes);

    const code = await ff.exec(['-i', 'v.input', '-i', 'a.input', '-c', 'copy', '-y', 'out.mp4']);
    if (code !== 0) {
      return {
        type: 'DOWNLOAD_RESULT',
        taskId,
        ok: false,
        error: `ffmpeg exited with code ${code}`,
        logs: [...logs],
      };
    }

    const data = (await ff.readFile('out.mp4')) as Uint8Array;
    await ff.deleteFile('v.input').catch(() => {});
    await ff.deleteFile('a.input').catch(() => {});
    await ff.deleteFile('out.mp4').catch(() => {});

    const mp4Bytes = new Uint8Array(data.byteLength);
    mp4Bytes.set(data);
    const mp4Blob = new Blob([mp4Bytes], { type: 'video/mp4' });
    const mp4Url = URL.createObjectURL(mp4Blob);

    port.postMessage({
      type: 'DOWNLOAD_PROGRESS',
      taskId,
      phase: 'merge',
      loaded: 1,
      total: 1,
    } satisfies Message);

    return {
      type: 'DOWNLOAD_RESULT',
      taskId,
      ok: true,
      mp4Url,
      mp4Size: data.byteLength,
      logs: [...logs],
    };
  } catch (err) {
    console.error('[offscreen] downloadVideo error', err);
    return {
      type: 'DOWNLOAD_RESULT',
      taskId,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      logs: [...logs],
    };
  }
}

// ---------- 端口路由 ----------

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'merge') {
    // M0
    port.onMessage.addListener(async (msg: Message) => {
      if (msg.type !== 'MERGE_TEST') return;
      const result = await mergeTest(msg.taskId, msg.videoUrl, msg.audioUrl);
      port.postMessage(result);
    });
    return;
  }
  if (port.name === 'download') {
    // M1
    port.onMessage.addListener(async (msg: Message) => {
      if (msg.type !== 'DOWNLOAD_VIDEO') return;
      const result = await downloadVideo(port, msg);
      port.postMessage(result);
    });
    return;
  }
});

chrome.runtime.sendMessage({ type: 'OFFSCREEN_READY' }).catch(() => {});

console.log('[offscreen] ready, listener registered');
