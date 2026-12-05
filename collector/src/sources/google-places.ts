import type { SupabaseClient } from '@supabase/supabase-js';
import {
  classifyBusinessWebsite,
  makeGooglePlacesDedupeKey,
  mergeSocialLinks,
  type SourceResult,
} from '@lead-finder/shared';
import { getExistingDedupeKeys } from '../deduper.js';

const PLACES_TEXT_SEARCH_URL = 'https://places.googleapis.com/v1/places:searchText';
const TIMEOUT_MS = 20_000;
const BODY_MAX = 4000;
const MAX_QUERIES_PER_RUN = 5;

const FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.nationalPhoneNumber',
  'places.internationalPhoneNumber',
  'places.websiteUri',
  'places.googleMapsUri',
  'places.rating',
  'places.userRatingCount',
  'places.businessStatus',
  'places.types',
  'places.location',
].join(',');

export interface GooglePlace {
  id: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  nationalPhoneNumber?: string;
  internationalPhoneNumber?: string;
  websiteUri?: string;
  googleMapsUri?: string;
  rating?: number;
  userRatingCount?: number;
  businessStatus?: string;
  types?: string[];
  location?: { latitude?: number; longitude?: number };
}

interface TextSearchResponse {
  places?: GooglePlace[];
}

const DEFAULT_NICHE_SEARCH_TERMS: Record<string, string> = {
  restaurant_cafe: 'restaurant cafe',
  clinic_dentist: 'dental clinic',
  hospital: 'medical clinic',
  gym: 'gym fitness studio',
  gym_fitness: 'gym fitness studio',
  school_coaching: 'coaching institute',
  salon: 'beauty salon barbershop',
};

function formatNicheLabel(nicheKey: string): string {
  return (
    DEFAULT_NICHE_SEARCH_TERMS[nicheKey] ??
    nicheKey.replace(/^(shop:|craft:)/, '').replace(/_/g, ' ')
  );
}

