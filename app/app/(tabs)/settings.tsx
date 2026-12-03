import { View, Text, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../src/hooks/useTheme';
import type { ThemeMode } from '../../src/types/theme';

interface NavEntry {
  label: string;
  subtitle: string;
  route: string;
  icon: keyof typeof Ionicons.glyphMap;
}

const NAV_ENTRIES: NavEntry[] = [
  { label: 'Account / Auth', subtitle: 'Sign in, session status, and owner claim', route: '/auth', icon: 'person-circle-outline' },
  { label: 'Modules', subtitle: 'Enable/disable Web & Maps modules and scoring limits', route: '/settings/modules', icon: 'grid-outline' },
  { label: 'Secrets & Integrations', subtitle: 'Manage API keys and notification credentials', route: '/settings/secrets', icon: 'key-outline' },
  { label: 'Models', subtitle: 'Configure AI scoring model chains per module', route: '/settings/models', icon: 'hardware-chip-outline' },
  { label: 'Search Profiles', subtitle: 'Edit keywords, exclusions, and approved search plans', route: '/settings/search-profiles', icon: 'search-outline' },
  { label: 'Locations & Niches', subtitle: 'Manage cities, countries, and local offer templates', route: '/settings/niches', icon: 'location-outline' },
  { label: 'Alerts', subtitle: 'Telegram chat notifications & quiet hours', route: '/settings/secrets', icon: 'notifications-outline' },
  { label: 'Data', subtitle: 'Date-wise CSV exports, retention, and cleanup', route: '/settings/data', icon: 'download-outline' },
  { label: 'Collector Health', subtitle: 'Inspect GitHub Actions run logs and source counts', route: '/settings/collector-health', icon: 'pulse-outline' },
  { label: 'About', subtitle: 'Attribution, open data licenses, and policy', route: '/settings/about', icon: 'information-circle-outline' },
];

export default function SettingsScreen() {
  const { colors, mode, setMode } = useTheme();
  const router = useRouter();

  const themeOptions: Array<{ value: ThemeMode; label: string }> = [
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
    { value: 'system', label: 'System' },
  ];

  const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    content: { padding: 16, gap: 16, paddingBottom: 32 },
    card: {
      backgroundColor: colors.surface,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: colors.border,
      padding: 16,
      shadowColor: '#0F172A',
      shadowOpacity: 0.04,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 2 },
      elevation: 1,
    },
    sectionTitle: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.mutedForeground,
      marginBottom: 10,
      textTransform: 'uppercase',
      letterSpacing: 0.7,
    },
    rowLabel: { fontSize: 15, fontWeight: '700', color: colors.text, marginBottom: 10 },
    themeRow: { flexDirection: 'row', gap: 8 },
    themeChip: {
      flex: 1,
      paddingVertical: 9,
      borderRadius: 10,
      backgroundColor: colors.muted,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: colors.border,
    },
    themeChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    themeChipText: { color: colors.textSecondary, fontSize: 13.5, fontWeight: '700' },
    themeChipTextActive: { color: colors.primaryForeground },
    navItem: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 13,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      gap: 12,
    },
    navItemLast: { borderBottomWidth: 0, paddingBottom: 4 },
    navIconWrap: {
      width: 36,
      height: 36,
      borderRadius: 10,
      backgroundColor: colors.primary + '14',
      alignItems: 'center',
      justifyContent: 'center',
    },
    navTextCol: { flex: 1 },
    navItemText: { fontSize: 15, fontWeight: '700', color: colors.text },
    navItemSub: { fontSize: 12, color: colors.mutedForeground, marginTop: 2 },
  });

  function handleNav(route: string) {
    router.push(route as never);
  }

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      accessibilityLabel="Settings screen"
    >
      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Appearance</Text>
        <Text style={styles.rowLabel}>Theme Mode</Text>
        <View style={styles.themeRow}>
          {themeOptions.map((opt) => (
            <TouchableOpacity
              key={opt.value}
              style={[styles.themeChip, mode === opt.value && styles.themeChipActive]}
              onPress={() => void setMode(opt.value)}
              accessibilityRole="button"
              accessibilityLabel={`${opt.label} theme`}
              accessibilityState={{ selected: mode === opt.value }}
            >
              <Text style={[styles.themeChipText, mode === opt.value && styles.themeChipTextActive]}>
                {opt.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      <View style={styles.card}>
        <Text style={styles.sectionTitle}>Workspace & Configuration</Text>
        {NAV_ENTRIES.map((item, idx) => (
          <TouchableOpacity
            key={item.label}
            style={[styles.navItem, idx === NAV_ENTRIES.length - 1 && styles.navItemLast]}
            onPress={() => handleNav(item.route)}
            accessibilityRole="button"
            accessibilityLabel={item.label}
          >
            <View style={styles.navIconWrap}>
              <Ionicons name={item.icon} size={18} color={colors.primary} />
            </View>
            <View style={styles.navTextCol}>
              <Text style={styles.navItemText}>{item.label}</Text>
              <Text style={styles.navItemSub}>{item.subtitle}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.mutedForeground} />
          </TouchableOpacity>
        ))}
      </View>
    </ScrollView>
  );
}
