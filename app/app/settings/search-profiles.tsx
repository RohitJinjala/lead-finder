import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
  Switch,
  ActivityIndicator,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useTheme } from '../../src/hooks/useTheme';
import { useToast } from '../../src/hooks/useToast';
import { supabase } from '../../src/lib/supabase';
import { navigateBackSafely } from '../../src/utils/navigation';
import { ActionButton } from '../../src/components/ActionButton';

interface SearchPlanData {
  name?: string;
  keywords: string[];
  exclusions: string[];
  subreddits: string[];
  countries: string[];
  sources: Record<string, boolean>;
  active_preset_id?: string | null;
}

interface SavedSearchPlanRow {
  id: string;
  profile_id: string;
  version: number;
  approved: boolean;
  approved_at?: string | null;
  created_at?: string;
  plan: SearchPlanData;
}

const DEFAULT_WEB_PLAN: SearchPlanData = {
  name: 'Freelance Web & App Clients',
  keywords: ['react', 'node', 'next.js', 'react native', 'website', 'web app', 'mobile app', 'mvp'],
  exclusions: ['full-time', 'full time', 'w2', 'on-site', 'salary', 'wordpress', 'intern', 'unpaid', 'equity only'],
  subreddits: ['forhire', 'freelance', 'hireaprogrammer', 'DesignJobs', 'smallbusiness', 'entrepreneur', 'startups', 'SaaS'],
  countries: ['US', 'UK', 'CA', 'EU', 'AU'],
  sources: {
    reddit: true,
    hackernews: true,
    mastodon: true,
    devto: true,
    github_bounties: true,
    producthunt: true,
    jobicy: true,
    workingnomads: true,
    remoteok: true,
    weworkremotely: true,
    remotive: true,
  },
};

const SOURCE_LABELS: Record<string, string> = {
  reddit: 'Reddit (r/forhire, freelance, smallbusiness, startups)',
  hackernews: 'Hacker News (Ask HN & Hiring Comments)',
  mastodon: 'Mastodon Social (#freelance, #hiring)',
  devto: 'DEV Community (#hiring, #freelance, #startup)',
  github_bounties: 'GitHub Public Paid / Bounty Issues',
  producthunt: 'Product Hunt Launches',
  jobicy: 'Jobicy Remote (Contract / Freelance)',
  workingnomads: 'Working Nomads (Contract)',
  remoteok: 'RemoteOK (Contract / Freelance)',
  weworkremotely: 'WeWorkRemotely (Contract)',
  remotive: 'Remotive (Contract / Freelance)',
};

function mergePlanWithDefaults(mod: 'web' | 'maps', incoming: Partial<SearchPlanData> | null | undefined): SearchPlanData {
  const base = mod === 'web' ? DEFAULT_WEB_PLAN : DEFAULT_MAPS_PLAN;
  return {
    ...base,
    ...(incoming ?? {}),
    sources: mod === 'web'
      ? { ...DEFAULT_WEB_PLAN.sources, ...(incoming?.sources ?? {}) }
      : { ...(incoming?.sources ?? {}) },
  };
}

const DEFAULT_MAPS_PLAN: SearchPlanData = {
  name: 'Local Business Web Audit',
  keywords: [],
  exclusions: [],
  subreddits: [],
  countries: ['US', 'UK', 'IN', 'CA', 'AU'],
  sources: {},
};

