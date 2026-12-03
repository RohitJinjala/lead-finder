import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { useTheme } from '../../src/hooks/useTheme';
import { supabase } from '../../src/lib/supabase';

interface Deal {
  id: string;
  lead_id: string;
  deal_code: string;
  client: string;
  project: string;
  value: number | null;
  currency: string;
  start_date: string | null;
  deadline: string | null;
  payment_status: 'unpaid' | 'partial' | 'paid';
  state: 'live' | 'completed';
  notes: string | null;
  created_at: string;
  completed_at: string | null;
}

export default function DealsScreen() {
  const { colors } = useTheme();
  const [tab, setTab] = useState<'live' | 'completed'>('live');
  const [deals, setDeals] = useState<Deal[]>([]);
  const [loading, setLoading] = useState(false);
  const [paymentFilter, setPaymentFilter] = useState<string>('all');
  const [undoToast, setUndoToast] = useState<string | null>(null);
  const [undoAction, setUndoAction] = useState<(() => Promise<void>) | null>(null);
  const [undoTimer, setUndoTimer] = useState<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    fetchDeals();
  }, [tab]);

  useEffect(() => {
    return () => {
      if (undoTimer) clearTimeout(undoTimer);
    };
  }, [undoTimer]);

  async function fetchDeals() {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('deals')
        .select('*')
        .eq('state', tab)
        .order('created_at', { ascending: false });

      if (error) throw error;
      setDeals((data as Deal[]) ?? []);
    } catch {
      // Offline fallback
    } finally {
      setLoading(false);
    }
  }

  function showToast(msg: string, onUndo?: () => Promise<void>) {
    if (undoTimer) clearTimeout(undoTimer);
    setUndoToast(msg);
    setUndoAction(onUndo ? () => onUndo : null);
    const t = setTimeout(() => {
      setUndoToast(null);
      setUndoAction(null);
    }, 5000);
    setUndoTimer(t);
  }

  function handleMarkComplete(deal: Deal) {
    const isUnpaid = deal.payment_status !== 'paid';

    const buttons: Array<{ text: string; style?: 'cancel' | 'default' | 'destructive'; onPress?: () => void }> = [
      { text: 'Cancel', style: 'cancel' },
    ];

    if (isUnpaid) {
      buttons.push({
        text: 'Complete & Mark Paid',
        onPress: async () => {
          setLoading(true);
          try {
            const { error } = await supabase
              .from('deals')
              .update({
                state: 'completed',
                payment_status: 'paid',
                completed_at: new Date().toISOString(),
              })
              .eq('id', deal.id);

            if (error) throw error;
            await fetchDeals();
            showToast(`Marked ${deal.deal_code} as Completed & Paid`);
          } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Failed to update deal';
            Alert.alert('Error', msg);
          } finally {
            setLoading(false);
          }
        },
      });
    }

    buttons.push({
      text: 'Mark Complete',
      onPress: async () => {
        setLoading(true);
        try {
          const { error } = await supabase
            .from('deals')
            .update({
              state: 'completed',
              completed_at: new Date().toISOString(),
            })
            .eq('id', deal.id);

          if (error) throw error;
          await fetchDeals();
          showToast(`Marked ${deal.deal_code} as Completed`);
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : 'Failed to update deal';
          Alert.alert('Error', msg);
        } finally {
          setLoading(false);
        }
      },
    });

    Alert.alert(
      'Complete Deal',
      `Mark "${deal.deal_code} · ${deal.project}" as Completed?${isUnpaid ? ' (Optional: mark final payment received)' : ''}`,
      buttons
    );
  }

  function handleDeleteDeal(deal: Deal) {
    Alert.alert(
      'Delete Deal',
      `Permanently delete "${deal.deal_code} · ${deal.project}" from ${deal.state === 'live' ? 'Live' : 'Completed'} Deals?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setLoading(true);
            try {
              const { error } = await supabase
                .from('deals')
                .delete()
                .eq('id', deal.id);

              if (error) throw error;
              setDeals((prev) => prev.filter((d) => d.id !== deal.id));
              showToast(`Deleted deal ${deal.deal_code}`, async () => {
                await supabase.from('deals').insert({
                  id: deal.id,
                  lead_id: deal.lead_id,
                  deal_code: deal.deal_code,
                  client: deal.client,
                  project: deal.project,
                  value: deal.value,
                  currency: deal.currency,
                  start_date: deal.start_date,
                  deadline: deal.deadline,
                  payment_status: deal.payment_status,
                  state: deal.state,
                  notes: deal.notes,
                  created_at: deal.created_at,
                  completed_at: deal.completed_at,
                });
                await fetchDeals();
              });
            } catch (err: unknown) {
              const msg = err instanceof Error ? err.message : 'Failed to delete deal';
              Alert.alert('Error', msg);
            } finally {
              setLoading(false);
            }
          },
        },
      ]
    );
  }

  const filteredDeals = deals.filter((d) => {
    if (paymentFilter === 'all') return true;
    return d.payment_status === paymentFilter;
  });

  const totalValue = filteredDeals.reduce((sum, d) => sum + (d.value ?? 0), 0);

  const styles = getStyles(colors);

  return (
    <View style={styles.container} accessibilityLabel="Deals Screen">
      {/* Toast with optional Undo */}
      {undoToast && (
        <View style={styles.undoToast} accessibilityLiveRegion="polite">
          <Text style={styles.undoToastText}>{undoToast}</Text>
          {undoAction && (
            <TouchableOpacity
              onPress={() => {
                if (undoTimer) clearTimeout(undoTimer);
                setUndoToast(null);
                const fn = undoAction;
                setUndoAction(null);
                void fn();
              }}
              accessibilityRole="button"
              accessibilityLabel="Undo delete deal"
            >
              <Text style={styles.undoBtnText}>Undo</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* Segmented Tabs */}
      <View style={styles.tabBarWrap}>
        <View style={styles.tabBar} accessibilityRole="tablist" accessibilityLabel="Deals state tabs">
          <TouchableOpacity
            style={[styles.tab, tab === 'live' && styles.tabActive]}
            onPress={() => setTab('live')}
            accessibilityRole="tab"
            accessibilityLabel="Live Deals Tab"
            accessibilityState={{ selected: tab === 'live' }}
          >
            <Text style={[styles.tabText, tab === 'live' && styles.tabTextActive]}>Live Deals</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tab, tab === 'completed' && styles.tabActive]}
            onPress={() => setTab('completed')}
            accessibilityRole="tab"
            accessibilityLabel="Completed Deals Tab"
            accessibilityState={{ selected: tab === 'completed' }}
          >
            <Text style={[styles.tabText, tab === 'completed' && styles.tabTextActive]}>Completed</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Summary Hero Bar */}
      <View style={styles.summaryBar}>
        <View style={styles.summaryHeroCard}>
          <View>
            <Text style={styles.summaryLabel}>
              {tab === 'live' ? 'Pipeline Value' : 'Closed Revenue'}
            </Text>
            <Text style={styles.summaryVal}>
              ${totalValue.toLocaleString()} ({filteredDeals.length} deals)
            </Text>
          </View>
          <View style={styles.countBadge}>
            <Text style={styles.countBadgeText}>{filteredDeals.length}</Text>
          </View>
        </View>

        {/* Payment Filter Chips */}
        <View style={styles.chipRow}>
          {['all', 'unpaid', 'partial', 'paid'].map((pf) => (
            <TouchableOpacity
              key={pf}
              style={[styles.filterChip, paymentFilter === pf && styles.filterChipActive]}
              onPress={() => setPaymentFilter(pf)}
            >
              <Text
                style={[
                  styles.filterChipText,
                  paymentFilter === pf && styles.filterChipTextActive,
                ]}
              >
                {pf.toUpperCase()}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* Deals List */}
      {loading ? (
        <ActivityIndicator color={colors.primary} style={{ marginTop: 28 }} />
      ) : filteredDeals.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyTitle}>Nothing here yet</Text>
          <Text style={styles.emptyText}>
            {tab === 'live' ? 'No live deals currently.' : 'No completed deals yet.'}
          </Text>
        </View>
      ) : (
        <FlatList
          data={filteredDeals}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <View style={styles.dealCard}>
              <View style={styles.cardHeader}>
                <View style={styles.headerLeftCol}>
                  <Text style={styles.dealCode}>{item.deal_code}</Text>
                  <Text style={styles.projectTitle}>{item.project}</Text>
                  <Text style={styles.clientName}>Client: {item.client}</Text>
                </View>

                <View style={styles.valueCol}>
                  <Text style={styles.dealValue}>
                    {item.value ? `${item.currency} ${item.value.toLocaleString()}` : 'Custom'}
                  </Text>
                  <View
                    style={[
                      styles.paymentBadge,
                      item.payment_status === 'paid' && styles.badgePaid,
                      item.payment_status === 'partial' && styles.badgePartial,
                      item.payment_status === 'unpaid' && styles.badgeUnpaid,
                    ]}
                  >
                    <Text
                      style={[
                        styles.paymentBadgeText,
                        item.payment_status === 'paid' && styles.badgePaidText,
                        item.payment_status === 'partial' && styles.badgePartialText,
                        item.payment_status === 'unpaid' && styles.badgeUnpaidText,
                      ]}
                    >
                      {item.payment_status.toUpperCase()}
                    </Text>
                  </View>
                </View>
              </View>

              {item.notes && <Text style={styles.notesText}>{item.notes}</Text>}

              <View style={styles.cardFooter}>
                <Text style={styles.dateText}>
                  {item.deadline
                    ? `Deadline: ${item.deadline}`
                    : `Started: ${item.start_date || item.created_at.slice(0, 10)}`}
                </Text>

                <View style={styles.footerActions}>
                  {item.state === 'live' && (
                    <TouchableOpacity
                      style={styles.completeBtn}
                      onPress={() => handleMarkComplete(item)}
                      accessibilityRole="button"
                      accessibilityLabel={`Mark deal ${item.deal_code} complete`}
                    >
                      <Text style={styles.completeBtnText}>✓ Complete Deal</Text>
                    </TouchableOpacity>
                  )}

                  <TouchableOpacity
                    style={styles.deleteBtn}
                    onPress={() => handleDeleteDeal(item)}
                    accessibilityRole="button"
                    accessibilityLabel={`Delete deal ${item.deal_code}`}
                  >
                    <Text style={styles.deleteBtnText}>🗑 Delete</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          )}
          contentContainerStyle={styles.list}
        />
      )}
    </View>
  );
}

function getStyles(colors: ReturnType<typeof useTheme>['colors']) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    undoToast: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      backgroundColor: colors.text,
      paddingHorizontal: 14,
      paddingVertical: 11,
      marginHorizontal: 14,
      marginTop: 10,
      borderRadius: 12,
    },
    undoToastText: { color: colors.background, fontWeight: '600', fontSize: 13, flex: 1 },
    undoBtnText: { color: colors.primary, fontWeight: '800', fontSize: 13, marginLeft: 12 },
    tabBarWrap: {
      paddingHorizontal: 14,
      paddingTop: 12,
      paddingBottom: 8,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    tabBar: {
      flexDirection: 'row',
      backgroundColor: colors.muted,
      borderRadius: 12,
      padding: 4,
      gap: 4,
    },
    tab: { flex: 1, paddingVertical: 9, alignItems: 'center', borderRadius: 9 },
    tabActive: {
      backgroundColor: colors.surface,
      shadowColor: '#000',
      shadowOpacity: 0.06,
      shadowRadius: 4,
      shadowOffset: { width: 0, height: 1 },
      elevation: 1,
    },
    tabText: { fontSize: 13.5, fontWeight: '600', color: colors.mutedForeground },
    tabTextActive: { color: colors.primary, fontWeight: '700' },
    summaryBar: {
      padding: 14,
      backgroundColor: colors.background,
      gap: 10,
    },
    summaryHeroCard: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      backgroundColor: colors.surface,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 14,
      shadowColor: '#0F172A',
      shadowOpacity: 0.04,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 2 },
      elevation: 1,
    },
    summaryLabel: { fontSize: 12, color: colors.mutedForeground, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.4 },
    summaryVal: { fontSize: 20, fontWeight: '800', color: colors.text, marginTop: 2 },
    countBadge: {
      backgroundColor: colors.primary + '16',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 99,
    },
    countBadgeText: { fontSize: 13, fontWeight: '800', color: colors.primary },
    chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    filterChip: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 99,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
    },
    filterChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    filterChipText: { fontSize: 11, fontWeight: '700', color: colors.textSecondary },
    filterChipTextActive: { color: '#ffffff' },
    list: { paddingHorizontal: 14, paddingBottom: 24, gap: 12 },
    emptyContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 6 },
    emptyTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
    emptyText: { color: colors.mutedForeground, fontSize: 14 },
    dealCard: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 16,
      gap: 10,
      overflow: 'hidden',
      shadowColor: '#0F172A',
      shadowOpacity: 0.05,
      shadowRadius: 10,
      shadowOffset: { width: 0, height: 3 },
      elevation: 2,
    },
    cardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 },
    headerLeftCol: { flex: 1, flexShrink: 1 },
    dealCode: { fontSize: 12, fontWeight: '800', color: colors.primary, letterSpacing: 0.4 },
    projectTitle: { fontSize: 16, fontWeight: '700', color: colors.text, marginTop: 3, flexShrink: 1 },
    clientName: { fontSize: 12.5, color: colors.mutedForeground, marginTop: 3, flexShrink: 1 },
    valueCol: { alignItems: 'flex-end', gap: 5, flexShrink: 0 },
    dealValue: { fontSize: 16, fontWeight: '800', color: colors.text },
    paymentBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 99 },
    badgePaid: { backgroundColor: '#dcfce7' },
    badgePaidText: { color: '#15803d' },
    badgePartial: { backgroundColor: '#fef3c7' },
    badgePartialText: { color: '#b45309' },
    badgeUnpaid: { backgroundColor: '#fee2e2' },
    badgeUnpaidText: { color: '#b91c1c' },
    paymentBadgeText: { fontSize: 10, fontWeight: '800' },
    notesText: {
      fontSize: 12.5,
      color: colors.textSecondary,
      backgroundColor: colors.muted,
      padding: 10,
      borderRadius: 10,
      fontStyle: 'italic',
      flexShrink: 1,
    },
    cardFooter: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 8,
      borderTopWidth: 1,
      borderTopColor: colors.border,
      paddingTop: 10,
    },
    dateText: { fontSize: 12, color: colors.mutedForeground, flex: 1, flexShrink: 1 },
    footerActions: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    completeBtn: {
      backgroundColor: colors.primary,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderRadius: 9,
    },
    completeBtnText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
    deleteBtn: {
      backgroundColor: colors.error + '16',
      paddingHorizontal: 11,
      paddingVertical: 7,
      borderRadius: 9,
    },
    deleteBtnText: { color: colors.error, fontSize: 12, fontWeight: '700' },
  });
}
