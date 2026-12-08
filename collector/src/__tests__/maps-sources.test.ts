import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { extractGeoapifyCandidate, fetchGeoapifyPlaces } from '../sources/geoapify.js';
import {
  buildFoursquareAuthHeader,
  extractFoursquareCandidate,
  fetchFoursquarePlaces,
} from '../sources/foursquare.js';

function createPresetMockSupabase(insertedRows: Array<Record<string, unknown>>): SupabaseClient {
  return {
    from: (table: string) => {
      if (table === 'search_plans') {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: () => Promise.resolve({ data: null, error: null }),
            }),
          }),
        };
      }
      if (table === 'search_presets') {
        return {
          select: () => ({
            order: () => ({
              limit: () =>
                Promise.resolve({
                  data: [
                    {
                      id: 'preset-1',
                      countries: ['US'],
                      states: ['TX'],
                      cities: ['Austin'],
                      niches: ['clinic_dentist', 'restaurant_cafe'],
                    },
                  ],
                  error: null,
                }),
            }),
          }),
          update: () => ({ eq: () => Promise.resolve({ error: null }) }),
        };
      }
      if (table === 'leads') {
        return {
          select: () => ({ in: () => Promise.resolve({ data: [], error: null }) }),
          insert: (row: Record<string, unknown>) => {
            insertedRows.push(row);
            return Promise.resolve({ error: null });
          },
        };
      }
      return {};
    },
  } as unknown as SupabaseClient;
}

describe('Geoapify & Foursquare Maps Sources', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('Geoapify extraction & runner', () => {
    it('filters out businesses with websites, chains, and missing contacts', () => {
      expect(
        extractGeoapifyCandidate({
          properties: {
            place_id: 'g1',
            name: 'Has Website Dental',
            website: 'https://haswebsite.com',
            contact: { phone: '+1-512-555-0100' },
          },
        })
      ).toBeNull();

      expect(
        extractGeoapifyCandidate({
          properties: {
            place_id: 'g2',
            name: 'No Contact Bakery',
          },
        })
      ).toBeNull();

      const kept = extractGeoapifyCandidate({
        properties: {
          place_id: 'g3',
          name: 'Lone Star Plumbing',
          formatted: '123 Oak St, Austin, TX',
          contact: { phone: '+1-512-555-0199', instagram: 'https://instagram.com/lonestarplumbing' },
          categories: ['service.plumber'],
        },
      });
      expect(kept?.name).toBe('Lone Star Plumbing');
      expect(kept?.websiteStatus).toBe('none');
      expect(kept?.phone).toBe('+1-512-555-0199');
    });

    it('geocodes area and saves eligible Geoapify places', async () => {
      globalThis.fetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            features: [{ properties: { place_id: 'austin-place-id' } }],
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            features: [
              {
                properties: {
                  place_id: 'biz-1',
                  name: 'Austin Local Roasters',
                  city: 'Austin',
                  state: 'TX',
                  country: 'US',
                  formatted: '45 Congress Ave, Austin, TX',
                  website: 'https://facebook.com/austinroasters',
                  contact: { phone: '+1-512-555-0123' },
                  lat: 30.267,
                  lon: -97.743,
                },
              },
            ],
          }),
        }) as unknown as typeof fetch;

      const insertedRows: Array<Record<string, unknown>> = [];
      const res = await fetchGeoapifyPlaces(createPresetMockSupabase(insertedRows), 'plan-1', 'geo-key');

      expect(res.source).toBe('geoapify');
      expect(res.inserted).toBe(1);
      expect(insertedRows[0]?.dedupe_key).toBe('maps:geoapify:biz-1');
      expect(insertedRows[0]?.website_status).toBe('social_only');
    });
  });

  describe('Foursquare extraction & runner', () => {
    it('formats Authorization header properly for legacy fsq3 and service keys', () => {
      expect(buildFoursquareAuthHeader('fsq3abc123')).toBe('fsq3abc123');
      expect(buildFoursquareAuthHeader('service_token_xyz')).toBe('Bearer service_token_xyz');
      expect(buildFoursquareAuthHeader('Bearer already_prefixed')).toBe('Bearer already_prefixed');
    });

    it('filters websites and keeps reachable local POIs', () => {
      expect(
        extractFoursquareCandidate(
          { fsq_id: 'f1', name: 'Site Dental', website: 'https://sitedental.com', tel: '512-555-0100' },
          'clinic_dentist'
        )
      ).toBeNull();

      const valid = extractFoursquareCandidate(
        {
          fsq_id: 'f2',
          name: 'Apex Dental Studio',
          tel: '+1 512-555-0188',
          social_media: { instagram: 'apexdentalstudio' },
          location: { formatted_address: '200 Main St, Austin, TX', locality: 'Austin', region: 'TX', country: 'US' },
        },
        'clinic_dentist'
      );
      expect(valid?.websiteStatus).toBe('social_only');
      expect(valid?.socialLinks.instagram).toBe('https://www.instagram.com/apexdentalstudio');
    });

    it('fetches and inserts Foursquare places cleanly', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          results: [
            {
              fsq_id: 'fsq-88',
              name: 'Hill Country Gym',
              tel: '+1 512-555-0177',
              location: { formatted_address: '77 Burnet Rd, Austin, TX', locality: 'Austin', region: 'TX' },
            },
          ],
        }),
      }) as unknown as typeof fetch;

      const insertedRows: Array<Record<string, unknown>> = [];
      const res = await fetchFoursquarePlaces(createPresetMockSupabase(insertedRows), 'plan-1', 'fsq3test');

      expect(res.source).toBe('foursquare');
      expect(res.inserted).toBe(1);
      expect(insertedRows[0]?.dedupe_key).toBe('maps:foursquare:fsq-88');
      expect(insertedRows[0]?.whatsapp_url).toBe('https://wa.me/15125550177');
    });
  });
});

