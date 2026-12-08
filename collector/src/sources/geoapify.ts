import type { SupabaseClient } from '@supabase/supabase-js';
import {
  classifyBusinessWebsite,
  makeMapsSourceDedupeKey,
  mergeSocialLinks,
  type SourceResult,
} from '@lead-finder/shared';
import { getExistingDedupeKeys } from '../deduper.js';
import {
  hasReachableContact,
  insertMapsLead,
  isEligibleIndependentBusiness,
  loadActiveMapsPreset,
  markPresetSearched,
} from './maps-helpers.js';

const GEOAPIFY_GEOCODE_URL = 'https://api.geoapify.com/v1/geocode/search';
const GEOAPIFY_PLACES_URL = 'https://api.geoapify.com/v2/places';
const TIMEOUT_MS = 20_000;

export interface GeoapifyFeature {
  properties?: {
    place_id?: string;
    name?: string;
    formatted?: string;
    address_line1?: string;
    address_line2?: string;
    city?: string;
    state?: string;
    country?: string;
    lat?: number;
    lon?: number;
    website?: string;
    categories?: string[];
    contact?: {
      phone?: string;
      email?: string;
      facebook?: string;
      instagram?: string;
      twitter?: string;
    };
    datasource?: {
      raw?: Record<string, string>;
    };
  };
  geometry?: {
    coordinates?: [number, number];
  };
}

const NICHE_TO_GEOAPIFY_CAT: Record<string, string> = {
  restaurant_cafe: 'catering.restaurant,catering.cafe',
  clinic_dentist: 'healthcare.dentist,healthcare.clinic_or_praxis',
  hospital: 'healthcare.hospital,healthcare.clinic_or_praxis',
  gym: 'sport.fitness',
  gym_fitness: 'sport.fitness',
  salon: 'service.beauty',
  school_coaching: 'education.school',
};

function mapNichesToGeoapifyCategories(niches: string[]): string {
  const mapped = new Set<string>();
  for (const n of niches) {
    const cat = NICHE_TO_GEOAPIFY_CAT[n];
    if (cat) mapped.add(cat);
  }
  if (mapped.size === 0) {
    return 'catering.restaurant,catering.cafe,healthcare.dentist,healthcare.clinic_or_praxis,sport.fitness,service.beauty,commercial';
  }
  return Array.from(mapped).join(',');
}

export function extractGeoapifyCandidate(feature: GeoapifyFeature) {
  const props = feature.properties;
  if (!props?.place_id || !props?.name) return null;

  const raw = props.datasource?.raw ?? {};
  if (!isEligibleIndependentBusiness(props.name, raw)) return null;

  const rawWebsite =
    props.website ||
    raw['website'] ||
    raw['contact:website'] ||
    raw['url'] ||
    '';

  const classified = classifyBusinessWebsite(rawWebsite);
  if (classified.status === 'has_website') return null;

  const phone =
    props.contact?.phone ||
    raw['phone'] ||
    raw['contact:phone'] ||
    raw['mobile'] ||
    null;

  let socialLinks: Record<string, string> = {};
  if (props.contact?.facebook || raw['contact:facebook'] || raw['facebook']) {
    socialLinks['facebook'] = props.contact?.facebook || raw['contact:facebook'] || raw['facebook'] || '';
  }
  if (props.contact?.instagram || raw['contact:instagram'] || raw['instagram']) {
    socialLinks['instagram'] = props.contact?.instagram || raw['contact:instagram'] || raw['instagram'] || '';
  }
  if (props.contact?.email || raw['contact:email'] || raw['email']) {
    socialLinks['email'] = props.contact?.email || raw['contact:email'] || raw['email'] || '';
  }
  if (classified.status === 'social_only' && classified.socialKey && classified.url) {
    socialLinks = mergeSocialLinks(socialLinks, { [classified.socialKey]: classified.url });
  }

  if (!hasReachableContact(phone, socialLinks)) return null;

  const lat = props.lat ?? feature.geometry?.coordinates?.[1] ?? null;
  const lon = props.lon ?? feature.geometry?.coordinates?.[0] ?? null;
  const address =
    props.formatted ||
    [props.address_line1, props.address_line2].filter(Boolean).join(', ') ||
    null;

  return {
    placeId: props.place_id,
    name: props.name,
    niche: props.categories?.[0] ?? 'local_business',
    city: props.city ?? null,
    state: props.state ?? null,
    country: props.country ?? null,
    address,
    phone,
    websiteStatus: classified.status,
    socialLinks,
    lat,
    lon,
  };
}

