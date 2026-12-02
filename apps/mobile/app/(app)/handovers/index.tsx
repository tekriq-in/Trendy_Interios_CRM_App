import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { useCallback, useMemo, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useSelector } from 'react-redux';
import { PERMISSIONS } from '@ti/shared';
import { api, describeHandoverApiError } from '../../../src/services/api';
import type { RootState } from '../../../src/store';
import { usePermissions } from '../../../src/hooks/usePermissions';
import { Toast, useToast } from '../../../src/components/Toast';
import { Chip, EmptyState, ErrorState, ScreenHeader } from '../../../src/components/ui';
import { HandoverItem, type HandoverRow } from '../../../src/components/project/HandoverItem';
import { RejectHandoverSheet } from '../../../src/components/project/RejectHandoverSheet';
import { colors, spacing } from '../../../src/theme';

type Filter = 'action' | 'all';

/**
 * Handovers across the user's projects. The point of this screen is the
 * "needs my action" view: a team lead sees every handover waiting for their
 * confirmation or acceptance without opening each project.
 */
export default function HandoverInboxScreen() {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const { toast, show: showToast, hide: hideToast } = useToast();
  const currentUserId = useSelector((state: RootState) => state.auth.userId);

  const canConfirm = can(PERMISSIONS.HANDOVERS_CONFIRM_FROM);
  const canAccept = can(PERMISSIONS.HANDOVERS_ACCEPT_TO);

  const [items, setItems] = useState<HandoverRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<HandoverRow | null>(null);

  const load = useCallback(async () => {
    try {
      // The API already scopes this result to visible projects and, for leads,
      // handovers involving their department. Filtering again against /projects
      // hides valid department handovers for projects they are not assigned to.
      const hov = await api.get<HandoverRow[]>('/handovers');
      setItems(hov.data);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const needsMyAction = useCallback(
    (h: HandoverRow) => {
      const raisedById = h.raisedBy?._id?.trim().toLowerCase();
      const viewerId = currentUserId?.trim().toLowerCase();
      return Boolean(viewerId && raisedById && raisedById !== viewerId) &&
        ((h.status === 'draft' && canConfirm) || (h.status === 'confirmed' && canAccept));
    },
    [currentUserId, canConfirm, canAccept],
  );

  const actionable = useMemo(() => items.filter(needsMyAction), [items, needsMyAction]);
  const active = filter;
  const visible = active === 'action' ? actionable : items;

  async function act(h: HandoverRow, action: 'confirm' | 'accept') {
    setBusyId(h._id);
    try {
      if (action === 'confirm') {
        const projectId = h.project?._id;
        if (!projectId) {
          showToast(t('handover.changed'), 'error');
          return;
        }
        await api.post(`/projects/${projectId}/mobile-handovers/${h._id}/approve`);
      } else {
        await api.patch(`/handovers/${h._id}/accept`);
      }
      void load();
    } catch (err) {
      showToast(
        describeHandoverApiError(err, t('common.checkConnection'), {
          selfApproval: t('handover.selfApproval'),
          notAllowed: t('handover.notAllowed'),
          changed: t('handover.changed'),
        }),
        'error',
      );
    } finally {
      setBusyId(null);
    }
  }

  return (
    <View style={styles.root}>
      <Toast message={toast.message} kind={toast.kind} visible={toast.visible} onHide={hideToast} />
      <ScreenHeader
        title={t('handoverInbox.title')}
        subtitle={items.length > 0 ? `${t('handoverInbox.all')}: ${items.length}` : undefined}
        back
      />

      {loading ? null : failed && items.length === 0 ? (
        <ErrorState
          title={t('common.couldNotLoad')}
          message={`${t('common.checkConnection')}\n${t('common.serverWaking')}`}
          retryLabel={t('common.retry')}
          onRetry={() => {
            setLoading(true);
            void load();
          }}
        />
      ) : (
        <FlatList
          data={visible}
          keyExtractor={(h) => h._id}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          contentContainerStyle={styles.list}
          ListHeaderComponent={
            canConfirm || canAccept ? (
              <View style={styles.filters}>
                <Chip
                  label={`${t('handoverInbox.needsAction')} (${actionable.length})`}
                  selected={active === 'action'}
                  onPress={() => setFilter('action')}
                />
                <Chip label={`${t('handoverInbox.all')} (${items.length})`} selected={active === 'all'} onPress={() => setFilter('all')} />
              </View>
            ) : undefined
          }
          ListEmptyComponent={
            <EmptyState
              icon="swap-horizontal-outline"
              title={active === 'action' ? t('handoverInbox.nothingToDo') : t('handoverInbox.empty')}
              message={active === 'action' ? undefined : t('handoverInbox.emptyMessage')}
            />
          }
          renderItem={({ item }) => (
            <HandoverItem
              handover={item}
              showProject
              canConfirm={canConfirm}
              canAccept={canAccept}
              currentUserId={currentUserId}
              busy={busyId === item._id}
              onConfirm={() => act(item, 'confirm')}
              onAccept={() => act(item, 'accept')}
              onReject={() => setRejecting(item)}
            />
          )}
        />
      )}

      <RejectHandoverSheet handover={rejecting} onClose={() => setRejecting(null)} onRejected={() => void load()} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  list: { padding: spacing.lg, paddingBottom: 40 },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.md },
});
