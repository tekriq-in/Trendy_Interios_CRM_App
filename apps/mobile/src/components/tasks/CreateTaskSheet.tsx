import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Ionicons } from '@expo/vector-icons';
import { api, describeApiError } from '../../services/api';
import { Button, Chip, Sheet, TextField } from '../ui';
import { colors, font, radius, spacing, size } from '../../theme';

export interface ProjectOption {
  _id: string;
  title: string;
  currentStage?: { _id?: string; name?: string } | string;
}

export type DueChoice = 'none' | 'today' | 'tomorrow' | 'in3' | 'week';
interface DepartmentOption { _id: string; name: string; order: number; }
interface EmployeeOption { _id: string; name: string; email?: string; }
type DropdownName = 'project' | 'department' | 'employee' | null;

interface Props {
  visible: boolean;
  onClose: () => void;
  projects: ProjectOption[];
  /** The signed-in user: employee-created tasks are assigned to them. */
  userId: string | null;
  /** Admins can assign tasks across projects and departments. */
  canAssignToOthers?: boolean;
  /** Department Heads may assign only within this authenticated department. */
  departmentHeadDepartmentId?: string | null;
  onCreated: () => void;
}

export function dueDate(choice: DueChoice): string | undefined {
  if (choice === 'none') return undefined;
  const days = { today: 0, tomorrow: 1, in3: 3, week: 7 }[choice];
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(18, 0, 0, 0);
  return d.toISOString();
}

function calendarDate(date: Date): string {
  const value = new Date(date);
  value.setHours(18, 0, 0, 0);
  return value.toISOString();
}

function stageId(p: ProjectOption) {
  return typeof p.currentStage === 'object' ? p.currentStage?._id : p.currentStage;
}

function localDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function CalendarPicker({ visible, value, onChange, onClose }: { visible: boolean; value: Date | null; onChange: (date: Date | null) => void; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const today = localDay(new Date());
  const [month, setMonth] = useState(() => new Date((value ?? today).getFullYear(), (value ?? today).getMonth(), 1));
  useEffect(() => {
    if (value) setMonth(new Date(value.getFullYear(), value.getMonth(), 1));
  }, [value]);

  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells: (Date | null)[] = [...Array(offset).fill(null)];
  for (let day = 1; day <= daysInMonth; day++) cells.push(new Date(month.getFullYear(), month.getMonth(), day));
  while (cells.length % 7) cells.push(null);
  const locale = i18n.language === 'ta' ? 'ta-IN' : 'en-IN';
  const monthLabel = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(month);
  const weekdays = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(new Date(2024, 0, 1 + i)));

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
    <View style={styles.calendarBackdrop}>
    <View style={styles.calendar}>
      <View style={styles.calendarHeader}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('tasks.previousMonth')} onPress={() => setMonth((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1))} style={styles.monthButton}>
          <Ionicons name="chevron-back" size={20} color={colors.text} />
        </Pressable>
        <Text style={styles.monthTitle}>{monthLabel}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t('tasks.nextMonth')} onPress={() => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1))} style={styles.monthButton}>
          <Ionicons name="chevron-forward" size={20} color={colors.text} />
        </Pressable>
      </View>
      <View style={styles.calendarGrid}>
        {weekdays.map((day, index) => <Text key={`weekday-${index}`} style={styles.weekday}>{day}</Text>)}
        {cells.map((date, index) => {
          if (!date) return <View key={`blank-${index}`} style={styles.dayCell} />;
          const selected = !!value && localDay(value).getTime() === date.getTime();
          const past = date.getTime() < today.getTime();
          return (
            <Pressable
              key={date.toISOString()}
              disabled={past}
              accessibilityRole="button"
              accessibilityState={{ selected, disabled: past }}
              accessibilityLabel={new Intl.DateTimeFormat(locale, { dateStyle: 'full' }).format(date)}
              onPress={() => { onChange(date); onClose(); }}
              style={[styles.dayCell, selected && styles.selectedDay, past && styles.pastDay]}
            >
              <Text style={[styles.dayText, selected && styles.selectedDayText, past && styles.pastDayText]}>{date.getDate()}</Text>
            </Pressable>
          );
        })}
      </View>
      <View style={styles.dateActions}>
        {value ? <Chip label={t('tasks.clearDate')} onPress={() => { onChange(null); onClose(); }} /> : <Text style={styles.selectedDate}>{t('tasks.noDateSelected')}</Text>}
        <Chip label={t('common.cancel')} onPress={onClose} />
      </View>
    </View>
    </View>
    </Modal>
  );
}

