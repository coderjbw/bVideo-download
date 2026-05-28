// M2 Popup UI:
//   1) 自动读当前 tab URL 或允许手动粘贴; 提供历史面板回填
//   2) 解析后展示分 P 复选框矩阵(默认勾选当前 P)
//   3) 切换其他 P 时,如未加载 sources 则按需 GET_PAGE_SOURCES
//   4) 选清晰度后,把所有勾选 P 串行下载
//   5) 下载发起时记录 URL 到历史(去重 + FIFO 200)

import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Message } from '@/shared/messages';
import type { ResolvedVideo, ResolvedPage, MediaSource } from '@/resolvers/types';
import { addHistory, readHistory, clearHistory, type HistoryEntry } from '@/shared/storage/history';
import './popup.css';

async function send<T extends Message>(msg: Message): Promise<T> {
  return (await chrome.runtime.sendMessage(msg)) as T;
}

function sanitizeFilename(name: string): string {
  return name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 120);
}

function buildUrlFilter(url: string): string {
  try {
    const u = new URL(url);
    return `||${u.hostname}/`;
  } catch {
    return url;
  }
}

interface ResolveState {
  status: 'idle' | 'resolving' | 'ok' | 'error';
  error?: string;
  video?: ResolvedVideo;
}

interface DownloadState {
  status: 'idle' | 'running' | 'ok' | 'error';
  // 多 P 串行进度
  currentIndex?: number;        // 0-based,正在下载第几个被勾选的 P
  totalCount?: number;          // 总共要下几个
  currentTitle?: string;        // 当前 P 标题
  phase?: string;
  loaded?: number;
  total?: number;
  error?: string;
  logs?: string[];
  /** 已成功下载的 P 数 */
  doneCount?: number;
}

/** 用一次 GET_PAGE_SOURCES 同步把 page.sources 填上 */
async function loadPageSources(video: ResolvedVideo, page: ResolvedPage): Promise<MediaSource[]> {
  if (page.sourcesLoaded && page.sources.length > 0) return page.sources;
  const r = await send<Extract<Message, { type: 'GET_PAGE_SOURCES_RESULT' }>>({
    type: 'GET_PAGE_SOURCES',
    kind: video.kind,
    bvid: video.bvid,
    aid: video.aid,
    cid: Number(page.cid),
    epId: page.epId,
  });
  if (!r.ok) throw new Error(r.error);
  return r.sources;
}

