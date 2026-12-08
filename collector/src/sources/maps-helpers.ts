import type { SupabaseClient } from '@supabase/supabase-js';

export interface SearchPresetRow {
  id: string;
  countries: string[] | null;
  states: string[] | null;
  cities: string[] | null;
  niches: string[] | null;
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

const KNOWN_CHAIN_PATTERNS = [
  "mcdonald's",
  'mcdonalds',
  'starbucks',
  'subway',
  'burger king',
  'kfc',
  "domino's",
  'dominos',
  'pizza hut',
  'dunkin',
  'walmart',
  'target',
  'cvs',
  'walgreens',
  "gold's gym",
  'anytime fitness',
  'planet fitness',
  'orangetheory',
  'la fitness',
  'apollo hospital',
  'fortis hospital',
  'max healthcare',
  'reliance',
  'dmart',
  'cafe coffee day',
];

export function formatNicheLabel(nicheKey: string): string {
  return (
    DEFAULT_NICHE_SEARCH_TERMS[nicheKey] ??
    nicheKey.replace(/^(shop:|craft:)/, '').replace(/_/g, ' ')
  );
}

/**
 * Excludes large franchises, corporate chains, and government/public institutions
 * so Maps leads focus on independent small & medium local businesses.
 */
export function isEligibleIndependentBusiness(
  name: string,
  tags?: Record<string, string>
): boolean {
  const lowerName = name.trim().toLowerCase();
  if (!lowerName) return false;

  if (KNOWN_CHAIN_PATTERNS.some((chain) => lowerName.includes(chain))) {
    return false;
  }

  if (tags) {
    if (tags['brand:wikidata'] || tags['wikidata'] || tags['brand']) {
      return false;
    }
    const operatorType = (tags['operator:type'] ?? '').toLowerCase();
    if (
      operatorType === 'government' ||
      operatorType === 'public' ||
      operatorType === 'municipality' ||
      operatorType === 'state' ||
      operatorType === 'federal' ||
      operatorType === 'religious'
    ) {
      return false;
    }
  }

  return true;
}

export function hasReachableContact(
  phone: string | null | undefined,
  socialLinks: Record<string, string> | null | undefined
): boolean {
  if (phone && phone.trim().length >= 5) return true;
  if (socialLinks && Object.keys(socialLinks).length > 0) return true;
  return false;
}

export function buildWhatsappUrl(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/[^0-9]/g, '');
  return digits.length >= 7 ? `https://wa.me/${digits}` : null;
}

export async function loadActiveMapsPreset(
  supabase: SupabaseClient,
  approvedPlanId: string
): Promise<SearchPresetRow | null> {
  if (approvedPlanId) {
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
          .eq('id', approvedPlanId)
          .maybeSingle();
        const chosenId = planRow?.plan?.active_preset_id;
        if (chosenId) {
          const presetTable = supabase.from('search_presets') as unknown as {
            select?: (cols: string) => {
              eq?: (col: string, val: string) => {
                maybeSingle: () => Promise<{ data?: SearchPresetRow | null }>;
              };
            };
          };
          const q = presetTable?.select?.('id, countries, states, cities, niches');
          if (q && typeof q.eq === 'function') {
            const { data: chosen } = await q.eq('id', chosenId).maybeSingle();
            if (chosen) return chosen;
          }
        }
      }
    } catch {
      // Fallback to rotation order
    }
  }

  const { data: presets } = await supabase
    .from('search_presets')
    .select('id, countries, states, cities, niches')
    .order('last_searched_at', { ascending: true, nullsFirst: true })
    .limit(1);

  return (presets?.[0] as unknown as SearchPresetRow) ?? null;
}

export async function markPresetSearched(supabase: SupabaseClient, presetId: string): Promise<void> {
  await supabase
    .from('search_presets')
    .update({ last_searched_at: new Date().toISOString() })
    .eq('id', presetId);
}

export interface NormalizedMapsLead {
  source: string;
  sourceUrl: string;
  dedupeKey: string;
  businessName: string;
  niche: string;
  city: string | null;
  state: string | null;
  country: string | null;
  address: string | null;
  phone: string | null;
  websiteStatus: 'none' | 'social_only';
  socialLinks: Record<string, string>;
  placeId?: string | null;
  lat?: number | null;
  lon?: number | null;
  extraNotes?: string[];
}

export async function insertMapsLead(
  supabase: SupabaseClient,
  lead: NormalizedMapsLead
): Promise<'inserted' | 'dedupe' | 'error'> {
  const whatsappUrl = buildWhatsappUrl(lead.phone);
  const body = [
    `Business: ${lead.businessName}`,
    `Niche: ${lead.niche}`,
    lead.address ? `Address: ${lead.address}` : '',
    lead.city ? `City: ${lead.city}` : '',
    lead.state ? `State: ${lead.state}` : '',
    lead.phone ? `Phone: ${lead.phone}` : '',
    ...(lead.extraNotes ?? []),
    lead.websiteStatus === 'social_only' ? 'Only has social media presence' : 'No online presence found',
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 4000);

  const { error } = await supabase.from('leads').insert({
    module: 'maps',
    source: lead.source,
    source_url: lead.sourceUrl,
    dedupe_key: lead.dedupeKey,
    title: lead.businessName.slice(0, 500),
    body,
    posted_at: null,
    status: 'new',
    scored: false,
    business_name: lead.businessName,
    niche: lead.niche,
    city: lead.city,
    state: lead.state,
    country: lead.country,
    address: lead.address,
    phone: lead.phone,
    whatsapp_url: whatsappUrl,
    website_status: lead.websiteStatus,
    social_links: Object.keys(lead.socialLinks).length > 0 ? lead.socialLinks : null,
    place_id: lead.placeId ?? null,
    lat: lead.lat ?? null,
    lon: lead.lon ?? null,
  });

  if (error) {
    if (error.code === '23505') return 'dedupe';
    console.error(`[${lead.source}] Insert error:`, error.message);
    return 'error';
  }
  return 'inserted';
}
