import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useTheme } from './useTheme';

export type ToastType = 'success' | 'error' | 'info';

export interface ToastOptions {
  message: string;
  type?: ToastType | undefined;
  durationMs?: number | undefined;
  actionLabel?: string | undefined;
  onAction?: (() => void) | undefined;
}

interface ToastContextValue {
  showToast: (options: ToastOptions | string) => void;
  hideToast: () => void;
}

const ToastContext = createContext<ToastContextValue>({
  showToast: () => undefined,
  hideToast: () => undefined,
});

export function useToast(): ToastContextValue {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const { colors } = useTheme();
  const [toast, setToast] = useState<ToastOptions | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const anim = useRef(new Animated.Value(0)).current;

  const hideToast = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    Animated.timing(anim, {
      toValue: 0,
      duration: 160,
      useNativeDriver: true,
    }).start(() => setToast(null));
  }, [anim]);

  const showToast = useCallback(
    (input: ToastOptions | string) => {
      const options: ToastOptions = typeof input === 'string' ? { message: input } : input;
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      setToast({ type: 'success', durationMs: 3200, ...options });
      anim.setValue(0);
      Animated.spring(anim, {
        toValue: 1,
        useNativeDriver: true,
        tension: 90,
        friction: 10,
      }).start();

      const duration = options.durationMs ?? 3200;
      timerRef.current = setTimeout(() => {
        hideToast();
      }, duration);
    },
    [anim, hideToast]
  );

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const badgeColor =
    toast?.type === 'error'
      ? colors.error
      : toast?.type === 'info'
        ? colors.primary
        : colors.success;
  const icon = toast?.type === 'error' ? '!' : toast?.type === 'info' ? 'i' : '✓';

  return (
    <ToastContext.Provider value={{ showToast, hideToast }}>
      {children}
      {toast && (
        <Animated.View
          pointerEvents="box-none"
          style={[
            styles.overlay,
            {
              opacity: anim,
              transform: [
                {
                  translateY: anim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [24, 0],
                  }),
                },
              ],
            },
          ]}
        >
          <View
            style={[
              styles.toastCard,
              {
                backgroundColor: colors.text,
                borderColor: badgeColor,
              },
            ]}
            accessibilityLiveRegion="polite"
            accessibilityLabel={toast.message}
          >
            <View style={[styles.iconBadge, { backgroundColor: badgeColor }]}>
              <Text style={styles.iconText}>{icon}</Text>
            </View>
            <Text style={[styles.messageText, { color: colors.background }]} numberOfLines={2}>
              {toast.message}
            </Text>
            {toast.actionLabel && toast.onAction && (
              <TouchableOpacity
                onPress={() => {
                  const fn = toast.onAction;
                  hideToast();
                  fn?.();
                }}
                style={styles.actionBtn}
                accessibilityRole="button"
                accessibilityLabel={toast.actionLabel}
              >
                <Text style={[styles.actionText, { color: colors.primary }]}>{toast.actionLabel}</Text>
              </TouchableOpacity>
            )}
          </View>
        </Animated.View>
      )}
    </ToastContext.Provider>
  );
}

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 74,
    zIndex: 9999,
    alignItems: 'center',
  },
  toastCard: {
    width: '100%',
    maxWidth: 520,
    borderRadius: 14,
    borderLeftWidth: 4,
    paddingHorizontal: 14,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    shadowColor: '#000',
    shadowOpacity: 0.22,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  iconBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '800',
  },
  messageText: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '600',
  },
  actionBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  actionText: {
    fontSize: 13,
    fontWeight: '800',
  },
});

