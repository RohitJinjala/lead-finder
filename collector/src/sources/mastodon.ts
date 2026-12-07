import type { SupabaseClient } from '@supabase/supabase-js';
import { type SourceResult, formatHtmlToReadableText, sleep } from '@lead-finder/shared';
import type { FilterPlan } from '../keyword-filter.js';
import { ingestWebCandidates, type WebLeadCandidate } from './web-ingest.js';

const USER_AGENT = 'LeadFinder/1.0 (personal tool; contact via GitHub)';
const TIMEOUT_MS = 12_000;
const TAGS = ['freelance', 'hiring', 'getfedihired', 'webdev'];

export interface MastodonStatus {
  id: string;
  url?: string;
  uri?: string;
  content: string;
  created_at: string;
  account?: {
    acct?: string;
    display_name?: string;
    url?: string;
  };
  tags?: Array<{ name?: string }>;
}

export function parseMastodonStatuses(statuses: MastodonStatus[]): WebLeadCandidate[] {
  const candidates: WebLeadCandidate[] = [];
  for (const st of statuses) {
    const postUrl = st.url || st.uri;
    if (!postUrl || !st.content) continue;
    const text = formatHtmlToReadableText(st.content);
    if (!text) continue;

    const author = st.account?.display_name || st.account?.acct || 'Mastodon User';
    const firstLine = text.split('\n')[0]?.trim() || text.slice(0, 90);
    const title = `[Social] ${author}: ${firstLine.slice(0, 110)}`;

    candidates.push({
      title,
      body: `${text}\n\nAuthor: ${st.account?.url ?? ''}`.trim(),
      url: postUrl,
      postedAt: st.created_at,
      rawHtml: st.content,
      tags: (st.tags ?? []).map((t) => t.name ?? '').filter(Boolean),
    });
  }
  return candidates;
}

export async function fetchMastodonSocial(
  supabase: SupabaseClient,
  filterPlan: FilterPlan
): Promise<SourceResult> {
  const collected = new Map<string, WebLeadCandidate>();
  let anySucceeded = false;
  let lastError: string | null = null;

  for (let idx = 0; idx < TAGS.length; idx++) {
    const tag = TAGS[idx]!;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(
        `https://mastodon.social/api/v1/timelines/tag/${encodeURIComponent(tag)}?limit=40`,
        {
          headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
          signal: controller.signal,
        }
      );

      if (response.status === 401 || response.status === 403 || response.status === 404) {
        lastError = `Mastodon: HTTP ${response.status}`;
        continue;
      }
      if (!response.ok) {
        lastError = `Mastodon: HTTP ${response.status}`;
        continue;
      }

      const data = (await response.json()) as MastodonStatus[];
      if (Array.isArray(data)) {
        anySucceeded = true;
        for (const c of parseMastodonStatuses(data)) {
          collected.set(c.url, c);
        }
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    } finally {
      clearTimeout(timer);
    }
    if (idx < TAGS.length - 1) {
      await sleep(150);
    }
  }

  if (!anySucceeded && collected.size === 0) {
    return {
      source: 'mastodon',
      fetched: 0,
      inserted: 0,
      skipped_dedupe: 0,
      skipped_filter: 0,
      errors: 1,
      error_message: lastError ?? 'Mastodon unavailable',
    };
  }

  return ingestWebCandidates(supabase, 'mastodon', Array.from(collected.values()), filterPlan);
}

