import {
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useState } from 'react';
import { router } from 'expo-router';
import { useDispatch } from 'react-redux';
import { useTranslation } from 'react-i18next';
import axios from 'axios';
import { api } from '../src/services/api';
import { setAuth } from '../src/store/slices/auth.slice';
import { Toast, useToast } from '../src/components/Toast';

const PASSWORD_POLICY = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,128}$/;

function decodeJwtSub(token: string): string | undefined {
  try {
    const encoded = token.split('.')[1]?.replace(/-/g, '+').replace(/_/g, '/');
    if (!encoded) return undefined;
    const padded = encoded + '='.repeat((4 - encoded.length % 4) % 4);
    return (JSON.parse(atob(padded)) as { sub?: string }).sub;
  } catch {
    return undefined;
  }
}

export default function ChangePasswordScreen() {
  const { t, i18n } = useTranslation();
  const isTamil = i18n.language.startsWith('ta');
  const dispatch = useDispatch();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const { toast, show: showToast, hide: hideToast } = useToast();

  async function handleSubmit() {
    if (!currentPassword) {
      showToast(t('changePassword.enterCurrent'), 'error');
      return;
    }
    if (!PASSWORD_POLICY.test(newPassword)) {
      showToast(t('changePassword.policy'), 'error');
      return;
    }
    if (newPassword !== confirmPassword) {
      showToast(t('changePassword.mismatch'), 'error');
      return;
    }
    if (newPassword === currentPassword) {
      showToast(t('changePassword.same'), 'error');
      return;
    }

    setLoading(true);
    try {
      const { data } = await api.post<{ accessToken: string; refreshToken: string }>(
        '/auth/change-password',
        { currentPassword, newPassword, confirmPassword },
      );
      dispatch(setAuth({
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        userId: decodeJwtSub(data.accessToken),
      }));
      router.replace('/(app)/projects');
    } catch (error: unknown) {
      if (axios.isAxiosError(error)) {
        if (error.response?.status === 401) {
          router.replace('/login');
        } else {
          const message = error.response?.data?.message;
          showToast(Array.isArray(message) ? message.join(', ') : (message ?? t('changePassword.failed')), 'error');
        }
      } else {
        showToast(t('changePassword.failedRetry'), 'error');
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={styles.container}
    >
      <Toast message={toast.message} kind={toast.kind} visible={toast.visible} onHide={hideToast} />
      <View style={styles.card}>
        <Text style={[styles.title, isTamil && styles.titleTamil]}>{t('changePassword.title')}</Text>
        <Text style={[styles.subtitle, isTamil && styles.textTamil]}>{t('changePassword.subtitle')}</Text>

        <Text style={[styles.label, isTamil && styles.textTamil]}>{t('changePassword.current')}</Text>
        <TextInput
          style={[styles.input, isTamil && styles.inputTamil]}
          value={currentPassword}
          onChangeText={setCurrentPassword}
          secureTextEntry
          autoComplete="current-password"
          accessibilityLabel={t('changePassword.current')}
        />
        <Text style={[styles.label, isTamil && styles.textTamil]}>{t('changePassword.new')}</Text>
        <TextInput
          style={[styles.input, isTamil && styles.inputTamil]}
          value={newPassword}
          onChangeText={setNewPassword}
          secureTextEntry
          autoComplete="new-password"
          maxLength={128}
          accessibilityLabel={t('changePassword.new')}
        />
        <Text style={[styles.hint, isTamil && styles.hintTamil]}>{t('changePassword.hint')}</Text>
        <Text style={[styles.label, isTamil && styles.textTamil]}>{t('changePassword.confirm')}</Text>
        <TextInput
          style={[styles.input, isTamil && styles.inputTamil]}
          value={confirmPassword}
          onChangeText={setConfirmPassword}
          secureTextEntry
          autoComplete="new-password"
          maxLength={128}
          accessibilityLabel={t('changePassword.confirm')}
        />

        <TouchableOpacity
          style={[styles.button, loading && styles.buttonDisabled]}
          onPress={handleSubmit}
          disabled={loading}
        >
          <Text style={[styles.buttonText, isTamil && styles.buttonTextTamil]}>{loading ? t('changePassword.updating') : t('changePassword.submit')}</Text>
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F172A',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 24,
  },
  title: { fontSize: 22, fontWeight: '700', color: '#0F172A' },
  titleTamil: { fontSize: 19, lineHeight: 27 },
  subtitle: { fontSize: 14, color: '#64748B', marginTop: 8, marginBottom: 24 },
  textTamil: { fontSize: 13, lineHeight: 20 },
  label: { fontSize: 13, fontWeight: '600', color: '#374151', marginBottom: 6 },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 10,
    paddingHorizontal: 14,
    fontSize: 15,
    marginBottom: 14,
    color: '#0F172A',
    backgroundColor: '#F8FAFC',
  },
  inputTamil: { fontSize: 14, lineHeight: 20 },
  hint: { fontSize: 12, color: '#64748B', marginTop: -8, marginBottom: 14 },
  hintTamil: { fontSize: 11, lineHeight: 17 },
  button: {
    backgroundColor: '#4F46E5',
    borderRadius: 10,
    minHeight: 48,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 4,
  },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '600' },
  buttonTextTamil: { fontSize: 14, lineHeight: 20, flexShrink: 1, textAlign: 'center' },
});
