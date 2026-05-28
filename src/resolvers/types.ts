// 共享 Resolver 接口。各站点 Resolver 实现这个 contract。

export interface MediaSource {
  qualityId: number;       // 站点原生数值 (b 站 qn,YT itag)
  qualityLabel: string;    // 给 UI 显示,如 "1080P60"
  videoUrl: string;
  audioUrl?: string;       // DASH 才有;直接合流后 mp4 时为空
  videoCodec?: string;     // 'avc1' / 'hev1' / 'av01'
  audioCodec?: string;     // 'mp4a' 等
  needMerge: boolean;      // false → 直接下载,无需 ffmpeg
  size?: number;           // 估算大小 bytes
  /** 站点要求的 Referer / Origin 等下载头。下载时传给 fetch。 */
  headers?: Record<string, string>;
}

export interface ResolvedPage {
  /** 多 P 索引,从 1 开始;番剧用 ep 顺序 */
  page: number;
  cid: number | string;
  /** 该 P 的标题 (B 站 part) */
  title: string;
  duration: number;
  /** 解析时是否已包含清晰度;false 表示需要按需调 GET_PAGE_SOURCES 获取 */
  sourcesLoaded: boolean;
  sources: MediaSource[];
  /** 番剧专用: ep_id,普通视频不填 */
  epId?: number;
}

export interface ResolvedVideo {
  site: 'bilibili';
  /** 视频整体类型:普通投稿 / 番剧 / 课程 */
  kind: 'video' | 'bangumi' | 'cheese';
  /** 主标题,用作文件名前缀 */
  title: string;
  cover?: string;
  /** 总分 P 数,1 表示单 P */
  pageCount: number;
  /** 全部 P 元数据(sourcesLoaded=false 时,sources=[]) */
  pages: ResolvedPage[];
  /** 解析入参中用户原本所在的 P (默认下载/默认勾选)。从 1 开始。 */
  initialPage: number;
  /** 站点原生标识,后续 GET_PAGE_SOURCES 用 */
  bvid?: string;
  aid?: number;
  seasonId?: number;
}

export interface Resolver {
  /** URL 是否归本 resolver 处理 */
  match(url: string): boolean;
  /** 解析。失败时抛 Error。 */
  resolve(url: string): Promise<ResolvedVideo>;
}