export default function SearchProfilesScreen() {
  const { colors } = useTheme();
  const { showToast } = useToast();
  const router = useRouter();

  const [selectedModule, setSelectedModule] = useState<'web' | 'maps'>('web');
  const [profileId, setProfileId] = useState<string | null>(null);
  const [brief, setBrief] = useState(
    'Freelance React, React Native, Next.js, or Node.js projects & small-business websites/apps, budget above $500, no full-time jobs'
  );
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [savedPlans, setSavedPlans] = useState<SavedSearchPlanRow[]>([]);
  const [activePlanVersion, setActivePlanVersion] = useState<number | null>(null);
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);

  const [plan, setPlan] = useState<SearchPlanData>(DEFAULT_WEB_PLAN);
  const [newKeyword, setNewKeyword] = useState('');
  const [newExclusion, setNewExclusion] = useState('');
  const [newSubreddit, setNewSubreddit] = useState('');

  const fetchPlans = useCallback(async () => {
    setLoading(true);
    try {
      const { data: profile } = await supabase
        .from('search_profiles')
        .select('id, brief')
        .eq('module', selectedModule)
        .maybeSingle();

      if (profile) {
        setProfileId(profile.id);
        setBrief(profile.brief);

        const { data: listData } = await supabase
          .from('search_plans')
          .select('id, profile_id, version, plan, approved, approved_at, created_at')
          .eq('profile_id', profile.id)
          .order('version', { ascending: false });

        const rows = (listData as SavedSearchPlanRow[] | null) ?? [];
        setSavedPlans(rows);

        const approvedRow = rows.find((r) => r.approved) ?? rows[0];
        if (approvedRow) {
          setActivePlanVersion(approvedRow.approved ? approvedRow.version : null);
          setEditingPlanId(approvedRow.id);
          setPlan(mergePlanWithDefaults(selectedModule, approvedRow.plan));
        } else {
          setActivePlanVersion(null);
          setEditingPlanId(null);
          setPlan(selectedModule === 'web' ? DEFAULT_WEB_PLAN : DEFAULT_MAPS_PLAN);
        }
      } else {
        setProfileId(null);
        setSavedPlans([]);
        setActivePlanVersion(null);
        setEditingPlanId(null);
        setPlan(selectedModule === 'web' ? DEFAULT_WEB_PLAN : DEFAULT_MAPS_PLAN);
      }
    } catch {
      // Offline fallback
    } finally {
      setLoading(false);
    }
  }, [selectedModule]);

  useEffect(() => {
    void fetchPlans();
  }, [fetchPlans]);

  async function ensureProfileId(): Promise<string> {
    if (profileId) {
      await supabase
        .from('search_profiles')
        .update({ brief: brief.trim(), updated_at: new Date().toISOString() })
        .eq('id', profileId);
      return profileId;
    }

    const { data: existingProfile } = await supabase
      .from('search_profiles')
      .select('id')
      .eq('module', selectedModule)
      .maybeSingle();

    if (existingProfile) {
      await supabase
        .from('search_profiles')
        .update({ brief: brief.trim(), updated_at: new Date().toISOString() })
        .eq('id', existingProfile.id);
      setProfileId(existingProfile.id);
      return existingProfile.id;
    }

    const { data: newProfile, error: profError } = await supabase
      .from('search_profiles')
      .insert({
        module: selectedModule,
        name: `${selectedModule.toUpperCase()} Profile`,
        brief: brief.trim(),
        active: true,
      })
      .select('id')
      .single();

    if (profError) throw profError;
    setProfileId(newProfile.id);
    return newProfile.id;
  }

  async function handleGenerateProposal() {
    if (!brief.trim()) {
      showToast({ message: 'Please enter a client brief first.', type: 'error' });
      return;
    }

    setBusyAction('generate');
    try {
      const { data, error } = await supabase.functions.invoke('generate-plan', {
        body: { module: selectedModule, brief: brief.trim() },
      });

      if (error) throw error;
      if (data?.plan) {
        setPlan((prev) => ({
          ...prev,
          ...data.plan,
          name: prev.name || `Proposal (${selectedModule.toUpperCase()})`,
        }));
        showToast({ message: 'Filter proposal generated — review & save below.', type: 'success' });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to generate proposal';
      showToast({ message: `Using current baseline: ${msg}`, type: 'info' });
    } finally {
      setBusyAction(null);
    }
  }

  async function syncActivePlanPointer(targetPlanId: string, profId: string) {
    await supabase
      .from('search_plans')
      .update({ approved: false })
      .eq('profile_id', profId)
      .neq('id', targetPlanId);

    await supabase
      .from('search_plans')
      .update({ approved: true, approved_at: new Date().toISOString() })
      .eq('id', targetPlanId);

    const updateField = selectedModule === 'web' ? 'web_approved_plan_id' : 'maps_approved_plan_id';
    await supabase
      .from('user_settings')
      .update({ [updateField]: targetPlanId })
      .neq('id', '00000000-0000-0000-0000-000000000000');
  }

  async function handleSaveAsNewAndApprove() {
    setBusyAction('approve');
    try {
      const profId = await ensureProfileId();
      const maxVer = savedPlans.reduce((m, r) => Math.max(m, r.version), activePlanVersion ?? 0);
      const nextVersion = maxVer + 1;
      const cleanName = plan.name?.trim() || `${selectedModule.toUpperCase()} Plan v${nextVersion}`;

      const { data: savedPlan, error: planError } = await supabase
        .from('search_plans')
        .insert({
          profile_id: profId,
          version: nextVersion,
          plan: { ...plan, name: cleanName },
          approved: true,
          approved_at: new Date().toISOString(),
        })
        .select('id, version')
        .single();

      if (planError) throw planError;

      await syncActivePlanPointer(savedPlan.id, profId);
      setActivePlanVersion(savedPlan.version);
      setEditingPlanId(savedPlan.id);
      await fetchPlans();
      showToast({ message: `Saved & activated "${cleanName}" (v${savedPlan.version})`, type: 'success' });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save plan';
      showToast({ message: msg, type: 'error' });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleUpdateEditedPlan() {
    if (!editingPlanId) {
      await handleSaveAsNewAndApprove();
      return;
    }
    setBusyAction('update');
    try {
      const profId = await ensureProfileId();
      const target = savedPlans.find((p) => p.id === editingPlanId);
      const cleanName = plan.name?.trim() || `Plan v${target?.version ?? 1}`;

      const { error } = await supabase
        .from('search_plans')
        .update({ plan: { ...plan, name: cleanName } })
        .eq('id', editingPlanId);

      if (error) throw error;
      if (target?.approved) {
        await syncActivePlanPointer(editingPlanId, profId);
      }
      await fetchPlans();
      showToast({ message: `Updated "${cleanName}"`, type: 'success' });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to update plan';
      showToast({ message: msg, type: 'error' });
    } finally {
      setBusyAction(null);
    }
  }

  async function handleActivateExistingPlan(target: SavedSearchPlanRow) {
    setBusyAction(`activate:${target.id}`);
    try {
      await syncActivePlanPointer(target.id, target.profile_id);
      setActivePlanVersion(target.version);
      setEditingPlanId(target.id);
      setPlan(mergePlanWithDefaults(selectedModule, target.plan));
      await fetchPlans();
      showToast({
        message: `Activated ${target.plan.name || `Plan v${target.version}`}`,
        type: 'success',
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to activate plan';
      showToast({ message: msg, type: 'error' });
    } finally {
      setBusyAction(null);
    }
  }

  function handleSelectPlanToEdit(target: SavedSearchPlanRow) {
    setEditingPlanId(target.id);
    setPlan(mergePlanWithDefaults(selectedModule, target.plan));
    showToast({
      message: `Loaded "${target.plan.name || `Plan v${target.version}`}" into editor`,
      type: 'info',
    });
  }

  function handleStartNewDraft() {
    setEditingPlanId(null);
    const nextVer = savedPlans.reduce((m, r) => Math.max(m, r.version), 0) + 1;
    setPlan({
      ...(selectedModule === 'web' ? DEFAULT_WEB_PLAN : DEFAULT_MAPS_PLAN),
      name: `${selectedModule.toUpperCase()} Custom Plan v${nextVer}`,
    });
    showToast({ message: 'Started new custom plan draft', type: 'info' });
  }

  function handleDeletePlan(target: SavedSearchPlanRow) {
    const label = target.plan.name || `Plan v${target.version}`;
    Alert.alert('Delete Search Plan', `Delete "${label}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            setBusyAction(`delete:${target.id}`);
            try {
              const { error } = await supabase.from('search_plans').delete().eq('id', target.id);
              if (error) throw error;
              if (editingPlanId === target.id) {
                setEditingPlanId(null);
              }
              await fetchPlans();
              showToast({ message: `Deleted "${label}"`, type: 'success' });
            } catch (err: unknown) {
              const msg = err instanceof Error ? err.message : 'Failed to delete plan';
              showToast({ message: msg, type: 'error' });
            } finally {
              setBusyAction(null);
            }
          })();
        },
      },
    ]);
  }

  function addChip(category: 'keywords' | 'exclusions' | 'subreddits', value: string, clearFn: (s: string) => void) {
    if (!value.trim()) return;
    const clean = value.trim().replace(/^r\//i, '').toLowerCase();
    if (!plan[category].includes(clean)) {
      setPlan({ ...plan, [category]: [...plan[category], clean] });
    }
    clearFn('');
  }

  function removeChip(category: 'keywords' | 'exclusions' | 'subreddits', item: string) {
    setPlan({
      ...plan,
      [category]: plan[category].filter((x) => x !== item),
    });
  }

  function toggleSource(src: string) {
    setPlan({
      ...plan,
      sources: {
        ...plan.sources,
        [src]: !plan.sources[src],
      },
    });
  }

  const nextVersionNumber = savedPlans.reduce((m, r) => Math.max(m, r.version), activePlanVersion ?? 0) + 1;
  const styles = getStyles(colors);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <TouchableOpacity
        onPress={() => navigateBackSafely(router)}
        style={styles.backButton}
        accessibilityRole="button"
        accessibilityLabel="Back to settings"
      >
        <Text style={styles.backButtonText}>← Back</Text>
      </TouchableOpacity>

      <Text style={styles.screenTitle}>Search Profiles & Plans</Text>
      <Text style={styles.screenSubtitle}>
        Create multiple freelance plans, switch which plan is active anytime, or edit existing plans.
      </Text>

      {/* Module Switcher */}
      <View style={styles.moduleBar} accessibilityRole="tablist">
        <TouchableOpacity
          style={[styles.moduleTab, selectedModule === 'web' && styles.moduleTabActive]}
          onPress={() => setSelectedModule('web')}
          accessibilityRole="tab"
          accessibilityLabel="Web Module Plan"
        >
          <Text style={[styles.moduleTabText, selectedModule === 'web' && styles.moduleTabTextActive]}>
            Web Leads Plan
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.moduleTab, selectedModule === 'maps' && styles.moduleTabActive]}
          onPress={() => setSelectedModule('maps')}
          accessibilityRole="tab"
          accessibilityLabel="Maps Module Plan"
        >
          <Text style={[styles.moduleTabText, selectedModule === 'maps' && styles.moduleTabTextActive]}>
            Maps Leads Plan
          </Text>
        </TouchableOpacity>
      </View>

      {/* Active Plan Status Banner */}
      <View style={styles.statusCard}>
        <Text style={styles.statusTitle}>
          {activePlanVersion ? `🟢 Active Plan: Plan v${activePlanVersion}` : '⚠️ No Approved Plan'}
        </Text>
        <Text style={styles.statusDescription}>
          {activePlanVersion
            ? 'The collector uses whichever plan you choose below as Active.'
            : 'Without an approved plan, the collector will skip this module.'}
        </Text>
      </View>

      {/* Saved Plans List with Choose / Edit / Delete */}
      <View style={styles.section}>
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionTitle}>Saved Plans ({savedPlans.length})</Text>
          <TouchableOpacity
            style={styles.newDraftBtn}
            onPress={handleStartNewDraft}
            accessibilityRole="button"
            accessibilityLabel="Create new plan"
          >
            <Text style={styles.newDraftBtnText}>+ New Plan</Text>
          </TouchableOpacity>
        </View>

        {loading ? (
          <ActivityIndicator color={colors.primary} style={{ marginVertical: 10 }} />
        ) : savedPlans.length === 0 ? (
          <Text style={styles.emptyText}>No saved plans yet. Customize below and tap Save & Activate.</Text>
        ) : (
          savedPlans.map((item) => {
            const isEditingThis = editingPlanId === item.id;
            const title = item.plan.name || `Plan v${item.version}`;
            return (
              <View
                key={item.id}
                style={[styles.planCard, item.approved && styles.planCardActive]}
                accessibilityLabel={`Saved plan ${title}`}
              >
                <View style={styles.planCardTop}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.planCardTitle}>
                      {title} · v{item.version}
                    </Text>
                    <Text style={styles.planCardMeta} numberOfLines={2}>
                      Keywords: {(item.plan.keywords ?? []).slice(0, 6).join(', ') || 'None'}
                    </Text>
                    {selectedModule === 'web' && (
                      <Text style={styles.planCardMeta} numberOfLines={1}>
                        Subreddits: {(item.plan.subreddits ?? []).map((s) => `r/${s}`).join(', ') || 'Default'}
                      </Text>
                    )}
                  </View>
                  <View style={[styles.badgePill, item.approved ? styles.badgeActive : styles.badgeSaved]}>
                    <Text style={[styles.badgeText, item.approved ? styles.badgeActiveText : styles.badgeSavedText]}>
                      {item.approved ? 'ACTIVE' : 'SAVED'}
                    </Text>
                  </View>
                </View>

                <View style={styles.planCardActions}>
                  {!item.approved && (
                    <ActionButton
                      label="Use This"
                      loading={busyAction === `activate:${item.id}`}
                      style={[styles.smallBtn, { backgroundColor: colors.success }]}
                      textStyle={styles.smallBtnText}
                      onPress={() => void handleActivateExistingPlan(item)}
                      accessibilityRole="button"
                      accessibilityLabel={`Use plan ${title}`}
                    />
                  )}
                  <ActionButton
                    label={isEditingThis ? 'Editing' : 'Edit'}
                    style={[styles.smallBtn, { backgroundColor: colors.primary + '18' }]}
                    textStyle={[styles.smallBtnText, { color: colors.primary }]}
                    onPress={() => handleSelectPlanToEdit(item)}
                    accessibilityRole="button"
                    accessibilityLabel={`Edit plan ${title}`}
                  />
                  <ActionButton
                    label="Delete"
                    loading={busyAction === `delete:${item.id}`}
                    style={[styles.smallBtn, { backgroundColor: colors.error + '18' }]}
                    textStyle={[styles.smallBtnText, { color: colors.error }]}
                    onPress={() => handleDeletePlan(item)}
                    accessibilityRole="button"
                    accessibilityLabel={`Delete plan ${title}`}
                  />
                </View>
              </View>
            );
          })
        )}
      </View>

      {/* Plan Name & Brief Editor */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>1. Plan Name & Client Brief</Text>
        <TextInput
          style={styles.nameInput}
          value={plan.name ?? ''}
          onChangeText={(txt) => setPlan({ ...plan, name: txt })}
          placeholder="Plan name (e.g. React Native & SaaS Clients)"
          placeholderTextColor={colors.mutedForeground}
          accessibilityLabel="Plan Name"
        />
        <TextInput
          style={styles.briefInput}
          value={brief}
          onChangeText={setBrief}
          multiline
          numberOfLines={3}
          placeholder="e.g. Freelance React/Node/MERN or small-business web projects, budget above $500, no full-time jobs"
          placeholderTextColor={colors.mutedForeground}
          accessibilityLabel="Search Profile Brief"
        />

        <ActionButton
          label="✨ Propose Query Filters"
          loading={busyAction === 'generate'}
          loadingLabel="Generating..."
          style={styles.generateButton}
          textStyle={styles.generateButtonText}
          spinnerColor={colors.text}
          onPress={() => void handleGenerateProposal()}
          accessibilityRole="button"
          accessibilityLabel="Generate Query Proposal"
        />
      </View>

      {/* Editable Chips Section */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>2. Target Keywords (Must Match)</Text>
        <View style={styles.chipsContainer}>
          {plan.keywords.map((kw) => (
            <TouchableOpacity
              key={kw}
              style={styles.chip}
              onPress={() => removeChip('keywords', kw)}
              accessibilityLabel={`Remove keyword ${kw}`}
            >
              <Text style={styles.chipText}>{kw} ✕</Text>
            </TouchableOpacity>
          ))}
        </View>
        <View style={styles.addRow}>
          <TextInput
            style={styles.chipInput}
            value={newKeyword}
            onChangeText={setNewKeyword}
            placeholder="+ Add keyword..."
            placeholderTextColor={colors.mutedForeground}
            onSubmitEditing={() => addChip('keywords', newKeyword, setNewKeyword)}
            accessibilityLabel="Add Keyword"
          />
          <TouchableOpacity
            style={styles.addChipBtn}
            onPress={() => addChip('keywords', newKeyword, setNewKeyword)}
          >
            <Text style={styles.addChipBtnText}>Add</Text>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionTitle}>3. Exclusion Keywords (Drop Full-Time Jobs & Noise)</Text>
        <View style={styles.chipsContainer}>
          {plan.exclusions.map((ex) => (
            <TouchableOpacity
              key={ex}
              style={[styles.chip, styles.exclusionChip]}
              onPress={() => removeChip('exclusions', ex)}
              accessibilityLabel={`Remove exclusion ${ex}`}
            >
              <Text style={styles.exclusionChipText}>{ex} ✕</Text>
            </TouchableOpacity>
          ))}
        </View>
        <View style={styles.addRow}>
          <TextInput
            style={styles.chipInput}
            value={newExclusion}
            onChangeText={setNewExclusion}
            placeholder="+ Add negative keyword..."
            placeholderTextColor={colors.mutedForeground}
            onSubmitEditing={() => addChip('exclusions', newExclusion, setNewExclusion)}
            accessibilityLabel="Add Exclusion"
          />
          <TouchableOpacity
            style={styles.addChipBtn}
            onPress={() => addChip('exclusions', newExclusion, setNewExclusion)}
          >
            <Text style={styles.addChipBtnText}>Add</Text>
          </TouchableOpacity>
        </View>
      </View>

      {selectedModule === 'web' && (
        <>
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>4. Subreddits (Business Owners & Freelance)</Text>
            <View style={styles.chipsContainer}>
              {plan.subreddits.map((sub) => (
                <TouchableOpacity
                  key={sub}
                  style={styles.chip}
                  onPress={() => removeChip('subreddits', sub)}
                  accessibilityLabel={`Remove subreddit ${sub}`}
                >
                  <Text style={styles.chipText}>r/{sub} ✕</Text>
                </TouchableOpacity>
              ))}
            </View>
            <View style={styles.addRow}>
              <TextInput
                style={styles.chipInput}
                value={newSubreddit}
                onChangeText={setNewSubreddit}
                placeholder="+ Add subreddit name..."
                placeholderTextColor={colors.mutedForeground}
                onSubmitEditing={() => addChip('subreddits', newSubreddit, setNewSubreddit)}
                accessibilityLabel="Add Subreddit"
              />
              <TouchableOpacity
                style={styles.addChipBtn}
                onPress={() => addChip('subreddits', newSubreddit, setNewSubreddit)}
              >
                <Text style={styles.addChipBtnText}>Add</Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>5. Active Web &amp; Social Sources</Text>
            {Object.keys(plan.sources).map((src) => (
              <View key={src} style={styles.sourceToggleRow}>
                <Text style={styles.sourceName}>{SOURCE_LABELS[src] ?? src.toUpperCase()}</Text>
                <Switch
                  value={Boolean(plan.sources[src])}
                  onValueChange={() => toggleSource(src)}
                  accessibilityLabel={`Toggle ${src} source`}
                />
              </View>
            ))}
          </View>
        </>
      )}

      {/* Save / Approve Actions */}
      <View style={styles.actionsFooter}>
        {editingPlanId && (
          <ActionButton
            label="Save Changes to Selected Plan"
            loading={busyAction === 'update'}
            loadingLabel="Saving..."
            style={styles.updateButton}
            textStyle={styles.updateButtonText}
            onPress={() => void handleUpdateEditedPlan()}
            accessibilityRole="button"
            accessibilityLabel="Save Changes to Plan"
          />
        )}

        <ActionButton
          label={`✓ Approve ${selectedModule.toUpperCase()} Plan (Save as Plan v${nextVersionNumber})`}
          loading={busyAction === 'approve'}
          loadingLabel="Activating..."
          style={styles.approveButton}
          textStyle={styles.approveButtonText}
          onPress={() => void handleSaveAsNewAndApprove()}
          accessibilityRole="button"
          accessibilityLabel="Approve Search Plan"
        />
      </View>
    </ScrollView>
  );
}

function getStyles(colors: ReturnType<typeof useTheme>['colors']) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: 16, gap: 14, paddingBottom: 40 },
    backButton: {
      alignSelf: 'flex-start',
      paddingVertical: 7,
      paddingHorizontal: 12,
      borderRadius: 10,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
    },
    backButtonText: { color: colors.text, fontSize: 13, fontWeight: '700' },
    screenTitle: { fontSize: 24, fontWeight: '800', color: colors.text, letterSpacing: -0.3 },
    screenSubtitle: { fontSize: 13.5, color: colors.mutedForeground, lineHeight: 19 },
    moduleBar: {
      flexDirection: 'row',
      backgroundColor: colors.muted,
      borderRadius: 12,
      padding: 4,
      gap: 4,
    },
    moduleTab: { flex: 1, paddingVertical: 10, alignItems: 'center', borderRadius: 9 },
    moduleTabActive: { backgroundColor: colors.primary },
    moduleTabText: { fontSize: 14, fontWeight: '600', color: colors.textSecondary },
    moduleTabTextActive: { color: '#ffffff', fontWeight: '700' },
    statusCard: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 14,
      padding: 14,
      gap: 4,
    },
    statusTitle: { fontSize: 14.5, fontWeight: '800', color: colors.text },
    statusDescription: { fontSize: 12.5, color: colors.mutedForeground },
    section: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 14,
      gap: 10,
      shadowColor: '#0F172A',
      shadowOpacity: 0.04,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 2 },
      elevation: 1,
    },
    sectionHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    sectionTitle: { fontSize: 14, fontWeight: '800', color: colors.text },
    newDraftBtn: {
      backgroundColor: colors.primary + '16',
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 8,
    },
    newDraftBtnText: { color: colors.primary, fontSize: 12, fontWeight: '700' },
    emptyText: { fontSize: 13, color: colors.mutedForeground, fontStyle: 'italic' },
    planCard: {
      backgroundColor: colors.background,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 12,
      gap: 10,
    },
    planCardActive: {
      borderColor: colors.success,
      backgroundColor: colors.success + '08',
    },
    planCardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
    planCardTitle: { fontSize: 14, fontWeight: '800', color: colors.text },
    planCardMeta: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
    badgePill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 99 },
    badgeActive: { backgroundColor: '#dcfce7' },
    badgeSaved: { backgroundColor: colors.muted },
    badgeText: { fontSize: 10, fontWeight: '800' },
    badgeActiveText: { color: '#15803d' },
    badgeSavedText: { color: colors.textSecondary },
    planCardActions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
    smallBtn: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 8 },
    smallBtnText: { fontSize: 12, fontWeight: '700', color: '#ffffff' },
    nameInput: {
      backgroundColor: colors.background,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 9,
      color: colors.text,
      fontSize: 13.5,
      fontWeight: '600',
    },
    briefInput: {
      backgroundColor: colors.background,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      padding: 12,
      color: colors.text,
      fontSize: 13.5,
      textAlignVertical: 'top',
    },
    generateButton: {
      backgroundColor: colors.muted,
      paddingVertical: 11,
      borderRadius: 10,
    },
    generateButtonText: { color: colors.text, fontWeight: '700', fontSize: 13 },
    chipsContainer: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    chip: {
      backgroundColor: colors.primary,
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 99,
    },
    chipText: { color: '#ffffff', fontSize: 12, fontWeight: '600' },
    exclusionChip: { backgroundColor: '#fee2e2' },
    exclusionChipText: { color: '#b91c1c', fontSize: 12, fontWeight: '600' },
    addRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
    chipInput: {
      flex: 1,
      backgroundColor: colors.background,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 8,
      color: colors.text,
      fontSize: 13,
    },
    addChipBtn: {
      backgroundColor: colors.muted,
      paddingHorizontal: 16,
      justifyContent: 'center',
      borderRadius: 10,
    },
    addChipBtnText: { color: colors.text, fontSize: 12.5, fontWeight: '700' },
    sourceToggleRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    sourceName: { flex: 1, paddingRight: 10, fontSize: 13.5, fontWeight: '700', color: colors.text },
    actionsFooter: { gap: 10, marginTop: 6, marginBottom: 24 },
    updateButton: {
      backgroundColor: colors.primary,
      paddingVertical: 13,
      borderRadius: 12,
    },
    updateButtonText: { color: '#ffffff', fontSize: 14, fontWeight: '700' },
    approveButton: {
      backgroundColor: '#16a34a',
      paddingVertical: 14,
      borderRadius: 12,
    },
    approveButtonText: { color: '#ffffff', fontSize: 14.5, fontWeight: '800' },
  });
}
