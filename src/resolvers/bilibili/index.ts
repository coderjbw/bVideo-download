import type { Resolver, ResolvedVideo, ResolvedPage, MediaSource } from '../types';
import { parseBilibiliUrl, type BilibiliPageRef } from './parse-page';
import { fetchView, fetchPlayurl, dashToSources } from './api';
import { fetchBangumiSeason, fetchCheeseSeason, fetchBangumiPlayurl } from './bangumi';

/**
 * 解析普通投稿: view 拿到所有 P 列表(只拿元数据)
 * 当前请求的 P 立即拉 playurl,其它 P 留给前端按需调 GET_PAGE_SOURCES。
 */
async function resolveVideo(ref: BilibiliPageRef): Promise<ResolvedVideo> {
  const view = await fetchView({ bvid: ref.bvid, aid: ref.aid });
  const pages: ResolvedPage[] = view.pages.map((p) => ({
    page: p.page,
    cid: p.cid,
    title: p.part || view.title,
    duration: p.duration,
    sourcesLoaded: false,
    sources: [],
  }));

  // 当前 P 立即拉 sources
  const cur = pages.find((p) => p.page === ref.page) || pages[0];
  if (cur) {
    try {
      const playurl = await fetchPlayurl({ bvid: view.bvid, cid: Number(cur.cid) });
      cur.sources = dashToSources(playurl);
      cur.sourcesLoaded = true;
    } catch (e) {
      console.warn('[bili] resolve initial page sources failed', e);
    }
  }

  return {
    site: 'bilibili',
    kind: 'video',
    title: view.title,
    cover: view.pic,
    pageCount: view.videos,
    pages,
    initialPage: cur?.page ?? 1,
    bvid: view.bvid,
    aid: view.aid,
  };
}

async function resolveBangumi(ref: BilibiliPageRef, kind: 'bangumi' | 'cheese'): Promise<ResolvedVideo> {
  const season =
    kind === 'cheese'
      ? await fetchCheeseSeason({ epId: ref.epId, seasonId: ref.seasonId })
      : await fetchBangumiSeason({ epId: ref.epId, seasonId: ref.seasonId });

  const eps = season.episodes;
  if (!eps?.length) throw new Error('未找到任何剧集');

  const pages: ResolvedPage[] = eps.map((ep, idx) => ({
    page: idx + 1,
    cid: ep.cid,
    title:
      // 番剧的 long_title 通常更具描述性
      ('long_title' in ep && ep.long_title) ? `${ep.title} ${ep.long_title}` : ep.title || `EP${idx + 1}`,
    duration: 'duration' in ep && typeof ep.duration === 'number' ? Math.floor(ep.duration / 1000) : 0,
    sourcesLoaded: false,
    sources: [],
    epId: ep.id,
  }));

  // 定位用户当前点击的那一集
  let initialPage = 1;
  if (ref.epId) {
    const found = pages.find((p) => p.epId === ref.epId);
    if (found) initialPage = found.page;
  }

  // 立刻拉首集 sources
  const cur = pages[initialPage - 1];
  if (cur && cur.epId !== undefined) {
    try {
      const sources = await fetchBangumiPlayurl({
        kind,
        epId: cur.epId,
        cid: Number(cur.cid),
      });
      cur.sources = sources;
      cur.sourcesLoaded = true;
    } catch (e) {
      console.warn('[bili] resolve initial bangumi sources failed', e);
    }
  }

  return {
    site: 'bilibili',
    kind,
    title: season.title,
    cover: season.cover,
    pageCount: pages.length,
    pages,
    initialPage,
    seasonId: season.season_id,
  };
}

/** 按需拉取某一 P 的清晰度列表(供 popup 在用户勾选其它 P 时调用) */
export async function getPageSources(opts: {
  kind: 'video' | 'bangumi' | 'cheese';
  bvid?: string;
  aid?: number;
  cid: number;
  epId?: number;
  qn?: number;
}): Promise<MediaSource[]> {
  if (opts.kind === 'bangumi' || opts.kind === 'cheese') {
    if (opts.epId === undefined) throw new Error('番剧/课程必须提供 epId');
    return fetchBangumiPlayurl({
      kind: opts.kind,
      epId: opts.epId,
      cid: opts.cid,
      qn: opts.qn,
    });
  }
  const playurl = await fetchPlayurl({
    bvid: opts.bvid,
    aid: opts.aid,
    cid: opts.cid,
    qn: opts.qn,
  });
  return dashToSources(playurl);
}

export const bilibiliResolver: Resolver = {
  match(url: string): boolean {
    try {
      const u = new URL(url);
      return /(^|\.)bilibili\.com$/i.test(u.hostname);
    } catch {
      return false;
    }
  },

  async resolve(url: string): Promise<ResolvedVideo> {
    const ref = parseBilibiliUrl(url);
    if (ref.kind === 'bangumi' || ref.kind === 'cheese') {
      return resolveBangumi(ref, ref.kind);
    }
    return resolveVideo(ref);
  },
};