/** Create a task. Admins choose its project, department, employee and calendar date. */
export function CreateTaskSheet({ visible, onClose, projects, userId, canAssignToOthers = false, departmentHeadDepartmentId, onCreated }: Props) {
  const { t, i18n } = useTranslation();
  const isDepartmentHead = Boolean(departmentHeadDepartmentId);
  const canAssignTasks = canAssignToOthers || isDepartmentHead;
  const [projectId, setProjectId] = useState('');
  const [title, setTitle] = useState('');
  const [dueDateValue, setDueDateValue] = useState<Date | null>(null);
  const [datePickerVisible, setDatePickerVisible] = useState(false);
  const [assignmentMode, setAssignmentMode] = useState(false);
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [departmentId, setDepartmentId] = useState('');
  const [assignedToId, setAssignedToId] = useState('');
  const [loadingDepartments, setLoadingDepartments] = useState(false);
  const [loadingEmployees, setLoadingEmployees] = useState(false);
  const [dropdown, setDropdown] = useState<DropdownName>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const defaultProjectId = projects.length === 1 ? projects[0]._id : '';
  const defaultProjectStage = projects.length === 1 ? stageId(projects[0]) ?? '' : '';

  useEffect(() => {
    if (!visible) return;
    setProjectId(defaultProjectId);
    setTitle('');
    setDueDateValue(null);
    setDatePickerVisible(false);
    setAssignmentMode(canAssignTasks);
    setDepartmentId(departmentHeadDepartmentId ?? (canAssignTasks ? defaultProjectStage : ''));
    setAssignedToId('');
    setEmployees([]);
    setDropdown(null);
    setError('');
  }, [visible, defaultProjectId, defaultProjectStage, canAssignTasks, departmentHeadDepartmentId]);

  useEffect(() => {
    if (!visible || !canAssignTasks) return;
    let cancelled = false;
    setLoadingDepartments(true);
    api.get<DepartmentOption[]>('/departments')
      .then((res) => { if (!cancelled) setDepartments(res.data); })
      .catch(() => { if (!cancelled) setError(t('tasks.loadDepartmentsFailed')); })
      .finally(() => { if (!cancelled) setLoadingDepartments(false); });
    return () => { cancelled = true; };
  }, [visible, canAssignTasks, t]);

  useEffect(() => {
    if (!visible || !canAssignTasks || !assignmentMode || !projectId || !departmentId) {
      setEmployees([]);
      setAssignedToId('');
      return;
    }
    let cancelled = false;
    setLoadingEmployees(true);
    setEmployees([]);
    setAssignedToId('');
    api.get<EmployeeOption[]>(`/projects/${projectId}/task-assignees`, { params: { departmentId } })
      .then((res) => { if (!cancelled) setEmployees(res.data); })
      .catch(() => { if (!cancelled) setError(t('tasks.loadEmployeesFailed')); })
      .finally(() => { if (!cancelled) setLoadingEmployees(false); });
    return () => { cancelled = true; };
  }, [visible, canAssignTasks, assignmentMode, projectId, departmentId, t]);

  const project = projects.find((p) => p._id === projectId);
  const projectDepartmentId = project ? stageId(project) : undefined;
  const projectDepartments = isDepartmentHead
    ? departments.filter((d) => d._id === departmentHeadDepartmentId)
    : departments.filter((d) => d._id === projectDepartmentId);
  const department = projectDepartments.find((d) => d._id === departmentId);
  const employee = employees.find((e) => e._id === assignedToId);

  function selectProject(id: string) {
    setProjectId(id);
    const selected = projects.find((p) => p._id === id);
    setDepartmentId(isDepartmentHead ? departmentHeadDepartmentId ?? '' : selected ? stageId(selected) ?? '' : '');
    setAssignedToId('');
    setEmployees([]);
    setDropdown(null);
    setError('');
  }

  async function save() {
    if (!project) { setError(t('tasks.pickProject')); return; }
    if (!title.trim()) { setError(t('tasks.titleRequired')); return; }
    const chosenDepartmentId = assignmentMode ? departmentId : stageId(project);
    const chosenAssigneeId = assignmentMode ? assignedToId : userId;
    if (!chosenDepartmentId || !chosenAssigneeId) {
      setError(assignmentMode ? t('tasks.pickDepartmentAndEmployee') : t('blocker.failed'));
      return;
    }
    setSaving(true);
    setError('');
    try {
      await api.post(`/projects/${project._id}/tasks`, {
        title: title.trim(),
        departmentId: chosenDepartmentId,
        assignedToId: chosenAssigneeId,
        dueDate: dueDateValue ? calendarDate(dueDateValue) : undefined,
      });
      onCreated();
      onClose();
    } catch (err) {
      const msg = describeApiError(err, t('blocker.failed'));
      setError(msg === 'offline' ? t('common.checkConnection') : msg);
    } finally {
      setSaving(false);
    }
  }

  const locale = i18n.language === 'ta' ? 'ta-IN' : 'en-IN';

  return (
    <Sheet visible={visible} title={t('tasks.add')} onClose={onClose} scrollViewStyle={styles.formScroll}>
      <TextField compact label={t('tasks.taskTitle')} value={title} onChangeText={setTitle} maxLength={200} />
      <Text style={styles.label}>{t('tasks.project')}</Text>
      {assignmentMode ? (
        <Dropdown
          value={project?.title ?? ''}
          placeholder={t('tasks.selectProject')}
          expanded={dropdown === 'project'}
          loading={false}
          onPress={() => setDropdown(dropdown === 'project' ? null : 'project')}
        >
          {projects.map((p) => <DropdownOption key={p._id} label={p.title} selected={projectId === p._id} onPress={() => selectProject(p._id)} />)}
          {projects.length === 0 ? <Text style={styles.emptyOption}>{t('tasks.noProjects')}</Text> : null}
        </Dropdown>
      ) : (
        <View style={styles.chips}>{projects.map((p) => <Chip key={p._id} label={p.title} selected={projectId === p._id} onPress={() => setProjectId(p._id)} />)}</View>
      )}

      {assignmentMode ? (
        <>
          {canAssignTasks ? <Pressable accessibilityRole="button" onPress={() => { setAssignmentMode(false); setDepartmentId(''); setAssignedToId(''); setEmployees([]); setDropdown(null); }} style={styles.assignmentLink}><Ionicons name="arrow-back" size={17} color={colors.primary} /><Text style={styles.assignmentLinkText}>{t('tasks.myTaskMode')}</Text></Pressable> : null}
          <Text style={styles.label}>{t('tasks.department')}</Text>
          <Dropdown
            value={department?.name ?? ''}
            placeholder={!projectId ? t('tasks.chooseProjectFirst') : projectDepartments.length ? t('tasks.selectDepartment') : t('tasks.noDepartmentsForProject')}
            expanded={dropdown === 'department'}
            loading={loadingDepartments}
            disabled={!projectId || !projectDepartments.length || loadingDepartments || isDepartmentHead}
            onPress={() => setDropdown(dropdown === 'department' ? null : 'department')}
          >
            {projectDepartments.map((d) => <DropdownOption key={d._id} label={d.name} selected={departmentId === d._id} onPress={() => { setDepartmentId(d._id); setAssignedToId(''); setDropdown(null); setError(''); }} />)}
          </Dropdown>
          <Text style={styles.label}>{t('tasks.assignedTo')}</Text>
          <Dropdown
            value={employee?.name ?? ''}
            placeholder={!departmentId ? t('tasks.chooseDepartmentFirst') : loadingEmployees ? t('common.loading') : t('tasks.selectEmployee')}
            expanded={dropdown === 'employee'}
            loading={loadingEmployees}
            disabled={!departmentId || loadingEmployees}
            onPress={() => setDropdown(dropdown === 'employee' ? null : 'employee')}
          >
            {employees.map((e) => <DropdownOption key={e._id} label={e.name} selected={assignedToId === e._id} onPress={() => { setAssignedToId(e._id); setDropdown(null); setError(''); }} />)}
            {departmentId && !loadingEmployees && employees.length === 0 ? <Text style={styles.emptyOption}>{t('tasks.noEmployees')}</Text> : null}
          </Dropdown>
        </>
      ) : null}

      {!assignmentMode && canAssignTasks ? <Pressable accessibilityRole="button" onPress={() => { setAssignmentMode(true); setDepartmentId(isDepartmentHead ? departmentHeadDepartmentId ?? '' : ''); setAssignedToId(''); setError(''); }} style={styles.assignmentLink}><Ionicons name="person-add-outline" size={17} color={colors.primary} /><Text style={styles.assignmentLinkText}>{t('tasks.assignToEmployee')}</Text></Pressable> : null}

      <Text style={styles.label}>{t('tasks.dueDate')}</Text>
      <View style={styles.dateInputRow}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('tasks.selectDueDate')} onPress={() => setDatePickerVisible(true)} style={styles.dateInput}>
          <Ionicons name="calendar-outline" size={19} color={colors.textSubtle} />
          <Text numberOfLines={1} style={[styles.dateInputText, !dueDateValue && styles.placeholder]}>{dueDateValue ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(dueDateValue) : t('tasks.selectDueDate')}</Text>
        </Pressable>
        {dueDateValue ? <Pressable accessibilityRole="button" accessibilityLabel={t('tasks.clearDate')} onPress={() => setDueDateValue(null)} style={styles.clearDate}><Ionicons name="close-circle" size={21} color={colors.textSubtle} /></Pressable> : null}
      </View>
      <CalendarPicker visible={datePickerVisible} value={dueDateValue} onChange={setDueDateValue} onClose={() => setDatePickerVisible(false)} />

      {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : null}
      <Button label={t('tasks.create')} icon="add" onPress={save} loading={saving} />
    </Sheet>
  );
}

