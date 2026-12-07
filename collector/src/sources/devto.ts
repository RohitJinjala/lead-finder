import type { SupabaseClient } from '@supabase/supabase-js';
import { type SourceResult, sleep } from '@lead-finder/shared';
import type { FilterPlan } from '../keyword-filter.js';
import { ingestWebCandidates, type WebLeadCandidate } from './web-ingest.js';

const USER_AGENT = 'LeadFinder/1.0 (personal tool; contact via GitHub)';
const TIMEOUT_MS = 12_000;
const DEVTO_TAGS = ['hiring', 'freelance', 'startup'];

export interface DevToArticle {
  id: number;
  title: string;
  description?: string;
  url: string;
  published_timestamp?: string;
  tag_list?: string[];
  user?: {
    name?: string;
    username?: string;
  };
}

export function parseDevToArticles(articles: DevToArticle[]): WebLeadCandidate[] {
  const candidates: WebLeadCandidate[] = [];
  for (const art of articles) {
    if (!art.title || !art.url) continue;
    const body = [
      art.description ?? '',
      art.user?.name ? `Author: ${art.user.name} (@${art.user.username ?? ''})` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    candidates.push({
      title: art.title,
      body: body || art.title,
      url: art.url,
      postedAt: art.published_timestamp ?? null,
      tags: art.tag_list ?? [],
    });
  }
  return candidates;
}

export async function fetchDevTo(
  supabase: SupabaseClient,
  filterPlan: FilterPlan
): Promise<SourceResult> {
  const collected = new Map<string, WebLeadCandidate>();
  let anySucceeded = false;
  let lastError: string | null = null;

  for (let idx = 0; idx < DEVTO_TAGS.length; idx++) {
    const tag = DEVTO_TAGS[idx]!;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(
        `https://dev.to/api/articles?tag=${encodeURIComponent(tag)}&per_page=40`,
        {
          headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
          signal: controller.signal,
        }
      );
      if (!response.ok) {
        lastError = `Dev.to: HTTP ${response.status}`;
        continue;
      }
      const data = (await response.json()) as DevToArticle[];
      if (Array.isArray(data)) {
        anySucceeded = true;
        for (const c of parseDevToArticles(data)) {
          collected.set(c.url, c);
        }
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    } finally {
      clearTimeout(timer);
    }
    if (idx < DEVTO_TAGS.length - 1) {
      await sleep(150);
    }
  }

  if (!anySucceeded && collected.size === 0) {
    return {
      source: 'devto',
      fetched: 0,
      inserted: 0,
      skipped_dedupe: 0,
      skipped_filter: 0,
      errors: 1,
      error_message: lastError ?? 'Dev.to unavailable',
    };
  }

  return ingestWebCandidates(supabase, 'devto', Array.from(collected.values()), {
    ...filterPlan,
    requireFreelanceSignal: filterPlan.freelanceOnly !== false,
  });
}

