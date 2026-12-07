import type { SupabaseClient } from '@supabase/supabase-js';
import { type SourceResult, formatHtmlToReadableText } from '@lead-finder/shared';
import type { FilterPlan } from '../keyword-filter.js';
import { ingestWebCandidates, type WebLeadCandidate } from './web-ingest.js';

const USER_AGENT = 'LeadFinder/1.0 (personal tool; contact via GitHub)';
const TIMEOUT_MS = 15_000;

export interface JobicyJob {
  id: number;
  url: string;
  jobTitle: string;
  companyName?: string;
  jobIndustry?: string[];
  jobType?: string[];
  jobGeo?: string;
  jobDescription?: string;
  pubDate?: string;
}

export function parseJobicyJobs(jobs: JobicyJob[], freelanceOnly = true): WebLeadCandidate[] {
  const candidates: WebLeadCandidate[] = [];
  for (const job of jobs) {
    if (!job.jobTitle || !job.url) continue;
    const types = (job.jobType ?? []).map((t) => t.toLowerCase());
    if (freelanceOnly && types.some((t) => t.includes('full-time') || t.includes('full_time')) && !types.some((t) => t.includes('contract') || t.includes('freelance'))) {
      continue;
    }

    const description = formatHtmlToReadableText(job.jobDescription ?? '');
    const companyLine = job.companyName ? `Company: ${job.companyName}` : '';
    const typeLine = types.length > 0 ? `Type: ${types.join(', ')}` : '';
    const body = [companyLine, typeLine, description].filter(Boolean).join('\n\n');

    candidates.push({
      title: job.companyName ? `${job.jobTitle} (${job.companyName})` : job.jobTitle,
      body: body || job.jobTitle,
      url: job.url,
      postedAt: job.pubDate ?? null,
      rawHtml: job.jobDescription ?? null,
      country: job.jobGeo ?? null,
      tags: [...(job.jobIndustry ?? []), ...(job.jobType ?? [])],
    });
  }
  return candidates;
}

export async function fetchJobicy(
  supabase: SupabaseClient,
  filterPlan: FilterPlan
): Promise<SourceResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch('https://jobicy.com/api/v2/remote-jobs?count=50', {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Jobicy: HTTP ${response.status}`);
    }
    const json = (await response.json()) as { jobs?: JobicyJob[] };
    const candidates = parseJobicyJobs(json.jobs ?? [], filterPlan.freelanceOnly !== false);

    return ingestWebCandidates(supabase, 'jobicy', candidates, {
      ...filterPlan,
      requireFreelanceSignal: filterPlan.freelanceOnly !== false,
    });
  } catch (err) {
    return {
      source: 'jobicy',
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

