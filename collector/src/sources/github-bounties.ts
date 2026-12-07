import type { SupabaseClient } from '@supabase/supabase-js';
import type { SourceResult } from '@lead-finder/shared';
import type { FilterPlan } from '../keyword-filter.js';
import { getSecret } from '../secrets.js';
import { ingestWebCandidates, type WebLeadCandidate } from './web-ingest.js';

const USER_AGENT = 'LeadFinder/1.0 (personal tool; contact via GitHub)';
const TIMEOUT_MS = 15_000;

export interface GitHubIssueItem {
  html_url: string;
  title: string;
  body?: string | null;
  created_at: string;
  labels?: Array<{ name?: string }>;
  user?: {
    login?: string;
  };
}

export function parseGitHubIssues(items: GitHubIssueItem[]): WebLeadCandidate[] {
  const candidates: WebLeadCandidate[] = [];
  for (const issue of items) {
    if (!issue.title || !issue.html_url) continue;
    candidates.push({
      title: issue.title,
      body: issue.body || issue.title,
      url: issue.html_url,
      postedAt: issue.created_at,
      tags: (issue.labels ?? []).map((l) => l.name ?? '').filter(Boolean),
    });
  }
  return candidates;
}

export async function fetchGitHubBounties(
  supabase: SupabaseClient,
  filterPlan: FilterPlan
): Promise<SourceResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const cutoff = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const query = `(freelance OR bounty OR "paid project" OR "hire developer") is:issue is:open created:>${cutoff}`;

    const headers: Record<string, string> = {
      'User-Agent': USER_AGENT,
      Accept: 'application/vnd.github+json',
    };

    try {
      const pat = await getSecret(supabase, 'GITHUB_PAT');
      if (pat) {
        headers['Authorization'] = `Bearer ${pat}`;
      }
    } catch {
      // Optional PAT; public unauthenticated GitHub search is fine at 10 req/min
    }

    const response = await fetch(
      `https://api.github.com/search/issues?q=${encodeURIComponent(query)}&sort=created&order=desc&per_page=40`,
      { headers, signal: controller.signal }
    );

    if (!response.ok) {
      throw new Error(`GitHub Issues: HTTP ${response.status}`);
    }

    const json = (await response.json()) as { items?: GitHubIssueItem[] };
    const candidates = parseGitHubIssues(json.items ?? []);

    return ingestWebCandidates(supabase, 'github_bounties', candidates, filterPlan);
  } catch (err) {
    return {
      source: 'github_bounties',
      fetched: 0,
      inserted: 0,
      skipped_dedupe: 0,
      skipped_filter: 0,
      errors: 1,
      error_message: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

