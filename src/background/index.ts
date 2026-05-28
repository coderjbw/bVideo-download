// Background Service Worker
// 职责:
//   - 创建 / 等待 Offscreen Document
//   - 调站点 Resolver(RESOLVE)
//   - 动态管理 declarativeNetRequest 规则,在下载阶段为请求注入 Referer
//
// 二进制下载和 ffmpeg 合流都在 offscreen 完成,本 SW 只做协调。

import type { Message } from '@/shared/messages';
import { bilibiliResolver, getPageSources } from '@/resolvers/bilibili';

const OFFSCREEN_PATH = 'src/offscreen/offscreen.html';
const READY_TIMEOUT_MS = 10_000;

let resolveReady: (() => void) | null = null;

function newReadyPromise(): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    setTimeout(() => reject(new Error('offscreen ready timeout')), READY_TIMEOUT_MS);
  });
}

async function hasOffscreenDocument(): Promise<boolean> {
  const getContexts = (chrome.runtime as unknown as {
    getContexts: (filter: { contextTypes: string[]; documentUrls: string[] }) => Promise<unknown[]>;
  }).getContexts;
  const contexts = await getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)],
  });
  return contexts.length > 0;
}

async function ensureOffscreen(): Promise<void> {
  if (await hasOffscreenDocument()) return;
  const waitReady = newReadyPromise();
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: [chrome.offscreen.Reason.BLOBS, chrome.offscreen.Reason.WORKERS],
    justification: '运行 ffmpeg.wasm 进行音视频合流',
  });
  await waitReady;
}

// ---------- Resolver ----------

async function dispatchResolve(url: string) {
  if (bilibiliResolver.match(url)) return await bilibiliResolver.resolve(url);
  throw new Error('暂不支持的 URL');
}

// ---------- DNR 规则 ----------

type DnrAction = chrome.declarativeNetRequest.RuleAction;

function buildHeaderRule(opts: {
  ruleId: number;
  urlFilter: string;
  headers: Record<string, string>;
}): chrome.declarativeNetRequest.Rule {
  const requestHeaders: chrome.declarativeNetRequest.ModifyHeaderInfo[] = Object.entries(
    opts.headers,
  ).map(([header, value]) => ({
    header,
    operation: 'set' as chrome.declarativeNetRequest.HeaderOperation,
    value,
  }));

  return {
    id: opts.ruleId,
    priority: 1,
    action: {
      type: 'modifyHeaders' as chrome.declarativeNetRequest.RuleActionType,
      requestHeaders,
    } as DnrAction,
    condition: {
      urlFilter: opts.urlFilter,
      resourceTypes: [
        'xmlhttprequest',
        'media',
        'sub_frame',
        'main_frame',
        'other',
      ] as chrome.declarativeNetRequest.ResourceType[],
    },
  };
}

async function installDnrRule(opts: {
  ruleId: number;
  urlFilter: string;
  headers: Record<string, string>;
}) {
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [opts.ruleId],
    addRules: [buildHeaderRule(opts)],
  });
}

async function removeDnrRule(ruleId: number) {
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [ruleId],
  });
}

async function clearAllDynamicRules() {
  const rules = await chrome.declarativeNetRequest.getDynamicRules();
  if (rules.length > 0) {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: rules.map((r) => r.id),
    });
  }
}

// ---------- 消息路由 ----------

chrome.runtime.onMessage.addListener((msg: Message, _sender, sendResponse) => {
  if (msg.type === 'OFFSCREEN_READY') {
    resolveReady?.();
    resolveReady = null;
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'ENSURE_OFFSCREEN') {
    ensureOffscreen()
      .then(() => sendResponse({ type: 'ENSURE_OFFSCREEN_RESULT', ok: true }))
      .catch((err) =>
        sendResponse({
          type: 'ENSURE_OFFSCREEN_RESULT',
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    return true;
  }

  if (msg.type === 'RESOLVE') {
    dispatchResolve(msg.url)
      .then((video) => sendResponse({ type: 'RESOLVE_RESULT', ok: true, video }))
      .catch((err) =>
        sendResponse({
          type: 'RESOLVE_RESULT',
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    return true;
  }

  if (msg.type === 'GET_PAGE_SOURCES') {
    getPageSources({
      kind: msg.kind,
      bvid: msg.bvid,
      aid: msg.aid,
      cid: msg.cid,
      epId: msg.epId,
      qn: msg.qn,
    })
      .then((sources) => sendResponse({ type: 'GET_PAGE_SOURCES_RESULT', ok: true, sources }))
      .catch((err) =>
        sendResponse({
          type: 'GET_PAGE_SOURCES_RESULT',
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    return true;
  }

  if (msg.type === 'INSTALL_DNR_RULE') {
    installDnrRule({
      ruleId: msg.ruleId,
      urlFilter: msg.urlFilter,
      headers: msg.headers,
    })
      .then(() => sendResponse({ type: 'DNR_RULE_RESULT', ok: true }))
      .catch((err) =>
        sendResponse({
          type: 'DNR_RULE_RESULT',
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    return true;
  }

  if (msg.type === 'REMOVE_DNR_RULE') {
    removeDnrRule(msg.ruleId)
      .then(() => sendResponse({ type: 'DNR_RULE_RESULT', ok: true }))
      .catch((err) =>
        sendResponse({
          type: 'DNR_RULE_RESULT',
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    return true;
  }

  return false;
});

chrome.runtime.onInstalled.addListener(() => {
  clearAllDynamicRules().catch(console.error);
});

chrome.runtime.onStartup.addListener(() => {
  clearAllDynamicRules().catch(console.error);
});
