import { View, Text, StyleSheet, FlatList, TouchableOpacity, TextInput, Alert, ActivityIndicator } from 'react-native';
import { useState, useCallback } from 'react';
import { useRouter } from 'expo-router';
import { useTheme } from '../../src/hooks/useTheme';
import { useToast } from '../../src/hooks/useToast';
import { useLeads, type LeadFilters } from '../../src/hooks/useLeads';
import { LeadCard } from '../../src/components/LeadCard';
import { LeadDetailModal } from '../../src/components/LeadDetailModal';
import { PlatformsFinderModal } from '../../src/components/PlatformsFinderModal';
import { triggerCollectorNow } from '../../src/utils/triggerCollector';
import type { Lead, LeadModule } from '../../src/types/lead';
import { supabase } from '../../src/lib/supabase';

type Tab = 'all' | 'acceptable' | 'rejected' | 'trash';
type ModuleFilter = LeadModule | 'both';

export default function LeadsScreen() {
  const { colors } = useTheme();
  const { showToast } = useToast();
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<Tab>('all');
  const [moduleFilter, setModuleFilter] = useState<ModuleFilter>('both');
  const [search, setSearch] = useState('');
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [activeLead, setActiveLead] = useState<Lead | null>(null);
  const [platformsModalOpen, setPlatformsModalOpen] = useState(false);
  const [collectingNow, setCollectingNow] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);

  const filters: LeadFilters = {
    tab: activeTab,
    module: moduleFilter,
    search: search.trim() || undefined,
  };

  const {
    leads,
    loading,
    loadingMore,
    hasMore,
    error,
    refetch,
    silentRefresh,
    loadMore,
    removeLeads,
    updateLead,
  } = useLeads(filters);

  const handleLeadMutation = useCallback(
    (id: string, patch: Partial<Lead>) => {
      const deleting = patch.deleted_at !== undefined && patch.deleted_at !== null;
      const restoring = patch.deleted_at === null;

      let stillVisible = true;
      if (activeTab === 'trash') {
        stillVisible = !restoring;
      } else if (deleting) {
        stillVisible = false;
      } else if (activeTab === 'acceptable' && patch.status !== undefined) {
        stillVisible = patch.status === 'acceptable';
      } else if (activeTab === 'rejected' && patch.status !== undefined) {
        stillVisible = patch.status === 'rejected';
      }

      if (!stillVisible) {
        removeLeads([id]);
        setActiveLead((prev) => (prev?.id === id ? null : prev));
      } else {
        updateLead(id, patch);
        setActiveLead((prev) => (prev && prev.id === id ? { ...prev, ...patch } : prev));
      }
    },
    [activeTab, removeLeads, updateLead]
  );

  const styles = getStyles(colors);

  const tabs: Array<{ key: Tab; label: string }> = [
    { key: 'all', label: 'All' },
    { key: 'acceptable', label: 'Acceptable' },
    { key: 'rejected', label: 'Rejected' },
    { key: 'trash', label: 'Trash' },
  ];

  const modules: Array<{ key: ModuleFilter; label: string }> = [
    { key: 'both', label: 'Both' },
    { key: 'web', label: 'Web' },
    { key: 'maps', label: 'Maps' },
  ];

  function toggleSelectMode() {
    setSelectMode(!selectMode);
    setSelectedIds(new Set());
  }

  function toggleLeadSelection(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function selectAll() {
    setSelectedIds(new Set(leads.map((l) => l.id)));
  }

  function deselectAll() {
    setSelectedIds(new Set());
  }

  async function handleRunCollectorNow() {
    if (collectingNow) return;
    setCollectingNow(true);
    try {
      const res = await triggerCollectorNow();
      if (res.ok) {
        showToast({ message: res.message, type: 'success', durationMs: 4500 });
      } else if (res.missingPat) {
        Alert.alert('Setup Required', res.message, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Open Secrets', onPress: () => router.push('/settings/secrets') },
        ]);
      } else {
        showToast({ message: res.message, type: 'error', durationMs: 4500 });
      }
    } finally {
      setCollectingNow(false);
    }
  }

  function showToastWithUndo(msg: string, undoFn: () => Promise<void>) {
    showToast({
      message: msg,
      type: 'success',
      durationMs: 5000,
      actionLabel: 'Undo',
      onAction: () => {
        void undoFn();
      },
    });
  }

  function handleBulkReject() {
    const targetLeads = leads.filter((l) => selectedIds.has(l.id));
    if (targetLeads.length === 0) return;

    const listText = targetLeads
      .map((l) => `• ${l.lead_code} · ${l.title.slice(0, 45)}`)
      .join('\n');

    Alert.alert(
      `Reject ${targetLeads.length} leads?`,
      `Are you sure you want to reject the following ${targetLeads.length} leads?\n\n${listText}`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reject',
          style: 'destructive',
          onPress: async () => {
            setBulkBusy(true);
            try {
              const previousStatuses = new Map(targetLeads.map((l) => [l.id, l.status]));
              const targetIdsArray = Array.from(selectedIds);

              await supabase
                .from('leads')
                .update({ status: 'rejected' })
                .in('id', targetIdsArray);

              setSelectedIds(new Set());
              setSelectMode(false);
              if (activeTab === 'all') {
                for (const id of targetIdsArray) {
                  updateLead(id, { status: 'rejected' });
                }
              } else {
                removeLeads(targetIdsArray);
              }

              showToastWithUndo(`Rejected ${targetLeads.length} leads`, async () => {
                for (const [id, prevStatus] of previousStatuses.entries()) {
                  await supabase.from('leads').update({ status: prevStatus }).eq('id', id);
                }
                void silentRefresh();
              });
            } finally {
              setBulkBusy(false);
            }
          },
        },
      ]
    );
  }

  function handleBulkAccept() {
    const targetLeads = leads.filter((l) => selectedIds.has(l.id));
    if (targetLeads.length === 0) return;

    const listText = targetLeads
      .map((l) => `• ${l.lead_code} · ${l.title.slice(0, 45)}`)
      .join('\n');

    Alert.alert(
      `Accept ${targetLeads.length} leads?`,
      `Move the following ${targetLeads.length} leads to Acceptable?\n\n${listText}`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Accept',
          onPress: async () => {
            setBulkBusy(true);
            try {
              const previousStatuses = new Map(targetLeads.map((l) => [l.id, l.status]));
              const targetIdsArray = Array.from(selectedIds);

              await supabase
                .from('leads')
                .update({ status: 'acceptable' })
                .in('id', targetIdsArray);

              setSelectedIds(new Set());
              setSelectMode(false);
              if (activeTab === 'all' || activeTab === 'acceptable') {
                for (const id of targetIdsArray) {
                  updateLead(id, { status: 'acceptable' });
                }
              } else {
                removeLeads(targetIdsArray);
              }

              showToastWithUndo(`Accepted ${targetLeads.length} leads`, async () => {
                for (const [id, prevStatus] of previousStatuses.entries()) {
                  await supabase.from('leads').update({ status: prevStatus }).eq('id', id);
                }
                void silentRefresh();
              });
            } finally {
              setBulkBusy(false);
            }
          },
        },
      ]
    );
  }

  function handleBulkDelete() {
    const targetLeads = leads.filter((l) => selectedIds.has(l.id));
    if (targetLeads.length === 0) return;

    const listText = targetLeads
      .map((l) => `• ${l.lead_code} · ${l.title.slice(0, 45)}`)
      .join('\n');

    Alert.alert(
      `Delete ${targetLeads.length} leads?`,
      `Move the following ${targetLeads.length} leads to Trash? You can restore them within 30 days.\n\n${listText}`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setBulkBusy(true);
            try {
              const targetIdsArray = Array.from(selectedIds);
              const { error: delError } = await supabase
                .from('leads')
                .update({ deleted_at: new Date().toISOString() })
                .in('id', targetIdsArray);

              if (delError) {
                showToast({ message: `Delete failed: ${delError.message}`, type: 'error' });
                return;
              }

              setSelectedIds(new Set());
              setSelectMode(false);
              removeLeads(targetIdsArray);

              showToastWithUndo(`Moved ${targetLeads.length} leads to Trash`, async () => {
                await supabase.from('leads').update({ deleted_at: null }).in('id', targetIdsArray);
                void silentRefresh();
              });
            } finally {
              setBulkBusy(false);
            }
          },
        },
      ]
    );
  }

  return (
    <View style={styles.container} accessibilityLabel="Leads screen">
      {/* Module switcher & Select Mode toggle */}
      <View style={styles.moduleBar} accessibilityRole="tablist" accessibilityLabel="Module filter">
        <View style={styles.moduleChipsRow}>
          {modules.map((m) => (
            <TouchableOpacity
              key={m.key}
              style={[styles.moduleChip, moduleFilter === m.key && styles.moduleChipActive]}
              onPress={() => setModuleFilter(m.key)}
              accessibilityRole="tab"
              accessibilityLabel={`${m.label} module`}
              accessibilityState={{ selected: moduleFilter === m.key }}
            >
              <Text style={[styles.moduleChipText, moduleFilter === m.key && styles.moduleChipTextActive]}>
                {m.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
          <TouchableOpacity
            style={styles.selectToggleBtn}
            onPress={() => setPlatformsModalOpen(true)}
            accessibilityRole="button"
            accessibilityLabel="Search Facebook and external platforms"
          >
            <Text style={styles.selectToggleText}>🌐 Platforms</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.selectToggleBtn, selectMode && styles.selectToggleBtnActive]}
            onPress={toggleSelectMode}
            accessibilityRole="button"
            accessibilityLabel={selectMode ? 'Cancel selection' : 'Select multiple leads'}
          >
            <Text style={[styles.selectToggleText, selectMode && styles.selectToggleTextActive]}>
              {selectMode ? 'Done' : 'Select'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Bulk actions bar when in select mode */}
      {selectMode && (
        <View style={styles.bulkActionBar} accessibilityLabel="Bulk actions bar">
          <Text style={styles.bulkSelectedCount}>
            {selectedIds.size} of {leads.length} selected
          </Text>
          <View style={styles.bulkButtonsRow}>
            {selectedIds.size < leads.length ? (
              <TouchableOpacity style={styles.bulkActionSmallBtn} onPress={selectAll}>
                <Text style={styles.bulkActionSmallText}>All</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity style={styles.bulkActionSmallBtn} onPress={deselectAll}>
                <Text style={styles.bulkActionSmallText}>None</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              style={[styles.bulkActionButton, { backgroundColor: colors.success }, (selectedIds.size === 0 || bulkBusy) && styles.btnDisabled]}
              onPress={handleBulkAccept}
              disabled={selectedIds.size === 0 || bulkBusy}
              accessibilityRole="button"
              accessibilityLabel="Accept selected leads"
            >
              <Text style={styles.bulkActionText}>{bulkBusy ? '...' : `Accept (${selectedIds.size})`}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.bulkActionButton, { backgroundColor: colors.error }, (selectedIds.size === 0 || bulkBusy) && styles.btnDisabled]}
              onPress={handleBulkReject}
              disabled={selectedIds.size === 0 || bulkBusy}
              accessibilityRole="button"
              accessibilityLabel="Reject selected leads"
            >
              <Text style={styles.bulkActionText}>{bulkBusy ? '...' : `Reject (${selectedIds.size})`}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.bulkActionButton, { backgroundColor: '#991b1b' }, (selectedIds.size === 0 || bulkBusy) && styles.btnDisabled]}
              onPress={handleBulkDelete}
              disabled={selectedIds.size === 0 || bulkBusy}
              accessibilityRole="button"
              accessibilityLabel="Delete selected leads"
            >
              <Text style={styles.bulkActionText}>{bulkBusy ? '...' : `Delete (${selectedIds.size})`}</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Search box + Manual Run Collector button */}
      <View style={styles.searchRow}>
        <TextInput
          style={styles.searchInput}
          placeholder="Search by ID or keywords..."
          placeholderTextColor={colors.mutedForeground}
          value={search}
          onChangeText={setSearch}
          accessibilityLabel="Search leads"
          returnKeyType="search"
          clearButtonMode="while-editing"
        />
        <TouchableOpacity
          style={[styles.runCollectorBtn, collectingNow && styles.btnDisabled]}
          onPress={() => void handleRunCollectorNow()}
          disabled={collectingNow}
          accessibilityRole="button"
          accessibilityLabel="Run collector manually"
        >
          {collectingNow ? (
            <ActivityIndicator size="small" color="#ffffff" />
          ) : (
            <Text style={styles.runCollectorBtnText}>▶ Collect</Text>
          )}
        </TouchableOpacity>
      </View>

      {/* Tabs */}
      <View style={styles.tabBar} accessibilityRole="tablist" accessibilityLabel="Lead status tabs">
        {tabs.map((t) => (
          <TouchableOpacity
            key={t.key}
            style={[styles.tab, activeTab === t.key && styles.tabActive]}
            onPress={() => setActiveTab(t.key)}
            accessibilityRole="tab"
            accessibilityLabel={`${t.label} tab`}
            accessibilityState={{ selected: activeTab === t.key }}
          >
            <Text style={[styles.tabText, activeTab === t.key && styles.tabTextActive]}>
              {t.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Lead list */}
      {error ? (
        <View style={styles.centerContent} accessibilityLiveRegion="polite">
          <Text style={styles.errorText} accessibilityRole="alert">Failed to load leads: {error}</Text>
          <TouchableOpacity style={styles.retryButton} onPress={refetch} accessibilityRole="button" accessibilityLabel="Retry loading leads">
            <Text style={styles.retryButtonText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : loading && leads.length === 0 ? (
        <View style={styles.centerContent} accessibilityLiveRegion="polite">
          <ActivityIndicator size="large" color={colors.primary} style={{ marginBottom: 10 }} />
          <Text style={styles.mutedText} accessibilityLabel="Loading leads">Loading...</Text>
        </View>
      ) : leads.length === 0 ? (
        <View style={styles.centerContent}>
          <Text style={styles.mutedText} accessibilityLabel="No leads found">
            {activeTab === 'trash' ? 'Trash is empty.' : 'No leads found.'}
          </Text>
        </View>
      ) : (
        <FlatList
          data={leads}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <LeadCard
              lead={item}
              onRefresh={silentRefresh}
              onMutateLead={handleLeadMutation}
              selectable={selectMode}
              selected={selectedIds.has(item.id)}
              onToggleSelect={() => toggleLeadSelection(item.id)}
              onOpenDetail={(l) => setActiveLead(l)}
            />
          )}
          refreshing={loading && leads.length > 0}
          onRefresh={() => void refetch()}
          onEndReached={() => {
            if (hasMore && !loadingMore && !loading) {
              void loadMore();
            }
          }}
          onEndReachedThreshold={0.4}
          ListFooterComponent={
            loadingMore ? (
              <View style={styles.paginationFooter}>
                <ActivityIndicator size="small" color={colors.primary} />
                <Text style={styles.paginationText}>Loading next 20 leads...</Text>
              </View>
            ) : !hasMore && leads.length > 0 ? (
              <View style={styles.paginationFooter}>
                <Text style={styles.paginationText}>Showing all {leads.length} leads</Text>
              </View>
            ) : undefined
          }
          contentContainerStyle={styles.list}
          accessibilityLabel="Leads list"
        />
      )}

      {/* Single shared LeadDetailModal so opening one lead closes any previous lead */}
      <LeadDetailModal
        lead={activeLead}
        visible={activeLead !== null}
        onClose={() => setActiveLead(null)}
        onRefresh={silentRefresh}
        onMutateLead={handleLeadMutation}
      />

      <PlatformsFinderModal
        visible={platformsModalOpen}
        onClose={() => setPlatformsModalOpen(false)}
      />
    </View>
  );
}

function getStyles(colors: ReturnType<typeof useTheme>['colors']) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    moduleBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 12,
      paddingVertical: 10,
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    moduleChipsRow: {
      flexDirection: 'row',
      gap: 6,
      backgroundColor: colors.muted,
      padding: 3,
      borderRadius: 99,
    },
    moduleChip: {
      paddingHorizontal: 14,
      paddingVertical: 6,
      borderRadius: 99,
      backgroundColor: 'transparent',
    },
    moduleChipActive: {
      backgroundColor: colors.primary,
    },
    moduleChipText: {
      color: colors.textSecondary,
      fontSize: 13,
      fontWeight: '600',
    },
    moduleChipTextActive: {
      color: colors.primaryForeground,
      fontWeight: '700',
    },
    selectToggleBtn: {
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 99,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.surface,
    },
    selectToggleBtnActive: {
      backgroundColor: colors.primary,
      borderColor: colors.primary,
    },
    selectToggleText: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.textSecondary,
    },
    selectToggleTextActive: {
      color: colors.primaryForeground,
    },
    bulkActionBar: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 12,
      paddingVertical: 8,
      backgroundColor: colors.muted,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    bulkSelectedCount: {
      fontSize: 13,
      fontWeight: '600',
      color: colors.text,
    },
    bulkButtonsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 6,
    },
    bulkActionSmallBtn: {
      paddingHorizontal: 8,
      paddingVertical: 5,
      borderRadius: 4,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
    },
    bulkActionSmallText: {
      fontSize: 12,
      fontWeight: '600',
      color: colors.text,
    },
    bulkActionButton: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 6,
    },
    bulkActionText: {
      fontSize: 12,
      fontWeight: '700',
      color: '#fff',
    },
    btnDisabled: {
      opacity: 0.4,
    },
    undoToast: {
      position: 'absolute',
      top: 10,
      left: 20,
      right: 20,
      zIndex: 100,
      backgroundColor: '#1E293B',
      padding: 12,
      borderRadius: 8,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 2 },
      shadowOpacity: 0.25,
      shadowRadius: 4,
      elevation: 5,
    },
    undoToastText: {
      color: '#F8FAFC',
      fontSize: 14,
      fontWeight: '500',
    },
    undoButtonText: {
      color: colors.primary,
      fontWeight: '700',
      fontSize: 14,
      marginLeft: 12,
    },
    searchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      marginHorizontal: 12,
      marginVertical: 10,
      gap: 8,
    },
    searchInput: {
      flex: 1,
      paddingHorizontal: 14,
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      color: colors.text,
      fontSize: 14,
      shadowColor: '#0F172A',
      shadowOpacity: 0.03,
      shadowRadius: 4,
      shadowOffset: { width: 0, height: 1 },
      elevation: 1,
    },
    runCollectorBtn: {
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'center',
      minWidth: 84,
    },
    runCollectorBtnText: {
      color: '#ffffff',
      fontSize: 13,
      fontWeight: '700',
    },
    tabBar: {
      flexDirection: 'row',
      backgroundColor: colors.surface,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    tab: {
      flex: 1,
      paddingVertical: 11,
      alignItems: 'center',
    },
    tabActive: {
      borderBottomWidth: 2.5,
      borderBottomColor: colors.primary,
    },
    tabText: {
      color: colors.mutedForeground,
      fontSize: 13.5,
      fontWeight: '600',
    },
    tabTextActive: {
      color: colors.primary,
      fontWeight: '700',
    },
    list: {
      padding: 12,
      paddingBottom: 28,
    },
    paginationFooter: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      paddingVertical: 16,
    },
    paginationText: {
      fontSize: 12.5,
      fontWeight: '600',
      color: colors.mutedForeground,
    },
    centerContent: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
    },
    errorText: {
      color: colors.error,
      fontSize: 15,
      textAlign: 'center',
      marginBottom: 12,
    },
    mutedText: {
      color: colors.mutedForeground,
      fontSize: 15,
    },
    retryButton: {
      marginTop: 12,
      paddingHorizontal: 24,
      paddingVertical: 10,
      backgroundColor: colors.primary,
      borderRadius: 8,
    },
    retryButtonText: {
      color: colors.primaryForeground,
      fontWeight: '600',
    },
  });
}
