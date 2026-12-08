// supabase/functions/test-secret/index.ts
import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { verifyOwner, corsHeaders } from '../_shared/auth.ts';

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { adminClient } = await verifyOwner(req);
    const body = await req.json();

    const { name, test_type, base_url, model_id } = body;
    if (!name || typeof name !== 'string') {
      return new Response(JSON.stringify({ error: 'Missing secret name' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Retrieve the secret value using internal function
    const { data: secretVal, error: secretErr } = await adminClient.rpc('get_secret_value', {
      p_secret_name: name,
    });

    if (secretErr || !secretVal) {
      return new Response(JSON.stringify({ error: 'Secret not found' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    let status: 'valid' | 'invalid' | 'rate_limited' = 'valid';
    let message = 'Tested successfully';

    if (test_type === 'telegram') {
      // Test Telegram bot token: getMe
      try {
        const tgRes = await fetch(`https://api.telegram.org/bot${secretVal}/getMe`);
        const tgData = await tgRes.json();
        if (!tgData.ok) {
          status = 'invalid';
          message = tgData.description || 'Invalid Telegram bot token';
        }
      } catch (e) {
        status = 'invalid';
        message = String(e);
      }
    } else if (test_type === 'google_places' || name.toUpperCase().includes('GOOGLE_PLACES')) {
      // Test Google Places API (New)
      try {
        const gpRes = await fetch('https://places.googleapis.com/v1/places:searchText', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': secretVal,
            'X-Goog-FieldMask': 'places.id',
          },
          body: JSON.stringify({
            textQuery: 'plumber in Austin TX',
            maxResultCount: 1,
          }),
        });
        if (gpRes.status === 401 || gpRes.status === 403) {
          status = 'invalid';
          message = `HTTP ${gpRes.status}: Invalid or unauthorized Places API key`;
        } else if (gpRes.status === 429) {
          status = 'rate_limited';
          message = 'HTTP 429: Quota exceeded';
        } else if (!gpRes.ok) {
          status = 'invalid';
          message = `HTTP ${gpRes.status}: Places API check failed`;
        } else {
          message = 'Google Places API key verified';
        }
      } catch (e) {
        status = 'invalid';
        message = String(e);
      }
    } else if (test_type === 'geoapify' || name.toUpperCase() === 'GEOAPIFY_API_KEY') {
      try {
        const geoRes = await fetch(
          `https://api.geoapify.com/v1/geocode/search?text=Austin&limit=1&apiKey=${encodeURIComponent(secretVal)}`
        );
        if (geoRes.status === 401 || geoRes.status === 403) {
          status = 'invalid';
          message = `HTTP ${geoRes.status}: Invalid Geoapify API key`;
        } else if (geoRes.status === 429) {
          status = 'rate_limited';
          message = 'HTTP 429: Geoapify daily quota exceeded';
        } else if (!geoRes.ok) {
          status = 'invalid';
          message = `HTTP ${geoRes.status}: Geoapify check failed`;
        } else {
          message = 'Geoapify API key verified';
        }
      } catch (e) {
        status = 'invalid';
        message = String(e);
      }
    } else if (test_type === 'foursquare' || name.toUpperCase() === 'FOURSQUARE_API_KEY') {
      try {
        const trimmed = secretVal.trim();
        const authHeader = /^bearer\s+/i.test(trimmed) || trimmed.startsWith('fsq3')
          ? trimmed
          : `Bearer ${trimmed}`;
        const fsqRes = await fetch(
          'https://api.foursquare.com/v3/places/search?query=cafe&near=Austin%2C%20TX&limit=1',
          {
            headers: {
              Authorization: authHeader,
              Accept: 'application/json',
            },
          }
        );
        if (fsqRes.status === 401 || fsqRes.status === 403) {
          status = 'invalid';
          message = `HTTP ${fsqRes.status}: Invalid Foursquare API key`;
        } else if (fsqRes.status === 429) {
          status = 'rate_limited';
          message = 'HTTP 429: Foursquare rate limit reached';
        } else if (!fsqRes.ok) {
          status = 'invalid';
          message = `HTTP ${fsqRes.status}: Foursquare check failed`;
        } else {
          message = 'Foursquare API key verified';
        }
      } catch (e) {
        status = 'invalid';
        message = String(e);
      }
    } else if (name.toUpperCase() === 'GITHUB_PAT') {
      try {
        const ghRes = await fetch('https://api.github.com/user', {
          headers: {
            Authorization: `Bearer ${secretVal}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'LeadFinder-EdgeFunction',
          },
        });
        if (ghRes.status === 401 || ghRes.status === 403) {
          status = 'invalid';
          message = `HTTP ${ghRes.status}: Invalid or expired GitHub token`;
        } else if (!ghRes.ok) {
          status = 'invalid';
          message = `HTTP ${ghRes.status}: GitHub check failed`;
        } else {
          message = 'GitHub token verified';
        }
      } catch (e) {
        status = 'invalid';
        message = String(e);
      }
    } else if (test_type === 'ai_model' && base_url && model_id) {
      // Test OpenAI-compatible endpoint with tiny 1-token prompt
      try {
        const cleanBaseUrl = String(base_url).trim().replace(/\/+$/, '');
        const aiRes = await fetch(`${cleanBaseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${secretVal}`,
          },
          body: JSON.stringify({
            model: model_id,
            messages: [{ role: 'user', content: 'hi' }],
            max_tokens: 1,
          }),
        });

        if (aiRes.status === 401 || aiRes.status === 403) {
          status = 'invalid';
          message = `HTTP ${aiRes.status}: Invalid API key`;
        } else if (aiRes.status === 429) {
          status = 'rate_limited';
          message = 'HTTP 429: Rate limited';
        } else if (!aiRes.ok) {
          status = 'invalid';
          let detail = '';
          try {
            const errBody = await aiRes.json();
            detail = errBody?.error?.message ? `: ${String(errBody.error.message).slice(0, 120)}` : '';
          } catch {
            // ignore non-json error body
          }
          message = `HTTP ${aiRes.status}${detail}`;
        }
      } catch (e) {
        status = 'invalid';
        message = String(e);
      }
    }

    // Update secret_meta status and last_tested_at
    await adminClient
      .from('secret_meta')
      .update({
        status,
        last_tested_at: new Date().toISOString(),
      })
      .eq('name', name);

    return new Response(JSON.stringify({ success: true, status, message }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (resOrErr) {
    if (resOrErr instanceof Response) return resOrErr;
    return new Response(JSON.stringify({ error: String(resOrErr) }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});

