import type { SupabaseClient } from '@supabase/supabase-js';
import {
  makeWebDedupeKey,
  type SourceResult,
  withRetry,
  formatHtmlToReadableText,
  isRecentDate,
} from '@lead-finder/shared';
import { passesKeywordFilter, type FilterPlan } from '../keyword-filter.js';
import { getExistingDedupeKeys } from '../deduper.js';
import { enrichLeadContacts } from '../enrichment.js';

const USER_AGENT = 'LeadFinder/1.0 (personal tool; contact via GitHub)';
const TIMEOUT_MS = 15_000;
const BODY_MAX = 4000;

const PRODUCT_HUNT_FEED = 'https://www.producthunt.com/feed';

export interface ProductHuntEntry {
  title: string;
  link: string;
  description: string;
  published: string;
}

export function parseProductHuntAtom(xml: string): ProductHuntEntry[] {
  const entries: ProductHuntEntry[] = [];
  const matches = xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g);

  for (const match of matches) {
    const entryXml = match[1] ?? '';
    const title = extractTag(entryXml, 'title');
    const linkMatch = entryXml.match(/<link[^>]*href=["']([^"']+)["']/i);
    const link = linkMatch?.[1] ?? extractTag(entryXml, 'id');
    const content =
      extractTag(entryXml, 'content') ||
      extractTag(entryXml, 'summary') ||
      extractTag(entryXml, 'description');
    const published = extractTag(entryXml, 'published') || extractTag(entryXml, 'updated');

    if (title && link && link.startsWith('http')) {
      entries.push({
        title: formatHtmlToReadableText(title),
        link: link.trim(),
        description: formatHtmlToReadableText(content).slice(0, BODY_MAX),
        published: published.trim(),
      });
    }
  }

  return entries;
}

function extractTag(xml: string, tag: string): string {
  const cdata = xml.match(new RegExp(`<${tag}[^>]*><!\\[CDATA\\[([\\s\\S]*?)\\]\\]></${tag}>`, 'i'));
  if (cdata?.[1]) return cdata[1];
  const plain = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  return plain?.[1] ?? '';
}

export async function fetchProductHunt(
  supabase: SupabaseClient,
  filterPlan: FilterPlan
): Promise<SourceResult> {
  const result: SourceResult = {
    source: 'producthunt',
    fetched: 0,
    inserted: 0,
    skipped_dedupe: 0,
    skipped_filter: 0,
    errors: 0,
    error_message: null,
  };

  try {
    const xml = await withRetry(async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      try {
        const response = await fetch(PRODUCT_HUNT_FEED, {
          headers: {
            'User-Agent': USER_AGENT,
            Accept: 'application/atom+xml, application/xml, text/xml;q=0.9',
          },
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(`Product Hunt: HTTP ${response.status}`);
        return await response.text();
      } finally {
        clearTimeout(timer);
      }
    }, { maxAttempts: 2, baseDelayMs: 2000 });

    const entries = parseProductHuntAtom(xml);
    result.fetched = entries.length;

    const dedupeKeys = entries.map((e) => makeWebDedupeKey(e.link));
    const existing = await getExistingDedupeKeys(supabase, dedupeKeys);

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (!entry) continue;
      const dedupeKey = dedupeKeys[i];
      if (!dedupeKey) continue;

      if (existing.has(dedupeKey)) {
        result.skipped_dedupe++;
        continue;
      }

      if (entry.published && !isRecentDate(entry.published, 14)) {
        result.skipped_filter++;
        continue;
      }

      // Product Hunt launches are founder startups; pass keyword + exclusion checks without requiring job-board signals
      const startupPlan: FilterPlan = {
        keywords: filterPlan.keywords,
        exclusions: filterPlan.exclusions,
        freelanceOnly: false,
      };
      if (!passesKeywordFilter(entry.title, entry.description, startupPlan)) {
        result.skipped_filter++;
        continue;
      }

      const enriched = await enrichLeadContacts({
        title: entry.title,
        body: entry.description,
      });

      const { error } = await supabase.from('leads').insert({
        module: 'web',
        source: 'producthunt',
        source_url: entry.link,
        dedupe_key: dedupeKey,
        title: entry.title.slice(0, 500),
        body: entry.description || entry.title,
        posted_at: entry.published ? new Date(entry.published).toISOString() : null,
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
  } catch (err) {
    result.errors++;
    result.error_message = err instanceof Error ? err.message : String(err);
    console.error('[producthunt] Error:', result.error_message);
  }

  return result;
}

