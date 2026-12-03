import { resolveLeadContacts } from '../utils/leadContacts';
import type { Lead } from '../types/lead';

function makeLead(overrides: Partial<Lead> = {}): Lead {
  return {
    id: 'lead-1',
    lead_code: '03-12-WEB-0001',
    module: 'web',
    source: 'hackernews',
    source_url: 'https://news.ycombinator.com/item?id=123',
    dedupe_key: 'web:hn:123',
    title: 'Need Senior Fullstack Engineer',
    body: '',
    found_at: '2026-12-03T10:00:00Z',
    posted_at: '2026-12-03T09:00:00Z',
    status: 'new',
    reject_reason: null,
    scored: true,
    score: 88,
    reason: 'Good match',
    tags: [],
    service_match: 'Fullstack Web',
    tech_stack: ['React', 'Node.js'],
    budget_signal: 'stated',
    budget_amount: 2000,
    currency: 'USD',
    country: 'US',
    timezone: null,
    red_flags: [],
    draft_line: 'Hi!',
    scored_by: 'Groq',
    scored_provider: 'groq',
    is_fallback: false,
    prompt_version: 'v1',
    search_profile_id: null,
    notes: null,
    contacted_at: null,
    follow_up_at: null,
    deleted_at: null,
    archived_at: null,
    business_name: null,
    niche: null,
    state: null,
    city: null,
    address: null,
    phone: null,
    whatsapp_url: null,
    website_status: null,
    social_links: null,
    osm_type: null,
    osm_id: null,
    place_id: null,
    lat: null,
    lon: null,
    suggested_offer: null,
    verified_no_website: false,
    ...overrides,
  };
}

describe('resolveLeadContacts', () => {
  it('merges stored social_links with inline contact details from title/body', () => {
    const lead = makeLead({
      body: 'Apply via founder@buildfast.dev or call (214) 555-0188. Repo: https://github.com/buildfast',
      social_links: {
        linkedin: 'https://www.linkedin.com/company/buildfast',
        website: 'https://buildfast.dev',
      },
    });

    const resolved = resolveLeadContacts(lead);
    expect(resolved.email).toBe('founder@buildfast.dev');
    expect(resolved.phone).toBe('(214) 555-0188');
    expect(resolved.whatsappUrl).toBe('https://wa.me/2145550188');
    expect(resolved.website).toBe('https://buildfast.dev');
    expect(resolved.socialItems).toEqual([
      { key: 'linkedin', label: 'LinkedIn', url: 'https://www.linkedin.com/company/buildfast' },
      { key: 'github', label: 'GitHub', url: 'https://github.com/buildfast' },
    ]);
  });
});

