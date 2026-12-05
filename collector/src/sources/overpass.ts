import type { SupabaseClient } from '@supabase/supabase-js';
import {
  classifyBusinessWebsite,
  makeMapsDedupeKey,
  mergeSocialLinks,
  type SourceResult,
  sleep,
} from '@lead-finder/shared';
import { getExistingDedupeKeys } from '../deduper.js';
import { verifyBusinessViaGooglePlaces } from './google-places.js';

const USER_AGENT = 'LeadFinder/1.0 (personal tool; contact via GitHub)';
const TIMEOUT_MS = 45_000;
const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];
const BODY_MAX = 4000;

export const BUSINESS_TAGS = [
  'amenity=restaurant',
  'amenity=cafe',
  'amenity=fast_food',
  'amenity=clinic',
  'amenity=dentist',
  'amenity=hospital',
  'amenity=gym',
  'amenity=school',
  'amenity=college',
  'amenity=beauty',
  'shop=hairdresser',
  'shop=beauty',
  'shop=clothes',
  'shop=bakery',
  'shop=butcher',
  'craft=*',
];

export interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  tags?: Record<string, string>;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
}

interface OverpassResponse {
  elements: OverpassElement[];
}

export function hasNoWebsite(tags: Record<string, string>): 'none' | 'social_only' | null {
  const website =
    tags['website'] ??
    tags['contact:website'] ??
    tags['url'] ??
    tags['contact:url'] ??
    tags['brand:website'] ??
    tags['homepage'] ??
    tags['official_website'] ??
    '';
  const facebook = tags['contact:facebook'] ?? tags['facebook'] ?? '';
  const instagram = tags['contact:instagram'] ?? tags['instagram'] ?? '';

  if (!website) {
    if (facebook || instagram) return 'social_only';
    return 'none';
  }

  const classified = classifyBusinessWebsite(website);
  if (classified.status === 'social_only') return 'social_only';
  if (classified.status === 'none') return 'none';
  return null;
}

export function extractPhone(tags: Record<string, string>): string | null {
  return tags['phone'] ?? tags['contact:phone'] ?? tags['mobile'] ?? null;
}

export function extractSocialLinks(tags: Record<string, string>): Record<string, string> {
  const links: Record<string, string> = {};
  const fb = tags['contact:facebook'] ?? tags['facebook'];
  const ig = tags['contact:instagram'] ?? tags['instagram'];
  const tw = tags['contact:twitter'] ?? tags['twitter'];
  const li = tags['contact:linkedin'] ?? tags['linkedin'];
  const yt = tags['contact:youtube'] ?? tags['youtube'];
  const wa = tags['contact:whatsapp'] ?? tags['whatsapp'];
  const email = tags['contact:email'] ?? tags['email'];
  if (fb) links['facebook'] = fb;
  if (ig) links['instagram'] = ig;
  if (tw) links['twitter'] = tw;
  if (li) links['linkedin'] = li;
  if (yt) links['youtube'] = yt;
  if (wa) links['whatsapp'] = wa;
  if (email) links['email'] = email;
  return links;
}

export function inferNiche(tags: Record<string, string>): string {
  const amenity = tags['amenity'] ?? '';
  const shop = tags['shop'] ?? '';
  const craft = tags['craft'] ?? '';

  if (amenity === 'restaurant' || amenity === 'cafe' || amenity === 'fast_food') return 'restaurant_cafe';
  if (amenity === 'clinic' || amenity === 'dentist') return 'clinic_dentist';
  if (amenity === 'hospital') return 'hospital';
  if (amenity === 'gym') return 'gym';
  if (amenity === 'school' || amenity === 'college') return 'school_coaching';
  if (amenity === 'beauty' || shop === 'hairdresser' || shop === 'beauty') return 'salon';
  if (shop) return `shop:${shop}`;
  if (craft) return `craft:${craft}`;
  return 'other';
}

