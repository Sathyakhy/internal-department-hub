import React, { useMemo, useState } from 'react';
import { AlertTriangle, Search } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { TaskPriority, TaskStatus } from '../../types';
import { getTaskCompletionDate, isTaskOverdue } from '../../utils/rbac';
import { matchesText, sortRows, useTableSort } from '../../utils/tableSort';
import {
  ColumnFilterInput,
  ColumnFilterToggleButton,
  SortableTh,
} from '../common/SortableTableHeader';
import { PriorityBadge, TaskStatusBadge } from '../common/StatusBadge';

interface MyTasksViewProps {
  onOpenTaskDrawer: (taskId: string) => void;
}

export const MyTasksView: React.FC<MyTasksViewProps> = ({ onOpenTaskDrawer }) => {
  const { state, currentUser, canEdit, updateTask } = useAppStore();
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<TaskStatus | 'all'>('all');
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | 'all'>('all');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [overdueOnly, setOverdueOnly] = useState(false);

  const editable = canEdit('tasks') || canEdit('projects');

  const { sort, requestSort } = useTableSort<
    'title' | 'project' | 'priority' | 'dueDate' | 'status'
  >('dueDate', 'asc');

  const [showColFilters, setShowColFilters] = useState(false);
  const [colFilters, setColFilters] = useState({
    title: '',
    project: '',
    priority: '',
    dueDate: '',
    status: '',
  });

  const activeColFilterCount = useMemo(() => {
    return Object.values(colFilters).filter((v) => v.trim().length > 0).length;
  }, [colFilters]);

  // Projects assigned to current user
  const userProjects = useMemo(() => {
    const userTaskProjectIds = new Set(
      state.tasks.filter((t) => t.assigneeId === currentUser.id).map((t) => t.projectId)
    );
    return state.projects.filter(
      (p) =>
        userTaskProjectIds.has(p.id) ||
        p.ownerId === currentUser.id ||
        p.pms.some((pm) => pm.category === 'Internal (eCam)' && pm.userId === currentUser.id)
    );
  }, [state.tasks, state.projects, currentUser.id]);

  const tasks = useMemo(() => {
    const raw = state.tasks
      .filter((t) => t.assigneeId === currentUser.id && !t.archived)
      .filter((t) => (statusFilter === 'all' ? true : t.status === statusFilter))
      .filter((t) => (priorityFilter === 'all' ? true : t.priority === priorityFilter))
      .filter((t) => (projectFilter === 'all' ? true : t.projectId === projectFilter))
      .filter((t) => (overdueOnly ? isTaskOverdue(t) : true))
      .filter((t) => {
        const q = query.trim().toLowerCase();
        if (!q) return true;
        const proj = state.projects.find((p) => p.id === t.projectId);
        return (
          t.title.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          (proj?.name.toLowerCase().includes(q) ?? false)
        );
      })
      .filter((t) => {
        const proj = state.projects.find((p) => p.id === t.projectId);
        if (!matchesText(t.title, colFilters.title)) return false;
        if (!matchesText(proj?.name, colFilters.project)) return false;
        if (!matchesText(t.priority, colFilters.priority)) return false;
        if (!matchesText(t.dueDate, colFilters.dueDate)) return false;
        if (!matchesText(t.status, colFilters.status)) return false;
        return true;
      });

    return sortRows(raw, sort, {
      title: (t) => t.title,
      project: (t) => {
        const proj = state.projects.find((p) => p.id === t.projectId);
        return proj?.name ?? '';
      },
      priority: (t) => t.priority,
      dueDate: (t) => t.dueDate,
      status: (t) => t.status,
    });
  }, [
    state.tasks,
    state.projects,
    currentUser.id,
    statusFilter,
    priorityFilter,
    projectFilter,
    overdueOnly,
    query,
    colFilters,
    sort,
  ]);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <Search className="h-4 w-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search your tasks..."
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black text-neutral-900 dark:text-neutral-100"
            />
          </div>

          {userProjects.length > 0 && (
            <select
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100 max-w-[200px]"
            >
              <option value="all">All Projects ({userProjects.length})</option>
              {userProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}

          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value as TaskPriority | 'all')}
            className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
          >
            <option value="all">All Priorities</option>
            <option value="Critical">Critical</option>
            <option value="High">High</option>
            <option value="Medium">Medium</option>
            <option value="Low">Low</option>
          </select>

          <ColumnFilterToggleButton
            open={showColFilters}
            activeCount={activeColFilterCount}
            onToggle={() => setShowColFilters((v) => !v)}
            onClear={() =>
              setColFilters({
                title: '',
                project: '',
                priority: '',
                dueDate: '',
                status: '',
              })
            }
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-neutral-100 dark:bg-zinc-900 rounded-lg">
            {(['all', 'todo', 'in progress', 'blocked', 'done'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize whitespace-nowrap transition-colors ${
                  statusFilter === st
                    ? 'bg-white dark:bg-zinc-800 text-neutral-900 dark:text-neutral-100 shadow-sm'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100'
                }`}
              >
                {st === 'all' ? 'All' : st}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setOverdueOnly((v) => !v)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap transition-colors ${
              overdueOnly
                ? 'border-red-600 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300'
                : 'border-neutral-200 dark:border-zinc-800 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-zinc-900'
            }`}
          >
            Overdue Only
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-500 dark:text-neutral-400">
              <SortableTh label="Task" sortKey="title" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="Project" sortKey="project" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="Priority" sortKey="priority" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="Due Date" sortKey="dueDate" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="Status" sortKey="status" sort={sort} onSort={requestSort} className="py-3 px-4" />
            </tr>
            {showColFilters && (
              <tr className="border-b border-neutral-200 dark:border-zinc-800 bg-neutral-50/70 dark:bg-zinc-900/40">
                <th className="py-1.5 px-3">
                  <ColumnFilterInput
                    value={colFilters.title}
                    onChange={(v) => setColFilters((p) => ({ ...p, title: v }))}
                    placeholder="Filter task..."
                  />
                </th>
                <th className="py-1.5 px-3">
                  <ColumnFilterInput
                    value={colFilters.project}
                    onChange={(v) => setColFilters((p) => ({ ...p, project: v }))}
                    placeholder="Filter project..."
                  />
                </th>
                <th className="py-1.5 px-3">
                  <ColumnFilterInput
                    value={colFilters.priority}
                    onChange={(v) => setColFilters((p) => ({ ...p, priority: v }))}
                    placeholder="Filter priority..."
                  />
                </th>
                <th className="py-1.5 px-3">
                  <ColumnFilterInput
                    value={colFilters.dueDate}
                    onChange={(v) => setColFilters((p) => ({ ...p, dueDate: v }))}
                    placeholder="Filter due date..."
                  />
                </th>
                <th className="py-1.5 px-3">
                  <ColumnFilterInput
                    value={colFilters.status}
                    onChange={(v) => setColFilters((p) => ({ ...p, status: v }))}
                    placeholder="Filter status..."
                  />
                </th>
              </tr>
            )}
          </thead>
          <tbody className="divide-y divide-neutral-100 dark:divide-zinc-800/80 text-sm">
            {tasks.length > 0 ? (
              tasks.map((task) => {
                const project = state.projects.find((p) => p.id === task.projectId);
                const overdue = isTaskOverdue(task);
                return (
                  <tr
                    key={task.id}
                    className={
                      overdue
                        ? 'bg-red-50/50 dark:bg-red-950/20 hover:bg-red-50 dark:hover:bg-red-950/35'
                        : 'hover:bg-neutral-50 dark:hover:bg-zinc-900/50'
                    }
                  >
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => onOpenTaskDrawer(task.id)}
                        className="font-medium text-neutral-900 dark:text-neutral-100 hover:text-sky-600 dark:hover:text-sky-400 text-left flex items-center gap-2"
                      >
                        {overdue && <AlertTriangle className="h-3.5 w-3.5 text-red-600 shrink-0" />}
                        <span>{task.title}</span>
                      </button>
                    </td>
                    <td className="py-3 px-4 text-xs text-neutral-500 dark:text-neutral-400 whitespace-nowrap">
                      {project?.name ?? '—'}
                    </td>
                    <td className="py-3 px-4">
                      <PriorityBadge priority={task.priority} />
                    </td>
                    <td
                      className={`py-3 px-4 text-xs font-mono-tabular whitespace-nowrap ${
                        overdue ? 'text-red-600 dark:text-red-400 font-semibold' : 'text-neutral-600 dark:text-neutral-400'
                      }`}
                    >
                      {task.dueDate}
                    </td>
                    <td className="py-3 px-4">
                      {editable ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={task.status}
                            onChange={(e) => updateTask(task.id, { status: e.target.value as TaskStatus })}
                            className="rounded-md border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black px-2 py-1 text-xs text-neutral-800 dark:text-neutral-200"
                          >
                            <option value="todo">To Do</option>
                            <option value="in progress">In Progress</option>
                            <option value="done">Done</option>
                            <option value="blocked">Blocked</option>
                          </select>
                          {task.status === 'done' && (
                            <input
                              type="date"
                              aria-label={`Actual complete date for ${task.title}`}
                              title="Actual Complete Date"
                              value={getTaskCompletionDate(task)}
                              onChange={(e) => updateTask(task.id, { completedAt: e.target.value })}
                              className="font-mono-tabular rounded-md border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/50 dark:bg-emerald-950/30 px-2 py-1 text-xs text-emerald-900 dark:text-emerald-200"
                            />
                          )}
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <TaskStatusBadge status={task.status} />
                          {task.status === 'done' && (
                            <span className="text-[11px] font-mono-tabular text-neutral-500 dark:text-neutral-400">
                              {getTaskCompletionDate(task)}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={5} className="py-10 text-center text-sm text-neutral-500 dark:text-neutral-400">
                  No tasks match your search and filter criteria.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

