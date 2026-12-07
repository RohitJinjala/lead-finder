import { supabase } from '../lib/supabase';

export interface TriggerCollectorResult {
  ok: boolean;
  missingPat: boolean;
  message: string;
}

async function extractEdgeFunctionError(error: unknown): Promise<{ status?: number | undefined; code?: string | undefined; message: string }> {
  const fallback = error instanceof Error ? error.message : String(error);
  if (!error || typeof error !== 'object' || !('context' in error)) {
    return { message: fallback };
  }

  const ctx = (error as { context?: unknown }).context;
  if (!ctx || typeof ctx !== 'object') {
    return { message: fallback };
  }

  const res = ctx as { status?: number; json?: () => Promise<unknown>; text?: () => Promise<string> };
  const status = typeof res.status === 'number' ? res.status : undefined;

  try {
    if (typeof res.json === 'function') {
      const payload = (await res.json()) as { error?: string; message?: string; code?: string };
      const detail = payload?.error || payload?.message;
      if (detail) {
        return { status, code: payload.code, message: detail };
      }
    }
  } catch {
    // Ignore JSON parse error
  }

  if (status === 404) {
    return {
      status,
      message: 'Collector Edge Function is not deployed yet on Supabase (HTTP 404). Deploy trigger-collector first.',
    };
  }

  return { status, message: status ? `Edge Function error (HTTP ${status})` : fallback };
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
      const parsed = await extractEdgeFunctionError(error);
      const missingPat =
        parsed.code === 'MISSING_GITHUB_PAT' ||
        parsed.message.includes('GITHUB_PAT');
      return {
        ok: false,
        missingPat,
        message: missingPat
          ? 'Add your GitHub Personal Access Token (GITHUB_PAT) in Settings > Secrets first.'
          : parsed.message,
      };
    }

    if (data?.error || data?.success === false) {
      const errStr = String(data?.error || 'Failed to trigger collector.');
      const missingPat = data?.code === 'MISSING_GITHUB_PAT' || errStr.includes('GITHUB_PAT');
      return {
        ok: false,
        missingPat,
        message: missingPat
          ? 'Add your GitHub Personal Access Token (GITHUB_PAT) in Settings > Secrets first.'
          : errStr,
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
