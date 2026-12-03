import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
  ActivityIndicator,
  Platform,
  Share,
} from 'react-native';
import { useRouter } from 'expo-router';
import { toKolkataDateStr } from '@lead-finder/shared';
import { useTheme } from '../../src/hooks/useTheme';
import { useToast } from '../../src/hooks/useToast';
import { supabase } from '../../src/lib/supabase';
import type { Lead } from '../../src/types/lead';
import { navigateBackSafely } from '../../src/utils/navigation';

export type ExportDatePreset = 'all' | 'today' | 'yesterday' | '7d' | '30d' | 'custom';

export interface ExportDateBounds {
  startIso: string | null;
  endIso: string | null;
  slug: string;
  label: string;
  error?: string;
}

interface DealRow {
  id: string;
  lead_id: string;
  deal_code: string;
  client: string;
  project: string;
  value: number | null;
  currency: string;
  start_date: string | null;
  deadline: string | null;
  payment_status: string;
  state: string;
  notes: string | null;
  created_at: string;
  completed_at: string | null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Computes ISO start/end boundaries (Asia/Kolkata day boundaries) for CSV exports.
 */
export function getExportDateRange(
  preset: ExportDatePreset,
  customStart = '',
  customEnd = '',
  now: Date = new Date()
): ExportDateBounds {
  if (preset === 'all') {
    return { startIso: null, endIso: null, slug: 'all', label: 'All Time' };
  }

  const todayStr = toKolkataDateStr(now);

  if (preset === 'today') {
    return {
      startIso: new Date(`${todayStr}T00:00:00+05:30`).toISOString(),
      endIso: new Date(`${todayStr}T23:59:59.999+05:30`).toISOString(),
      slug: `today_${todayStr}`,
      label: `Today (${todayStr})`,
    };
  }

  if (preset === 'yesterday') {
    const yDate = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const yStr = toKolkataDateStr(yDate);
    return {
      startIso: new Date(`${yStr}T00:00:00+05:30`).toISOString(),
      endIso: new Date(`${yStr}T23:59:59.999+05:30`).toISOString(),
      slug: `yesterday_${yStr}`,
      label: `Yesterday (${yStr})`,
    };
  }

  if (preset === '7d' || preset === '30d') {
    const days = preset === '7d' ? 7 : 30;
    const startDate = new Date(now.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
    const startStr = toKolkataDateStr(startDate);
    return {
      startIso: new Date(`${startStr}T00:00:00+05:30`).toISOString(),
      endIso: new Date(`${todayStr}T23:59:59.999+05:30`).toISOString(),
      slug: `last_${days}d_${todayStr}`,
      label: `Last ${days} Days`,
    };
  }

  const from = customStart.trim();
  const to = (customEnd.trim() || from);
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) {
    return {
      startIso: null,
      endIso: null,
      slug: 'custom',
      label: 'Custom Range',
      error: 'Please enter dates in YYYY-MM-DD format.',
    };
  }

  const startMs = new Date(`${from}T00:00:00+05:30`).getTime();
  const endMs = new Date(`${to}T23:59:59.999+05:30`).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs) {
    return {
      startIso: null,
      endIso: null,
      slug: 'custom',
      label: 'Custom Range',
      error: 'Start date must be on or before end date.',
    };
  }

  return {
    startIso: new Date(startMs).toISOString(),
    endIso: new Date(endMs).toISOString(),
    slug: `${from}_to_${to}`,
    label: `${from} to ${to}`,
  };
}

export function filterRowsByIsoRange<T extends Record<string, unknown>>(
  rows: T[],
  field: keyof T,
  startIso: string | null,
  endIso: string | null
): T[] {
  if (!startIso || !endIso) return rows;
  const startMs = new Date(startIso).getTime();
  const endMs = new Date(endIso).getTime();
  return rows.filter((row) => {
    const raw = row[field];
    if (typeof raw !== 'string') return false;
    const ms = new Date(raw).getTime();
    return Number.isFinite(ms) && ms >= startMs && ms <= endMs;
  });
}

function escapeCsvField(val: unknown): string {
  if (val === null || val === undefined) return '""';
  const str = Array.isArray(val) ? val.join(';') : String(val);
  return `"${str.replace(/"/g, '""')}"`;
}

