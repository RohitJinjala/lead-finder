import type { SupabaseClient } from '@supabase/supabase-js';
import {
  makeWebDedupeKey,
  type SourceResult,
  withRetry,
  formatHtmlToReadableText,
  isRecentDate,
  sleep,
} from '@lead-finder/shared';
import { passesKeywordFilter, type FilterPlan } from '../keyword-filter.js';
import { getExistingDedupeKeys } from '../deduper.js';
import { enrichLeadContacts } from '../enrichment.js';

// Reddit API rules recommend a descriptive non-browser User-Agent to avoid 429/403 blocks
const USER_AGENT = 'web:lead-finder:v1.0.0 (by /u/lead_finder_client)';
const TIMEOUT_MS = 15_000;
const BODY_MAX = 4000;

export interface RedditRSSItem {
  title: string;
  link: string;
  content: string;
  pubDate: string;
}

interface RedditJsonChild {
  data?: {
    title?: string;
    permalink?: string;
    url?: string;
    selftext?: string;
    selftext_html?: string | null;
    created_utc?: number;
    subreddit?: string;
    link_flair_text?: string | null;
  };
}

interface RedditJsonResponse {
  data?: {
    children?: RedditJsonChild[];
  };
}

export function parseRedditRSS(xml: string): RedditRSSItem[] {
  const items: RedditRSSItem[] = [];
  const itemMatches = xml.matchAll(/<item>([\s\S]*?)<\/item>/g);

  for (const match of itemMatches) {
    const itemXml = match[1] ?? '';

    const title = extractTag(itemXml, 'title');
    const link = extractTag(itemXml, 'link');
    const content = extractTag(itemXml, 'description') || extractTag(itemXml, 'content:encoded') || '';
    const pubDate = extractTag(itemXml, 'pubDate');

    if (title && link) {
      items.push({
        title: decodeHtmlEntities(title),
        link,
        content: cleanText(content).slice(0, BODY_MAX),
        pubDate,
      });
    }
  }

  return items;
}

export function parseRedditJson(json: RedditJsonResponse): RedditRSSItem[] | null {
  if (!json || !json.data || !Array.isArray(json.data.children)) {
    return null;
  }

  const items: RedditRSSItem[] = [];
  for (const child of json.data.children) {
    const d = child?.data;
    if (!d?.title || !d?.permalink) continue;

    const fullLink = d.permalink.startsWith('http')
      ? d.permalink
      : `https://www.reddit.com${d.permalink}`;
    const rawBody = d.selftext_html || d.selftext || '';
    const cleanedBody = formatHtmlToReadableText(rawBody).slice(0, BODY_MAX);
    const pubDate = d.created_utc ? new Date(d.created_utc * 1000).toISOString() : '';

    items.push({
      title: decodeHtmlEntities(d.title),
      link: fullLink,
      content: cleanedBody,
      pubDate,
    });
  }

  return items;
}

function cleanText(text: string): string {
  return formatHtmlToReadableText(text);
}

