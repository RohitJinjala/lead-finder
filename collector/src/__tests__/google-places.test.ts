import { describe, it, expect, vi, afterEach } from 'vitest';
import { fetchGooglePlaces } from '../sources/google-places.js';

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
});

describe('fetchGooglePlaces', () => {
  it('filters out businesses with standalone websites and saves none / social_only leads with address & socials', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        places: [
          {
            id: 'gp-1',
            displayName: { text: 'Has Own Website Plumbing' },
            formattedAddress: '100 Main St, Austin, TX 78701',
            websiteUri: 'https://hasownwebsiteplumbing.com',
            businessStatus: 'OPERATIONAL',
          },
          {
            id: 'gp-2',
            displayName: { text: 'No Site Roofing' },
            formattedAddress: '200 Oak Ave, Austin, TX 78702',
            nationalPhoneNumber: '(512) 555-0111',
            googleMapsUri: 'https://maps.google.com/?cid=222',
            rating: 4.8,
            userRatingCount: 42,
            businessStatus: 'OPERATIONAL',
          },
          {
            id: 'gp-3',
            displayName: { text: 'Social Only Bakery' },
            formattedAddress: '300 Elm Rd, Austin, TX 78703',
            websiteUri: 'https://www.instagram.com/socialonlybakery',
            internationalPhoneNumber: '+1 512-555-0199',
            googleMapsUri: 'https://maps.google.com/?cid=333',
            businessStatus: 'OPERATIONAL',
          },
        ],
      }),
    } as Response);

    const insertedRows: Array<Record<string, unknown>> = [];
    const mockSupabase = {
      from: (table: string) => {
        if (table === 'search_plans') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { plan: { active_preset_id: 'preset-1' } } }),
              }),
            }),
          };
        }
        if (table === 'search_presets') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: 'preset-1',
                    countries: ['US'],
                    states: ['TX'],
                    cities: ['Austin'],
                    niches: ['restaurant_cafe'],
                  },
                }),
              }),
            }),
            update: () => ({ eq: async () => ({ error: null }) }),
          };
        }
        if (table === 'niche_offers') {
          return {
            select: () => ({
              eq: async () => ({
                data: [{ niche: 'restaurant_cafe', offer_text: 'Mobile menu & booking site', enabled: true }],
              }),
            }),
          };
        }
        if (table === 'leads') {
          return {
            select: () => ({ in: async () => ({ data: [], error: null }) }),
            insert: async (row: Record<string, unknown>) => {
              insertedRows.push(row);
              return { error: null };
            },
          };
        }
        return {};
      },
    } as unknown as import('@supabase/supabase-js').SupabaseClient;

    const res = await fetchGooglePlaces(mockSupabase, 'plan-1', 'AIzaTestKey');
    expect(res.fetched).toBe(3);
    expect(res.skipped_filter).toBe(1);
    expect(res.inserted).toBe(2);

    const noSiteLead = insertedRows.find((r) => r.place_id === 'gp-2');
    expect(noSiteLead).toBeTruthy();
    expect(noSiteLead?.address).toBe('200 Oak Ave, Austin, TX 78702');
    expect(noSiteLead?.website_status).toBe('none');
    expect(noSiteLead?.source).toBe('google_places');

    const socialLead = insertedRows.find((r) => r.place_id === 'gp-3');
    expect(socialLead).toBeTruthy();
    expect(socialLead?.website_status).toBe('social_only');
    expect((socialLead?.social_links as Record<string, string>)?.instagram).toBe(
      'https://www.instagram.com/socialonlybakery'
    );
  });
});

