import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '../lib/supabase';
import type { Lead, LeadModule, LeadStatus } from '../types/lead';

export const LEADS_PAGE_SIZE = 20;

export interface LeadFilters {
  module?: LeadModule | 'both' | undefined;
  tab?: 'all' | 'acceptable' | 'rejected' | 'trash' | undefined;
  status?: LeadStatus[] | undefined;
  scoreMin?: number | undefined;
  scoreMax?: number | undefined;
  source?: string | undefined;
  country?: string | undefined;
  tags?: string[] | undefined;
  unscored?: boolean | undefined;
  search?: string | undefined;
  dateFrom?: string | undefined;
  dateTo?: string | undefined;
}

export function useLeads(filters: LeadFilters = {}) {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const offsetRef = useRef(0);
  const inFlightRef = useRef(false);

  const buildQuery = useCallback(
    (from: number, to: number) => {
      let query = supabase
        .from('leads')
        .select('*')
        .order('found_at', { ascending: false });

      if (filters.tab === 'trash') {
        query = query.not('deleted_at', 'is', null);
      } else {
        query = query.is('deleted_at', null).is('archived_at', null);
      }

      if (filters.tab === 'acceptable') {
        query = query.eq('status', 'acceptable');
      } else if (filters.tab === 'rejected') {
        query = query.eq('status', 'rejected');
      }

      if (filters.module && filters.module !== 'both') {
        query = query.eq('module', filters.module);
      }

      if (filters.scoreMin !== undefined) {
        query = query.gte('score', filters.scoreMin);
      }
      if (filters.scoreMax !== undefined) {
        query = query.lte('score', filters.scoreMax);
      }

      if (filters.country) {
        query = query.eq('country', filters.country);
      }

      if (filters.unscored) {
        query = query.eq('scored', false);
      }

      if (filters.search) {
        const s = filters.search.trim();
        if (/^\d{2}-\d{2}-(WEB|MAP)-\d{4}$/i.test(s)) {
          query = query.eq('lead_code', s.toUpperCase());
        } else {
          query = query.or(`lead_code.ilike.%${s}%,title.ilike.%${s}%,body.ilike.%${s}%`);
        }
      }

      if (filters.dateFrom) {
        query = query.gte('found_at', filters.dateFrom);
      }
      if (filters.dateTo) {
        query = query.lte('found_at', filters.dateTo);
      }

      if (typeof (query as unknown as { range?: unknown }).range === 'function') {
        return (query as unknown as {
          range: (start: number, end: number) => Promise<{ data: Lead[] | null; error: { message: string } | null }>;
        }).range(from, to);
      }

      return query.limit(to - from + 1);
    },
    [
      filters.module,
      filters.tab,
      filters.scoreMin,
      filters.scoreMax,
      filters.country,
      filters.unscored,
      filters.search,
      filters.dateFrom,
      filters.dateTo,
    ]
  );

  const fetchLeads = useCallback(async () => {
    setLoading(true);
    setError(null);
    inFlightRef.current = true;
    offsetRef.current = 0;

    try {
      const { data, error: dbError } = await buildQuery(0, LEADS_PAGE_SIZE - 1);
      if (dbError) throw new Error(dbError.message);

      const rows = (data ?? []) as Lead[];
      setLeads(rows);
      offsetRef.current = rows.length;
      setHasMore(rows.length === LEADS_PAGE_SIZE);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load leads');
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }, [buildQuery]);

  const loadMore = useCallback(async () => {
    if (inFlightRef.current || loadingMore || !hasMore) return;
    inFlightRef.current = true;
    setLoadingMore(true);

    try {
      const from = offsetRef.current;
      const to = from + LEADS_PAGE_SIZE - 1;
      const { data, error: dbError } = await buildQuery(from, to);
      if (dbError) throw new Error(dbError.message);

      const nextRows = (data ?? []) as Lead[];
      setLeads((prev) => {
        const seen = new Set(prev.map((l) => l.id));
        const merged = [...prev];
        for (const row of nextRows) {
          if (!seen.has(row.id)) {
            seen.add(row.id);
            merged.push(row);
          }
        }
        return merged;
      });
      offsetRef.current = from + nextRows.length;
      setHasMore(nextRows.length === LEADS_PAGE_SIZE);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load more leads');
    } finally {
      inFlightRef.current = false;
      setLoadingMore(false);
    }
  }, [buildQuery, hasMore, loadingMore]);

  const silentRefresh = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const targetEnd = Math.max(LEADS_PAGE_SIZE - 1, offsetRef.current - 1);
      const { data, error: dbError } = await buildQuery(0, targetEnd);
      if (dbError) throw new Error(dbError.message);

      const rows = (data ?? []) as Lead[];
      setLeads(rows);
      offsetRef.current = rows.length;
      setHasMore(rows.length > targetEnd);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to refresh leads');
    } finally {
      inFlightRef.current = false;
    }
  }, [buildQuery]);

  const removeLeads = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    setLeads((prev) => {
      const next = prev.filter((item) => !idSet.has(item.id));
      offsetRef.current = next.length;
      return next;
    });
  }, []);

  const updateLead = useCallback((id: string, patch: Partial<Lead>) => {
    setLeads((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, []);

  useEffect(() => {
    void fetchLeads();
  }, [fetchLeads]);

  return {
    leads,
    loading,
    loadingMore,
    hasMore,
    error,
    refetch: fetchLeads,
    silentRefresh,
    loadMore,
    removeLeads,
    updateLead,
  };
}
