import type { SupabaseClient } from '@supabase/supabase-js';
import type { CollectorSettings } from '../settings.js';
import type { SourceResult } from '@lead-finder/shared';
import { fetchRedditRSS } from '../sources/reddit.js';
import { fetchHackerNews } from '../sources/hackernews.js';
import { fetchRemoteOK } from '../sources/remoteok.js';
import { fetchWeWorkRemotely } from '../sources/weworkremotely.js';
import { fetchRemotive } from '../sources/remotive.js';
import { fetchProductHunt } from '../sources/producthunt.js';
import { fetchMastodonSocial } from '../sources/mastodon.js';
import { fetchDevTo } from '../sources/devto.js';
import { fetchGitHubBounties } from '../sources/github-bounties.js';
import { fetchJobicy } from '../sources/jobicy.js';
import { fetchWorkingNomads } from '../sources/workingnomads.js';

interface ModuleResult {
  found: number;
  inserted: number;
  errors: number;
  sourceResults: SourceResult[];
}

export async function runWebModule(
  supabase: SupabaseClient,
  settings: CollectorSettings
): Promise<ModuleResult> {
  console.log('[web] Starting Web module collection...');
  const result: ModuleResult = { found: 0, inserted: 0, errors: 0, sourceResults: [] };

  if (!settings.webApprovedPlanId) {
    console.log('[web] No approved plan — skipping Web module.');
    result.sourceResults.push({
      source: 'web_module',
      fetched: 0,
      inserted: 0,
      skipped_dedupe: 0,
      skipped_filter: 0,
      errors: 1,
      error_message: 'No approved plan for Web module',
    });
    return result;
  }

  // Load approved plan
  const { data: plan } = await supabase
    .from('search_plans')
    .select('plan')
    .eq('id', settings.webApprovedPlanId)
    .single();

  const planData = plan?.plan as {
    keywords?: string[];
    exclusions?: string[];
    subreddits?: string[];
    sources?: Record<string, boolean>;
    freelance_only?: boolean;
  } | null;

  const filterPlan = {
    keywords: planData?.keywords ?? [],
    exclusions: planData?.exclusions ?? [],
    freelanceOnly: planData?.freelance_only ?? true,
  };

  const enabledSources = planData?.sources ?? {};
  const isSourceEnabled = (key: string) => enabledSources[key] !== false;

  const sources: Array<() => Promise<SourceResult>> = [];
  if (isSourceEnabled('reddit')) {
    sources.push(() =>
      fetchRedditRSS(
        supabase,
        planData?.subreddits ?? [
          'forhire',
          'freelance',
          'hireaprogrammer',
          'DesignJobs',
          'smallbusiness',
          'entrepreneur',
          'startups',
          'SaaS',
        ],
        filterPlan
      )
    );
  }
  if (isSourceEnabled('hackernews')) {
    sources.push(() => fetchHackerNews(supabase, filterPlan));
  }
  if (isSourceEnabled('mastodon')) {
    sources.push(() => fetchMastodonSocial(supabase, filterPlan));
  }
  if (isSourceEnabled('devto')) {
    sources.push(() => fetchDevTo(supabase, filterPlan));
  }
  if (isSourceEnabled('github_bounties')) {
    sources.push(() => fetchGitHubBounties(supabase, filterPlan));
  }
  if (isSourceEnabled('producthunt')) {
    sources.push(() => fetchProductHunt(supabase, filterPlan));
  }
  if (isSourceEnabled('jobicy')) {
    sources.push(() => fetchJobicy(supabase, filterPlan));
  }
  if (isSourceEnabled('workingnomads')) {
    sources.push(() => fetchWorkingNomads(supabase, filterPlan));
  }
  if (isSourceEnabled('remoteok')) {
    sources.push(() => fetchRemoteOK(supabase, filterPlan));
  }
  if (isSourceEnabled('weworkremotely')) {
    sources.push(() => fetchWeWorkRemotely(supabase, filterPlan));
  }
  if (isSourceEnabled('remotive')) {
    sources.push(() => fetchRemotive(supabase, filterPlan));
  }

  for (const fetchFn of sources) {
    try {
      const sourceResult = await fetchFn();
      result.found += sourceResult.fetched;
      result.inserted += sourceResult.inserted;
      result.sourceResults.push(sourceResult);
    } catch (err) {
      result.errors++;
      console.error('[web] Source error:', err instanceof Error ? err.message : String(err));
    }
  }

  return result;
}
