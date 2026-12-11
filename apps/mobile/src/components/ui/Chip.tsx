import { Pressable, StyleSheet, Text } from 'react-native';
import { useTranslation } from 'react-i18next';
import { colors, radius, size } from '../../theme';

interface ChipProps {
  label: string;
  selected?: boolean;
  onPress: () => void;
  compact?: boolean;
}

/** Selectable filter or option. 48dp tall so it is as easy to tap as a button. */
export function Chip({ label, selected = false, onPress, compact = false }: ChipProps) {
  const { i18n } = useTranslation();
  const isTamil = i18n.resolvedLanguage?.startsWith('ta') ?? i18n.language.startsWith('ta');
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      style={[styles.chip, compact && styles.compact, selected && styles.selected]}
    >
      <Text style={[styles.text, isTamil && styles.tamilText, compact && styles.compactText, selected && styles.selectedText]} numberOfLines={isTamil ? undefined : compact ? 2 : 1}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: size.minTap,
    paddingHorizontal: 16,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  compact: { flex: 1, minWidth: 0, paddingHorizontal: 8 },
  selected: { backgroundColor: colors.primary, borderColor: colors.primary },
  text: { fontSize: 15, fontWeight: '600', color: colors.textMuted },
  tamilText: { fontSize: 13, lineHeight: 18, flexShrink: 1, textAlign: 'center' },
  compactText: { fontSize: 13, lineHeight: 17, textAlign: 'center' },
  selectedText: { color: colors.onPrimary },
});
