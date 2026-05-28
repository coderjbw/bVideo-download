// 共享消息协议。
//
// 路由约定:
//   - 'ENSURE_OFFSCREEN'    background
//   - 'RESOLVE'             background (调站点 resolver)
//   - 'INSTALL_DNR_RULE' / 'REMOVE_DNR_RULE'   background (改请求头)
//   - 'OFFSCREEN_READY'     background (offscreen 加载完通知)
//   - 'MERGE_TEST' (Port)   offscreen (M0 验证)
//   - 'DOWNLOAD_VIDEO' (Port) offscreen (M1+ 真实下载流程)
//
// 重要: 二进制(ArrayBuffer)不能走 sendMessage / port.postMessage,
//       会被 JSON 序列化丢失。改传 blob URL 字符串。

import type { ResolvedVideo, MediaSource } from '@/resolvers/types';

export type Message =
  | { type: 'ENSURE_OFFSCREEN' }
  | { type: 'ENSURE_OFFSCREEN_RESULT'; ok: boolean; error?: string }
  | { type: 'OFFSCREEN_READY' }

  // M0
  | { type: 'MERGE_TEST'; taskId: string; videoUrl: string; audioUrl: string }
  | { type: 'MERGE_TEST_RESULT'; taskId: string; ok: true; mp4Url: string; mp4Size: number; logs: string[] }
  | { type: 'MERGE_TEST_RESULT'; taskId: string; ok: false; error: string; logs: string[] }

  // M1
  | { type: 'RESOLVE'; url: string }
  | { type: 'RESOLVE_RESULT'; ok: true; video: ResolvedVideo }
  | { type: 'RESOLVE_RESULT'; ok: false; error: string }

  // M2: 按需拉某 P 的清晰度列表
  | {
      type: 'GET_PAGE_SOURCES';
      kind: 'video' | 'bangumi' | 'cheese';
      bvid?: string;
      aid?: number;
      cid: number;
      epId?: number;
      qn?: number;
    }
  | { type: 'GET_PAGE_SOURCES_RESULT'; ok: true; sources: MediaSource[] }
  | { type: 'GET_PAGE_SOURCES_RESULT'; ok: false; error: string }

  | {
      type: 'INSTALL_DNR_RULE';
      ruleId: number;
      urlFilter: string;          // DNR urlFilter
      headers: Record<string, string>; // 要注入的请求头
    }
  | { type: 'REMOVE_DNR_RULE'; ruleId: number }
  | { type: 'DNR_RULE_RESULT'; ok: boolean; error?: string }

  | {
      type: 'DOWNLOAD_VIDEO';
      taskId: string;
      title: string;
      source: MediaSource;
    }
  | {
      type: 'DOWNLOAD_PROGRESS';
      taskId: string;
      phase: 'fetch-video' | 'fetch-audio' | 'merge';
      loaded: number;
      total: number;
    }
  | {
      type: 'DOWNLOAD_RESULT';
      taskId: string;
      ok: true;
      mp4Url: string;
      mp4Size: number;
      logs: string[];
    }
  | {
      type: 'DOWNLOAD_RESULT';
      taskId: string;
      ok: false;
      error: string;
      logs: string[];
    };
