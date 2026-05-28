// B 站 URL 解析。
//
// 支持的形态:
//   普通投稿:  /video/BV1xxxxxx[?p=2]
//   番剧:      /bangumi/play/ep12345  或  /bangumi/play/ss67890
//   课程:      /cheese/play/ep12345   或  /cheese/play/ss67890

export type BilibiliKind = 'video' | 'bangumi' | 'cheese';

export interface BilibiliPageRef {
  kind: BilibiliKind;
  bvid?: string;
  aid?: number;
  /** 番剧/课程的 ep_id */
  epId?: number;
  /** 番剧/课程的 season_id */
  seasonId?: number;
  /** 普通投稿的分 P,从 1 开始 */
  page: number;
}

export class UnsupportedBilibiliUrlError extends Error {
  constructor(url: string) {
    super(`不支持的 B 站 URL: ${url}`);
  }
}

export function parseBilibiliUrl(rawUrl: string): BilibiliPageRef {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    throw new UnsupportedBilibiliUrlError(rawUrl);
  }

  if (!/(^|\.)bilibili\.com$/i.test(u.hostname)) {
    throw new UnsupportedBilibiliUrlError(rawUrl);
  }

  // 番剧 / 课程
  const bangumiMatch = u.pathname.match(/^\/(bangumi|cheese)\/play\/(ep|ss)(\d+)/i);
  if (bangumiMatch) {
    const kind = (bangumiMatch[1].toLowerCase() === 'cheese' ? 'cheese' : 'bangumi') as BilibiliKind;
    const idType = bangumiMatch[2].toLowerCase();
    const idNum = parseInt(bangumiMatch[3], 10);
    return {
      kind,
      page: 1,
      epId: idType === 'ep' ? idNum : undefined,
      seasonId: idType === 'ss' ? idNum : undefined,
    };
  }

  // 普通投稿
  const videoMatch = u.pathname.match(/\/video\/(BV[0-9A-Za-z]+|av\d+)/i);
  if (!videoMatch) throw new UnsupportedBilibiliUrlError(rawUrl);

  const id = videoMatch[1];
  const pageStr = u.searchParams.get('p');
  const page = pageStr ? Math.max(1, parseInt(pageStr, 10) || 1) : 1;

  if (id.toLowerCase().startsWith('av')) {
    return { kind: 'video', aid: parseInt(id.slice(2), 10), page };
  }
  return { kind: 'video', bvid: id, page };
}
