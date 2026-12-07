// supabase/functions/trigger-collector/index.ts
import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { verifyOwner, corsHeaders } from '../_shared/auth.ts';

const DEFAULT_REPO = 'RohitJinjala/lead-finder';
const WORKFLOW_FILE = 'collector.yml';

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { adminClient } = await verifyOwner(req);

    let reqBody: { repo?: string; ref?: string } = {};
    try {
      reqBody = await req.json();
    } catch {
      reqBody = {};
    }

    const { data: patVal, error: patErr } = await adminClient.rpc('get_secret_value', {
      p_secret_name: 'GITHUB_PAT',
    });

    if (patErr || !patVal || typeof patVal !== 'string') {
      return new Response(
        JSON.stringify({
          success: false,
          error: 'GITHUB_PAT not configured. Add a GitHub Personal Access Token (Actions: Read & Write) in Settings > Secrets.',
          code: 'MISSING_GITHUB_PAT',
        }),
        {
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    const { data: storedRepo } = await adminClient.rpc('get_secret_value', {
      p_secret_name: 'GITHUB_REPO',
    });

    const repoSlug = (
      (typeof reqBody.repo === 'string' && reqBody.repo.trim()) ||
      (typeof storedRepo === 'string' && storedRepo.trim()) ||
      DEFAULT_REPO
    ).replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');

    const parts = repoSlug.split('/').filter(Boolean);
    if (parts.length !== 2) {
      return new Response(
        JSON.stringify({
          success: false,
          error: `Invalid GITHUB_REPO "${repoSlug}". Expected format: owner/repo.`,
          code: 'INVALID_GITHUB_REPO',
        }),
        {
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    const ref = (typeof reqBody.ref === 'string' && reqBody.ref.trim()) || 'main';
    const dispatchUrl = `https://api.github.com/repos/${parts[0]}/${parts[1]}/actions/workflows/${WORKFLOW_FILE}/dispatches`;

    const ghRes = await fetch(dispatchUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${patVal.trim()}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'LeadFinder-EdgeFunction',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ref }),
    });

    if (!ghRes.ok) {
      let detail = `GitHub HTTP ${ghRes.status}`;
      try {
        const errJson = await ghRes.json();
        if (errJson?.message) detail = `${detail}: ${String(errJson.message)}`;
      } catch {
        // ignore non-JSON body
      }
      return new Response(
        JSON.stringify({
          success: false,
          error: detail,
          code: ghRes.status === 401 || ghRes.status === 403 ? 'GITHUB_AUTH_FAILED' : 'GITHUB_API_ERROR',
        }),
        {
          status: 200,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        }
      );
    }

    return new Response(
      JSON.stringify({
        success: true,
        repo: `${parts[0]}/${parts[1]}`,
        workflow: WORKFLOW_FILE,
        ref,
        triggered_at: new Date().toISOString(),
      }),
      {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  } catch (resOrErr) {
    if (resOrErr instanceof Response) return resOrErr;
    return new Response(JSON.stringify({ error: String(resOrErr) }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});

