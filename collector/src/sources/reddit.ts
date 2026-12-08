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
import { getSecret } from '../secrets.js';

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

interface ArchivePost {
  id?: string;
  title?: string;
  selftext?: string;
  permalink?: string;
  full_link?: string;
  url?: string;
  subreddit?: string;
  created_utc?: number;
}

interface ArchiveResponse {
  data?: ArchivePost[];
}

export function parseArchivePosts(json: ArchiveResponse | ArchivePost[], fallbackSub?: string): RedditRSSItem[] | null {
  const rows = Array.isArray(json) ? json : json?.data;
  if (!Array.isArray(rows)) return null;

  const items: RedditRSSItem[] = [];
  for (const row of rows) {
    if (!row?.title) continue;
    let link = row.full_link || '';
    if (!link && row.permalink) {
      link = row.permalink.startsWith('http')
        ? row.permalink
        : `https://www.reddit.com${row.permalink}`;
    }
    if (!link && row.id) {
      const sub = row.subreddit || fallbackSub || 'forhire';
      link = `https://www.reddit.com/r/${sub}/comments/${row.id}/`;
    }
    if (!link) continue;

    const cleanedBody = formatHtmlToReadableText(row.selftext ?? '').slice(0, BODY_MAX);
    const pubDate = row.created_utc ? new Date(row.created_utc * 1000).toISOString() : '';

    items.push({
      title: decodeHtmlEntities(row.title),
      link,
      content: cleanedBody,
      pubDate,
    });
  }
  return items;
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

async function fetchRedditJsonUrl(url: string, bearerToken?: string): Promise<RedditRSSItem[] | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const headers: Record<string, string> = {
      'User-Agent': USER_AGENT,
      Accept: 'application/json',
    };
    if (bearerToken) {
      headers['Authorization'] = `Bearer ${bearerToken}`;
    }
    const response = await fetch(url, {
      headers,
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

async function fetchRedditOAuthToken(supabase: SupabaseClient): Promise<string | null> {
  try {
    const clientId = await getSecret(supabase, 'REDDIT_CLIENT_ID');
    const clientSecret = await getSecret(supabase, 'REDDIT_CLIENT_SECRET');
    if (!clientId || !clientSecret) return null;

    const creds = Buffer.from(`${clientId.trim()}:${clientSecret.trim()}`).toString('base64');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetch('https://www.reddit.com/api/v1/access_token', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${creds}`,
          'User-Agent': USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: 'grant_type=client_credentials',
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { access_token?: string };
      return data.access_token ?? null;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

async function fetchArchiveSubreddit(sub: string): Promise<RedditRSSItem[] | null> {
  const endpoints = [
    `https://arctic-shift.photon-reddit.com/api/posts/search?subreddit=${encodeURIComponent(sub)}&sort=desc&limit=50`,
    `https://api.pullpush.io/reddit/search/submission/?subreddit=${encodeURIComponent(sub)}&size=50&sort=desc&sort_type=created_utc`,
  ];

  for (const url of endpoints) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!res.ok) continue;
      const json = (await res.json()) as ArchiveResponse | ArchivePost[];
      const parsed = parseArchivePosts(json, sub);
      if (parsed !== null) return parsed;
    } catch {
      // Try next archive endpoint
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}

async function fetchRedditRssUrl(url: string): Promise<RedditRSSItem[]> {
  let fatalStatus: number | null = null;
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
      if (response.status === 403 || response.status === 404) {
        fatalStatus = response.status;
        return '';
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.text();
    } finally {
      clearTimeout(timer);
    }
  }, { maxAttempts: 2, baseDelayMs: 800 });

  if (fatalStatus) {
    throw new Error(`HTTP ${fatalStatus}`);
  }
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

  // 1. Prefer official Reddit OAuth API when REDDIT_CLIENT_ID + REDDIT_CLIENT_SECRET are set
  const oauthToken = await fetchRedditOAuthToken(supabase);
  if (oauthToken) {
    try {
      const oauthItems = await fetchRedditJsonUrl(
        `https://oauth.reddit.com/r/${multiSub}/new.json?limit=100&raw_json=1`,
        oauthToken
      );
      if (oauthItems !== null) {
        anySucceeded = true;
        for (const it of oauthItems) collectedMap.set(it.link, it);
      }
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  // 2. Try direct Reddit JSON feeds (www -> old)
  if (!anySucceeded) {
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
        await sleep(150);
      }
    }
  }

  // 3. Try combined RSS feeds if direct JSON failed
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

  // 4. If combined endpoints returned 404/403 (e.g. cloud IP block on reddit.com), query open Reddit archives (Arctic Shift / PullPush) + per-sub fallback
  if (!anySucceeded) {
    for (let idx = 0; idx < cleanSubs.length; idx++) {
      const sub = cleanSubs[idx]!;
      let subLoaded = false;

      const archiveItems = await fetchArchiveSubreddit(sub);
      if (archiveItems !== null) {
        anySucceeded = true;
        subLoaded = true;
        for (const it of archiveItems) collectedMap.set(it.link, it);
      }

      if (!subLoaded) {
        try {
          const rssItems = await fetchRedditRssUrl(`https://www.reddit.com/r/${sub}/new.rss?limit=50`);
          anySucceeded = true;
          for (const it of rssItems) collectedMap.set(it.link, it);
        } catch (err) {
          lastError = err instanceof Error ? err : new Error(String(err));
        }
      }

      if (idx < cleanSubs.length - 1) {
        await sleep(150);
      }
    }
  }

  // 5. Query small-business & freelance client intent search (best-effort)
  if (anySucceeded) {
    const bizQuery = encodeURIComponent(
      '"need a website" OR "build a website" OR "website for my business" OR "need an app" OR "looking for a developer" OR "[hiring]"'
    );
    const searchSubs = Array.from(
      new Set([...cleanSubs, 'smallbusiness', 'entrepreneur', 'freelance', 'forhire'])
    ).join('+');
    try {
      const searchHost = oauthToken ? 'oauth.reddit.com' : 'www.reddit.com';
      const searchItems = await fetchRedditJsonUrl(
        `https://${searchHost}/r/${searchSubs}/search.json?q=${bizQuery}&restrict_sr=on&sort=new&t=week&limit=50&raw_json=1`,
        oauthToken ?? undefined
      );
      if (searchItems) {
        for (const it of searchItems) collectedMap.set(it.link, it);
      }
    } catch {
      // Non-fatal: primary subreddit listing already succeeded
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
