// B 站清晰度数值映射。
// 数值取自 bilibili-API-collect 项目。常用 qn 值 → 标签。
//
// 实际可拿到的清晰度受登录态 / 大会员 / 视频本身可用性 限制。
// fnval=4048 = DASH(16) + HDR(64) + 4K(128) + DolbyVision(512) + 8K(1024) + AV1(2048)
// 简化: 我们一律请求 fnval=4048&fourk=1,然后从返回 dash 列表里枚举。

export const BILI_QN_LABEL: Record<number, string> = {
  6: '240P',
  16: '360P',
  32: '480P',
  64: '720P',
  74: '720P60',
  80: '1080P',
  112: '1080P+',         // 大会员高码率
  116: '1080P60',
  120: '4K',
  125: 'HDR',
  126: '杜比视界',
  127: '8K',
};

export function qnLabel(qn: number): string {
  return BILI_QN_LABEL[qn] || `qn${qn}`;
}
