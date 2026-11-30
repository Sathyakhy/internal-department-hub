import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Copy,
  Diamond,
  Link2,
  Plus,
} from 'lucide-react';
import { addDaysIso, diffDaysInclusive } from '../../data/projectTemplates';
import { Project, Task, TaskStatus, User } from '../../types';
import {
  getTaskScheduleConflicts,
  isTaskOverdue,
  wouldCreateCircularDependency,
} from '../../utils/rbac';

interface MsProjectPlannerProps {
  project: Project;
  tasks: Task[];
  users: User[];
  editable: boolean;
  onOpenTaskDrawer: (taskId: string) => void;
  onCreateTask: (task: Omit<Task, 'id' | 'updatedAt'>) => Task;
  onUpdateTask: (id: string, patch: Partial<Task>) => void;
  onDuplicateTask: (id: string) => void;
  onBulkUpdateTasks: (
    taskIds: string[],
    patch: Partial<Pick<Task, 'status' | 'assigneeId' | 'archived'>>
  ) => void;
  onNotify: (msg: string, type?: 'success' | 'info' | 'warning' | 'error') => void;
}

interface WbsRow {
  task: Task;
  wbs: string;
  depth: number;
  hasChildren: boolean;
  effectiveStart: string;
  effectiveFinish: string;
  effectiveDuration: number;
  effectiveProgress: number;
  isSummary: boolean;
  isMilestone: boolean;
}

type ZoomScale = 'day' | 'week' | 'month';

const ROW_HEIGHT = 38;

function getTaskProgress(task: Task): number {
  if (typeof task.progress === 'number' && Number.isFinite(task.progress)) {
    return Math.min(100, Math.max(0, Math.round(task.progress)));
  }
  if (task.status === 'done') return 100;
  if (task.status === 'in progress') return 50;
  return 0;
}

function getTaskDuration(task: Task): number {
  if (task.isMilestone) return 0;
  if (typeof task.durationDays === 'number' && Number.isFinite(task.durationDays)) {
    return Math.max(0, Math.round(task.durationDays));
  }
  return Math.max(1, diffDaysInclusive(task.startDate, task.dueDate));
}

function buildWbsRows(
  tasks: Task[],
  collapsedIds: Set<string>,
  parentId: string | null = null,
  depth = 0,
  prefix = ''
): WbsRow[] {
  const children = tasks
    .filter((t) => t.parentId === parentId)
    .sort((a, b) => a.order - b.order);

  const collectDescendants = (rootId: string): Task[] => {
    const out: Task[] = [];
    const queue = tasks.filter((t) => t.parentId === rootId);
    while (queue.length > 0) {
      const curr = queue.shift()!;
      out.push(curr);
      queue.push(...tasks.filter((t) => t.parentId === curr.id));
    }
    return out;
  };

  const rows: WbsRow[] = [];
  children.forEach((task, idx) => {
    const wbs = prefix ? `${prefix}.${idx + 1}` : `${idx + 1}`;
    const directKids = tasks.filter((k) => k.parentId === task.id);
    const hasChildren = directKids.length > 0;

    let effectiveStart = task.startDate;
    let effectiveFinish = task.dueDate;
    let effectiveDuration = getTaskDuration(task);
    let effectiveProgress = getTaskProgress(task);
    const isMilestone = !hasChildren && (Boolean(task.isMilestone) || effectiveDuration === 0);

    if (hasChildren) {
      const desc = collectDescendants(task.id);
      const starts = desc.map((d) => d.startDate).filter(Boolean).sort();
      const ends = desc.map((d) => d.dueDate).filter(Boolean).sort();
      if (starts.length > 0) effectiveStart = starts[0];
      if (ends.length > 0) effectiveFinish = ends[ends.length - 1];
      effectiveDuration = Math.max(1, diffDaysInclusive(effectiveStart, effectiveFinish));
      const leafNodes = desc.filter((d) => !tasks.some((k) => k.parentId === d.id));
      const sample = leafNodes.length > 0 ? leafNodes : desc;
      effectiveProgress = Math.round(
        sample.reduce((acc, item) => acc + getTaskProgress(item), 0) / Math.max(1, sample.length)
      );
    }

    rows.push({
      task,
      wbs,
      depth,
      hasChildren,
      effectiveStart,
      effectiveFinish,
      effectiveDuration,
      effectiveProgress,
      isSummary: hasChildren,
      isMilestone,
    });

    if (hasChildren && !collapsedIds.has(task.id)) {
      rows.push(...buildWbsRows(tasks, collapsedIds, task.id, depth + 1, wbs));
    }
  });

  return rows;
}

