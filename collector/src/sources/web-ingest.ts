import type { SupabaseClient } from '@supabase/supabase-js';
import { makeWebDedupeKey, type SourceResult, isRecentDate } from '@lead-finder/shared';
import { passesKeywordFilter, type FilterPlan } from '../keyword-filter.js';
import { getExistingDedupeKeys } from '../deduper.js';
import { enrichLeadContacts } from '../enrichment.js';

export interface WebLeadCandidate {
  title: string;
  body: string;
  url: string;
  postedAt?: string | null;
  tags?: string[];
  rawHtml?: string | null;
  country?: string | null;
}

/**
 * Deduplicates, recency-checks, keyword-filters, enriches contacts, and inserts
 * normalized web lead candidates into `leads`.
 */
export async function ingestWebCandidates(
  supabase: SupabaseClient,
  source: string,
  candidates: WebLeadCandidate[],
  filterPlan: FilterPlan,
  maxAgeDays = 14
): Promise<SourceResult> {
  const result: SourceResult = {
    source,
    fetched: candidates.length,
    inserted: 0,
    skipped_dedupe: 0,
    skipped_filter: 0,
    errors: 0,
    error_message: null,
  };

  if (candidates.length === 0) return result;

  const dedupeKeys = candidates.map((c) => makeWebDedupeKey(c.url));
  const existing = await getExistingDedupeKeys(supabase, dedupeKeys);

  for (let i = 0; i < candidates.length; i++) {
    const item = candidates[i];
    const dedupeKey = dedupeKeys[i];
    if (!item || !dedupeKey) continue;

    if (existing.has(dedupeKey)) {
      result.skipped_dedupe++;
      continue;
    }

    if (item.postedAt && !isRecentDate(item.postedAt, maxAgeDays)) {
      result.skipped_filter++;
      continue;
    }

    const tagsSuffix = item.tags && item.tags.length > 0 ? `\n${item.tags.join(' ')}` : '';
    if (!passesKeywordFilter(item.title, `${item.body}${tagsSuffix}`, filterPlan)) {
      result.skipped_filter++;
      continue;
    }

    const enriched = await enrichLeadContacts({
      title: item.title,
      body: item.body,
      rawHtml: item.rawHtml ?? undefined,
    });

    const parsedDate = item.postedAt ? new Date(item.postedAt) : null;
    const postedIso = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate.toISOString() : null;

    const { error } = await supabase.from('leads').insert({
      module: 'web',
      source,
      source_url: item.url,
      dedupe_key: dedupeKey,
      title: item.title.slice(0, 500),
      body: (item.body || item.title).slice(0, 4000),
      posted_at: postedIso,
      tags: item.tags ?? [],
      country: item.country ?? null,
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
      }
    } else {
      result.inserted++;
      existing.add(dedupeKey);
    }
  }

  return result;
}