async function searchPlacesText(apiKey: string, textQuery: string): Promise<GooglePlace[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(PLACES_TEXT_SEARCH_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': FIELD_MASK,
      },
      body: JSON.stringify({
        textQuery,
        maxResultCount: 20,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      throw new Error(`Google Places: HTTP ${response.status}${errText ? ` - ${errText.slice(0, 120)}` : ''}`);
    }

    const data = (await response.json()) as TextSearchResponse;
    return data.places ?? [];
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Cross-checks an OpenStreetMap business against Google Places API (New) to see if
 * it actually already has a standalone website on Google Maps, and returns any enriched
 * Google Maps address/phone/social details when eligible.
 */
export async function verifyBusinessViaGooglePlaces(
  apiKey: string,
  businessName: string,
  city?: string | null
): Promise<{
  eligible: boolean;
  websiteStatus?: 'none' | 'social_only';
  formattedAddress?: string;
  phone?: string;
  googleMapsUri?: string;
  placeId?: string;
  ratingSummary?: string;
  socialLinks?: Record<string, string>;
}> {
  try {
    const query = [businessName, city].filter(Boolean).join(' ');
    if (!query.trim()) return { eligible: true };
    const places = await searchPlacesText(apiKey, query);
    const top = places[0];
    if (!top) return { eligible: true };

    if (top.businessStatus && top.businessStatus !== 'OPERATIONAL') {
      return { eligible: false };
    }

    const classified = classifyBusinessWebsite(top.websiteUri);
    if (classified.status === 'has_website') {
      return { eligible: false };
    }

    const socialLinks: Record<string, string> = {};
    if (classified.status === 'social_only' && classified.socialKey && classified.url) {
      socialLinks[classified.socialKey] = classified.url;
    }

    const ratingSummary =
      top.rating != null
        ? `Google Rating: ${top.rating}${top.userRatingCount != null ? ` (${top.userRatingCount} reviews)` : ''}`
        : undefined;

    return {
      eligible: true,
      websiteStatus: classified.status,
      ...(top.formattedAddress ? { formattedAddress: top.formattedAddress } : {}),
      ...(top.internationalPhoneNumber || top.nationalPhoneNumber
        ? { phone: top.internationalPhoneNumber ?? top.nationalPhoneNumber }
        : {}),
      ...(top.googleMapsUri ? { googleMapsUri: top.googleMapsUri } : {}),
      ...(top.id ? { placeId: top.id } : {}),
      ...(ratingSummary ? { ratingSummary } : {}),
      ...(Object.keys(socialLinks).length > 0 ? { socialLinks } : {}),
    };
  } catch {
    // Do not drop candidate if Google lookup transiently errors
    return { eligible: true };
  }
}

interface SearchPresetRow {
  id: string;
  countries: string[] | null;
  states: string[] | null;
  cities: string[] | null;
  niches: string[] | null;
}

async function loadActiveMapsPreset(
  supabase: SupabaseClient,
  approvedPlanId: string
): Promise<SearchPresetRow | null> {
  if (approvedPlanId) {
    try {
      const { data: planRow } = await supabase
        .from('search_plans')
        .select('plan')
        .eq('id', approvedPlanId)
        .maybeSingle();
      const chosenId = (planRow?.plan as { active_preset_id?: string | null } | null)?.active_preset_id;
      if (chosenId) {
        const { data: chosen } = await supabase
          .from('search_presets')
          .select('id, countries, states, cities, niches')
          .eq('id', chosenId)
          .maybeSingle();
        if (chosen) return chosen as unknown as SearchPresetRow;
      }
    } catch {
      // Fallback below
    }
  }

  const { data: presets } = await supabase
    .from('search_presets')
    .select('id, countries, states, cities, niches')
    .order('last_searched_at', { ascending: true, nullsFirst: true })
    .limit(1);

  return (presets?.[0] as unknown as SearchPresetRow) ?? null;
}

/**
 * Discovers local businesses via official Google Places API (New), keeping ONLY
 * operational businesses that have NO standalone website (or only a social media link).
 */
export async function fetchGooglePlaces(
  supabase: SupabaseClient,
  approvedPlanId: string,
  apiKey: string
): Promise<SourceResult> {
  const result: SourceResult = {
    source: 'google_places',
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
    const areaName = cities[0] || states[0] || countries[0];
    if (!areaName) {
      result.error_message = 'No cities, states, or countries in search preset';
      return result;
    }

    // Load enabled niche offers from DB
    const { data: dbNiches } = await supabase
      .from('niche_offers')
      .select('niche, offer_text, enabled')
      .eq('enabled', true);

    const offerByNiche = new Map<string, string>(
      ((dbNiches ?? []) as Array<{ niche: string; offer_text: string }>).map((n) => [n.niche, n.offer_text])
    );

    const nicheKeys =
      dbNiches && dbNiches.length > 0
        ? (dbNiches as Array<{ niche: string }>).map((n) => n.niche)
        : preset.niches && preset.niches.length > 0
          ? preset.niches
          : ['restaurant_cafe', 'clinic_dentist', 'gym', 'salon'];

    const queries = nicheKeys.slice(0, MAX_QUERIES_PER_RUN).map((nicheKey) => ({
      nicheKey,
      textQuery: `${formatNicheLabel(nicheKey)} in ${[cities[0] ?? areaName, states[0], countries[0]].filter(Boolean).join(', ')}`,
    }));

    const placeById = new Map<string, { place: GooglePlace; nicheKey: string }>();
    for (const q of queries) {
      const places = await searchPlacesText(apiKey, q.textQuery);
      for (const p of places) {
        if (p.id && !placeById.has(p.id)) {
          placeById.set(p.id, { place: p, nicheKey: q.nicheKey });
        }
      }
    }

    const allEntries = Array.from(placeById.values());
    result.fetched = allEntries.length;

    const dedupeKeys = allEntries.map((e) => makeGooglePlacesDedupeKey(e.place.id));
    const existing = await getExistingDedupeKeys(supabase, dedupeKeys);

    for (let i = 0; i < allEntries.length; i++) {
      const entry = allEntries[i];
      if (!entry) continue;
      const { place, nicheKey } = entry;
      const dedupeKey = dedupeKeys[i];
      if (!dedupeKey) continue;

      if (existing.has(dedupeKey)) {
        result.skipped_dedupe++;
        continue;
      }

      if (place.businessStatus && place.businessStatus !== 'OPERATIONAL') {
        result.skipped_filter++;
        continue;
      }

      const webCheck = classifyBusinessWebsite(place.websiteUri);
      if (webCheck.status === 'has_website') {
        result.skipped_filter++;
        continue;
      }

      const name = place.displayName?.text?.trim() ?? '';
      if (!name) {
        result.skipped_filter++;
        continue;
      }

      const phone = place.internationalPhoneNumber ?? place.nationalPhoneNumber ?? null;
      const digits = phone ? phone.replace(/\D/g, '') : '';
      const whatsappUrl = digits.length >= 10 ? `https://wa.me/${digits}` : null;

      const socialLinks = mergeSocialLinks(
        webCheck.status === 'social_only' && webCheck.socialKey && webCheck.url
          ? { [webCheck.socialKey]: webCheck.url }
          : null,
        place.googleMapsUri ? { google_maps: place.googleMapsUri } : null
      );

      const mapsUrl =
        place.googleMapsUri ||
        `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name)}&query_place_id=${encodeURIComponent(place.id)}`;

      const body = [
        `Business: ${name}`,
        `Niche: ${formatNicheLabel(nicheKey)}`,
        place.formattedAddress ? `Address: ${place.formattedAddress}` : '',
        phone ? `Phone: ${phone}` : '',
        place.rating != null
          ? `Google Rating: ${place.rating} (${place.userRatingCount ?? 0} reviews)`
          : '',
        webCheck.status === 'social_only'
          ? `Social-only presence (${webCheck.url ?? ''})`
          : 'Verified on Google Maps: No standalone website listed',
      ]
        .filter(Boolean)
        .join('\n')
        .slice(0, BODY_MAX);

      const { error } = await supabase.from('leads').insert({
        module: 'maps',
        source: 'google_places',
        source_url: mapsUrl,
        dedupe_key: dedupeKey,
        title: name.slice(0, 500),
        body,
        posted_at: null,
        status: 'new',
        scored: false,
        business_name: name,
        niche: nicheKey,
        city: cities[0] ?? areaName,
        state: states[0] ?? null,
        address: place.formattedAddress ?? null,
        phone,
        whatsapp_url: whatsappUrl,
        website_status: webCheck.status,
        social_links: Object.keys(socialLinks).length > 0 ? socialLinks : null,
        place_id: place.id,
        lat: place.location?.latitude ?? null,
        lon: place.location?.longitude ?? null,
        suggested_offer: offerByNiche.get(nicheKey) ?? null,
        country: countries[0] ?? null,
      });

      if (error) {
        if (error.code === '23505') result.skipped_dedupe++;
        else {
          result.errors++;
          console.error('[google_places] Insert error:', error.message);
        }
      } else {
        result.inserted++;
      }
    }

    await supabase
      .from('search_presets')
      .update({ last_searched_at: new Date().toISOString() })
      .eq('id', preset.id);
  } catch (err) {
    result.errors++;
    result.error_message = err instanceof Error ? err.message : String(err);
    console.error('[google_places] Error:', result.error_message);
  }

  return result;
}