export const MsProjectPlanner: React.FC<MsProjectPlannerProps> = ({
  project,
  tasks,
  users,
  editable,
  onOpenTaskDrawer,
  onCreateTask,
  onUpdateTask,
  onDuplicateTask,
  onBulkUpdateTasks,
  onNotify,
}) => {
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [zoom, setZoom] = useState<ZoomScale>('day');
  const [autoSchedule, setAutoSchedule] = useState(true);
  const [predPopoverTaskId, setPredPopoverTaskId] = useState<string | null>(null);
  const [quickTitle, setQuickTitle] = useState('');
  const [addingSubtaskFor, setAddingSubtaskFor] = useState<string | null>(null);
  const [subtaskTitle, setSubtaskTitle] = useState('');
  const [bulkStatus, setBulkStatus] = useState<TaskStatus>('in progress');
  const [bulkAssignee, setBulkAssignee] = useState('');

  const allWbsRows = useMemo(() => buildWbsRows(tasks, new Set()), [tasks]);
  const visibleRows = useMemo(() => buildWbsRows(tasks, collapsedIds), [tasks, collapsedIds]);

  const wbsByTaskId = useMemo(() => {
    const map = new Map<string, string>();
    allWbsRows.forEach((r) => map.set(r.task.id, r.wbs));
    return map;
  }, [allWbsRows]);

  const dayWidth = zoom === 'day' ? 26 : zoom === 'week' ? 12 : 5;

  const ganttBounds = useMemo(() => {
    const dates = [
      project.startDate,
      project.dueDate,
      ...allWbsRows.map((r) => r.effectiveStart),
      ...allWbsRows.map((r) => r.effectiveFinish),
    ].filter(Boolean);
    const msList = dates.map((d) => new Date(`${d}T00:00:00Z`).getTime()).filter((n) => !Number.isNaN(n));
    const minMs = (msList.length > 0 ? Math.min(...msList) : Date.now()) - 2 * 86400000;
    const maxMs = (msList.length > 0 ? Math.max(...msList) : Date.now() + 21 * 86400000) + 5 * 86400000;
    const totalDays = Math.max(21, Math.ceil((maxMs - minMs) / 86400000));
    return { minMs, totalDays };
  }, [project.startDate, project.dueDate, allWbsRows]);

  const todayOffsetDays = useMemo(() => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const todayMs = new Date(`${todayStr}T00:00:00Z`).getTime();
    return (todayMs - ganttBounds.minMs) / 86400000;
  }, [ganttBounds.minMs]);

  const cascadeSuccessors = (changedTaskId: string, newDueDate: string, visited = new Set<string>()) => {
    if (!autoSchedule || visited.has(changedTaskId)) return;
    visited.add(changedTaskId);
    const successors = tasks.filter((t) => t.predecessorIds.includes(changedTaskId));
    for (const succ of successors) {
      const nextStart = addDaysIso(newDueDate, 1);
      if (succ.startDate !== nextStart) {
        const dur = getTaskDuration(succ);
        const span = dur <= 0 ? 0 : dur - 1;
        const nextDue = addDaysIso(nextStart, span);
        onUpdateTask(succ.id, { startDate: nextStart, dueDate: nextDue });
        cascadeSuccessors(succ.id, nextDue, visited);
      }
    }
  };

  const handleDurationChange = (task: Task, rawDays: number) => {
    if (!editable) return;
    const days = Math.max(0, Math.round(rawDays));
    const span = days <= 0 ? 0 : days - 1;
    const nextDue = addDaysIso(task.startDate, span);
    onUpdateTask(task.id, {
      durationDays: days,
      isMilestone: days === 0,
      dueDate: nextDue,
    });
    cascadeSuccessors(task.id, nextDue);
  };

  const handleStartDateChange = (task: Task, nextStart: string) => {
    if (!editable || !nextStart) return;
    const dur = getTaskDuration(task);
    const span = dur <= 0 ? 0 : dur - 1;
    const nextDue = addDaysIso(nextStart, span);
    onUpdateTask(task.id, { startDate: nextStart, dueDate: nextDue });
    cascadeSuccessors(task.id, nextDue);
  };

  const handleFinishDateChange = (task: Task, nextDue: string) => {
    if (!editable || !nextDue) return;
    const safeDue = nextDue < task.startDate ? task.startDate : nextDue;
    const nextDur = safeDue === task.startDate && task.isMilestone ? 0 : diffDaysInclusive(task.startDate, safeDue);
    onUpdateTask(task.id, {
      dueDate: safeDue,
      durationDays: nextDur,
      isMilestone: nextDur === 0,
    });
    cascadeSuccessors(task.id, safeDue);
  };

  const handleProgressChange = (task: Task, rawPct: number) => {
    if (!editable) return;
    const pct = Math.min(100, Math.max(0, Math.round(rawPct)));
    const nextStatus: TaskStatus =
      pct === 100 ? 'done' : pct > 0 ? (task.status === 'blocked' ? 'blocked' : 'in progress') : 'todo';
    onUpdateTask(task.id, { progress: pct, status: nextStatus });
  };

  const handleTogglePredecessor = (task: Task, predId: string) => {
    if (!editable) return;
    const exists = task.predecessorIds.includes(predId);
    if (exists) {
      onUpdateTask(task.id, {
        predecessorIds: task.predecessorIds.filter((id) => id !== predId),
      });
      return;
    }
    if (wouldCreateCircularDependency(tasks, task.id, predId)) {
      onNotify('Blocked: That predecessor would create a circular dependency.', 'error');
      return;
    }
    const nextPreds = [...task.predecessorIds, predId];
    const predTask = tasks.find((t) => t.id === predId);
    if (autoSchedule && predTask && task.startDate <= predTask.dueDate) {
      const nextStart = addDaysIso(predTask.dueDate, 1);
      const dur = getTaskDuration(task);
      const span = dur <= 0 ? 0 : dur - 1;
      const nextDue = addDaysIso(nextStart, span);
      onUpdateTask(task.id, {
        predecessorIds: nextPreds,
        startDate: nextStart,
        dueDate: nextDue,
      });
      cascadeSuccessors(task.id, nextDue);
    } else {
      onUpdateTask(task.id, { predecessorIds: nextPreds });
    }
  };

  const handleAddRootItem = (isMilestone = false) => {
    if (!editable) return;
    const title = quickTitle.trim() || (isMilestone ? 'New Project Milestone' : '');
    if (!title) return;
    const rootSiblings = tasks.filter((t) => !t.parentId);
    const lastSibling = rootSiblings[rootSiblings.length - 1];
    const start = lastSibling ? addDaysIso(lastSibling.dueDate, 1) : project.startDate;
    const dur = isMilestone ? 0 : 3;
    const due = addDaysIso(start, dur === 0 ? 0 : dur - 1);
    onCreateTask({
      projectId: project.id,
      parentId: null,
      title,
      description: '',
      assigneeId: users.find((u) => u.isActive)?.id ?? null,
      startDate: start,
      dueDate: due,
      durationDays: dur,
      progress: 0,
      isMilestone,
      status: 'todo',
      priority: 'Medium',
      predecessorIds: lastSibling ? [lastSibling.id] : [],
      attachments: [],
      archived: false,
      order: rootSiblings.length + 1,
    });
    setQuickTitle('');
  };

  const handleAddSubtask = (parentTask: Task) => {
    if (!editable || !subtaskTitle.trim()) return;
    const siblings = tasks.filter((t) => t.parentId === parentTask.id);
    const start = parentTask.startDate;
    const due = addDaysIso(start, 2);
    onCreateTask({
      projectId: project.id,
      parentId: parentTask.id,
      title: subtaskTitle.trim(),
      description: '',
      assigneeId: parentTask.assigneeId,
      startDate: start,
      dueDate: due,
      durationDays: 3,
      progress: 0,
      isMilestone: false,
      status: 'todo',
      priority: parentTask.priority,
      predecessorIds: [],
      attachments: [],
      archived: false,
      order: siblings.length + 1,
    });
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      next.delete(parentTask.id);
      return next;
    });
    setSubtaskTitle('');
    setAddingSubtaskFor(null);
  };

  const toggleCollapse = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  // Precompute bar positions for visible rows
  const barGeomMap = useMemo(() => {
    const map = new Map<string, { x: number; w: number; y: number; conflict: boolean }>();
    visibleRows.forEach((row, idx) => {
      const sMs = new Date(`${row.effectiveStart}T00:00:00Z`).getTime();
      const eMs = new Date(`${row.effectiveFinish}T00:00:00Z`).getTime();
      const startOffset = Math.max(0, (sMs - ganttBounds.minMs) / 86400000);
      const spanDays = row.isMilestone
        ? 0
        : Math.max(1, (eMs - sMs) / 86400000 + 1);
      const x = startOffset * dayWidth;
      const w = row.isMilestone ? 14 : Math.max(14, spanDays * dayWidth);
      const y = idx * ROW_HEIGHT;
      const conflict = getTaskScheduleConflicts(row.task, tasks).length > 0;
      map.set(row.task.id, { x, w, y, conflict });
    });
    return map;
  }, [visibleRows, ganttBounds.minMs, dayWidth, tasks]);

  const activeUsers = useMemo(() => users.filter((u) => u.isActive), [users]);

  return (
    <div className="divide-y divide-neutral-200 dark:divide-zinc-800">
      {/* MS Project Ribbon Toolbar */}
      <div className="px-4 py-2.5 bg-neutral-50 dark:bg-black flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-1.5 text-neutral-700 dark:text-neutral-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoSchedule}
              onChange={(e) => setAutoSchedule(e.target.checked)}
              className="accent-sky-600"
            />
            <span className="font-medium">Auto-Schedule Predecessors</span>
          </label>

          <div className="flex items-center gap-1 p-0.5 rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C]">
            {(['day', 'week', 'month'] as ZoomScale[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setZoom(mode)}
                className={`px-2.5 py-1 rounded-md capitalize font-medium transition-colors ${
                  zoom === mode
                    ? 'bg-sky-600 text-white'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() =>
              setCollapsedIds((prev) =>
                prev.size > 0 ? new Set() : new Set(tasks.filter((t) => tasks.some((k) => k.parentId === t.id)).map((t) => t.id))
              )
            }
            className="px-2.5 py-1 rounded-md border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-zinc-900"
          >
            {collapsedIds.size > 0 ? 'Expand All' : 'Collapse Phases'}
          </button>
        </div>

        <div className="flex items-center gap-3 text-[11px] text-neutral-500 dark:text-neutral-400 font-mono-tabular">
          <span>{allWbsRows.length} WBS items</span>
          <span>·</span>
          <span>Diamond = Milestone (0d)</span>
        </div>
      </div>

      {/* Bulk Action Bar */}
      {editable && selectedIds.length > 0 && (
        <div className="px-4 py-2 bg-sky-50 dark:bg-sky-500/10 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-sky-800 dark:text-sky-300">
            {selectedIds.length} task(s) selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={bulkStatus}
              onChange={(e) => setBulkStatus(e.target.value as TaskStatus)}
              className="rounded-md border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2 py-1 text-xs"
            >
              <option value="todo">To Do</option>
              <option value="in progress">In Progress</option>
              <option value="done">Done</option>
              <option value="blocked">Blocked</option>
            </select>
            <button
              type="button"
              onClick={() => {
                onBulkUpdateTasks(selectedIds, { status: bulkStatus });
                setSelectedIds([]);
              }}
              className="px-2.5 py-1 rounded-md bg-sky-600 text-white font-medium"
            >
              Set Status
            </button>
            <select
              value={bulkAssignee}
              onChange={(e) => setBulkAssignee(e.target.value)}
              className="rounded-md border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2 py-1 text-xs"
            >
              <option value="">Assign PIC...</option>
              {activeUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.fullName}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!bulkAssignee}
              onClick={() => {
                onBulkUpdateTasks(selectedIds, { assigneeId: bulkAssignee });
                setSelectedIds([]);
              }}
              className="px-2.5 py-1 rounded-md bg-neutral-900 dark:bg-zinc-800 text-white font-medium disabled:opacity-40"
            >
              Set PIC
            </button>
            <button
              type="button"
              onClick={() => {
                onBulkUpdateTasks(selectedIds, { archived: true });
                setSelectedIds([]);
              }}
              className="px-2.5 py-1 rounded-md border border-red-300 dark:border-red-500/30 text-red-700 dark:text-red-400 font-medium"
            >
              Archive Selected
            </button>
          </div>
        </div>
      )}

      {/* Split Pane: Left WBS Task Sheet + Right Synchronized Gantt */}
      <div className="flex flex-col xl:flex-row overflow-hidden">
        {/* LEFT PANE: WBS TASK SHEET */}
        <div className="xl:w-[60%] shrink-0 border-b xl:border-b-0 xl:border-r border-neutral-200 dark:border-zinc-800 overflow-x-auto">
          <div className="min-w-[740px]">
            {/* Sheet Header */}
            <div
              className="h-11 grid items-center bg-neutral-50 dark:bg-black border-b border-neutral-200 dark:border-zinc-800 text-[11px] font-medium text-neutral-500 dark:text-neutral-400 px-2"
              style={{
                gridTemplateColumns: '26px 46px minmax(190px,1fr) 54px 104px 104px 52px 76px 100px',
              }}
            >
              <div className="flex justify-center">
                {editable && (
                  <input
                    type="checkbox"
                    checked={visibleRows.length > 0 && selectedIds.length === visibleRows.length}
                    onChange={(e) =>
                      setSelectedIds(e.target.checked ? visibleRows.map((r) => r.task.id) : [])
                    }
                    className="accent-sky-600"
                    aria-label="Select all WBS rows"
                  />
                )}
              </div>
              <div>WBS</div>
              <div>Task / Phase Name</div>
              <div className="text-center">Dur.</div>
              <div>Start</div>
              <div>Finish</div>
              <div className="text-center">%</div>
              <div>Pred.</div>
              <div>PIC</div>
            </div>

            {/* Sheet Rows */}
            {visibleRows.map((row) => {
              const { task, wbs, depth, hasChildren, isSummary, isMilestone } = row;
              const overdue = !isSummary && isTaskOverdue(task);
              const conflicts = !isSummary ? getTaskScheduleConflicts(task, tasks) : [];
              const predCodes = task.predecessorIds
                .map((pid) => wbsByTaskId.get(pid))
                .filter(Boolean)
                .join(', ');

              return (
                <div
                  key={task.id}
                  style={{
                    height: ROW_HEIGHT,
                    gridTemplateColumns: '26px 46px minmax(190px,1fr) 54px 104px 104px 52px 76px 100px',
                  }}
                  className={`grid items-center px-2 border-b border-neutral-100 dark:border-zinc-800/70 text-xs group ${
                    isSummary
                      ? 'bg-neutral-50/70 dark:bg-zinc-900/40 font-semibold'
                      : overdue
                      ? 'bg-red-50/40 dark:bg-red-500/10'
                      : 'hover:bg-neutral-50 dark:hover:bg-zinc-900/50'
                  }`}
                >
                  {/* Checkbox */}
                  <div className="flex justify-center">
                    {editable && (
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(task.id)}
                        onChange={() => toggleSelect(task.id)}
                        className="accent-sky-600"
                      />
                    )}
                  </div>

                  {/* WBS */}
                  <div className="font-mono-tabular text-[11px] text-neutral-500 dark:text-neutral-400">
                    {wbs}
                  </div>

                  {/* Indented Title */}
                  <div
                    className="flex items-center gap-1 min-w-0 pr-2"
                    style={{ paddingLeft: `${depth * 14}px` }}
                  >
                    {hasChildren ? (
                      <button
                        type="button"
                        onClick={() => toggleCollapse(task.id)}
                        className="p-0.5 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 shrink-0"
                        aria-label="Toggle child tasks"
                      >
                        {collapsedIds.has(task.id) ? (
                          <ChevronRight className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                    ) : isMilestone ? (
                      <Diamond className="h-3 w-3 text-amber-500 shrink-0 fill-amber-500/20" />
                    ) : (
                      <span className="w-3.5 shrink-0" />
                    )}

                    <button
                      type="button"
                      onClick={() => onOpenTaskDrawer(task.id)}
                      title={task.title}
                      className={`truncate text-left hover:text-sky-600 dark:hover:text-sky-400 ${
                        overdue
                          ? 'text-red-700 dark:text-red-400'
                          : 'text-neutral-900 dark:text-neutral-100'
                      }`}
                    >
                      {task.title}
                    </button>

                    {conflicts.length > 0 && (
                      <span title="Starts before predecessor finishes" className="text-amber-500 shrink-0">
                        <AlertTriangle className="h-3 w-3" />
                      </span>
                    )}

                    {editable && (
                      <div className="ml-auto hidden group-hover:flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setAddingSubtaskFor(task.id);
                            setSubtaskTitle('');
                          }}
                          title="Add subtask"
                          className="p-0.5 rounded text-neutral-400 hover:text-sky-600 dark:hover:text-sky-400"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDuplicateTask(task.id)}
                          title="Duplicate task"
                          className="p-0.5 rounded text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Duration */}
                  <div className="px-1 text-center font-mono-tabular">
                    {isSummary || !editable ? (
                      <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                        {row.effectiveDuration}d
                      </span>
                    ) : (
                      <div className="inline-flex items-center">
                        <input
                          type="number"
                          min={0}
                          max={365}
                          value={row.effectiveDuration}
                          onChange={(e) => handleDurationChange(task, Number(e.target.value))}
                          className="w-9 text-right font-mono-tabular bg-transparent border border-transparent hover:border-neutral-300 dark:hover:border-zinc-700 focus:border-sky-500 rounded px-1 py-0.5 text-[11px] text-neutral-900 dark:text-neutral-100"
                        />
                        <span className="text-[10px] text-neutral-400">d</span>
                      </div>
                    )}
                  </div>

                  {/* Start */}
                  <div className="px-1">
                    {isSummary || !editable ? (
                      <span className="font-mono-tabular text-[11px] text-neutral-500 dark:text-neutral-400">
                        {row.effectiveStart}
                      </span>
                    ) : (
                      <input
                        type="date"
                        value={task.startDate}
                        onChange={(e) => handleStartDateChange(task, e.target.value)}
                        className="w-full font-mono-tabular text-[11px] bg-transparent border border-transparent hover:border-neutral-300 dark:hover:border-zinc-700 focus:border-sky-500 rounded px-0.5 py-0.5 text-neutral-700 dark:text-neutral-300"
                      />
                    )}
                  </div>

                  {/* Finish */}
                  <div className="px-1">
                    {isSummary || !editable ? (
                      <span className="font-mono-tabular text-[11px] text-neutral-500 dark:text-neutral-400">
                        {row.effectiveFinish}
                      </span>
                    ) : (
                      <input
                        type="date"
                        value={task.dueDate}
                        onChange={(e) => handleFinishDateChange(task, e.target.value)}
                        className={`w-full font-mono-tabular text-[11px] bg-transparent border border-transparent hover:border-neutral-300 dark:hover:border-zinc-700 focus:border-sky-500 rounded px-0.5 py-0.5 ${
                          overdue
                            ? 'text-red-600 dark:text-red-400 font-semibold'
                            : 'text-neutral-700 dark:text-neutral-300'
                        }`}
                      />
                    )}
                  </div>

                  {/* % Complete */}
                  <div className="px-1 text-center font-mono-tabular">
                    {isSummary || !editable ? (
                      <span className="text-[11px] text-neutral-600 dark:text-neutral-300">
                        {row.effectiveProgress}%
                      </span>
                    ) : (
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={10}
                        value={row.effectiveProgress}
                        onChange={(e) => handleProgressChange(task, Number(e.target.value))}
                        className="w-10 text-center font-mono-tabular bg-transparent border border-transparent hover:border-neutral-300 dark:hover:border-zinc-700 focus:border-sky-500 rounded px-0.5 py-0.5 text-[11px] text-neutral-900 dark:text-neutral-100"
                      />
                    )}
                  </div>

                  {/* Predecessors */}
                  <div className="relative px-1">
                    <button
                      type="button"
                      disabled={!editable}
                      onClick={() =>
                        setPredPopoverTaskId((curr) => (curr === task.id ? null : task.id))
                      }
                      className="w-full flex items-center gap-1 text-left font-mono-tabular text-[11px] text-neutral-600 dark:text-neutral-400 hover:text-sky-600 dark:hover:text-sky-400 truncate disabled:cursor-default"
                      title={predCodes ? `Predecessors: ${predCodes}` : 'Link predecessor'}
                    >
                      <Link2 className="h-3 w-3 shrink-0 opacity-60" />
                      <span className="truncate">{predCodes || '—'}</span>
                    </button>

                    {predPopoverTaskId === task.id && editable && (
                      <div className="absolute left-0 top-8 z-40 w-60 rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] shadow-xl p-2 space-y-1">
                        <div className="flex items-center justify-between px-1 pb-1 border-b border-neutral-100 dark:border-zinc-800 text-[11px] font-semibold text-neutral-700 dark:text-neutral-200">
                          <span>Predecessors for {wbs}</span>
                          <button
                            type="button"
                            onClick={() => setPredPopoverTaskId(null)}
                            className="text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                          >
                            Done
                          </button>
                        </div>
                        <div className="max-h-44 overflow-y-auto space-y-0.5">
                          {allWbsRows
                            .filter((candidate) => candidate.task.id !== task.id)
                            .map((candidate) => {
                              const checked = task.predecessorIds.includes(candidate.task.id);
                              return (
                                <label
                                  key={candidate.task.id}
                                  className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-neutral-50 dark:hover:bg-zinc-900 cursor-pointer text-[11px]"
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => handleTogglePredecessor(task, candidate.task.id)}
                                    className="accent-sky-600"
                                  />
                                  <span className="font-mono-tabular text-neutral-400">
                                    {candidate.wbs}
                                  </span>
                                  <span className="truncate text-neutral-800 dark:text-neutral-200">
                                    {candidate.task.title}
                                  </span>
                                </label>
                              );
                            })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* PIC */}
                  <div className="px-1">
                    {editable ? (
                      <select
                        value={task.assigneeId ?? ''}
                        onChange={(e) =>
                          onUpdateTask(task.id, { assigneeId: e.target.value || null })
                        }
                        className="w-full bg-transparent border border-transparent hover:border-neutral-300 dark:hover:border-zinc-700 rounded px-1 py-0.5 text-[11px] text-neutral-700 dark:text-neutral-300 truncate"
                      >
                        <option value="">Unassigned</option>
                        {activeUsers.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.fullName}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="text-[11px] text-neutral-500 truncate block">
                        {users.find((u) => u.id === task.assigneeId)?.fullName ?? 'Unassigned'}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}

            {visibleRows.length === 0 && (
              <div className="h-24 flex items-center justify-center text-xs text-neutral-500 dark:text-neutral-400">
                No tasks in this implementation plan yet. Add your first phase below.
              </div>
            )}
          </div>
        </div>

        {/* RIGHT PANE: SYNCHRONIZED GANTT CANVAS */}
        <div className="xl:w-[40%] flex-1 overflow-x-auto bg-white dark:bg-[#0A0A0C]">
          <div style={{ width: Math.max(460, ganttBounds.totalDays * dayWidth) }}>
            {/* Timeline Header */}
            <div className="h-11 border-b border-neutral-200 dark:border-zinc-800 flex items-center bg-neutral-50 dark:bg-black">
              {Array.from({ length: ganttBounds.totalDays }).map((_, i) => {
                const d = new Date(ganttBounds.minMs + i * 86400000);
                const step = zoom === 'day' ? 3 : zoom === 'week' ? 7 : 14;
                const showLabel = i % step === 0;
                return (
                  <div
                    key={i}
                    style={{ width: dayWidth }}
                    className="h-full border-r border-neutral-100 dark:border-zinc-800/70 flex items-center justify-center text-[10px] font-mono-tabular text-neutral-400 shrink-0"
                  >
                    {showLabel ? d.toISOString().slice(5, 10) : ''}
                  </div>
                );
              })}
            </div>

            {/* Gantt Grid + Bars + SVG Connectors */}
            <div
              className="relative"
              style={{
                height: Math.max(96, visibleRows.length * ROW_HEIGHT),
              }}
            >
              {/* Vertical Grid Lines */}
              <div className="absolute inset-0 flex pointer-events-none">
                {Array.from({ length: ganttBounds.totalDays }).map((_, i) => (
                  <div
                    key={i}
                    style={{ width: dayWidth }}
                    className="h-full border-r border-neutral-100 dark:border-zinc-800/40 shrink-0"
                  />
                ))}
              </div>

              {/* Today Reference Line */}
              {todayOffsetDays >= 0 && todayOffsetDays <= ganttBounds.totalDays && (
                <div
                  style={{ left: todayOffsetDays * dayWidth }}
                  className="absolute top-0 bottom-0 w-px bg-sky-500/70 z-10 pointer-events-none"
                  title="Today"
                />
              )}

              {/* SVG Dependency Arrows */}
              <svg
                width={Math.max(460, ganttBounds.totalDays * dayWidth)}
                height={Math.max(96, visibleRows.length * ROW_HEIGHT)}
                className="absolute inset-0 pointer-events-none z-10"
              >
                <defs>
                  <marker id="msp-arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
                    <polygon points="0 0, 6 3, 0 6" fill="#71717A" />
                  </marker>
                  <marker id="msp-arrow-conflict" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto">
                    <polygon points="0 0, 6 3, 0 6" fill="#D97706" />
                  </marker>
                </defs>
                {visibleRows.map((row) =>
                  row.task.predecessorIds.map((pid) => {
                    const fromBar = barGeomMap.get(pid);
                    const toBar = barGeomMap.get(row.task.id);
                    if (!fromBar || !toBar) return null;
                    const predTask = tasks.find((t) => t.id === pid);
                    const isConflict = Boolean(
                      predTask && predTask.dueDate && row.task.startDate < predTask.dueDate
                    );
                    const x1 = fromBar.x + fromBar.w;
                    const y1 = fromBar.y + ROW_HEIGHT / 2;
                    const x2 = toBar.x;
                    const y2 = toBar.y + ROW_HEIGHT / 2;
                    const cx = (x1 + x2) / 2;
                    const pathD = `M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`;
                    return (
                      <path
                        key={`${pid}-${row.task.id}`}
                        d={pathD}
                        fill="none"
                        stroke={isConflict ? '#D97706' : '#71717A'}
                        strokeWidth={1.5}
                        strokeDasharray={isConflict ? '4 3' : undefined}
                        markerEnd={isConflict ? 'url(#msp-arrow-conflict)' : 'url(#msp-arrow)'}
                      />
                    );
                  })
                )}
              </svg>

              {/* Row Bars */}
              {visibleRows.map((row, idx) => {
                const geom = barGeomMap.get(row.task.id);
                if (!geom) return null;
                const { task, isSummary, isMilestone, effectiveProgress } = row;
                const overdue = !isSummary && isTaskOverdue(task);

                return (
                  <div
                    key={task.id}
                    style={{ top: idx * ROW_HEIGHT, height: ROW_HEIGHT }}
                    className="absolute left-0 right-0 border-b border-neutral-100 dark:border-zinc-800/50"
                  >
                    {isMilestone ? (
                      <button
                        type="button"
                        onClick={() => onOpenTaskDrawer(task.id)}
                        style={{ left: geom.x - 7 }}
                        title={`${task.title} (Milestone · ${row.effectiveStart})`}
                        className="absolute top-3 h-3.5 w-3.5 rotate-45 bg-amber-500 border border-amber-700 dark:border-amber-300 z-20 hover:scale-110 transition-transform"
                      />
                    ) : isSummary ? (
                      <button
                        type="button"
                        onClick={() => onOpenTaskDrawer(task.id)}
                        style={{ left: geom.x, width: geom.w }}
                        title={`${task.title} (${row.effectiveStart} → ${row.effectiveFinish} · ${effectiveProgress}%)`}
                        className="absolute top-3.5 h-2.5 bg-neutral-700 dark:bg-zinc-300 rounded-sm z-20 flex items-center justify-between"
                      >
                        <span className="h-3.5 w-1 bg-neutral-800 dark:bg-zinc-100 -mt-0.5" />
                        <span className="h-3.5 w-1 bg-neutral-800 dark:bg-zinc-100 -mt-0.5" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onOpenTaskDrawer(task.id)}
                        style={{ left: geom.x, width: geom.w }}
                        title={`${task.title} (${row.effectiveStart} → ${row.effectiveFinish} · ${effectiveProgress}%)`}
                        className={`absolute top-2 h-6 rounded ${
                          task.status === 'done'
                            ? 'bg-emerald-600/90'
                            : task.status === 'blocked' || overdue
                            ? 'bg-red-600/90'
                            : 'bg-sky-600/90'
                        } text-white text-[10px] font-medium overflow-hidden z-20 hover:brightness-110 flex items-center`}
                      >
                        <span
                          style={{ width: `${effectiveProgress}%` }}
                          className="absolute inset-y-0 left-0 bg-black/25 pointer-events-none"
                        />
                        <span className="relative px-1.5 truncate">{task.title}</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Inline Subtask Add Bar */}
      {addingSubtaskFor && editable && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const parent = tasks.find((t) => t.id === addingSubtaskFor);
            if (parent) handleAddSubtask(parent);
          }}
          className="px-4 py-2.5 bg-sky-50/60 dark:bg-sky-500/10 flex flex-wrap items-center gap-2 text-xs"
        >
          <span className="font-medium text-sky-800 dark:text-sky-300">
            Add subtask under "{tasks.find((t) => t.id === addingSubtaskFor)?.title}":
          </span>
          <input
            type="text"
            autoFocus
            value={subtaskTitle}
            onChange={(e) => setSubtaskTitle(e.target.value)}
            placeholder="Subtask title..."
            className="flex-1 min-w-[200px] rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] px-3 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
          />
          <button
            type="submit"
            disabled={!subtaskTitle.trim()}
            className="px-3 py-1.5 rounded-lg bg-sky-600 text-white font-medium disabled:opacity-40"
          >
            Add Subtask
          </button>
          <button
            type="button"
            onClick={() => setAddingSubtaskFor(null)}
            className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-zinc-800 text-neutral-600 dark:text-neutral-300"
          >
            Cancel
          </button>
        </form>
      )}

      {/* Bottom Quick-Add Task / Milestone Row */}
      {editable && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleAddRootItem(false);
          }}
          className="p-3.5 bg-neutral-50 dark:bg-black flex flex-wrap items-center gap-2"
        >
          <input
            type="text"
            value={quickTitle}
            onChange={(e) => setQuickTitle(e.target.value)}
            placeholder="Add new WBS task or phase to schedule..."
            className="flex-1 min-w-[220px] rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] px-3 py-2 text-xs text-neutral-900 dark:text-neutral-100"
          />
          <button
            type="submit"
            disabled={!quickTitle.trim()}
            className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium disabled:opacity-40"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Task</span>
          </button>
          <button
            type="button"
            onClick={() => handleAddRootItem(true)}
            className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-zinc-900 text-xs font-medium"
          >
            <Diamond className="h-3 w-3 text-amber-500" />
            <span>Add Milestone (0d)</span>
          </button>
        </form>
      )}
    </div>
  );
};
