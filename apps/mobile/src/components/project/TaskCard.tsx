import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Card } from '../ui';
import { colors, font, spacing, taskStatusTone } from '../../theme';

export interface TaskRow {
  _id: string;
  title: string;
  status: string;
  dueDate?: string;
  assignedTo?: { _id?: string; name?: string } | string;
  photos?: string[];
}

interface TaskCardProps {
  task: TaskRow;
  busy?: boolean;
  /** Hide the action buttons for users without the tasks:edit permission. */
  canEdit?: boolean;
  /** Task actions are available only to the current assignee. */
  canAct?: boolean;
  /** Shown above the title when the card is listed outside its project (Tasks tab). */
  projectTitle?: string;
  onStart: () => void;
  onDone: () => void;
  onPhoto: () => void;
  onEdit?: () => void;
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
export function TaskCard({ task, busy = false, canEdit = true, canAct = false, projectTitle, onStart, onDone, onPhoto, onEdit }: TaskCardProps) {
  const { t, i18n } = useTranslation();
  const due = formatDue(task.dueDate, i18n.language);
  const assignee = typeof task.assignedTo === 'object' ? task.assignedTo?.name : undefined;
  const photoCount = task.photos?.length ?? 0;
  const isDone = task.status === 'done';

  return (
    <Card style={styles.card}>
      {projectTitle ? (
        <Text style={styles.project} numberOfLines={1}>
          {projectTitle}
        </Text>
      ) : null}
      <View style={styles.top}>
        <Text style={[styles.title, isDone && styles.titleDone]}>{task.title}</Text>
        <View style={styles.statusGroup}>
          <Badge label={t(`status.${task.status}`, { defaultValue: task.status })} tone={taskStatusTone[task.status] ?? 'neutral'} />
          {task.status === 'pending' && canEdit && onEdit ? (
            <Pressable
              onPress={onEdit}
              disabled={busy}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t('tasks.edit')}
              style={styles.editButton}
            >
              <View style={styles.editIconBackground}>
                <Ionicons name="pencil" size={13} color={colors.primary} />
              </View>
            </Pressable>
          ) : null}
        </View>
      </View>
      <Text style={styles.meta}>
        {[assignee, due ? t('project.due', { date: due }) : null, photoCount > 0 ? `${photoCount} ${t('task.photo').toLowerCase()}` : null]
          .filter(Boolean)
          .join('  ·  ')}
      </Text>

      {!isDone && canEdit && canAct ? (
        <View style={styles.actions}>
          {task.status === 'pending' ? (
            <View style={styles.flex}>
              <Button label={t('task.start')} icon="play" variant="secondary" onPress={onStart} disabled={busy} />
            </View>
          ) : null}
          <View style={styles.flex}>
            <Button label={t('task.photo')} icon="camera" variant="secondary" onPress={onPhoto} disabled={busy} />
          </View>
          <View style={styles.flex}>
            <Button label={t('task.markDone')} icon="checkmark" onPress={onDone} loading={busy} />
          </View>
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: spacing.md },
  project: { color: colors.primary, fontSize: 13, fontWeight: '800', marginBottom: 6 },
  top: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.md },
  statusGroup: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  editButton: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editIconBackground: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: colors.primarySoft,
  },
  title: { ...font.h3, flex: 1 },
  titleDone: { color: colors.textSubtle, textDecorationLine: 'line-through' },
  meta: { ...font.caption, marginTop: 6 },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  flex: { flex: 1 },
});
