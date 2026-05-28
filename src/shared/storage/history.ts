// 历史记录: 仅存页面 URL,FIFO 上限 200。
// 触发时机:用户点击下载按钮成功发起任务时(下载失败也保留,这是用户操作意图记录)。

const KEY = 'history';
const MAX = 200;

export interface HistoryEntry {
  url: string;
  ts: number;
}

export async function readHistory(): Promise<HistoryEntry[]> {
  const r = await chrome.storage.local.get(KEY);
  const list = r[KEY];
  return Array.isArray(list) ? list : [];
}

export async function addHistory(url: string): Promise<void> {
  const list = await readHistory();
  // 去重: 同 URL 已在历史中,移到最前
  const filtered = list.filter((e) => e.url !== url);
  filtered.unshift({ url, ts: Date.now() });
  // FIFO 截断
  if (filtered.length > MAX) filtered.length = MAX;
  await chrome.storage.local.set({ [KEY]: filtered });
}

export async function clearHistory(): Promise<void> {
  await chrome.storage.local.remove(KEY);
}
