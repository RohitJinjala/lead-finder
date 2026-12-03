import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  type PressableProps,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

interface ActionButtonProps extends Omit<PressableProps, 'style'> {
  label: string;
  loading?: boolean;
  loadingLabel?: string;
  spinnerColor?: string;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
}

/**
 * Button with crisp press opacity/scale feedback and an inline loading spinner
 * so users always see immediate acknowledgement on tap.
 */
export function ActionButton({
  label,
  loading = false,
  loadingLabel,
  spinnerColor = '#ffffff',
  disabled,
  style,
  textStyle,
  ...rest
}: ActionButtonProps) {
  const isDisabled = Boolean(disabled || loading);

  return (
    <Pressable
      disabled={isDisabled}
      style={({ pressed }) => [
        styles.base,
        style,
        pressed && !isDisabled && styles.pressed,
        isDisabled && styles.disabled,
      ]}
      {...rest}
    >
      {loading ? (
        <>
          <ActivityIndicator size="small" color={spinnerColor} />
          {loadingLabel ? <Text style={textStyle}>{loadingLabel}</Text> : null}
        </>
      ) : (
        <Text style={textStyle}>{label}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  pressed: {
    opacity: 0.72,
    transform: [{ scale: 0.97 }],
  },
  disabled: {
    opacity: 0.55,
  },
});