export function leadsToCsv(leads: Lead[]): string {
  const headers = [
    'lead_code',
    'module',
    'source',
    'source_url',
    'title',
    'status',
    'score',
    'reason',
    'tags',
    'service_match',
    'budget_amount',
    'currency',
    'country',
    'business_name',
    'niche',
    'city',
    'phone',
    'found_at',
    'contacted_at',
    'follow_up_at',
    'contact_email',
    'website',
    'social_links',
  ];

  const rows = leads.map((l) => [
    escapeCsvField(l.lead_code),
    escapeCsvField(l.module),
    escapeCsvField(l.source),
    escapeCsvField(l.source_url),
    escapeCsvField(l.title),
    escapeCsvField(l.status),
    escapeCsvField(l.score),
    escapeCsvField(l.reason),
    escapeCsvField(l.tags),
    escapeCsvField(l.service_match),
    escapeCsvField(l.budget_amount),
    escapeCsvField(l.currency),
    escapeCsvField(l.country),
    escapeCsvField(l.business_name),
    escapeCsvField(l.niche),
    escapeCsvField(l.city),
    escapeCsvField(l.phone),
    escapeCsvField(l.found_at),
    escapeCsvField(l.contacted_at),
    escapeCsvField(l.follow_up_at),
    escapeCsvField(l.social_links?.email ?? null),
    escapeCsvField(l.social_links?.website ?? null),
    escapeCsvField(l.social_links ? JSON.stringify(l.social_links) : null),
  ]);

  return [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
}

export function dealsToCsv(deals: DealRow[]): string {
  const headers = [
    'deal_code',
    'client',
    'project',
    'value',
    'currency',
    'payment_status',
    'state',
    'start_date',
    'deadline',
    'created_at',
    'completed_at',
    'notes',
  ];

  const rows = deals.map((d) => [
    escapeCsvField(d.deal_code),
    escapeCsvField(d.client),
    escapeCsvField(d.project),
    escapeCsvField(d.value),
    escapeCsvField(d.currency),
    escapeCsvField(d.payment_status),
    escapeCsvField(d.state),
    escapeCsvField(d.start_date),
    escapeCsvField(d.deadline),
    escapeCsvField(d.created_at),
    escapeCsvField(d.completed_at),
    escapeCsvField(d.notes),
  ]);

  return [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
}

export default function DataScreen() {
  const { colors } = useTheme();
  const { showToast } = useToast();
  const router = useRouter();
  const [exportPreset, setExportPreset] = useState<ExportDatePreset>('all');
  const [customStart, setCustomStart] = useState(() => toKolkataDateStr(new Date()));
  const [customEnd, setCustomEnd] = useState(() => toKolkataDateStr(new Date()));
  const [exportingType, setExportingType] = useState<'leads' | 'deals' | null>(null);
  const [cleaning, setCleaning] = useState(false);

  const exporting = exportingType !== null;

  const styles = getStyles(colors);

  const presetOptions: Array<{ key: ExportDatePreset; label: string }> = [
    { key: 'today', label: 'Today' },
    { key: 'yesterday', label: 'Yesterday' },
    { key: '7d', label: 'Last 7 Days' },
    { key: '30d', label: 'Last 30 Days' },
    { key: 'all', label: 'All Time' },
    { key: 'custom', label: 'Custom' },
  ];

  async function handleExportLeads() {
    const bounds = getExportDateRange(exportPreset, customStart, customEnd);
    if (bounds.error) {
      showToast({ message: bounds.error, type: 'error' });
      return;
    }

    setExportingType('leads');
    try {
      const baseQuery = supabase.from('leads').select('*');
      const filteredQuery =
        bounds.startIso &&
        bounds.endIso &&
        typeof (baseQuery as unknown as { gte?: unknown }).gte === 'function'
          ? (baseQuery as unknown as {
              gte: (col: string, val: string) => {
                lte: (col: string, val: string) => typeof baseQuery;
              };
            })
              .gte('found_at', bounds.startIso)
              .lte('found_at', bounds.endIso)
          : baseQuery;

      const { data, error } = await filteredQuery.order('found_at', { ascending: false });
      if (error) throw error;

      const allLeads = (data as Lead[]) ?? [];
      const leads = filterRowsByIsoRange(
        allLeads as unknown as Array<Record<string, unknown>>,
        'found_at',
        bounds.startIso,
        bounds.endIso
      ) as unknown as Lead[];

      const csv = leadsToCsv(leads);
      const filename = `leads_${bounds.slug}.csv`;

      await deliverCsv(csv, filename, `Exported ${leads.length} leads (${bounds.label}).`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Export failed';
      showToast({ message: msg, type: 'error' });
    } finally {
      setExportingType(null);
    }
  }

  async function handleExportDeals() {
    const bounds = getExportDateRange(exportPreset, customStart, customEnd);
    if (bounds.error) {
      showToast({ message: bounds.error, type: 'error' });
      return;
    }

    setExportingType('deals');
    try {
      const baseQuery = supabase.from('deals').select('*');
      const filteredQuery =
        bounds.startIso &&
        bounds.endIso &&
        typeof (baseQuery as unknown as { gte?: unknown }).gte === 'function'
          ? (baseQuery as unknown as {
              gte: (col: string, val: string) => {
                lte: (col: string, val: string) => typeof baseQuery;
              };
            })
              .gte('created_at', bounds.startIso)
              .lte('created_at', bounds.endIso)
          : baseQuery;

      const { data, error } = await filteredQuery.order('created_at', { ascending: false });
      if (error) throw error;

      const allDeals = (data as DealRow[]) ?? [];
      const deals = filterRowsByIsoRange(
        allDeals as unknown as Array<Record<string, unknown>>,
        'created_at',
        bounds.startIso,
        bounds.endIso
      ) as unknown as DealRow[];

      const csv = dealsToCsv(deals);
      const filename = `deals_${bounds.slug}.csv`;

      await deliverCsv(csv, filename, `Exported ${deals.length} deals (${bounds.label}).`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Export failed';
      showToast({ message: msg, type: 'error' });
    } finally {
      setExportingType(null);
    }
  }

  async function deliverCsv(csv: string, filename: string, successMsg: string) {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', filename);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      showToast({ message: successMsg, type: 'success' });
    } else {
      await Share.share({
        title: filename,
        message: csv,
      });
      showToast({ message: successMsg, type: 'success' });
    }
  }

  async function handlePurgeTrash() {
    Alert.alert(
      'Purge Trash',
      'Permanently delete leads in Trash older than 30 days? This action cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Purge Old Trash',
          style: 'destructive',
          onPress: async () => {
            setCleaning(true);
            try {
              const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
              const { error } = await supabase
                .from('leads')
                .delete()
                .not('deleted_at', 'is', null)
                .lte('deleted_at', thirtyDaysAgo);

              if (error) throw error;
              showToast({ message: 'Trash older than 30 days purged', type: 'success' });
            } catch (err: unknown) {
              const msg = err instanceof Error ? err.message : 'Failed to purge trash';
              showToast({ message: msg, type: 'error' });
            } finally {
              setCleaning(false);
            }
          },
        },
      ]
    );
  }

  async function handleArchiveOldRejected() {
    Alert.alert(
      'Archive Old Rejected Leads',
      'Archive rejected leads older than 30 days? They will be hidden from default views.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Archive',
          onPress: async () => {
            setCleaning(true);
            try {
              const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
              const { error } = await supabase
                .from('leads')
                .update({ archived_at: new Date().toISOString() })
                .eq('status', 'rejected')
                .is('archived_at', null)
                .lte('found_at', thirtyDaysAgo);

              if (error) throw error;
              showToast({ message: 'Rejected leads older than 30 days archived', type: 'success' });
            } catch (err: unknown) {
              const msg = err instanceof Error ? err.message : 'Failed to archive leads';
              showToast({ message: msg, type: 'error' });
            } finally {
              setCleaning(false);
            }
          },
        },
      ]
    );
  }

  const activeRange = getExportDateRange(exportPreset, customStart, customEnd);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigateBackSafely(router)}
          style={styles.backButton}
          accessibilityRole="button"
          accessibilityLabel="Back to settings"
        >
          <Text style={styles.backButtonText}>← Back</Text>
        </TouchableOpacity>
        <Text style={styles.title}>Data & Retention</Text>
        <Text style={styles.subtitle}>
          Export date-filtered leads and deals, review retention policies, or run cleanup.
        </Text>
      </View>

      {/* Export Section */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Data Export (CSV)</Text>
        <Text style={styles.sectionDescription}>
          Choose a date window (Today, Yesterday, Last 7/30 Days, Custom Range, or All Time) and export your leads or deals.
        </Text>

        {/* Date Preset Selector */}
        <View style={styles.presetRow} accessibilityLabel="Export date range selector">
          {presetOptions.map((opt) => (
            <TouchableOpacity
              key={opt.key}
              style={[styles.presetChip, exportPreset === opt.key && styles.presetChipActive]}
              onPress={() => setExportPreset(opt.key)}
              accessibilityRole="button"
              accessibilityLabel={`Export range ${opt.label}`}
              accessibilityState={{ selected: exportPreset === opt.key }}
            >
              <Text
                style={[
                  styles.presetChipText,
                  exportPreset === opt.key && styles.presetChipTextActive,
                ]}
              >
                {opt.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {exportPreset === 'custom' && (
          <View style={styles.customDateRow}>
            <View style={styles.customDateCol}>
              <Text style={styles.inputLabel}>From (YYYY-MM-DD)</Text>
              <TextInput
                style={styles.dateInput}
                value={customStart}
                onChangeText={setCustomStart}
                placeholder="2026-12-01"
                placeholderTextColor={colors.mutedForeground}
                accessibilityLabel="Export start date"
              />
            </View>
            <View style={styles.customDateCol}>
              <Text style={styles.inputLabel}>To (YYYY-MM-DD)</Text>
              <TextInput
                style={styles.dateInput}
                value={customEnd}
                onChangeText={setCustomEnd}
                placeholder="2026-12-03"
                placeholderTextColor={colors.mutedForeground}
                accessibilityLabel="Export end date"
              />
            </View>
          </View>
        )}

        <View style={styles.rangeBanner}>
          <Text style={styles.rangeBannerText}>
            Selected Window: {activeRange.label}
          </Text>
        </View>

        <View style={styles.buttonRow}>
          <TouchableOpacity
            style={[styles.primaryButton, exporting && styles.buttonDisabled]}
            onPress={handleExportLeads}
            disabled={exporting}
            accessibilityRole="button"
            accessibilityLabel="Export all leads to CSV"
          >
            {exporting ? (
              <ActivityIndicator color="#fff" size="small" />
            ) : (
              <Text style={styles.buttonText}>
                📥 Export Leads ({exportPreset === 'all' ? 'All' : activeRange.label.split(' ')[0]})
              </Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.secondaryButton, exporting && styles.buttonDisabled]}
            onPress={handleExportDeals}
            disabled={exporting}
            accessibilityRole="button"
            accessibilityLabel="Export all deals to CSV"
          >
            {exportingType === 'deals' ? (
              <ActivityIndicator color={colors.text} size="small" />
            ) : (
              <Text style={styles.secondaryButtonText}>
                📊 Export Deals ({exportPreset === 'all' ? 'All' : activeRange.label.split(' ')[0]})
              </Text>
            )}
          </TouchableOpacity>
        </View>
      </View>

      {/* Retention Policy Section */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Data Retention & Safety</Text>
        <Text style={styles.sectionDescription}>
          The system maintains database cleanliness and protects your storage limits through automated policies:
        </Text>

        <View style={styles.policyCard}>
          <Text style={styles.policyTitle}>🗑️ Trash Lifecycle (30 Days)</Text>
          <Text style={styles.policyBody}>
            When a lead is deleted, it is soft-deleted to Trash. It remains fully restorable for 30 days. After 30 days, it is purged permanently during daily cleanup.
          </Text>
        </View>

        <View style={styles.policyCard}>
          <Text style={styles.policyTitle}>📁 Rejected Leads Archive (30 Days)</Text>
          <Text style={styles.policyBody}>
            Rejected leads older than 30 days are automatically archived. They are excluded from regular searches and tabs, but preserved for model scoring calibration.
          </Text>
        </View>

        <View style={styles.policyCard}>
          <Text style={styles.policyTitle}>✂️ Text Ingestion Guard (4,000 chars)</Text>
          <Text style={styles.policyBody}>
            Raw post and feed content is strictly trimmed to 4,000 characters before saving. Prompts and models never parse excess payload.
          </Text>
        </View>
      </View>

      {/* Maintenance Cleanup Section */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Manual Maintenance</Text>
        <Text style={styles.sectionDescription}>
          These operations normally run once daily via the collector, but you can trigger them manually if needed:
        </Text>

        <View style={styles.maintenanceRow}>
          <TouchableOpacity
            style={[styles.dangerButton, cleaning && styles.buttonDisabled]}
            onPress={handlePurgeTrash}
            disabled={cleaning}
            accessibilityRole="button"
            accessibilityLabel="Purge trash older than 30 days"
          >
            <Text style={styles.dangerButtonText}>Purge Trash (&gt;30d)</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.outlineButton, cleaning && styles.buttonDisabled]}
            onPress={handleArchiveOldRejected}
            disabled={cleaning}
            accessibilityRole="button"
            accessibilityLabel="Archive rejected leads older than 30 days"
          >
            <Text style={styles.outlineButtonText}>Archive Old Rejected (&gt;30d)</Text>
          </TouchableOpacity>
        </View>
      </View>
    </ScrollView>
  );
}

function getStyles(colors: ReturnType<typeof useTheme>['colors']) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: 16, paddingBottom: 40 },
    header: { marginBottom: 20 },
    backButton: { alignSelf: 'flex-start', paddingVertical: 7, paddingHorizontal: 12, borderRadius: 10, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, marginBottom: 12 },
    backButtonText: { color: colors.text, fontSize: 13, fontWeight: '700' },
    title: { fontSize: 24, fontWeight: '800', color: colors.text, marginBottom: 4, letterSpacing: -0.3 },
    subtitle: { fontSize: 13.5, color: colors.mutedForeground, lineHeight: 19 },
    section: {
      backgroundColor: colors.surface,
      padding: 16,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      marginBottom: 16,
      shadowColor: '#0F172A',
      shadowOpacity: 0.04,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 2 },
      elevation: 1,
    },
    sectionTitle: { fontSize: 16, fontWeight: '800', color: colors.text, marginBottom: 6 },
    sectionDescription: { fontSize: 13, color: colors.textSecondary, marginBottom: 14, lineHeight: 19 },
    presetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
    presetChip: {
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 99,
      backgroundColor: colors.muted,
      borderWidth: 1,
      borderColor: colors.border,
    },
    presetChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    presetChipText: { fontSize: 12, fontWeight: '700', color: colors.textSecondary },
    presetChipTextActive: { color: '#ffffff' },
    customDateRow: { flexDirection: 'row', gap: 10, marginBottom: 12 },
    customDateCol: { flex: 1, gap: 4 },
    inputLabel: { fontSize: 11.5, fontWeight: '700', color: colors.mutedForeground },
    dateInput: {
      backgroundColor: colors.background,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 8,
      fontSize: 13,
      color: colors.text,
    },
    rangeBanner: {
      backgroundColor: colors.primary + '12',
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
      marginBottom: 12,
    },
    rangeBannerText: { fontSize: 12, fontWeight: '700', color: colors.primary },
    buttonRow: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
    primaryButton: { backgroundColor: colors.primary, paddingHorizontal: 16, paddingVertical: 11, borderRadius: 10, alignItems: 'center' },
    buttonText: { color: colors.primaryForeground, fontSize: 13.5, fontWeight: '700' },
    secondaryButton: { backgroundColor: colors.muted, borderWidth: 1, borderColor: colors.border, paddingHorizontal: 16, paddingVertical: 11, borderRadius: 10, alignItems: 'center' },
    secondaryButtonText: { color: colors.text, fontSize: 13.5, fontWeight: '700' },
    buttonDisabled: { opacity: 0.6 },
    statusText: { fontSize: 13, color: colors.primary, marginTop: 10, fontWeight: '600' },
    policyCard: { backgroundColor: colors.background, padding: 12, borderRadius: 12, marginBottom: 10, borderWidth: 1, borderColor: colors.border },
    policyTitle: { fontSize: 14, fontWeight: '700', color: colors.text, marginBottom: 4 },
    policyBody: { fontSize: 12.5, color: colors.textSecondary, lineHeight: 18 },
    maintenanceRow: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
    dangerButton: { backgroundColor: colors.error + '16', borderWidth: 1, borderColor: colors.error, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 10 },
    dangerButtonText: { color: colors.error, fontSize: 13, fontWeight: '700' },
    outlineButton: { backgroundColor: colors.muted, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 10 },
    outlineButtonText: { color: colors.text, fontSize: 13, fontWeight: '700' },
  });
}
