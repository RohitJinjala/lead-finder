import type { SupabaseClient } from '@supabase/supabase-js';
import { type SourceResult, formatHtmlToReadableText } from '@lead-finder/shared';
import type { FilterPlan } from '../keyword-filter.js';
import { ingestWebCandidates, type WebLeadCandidate } from './web-ingest.js';

const USER_AGENT = 'LeadFinder/1.0 (personal tool; contact via GitHub)';
const TIMEOUT_MS = 15_000;

export interface WorkingNomadsJob {
  url: string;
  title: string;
  description?: string;
  company_name?: string;
  category_name?: string;
  tags?: string;
  location?: string;
  pub_date?: string;
}

export function parseWorkingNomadsJobs(jobs: WorkingNomadsJob[]): WebLeadCandidate[] {
  const candidates: WebLeadCandidate[] = [];
  for (const job of jobs.slice(0, 120)) {
    if (!job.title || !job.url) continue;
    const desc = formatHtmlToReadableText(job.description ?? '');
    const tags = (job.tags ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    candidates.push({
      title: job.company_name ? `${job.title} (${job.company_name})` : job.title,
      body: desc || job.title,
      url: job.url,
      postedAt: job.pub_date ?? null,
      rawHtml: job.description ?? null,
      country: job.location ?? null,
      tags,
    });
  }
  return candidates;
}

export async function fetchWorkingNomads(
  supabase: SupabaseClient,
  filterPlan: FilterPlan
): Promise<SourceResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch('https://www.workingnomads.com/api/exposed_jobs/', {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Working Nomads: HTTP ${response.status}`);
    }
    const jobs = (await response.json()) as WorkingNomadsJob[];
    const candidates = parseWorkingNomadsJobs(Array.isArray(jobs) ? jobs : []);

    return ingestWebCandidates(supabase, 'workingnomads', candidates, {
      ...filterPlan,
      requireFreelanceSignal: filterPlan.freelanceOnly !== false,
    });
  } catch (err) {
    return {
      source: 'workingnomads',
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

