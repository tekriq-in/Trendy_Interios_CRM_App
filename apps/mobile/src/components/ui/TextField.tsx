import { StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import { colors, font, radius, size } from '../../theme';

interface TextFieldProps extends Omit<TextInputProps, 'style'> {
  label: string;
  error?: string;
  hint?: string;
  compact?: boolean;
}

/**
 * Labelled input, 52dp tall. The label sits above the field (not as a
 * placeholder) so it stays visible while typing, and errors show right under
 * the field they belong to.
 */
export function TextField({ label, error, hint, multiline, compact = false, ...rest }: TextFieldProps) {
  return (
    <View style={[styles.wrap, compact && styles.wrapCompact]}>
      <Text style={[styles.label, compact && styles.labelCompact]}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.placeholder}
        multiline={multiline}
        style={[styles.input, compact && styles.inputCompact, multiline && styles.multiline, !!error && styles.inputError]}
        {...rest}
      />
      {error ? (
        <Text style={styles.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : hint ? (
        <Text style={styles.hint}>{hint}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: 16 },
  wrapCompact: { marginBottom: 10 },
  label: { ...font.label, marginBottom: 6 },
  labelCompact: { marginBottom: 4 },
  input: {
    minHeight: size.control,
    borderWidth: 1.5,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    fontSize: 16,
    color: colors.text,
    backgroundColor: colors.surface,
  },
  inputCompact: { minHeight: 44, paddingVertical: 8 },
  multiline: { minHeight: 96, paddingTop: 12, textAlignVertical: 'top' },
  inputError: { borderColor: colors.danger },
  error: { color: colors.danger, fontSize: 13, fontWeight: '600', marginTop: 6 },
  hint: { ...font.caption, marginTop: 6 },
});