function App() {
  const [url, setUrl] = useState('');
  const [resolveState, setResolveState] = useState<ResolveState>({ status: 'idle' });
  /** 选中的 P 集合 (page 字段) */
  const [selectedPages, setSelectedPages] = useState<Set<number>>(new Set());
  /** 选中的清晰度 qn(对所有 P 用同一个,fallback 到该 P 最高可用) */
  const [selectedQn, setSelectedQn] = useState<number | undefined>(undefined);
  const [download, setDownload] = useState<DownloadState>({ status: 'idle' });
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  /** 正在懒加载 sources 的 page 集合,用于禁用 UI */
  const [loadingPages, setLoadingPages] = useState<Set<number>>(new Set());

  // 初始化:读 history + 读当前 tab
  useEffect(() => {
    (async () => {
      try {
        readHistory().then(setHistory);
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab?.url && /bilibili\.com/.test(tab.url)) setUrl(tab.url);
      } catch {
        /* ignore */
      }
    })();
  }, []);

  const video = resolveState.video;

  /** 已加载 sources 的 P 中,可用的 qn 集合(交集,确保所选 qn 在所有勾选 P 上都可用更安全;但用户分 P 之间清晰度可能差异较大,这里用并集,下载时 fallback) */
  const availableQns = useMemo(() => {
    if (!video) return [] as { qn: number; label: string }[];
    const map = new Map<number, string>();
    for (const p of video.pages) {
      if (!p.sourcesLoaded) continue;
      for (const s of p.sources) {
        if (!map.has(s.qualityId)) map.set(s.qualityId, s.qualityLabel);
      }
    }
    return Array.from(map.entries())
      .map(([qn, label]) => ({ qn, label }))
      .sort((a, b) => b.qn - a.qn);
  }, [video, loadingPages]);

  const onResolve = async () => {
    if (!url.trim()) return;
    setResolveState({ status: 'resolving' });
    setDownload({ status: 'idle' });
    setSelectedPages(new Set());
    setSelectedQn(undefined);
    try {
      const res = await send<Extract<Message, { type: 'RESOLVE_RESULT' }>>({
        type: 'RESOLVE',
        url: url.trim(),
      });
      if (!res?.ok) throw new Error(res?.error || '未知错误');
      const v = res.video;
      // 默认勾选当前 P
      setSelectedPages(new Set([v.initialPage]));
      // 默认选当前 P 最高 qn
      const cur = v.pages.find((p) => p.page === v.initialPage);
      const defaultQn = cur?.sources?.[0]?.qualityId;
      setSelectedQn(defaultQn);
      setResolveState({ status: 'ok', video: v });
    } catch (e) {
      setResolveState({ status: 'error', error: e instanceof Error ? e.message : String(e) });
    }
  };

  /** 切换勾选某 P;如该 P 还没 sources,则按需加载 */
  const togglePage = async (page: ResolvedPage) => {
    const already = selectedPages.has(page.page);
    const next = new Set(selectedPages);
    if (already) {
      next.delete(page.page);
      setSelectedPages(next);
      return;
    }
    next.add(page.page);
    setSelectedPages(next);
    if (!page.sourcesLoaded && video) {
      setLoadingPages((s) => new Set(s).add(page.page));
      try {
        const sources = await loadPageSources(video, page);
        // 直接 mutate 后,触发一次 re-render
        page.sources = sources;
        page.sourcesLoaded = true;
        setResolveState((rs) => ({ ...rs }));
      } catch (e) {
        console.warn('[popup] load page sources failed', e);
      } finally {
        setLoadingPages((s) => {
          const ns = new Set(s);
          ns.delete(page.page);
          return ns;
        });
      }
    }
  };

  /** 单个 P 下载流程,封装为 Promise */
  async function downloadOnePage(
    v: ResolvedVideo,
    page: ResolvedPage,
    source: MediaSource,
    onProgress: (phase: string, loaded: number, total: number) => void,
  ): Promise<{ ok: boolean; error?: string; logs?: string[] }> {
    const ruleId = Math.floor(Math.random() * 1_000_000) + 1;
    const taskId = crypto.randomUUID();
    try {
      if (source.headers && Object.keys(source.headers).length > 0) {
        const dnrFilter = buildUrlFilter(source.videoUrl);
        const r = await send<Extract<Message, { type: 'DNR_RULE_RESULT' }>>({
          type: 'INSTALL_DNR_RULE',
          ruleId,
          urlFilter: dnrFilter,
          headers: source.headers,
        });
        if (!r.ok) throw new Error(`DNR 失败: ${r.error}`);
      }
      const ensure = await send<Extract<Message, { type: 'ENSURE_OFFSCREEN_RESULT' }>>({
        type: 'ENSURE_OFFSCREEN',
      });
      if (!ensure.ok) throw new Error(ensure.error || 'offscreen 创建失败');

      const result = await new Promise<Extract<Message, { type: 'DOWNLOAD_RESULT' }>>(
        (resolve, reject) => {
          const port = chrome.runtime.connect({ name: 'download' });
          let settled = false;
          port.onMessage.addListener((m: Message) => {
            if (m.type === 'DOWNLOAD_PROGRESS' && m.taskId === taskId) {
              onProgress(m.phase, m.loaded, m.total);
            } else if (m.type === 'DOWNLOAD_RESULT' && m.taskId === taskId) {
              settled = true;
              port.disconnect();
              resolve(m);
            }
          });
          port.onDisconnect.addListener(() => {
            if (!settled) reject(new Error('port disconnected'));
          });
          port.postMessage({
            type: 'DOWNLOAD_VIDEO',
            taskId,
            // 文件名用 视频标题 + P 标题
            title:
              v.pageCount > 1
                ? `${v.title}_P${page.page}_${page.title}`
                : v.title,
            source,
          } satisfies Message);
        },
      );

      if (!result.ok) {
        return { ok: false, error: result.error, logs: result.logs };
      }
      const filename = `${sanitizeFilename(
        v.pageCount > 1 ? `${v.title}_P${page.page}_${page.title}` : v.title,
      )}_${source.qualityLabel}.mp4`;
      await chrome.downloads.download({
        url: result.mp4Url,
        filename,
        saveAs: false, // 多 P 时连续下载, saveAs 会反复弹窗
      });
      return { ok: true, logs: result.logs };
    } finally {
      send({ type: 'REMOVE_DNR_RULE', ruleId } satisfies Message).catch(() => {});
    }
  }

  const onDownload = async () => {
    if (!video || selectedQn === undefined) return;
    const targets = video.pages
      .filter((p) => selectedPages.has(p.page))
      .sort((a, b) => a.page - b.page);
    if (targets.length === 0) return;

    // 写历史(去重 FIFO),失败也不阻塞下载
    addHistory(url.trim()).then(() => readHistory().then(setHistory)).catch(() => {});

    setDownload({
      status: 'running',
      currentIndex: 0,
      totalCount: targets.length,
      doneCount: 0,
    });

    const allLogs: string[] = [];
    let firstError: string | undefined;

    for (let i = 0; i < targets.length; i++) {
      const page = targets[i];
      // 该 P 可能未加载 sources(用户未点过它),先确保加载
      let sources = page.sources;
      if (!page.sourcesLoaded) {
        try {
          sources = await loadPageSources(video, page);
          page.sources = sources;
          page.sourcesLoaded = true;
        } catch (e) {
          firstError = `P${page.page} 拉清晰度失败: ${e instanceof Error ? e.message : String(e)}`;
          break;
        }
      }
      // 选定 qn,fallback 到该 P 最高
      const source =
        sources.find((s) => s.qualityId === selectedQn) || sources[0];
      if (!source) {
        firstError = `P${page.page} 无可用清晰度`;
        break;
      }

      setDownload((d) => ({
        ...d,
        currentIndex: i,
        currentTitle: page.title,
        phase: 'init',
        loaded: 0,
        total: 0,
      }));

      const r = await downloadOnePage(video, page, source, (phase, loaded, total) => {
        setDownload((d) => ({ ...d, phase, loaded, total }));
      });
      if (r.logs) allLogs.push(`==== P${page.page} ====`, ...r.logs);
      if (!r.ok) {
        firstError = `P${page.page} 下载失败: ${r.error}`;
        break;
      }
      setDownload((d) => ({ ...d, doneCount: (d.doneCount || 0) + 1 }));
    }

    if (firstError) {
      setDownload((d) => ({ ...d, status: 'error', error: firstError, logs: allLogs }));
    } else {
      setDownload((d) => ({ ...d, status: 'ok', logs: allLogs }));
    }
  };

  return (
    <div className="p-3 text-zinc-900 dark:text-zinc-100 space-y-2 w-[400px]">
      <div className="flex items-center justify-between">
        <h1 className="text-sm font-semibold">B站视频下载助手</h1>
        <button
          onClick={() => setShowHistory((v) => !v)}
          className="text-[11px] px-1.5 py-0.5 rounded border border-zinc-300 dark:border-zinc-700"
        >
          {showHistory ? '关闭' : `历史(${history.length})`}
        </button>
      </div>

      {showHistory && (
        <div className="border border-zinc-200 dark:border-zinc-700 rounded p-2 space-y-1 max-h-56 overflow-auto">
          <div className="flex items-center justify-between mb-1">
            <span className="text-xs text-zinc-500">最近 {history.length} 条</span>
            <button
              className="text-xs text-red-600"
              onClick={async () => {
                await clearHistory();
                setHistory([]);
              }}
            >
              清空
            </button>
          </div>
          {history.length === 0 ? (
            <p className="text-xs text-zinc-500">暂无</p>
          ) : (
            history.map((h) => (
              <div
                key={h.ts}
                className="text-[11px] flex items-center gap-1 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded px-1"
              >
                <button
                  className="flex-1 text-left truncate"
                  title={h.url}
                  onClick={() => {
                    setUrl(h.url);
                    setShowHistory(false);
                  }}
                >
                  {h.url}
                </button>
              </div>
            ))
          )}
        </div>
      )}

      <div>
        <label className="block text-xs mb-1">视频 URL</label>
        <input
          type="text"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://www.bilibili.com/video/BV..."
          className="w-full text-xs px-2 py-1.5 rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800"
        />
      </div>

      <div className="flex gap-2">
        <button
          onClick={onResolve}
          disabled={resolveState.status === 'resolving' || !url.trim()}
          className="flex-1 rounded bg-blue-600 text-white py-1.5 text-sm hover:bg-blue-700 disabled:opacity-50"
        >
          {resolveState.status === 'resolving' ? '解析中…' : '解析'}
        </button>
      </div>

      {resolveState.status === 'error' && (
        <p className="text-xs text-red-600 break-all">解析失败: {resolveState.error}</p>
      )}

      {resolveState.status === 'ok' && video && (
        <div className="space-y-2 pt-1 border-t border-zinc-200 dark:border-zinc-700">
          <p className="text-xs">
            <span className="font-medium">标题:</span> {video.title}
          </p>
          <p className="text-xs text-zinc-500">
            类型: {video.kind === 'video' ? '投稿' : video.kind === 'bangumi' ? '番剧' : '课程'}
            {' · '}
            {video.pageCount > 1 ? `${video.pageCount} 集/P` : '单集'}
          </p>

          {/* 分 P / 集 选择 */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs">选择要下载的 P/集 ({selectedPages.size})</label>
              <div className="flex gap-2">
                <button
                  className="text-[11px] text-blue-600"
                  onClick={() => setSelectedPages(new Set(video.pages.map((p) => p.page)))}
                >
                  全选
                </button>
                <button
                  className="text-[11px] text-zinc-500"
                  onClick={() => setSelectedPages(new Set())}
                >
                  清空
                </button>
              </div>
            </div>
            <div className="max-h-40 overflow-auto border border-zinc-200 dark:border-zinc-700 rounded p-1 space-y-0.5">
              {video.pages.map((p) => {
                const checked = selectedPages.has(p.page);
                const loading = loadingPages.has(p.page);
                return (
                  <label
                    key={p.page}
                    className="flex items-center gap-2 text-xs px-1 py-0.5 hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => togglePage(p)}
                    />
                    <span className="text-zinc-500 w-8 shrink-0">P{p.page}</span>
                    <span className="flex-1 truncate" title={p.title}>{p.title}</span>
                    {loading && <span className="text-[10px] text-zinc-400">加载中…</span>}
                    {p.sourcesLoaded && (
                      <span className="text-[10px] text-zinc-400">{p.sources.length} 档</span>
                    )}
                  </label>
                );
              })}
            </div>
          </div>

          {/* 清晰度 */}
          <div>
            <label className="block text-xs mb-1">清晰度(应用于所有勾选 P,缺失则降级到该 P 最高)</label>
            <select
              value={selectedQn ?? ''}
              onChange={(e) => setSelectedQn(Number(e.target.value))}
              className="w-full text-xs px-2 py-1.5 rounded border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-800"
            >
              {availableQns.length === 0 && <option value="">(暂无可选,先勾选一个 P)</option>}
              {availableQns.map((q) => (
                <option key={q.qn} value={q.qn}>
                  {q.label}
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={onDownload}
            disabled={
              download.status === 'running' ||
              selectedPages.size === 0 ||
              selectedQn === undefined
            }
            className="w-full rounded bg-emerald-600 text-white py-1.5 text-sm hover:bg-emerald-700 disabled:opacity-50"
          >
            {download.status === 'running'
              ? `下载中 (${(download.currentIndex ?? 0) + 1}/${download.totalCount})`
              : `下载 ${selectedPages.size} 个`}
          </button>
        </div>
      )}

      {download.status === 'running' && (
        <div className="text-xs space-y-1.5">
          {/* Overall progress */}
          <div className="flex items-center gap-2">
            <span className="shrink-0 text-zinc-500">
              {(download.currentIndex ?? 0) + 1}/{download.totalCount}
            </span>
            <div className="flex-1 h-1.5 bg-zinc-200 dark:bg-zinc-700 rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-500 rounded-full transition-all duration-300"
                style={{
                  width: `${(((download.currentIndex ?? 0) + 1) / (download.totalCount || 1)) * 100}%`,
                }}
              />
            </div>
          </div>
          {/* Current file progress */}
          {download.total && download.total > 1 ? (
            <div className="flex items-center gap-2">
              <span className="shrink-0 text-zinc-500">{download.phase}</span>
              <div className="flex-1 h-1.5 bg-zinc-200 dark:bg-zinc-700 rounded-full overflow-hidden">
                <div
                  className="h-full bg-blue-500 rounded-full transition-all duration-300"
                  style={{
                    width: `${((download.loaded || 0) / download.total) * 100}%`,
                  }}
                />
              </div>
              <span className="shrink-0 text-zinc-500">
                {((100 * (download.loaded || 0)) / download.total).toFixed(0)}%
              </span>
            </div>
          ) : (
            <p className="text-zinc-500">{download.phase}</p>
          )}
          {download.currentTitle && (
            <p className="text-zinc-400 truncate">{download.currentTitle}</p>
          )}
        </div>
      )}

      {download.status === 'error' && (
        <p className="text-xs text-red-600 break-all">
          {download.doneCount ? `已完成 ${download.doneCount} 个; ` : ''}
          失败: {download.error}
        </p>
      )}

      {download.status === 'ok' && (
        <p className="text-xs text-emerald-600">
          全部 {download.totalCount} 个已交给浏览器下载
        </p>
      )}

      {download.logs && download.logs.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer">ffmpeg logs ({download.logs.length})</summary>
          <pre className="mt-1 max-h-40 overflow-auto bg-zinc-100 dark:bg-zinc-800 p-2 rounded text-[11px]">
            {download.logs.join('\n')}
          </pre>
        </details>
      )}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
