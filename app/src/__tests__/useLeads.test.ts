import React from 'react';
import { render, waitFor, act } from '@testing-library/react-native';
import { useLeads } from '../hooks/useLeads';
import { supabase } from '../lib/supabase';

const mockRange = jest.fn();

jest.mock('../lib/supabase', () => {
  const chain = {
    select: jest.fn().mockReturnThis(),
    order: jest.fn().mockReturnThis(),
    not: jest.fn().mockReturnThis(),
    is: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    gte: jest.fn().mockReturnThis(),
    lte: jest.fn().mockReturnThis(),
    or: jest.fn().mockReturnThis(),
    range: (...args: unknown[]) => mockRange(...args),
  };

  return {
    supabase: {
      from: jest.fn(() => chain),
    },
  };
});

function makePage(startIdx: number, count: number) {
  return Array.from({ length: count }, (_, idx) => ({
    id: `lead-${startIdx + idx}`,
    lead_code: `03-12-WEB-${String(startIdx + idx).padStart(4, '0')}`,
    module: 'web',
    source: 'reddit',
    source_url: `https://reddit.com/r/forhire/${startIdx + idx}`,
    dedupe_key: `key-${startIdx + idx}`,
    title: `Lead ${startIdx + idx}`,
    body: 'Body',
    found_at: '2026-12-03T10:00:00Z',
    posted_at: null,
    status: 'new',
    reject_reason: null,
    scored: true,
    score: 80,
    reason: null,
    tags: [],
    service_match: null,
    tech_stack: [],
    budget_signal: null,
    budget_amount: null,
    currency: null,
    country: null,
    timezone: null,
    red_flags: [],
    draft_line: null,
    scored_by: null,
    scored_provider: null,
    is_fallback: false,
    prompt_version: null,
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
  }));
}

describe('useLeads server-side pagination', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('loads 20 leads on initial fetch and appends next 20 on loadMore', async () => {
    mockRange
      .mockResolvedValueOnce({ data: makePage(1, 20), error: null })
      .mockResolvedValueOnce({ data: makePage(21, 5), error: null });

    const hookRef: { current: ReturnType<typeof useLeads> | null } = { current: null };
    function Harness() {
      hookRef.current = useLeads();
      return null;
    }

    render(React.createElement(Harness));

    await waitFor(() => {
      expect(hookRef.current?.loading).toBe(false);
    });

    expect(supabase.from).toHaveBeenCalledWith('leads');
    expect(mockRange).toHaveBeenCalledWith(0, 19);
    expect(hookRef.current?.leads).toHaveLength(20);
    expect(hookRef.current?.hasMore).toBe(true);

    await act(async () => {
      await hookRef.current?.loadMore();
    });

    expect(mockRange).toHaveBeenCalledWith(20, 39);
    expect(hookRef.current?.leads).toHaveLength(25);
    expect(hookRef.current?.hasMore).toBe(false);
  });

  it('removes and updates leads in place without resetting pagination', async () => {
    mockRange.mockResolvedValueOnce({ data: makePage(1, 20), error: null });

    const hookRef: { current: ReturnType<typeof useLeads> | null } = { current: null };
    function Harness() {
      hookRef.current = useLeads();
      return null;
    }

    render(React.createElement(Harness));

    await waitFor(() => {
      expect(hookRef.current?.loading).toBe(false);
    });

    act(() => {
      hookRef.current?.updateLead('lead-7', { notes: 'Updated note' });
    });
    expect(hookRef.current?.leads[6]?.notes).toBe('Updated note');

    act(() => {
      hookRef.current?.removeLeads(['lead-7']);
    });
    expect(hookRef.current?.leads).toHaveLength(19);
    expect(hookRef.current?.leads.find((l) => l.id === 'lead-7')).toBeUndefined();
    expect(mockRange).toHaveBeenCalledTimes(1);
  });
});
