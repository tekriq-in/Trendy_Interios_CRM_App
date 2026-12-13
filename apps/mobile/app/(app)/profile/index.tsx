import { Alert, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../../../src/services/api';
import { clearAuth } from '../../../src/store/slices/auth.slice';
import { discardFailed, retryFailed } from '../../../src/store/slices/offline-queue.slice';
import { syncOfflineQueue } from '../../../src/services/sync.service';
import { setLanguage, type Language } from '../../../src/store/slices/ui.slice';
import type { RootState } from '../../../src/store';
import { useCurrentUser } from '../../../src/hooks/useCurrentUser';
import { Button, Card, Chip, ScreenHeader } from '../../../src/components/ui';
import { colors, font, spacing } from '../../../src/theme';

function initials(name: string): string {
  return (
    name
      .split(' ')
      .filter(Boolean)
      .map((w) => w[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || 'TI'
  );
}

export default function ProfileScreen() {
  const { t, i18n } = useTranslation();
  const isTamil = i18n.resolvedLanguage?.startsWith('ta') ?? i18n.language.startsWith('ta');
  const dispatch = useDispatch();
  const user = useCurrentUser();
  const accessToken = useSelector((s: RootState) => s.auth.accessToken);
  const refreshToken = useSelector((s: RootState) => s.auth.refreshToken);
  const language = useSelector((s: RootState) => s.ui.language);
  const queue = useSelector((s: RootState) => s.offlineQueue.queue);
  const failedCount = queue.filter((q) => q.failed).length;
  const pending = queue.length - failedCount;

  function signOut() {
    // Revoke the refresh token in the background; local sign-out must work offline too.
    if (accessToken && refreshToken) {
      void api.post(
        '/auth/logout',
        { refreshToken },
        { headers: { Authorization: `Bearer ${accessToken}` }, timeout: 5000 },
      ).catch(() => {});
    }
    dispatch(clearAuth());
    router.replace('/login');
  }

  function confirmSignOut() {
    const title = t('profile.signOutConfirmTitle');
    const message = t('profile.signOutConfirmMessage');
    if (Platform.OS === 'web') {
      signOut();
      return;
    }
    Alert.alert(title, message, [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('profile.signOut'), style: 'destructive', onPress: signOut },
    ]);
  }

  function confirmDiscard() {
    Alert.alert(t('common.discardTitle'), t('common.discardMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('common.discardUpload'), style: 'destructive', onPress: () => dispatch(discardFailed()) },
    ]);
  }

  function retryUploads() {
    dispatch(retryFailed());
    void syncOfflineQueue();
  }

  const name = user?.name || 'Staff';
  const pick = (lng: Language) => dispatch(setLanguage(lng));

  return (
    <View style={styles.root}>
      <ScreenHeader title={t('profile.title')} />
      <ScrollView contentContainerStyle={styles.content}>
        <Card style={styles.identity}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initials(name)}</Text>
          </View>
          <View style={styles.flex}>
            <Text style={[styles.name, isTamil && styles.nameTamil]} numberOfLines={isTamil ? undefined : 1}>
              {name}
            </Text>
            {user?.role ? <Text style={styles.meta}>{user.role}</Text> : null}
            {user?.departmentName ? <Text style={styles.meta}>{user.departmentName}</Text> : null}
            {user?.email ? (
              <Text style={styles.meta} numberOfLines={isTamil ? undefined : 1}>
                {user.email}
              </Text>
            ) : null}
          </View>
        </Card>

        <Text style={styles.section}>{t('profile.language')}</Text>
        <View style={styles.row}>
          <Chip label={t('profile.english')} selected={language === 'en'} onPress={() => pick('en')} />
          <Chip label={t('profile.tamil')} selected={language === 'ta'} onPress={() => pick('ta')} />
        </View>

        <Text style={styles.section}>{t('profile.sync')}</Text>
        <View style={[styles.statusActionsRow, isTamil && styles.statusActionsColumn]}>
          <Card style={[styles.syncCard, styles.syncCardCompact, isTamil && styles.syncCardTamil]}>
            <Ionicons
              name={failedCount > 0 ? 'alert-circle' : pending === 0 ? 'checkmark-circle' : 'sync'}
              size={24}
              color={failedCount > 0 ? colors.danger : pending === 0 ? colors.success : colors.info}
            />
            <Text style={[styles.syncText, isTamil && styles.syncTextTamil]} numberOfLines={isTamil ? undefined : 2}>
              {failedCount > 0
                ? t('common.failedSync', { count: failedCount })
                : pending === 0
                  ? t('profile.allSynced')
                  : t('common.pendingSync', { count: pending })}
            </Text>
          </Card>
          <View style={[styles.signOutWrap, isTamil && styles.signOutWrapTamil]}>
            <Button label={t('profile.signOut')} icon="log-out-outline" variant="danger" block={false} labelNumberOfLines={1} onPress={confirmSignOut} />
          </View>
        </View>
        {failedCount > 0 ? (
          <View style={styles.failedActions}>
            <View style={styles.flex}>
              <Button label={t('common.discardUpload')} variant="secondary" onPress={confirmDiscard} />
            </View>
            <View style={styles.flex}>
              <Button label={t('common.retryUpload')} icon="refresh" onPress={retryUploads} />
            </View>
          </View>
        ) : null}

      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  content: { padding: spacing.lg, paddingBottom: 40 },
  identity: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  avatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: colors.onPrimary, fontSize: 22, fontWeight: '800' },
  name: { ...font.h2 },
  nameTamil: { fontSize: 18, lineHeight: 24, flexShrink: 1 },
  meta: { ...font.caption, marginTop: 2 },
  section: { ...font.h3, marginTop: spacing.lg, marginBottom: spacing.sm },
  row: { flexDirection: 'row', gap: spacing.md },
  statusActionsRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch', gap: spacing.sm },
  statusActionsColumn: { flexDirection: 'column', alignItems: 'stretch' },
  syncCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  syncCardCompact: { flex: 1, flexBasis: 160, minWidth: 148, padding: spacing.md },
  syncCardTamil: { flex: 0, flexBasis: 'auto', minWidth: 0, width: '100%', padding: spacing.md },
  signOutWrap: { minWidth: 168, flexGrow: 0, flexShrink: 0, justifyContent: 'center' },
  signOutWrapTamil: { minWidth: 0, width: '100%', alignSelf: 'stretch' },
  syncText: { ...font.bodyStrong, flex: 1 },
  syncTextTamil: { fontSize: 14, lineHeight: 20 },
  failedActions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
});