function Dropdown({ value, placeholder, expanded, loading, disabled = false, onPress, children }: {
  value: string; placeholder: string; expanded: boolean; loading: boolean; disabled?: boolean; onPress: () => void; children: ReactNode;
}) {
  return (
    <View style={styles.dropdownWrap}>
      <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityState={{ disabled, expanded }} style={[styles.dropdown, disabled && styles.dropdownDisabled]}>
        <Text numberOfLines={1} style={[styles.dropdownText, !value && styles.placeholder]}>{loading ? '…' : value || placeholder}</Text>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={20} color={colors.textSubtle} />
      </Pressable>
      {expanded ? <View style={styles.options}>{children}</View> : null}
    </View>
  );
}

function DropdownOption({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected }} style={[styles.option, selected && styles.selectedOption]}>
      <Text style={[styles.optionText, selected && styles.selectedOptionText]}>{label}</Text>
      {selected ? <Ionicons name="checkmark" size={18} color={colors.primary} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  formScroll: { flexShrink: 1 },
  label: { ...font.label, marginBottom: spacing.xs },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.md },
  dropdownWrap: { marginBottom: spacing.md },
  dropdown: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, paddingHorizontal: spacing.md, borderWidth: 1.5, borderColor: colors.borderStrong, borderRadius: radius.md, backgroundColor: colors.surface },
  dropdownDisabled: { backgroundColor: colors.surfaceMuted, opacity: 0.75 },
  dropdownText: { ...font.body, flex: 1 },
  placeholder: { color: colors.textSubtle },
  options: { marginTop: spacing.xs, maxHeight: 190, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.surface },
  option: { minHeight: size.minTap, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  selectedOption: { backgroundColor: colors.primarySoft },
  optionText: { ...font.body, flex: 1, paddingVertical: spacing.sm },
  selectedOptionText: { color: colors.primary, fontWeight: '700' },
  emptyOption: { ...font.caption, padding: spacing.md, textAlign: 'center' },
  assignmentLink: { minHeight: 40, flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: spacing.xs, marginBottom: spacing.md },
  assignmentLinkText: { ...font.label, color: colors.primary },
  dateInputRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.md },
  dateInput: { minHeight: 44, flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, borderWidth: 1.5, borderColor: colors.borderStrong, borderRadius: radius.md, backgroundColor: colors.surface },
  dateInputText: { ...font.body, flex: 1 },
  clearDate: { width: size.minTap, height: size.minTap, alignItems: 'center', justifyContent: 'center' },
  calendarBackdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: spacing.lg, backgroundColor: colors.overlay },
  calendar: { width: '100%', maxWidth: 380, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: spacing.md, backgroundColor: colors.surface, elevation: 8 },
  calendarHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.xs },
  monthButton: { width: size.minTap, height: size.minTap, alignItems: 'center', justifyContent: 'center' },
  monthTitle: { ...font.bodyStrong },
  calendarGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  weekday: { width: '14.2857%', textAlign: 'center', color: colors.textSubtle, fontSize: 12, fontWeight: '700', paddingVertical: spacing.xs },
  dayCell: { width: '14.2857%', minHeight: 38, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md },
  selectedDay: { backgroundColor: colors.primary },
  pastDay: { opacity: 0.35 },
  dayText: { ...font.caption, color: colors.text },
  selectedDayText: { color: colors.onPrimary, fontWeight: '800' },
  pastDayText: { color: colors.textSubtle },
  dateActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, marginTop: spacing.sm },
  selectedDate: { ...font.caption, color: colors.text },
  error: { color: colors.danger, fontSize: 15, fontWeight: '600', backgroundColor: colors.dangerSoft, padding: 12, borderRadius: radius.md, marginBottom: spacing.md },
});
