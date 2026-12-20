import type { TabId } from './BottomBar.tsx';

export const TAB_IDS: TabId[] = [
  'control', 'leads', 'emails', 'targets', 'scanner', 'persona',
  'guide', 'zefix', 'affaires', 'plus', 'portal',
];

/** Each page has its own URL path, e.g. /affaires, /targets. */
export function tabPath(tab: TabId): string {
  return `/${tab}`;
}

/**
 * Resolve the page from a URL. Path wins (/affaires); the legacy
 * ?tab=affaires deep links (Telegram alerts) keep working.
 */
export function tabFromUrl(url: URL): TabId {
  const segment = url.pathname.replace(/^\/+|\/+$/g, '');
  if ((TAB_IDS as string[]).includes(segment)) return segment as TabId;
  const param = url.searchParams.get('tab');
  if (param && (TAB_IDS as string[]).includes(param)) return param as TabId;
  if (url.searchParams.get('leadId')) return 'leads';
  if (url.searchParams.get('logId')) return 'emails';
  return 'control';
}

/** Build the URL for a page, keeping only the params that page uses. */
export function urlForTab(current: URL, tab: TabId, extraParams?: Record<string, string>): URL {
  const url = new URL(current.href);
  url.pathname = tabPath(tab);
  url.searchParams.delete('tab');
  if (tab !== 'leads' && tab !== 'affaires') url.searchParams.delete('leadId');
  if (tab !== 'emails') url.searchParams.delete('logId');
  if (tab !== 'targets') url.searchParams.delete('canton');
  if (extraParams) {
    for (const [key, value] of Object.entries(extraParams)) {
      url.searchParams.set(key, value);
    }
  }
  if (tab === 'targets' && !extraParams?.canton) url.searchParams.delete('canton');
  return url;
}
