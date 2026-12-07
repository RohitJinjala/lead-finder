import React, { useState } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ScrollView,
  Linking,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../hooks/useTheme';
import { useToast } from '../hooks/useToast';

interface PlatformsFinderModalProps {
  visible: boolean;
  onClose: () => void;
}

interface PlatformEntry {
  id: string;
  name: string;
  category: 'social' | 'freelance' | 'startup';
  badge: string;
  description: string;
  buildUrl: (query: string) => string;
}

const QUERY_PRESETS = [
  'need a website',
  'website redesign',
  'mobile app developer',
  'react native mvp',
  'roofing plumbing website',
  'shopify e-commerce',
];

const PLATFORMS: PlatformEntry[] = [
  {
    id: 'facebook_posts',
    name: 'Facebook Posts Search',
    category: 'social',
    badge: 'Social',
    description: 'Search public Facebook posts from business owners asking for websites & apps.',
    buildUrl: (q) => `https://www.facebook.com/search/posts/?q=${encodeURIComponent(q)}`,
  },
  {
    id: 'facebook_groups',
    name: 'Facebook Groups Search',
    category: 'social',
    badge: 'Social',
    description: 'Find entrepreneur & local business groups hiring freelance developers.',
    buildUrl: (q) => `https://www.facebook.com/search/groups/?q=${encodeURIComponent(q)}`,
  },
  {
    id: 'telegram',
    name: 'Telegram Channels & Groups',
    category: 'social',
    badge: 'Community',
    description: 'Discover Telegram freelance job channels & startup founder groups via Google.',
    buildUrl: (q) => `https://www.google.com/search?q=${encodeURIComponent(`site:t.me "${q}"`)}`,
  },
  {
    id: 'upwork',
    name: 'Upwork',
    category: 'freelance',
    badge: 'Marketplace',
    description: 'Global client project marketplace for web & mobile freelance contracts.',
    buildUrl: (q) => `https://www.upwork.com/nx/search/jobs/?q=${encodeURIComponent(q)}`,
  },
  {
    id: 'malt',
    name: 'Malt',
    category: 'freelance',
    badge: 'Europe',
    description: 'European freelance marketplace connecting businesses with tech freelancers.',
    buildUrl: (q) => `https://www.malt.com/s?q=${encodeURIComponent(q)}`,
  },
  {
    id: 'freelance_nl',
    name: 'Freelance.nl',
    category: 'freelance',
    badge: 'Netherlands',
    description: 'Dutch contract & freelance assignments board.',
    buildUrl: (q) => `https://www.freelance.nl/opdrachten?q=${encodeURIComponent(q)}`,
  },
  {
    id: 'bark',
    name: 'Bark',
    category: 'freelance',
    badge: 'Service Leads',
    description: 'Inbound local & digital service buyer requests (websites, SEO, software).',
    buildUrl: (q) => `https://www.bark.com/en/us/s/?q=${encodeURIComponent(q)}`,
  },
  {
    id: 'thumbtack',
    name: 'Thumbtack',
    category: 'freelance',
    badge: 'US Local',
    description: 'US local home & business services marketplace — find SMBs needing modern sites.',
    buildUrl: (q) => `https://www.thumbtack.com/k/${encodeURIComponent(q.replace(/\s+/g, '-'))}/near-me/`,
  },
  {
    id: 'airtasker',
    name: 'Airtasker',
    category: 'freelance',
    badge: 'AU / UK',
    description: 'Task & project marketplace for quick web builds and fixes.',
    buildUrl: (q) => `https://www.airtasker.com/tasks/?search=${encodeURIComponent(q)}`,
  },
  {
    id: 'clutch',
    name: 'Clutch.com',
    category: 'freelance',
    badge: 'B2B',
    description: 'B2B agency & company directory for partnership or overflow sub-contracting.',
    buildUrl: (q) => `https://clutch.co/search?q=${encodeURIComponent(q)}`,
  },
  {
    id: 'producthunt',
    name: 'Product Hunt',
    category: 'startup',
    badge: 'Auto + Manual',
    description: 'Newly launched startups & indie makers needing product sites & UI polish.',
    buildUrl: (q) => `https://www.producthunt.com/search?q=${encodeURIComponent(q)}`,
  },
  {
    id: 'tracxn',
    name: 'Tracxn',
    category: 'startup',
    badge: 'Startups',
    description: 'Global startup intelligence platform to spot recently funded early startups.',
    buildUrl: (q) => `https://www.google.com/search?q=${encodeURIComponent(`site:tracxn.com ${q}`)}`,
  },
  {
    id: 'echai',
    name: 'eChai',
    category: 'startup',
    badge: 'Founders',
    description: 'Global startup founder network (US, India, Europe, SEA).',
    buildUrl: (q) => `https://echai.ventures/search?q=${encodeURIComponent(q)}`,
  },
  {
    id: 'crunchbase',
    name: 'Crunchbase',
    category: 'startup',
    badge: 'Funded',
    description: 'Seed/Series A companies that just raised capital and need engineering help.',
    buildUrl: (q) => `https://www.crunchbase.com/textsearch?q=${encodeURIComponent(q)}`,
  },
  {
    id: 'apollo',
    name: 'Apollo.io',
    category: 'startup',
    badge: 'Decision Makers',
    description: 'Find verified founder & CTO contacts across target industries.',
    buildUrl: () => 'https://app.apollo.io/#/people',
  },
  {
    id: 'beauhurst',
    name: 'Beauhurst',
    category: 'startup',
    badge: 'UK Growth',
    description: 'High-growth UK companies and recent funding rounds.',
    buildUrl: (q) => `https://www.google.com/search?q=${encodeURIComponent(`site:beauhurst.com ${q}`)}`,
  },
  {
    id: 'europages',
    name: 'Europages',
    category: 'startup',
    badge: 'EU B2B',
    description: 'European B2B supplier & SMB company directory.',
    buildUrl: (q) => `https://www.europages.co.uk/companies/${encodeURIComponent(q)}.html`,
  },
  {
    id: 'societe',
    name: 'Societe.com',
    category: 'startup',
    badge: 'France B2B',
    description: 'French registered business directory to find local companies & owners.',
    buildUrl: (q) => `https://www.societe.com/cgi-bin/search?champs=${encodeURIComponent(q)}`,
  },
  {
    id: 'xing',
    name: 'XING',
    category: 'startup',
    badge: 'DACH',
    description: 'German/Austrian/Swiss professional & company network.',
    buildUrl: (q) => `https://www.xing.com/search/jobs?keywords=${encodeURIComponent(q)}`,
  },
];