export async function fetchGeoapifyPlaces(
  supabase: SupabaseClient,
  approvedPlanId: string,
  apiKey: string
): Promise<SourceResult> {
  const result: SourceResult = {
    source: 'geoapify',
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
    const areaQuery = [cities[0], states[0], countries[0]].filter(Boolean).join(', ') || countries[0] || '';
    if (!areaQuery) {
      result.error_message = 'No cities, states, or countries in search preset';
      return result;
    }

    // 1. Geocode area once to get bounded place_id or bbox
    const geoController = new AbortController();
    const geoTimer = setTimeout(() => geoController.abort(), TIMEOUT_MS);
    let placeFilter = '';
    try {
      const geoRes = await fetch(
        `${GEOAPIFY_GEOCODE_URL}?text=${encodeURIComponent(areaQuery)}&limit=1&apiKey=${encodeURIComponent(apiKey)}`,
        { signal: geoController.signal }
      );
      if (!geoRes.ok) {
        throw new Error(`Geoapify Geocode: HTTP ${geoRes.status}`);
      }
      const geoData = (await geoRes.json()) as {
        features?: Array<{ properties?: { place_id?: string }; bbox?: [number, number, number, number] }>;
      };
      const top = geoData.features?.[0];
      if (top?.properties?.place_id) {
        placeFilter = `place:${top.properties.place_id}`;
      } else if (top?.bbox) {
        placeFilter = `rect:${top.bbox.join(',')}`;
      }
    } finally {
      clearTimeout(geoTimer);
    }

    if (!placeFilter) {
      result.error_message = `Could not resolve location: ${areaQuery}`;
      return result;
    }

    // 2. Fetch local places matching target categories
    const categories = mapNichesToGeoapifyCategories(niches);
    const placesController = new AbortController();
    const placesTimer = setTimeout(() => placesController.abort(), TIMEOUT_MS);
    let features: GeoapifyFeature[] = [];
    try {
      const placesUrl = `${GEOAPIFY_PLACES_URL}?categories=${encodeURIComponent(categories)}&filter=${encodeURIComponent(placeFilter)}&limit=50&apiKey=${encodeURIComponent(apiKey)}`;
      const placesRes = await fetch(placesUrl, { signal: placesController.signal });
      if (!placesRes.ok) {
        throw new Error(`Geoapify Places: HTTP ${placesRes.status}`);
      }
      const placesJson = (await placesRes.json()) as { features?: GeoapifyFeature[] };
      features = placesJson.features ?? [];
    } finally {
      clearTimeout(placesTimer);
    }

    result.fetched = features.length;

    const candidates = features
      .map((f) => extractGeoapifyCandidate(f))
      .filter((c): c is NonNullable<typeof c> => c !== null);
    result.skipped_filter += features.length - candidates.length;

    const dedupeKeys = candidates.map((c) => makeMapsSourceDedupeKey('geoapify', c.placeId));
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
        source: 'geoapify',
        sourceUrl:
          c.lat != null && c.lon != null
            ? `https://www.openstreetmap.org/?mlat=${c.lat}&mlon=${c.lon}#map=18/${c.lat}/${c.lon}`
            : `https://www.geoapify.com/`,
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
        placeId: c.placeId,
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
    console.error('[geoapify] Error:', result.error_message);
  }

  return result;
}

