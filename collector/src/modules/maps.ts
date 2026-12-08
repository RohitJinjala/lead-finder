import type { SupabaseClient } from '@supabase/supabase-js';
import type { CollectorSettings } from '../settings.js';
import type { SourceResult } from '@lead-finder/shared';
import { fetchOverpass } from '../sources/overpass.js';
import { fetchGooglePlaces } from '../sources/google-places.js';
import { fetchGeoapifyPlaces } from '../sources/geoapify.js';
import { fetchFoursquarePlaces } from '../sources/foursquare.js';
import { getSecret } from '../secrets.js';

interface ModuleResult {
  found: number;
  inserted: number;
  errors: number;
  sourceResults: SourceResult[];
}

async function tryGetSecret(supabase: SupabaseClient, name: string): Promise<string | null> {
  try {
    return await getSecret(supabase, name);
  } catch {
    return null;
  }
}

export async function runMapsModule(
  supabase: SupabaseClient,
  settings: CollectorSettings
): Promise<ModuleResult> {
  console.log('[maps] Starting Maps module collection...');
  const result: ModuleResult = { found: 0, inserted: 0, errors: 0, sourceResults: [] };

  if (!settings.mapsApprovedPlanId) {
    console.log('[maps] No approved plan — skipping Maps module.');
    result.sourceResults.push({
      source: 'maps_module',
      fetched: 0,
      inserted: 0,
      skipped_dedupe: 0,
      skipped_filter: 0,
      errors: 1,
      error_message: 'No approved plan for Maps module',
    });
    return result;
  }

  const planId = settings.mapsApprovedPlanId;
  const [googlePlacesKey, geoapifyKey, foursquareKey] = await Promise.all([
    tryGetSecret(supabase, 'GOOGLE_PLACES_API_KEY'),
    tryGetSecret(supabase, 'GEOAPIFY_API_KEY'),
    tryGetSecret(supabase, 'FOURSQUARE_API_KEY'),
  ]);

  const tasks: Array<{ label: string; run: () => Promise<SourceResult> }> = [];
  if (googlePlacesKey) {
    tasks.push({ label: 'Google Places', run: () => fetchGooglePlaces(supabase, planId, googlePlacesKey) });
  }
  if (foursquareKey) {
    tasks.push({ label: 'Foursquare', run: () => fetchFoursquarePlaces(supabase, planId, foursquareKey) });
  }
  if (geoapifyKey) {
    tasks.push({ label: 'Geoapify', run: () => fetchGeoapifyPlaces(supabase, planId, geoapifyKey) });
  }
  // Strict Overpass (chains excluded + contact required) runs whenever neither Google Places nor Geoapify is configured
  if (!googlePlacesKey && !geoapifyKey) {
    tasks.push({ label: 'Overpass', run: () => fetchOverpass(supabase, planId) });
  }

  for (const task of tasks) {
    try {
      const sr = await task.run();
      result.found += sr.fetched;
      result.inserted += sr.inserted;
      result.sourceResults.push(sr);
    } catch (err) {
      result.errors++;
      console.error(`[maps] ${task.label} error:`, err instanceof Error ? err.message : String(err));
    }
  }

  return result;
}