export async function fetchOverpass(
  supabase: SupabaseClient,
  _approvedPlanId: string,
  googlePlacesApiKey?: string | null
): Promise<SourceResult> {
  const result: SourceResult = {
    source: 'overpass',
    fetched: 0,
    inserted: 0,
    skipped_dedupe: 0,
    skipped_filter: 0,
    errors: 0,
    error_message: null,
  };

  try {
    let preset: {
      id: string;
      countries: unknown;
      states: unknown;
      cities: unknown;
      niches: unknown;
    } | null = null;

    // 1. Prefer explicitly chosen active_preset_id from the approved Maps search plan
    if (_approvedPlanId) {
      try {
        const planTable = supabase.from('search_plans') as unknown as {
          select?: (cols: string) => {
            eq: (col: string, val: string) => {
              maybeSingle: () => Promise<{ data?: { plan?: { active_preset_id?: string | null } } | null }>;
            };
          };
        };
        if (typeof planTable?.select === 'function') {
          const { data: planRow } = await planTable
            .select('plan')
            .eq('id', _approvedPlanId)
            .maybeSingle();
          const chosenPresetId = planRow?.plan?.active_preset_id;
          if (chosenPresetId) {
            const presetTable = supabase.from('search_presets') as unknown as {
              select?: (cols: string) => {
                eq?: (col: string, val: string) => {
                  maybeSingle: () => Promise<{ data?: typeof preset }>;
                };
              };
            };
            const q = presetTable?.select?.('id, countries, states, cities, niches');
            if (q && typeof q.eq === 'function') {
              const { data: chosen } = await q.eq('id', chosenPresetId).maybeSingle();
              if (chosen) preset = chosen;
            }
          }
        }
      } catch {
        // Fallback to rotation order
      }
    }

    // 2. Fallback: pick least-recently-searched preset
    if (!preset) {
      const { data: presets } = await supabase
        .from('search_presets')
        .select('id, countries, states, cities, niches')
        .order('last_searched_at', { ascending: true, nullsFirst: true })
        .limit(1);
      preset = presets?.[0] ?? null;
    }

    if (!preset) {
      result.error_message = 'No search presets configured';
      return result;
    }

    const cities = (preset.cities as string[]) ?? [];
    const states = (preset.states as string[]) ?? [];
    const countries = (preset.countries as string[]) ?? [];
    const areaName = cities[0] || states[0] || countries[0];
    if (!areaName) {
      result.error_message = 'No cities, states, or countries in search preset';
      return result;
    }

    const safeAreaName = areaName.replace(/"/g, '\\"');

    // Compact regex-based nwr query executes much faster on Overpass servers than 32 individual lines
    const query = `
[out:json][timeout:45];
(
  area["name"="${safeAreaName}"]["boundary"="administrative"];
  area["name"="${safeAreaName}"]["place"];
  area["name:en"="${safeAreaName}"];
)->.searchArea;
(
  nwr["amenity"~"^(restaurant|cafe|fast_food|clinic|dentist|hospital|gym|school|college|beauty)$"](area.searchArea);
  nwr["shop"~"^(hairdresser|beauty|clothes|bakery|butcher)$"](area.searchArea);
  nwr["craft"](area.searchArea);
);
out center tags 200;
`;

    let data: OverpassResponse | null = null;
    let lastMirrorError: Error | null = null;

    for (const endpoint of OVERPASS_MIRRORS) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': USER_AGENT,
          },
          body: `data=${encodeURIComponent(query)}`,
          signal: controller.signal,
        });

        if (response.ok) {
          data = await response.json() as OverpassResponse;
          break;
        }

        lastMirrorError = new Error(`Overpass: HTTP ${response.status}`);
        // Wait briefly before trying the next mirror
        if (response.status === 429 || response.status >= 500) {
          await sleep(1500);
        }
      } catch (err) {
        lastMirrorError = err instanceof Error ? err : new Error(String(err));
      } finally {
        clearTimeout(timer);
      }
    }

    if (!data) {
      throw lastMirrorError ?? new Error('Overpass: all mirrors failed');
    }

    const elements = data.elements ?? [];
    result.fetched = elements.length;

    const eligibleElements = elements.filter((el) => {
      const tags = el.tags ?? {};
      const name = tags['name'];
      if (!name) return false;
      return hasNoWebsite(tags) !== null;
    });

    const dedupeKeys = eligibleElements.map((el) => makeMapsDedupeKey(el.type, String(el.id)));
    const existing = await getExistingDedupeKeys(supabase, dedupeKeys);

    for (let i = 0; i < eligibleElements.length; i++) {
      const el = eligibleElements[i];
      if (!el) continue;
      const dedupeKey = dedupeKeys[i];
      if (!dedupeKey) continue;

      if (existing.has(dedupeKey)) {
        result.skipped_dedupe++;
        continue;
      }

      const tags = el.tags ?? {};
      let websiteStatus = hasNoWebsite(tags);
      if (!websiteStatus) continue;

      let phone = extractPhone(tags);
      let socialLinks = extractSocialLinks(tags);
      const niche = inferNiche(tags);
      const lat = el.lat ?? el.center?.lat;
      const lon = el.lon ?? el.center?.lon;
      const name = tags['name'] ?? '';
      let address =
        [tags['addr:housenumber'], tags['addr:street'], tags['addr:city'], tags['addr:state']]
          .filter(Boolean)
          .join(', ') || null;
      let placeId: string | null = null;
      let ratingSummary: string | null = null;

      if (googlePlacesApiKey) {
        const verification = await verifyBusinessViaGooglePlaces(
          googlePlacesApiKey,
          name,
          tags['addr:city'] ?? cities[0] ?? areaName
        );
        if (!verification.eligible) {
          result.skipped_filter++;
          continue;
        }
        if (verification.websiteStatus) websiteStatus = verification.websiteStatus;
        if (verification.formattedAddress) address = verification.formattedAddress;
        if (!phone && verification.phone) phone = verification.phone;
        if (verification.placeId) placeId = verification.placeId;
        if (verification.ratingSummary) ratingSummary = verification.ratingSummary;
        if (verification.socialLinks) {
          socialLinks = mergeSocialLinks(socialLinks, verification.socialLinks);
        }
        if (verification.googleMapsUri) {
          socialLinks = mergeSocialLinks(socialLinks, { google_maps: verification.googleMapsUri });
        }
      }

      const whatsappUrl = phone
        ? `https://wa.me/${phone.replace(/[^0-9]/g, '')}`
        : null;

      const body = [
        `Business: ${name}`,
        `Niche: ${niche}`,
        address ? `Address: ${address}` : '',
        tags['addr:city'] ? `City: ${tags['addr:city']}` : '',
        tags['addr:state'] ? `State: ${tags['addr:state']}` : '',
        phone ? `Phone: ${phone}` : '',
        ratingSummary ?? '',
        websiteStatus === 'social_only' ? 'Only has social media presence' : 'No online presence found',
      ].filter(Boolean).join('\n').slice(0, BODY_MAX);

      const { error } = await supabase.from('leads').insert({
        module: 'maps',
        source: 'openstreetmap',
        source_url: `https://www.openstreetmap.org/${el.type}/${el.id}`,
        dedupe_key: dedupeKey,
        title: name.slice(0, 500),
        body,
        posted_at: null,
        status: 'new',
        scored: false,
        business_name: name,
        niche,
        city: tags['addr:city'] ?? cities[0] ?? areaName,
        state: tags['addr:state'] ?? null,
        address,
        phone,
        whatsapp_url: whatsappUrl,
        website_status: websiteStatus,
        social_links: Object.keys(socialLinks).length > 0 ? socialLinks : null,
        osm_type: el.type,
        osm_id: String(el.id),
        place_id: placeId,
        lat: lat ?? null,
        lon: lon ?? null,
        country: countries[0] ?? null,
      });

      if (error) {
        if (error.code === '23505') result.skipped_dedupe++;
        else {
          result.errors++;
          console.error('[overpass] Insert error:', error.message);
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
    console.error('[overpass] Error:', result.error_message);
  }

  return result;
}

