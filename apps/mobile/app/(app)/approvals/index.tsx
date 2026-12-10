import { useCallback, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
<<<<<<< HEAD
import { useFocusEffect } from 'expo-router';
=======
import { Redirect, useFocusEffect } from 'expo-router';
>>>>>>> 1144c0f06cd697635bc8597701b8f17a10d3c6fc
import { useTranslation } from 'react-i18next';
import { PERMISSIONS } from '@ti/shared';
import { api, describeApiError } from '../../../src/services/api';
import { usePermissions } from '../../../src/hooks/usePermissions';
import { Button, Card, EmptyState, ErrorState, ScreenHeader, Sheet, TextField } from '../../../src/components/ui';
import { Toast, useToast } from '../../../src/components/Toast';
import { colors, font, spacing } from '../../../src/theme';

type ApprovalStatus = 'pending' | 'approved' | 'rejected';

interface ApprovalRow {
  _id: string;
  kind: string;
  status: ApprovalStatus;
  project?: { _id?: string; title?: string } | string;
<<<<<<< HEAD
  requestedBy?: { name?: string; email?: string; role?: string | { name?: string } } | string;
=======
  requestedBy?: { name?: string; email?: string } | string;
>>>>>>> 1144c0f06cd697635bc8597701b8f17a10d3c6fc
  rawNotes?: string;
  generatedMessage?: string;
  rejectionReason?: string;
  linkedDocument?: { fileName?: string; driveLink?: string; mimeType?: string } | string;
  createdAt?: string;
}

const APPROVAL_KIND_KEYS: Record<string, string> = {
  quotation: 'approvals.kinds.quotation',
  order_confirmation: 'approvals.kinds.order_confirmation',
  client_update: 'approvals.kinds.client_update',
  drawing: 'approvals.kinds.drawing',
  customer_sign_off: 'approvals.kinds.customer_sign_off',
  shade_card: 'approvals.kinds.shade_card',
<<<<<<< HEAD
  shade_card_customer: 'approvals.kinds.shade_card_customer',
};

function personName(person: ApprovalRow['requestedBy']): string | undefined {
  if (typeof person === 'string') return undefined;
  if (!person) return undefined;
  const name = person.name ?? person.email;
  const role = typeof person.role === 'string' ? person.role : person.role?.name;
  return name && role ? `${name} · ${role}` : name;
=======
};

function personName(person: ApprovalRow['requestedBy']): string | undefined {
  return typeof person === 'object' && person ? person.name ?? person.email : undefined;
>>>>>>> 1144c0f06cd697635bc8597701b8f17a10d3c6fc
}

function projectName(project: ApprovalRow['project']): string | undefined {
  return typeof project === 'object' && project ? project.title : undefined;
}

export default function ApprovalsScreen() {
  const { can } = usePermissions();
  const canDecide = can(PERMISSIONS.APPROVALS_DECIDE);
<<<<<<< HEAD
  const canRequest = can(PERMISSIONS.APPROVALS_REQUEST);
  const { t } = useTranslation();
  const { toast, show: showToast, hide: hideToast } = useToast();
  const [approvals, setApprovals] = useState<ApprovalRow[]>([]);
  const [myApprovals, setMyApprovals] = useState<ApprovalRow[]>([]);
  const [reviewAvailable, setReviewAvailable] = useState(false);
  const [mineAvailable, setMineAvailable] = useState(false);
=======
  const { t } = useTranslation();
  const { toast, show: showToast, hide: hideToast } = useToast();
  const [approvals, setApprovals] = useState<ApprovalRow[]>([]);
>>>>>>> 1144c0f06cd697635bc8597701b8f17a10d3c6fc
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<ApprovalRow | null>(null);
  const [reason, setReason] = useState('');
  const [rejectError, setRejectError] = useState('');

  const load = useCallback(async () => {
    try {
<<<<<<< HEAD
      const reviewRequest = api.get<ApprovalRow[]>('/approvals');
      const mineRequest = api.get<ApprovalRow[]>('/approvals/mine');
      const [reviewResult, mineResult] = await Promise.allSettled([reviewRequest, mineRequest]);
      let failed = false;

      if (reviewResult.status === 'fulfilled') {
        setApprovals(reviewResult.value.data);
        setReviewAvailable(true);
      } else {
        setReviewAvailable(false);
        failed = canDecide;
      }
      if (mineResult.status === 'fulfilled') {
        setMyApprovals(mineResult.value.data);
        setMineAvailable(true);
      } else {
        setMineAvailable(false);
        failed = failed || canRequest;
      }
      setLoadError(failed);
=======
      const response = await api.get<ApprovalRow[]>('/approvals');
      setApprovals(response.data);
      setLoadError(false);
>>>>>>> 1144c0f06cd697635bc8597701b8f17a10d3c6fc
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
<<<<<<< HEAD
  }, [canDecide, canRequest]);

  useFocusEffect(
    useCallback(() => {
      void load();
      if (!canDecide) return undefined;
=======
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!canDecide) return undefined;
      void load();
>>>>>>> 1144c0f06cd697635bc8597701b8f17a10d3c6fc
      const interval = setInterval(() => void load(), 30_000);
      return () => clearInterval(interval);
    }, [canDecide, load]),
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }, [load]);

  const pending = useMemo(() => approvals.filter((item) => item.status === 'pending'), [approvals]);
  const decided = useMemo(() => approvals.filter((item) => item.status !== 'pending'), [approvals]);

  async function decide(item: ApprovalRow, decision: 'approve' | 'reject', rejectionReason?: string) {
    setBusyId(item._id);
    try {
      const response = decision === 'approve'
        ? await api.patch<ApprovalRow>(`/approvals/${item._id}/approve`, {})
        : await api.patch<ApprovalRow>(`/approvals/${item._id}/reject`, { reason: rejectionReason });
      setApprovals((current) => current.map((row) => row._id === item._id
        ? { ...row, status: response.data.status, rejectionReason: response.data.rejectionReason ?? row.rejectionReason }
        : row));
      setRejecting(null);
      setReason('');
      showToast(decision === 'approve' ? t('approvals.approvedToast') : t('approvals.rejectedToast'), 'success');
    } catch (error) {
      const errorType = describeApiError(error, '');
      showToast(
        errorType === 'offline' ? t('common.checkConnection') : t('approvals.updateFailed'),
        'error',
      );
      // The API can persist a decision before a downstream notification fails.
      // Reload so the screen reflects the server's actual status in that case.
      void load();
    } finally {
      setBusyId(null);
    }
  }

  function openReject(item: ApprovalRow) {
    setRejecting(item);
    setReason('');
    setRejectError('');
  }

  async function submitReject() {
    const trimmed = reason.trim();
    if (!trimmed) {
      setRejectError(t('approvals.rejectReasonRequired'));
      return;
    }
    if (rejecting) await decide(rejecting, 'reject', trimmed);
  }

<<<<<<< HEAD
=======
  if (!canDecide) return <Redirect href="/(app)/home" />;

>>>>>>> 1144c0f06cd697635bc8597701b8f17a10d3c6fc
  return (
    <View style={styles.root}>
      <Toast message={toast.message} kind={toast.kind} visible={toast.visible} onHide={hideToast} />
      <ScreenHeader title={t('approvals.title')} />
      {loading ? (
        <View style={styles.loading}><Text style={font.body}>{t('approvals.loading')}</Text></View>
<<<<<<< HEAD
      ) : loadError && approvals.length === 0 && myApprovals.length === 0 ? (
=======
      ) : loadError && approvals.length === 0 ? (
>>>>>>> 1144c0f06cd697635bc8597701b8f17a10d3c6fc
        <ErrorState
          title={t('approvals.loadFailed')}
          message={t('common.checkConnection')}
          retryLabel={t('common.retry')}
          onRetry={() => {
            setLoading(true);
            void load();
          }}
        />
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        >
<<<<<<< HEAD
          {loadError ? (
            <Text style={styles.loadError}>{t('approvals.loadFailed')}. {t('common.checkConnection')}</Text>
          ) : null}

          {canDecide || reviewAvailable ? (
            <>
              {pending.length === 0 ? (
                <EmptyState icon="checkmark-done-outline" title={t('approvals.noPending')} />
              ) : (
                <>
                  <Text style={styles.section}>{t('approvals.pending', { count: pending.length })}</Text>
                  {pending.map((item) => (
                    <Card key={item._id} style={styles.card}>
                      {projectName(item.project) ? <Text style={styles.project}>{projectName(item.project)}</Text> : null}
                      <Text style={font.h3}>{t(APPROVAL_KIND_KEYS[item.kind] ?? 'approvals.kinds.other')}</Text>
                      {personName(item.requestedBy)
                        ? <Text style={styles.meta}>{t('approvals.requestedBy', { name: personName(item.requestedBy) })}</Text>
                        : null}
                      {item.rawNotes ? <Text style={styles.body}>{item.rawNotes}</Text> : null}
                      {item.generatedMessage ? <Text style={styles.message}>{item.generatedMessage}</Text> : null}
                      {typeof item.linkedDocument === 'object' && item.linkedDocument?.fileName
                        ? <Text style={styles.meta}>{t('approvals.document', { fileName: item.linkedDocument.fileName })}</Text>
                        : null}
                      <View style={styles.actions}>
                        <View style={styles.action}><Button label={t('approvals.reject')} variant="secondary" disabled={busyId === item._id} onPress={() => openReject(item)} /></View>
                        <View style={styles.action}><Button label={t('approvals.approve')} icon="checkmark" loading={busyId === item._id} onPress={() => void decide(item, 'approve')} /></View>
                      </View>
                    </Card>
                  ))}
                </>
              )}

              {decided.length > 0 ? (
                <>
                  <Text style={styles.section}>{t('approvals.recentlyDecided')}</Text>
                  {decided.map((item) => (
                    <Card key={item._id} style={styles.card}>
                      {projectName(item.project) ? <Text style={styles.project}>{projectName(item.project)}</Text> : null}
                      <View style={styles.statusRow}>
                        <Text style={font.h3}>{t(APPROVAL_KIND_KEYS[item.kind] ?? 'approvals.kinds.other')}</Text>
                        <Text style={[styles.status, item.status === 'rejected' && styles.rejected]}>
                          {t(`approvals.status.${item.status}`)}
                        </Text>
                      </View>
                      {personName(item.requestedBy)
                        ? <Text style={styles.meta}>{t('approvals.requestedBy', { name: personName(item.requestedBy) })}</Text>
                        : null}
                      {item.rejectionReason ? <Text style={styles.body}>{item.rejectionReason}</Text> : null}
                    </Card>
                  ))}
                </>
              ) : null}
            </>
          ) : null}

          {canRequest || mineAvailable ? (
            <>
              <Text style={styles.section}>{t('approvals.myRequests')}</Text>
              {myApprovals.length === 0 ? (
                <EmptyState icon="document-text-outline" title={t('approvals.noMyRequests')} />
              ) : (
                myApprovals.map((item) => (
                  <Card key={item._id} style={styles.card}>
                    {projectName(item.project) ? <Text style={styles.project}>{projectName(item.project)}</Text> : null}
                    <View style={styles.statusRow}>
                      <Text style={font.h3}>{t(APPROVAL_KIND_KEYS[item.kind] ?? 'approvals.kinds.other')}</Text>
                      <Text style={[styles.status, item.status === 'rejected' && styles.rejected]}>
                        {t(`approvals.status.${item.status}`, { defaultValue: item.status })}
                      </Text>
                    </View>
                    {item.rawNotes ? <Text style={styles.body}>{item.rawNotes}</Text> : null}
                    {item.rejectionReason ? <Text style={styles.meta}>{item.rejectionReason}</Text> : null}
                  </Card>
                ))
              )}
=======
          {pending.length === 0 ? (
            <EmptyState icon="checkmark-done-outline" title={t('approvals.noPending')} />
          ) : (
            <>
              <Text style={styles.section}>{t('approvals.pending', { count: pending.length })}</Text>
              {pending.map((item) => (
                <Card key={item._id} style={styles.card}>
                  {projectName(item.project) ? <Text style={styles.project}>{projectName(item.project)}</Text> : null}
                  <Text style={font.h3}>{t(APPROVAL_KIND_KEYS[item.kind] ?? 'approvals.kinds.other')}</Text>
                  {personName(item.requestedBy)
                    ? <Text style={styles.meta}>{t('approvals.requestedBy', { name: personName(item.requestedBy) })}</Text>
                    : null}
                  {item.rawNotes ? <Text style={styles.body}>{item.rawNotes}</Text> : null}
                  {item.generatedMessage ? <Text style={styles.message}>{item.generatedMessage}</Text> : null}
                  {typeof item.linkedDocument === 'object' && item.linkedDocument?.fileName
                    ? <Text style={styles.meta}>{t('approvals.document', { fileName: item.linkedDocument.fileName })}</Text>
                    : null}
                  <View style={styles.actions}>
                    <View style={styles.action}><Button label={t('approvals.reject')} variant="secondary" disabled={busyId === item._id} onPress={() => openReject(item)} /></View>
                    <View style={styles.action}><Button label={t('approvals.approve')} icon="checkmark" loading={busyId === item._id} onPress={() => void decide(item, 'approve')} /></View>
                  </View>
                </Card>
              ))}
            </>
          )}

          {decided.length > 0 ? (
            <>
              <Text style={styles.section}>{t('approvals.recentlyDecided')}</Text>
              {decided.map((item) => (
                <Card key={item._id} style={styles.card}>
                  {projectName(item.project) ? <Text style={styles.project}>{projectName(item.project)}</Text> : null}
                  <View style={styles.statusRow}>
                    <Text style={font.h3}>{t(APPROVAL_KIND_KEYS[item.kind] ?? 'approvals.kinds.other')}</Text>
                    <Text style={[styles.status, item.status === 'rejected' && styles.rejected]}>
                      {t(`approvals.status.${item.status}`)}
                    </Text>
                  </View>
                  {personName(item.requestedBy)
                    ? <Text style={styles.meta}>{t('approvals.requestedBy', { name: personName(item.requestedBy) })}</Text>
                    : null}
                  {item.rejectionReason ? <Text style={styles.body}>{item.rejectionReason}</Text> : null}
                </Card>
              ))}
>>>>>>> 1144c0f06cd697635bc8597701b8f17a10d3c6fc
            </>
          ) : null}
        </ScrollView>
      )}

      <Sheet visible={rejecting !== null} title={t('approvals.rejectTitle')} onClose={() => setRejecting(null)}>
        <TextField
          label={t('approvals.rejectReason')}
          value={reason}
          onChangeText={(value) => {
            setReason(value);
            setRejectError('');
          }}
          multiline
          error={rejectError}
          editable={busyId === null}
          placeholder={t('approvals.rejectReasonPlaceholder')}
        />
        <View style={styles.rejectActions}>
          <Button label={t('common.cancel')} variant="secondary" disabled={busyId !== null} onPress={() => setRejecting(null)} />
          <Button label={t('approvals.rejectAction')} variant="danger" loading={rejecting !== null && busyId === rejecting._id} onPress={() => void submitReject()} />
        </View>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, paddingBottom: 48 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  section: { ...font.h2, marginTop: spacing.sm, marginBottom: spacing.md },
<<<<<<< HEAD
  loadError: { ...font.caption, color: colors.danger, marginBottom: spacing.md },
=======
>>>>>>> 1144c0f06cd697635bc8597701b8f17a10d3c6fc
  card: { marginBottom: spacing.md, gap: spacing.sm },
  project: { color: colors.primary, fontSize: 14, fontWeight: '800' },
  meta: { ...font.caption, marginTop: 2 },
  body: { ...font.body, marginTop: spacing.xs },
  message: { ...font.body, backgroundColor: colors.surfaceMuted, padding: spacing.md, borderRadius: 8 },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  action: { flex: 1 },
  statusRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  status: { color: colors.success, fontWeight: '800', textTransform: 'capitalize' },
  rejected: { color: colors.danger },
  rejectActions: { gap: spacing.sm, paddingBottom: spacing.lg },
});
