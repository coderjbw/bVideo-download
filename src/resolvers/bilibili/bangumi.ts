// B 站番剧 / 课程 API。
// 番剧: /pgc/view/web/season + /pgc/player/web/playurl
// 课程: /pugv/view/web/season + /pugv/player/web/playurl

import type { MediaSource } from '../types';
import { qnLabel } from './quality-map';
import { BILI_REFERER } from './api';

interface BangumiSeasonData {
  season_id: number;
  title: string;
  cover: string;
  episodes: Array<{
    id: number;          // ep_id
    aid: number;
    bvid: string;
    cid: number;
    title: string;       // 通常是集数 "1"
    long_title: string;  // 副标题
    duration: number;    // 单位 ms
  }>;
}

interface CheeseSeasonData {
  season_id: number;
  title: string;
  cover: string;
  episodes: Array<{
    id: number;
    aid: number;
    cid: number;
    title: string;
    duration: number;
  }>;
}

interface BangumiPlayurlData {
  code: number;
  message: string;
  result?: {
    quality: number;
    accept_quality: number[];
    accept_description: string[];
    dash?: {
      video: Array<{
        id: number;
        baseUrl: string;
        base_url?: string;
        bandwidth: number;
        codecs: string;
      }>;
      audio: Array<{
        id: number;
        baseUrl: string;
        base_url?: string;
        bandwidth: number;
        codecs: string;
      }>;
    };
  };
}

async function biliJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { credentials: 'include' });
  if (!r.ok) throw new Error(`HTTP ${r.status} on ${url}`);
  return (await r.json()) as T;
}

interface BangumiResp {
  code: number;
  message: string;
  result?: BangumiSeasonData;
}
interface CheeseResp {
  code: number;
  message: string;
  data?: CheeseSeasonData;
}

export async function fetchBangumiSeason(opts: {
  epId?: number;
  seasonId?: number;
}): Promise<BangumiSeasonData> {
  const params = new URLSearchParams();
  if (opts.epId !== undefined) params.set('ep_id', String(opts.epId));
  else if (opts.seasonId !== undefined) params.set('season_id', String(opts.seasonId));
  else throw new Error('需要 epId 或 seasonId');

  const json = await biliJson<BangumiResp>(
    `https://api.bilibili.com/pgc/view/web/season?${params}`,
  );
  if (json.code !== 0 || !json.result) {
    throw new Error(`番剧元数据获取失败 (code=${json.code}): ${json.message}`);
  }
  return json.result;
}

export async function fetchCheeseSeason(opts: {
  epId?: number;
  seasonId?: number;
}): Promise<CheeseSeasonData> {
  const params = new URLSearchParams();
  if (opts.epId !== undefined) params.set('ep_id', String(opts.epId));
  else if (opts.seasonId !== undefined) params.set('season_id', String(opts.seasonId));
  else throw new Error('需要 epId 或 seasonId');

  const json = await biliJson<CheeseResp>(
    `https://api.bilibili.com/pugv/view/web/season?${params}`,
  );
  if (json.code !== 0 || !json.data) {
    throw new Error(`课程元数据获取失败 (code=${json.code}): ${json.message}`);
  }
  return json.data;
}

/** 番剧/课程播放地址。kind 决定走哪个 endpoint。 */
export async function fetchBangumiPlayurl(opts: {
  kind: 'bangumi' | 'cheese';
  epId: number;
  cid: number;
  qn?: number;
}): Promise<MediaSource[]> {
  const params = new URLSearchParams();
  params.set('ep_id', String(opts.epId));
  params.set('cid', String(opts.cid));
  params.set('qn', String(opts.qn ?? 127));
  params.set('fnval', '4048');
  params.set('fnver', '0');
  params.set('fourk', '1');

  const endpoint =
    opts.kind === 'cheese'
      ? `https://api.bilibili.com/pugv/player/web/playurl?${params}`
      : `https://api.bilibili.com/pgc/player/web/playurl?${params}`;

  const json = await biliJson<BangumiPlayurlData>(endpoint);
  if (json.code !== 0 || !json.result) {
    throw new Error(`播放地址获取失败 (code=${json.code}): ${json.message}`);
  }
  const dash = json.result.dash;
  if (!dash) throw new Error('该集暂无 DASH 格式');

  const audio = dash.audio?.[0];
  if (!audio) throw new Error('未找到音频流');
  const audioUrl = audio.baseUrl || audio.base_url || '';

  const byQn = new Map<number, (typeof dash.video)[number]>();
  for (const v of dash.video) {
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
