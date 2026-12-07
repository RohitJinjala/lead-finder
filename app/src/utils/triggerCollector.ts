import { supabase } from '../lib/supabase';

export interface TriggerCollectorResult {
  ok: boolean;
  missingPat: boolean;
  message: string;
}

/**
 * Triggers the GitHub Actions collector workflow on-demand via the
 * `trigger-collector` Edge Function (reads owner's GITHUB_PAT from Vault).
 */
export async function triggerCollectorNow(): Promise<TriggerCollectorResult> {
  try {
    const { data, error } = await supabase.functions.invoke('trigger-collector', {
      body: {},
    });

    if (error) {
      const msg = error instanceof Error ? error.message : String(error);
      const missingPat = msg.includes('MISSING_GITHUB_PAT') || msg.includes('GITHUB_PAT') || msg.includes('400');
      return {
        ok: false,
        missingPat,
        message: missingPat
          ? 'Add your GitHub Personal Access Token (GITHUB_PAT) in Settings > Secrets first.'
          : msg,
      };
    }

    if (data?.error) {
      const errStr = String(data.error);
      const missingPat = data.code === 'MISSING_GITHUB_PAT' || errStr.includes('GITHUB_PAT');
      return {
        ok: false,
        missingPat,
        message: errStr,
      };
    }

    return {
      ok: true,
      missingPat: false,
      message: 'Collector run started on GitHub Actions! Check Collector Health in ~1-2 min.',
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Failed to trigger collector.';
    return {
      ok: false,
      missingPat: msg.includes('GITHUB_PAT'),
      message: msg,
    };
  }
}

