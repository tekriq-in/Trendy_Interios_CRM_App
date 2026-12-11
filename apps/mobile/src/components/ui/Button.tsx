import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import type { ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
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
  accessibilityHint?: string;
  labelNumberOfLines?: number;
  iconSize?: number;
  labelStyle?: StyleProp<TextStyle>;
  compact?: boolean;
  /** Keep this Tamil label on one line and scale it to fit, when required. */
  fitTamilLabel?: boolean;
  /** Use a shorter control height in compact selection sheets when explicitly requested. */
  dense?: boolean;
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
  accessibilityHint,
  labelNumberOfLines,
  iconSize = size.icon,
  labelStyle,
  compact = false,
  fitTamilLabel = false,
  dense = false,
}: ButtonProps) {
  const { i18n } = useTranslation();
  const isTamil = i18n.resolvedLanguage?.startsWith('ta') ?? i18n.language.startsWith('ta');
  const v = variantStyle[variant];
  const inactive = disabled || loading;
  return (
    <Pressable
      onPress={inactive ? undefined : onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: loading }}
      style={({ pressed }) => [
        styles.base,
        { backgroundColor: v.bg, borderColor: v.border },
        compact && styles.compact,
        dense && styles.dense,
        block && styles.block,
        inactive && styles.inactive,
        pressed && !inactive && styles.pressed,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={v.fg} />
      ) : (
        <View style={[styles.row, compact && styles.rowCompact, isTamil && styles.rowTamil]}>
          {icon ? <Ionicons name={icon} size={iconSize} color={v.fg} /> : null}
          <Text
            numberOfLines={isTamil && fitTamilLabel ? 1 : isTamil ? undefined : labelNumberOfLines}
            adjustsFontSizeToFit={isTamil && fitTamilLabel}
            minimumFontScale={isTamil && fitTamilLabel ? 0.82 : undefined}
            style={[styles.label, isTamil && styles.labelTamil, { color: v.fg }, labelStyle]}
          >
            {label}
          </Text>
        </View>
      )}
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
  compact: { paddingHorizontal: 10 },
  dense: { minHeight: 44, paddingVertical: 8 },
  block: { alignSelf: 'stretch' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowCompact: { maxWidth: '100%' },
  rowTamil: { maxWidth: '100%', flexShrink: 1, alignSelf: 'stretch', justifyContent: 'center' },
  label: { ...font.bodyStrong, fontWeight: '700' },
  labelTamil: { fontSize: 14, lineHeight: 20, flexShrink: 1 },
  inactive: { opacity: 0.5 },
  pressed: { opacity: 0.85, transform: [{ scale: 0.99 }] },
});
