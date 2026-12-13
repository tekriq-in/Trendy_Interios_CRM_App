import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card } from '../ui';
import { colors, font, spacing, taskStatusTone } from '../../theme';

export interface TaskRow {
  _id: string;
  title: string;
  status: string;
  dueDate?: string;
  assignedTo?: { name?: string } | string;
  photos?: string[];
}

interface TaskCardProps {
  task: TaskRow;
  busy?: boolean;
  /** Hide the action buttons for users without the tasks:edit permission. */
  canEdit?: boolean;
  /** Shown above the title when the card is listed outside its project (Tasks tab). */
  projectTitle?: string;
  /** Enable the Tasks-page Tamil action layout without changing project-detail cards. */
  fitTamilActions?: boolean;
  onStart: () => void;
  onDone: () => void;
  onPhoto: () => void;
}

function formatDue(iso: string | undefined, locale: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  // The SOW asks for Indian date formats shown in IST.
  return d.toLocaleDateString(locale === 'ta' ? 'ta-IN' : 'en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/**
 * One task with the actions a worker needs: start, add a photo, mark done.
 * Buttons are full 52dp and labelled, never icon-only, so they are readable
 * and tappable with a work-worn hand.
 */
export function TaskCard({ task, busy = false, canEdit = true, projectTitle, fitTamilActions = false, onStart, onDone, onPhoto }: TaskCardProps) {
  const { t, i18n } = useTranslation();
  const { width } = useWindowDimensions();
  const isTamil = i18n.resolvedLanguage?.startsWith('ta') ?? i18n.language.startsWith('ta');
  const useCompactTamilActions = isTamil && fitTamilActions;
  const stackTamilActions = useCompactTamilActions && width < 380;
  const due = formatDue(task.dueDate, i18n.language);
  const assignee = typeof task.assignedTo === 'object' ? task.assignedTo?.name : undefined;
  const photoCount = task.photos?.length ?? 0;
  const isDone = task.status === 'done';

  return (
    <Card style={styles.card}>
      {projectTitle ? (
        <Text style={[styles.project, isTamil && styles.projectTamil]} numberOfLines={isTamil ? undefined : 1}>
          {projectTitle}
        </Text>
      ) : null}
      <View style={styles.top}>
        <Text style={[styles.title, isTamil && styles.tamilTitle, isDone && styles.titleDone]}>{task.title}</Text>
        <Badge label={t(`status.${task.status}`, { defaultValue: task.status })} tone={taskStatusTone[task.status] ?? 'neutral'} />
      </View>
      <Text style={[styles.meta, isTamil && styles.tamilMeta]}>
        {[assignee, due ? t('project.due', { date: due }) : null, photoCount > 0 ? `${photoCount} ${t('task.photo').toLowerCase()}` : null]
          .filter(Boolean)
          .join('  ·  ')}
      </Text>

      {!isDone && canEdit ? (
        <View style={[styles.actions, isTamil && (stackTamilActions ? styles.actionsTamilStack : styles.actionsTamilGrid), useCompactTamilActions && styles.actionsTamilTaskGrid]}>
          {task.status === 'pending' ? (
            <View style={[styles.flex, isTamil && (stackTamilActions ? styles.actionFull : styles.actionHalf)]}>
              <Button
                label={t('task.start')}
                icon="play"
                iconSize={isTamil ? 20 : undefined}
                labelNumberOfLines={isTamil ? 1 : undefined}
                labelStyle={isTamil ? styles.tamilActionLabel : undefined}
                compact={isTamil}
                fitTamilLabel={useCompactTamilActions}
                variant="secondary"
                onPress={onStart}
                disabled={busy}
              />
            </View>
          ) : null}
          <View style={[styles.flex, isTamil && (stackTamilActions || (useCompactTamilActions && task.status !== 'pending') ? styles.actionFull : styles.actionHalf)]}>
            <Button
              label={t('task.photo')}
              icon="camera"
              iconSize={isTamil ? 20 : undefined}
              labelNumberOfLines={isTamil ? 1 : undefined}
              labelStyle={isTamil ? styles.tamilActionLabel : undefined}
              compact={isTamil}
              fitTamilLabel={useCompactTamilActions}
              variant="secondary"
              onPress={onPhoto}
              disabled={busy}
            />
          </View>
          <View style={[styles.flex, isTamil && styles.actionFull]}>
            <Button
              label={t('task.markDone')}
              icon="checkmark"
              iconSize={isTamil ? 20 : undefined}
              labelNumberOfLines={isTamil ? 1 : undefined}
              labelStyle={isTamil ? styles.tamilActionLabel : undefined}
              compact={isTamil}
              fitTamilLabel={useCompactTamilActions}
              onPress={onDone}
              loading={busy}
            />
          </View>
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: spacing.md },
  project: { color: colors.primary, fontSize: 13, fontWeight: '800', marginBottom: 6 },
  projectTamil: { fontSize: 12, lineHeight: 18 },
  top: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.md },
  title: { ...font.h3, flex: 1 },
  tamilTitle: { flex: 1, minWidth: 0, fontSize: 16, lineHeight: 23 },
  titleDone: { color: colors.textSubtle, textDecorationLine: 'line-through' },
  meta: { ...font.caption, marginTop: 6 },
  tamilMeta: { fontSize: 13, lineHeight: 20, flexShrink: 1 },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  actionsTamilGrid: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch' },
  actionsTamilStack: { flexDirection: 'column' },
  actionsTamilTaskGrid: { gap: spacing.sm },
  flex: { flex: 1 },
  actionHalf: { flex: 0, width: '48%' },
  actionFull: { flex: 0, width: '100%' },
  tamilActionLabel: { fontSize: 15, lineHeight: 21, textAlign: 'center', flexShrink: 1, alignSelf: 'stretch' },
});
