import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ComponentProps } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { colors, font, radius, size } from '../../theme';

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';

interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: Variant;
  icon?: ComponentProps<typeof Ionicons>['name'];
  loading?: boolean;
  disabled?: boolean;
  /** Stretch to the full width of the parent (default true). */
  block?: boolean;
  compact?: boolean;
  accessibilityHint?: string;
  labelNumberOfLines?: number;
}

const variantStyle: Record<Variant, { bg: string; fg: string; border: string }> = {
  primary: { bg: colors.primary, fg: colors.onPrimary, border: colors.primary },
  secondary: { bg: colors.surface, fg: colors.primary, border: colors.borderStrong },
  danger: { bg: colors.danger, fg: colors.onPrimary, border: colors.danger },
  ghost: { bg: 'transparent', fg: colors.textMuted, border: 'transparent' },
};

/**
 * 52dp tall, full-width by default: easy to hit with a thumb, gloves or a
 * dusty screen. Shows a spinner and ignores taps while loading so a slow
 * connection cannot cause a double submit.
 */
export function Button({
  label,
  onPress,
  variant = 'primary',
  icon,
  loading = false,
  disabled = false,
  block = true,
  compact = false,
  accessibilityHint,
  labelNumberOfLines,
}: ButtonProps) {
  const v = variantStyle[variant];
  const inactive = disabled || loading;
  const content = loading ? (
    <ActivityIndicator color={v.fg} />
  ) : (
    <View style={[styles.row, compact && styles.compactRow]}>
      {icon ? <Ionicons name={icon} size={compact ? 12 : size.icon} color={v.fg} /> : null}
      <Text style={[styles.label, compact && styles.compactLabel, { color: v.fg }]}>{label}</Text>
    </View>
  );

  return (
    <Pressable
      onPress={inactive ? undefined : onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: loading }}
      style={({ pressed }) => [
        styles.base,
        compact ? styles.compact : { backgroundColor: v.bg, borderColor: v.border },
        block && styles.block,
        inactive && styles.inactive,
        pressed && !inactive && styles.pressed,
      ]}
    >
<<<<<<< HEAD
      {compact ? (
        <View style={[styles.compactVisual, { backgroundColor: v.bg, borderColor: v.border }]}>
          {content}
=======
      {loading ? (
        <ActivityIndicator color={v.fg} />
      ) : (
        <View style={styles.row}>
          {icon ? <Ionicons name={icon} size={size.icon} color={v.fg} /> : null}
          <Text numberOfLines={labelNumberOfLines} style={[styles.label, { color: v.fg }]}>{label}</Text>
>>>>>>> 1144c0f06cd697635bc8597701b8f17a10d3c6fc
        </View>
      ) : content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: size.control,
    borderRadius: radius.md,
    borderWidth: 1.5,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compact: {
    minHeight: size.minTap,
    paddingHorizontal: 0,
    borderWidth: 0,
    backgroundColor: 'transparent',
    borderColor: 'transparent',
  },
  block: { alignSelf: 'stretch' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  compactRow: { gap: 2 },
  compactVisual: {
    minHeight: 26,
    paddingHorizontal: 4,
    borderWidth: 1.5,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { ...font.bodyStrong, fontWeight: '700' },
  compactLabel: { fontSize: 10 },
  inactive: { opacity: 0.5 },
  pressed: { opacity: 0.85, transform: [{ scale: 0.99 }] },
});
