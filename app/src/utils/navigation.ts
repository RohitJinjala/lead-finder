import type { Href } from 'expo-router';

export interface SafeBackRouter {
  back: () => void;
  canGoBack?: () => boolean;
  replace?: (href: Href) => void;
}

/**
 * Safely navigates back when a previous route exists on the navigator stack;
 * otherwise replaces with a fallback route so Expo Router never dispatches an
 * unhandled GO_BACK action when the stack has no history.
 */
export function navigateBackSafely(
  router: SafeBackRouter,
  fallbackRoute: Href = '/(tabs)/settings' as Href
): void {
  if (typeof router.canGoBack === 'function') {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    if (typeof router.replace === 'function') {
      router.replace(fallbackRoute);
    }
    return;
  }

  router.back();
}
