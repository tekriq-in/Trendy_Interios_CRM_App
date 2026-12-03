import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { api, describeApiError } from '../../services/api';
import { Button, Chip, Sheet, TextField } from '../ui';
import { colors, font, radius, spacing } from '../../theme';
import { dueDate, type DueChoice } from './CreateTaskSheet';
import type { TaskRow } from '../project/TaskCard';

type EditDueChoice = 'keep' | DueChoice;

interface Props {
  visible: boolean;
  task: TaskRow | null;
  onClose: () => void;
  onSaved: () => void;
}

export function EditTaskSheet({ visible, task, onClose, onSaved }: Props) {
  const { t } = useTranslation();
  const [title, setTitle] = useState('');
  const [due, setDue] = useState<EditDueChoice>('none');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!visible || !task) return;
    setTitle(task.title);
    setDue(task.dueDate ? 'keep' : 'none');
    setError('');
  }, [visible, task]);

  async function save() {
    if (!task) return;
    if (!title.trim()) {
      setError(t('tasks.titleRequired'));
      return;
    }

    const update: { title: string; dueDate?: string | null } = { title: title.trim() };
    if (due !== 'keep') {
      update.dueDate = due === 'none' ? null : dueDate(due);
    }

    setSaving(true);
    setError('');
    try {
      await api.patch(`/tasks/${task._id}`, update);
      onSaved();
      onClose();
    } catch (err) {
      const message = describeApiError(err, t('tasks.updateFailed'));
      setError(message === 'offline' ? t('common.checkConnection') : message);
    } finally {
      setSaving(false);
    }
  }

  const dueOptions: { key: EditDueChoice; label: string }[] = [
    ...(task?.dueDate ? [{ key: 'keep' as const, label: t('tasks.keepDueDate') }] : []),
    { key: 'none', label: t('tasks.dueNone') },
    { key: 'today', label: t('tasks.dueToday') },
    { key: 'tomorrow', label: t('tasks.dueTomorrow') },
    { key: 'in3', label: t('tasks.dueIn3') },
    { key: 'week', label: t('tasks.dueWeek') },
  ];

  return (
    <Sheet visible={visible} title={t('tasks.edit')} onClose={onClose}>
      <TextField
        label={t('tasks.taskTitle')}
        value={title}
        onChangeText={setTitle}
        maxLength={200}
      />
      <Text style={styles.label}>{t('tasks.dueDate')}</Text>
      <View style={styles.chips}>
        {dueOptions.map((option) => (
          <Chip
            key={option.key}
            label={option.label}
            selected={due === option.key}
            onPress={() => setDue(option.key)}
          />
        ))}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Button label={t('tasks.saveChanges')} icon="checkmark" onPress={save} loading={saving} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  label: { ...font.label, marginBottom: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.lg },
  error: {
    color: colors.danger,
    fontSize: 15,
    fontWeight: '600',
    backgroundColor: colors.dangerSoft,
    padding: 12,
    borderRadius: radius.md,
    marginBottom: spacing.md,
  },
});
