import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Switch,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useTheme } from '../../src/hooks/useTheme';
import { useToast } from '../../src/hooks/useToast';
import { supabase } from '../../src/lib/supabase';
import { navigateBackSafely } from '../../src/utils/navigation';
import { ActionButton } from '../../src/components/ActionButton';
import {
  getCountries,
  getStatesByCountry,
  getCitiesByState,
  DEFAULT_NICHE_OFFERS,
  type DefaultNicheOffer,
} from '../../src/data/locations';

interface SearchPreset {
  id: string;
  name: string;
  countries: string[];
  states: string[];
  cities: string[];
  niches: string[];
  last_searched_at: string | null;
}

export default function LocationsAndNichesScreen() {
  const { colors } = useTheme();
  const { showToast } = useToast();
  const router = useRouter();

  const [activeTab, setActiveTab] = useState<'locations' | 'niches'>('locations');
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Cascading location state
  const countries = getCountries();
  const [selectedCountry, setSelectedCountry] = useState<string>('US');
  const availableStates = getStatesByCountry(selectedCountry);
  const [selectedState, setSelectedState] = useState<string>(availableStates[0]?.code ?? '');
  const availableCities = getCitiesByState(selectedCountry, selectedState);
  const [selectedCities, setSelectedCities] = useState<string[]>([]);
  const [presetName, setPresetName] = useState('');
  const [presets, setPresets] = useState<SearchPreset[]>([]);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);

  // Niches state
  const [niches, setNiches] = useState<DefaultNicheOffer[]>(DEFAULT_NICHE_OFFERS);
  const [editingNiche, setEditingNiche] = useState<string | null>(null);
  const [editedOfferText, setEditedOfferText] = useState('');

  // Custom Niche form
  const [showAddNiche, setShowAddNiche] = useState(false);
  const [newNicheName, setNewNicheName] = useState('');
  const [newNicheOffer, setNewNicheOffer] = useState('');
  const [newNicheOsmTag, setNewNicheOsmTag] = useState('');

  useEffect(() => {
    void fetchPresetsAndNiches();
  }, []);

  useEffect(() => {
    const states = getStatesByCountry(selectedCountry);
    const firstState = states[0]?.code ?? '';
    setSelectedState(firstState);
    setSelectedCities([]);
  }, [selectedCountry]);

  async function fetchPresetsAndNiches() {
    setLoading(true);
    try {
      // 1. Fetch presets
      const { data: presetData } = await supabase
        .from('search_presets')
        .select('*')
        .order('created_at', { ascending: false });

      if (presetData) {
        setPresets(presetData as unknown as SearchPreset[]);
      }

      // 2. Check active preset pointer on approved Maps search plan (best-effort)
      try {
        const { data: mapsProfile } = await supabase
          .from('search_profiles')
          .select('id')
          .eq('module', 'maps')
          .maybeSingle();

        if (mapsProfile?.id) {
          const { data: mapsPlan } = await supabase
            .from('search_plans')
            .select('id, plan')
            .eq('profile_id', mapsProfile.id)
            .eq('approved', true)
            .order('version', { ascending: false })
            .maybeSingle();

          const chosenId = (mapsPlan?.plan as { active_preset_id?: string | null } | null)?.active_preset_id;
          if (chosenId) setActivePresetId(chosenId);
        }
      } catch {
        // Optional when mocked
      }

      // 3. Fetch niches from DB and merge custom niches cleanly
      const { data: nicheData } = await supabase
        .from('niche_offers')
        .select('*');

      if (nicheData && nicheData.length > 0) {
        const mergedDefaults = DEFAULT_NICHE_OFFERS.map((n) => {
          const dbMatch = nicheData.find((db: { niche: string }) => db.niche === n.niche);
          return dbMatch
            ? {
                ...n,
                offer_text: dbMatch.offer_text,
                enabled: dbMatch.enabled,
                osm_tags:
                  Array.isArray(dbMatch.osm_tag_filters) && dbMatch.osm_tag_filters.length > 0
                    ? (dbMatch.osm_tag_filters as string[])
                    : n.osm_tags,
              }
            : n;
        });

        const defaultKeys = new Set(DEFAULT_NICHE_OFFERS.map((d) => d.niche));
        const customRows: DefaultNicheOffer[] = nicheData
          .filter((db: { niche: string }) => !defaultKeys.has(db.niche))
          .map((db: { niche: string; offer_text: string; enabled: boolean; osm_tag_filters?: unknown }) => ({
            niche: db.niche,
            name: db.niche.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
            offer_text: db.offer_text,
            enabled: Boolean(db.enabled),
            osm_tags: Array.isArray(db.osm_tag_filters) ? (db.osm_tag_filters as string[]) : [],
          }));

        setNiches([...mergedDefaults, ...customRows]);
      }
    } catch {
      // Fallback to local defaults
    } finally {
      setLoading(false);
    }
  }

  function toggleCitySelection(city: string) {
    if (selectedCities.includes(city)) {
      setSelectedCities(selectedCities.filter((c) => c !== city));
    } else {
      setSelectedCities([...selectedCities, city]);
    }
  }

  async function handleSavePreset() {
    if (selectedCities.length === 0) {
      showToast({ message: 'Please select at least one city first.', type: 'error' });
      return;
    }
    const name = presetName.trim() || `${selectedCountry} - ${selectedState} (${selectedCities.length} cities)`;
    setBusyId('save_preset');
    try {
      const { error } = await supabase.from('search_presets').insert({
        name,
        countries: [selectedCountry],
        states: [selectedState],
        cities: selectedCities,
        niches: niches.filter((n) => n.enabled).map((n) => n.niche),
      });

      if (error) throw error;
      setPresetName('');
      setSelectedCities([]);
      await fetchPresetsAndNiches();
      showToast({ message: `Saved location preset "${name}"`, type: 'success' });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save preset';
      showToast({ message: msg, type: 'error' });
    } finally {
      setBusyId(null);
    }
  }

  async function handleSelectActivePreset(preset: SearchPreset) {
    setBusyId(`use_preset:${preset.id}`);
    try {
      setActivePresetId(preset.id);

      const { data: mapsProfile } = await supabase
        .from('search_profiles')
        .select('id')
        .eq('module', 'maps')
        .maybeSingle();

      let profileId = mapsProfile?.id;
      if (!profileId) {
        const { data: createdProf } = await supabase
          .from('search_profiles')
          .insert({
            module: 'maps',
            name: 'MAPS Profile',
            brief: 'Local businesses without websites in chosen target locations',
            active: true,
          })
          .select('id')
          .single();
        profileId = createdProf?.id;
      }

      if (profileId) {
        const { data: approvedPlan } = await supabase
          .from('search_plans')
          .select('id, plan')
          .eq('profile_id', profileId)
          .eq('approved', true)
          .order('version', { ascending: false })
          .maybeSingle();

        if (approvedPlan) {
          const nextPlan = {
            ...(approvedPlan.plan as Record<string, unknown>),
            active_preset_id: preset.id,
          };
          await supabase.from('search_plans').update({ plan: nextPlan }).eq('id', approvedPlan.id);
        } else {
          const { data: newPlan } = await supabase
            .from('search_plans')
            .insert({
              profile_id: profileId,
              version: 1,
              plan: { active_preset_id: preset.id, countries: preset.countries },
              approved: true,
              approved_at: new Date().toISOString(),
            })
            .select('id')
            .single();

          if (newPlan?.id) {
            await supabase
              .from('user_settings')
              .update({ maps_approved_plan_id: newPlan.id })
              .neq('id', '00000000-0000-0000-0000-000000000000');
          }
        }
      }

      // Reset last_searched_at so fallback rotation also prioritizes it
      await supabase
        .from('search_presets')
        .update({ last_searched_at: null })
        .eq('id', preset.id);

      showToast({ message: `Active Maps target set to "${preset.name}"`, type: 'success' });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to activate preset';
      showToast({ message: msg, type: 'error' });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeletePreset(id: string, name: string) {
    Alert.alert('Delete Preset', `Delete preset "${name}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          setBusyId(`del_preset:${id}`);
          try {
            await supabase.from('search_presets').delete().eq('id', id);
            if (activePresetId === id) setActivePresetId(null);
            await fetchPresetsAndNiches();
            showToast({ message: `Deleted preset "${name}"`, type: 'success' });
          } finally {
            setBusyId(null);
          }
        },
      },
    ]);
  }

  function handleStartEditNiche(n: DefaultNicheOffer) {
    setEditingNiche(n.niche);
    setEditedOfferText(n.offer_text);
  }

  async function handleSaveEditedNiche(nicheKey: string) {
    setBusyId(`save_niche:${nicheKey}`);
    try {
      await supabase.from('niche_offers').upsert(
        {
          niche: nicheKey,
          offer_text: editedOfferText,
          enabled: true,
        },
        { onConflict: 'niche' }
      );

      setNiches((prev) =>
        prev.map((n) => (n.niche === nicheKey ? { ...n, offer_text: editedOfferText } : n))
      );
      setEditingNiche(null);
      showToast({ message: 'Niche offer template saved.', type: 'success' });
    } catch {
      showToast({ message: 'Failed to update offer.', type: 'error' });
    } finally {
      setBusyId(null);
    }
  }

  async function handleAddCustomNiche() {
    const cleanName = newNicheName.trim();
    const cleanOffer = newNicheOffer.trim();
    if (!cleanName || !cleanOffer) {
      showToast({ message: 'Enter both a niche name and pitch offer.', type: 'error' });
      return;
    }

    const nicheKey = cleanName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');
    if (!nicheKey) {
      showToast({ message: 'Please enter a valid niche name.', type: 'error' });
      return;
    }

    const osmTags = newNicheOsmTag
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    setBusyId('add_niche');
    try {
      const { error } = await supabase.from('niche_offers').upsert(
        {
          niche: nicheKey,
          offer_text: cleanOffer,
          osm_tag_filters: osmTags,
          enabled: true,
        },
        { onConflict: 'niche' }
      );
      if (error) throw error;

      const added: DefaultNicheOffer = {
        niche: nicheKey,
        name: cleanName,
        offer_text: cleanOffer,
        enabled: true,
        osm_tags: osmTags,
      };
      setNiches((prev) => {
        const filtered = prev.filter((item) => item.niche !== nicheKey);
        return [...filtered, added];
      });
      setNewNicheName('');
      setNewNicheOffer('');
      setNewNicheOsmTag('');
      setShowAddNiche(false);
      showToast({ message: `Added niche "${cleanName}"`, type: 'success' });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to add niche';
      showToast({ message: msg, type: 'error' });
    } finally {
      setBusyId(null);
    }
  }

  function handleRemoveNiche(target: DefaultNicheOffer) {
    Alert.alert('Remove Niche', `Remove "${target.name}" from your active niche list?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          void (async () => {
            setBusyId(`del_niche:${target.niche}`);
            try {
              await supabase.from('niche_offers').delete().eq('niche', target.niche);
              setNiches((prev) => prev.filter((item) => item.niche !== target.niche));
              showToast({ message: `Removed niche "${target.name}"`, type: 'success' });
            } catch {
              showToast({ message: 'Failed to remove niche.', type: 'error' });
            } finally {
              setBusyId(null);
            }
          })();
        },
      },
    ]);
  }

  async function handleToggleNicheEnabled(nicheKey: string, enabled: boolean) {
    setNiches((prev) =>
      prev.map((n) => (n.niche === nicheKey ? { ...n, enabled } : n))
    );
    try {
      await supabase.from('niche_offers').upsert(
        { niche: nicheKey, offer_text: niches.find((n) => n.niche === nicheKey)?.offer_text ?? '', enabled },
        { onConflict: 'niche' }
      );
      showToast({ message: enabled ? 'Niche enabled' : 'Niche paused', type: 'info' });
    } catch {
      // Ignore
    }
  }

  const styles = getStyles(colors);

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
        <Text style={styles.title}>Locations & Niche Offers</Text>
        <Text style={styles.subtitle}>
          Create target city presets, pick which target location is active, and add/remove local business niches.
        </Text>
      </View>

      {/* Tabs */}
      <View style={styles.tabRow}>
        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'locations' && styles.tabBtnActive]}
          onPress={() => setActiveTab('locations')}
          accessibilityRole="tab"
          accessibilityLabel="Locations Tab"
          accessibilityState={{ selected: activeTab === 'locations' }}
        >
          <Text style={[styles.tabText, activeTab === 'locations' && styles.tabTextActive]}>
            📍 Target Locations
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.tabBtn, activeTab === 'niches' && styles.tabBtnActive]}
          onPress={() => setActiveTab('niches')}
          accessibilityRole="tab"
          accessibilityLabel="Niches Tab"
          accessibilityState={{ selected: activeTab === 'niches' }}
        >
          <Text style={[styles.tabText, activeTab === 'niches' && styles.tabTextActive]}>
            💼 Niche Offers
          </Text>
        </TouchableOpacity>
      </View>

      {loading && <ActivityIndicator color={colors.primary} style={{ marginVertical: 12 }} />}

      {/* LOCATIONS TAB */}
      {activeTab === 'locations' && (
        <View style={styles.sectionCard}>
          <Text style={styles.sectionTitle}>Cascading Location Picker</Text>
          <Text style={styles.sectionSubtitle}>
            Select Country → State → Cities to build targeted search areas.
          </Text>

          {/* 1. Country Selector */}
          <Text style={styles.label}>1. Select Country</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipsScroll}>
            {countries.map((c) => (
              <TouchableOpacity
                key={c.code}
                style={[styles.chip, selectedCountry === c.code && styles.chipActive]}
                onPress={() => setSelectedCountry(c.code)}
                accessibilityRole="button"
                accessibilityLabel={`Country ${c.name}`}
              >
                <Text style={[styles.chipText, selectedCountry === c.code && styles.chipTextActive]}>
                  {c.name} ({c.code})
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          {/* 2. State Selector */}
          <Text style={styles.label}>2. Select State / Region</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipsScroll}>
            {availableStates.map((s) => (
              <TouchableOpacity
                key={s.code}
                style={[styles.chip, selectedState === s.code && styles.chipActive]}
                onPress={() => {
                  setSelectedState(s.code);
                  setSelectedCities([]);
                }}
                accessibilityRole="button"
                accessibilityLabel={`State ${s.name}`}
              >
                <Text style={[styles.chipText, selectedState === s.code && styles.chipTextActive]}>
                  {s.name}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          {/* 3. City Multi-Select */}
          <Text style={styles.label}>
            3. Select Cities ({selectedCities.length} selected)
          </Text>
          <View style={styles.citiesGrid}>
            {availableCities.map((city) => {
              const isSelected = selectedCities.includes(city);
              return (
                <TouchableOpacity
                  key={city}
                  style={[styles.cityChip, isSelected && styles.cityChipActive]}
                  onPress={() => toggleCitySelection(city)}
                  accessibilityRole="button"
                  accessibilityLabel={`City ${city}`}
                >
                  <Text style={[styles.cityChipText, isSelected && styles.cityChipTextActive]}>
                    {isSelected ? '✓ ' : '+ '}
                    {city}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Preset Name and Save */}
          <View style={styles.savePresetRow}>
            <TextInput
              style={styles.presetInput}
              placeholder="Preset name (optional)..."
              placeholderTextColor={colors.mutedForeground}
              value={presetName}
              onChangeText={setPresetName}
              accessibilityLabel="Preset name"
            />
            <ActionButton
              label="Save Preset"
              loading={busyId === 'save_preset'}
              style={styles.savePresetBtn}
              textStyle={styles.savePresetBtnText}
              onPress={() => void handleSavePreset()}
              accessibilityRole="button"
              accessibilityLabel="Save search preset"
            />
          </View>

          {/* Saved Presets List */}
          <View style={styles.savedPresetsSection}>
            <Text style={styles.subHeading}>Saved Search Presets ({presets.length})</Text>
            {presets.length === 0 ? (
              <Text style={styles.emptyText}>No presets saved yet. Create one above.</Text>
            ) : (
              presets.map((p) => {
                const isActive = activePresetId === p.id;
                return (
                  <View key={p.id} style={[styles.presetCard, isActive && styles.presetCardActive]}>
                    <View style={{ flex: 1 }}>
                      <View style={styles.presetTitleRow}>
                        <Text style={styles.presetName}>{p.name}</Text>
                        {isActive && (
                          <View style={styles.activeBadge}>
                            <Text style={styles.activeBadgeText}>ACTIVE TARGET</Text>
                          </View>
                        )}
                      </View>
                      <Text style={styles.presetMeta}>
                        Cities: {p.cities?.join(', ') || 'None'}
                      </Text>
                      <Text style={styles.presetMeta}>
                        Last searched: {p.last_searched_at ? p.last_searched_at.slice(0, 10) : 'Never'}
                      </Text>
                    </View>
                    <View style={styles.presetActionsCol}>
                      {!isActive && (
                        <ActionButton
                          label="Use"
                          loading={busyId === `use_preset:${p.id}`}
                          style={styles.usePresetBtn}
                          textStyle={styles.usePresetText}
                          onPress={() => void handleSelectActivePreset(p)}
                          accessibilityRole="button"
                          accessibilityLabel={`Use preset ${p.name}`}
                        />
                      )}
                      <ActionButton
                        label="Delete"
                        loading={busyId === `del_preset:${p.id}`}
                        spinnerColor={colors.error}
                        style={styles.deletePresetBtn}
                        textStyle={styles.deletePresetText}
                        onPress={() => void handleDeletePreset(p.id, p.name)}
                        accessibilityRole="button"
                        accessibilityLabel={`Delete preset ${p.name}`}
                      />
                    </View>
                  </View>
                );
              })
            )}
          </View>

          {/* Attribution Badge */}
          <View style={styles.attributionCard}>
            <Text style={styles.attributionTitle}>Geographical Attribution</Text>
            <Text style={styles.attributionDesc}>
              Location data is credited to open geographical datasets under the MIT License. Map boundaries and points of interest provided by © OpenStreetMap contributors.
            </Text>
          </View>
        </View>
      )}

      {/* NICHES TAB */}
      {activeTab === 'niches' && (
        <View style={styles.sectionCard}>
          <View style={styles.nicheTopRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.sectionTitle}>Niche Offer Templates</Text>
              <Text style={styles.sectionSubtitle}>
                Add, remove, or customize niche pitch templates matched to local businesses.
              </Text>
            </View>
            <TouchableOpacity
              style={styles.addNicheToggleBtn}
              onPress={() => setShowAddNiche(!showAddNiche)}
              accessibilityRole="button"
              accessibilityLabel="Add custom niche"
            >
              <Text style={styles.addNicheToggleText}>{showAddNiche ? 'Close' : '+ Add Niche'}</Text>
            </TouchableOpacity>
          </View>

          {showAddNiche && (
            <View style={styles.addNicheForm}>
              <Text style={styles.label}>New Niche Name</Text>
              <TextInput
                style={styles.editOfferInput}
                placeholder="e.g. Roofing Contractor"
                placeholderTextColor={colors.mutedForeground}
                value={newNicheName}
                onChangeText={setNewNicheName}
                accessibilityLabel="New niche name"
              />
              <Text style={styles.label}>Suggested Pitch Offer</Text>
              <TextInput
                style={styles.editOfferInput}
                placeholder="e.g. High-converting roofing site with instant estimate form"
                placeholderTextColor={colors.mutedForeground}
                value={newNicheOffer}
                onChangeText={setNewNicheOffer}
                multiline
                accessibilityLabel="New niche offer"
              />
              <Text style={styles.label}>OSM Tag Filter (optional)</Text>
              <TextInput
                style={styles.editOfferInput}
                placeholder="e.g. craft=roofer"
                placeholderTextColor={colors.mutedForeground}
                value={newNicheOsmTag}
                onChangeText={setNewNicheOsmTag}
                accessibilityLabel="New niche OSM tag"
              />
              <ActionButton
                label="Save Custom Niche"
                loading={busyId === 'add_niche'}
                style={styles.saveEditBtn}
                textStyle={styles.saveEditBtnText}
                onPress={() => void handleAddCustomNiche()}
                accessibilityRole="button"
                accessibilityLabel="Save custom niche"
              />
            </View>
          )}

          {niches.map((n) => {
            const isEditing = editingNiche === n.niche;
            return (
              <View key={n.niche} style={styles.nicheCard}>
                <View style={styles.nicheHeader}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.nicheName}>{n.name}</Text>
                    <Text style={styles.nicheTags}>
                      OSM tags: {n.osm_tags.length > 0 ? n.osm_tags.join(', ') : 'Custom niche'}
                    </Text>
                  </View>
                  <Switch
                    value={n.enabled}
                    onValueChange={(val) => void handleToggleNicheEnabled(n.niche, val)}
                    accessibilityLabel={`Toggle niche ${n.name}`}
                  />
                </View>

                {isEditing ? (
                  <View style={styles.editNicheContainer}>
                    <TextInput
                      style={styles.editOfferInput}
                      value={editedOfferText}
                      onChangeText={setEditedOfferText}
                      multiline
                      accessibilityLabel={`Edit offer for ${n.name}`}
                    />
                    <View style={styles.editActionsRow}>
                      <ActionButton
                        label="Save"
                        loading={busyId === `save_niche:${n.niche}`}
                        style={styles.saveEditBtn}
                        textStyle={styles.saveEditBtnText}
                        onPress={() => void handleSaveEditedNiche(n.niche)}
                        accessibilityRole="button"
                        accessibilityLabel="Save offer text"
                      />
                      <TouchableOpacity
                        style={styles.cancelEditBtn}
                        onPress={() => setEditingNiche(null)}
                        accessibilityRole="button"
                        accessibilityLabel="Cancel edit"
                      >
                        <Text style={styles.cancelEditBtnText}>Cancel</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : (
                  <View style={styles.offerTextRow}>
                    <Text style={styles.offerText}>💡 &quot;{n.offer_text}&quot;</Text>
                    <View style={styles.nicheActionBtns}>
                      <TouchableOpacity
                        onPress={() => handleStartEditNiche(n)}
                        style={styles.editOfferBtn}
                        accessibilityRole="button"
                        accessibilityLabel={`Edit ${n.name} offer`}
                      >
                        <Text style={styles.editOfferBtnText}>Edit</Text>
                      </TouchableOpacity>
                      <ActionButton
                        label="Remove"
                        loading={busyId === `del_niche:${n.niche}`}
                        spinnerColor={colors.error}
                        onPress={() => handleRemoveNiche(n)}
                        style={styles.removeNicheBtn}
                        textStyle={styles.removeNicheBtnText}
                        accessibilityRole="button"
                        accessibilityLabel={`Remove niche ${n.name}`}
                      />
                    </View>
                  </View>
                )}
              </View>
            );
          })}
        </View>
      )}
    </ScrollView>
  );
}

function getStyles(colors: ReturnType<typeof useTheme>['colors']) {
  return StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: 16, paddingBottom: 40 },
    header: { marginBottom: 16 },
    backButton: {
      alignSelf: 'flex-start',
      paddingVertical: 7,
      paddingHorizontal: 12,
      borderRadius: 10,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      marginBottom: 12,
    },
    backButtonText: { color: colors.text, fontSize: 13, fontWeight: '700' },
    title: { fontSize: 24, fontWeight: '800', color: colors.text, marginBottom: 4, letterSpacing: -0.3 },
    subtitle: { fontSize: 13.5, color: colors.mutedForeground, lineHeight: 19 },
    tabRow: {
      flexDirection: 'row',
      gap: 6,
      marginBottom: 16,
      backgroundColor: colors.muted,
      padding: 4,
      borderRadius: 12,
    },
    tabBtn: { flex: 1, paddingVertical: 10, alignItems: 'center', borderRadius: 9 },
    tabBtnActive: { backgroundColor: colors.primary },
    tabText: { fontSize: 13, fontWeight: '700', color: colors.textSecondary },
    tabTextActive: { color: colors.primaryForeground },
    sectionCard: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 16,
      marginBottom: 16,
      shadowColor: '#0F172A',
      shadowOpacity: 0.04,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 2 },
      elevation: 1,
    },
    sectionTitle: { fontSize: 16, fontWeight: '800', color: colors.text, marginBottom: 4 },
    sectionSubtitle: { fontSize: 13, color: colors.textSecondary, marginBottom: 14, lineHeight: 18 },
    label: { fontSize: 13, fontWeight: '700', color: colors.text, marginTop: 10, marginBottom: 6 },
    chipsScroll: { flexDirection: 'row', marginBottom: 10 },
    chip: { paddingHorizontal: 13, paddingVertical: 7, borderRadius: 99, backgroundColor: colors.muted, marginRight: 8 },
    chipActive: { backgroundColor: colors.primary },
    chipText: { fontSize: 12, fontWeight: '700', color: colors.textSecondary },
    chipTextActive: { color: colors.primaryForeground },
    citiesGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 14 },
    cityChip: { paddingHorizontal: 11, paddingVertical: 7, borderRadius: 10, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border },
    cityChipActive: { backgroundColor: colors.primary + '18', borderColor: colors.primary },
    cityChipText: { fontSize: 12, color: colors.text },
    cityChipTextActive: { color: colors.primary, fontWeight: '700' },
    savePresetRow: { flexDirection: 'row', gap: 8, marginTop: 6, marginBottom: 16 },
    presetInput: { flex: 1, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 12, fontSize: 13, color: colors.text },
    savePresetBtn: { backgroundColor: colors.primary, paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10 },
    savePresetBtnText: { color: colors.primaryForeground, fontSize: 13, fontWeight: '700' },
    savedPresetsSection: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 14, marginTop: 10 },
    subHeading: { fontSize: 14, fontWeight: '800', color: colors.text, marginBottom: 10 },
    emptyText: { fontSize: 12.5, color: colors.mutedForeground, fontStyle: 'italic' },
    presetCard: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: colors.background, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, marginBottom: 10, gap: 10 },
    presetCardActive: { borderColor: colors.success, backgroundColor: colors.success + '08' },
    presetTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
    presetName: { fontSize: 13.5, fontWeight: '800', color: colors.text },
    activeBadge: { backgroundColor: '#dcfce7', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 99 },
    activeBadgeText: { fontSize: 9.5, fontWeight: '800', color: '#15803d' },
    presetMeta: { fontSize: 11.5, color: colors.textSecondary, marginTop: 2 },
    presetActionsCol: { flexDirection: 'row', gap: 6, flexShrink: 0 },
    usePresetBtn: { paddingHorizontal: 10, paddingVertical: 6, backgroundColor: colors.success, borderRadius: 8 },
    usePresetText: { fontSize: 11.5, color: '#ffffff', fontWeight: '700' },
    deletePresetBtn: { paddingHorizontal: 10, paddingVertical: 6, backgroundColor: colors.error + '18', borderRadius: 8 },
    deletePresetText: { fontSize: 11.5, color: colors.error, fontWeight: '700' },
    attributionCard: { backgroundColor: colors.background, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, marginTop: 14 },
    attributionTitle: { fontSize: 12, fontWeight: '700', color: colors.text, marginBottom: 2 },
    attributionDesc: { fontSize: 11, color: colors.mutedForeground, lineHeight: 16 },
    nicheTopRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
    addNicheToggleBtn: { backgroundColor: colors.primary, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 9 },
    addNicheToggleText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
    addNicheForm: {
      backgroundColor: colors.background,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 12,
      gap: 8,
      marginBottom: 14,
    },
    nicheCard: { backgroundColor: colors.background, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, marginBottom: 10 },
    nicheHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
    nicheName: { fontSize: 14.5, fontWeight: '800', color: colors.text },
    nicheTags: { fontSize: 11, color: colors.mutedForeground, marginTop: 2 },
    offerTextRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 },
    offerText: { flex: 1, fontSize: 12.5, color: colors.textSecondary, fontStyle: 'italic', lineHeight: 18 },
    nicheActionBtns: { flexDirection: 'row', gap: 6 },
    editOfferBtn: { paddingHorizontal: 10, paddingVertical: 5, backgroundColor: colors.muted, borderRadius: 7 },
    editOfferBtnText: { fontSize: 11.5, fontWeight: '700', color: colors.primary },
    removeNicheBtn: { paddingHorizontal: 10, paddingVertical: 5, backgroundColor: colors.error + '18', borderRadius: 7 },
    removeNicheBtnText: { fontSize: 11.5, fontWeight: '700', color: colors.error },
    editNicheContainer: { gap: 8 },
    editOfferInput: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 10, fontSize: 12.5, color: colors.text, minHeight: 42 },
    editActionsRow: { flexDirection: 'row', gap: 8, justifyContent: 'flex-end' },
    saveEditBtn: { backgroundColor: colors.primary, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 8 },
    saveEditBtnText: { color: colors.primaryForeground, fontSize: 12.5, fontWeight: '700' },
    cancelEditBtn: { backgroundColor: colors.muted, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8 },
    cancelEditBtnText: { color: colors.text, fontSize: 12.5, fontWeight: '600' },
  });
}
