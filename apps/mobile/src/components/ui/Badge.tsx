import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { radius, toneColors, type Tone } from '../../theme';

/** Small coloured pill for a status. Always paired with text, never colour alone. */
export function Badge({ label, tone = 'neutral' }: { label: string; tone?: Tone }) {
  const { i18n } = useTranslation();
  const isTamil = i18n.resolvedLanguage?.startsWith('ta') ?? i18n.language.startsWith('ta');
  const c = toneColors[tone];
  return (
    <View style={[styles.pill, isTamil && styles.pillTamil, { backgroundColor: c.bg }]}>
      <Text style={[styles.text, isTamil && styles.textTamil, { color: c.fg }]} numberOfLines={isTamil ? undefined : 1}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  pillTamil: { maxWidth: '100%', paddingHorizontal: 8 },
  text: { fontSize: 12, fontWeight: '700', letterSpacing: 0.2 },
  textTamil: { fontSize: 11, lineHeight: 15, flexShrink: 1 },
});
