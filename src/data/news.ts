export interface NewsSource { id: string; name: string; logo?: string }
export interface NewsItem {
  id: string;
  slug: string;
  title: string;
  summary?: string;
  image?: string;
  source: string;
  sourceLogo?: string;
  publishedAt: string;
  category?: string;
  url: string;
}
export interface NewsBlock {
  type: 'paragraph' | 'heading' | 'list' | 'quote';
  text?: string;
  items?: string[];
}
export interface NewsArticle extends NewsItem {
  originalUrl?: string;
  content: NewsBlock[];
  updatedAt?: string;
  stale?: boolean;
}
export interface NewsFeed {
  items: NewsItem[];
  page: number;
  hasMore: boolean;
  updatedAt: string;
  stale?: boolean;
}
export interface NewsSources { sources: NewsSource[]; updatedAt: string; stale?: boolean }

export async function requestNews<T>(path: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(`/f1/news${path}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(25000)]),
    headers: { Accept: 'application/json' },
  });
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('当前服务暂未提供新闻，请更新服务端或打开新闻原站。');
  }
  if (!response.ok) throw new Error('新闻暂时无法加载，请检查网络后重试。');
  return response.json() as Promise<T>;
}

const categories: Record<string, string> = {
  'breaking news': '快讯', analysis: '分析', preview: '前瞻', interview: '访谈',
  reactions: '赛后声音', commentary: '评论', 'practice report': '练习赛',
  'qualifying report': '排位赛', 'race report': '正赛', feature: '专题',
};
export const newsCategory = (category?: string) => category ? categories[category.toLowerCase()] ?? category : '';
export function newsTime(iso: string, now = Date.now()): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return '时间待更新';
  const elapsed = Math.abs(now - time);
  const direction = time > now ? '后' : '前';
  if (elapsed < 60000) return time > now ? '即将发布' : '刚刚';
  if (elapsed < 3600000) return `${Math.floor(elapsed / 60000)} 分钟${direction}`;
  if (elapsed < 86400000) return `${Math.floor(elapsed / 3600000)} 小时${direction}`;
  if (elapsed < 604800000) return `${Math.floor(elapsed / 86400000)} 天${direction}`;
  return new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', ...(new Date(time).getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' as const } : {}) }).format(time);
}
export function newsDate(iso: string): string {
  const time = Date.parse(iso);
  return Number.isFinite(time) ? new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(time) : '时间待更新';
}