const CATEGORIES: Array<{ key: 'all' | 'social' | 'freelance' | 'startup'; label: string }> = [
  { key: 'all', label: 'All Platforms' },
  { key: 'social', label: 'Facebook & Social' },
  { key: 'freelance', label: 'Marketplaces' },
  { key: 'startup', label: 'B2B & Startups' },
];

export function PlatformsFinderModal({ visible, onClose }: PlatformsFinderModalProps) {
  const { colors } = useTheme();
  const { showToast } = useToast();
  const [query, setQuery] = useState('need a website');
  const [category, setCategory] = useState<'all' | 'social' | 'freelance' | 'startup'>('all');

  const styles = getStyles(colors);
  const effectiveQuery = query.trim() || 'need a website';
  const filtered = category === 'all' ? PLATFORMS : PLATFORMS.filter((p) => p.category === category);

  function openPlatform(entry: PlatformEntry) {
    const url = entry.buildUrl(effectiveQuery);
    if (Platform.OS === 'web') {
      window.open(url, '_blank', 'noopener,noreferrer');
    } else {
      void Linking.openURL(url);
    }
    showToast({ message: `Opening ${entry.name}...`, type: 'info', durationMs: 2200 });
  }

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Facebook & Global Platforms</Text>
              <Text style={styles.subtitle}>
                Search client posts & founder directories directly in your logged-in browser
              </Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel="Close platforms finder"
            >
              <Ionicons name="close" size={20} color={colors.text} />
            </TouchableOpacity>
          </View>

          <View style={styles.searchSection}>
            <Text style={styles.inputLabel}>Search keywords / niche</Text>
            <TextInput
              style={styles.input}
              value={query}
              onChangeText={setQuery}
              placeholder="e.g. need a website, react native mvp, roofing"
              placeholderTextColor={colors.mutedForeground}
              accessibilityLabel="Platform search keywords"
            />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.presetsRow}>
              {QUERY_PRESETS.map((preset) => (
                <TouchableOpacity
                  key={preset}
                  style={[styles.presetChip, query === preset && styles.presetChipActive]}
                  onPress={() => setQuery(preset)}
                >
                  <Text style={[styles.presetText, query === preset && styles.presetTextActive]}>
                    {preset}
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>

          <View style={styles.categoryRow}>
            {CATEGORIES.map((cat) => (
              <TouchableOpacity
                key={cat.key}
                style={[styles.catChip, category === cat.key && styles.catChipActive]}
                onPress={() => setCategory(cat.key)}
              >
                <Text style={[styles.catText, category === cat.key && styles.catTextActive]}>
                  {cat.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
            {filtered.map((entry) => (
              <TouchableOpacity
                key={entry.id}
                style={styles.platformCard}
                onPress={() => openPlatform(entry)}
                accessibilityRole="button"
                accessibilityLabel={`Search on ${entry.name}`}
              >
                <View style={styles.cardTop}>
                  <Text style={styles.platformName}>{entry.name}</Text>
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{entry.badge}</Text>
                  </View>
                </View>
                <Text style={styles.platformDesc}>{entry.description}</Text>
                <View style={styles.cardFooter}>
                  <Text style={styles.openLinkText}>Open search for “{effectiveQuery}” →</Text>
                </View>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function getStyles(colors: ReturnType<typeof useTheme>['colors']) {
  return StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: 'rgba(15, 23, 42, 0.55)',
      justifyContent: 'flex-end',
    },
    sheet: {
      backgroundColor: colors.background,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      maxHeight: '88%',
      paddingBottom: 20,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingTop: 16,
      paddingBottom: 10,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
      gap: 10,
    },
    title: {
      fontSize: 17,
      fontWeight: '800',
      color: colors.text,
    },
    subtitle: {
      fontSize: 12,
      color: colors.mutedForeground,
      marginTop: 2,
    },
    closeBtn: {
      padding: 6,
      borderRadius: 20,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
    },
    searchSection: {
      paddingHorizontal: 16,
      paddingTop: 12,
      gap: 6,
    },
    inputLabel: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.mutedForeground,
    },
    input: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 9,
      fontSize: 14,
      color: colors.text,
    },
    presetsRow: {
      gap: 6,
      paddingVertical: 4,
    },
    presetChip: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 14,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
    },
    presetChipActive: {
      backgroundColor: colors.primary + '18',
      borderColor: colors.primary,
    },
    presetText: {
      fontSize: 11.5,
      fontWeight: '600',
      color: colors.mutedForeground,
    },
    presetTextActive: {
      color: colors.primary,
    },
    categoryRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    catChip: {
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 8,
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
    },
    catChipActive: {
      backgroundColor: colors.primary,
      borderColor: colors.primary,
    },
    catText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.mutedForeground,
    },
    catTextActive: {
      color: '#ffffff',
    },
    list: {
      paddingHorizontal: 16,
    },
    listContent: {
      gap: 8,
      paddingBottom: 16,
    },
    platformCard: {
      backgroundColor: colors.surface,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      padding: 12,
      gap: 4,
    },
    cardTop: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    platformName: {
      fontSize: 14.5,
      fontWeight: '700',
      color: colors.text,
    },
    badge: {
      paddingHorizontal: 8,
      paddingVertical: 2,
      borderRadius: 6,
      backgroundColor: colors.primary + '16',
    },
    badgeText: {
      fontSize: 10.5,
      fontWeight: '700',
      color: colors.primary,
    },
    platformDesc: {
      fontSize: 12,
      color: colors.mutedForeground,
      lineHeight: 16,
    },
    cardFooter: {
      marginTop: 4,
    },
    openLinkText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.primary,
    },
  });
}

