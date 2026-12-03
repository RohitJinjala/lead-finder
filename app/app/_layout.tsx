import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { ThemeContext, useThemeProvider } from '../src/hooks/useTheme';
import { ToastProvider } from '../src/hooks/useToast';

export const unstable_settings = {
  anchor: '(tabs)',
};

export default function RootLayout() {
  const themeProvider = useThemeProvider();

  return (
    <ThemeContext.Provider value={themeProvider}>
      <ToastProvider>
        <SafeAreaProvider>
          <SafeAreaView
            edges={['top']}
            style={{ flex: 1, backgroundColor: themeProvider.colors.background }}
          >
            <StatusBar style={themeProvider.isDark ? 'light' : 'dark'} />
            <Stack screenOptions={{ headerShown: false }} />
          </SafeAreaView>
        </SafeAreaProvider>
      </ToastProvider>
    </ThemeContext.Provider>
  );
}