function extractTag(xml: string, tag: string): string {
  const match = xml.match(new RegExp(`<${tag}[^>]*><!\\[CDATA\\[([\\s\\S]*?)\\]\\]></${tag}>|<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
  return match?.[1] ?? match?.[2] ?? '';
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

async function fetchRedditJsonUrl(url: string): Promise<RedditRSSItem[] | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const json = (await response.json()) as RedditJsonResponse;
    return parseRedditJson(json);
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRedditRssUrl(url: string): Promise<RedditRSSItem[]> {
  const xml = await withRetry(async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/rss+xml, application/xml, text/xml;q=0.9',
        },
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.text();
    } finally {
      clearTimeout(timer);
    }
  }, { maxAttempts: 2, baseDelayMs: 2500 });

  return parseRedditRSS(xml);
}

const INVALID_SUBREDDIT_REMAPS: Record<string, string> = {
  freelance_forhire: 'freelance',
};

export function normalizeSubreddits(subreddits: string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of subreddits) {
    const cleaned = raw.replace(/^r\//i, '').trim();
    if (!cleaned) continue;
    const mapped = INVALID_SUBREDDIT_REMAPS[cleaned.toLowerCase()] ?? cleaned;
    const key = mapped.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      normalized.push(mapped);
    }
  }
  return normalized;
}

export async function fetchRedditRSS(
  supabase: SupabaseClient,
  subreddits: string[],
  filterPlan: FilterPlan
): Promise<SourceResult> {
  const result: SourceResult = {
    source: 'reddit',
    fetched: 0,
    inserted: 0,
    skipped_dedupe: 0,
    skipped_filter: 0,
    errors: 0,
    error_message: null,
  };

  const cleanSubs = normalizeSubreddits(subreddits);
  const multiSub = cleanSubs.join('+');
  if (!multiSub) return result;

  const collectedMap = new Map<string, RedditRSSItem>();
  let lastError: Error | null = null;
  let anySucceeded = false;

  // 1. Try combined JSON feeds first (www -> old) for efficiency
  const jsonFeeds = [
    `https://www.reddit.com/r/${multiSub}/new.json?limit=100&raw_json=1`,
    `https://old.reddit.com/r/${multiSub}/new.json?limit=100&raw_json=1`,
  ];

  for (const url of jsonFeeds) {
    try {
      const items = await fetchRedditJsonUrl(url);
      if (items !== null) {
        anySucceeded = true;
        for (const it of items) collectedMap.set(it.link, it);
        break;
      }
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      await sleep(500);
    }
  }

  // 2. If combined endpoint returned 404 (e.g. one bad subreddit) or failed, query each subreddit individually
  if (!anySucceeded) {
    for (const sub of cleanSubs) {
      let subLoaded = false;
      for (const host of ['www.reddit.com', 'old.reddit.com']) {
        try {
          const items = await fetchRedditJsonUrl(`https://${host}/r/${sub}/new.json?limit=50&raw_json=1`);
          if (items !== null) {
            anySucceeded = true;
            subLoaded = true;
            for (const it of items) collectedMap.set(it.link, it);
            break;
          }
        } catch (err) {
          lastError = err instanceof Error ? err : new Error(String(err));
          if (lastError.message.includes('HTTP 404')) {
            // Subreddit does not exist or is banned; skip to next subreddit instead of failing all
            break;
          }
        }
      }

      if (!subLoaded && !(lastError?.message.includes('HTTP 404'))) {
        try {
          const items = await fetchRedditRssUrl(`https://www.reddit.com/r/${sub}/new.rss?limit=50`);
          anySucceeded = true;
          for (const it of items) collectedMap.set(it.link, it);
        } catch (err) {
          lastError = err instanceof Error ? err : new Error(String(err));
        }
      }

      await sleep(300);
    }
  }

  // 3. Also query small-business & freelance client intent search (best-effort)
  if (anySucceeded) {
    const bizQuery = encodeURIComponent(
      '"need a website" OR "build a website" OR "website for my business" OR "need an app" OR "looking for a developer" OR "[hiring]"'
    );
    const searchSubs = Array.from(
      new Set([...cleanSubs, 'smallbusiness', 'entrepreneur', 'freelance', 'forhire'])
    ).join('+');
    try {
      await sleep(500);
      const searchItems = await fetchRedditJsonUrl(
        `https://www.reddit.com/r/${searchSubs}/search.json?q=${bizQuery}&restrict_sr=on&sort=new&t=week&limit=50&raw_json=1`
      );
      if (searchItems) {
        for (const it of searchItems) collectedMap.set(it.link, it);
      }
    } catch {
      // Non-fatal: primary subreddit listing already succeeded
    }
  }

  // 4. Final combined RSS fallback if all JSON & per-sub attempts failed
  if (!anySucceeded) {
    const rssUrls = [
      `https://www.reddit.com/r/${multiSub}/new.rss?limit=100`,
      `https://old.reddit.com/r/${multiSub}/new.rss?limit=100`,
    ];
    for (const url of rssUrls) {
      try {
        const items = await fetchRedditRssUrl(url);
        anySucceeded = true;
        for (const it of items) collectedMap.set(it.link, it);
        break;
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
      }
    }
  }

  if (!anySucceeded && collectedMap.size === 0) {
    result.errors++;
    result.error_message = lastError?.message ?? 'Reddit failed';
    console.error('[reddit] Error fetching:', result.error_message);
    return result;
  }

  try {
    const items = Array.from(collectedMap.values());
    result.fetched += items.length;

    const dedupeKeys = items.map((item) => makeWebDedupeKey(item.link));
    const existing = await getExistingDedupeKeys(supabase, dedupeKeys);

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) continue;
      const dedupeKey = dedupeKeys[i];
      if (!dedupeKey) continue;

      if (existing.has(dedupeKey)) {
        result.skipped_dedupe++;
        continue;
      }

      if (!isRecentDate(item.pubDate, 14)) {
        result.skipped_filter++;
        continue;
      }

      if (!passesKeywordFilter(item.title, item.content, filterPlan)) {
        result.skipped_filter++;
        continue;
      }

      const subMatch = item.link.match(/\/r\/([^/]+)\//i);
      const sourceLabel = subMatch?.[1] ? `reddit:r/${subMatch[1]}` : `reddit:r/${cleanSubs[0] ?? 'forhire'}`;
      const enriched = await enrichLeadContacts({
        title: item.title,
        body: item.content,
      });

      const { error } = await supabase.from('leads').insert({
        module: 'web',
        source: sourceLabel,
        source_url: item.link,
        dedupe_key: dedupeKey,
        title: item.title.slice(0, 500),
        body: item.content.slice(0, BODY_MAX),
        posted_at: item.pubDate ? new Date(item.pubDate).toISOString() : null,
        phone: enriched.phone,
        whatsapp_url: enriched.whatsappUrl,
        social_links: enriched.socialLinks,
        status: 'new',
        scored: false,
      });

      if (error) {
        if (error.code === '23505') {
          result.skipped_dedupe++;
        } else {
          result.errors++;
          console.error('[reddit] Insert error:', error.message);
        }
      } else {
        result.inserted++;
      }
    }
  } catch (err) {
    result.errors++;
    result.error_message = err instanceof Error ? err.message : String(err);
    console.error('[reddit] Error processing items:', result.error_message);
  }

  return result;
}
