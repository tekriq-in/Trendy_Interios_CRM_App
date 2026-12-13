import { useCallback, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Redirect, useFocusEffect } from 'expo-router';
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
  requestedBy?: { name?: string; email?: string } | string;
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
};

function personName(person: ApprovalRow['requestedBy']): string | undefined {
  return typeof person === 'object' && person ? person.name ?? person.email : undefined;
}

function projectName(project: ApprovalRow['project']): string | undefined {
  return typeof project === 'object' && project ? project.title : undefined;
}

export default function ApprovalsScreen() {
  const { can } = usePermissions();
  const canDecide = can(PERMISSIONS.APPROVALS_DECIDE);
  const { t, i18n } = useTranslation();
  const isTamil = i18n.resolvedLanguage?.startsWith('ta') ?? i18n.language.startsWith('ta');
  const { toast, show: showToast, hide: hideToast } = useToast();
  const [approvals, setApprovals] = useState<ApprovalRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<ApprovalRow | null>(null);
  const [reason, setReason] = useState('');
  const [rejectError, setRejectError] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await api.get<ApprovalRow[]>('/approvals');
      setApprovals(response.data);
      setLoadError(false);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!canDecide) return undefined;
      void load();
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

  if (!canDecide) return <Redirect href="/(app)/home" />;

  return (
    <View style={styles.root}>
      <Toast message={toast.message} kind={toast.kind} visible={toast.visible} onHide={hideToast} />
      <ScreenHeader title={t('approvals.title')} />
      {loading ? (
        <View style={styles.loading}><Text style={font.body}>{t('approvals.loading')}</Text></View>
      ) : loadError && approvals.length === 0 ? (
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
          {pending.length === 0 ? (
            <EmptyState icon="checkmark-done-outline" title={t('approvals.noPending')} />
          ) : (
            <>
              <Text style={styles.section}>{t('approvals.pending', { count: pending.length })}</Text>
              {pending.map((item) => (
                <Card key={item._id} style={styles.card}>
                  {projectName(item.project) ? <Text style={styles.project}>{projectName(item.project)}</Text> : null}
                  <Text style={[font.h3, isTamil && styles.tamilHeading]}>{t(APPROVAL_KIND_KEYS[item.kind] ?? 'approvals.kinds.other')}</Text>
                  {personName(item.requestedBy)
                    ? <Text style={[styles.meta, isTamil && styles.tamilText]}>{t('approvals.requestedBy', { name: personName(item.requestedBy) })}</Text>
                    : null}
                  {item.rawNotes ? <Text style={[styles.body, isTamil && styles.tamilText]}>{item.rawNotes}</Text> : null}
                  {item.generatedMessage ? <Text style={[styles.message, isTamil && styles.tamilText]}>{item.generatedMessage}</Text> : null}
                  {typeof item.linkedDocument === 'object' && item.linkedDocument?.fileName
                    ? <Text style={[styles.meta, isTamil && styles.tamilText]}>{t('approvals.document', { fileName: item.linkedDocument.fileName })}</Text>
                    : null}
                  <View style={[styles.actions, isTamil && styles.actionsTamil]}>
                    <View style={[styles.action, isTamil && styles.actionTamil]}><Button label={t('approvals.reject')} variant="secondary" disabled={busyId === item._id} onPress={() => openReject(item)} /></View>
                    <View style={[styles.action, isTamil && styles.actionTamil]}><Button label={t('approvals.approve')} icon="checkmark" loading={busyId === item._id} onPress={() => void decide(item, 'approve')} /></View>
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
                  <View style={[styles.statusRow, isTamil && styles.statusColumn]}>
                    <Text style={[font.h3, isTamil && styles.tamilHeading]}>{t(APPROVAL_KIND_KEYS[item.kind] ?? 'approvals.kinds.other')}</Text>
                    <Text style={[styles.status, isTamil && styles.tamilStatus, item.status === 'rejected' && styles.rejected]}>
                      {t(`approvals.status.${item.status}`)}
                    </Text>
                  </View>
                  {personName(item.requestedBy)
                    ? <Text style={[styles.meta, isTamil && styles.tamilText]}>{t('approvals.requestedBy', { name: personName(item.requestedBy) })}</Text>
                    : null}
                  {item.rejectionReason ? <Text style={[styles.body, isTamil && styles.tamilText]}>{item.rejectionReason}</Text> : null}
                </Card>
              ))}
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
        <View style={[styles.rejectActions, isTamil && styles.rejectActionsTamil]}>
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
  card: { marginBottom: spacing.md, gap: spacing.sm },
  project: { color: colors.primary, fontSize: 14, fontWeight: '800' },
  meta: { ...font.caption, marginTop: 2 },
  body: { ...font.body, marginTop: spacing.xs },
  message: { ...font.body, backgroundColor: colors.surfaceMuted, padding: spacing.md, borderRadius: 8 },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm },
  actionsTamil: { flexDirection: 'column' },
  action: { flex: 1 },
  actionTamil: { flex: 0, alignSelf: 'stretch' },
  statusRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  statusColumn: { flexDirection: 'column', alignItems: 'flex-start', gap: spacing.xs },
  status: { color: colors.success, fontWeight: '800', textTransform: 'capitalize' },
  rejected: { color: colors.danger },
  tamilHeading: { fontSize: 15, lineHeight: 23, flexShrink: 1 },
  tamilStatus: { fontSize: 14, lineHeight: 21 },
  tamilText: { fontSize: 15, lineHeight: 23, alignSelf: 'stretch', flexShrink: 1 },
  rejectActions: { gap: spacing.sm, paddingBottom: spacing.lg },
  rejectActionsTamil: { flexDirection: 'column' },
});
