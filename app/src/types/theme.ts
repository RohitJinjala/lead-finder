export type ThemeMode = 'light' | 'dark' | 'system';

export interface ThemeColors {
  background: string;
  surface: string;
  primary: string;
  primaryForeground: string;
  secondary: string;
  secondaryForeground: string;
  muted: string;
  mutedForeground: string;
  border: string;
  text: string;
  textSecondary: string;
  error: string;
  success: string;
  warning: string;
  score: {
    high: string;
    medium: string;
    low: string;
  };
  statusBadge: {
    new: string;
    acceptable: string;
    rejected: string;
    contacted: string;
    replied: string;
    won: string;
    lost: string;
  };
}

export const lightColors: ThemeColors = {
  background: '#F4F6FA',
  surface: '#FFFFFF',
  primary: '#4F46E5',
  primaryForeground: '#FFFFFF',
  secondary: '#E2E8F0',
  secondaryForeground: '#1E293B',
  muted: '#EEF2F7',
  mutedForeground: '#64748B',
  border: '#E2E8F0',
  text: '#0F172A',
  textSecondary: '#475569',
  error: '#EF4444',
  success: '#10B981',
  warning: '#F59E0B',
  score: {
    high: '#10B981',
    medium: '#F59E0B',
    low: '#EF4444',
  },
  statusBadge: {
    new: '#3B82F6',
    acceptable: '#10B981',
    rejected: '#EF4444',
    contacted: '#8B5CF6',
    replied: '#F59E0B',
    won: '#059669',
    lost: '#94A3B8',
  },
};

export const darkColors: ThemeColors = {
  background: '#090D16',
  surface: '#111827',
  primary: '#6366F1',
  primaryForeground: '#FFFFFF',
  secondary: '#1E293B',
  secondaryForeground: '#F8FAFC',
  muted: '#1E293B',
  mutedForeground: '#94A3B8',
  border: '#1F2937',
  text: '#F8FAFC',
  textSecondary: '#CBD5E1',
  error: '#F87171',
  success: '#34D399',
  warning: '#FBBF24',
  score: {
    high: '#34D399',
    medium: '#FBBF24',
    low: '#F87171',
  },
  statusBadge: {
    new: '#60A5FA',
    acceptable: '#34D399',
    rejected: '#F87171',
    contacted: '#A78BFA',
    replied: '#FBBF24',
    won: '#10B981',
    lost: '#64748B',
  },
};
