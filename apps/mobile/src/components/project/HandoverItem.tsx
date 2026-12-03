import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import * as WebBrowser from 'expo-web-browser';
import { Badge, Button, Card, Sheet } from '../ui';
import { colors, font, handoverStatusTone, spacing } from '../../theme';

interface HandoverProofFile {
  _id: string;
  fileName: string;
  driveLink: string;
  mimeType: string;
}

export interface HandoverRow {
  _id: string;
  status: string;
  notes?: string;
  rejectionReason?: string;
  fromDepartment?: { name?: string };
  toDepartment?: { name?: string };
  raisedBy?: { _id?: string; name?: string; role?: string | { name?: string } };
  confirmedBy?: string | { _id?: string };
  acceptedBy?: string | { _id?: string };
  project?: { _id?: string; title?: string };
  proofFiles?: HandoverProofFile[];
  createdAt?: string;
}

interface HandoverItemProps {
  handover: HandoverRow;
  canConfirm: boolean;
  canAccept: boolean;
  currentUserId: string | null;
  busy?: boolean;
  /** Show the project's name above the route (for the cross-project inbox). */
  showProject?: boolean;
  onConfirm: () => void;
  onAccept: () => void;
  onReject: () => void;
}

/**
 * Shows the available review action for a handover. Review controls require the
 * matching permission and are hidden from the person who raised the request.
 */
export function HandoverItem({ handover, canConfirm, canAccept, currentUserId, busy = false, showProject = false, onConfirm, onAccept, onReject }: HandoverItemProps) {
  const { t } = useTranslation();
  const [showProofs, setShowProofs] = useState(false);
  const proofs = handover.proofFiles ?? [];
  const raisedById = handover.raisedBy?._id?.trim().toLowerCase();
  const raisedByRole = typeof handover.raisedBy?.role === 'string'
    ? handover.raisedBy.role
    : handover.raisedBy?.role?.name;
  const raisedByLabel = handover.raisedBy?.name
    ? raisedByRole
      ? `${handover.raisedBy.name} · ${raisedByRole}`
      : handover.raisedBy.name
    : undefined;
  const confirmedById = referenceId(handover.confirmedBy);
  const acceptedById = referenceId(handover.acceptedBy);
  const viewerId = currentUserId?.trim().toLowerCase();
  const isRaisedByViewer = Boolean(viewerId && raisedById && raisedById === viewerId);
  const canReview = Boolean(viewerId && raisedById && !isRaisedByViewer);
  const approvalLabel = handover.status === 'accepted' && Boolean(acceptedById && raisedById && acceptedById === raisedById)
    ? t('handover.autoApproved')
    : handover.status === 'accepted' && confirmedById && acceptedById === confirmedById
      ? t('handover.approved')
      : t(`handover.${handover.status}`, { defaultValue: handover.status });
  const draftLabel = isRaisedByViewer
    ? canConfirm
      ? t('handover.waitingForAnotherReviewer')
      : t('handover.draft')
    : canConfirm && canReview
      ? t('handover.needsYourConfirmation')
      : t('handover.draft');

  function openProofs() {
    if (proofs.length === 1 && proofs[0].driveLink) {
      void WebBrowser.openBrowserAsync(proofs[0].driveLink);
      return;
    }
    setShowProofs(true);
  }

  return (
    <Card style={styles.card}>
      {showProject && handover.project?.title ? (
        <Text style={styles.project} numberOfLines={1}>
          {handover.project.title}
        </Text>
      ) : null}
      <View style={styles.route}>
        <Text style={styles.dept} numberOfLines={1}>
          {handover.fromDepartment?.name ?? '?'}
        </Text>
        <Ionicons name="arrow-forward" size={18} color={colors.textSubtle} />
        <Text style={styles.dept} numberOfLines={1}>
          {handover.toDepartment?.name ?? '?'}
        </Text>
      </View>

      <View style={styles.badgeRow}>
        <Badge
          label={handover.status === 'draft' ? draftLabel : approvalLabel}
          tone={handoverStatusTone[handover.status] ?? 'neutral'}
        />
        {proofs.length > 0 ? (
          <Pressable
            style={styles.proof}
            onPress={openProofs}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel={`${t('handover.proofTitle')} (${proofs.length})`}
          >
            <Ionicons name="images-outline" size={16} color={colors.textSubtle} />
            <Text style={font.caption}>{proofs.length}</Text>
          </Pressable>
        ) : null}
      </View>

      {raisedByLabel ? <Text style={styles.meta}>{t('handover.raisedBy', { name: raisedByLabel })}</Text> : null}
      {handover.notes ? <Text style={styles.notes}>{handover.notes}</Text> : null}
      {handover.status === 'rejected' && handover.rejectionReason ? (
        <Text style={styles.rejected}>{handover.rejectionReason}</Text>
      ) : null}

      {handover.status === 'draft' && canConfirm && canReview ? (
        <View style={styles.actionsRow}>
          <View style={styles.flex}>
            <Button label={t('handover.reject')} variant="secondary" onPress={onReject} disabled={busy} />
          </View>
          <View style={styles.flex}>
            <Button label={t('handover.confirm')} icon="checkmark" onPress={onConfirm} loading={busy} />
          </View>
        </View>
      ) : null}
      {handover.status === 'confirmed' && canAccept && canReview ? (
        <View style={styles.actionsRow}>
          <View style={styles.flex}>
            <Button label={t('handover.reject')} variant="secondary" onPress={onReject} disabled={busy} />
          </View>
          <View style={styles.flex}>
            <Button label={t('handover.accept')} icon="checkmark" onPress={onAccept} loading={busy} />
          </View>
        </View>
      ) : null}

      <Sheet visible={showProofs} title={t('handover.proofTitle')} onClose={() => setShowProofs(false)}>
        {proofs.map((proof, index) => (
          <Card
            key={proof._id}
            style={styles.proofFile}
            onPress={() => {
              setShowProofs(false);
              void WebBrowser.openBrowserAsync(proof.driveLink);
            }}
            accessibilityLabel={proof.fileName || `${t('handover.proofTitle')} ${index + 1}`}
          >
            <View style={styles.proofFileRow}>
              <Ionicons name="image-outline" size={20} color={colors.primary} />
              <Text style={styles.proofFileName} numberOfLines={1}>
                {proof.fileName || `${t('handover.proofTitle')} ${index + 1}`}
              </Text>
              <Text style={styles.view}>{t('project.view')}</Text>
            </View>
          </Card>
        ))}
      </Sheet>
    </Card>
  );
}

function referenceId(reference: string | { _id?: string } | undefined): string | undefined {
  const id = typeof reference === 'string' ? reference : reference?._id;
  return id?.trim().toLowerCase();
}

const styles = StyleSheet.create({
  card: { marginBottom: spacing.md },
  project: { color: colors.primary, fontSize: 13, fontWeight: '800', marginBottom: 6 },
  route: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  dept: { ...font.h3, flexShrink: 1 },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.sm },
  proof: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4, paddingHorizontal: 8 },
  proofFile: { marginBottom: spacing.sm },
  proofFileRow: { minHeight: 24, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  proofFileName: { ...font.body, flex: 1 },
  view: { color: colors.primary, fontSize: 14, fontWeight: '700' },
  meta: { ...font.caption, marginTop: spacing.sm },
  notes: { ...font.body, marginTop: spacing.sm },
  rejected: { color: colors.danger, fontSize: 15, fontWeight: '600', marginTop: spacing.sm },
  actionsRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  flex: { flex: 1 },
});
