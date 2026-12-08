import type { SupabaseClient } from '@supabase/supabase-js';
import {
  classifyBusinessWebsite,
  makeMapsSourceDedupeKey,
  mergeSocialLinks,
  type SourceResult,
} from '@lead-finder/shared';
import { getExistingDedupeKeys } from '../deduper.js';
import {
  formatNicheLabel,
  hasReachableContact,
  insertMapsLead,
  isEligibleIndependentBusiness,
  loadActiveMapsPreset,
  markPresetSearched,
} from './maps-helpers.js';

const FOURSQUARE_SEARCH_URL = 'https://api.foursquare.com/v3/places/search';
const TIMEOUT_MS = 20_000;
const MAX_FSQ_QUERIES_PER_RUN = 3;

export interface FoursquarePlace {
  fsq_id: string;
  name?: string;
  tel?: string;
  website?: string;
  location?: {
    address?: string;
    formatted_address?: string;
    locality?: string;
    region?: string;
    country?: string;
  };
  geocodes?: {
    main?: {
      latitude?: number;
      longitude?: number;
    };
  };
  social_media?: {
    facebook_id?: string;
    instagram?: string;
    twitter?: string;
  };
  categories?: Array<{ name?: string }>;
}

export function buildFoursquareAuthHeader(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (/^bearer\s+/i.test(trimmed) || trimmed.startsWith('fsq3')) {
    return trimmed;
  }
  return `Bearer ${trimmed}`;
}

export function extractFoursquareCandidate(place: FoursquarePlace, nicheLabel: string) {
  if (!place.fsq_id || !place.name) return null;
  if (!isEligibleIndependentBusiness(place.name)) return null;

  const classified = classifyBusinessWebsite(place.website);
  if (classified.status === 'has_website') return null;

  let socialLinks: Record<string, string> = {};
  if (place.social_media?.facebook_id) {
    socialLinks['facebook'] = `https://www.facebook.com/${place.social_media.facebook_id}`;
  }
  if (place.social_media?.instagram) {
    socialLinks['instagram'] = `https://www.instagram.com/${place.social_media.instagram.replace(/^@/, '')}`;
  }
  if (place.social_media?.twitter) {
    socialLinks['twitter'] = `https://x.com/${place.social_media.twitter.replace(/^@/, '')}`;
  }
  if (classified.status === 'social_only' && classified.socialKey && classified.url) {
    socialLinks = mergeSocialLinks(socialLinks, { [classified.socialKey]: classified.url });
  }

  const websiteStatus: 'none' | 'social_only' =
    classified.status === 'social_only' || Object.keys(socialLinks).length > 0
      ? 'social_only'
      : 'none';

  const phone = place.tel?.trim() || null;
  if (!hasReachableContact(phone, socialLinks)) return null;

  const loc = place.location;
  const address =
    loc?.formatted_address ||
    [loc?.address, loc?.locality, loc?.region, loc?.country].filter(Boolean).join(', ') ||
    null;

  return {
    fsqId: place.fsq_id,
    name: place.name,
    niche: place.categories?.[0]?.name || nicheLabel,
    city: loc?.locality ?? null,
    state: loc?.region ?? null,
    country: loc?.country ?? null,
    address,
    phone,
    websiteStatus,
    socialLinks,
    lat: place.geocodes?.main?.latitude ?? null,
    lon: place.geocodes?.main?.longitude ?? null,
  };
}

export async function fetchFoursquarePlaces(
  supabase: SupabaseClient,
  approvedPlanId: string,
  apiKey: string
): Promise<SourceResult> {
  const result: SourceResult = {
    source: 'foursquare',
    fetched: 0,
    inserted: 0,
    skipped_dedupe: 0,
    skipped_filter: 0,
    errors: 0,
    error_message: null,
  };

  try {
    const preset = await loadActiveMapsPreset(supabase, approvedPlanId);
    if (!preset) {
      result.error_message = 'No search presets configured';
      return result;
    }

    const cities = preset.cities ?? [];
    const states = preset.states ?? [];
    const countries = preset.countries ?? [];
    const niches = preset.niches ?? [];
    const nearLocation = [cities[0], states[0], countries[0]].filter(Boolean).join(', ') || countries[0] || '';
    if (!nearLocation) {
      result.error_message = 'No cities, states, or countries in search preset';
      return result;
    }

    const targetNiches = (niches.length > 0 ? niches : ['restaurant_cafe', 'clinic_dentist', 'gym'])
      .slice(0, MAX_FSQ_QUERIES_PER_RUN);

    const authHeader = buildFoursquareAuthHeader(apiKey);
    const seen = new Map<string, ReturnType<typeof extractFoursquareCandidate>>();

    for (const nicheKey of targetNiches) {
      const nicheLabel = formatNicheLabel(nicheKey);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      try {
        const params = new URLSearchParams({
          query: nicheLabel,
          near: nearLocation,
          limit: '20',
          fields: 'fsq_id,name,location,geocodes,tel,website,social_media,categories',
        });
        const response = await fetch(`${FOURSQUARE_SEARCH_URL}?${params.toString()}`, {
          headers: {
            Authorization: authHeader,
            Accept: 'application/json',
          },
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(`Foursquare: HTTP ${response.status}`);
        }

        const data = (await response.json()) as { results?: FoursquarePlace[] };
        const places = data.results ?? [];
        result.fetched += places.length;

        for (const place of places) {
          const parsed = extractFoursquareCandidate(place, nicheKey);
          if (!parsed) {
            result.skipped_filter++;
            continue;
          }
          if (!seen.has(parsed.fsqId)) {
            seen.set(parsed.fsqId, parsed);
          }
        }
      } finally {
        clearTimeout(timer);
      }
    }

    const candidates = Array.from(seen.values()).filter(
      (c): c is NonNullable<typeof c> => c !== null
    );
    const dedupeKeys = candidates.map((c) => makeMapsSourceDedupeKey('foursquare', c.fsqId));
    const existing = await getExistingDedupeKeys(supabase, dedupeKeys);

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      const dedupeKey = dedupeKeys[i];
      if (!c || !dedupeKey) continue;

      if (existing.has(dedupeKey)) {
        result.skipped_dedupe++;
        continue;
      }

      const outcome = await insertMapsLead(supabase, {
        source: 'foursquare',
        sourceUrl: `https://foursquare.com/v/${c.fsqId}`,
        dedupeKey,
        businessName: c.name,
        niche: c.niche,
        city: c.city ?? cities[0] ?? null,
        state: c.state ?? states[0] ?? null,
        country: c.country ?? countries[0] ?? null,
        address: c.address,
        phone: c.phone,
        websiteStatus: c.websiteStatus,
        socialLinks: c.socialLinks,
        placeId: c.fsqId,
        lat: c.lat,
        lon: c.lon,
      });

      if (outcome === 'inserted') {
        result.inserted++;
        existing.add(dedupeKey);
      } else if (outcome === 'dedupe') {
        result.skipped_dedupe++;
      } else {
        result.errors++;
      }
    }

    await markPresetSearched(supabase, preset.id);
  } catch (err) {
    result.errors++;
    result.error_message = err instanceof Error ? err.message : String(err);
    console.error('[foursquare] Error:', result.error_message);
  }

  return result;
}

