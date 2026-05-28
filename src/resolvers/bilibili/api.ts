// B 站官方 API 调用 - 普通投稿视频。

import type { MediaSource } from '../types';
import { qnLabel } from './quality-map';

interface BiliApiResp<T> {
  code: number;
  message: string;
  data: T;
}

export interface ViewData {
  bvid: string;
  aid: number;
  title: string;
  pic: string;
  videos: number;
  duration: number;
  pages: Array<{
    cid: number;
    page: number;
    part: string;
    duration: number;
  }>;
}

interface DashTrack {
  id: number;
  baseUrl: string;
  base_url?: string;
  bandwidth: number;
  codecs: string;
  width?: number;
  height?: number;
  frameRate?: string;
}

interface PlayurlData {
  quality: number;
  accept_quality: number[];
  accept_description: string[];
  dash?: {
    duration: number;
    video: DashTrack[];
    audio: DashTrack[];
  };
  durl?: unknown;
}

export const BILI_REFERER = 'https://www.bilibili.com/';

async function biliFetch<T>(url: string): Promise<T> {
  const r = await fetch(url, { credentials: 'include' });
  if (!r.ok) throw new Error(`HTTP ${r.status} on ${url}`);
  const json = (await r.json()) as BiliApiResp<T>;
  if (json.code !== 0) throw new Error(`B 站 API 错误 (code=${json.code}): ${json.message}`);
  return json.data;
}

export async function fetchView(ref: { bvid?: string; aid?: number }): Promise<ViewData> {
  const params = new URLSearchParams();
  if (ref.bvid) params.set('bvid', ref.bvid);
  else if (ref.aid !== undefined) params.set('aid', String(ref.aid));
  else throw new Error('必须提供 bvid 或 aid');
  return biliFetch<ViewData>(`https://api.bilibili.com/x/web-interface/view?${params}`);
}

export async function fetchPlayurl(opts: {
  bvid?: string;
  aid?: number;
  cid: number;
  qn?: number;
}): Promise<PlayurlData> {
  const params = new URLSearchParams();
  if (opts.bvid) params.set('bvid', opts.bvid);
  else if (opts.aid !== undefined) params.set('avid', String(opts.aid));
  else throw new Error('必须提供 bvid 或 aid');
  params.set('cid', String(opts.cid));
  params.set('qn', String(opts.qn ?? 127));
  params.set('fnval', '4048');
  params.set('fnver', '0');
  params.set('fourk', '1');
  return biliFetch<PlayurlData>(`https://api.bilibili.com/x/player/wbi/playurl?${params}`);
}

/** 把 playurl 的 DASH 列表转换成 MediaSource[] */
export function dashToSources(playurl: PlayurlData): MediaSource[] {
  if (!playurl.dash) {
    throw new Error('该视频暂无 DASH 格式(可能是老视频)');
  }
  const audio = playurl.dash.audio?.[0];
  if (!audio) throw new Error('未找到音频流');
  const audioUrl = audio.baseUrl || audio.base_url || '';

  const byQn = new Map<number, DashTrack>();
  for (const v of playurl.dash.video) {
    const ex = byQn.get(v.id);
    if (!ex || (v.bandwidth ?? 0) > (ex.bandwidth ?? 0)) byQn.set(v.id, v);
  }

  const sources: MediaSource[] = [];
  for (const qn of Array.from(byQn.keys()).sort((a, b) => b - a)) {
    const v = byQn.get(qn)!;
    const videoUrl = v.baseUrl || v.base_url || '';
    if (!videoUrl) continue;
    sources.push({
      qualityId: qn,
      qualityLabel: qnLabel(qn),
      videoUrl,
      audioUrl,
      videoCodec: v.codecs,
      audioCodec: audio.codecs,
      needMerge: true,
      headers: { Referer: BILI_REFERER },
    });
  }
  return sources;
}
