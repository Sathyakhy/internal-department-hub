import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  Copy,
  Download,
  Edit2,
  FolderKanban,
  GanttChart,
  LayoutGrid,
  List,
  ListTree,
  MessageSquarePlus,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { addDaysIso, diffDaysInclusive } from '../../data/projectTemplates';
import { useAppStore } from '../../store/useAppStore';
import {
  ExternalContact,
  ImplementLogStatus,
  PresalesStage,
  Project,
  ProjectLogEntry,
  ProjectPM,
  ProjectPMCategory,
  ProjectPriority,
  ProjectStatus,
  ProjectType,
  ProjectUpdate,
  SupportChannel,
  SupportLogStatus,
  Task,
  TaskStatus,
} from '../../types';
import { downloadExcelTemplate } from '../../utils/excel';
import { getStakeholderRoles, sortProjectRolesByRank, sortProjectStakeholdersByRank } from '../../utils/orgSort';
import { downloadCsv, getTaskScheduleConflicts, isTaskOverdue } from '../../utils/rbac';
import { matchesText, sortRows, useTableSort } from '../../utils/tableSort';
import { ExcelImportActions } from '../common/ExcelImportActions';
import {
  ColumnFilterInput,
  ColumnFilterToggleButton,
  SortableTh,
} from '../common/SortableTableHeader';
import { PriorityBadge, ProjectStatusBadge, TaskStatusBadge } from '../common/StatusBadge';
import { UserAvatar } from '../common/UserAvatar';
import { MsProjectPlanner } from './MsProjectPlanner';

interface ProjectsViewProps {
  onOpenTaskDrawer: (taskId: string) => void;
}

type ProjectSubView =
  | 'ms-project'
  | 'list'
  | 'presales-log'
  | 'implement-log'
  | 'support-log'
  | 'updates';

type ProjectTableSortKey =
  | 'name'
  | 'customerProduct'
  | 'projectType'
  | 'status'
  | 'priority'
  | 'progress'
  | 'dueDate';

type TaskListSortKey = 'title' | 'assignee' | 'dueDate' | 'priority' | 'status';

type LogSortKey =
  | 'date1'
  | 'text1'
  | 'contact'
  | 'via'
  | 'date2'
  | 'date3'
  | 'ref'
  | 'status'
  | 'pic'
  | 'remark';

function getTabsForProjectType(type: ProjectType) {
  if (type === 'Presales') {
    return [
      { id: 'list' as ProjectSubView, label: 'To-Do List', Icon: ListTree },
      { id: 'presales-log' as ProjectSubView, label: 'Presales Log', Icon: ClipboardList },
      { id: 'updates' as ProjectSubView, label: 'Status Updates', Icon: MessageSquarePlus },
    ];
  }
  if (type === 'Support') {
    return [
      { id: 'support-log' as ProjectSubView, label: 'Support Log', Icon: ClipboardList },
      { id: 'list' as ProjectSubView, label: 'To-Do List', Icon: ListTree },
      { id: 'updates' as ProjectSubView, label: 'Status Updates', Icon: MessageSquarePlus },
    ];
  }
  return [
    { id: 'ms-project' as ProjectSubView, label: 'MS Project Plan', Icon: GanttChart },
    { id: 'list' as ProjectSubView, label: 'List Tree', Icon: ListTree },
    { id: 'implement-log' as ProjectSubView, label: 'Implement Log', Icon: ClipboardList },
    { id: 'updates' as ProjectSubView, label: 'Status Updates', Icon: MessageSquarePlus },
  ];
}

interface FlattenedTask {
  task: Task;
  depth: number;
  hasChildren: boolean;
}

function flattenTaskTree(
  tasks: Task[],
  collapsedIds: Set<string>,
  parentId: string | null = null,
  depth = 0
): FlattenedTask[] {
  const children = tasks
    .filter((t) => t.parentId === parentId)
    .sort((a, b) => a.order - b.order);

  const result: FlattenedTask[] = [];
  for (const t of children) {
    const kids = tasks.filter((k) => k.parentId === t.id);
    result.push({ task: t, depth, hasChildren: kids.length > 0 });
    if (kids.length > 0 && !collapsedIds.has(t.id)) {
      result.push(...flattenTaskTree(tasks, collapsedIds, t.id, depth + 1));
    }
  }
  return result;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({ onOpenTaskDrawer }) => {
  const {
    state,
    currentUser,
    canEdit,
    createProject,
    updateProject,
    deleteProject,
    duplicateProject,
    postProjectUpdate,
    createProjectLog,
    updateProjectLog,
    deleteProjectLog,
    saveFilterPreset,
    deleteFilterPreset,
    createTask,
    updateTask,
    deleteTask,
    duplicateTask,
    bulkUpdateTasks,
    updateCustomer,
    importProjects,
    importTasks,
    notify,
  } = useAppStore();

  const editable = canEdit('projects');
  const isAdmin = currentUser.roleIds.includes('role-admin');

  const accessibleProjects = useMemo(() => {
    const userNameLower = currentUser.fullName.trim().toLowerCase();
    return state.projects.filter((p) => {
      if (p.isTemplate) return false;
      if (isAdmin) return true;
      if (p.ownerId === currentUser.id) return true;
      return p.pms.some(
        (pm) =>
          pm.userId === currentUser.id ||
          (pm.category === 'Internal (eCam)' && pm.name.trim().toLowerCase() === userNameLower)
      );
    });
  }, [state.projects, isAdmin, currentUser.id, currentUser.fullName]);

  const [selectedProjectId, setSelectedProjectId] = useState<string>(
    accessibleProjects.find((p) => !p.archived)?.id ?? accessibleProjects[0]?.id ?? ''
  );
  const [subView, setSubView] = useState<ProjectSubView>('ms-project');

  // Project Filters, View Mode & Presets
  const [projectQuery, setProjectQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<ProjectType | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<ProjectStatus | 'all'>('all');
  const [priorityFilter, setPriorityFilter] = useState<ProjectPriority | 'all'>('all');
  const [pmQuery, setPmQuery] = useState('');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [presetName, setPresetName] = useState('');
  const [browserMode, setBrowserMode] = useState<'cards' | 'table'>(() =>
    accessibleProjects.length > 6 ? 'table' : 'cards'
  );
  const [browserCollapsed, setBrowserCollapsed] = useState(false);

  // Project Table Sort & Column Filters
  const [showProjColFilters, setShowProjColFilters] = useState(false);
  const [projColFilters, setProjColFilters] = useState({
    name: '',
    customerProduct: '',
    projectType: '',
    status: '',
    priority: '',
    dueDate: '',
  });
  const { sort: projSort, requestSort: requestProjSort } = useTableSort<ProjectTableSortKey>(null, 'asc');

  // Project Creation & Duplication Modals
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [duplicateModalProject, setDuplicateModalProject] = useState<Project | null>(null);
  const [dupForm, setDupForm] = useState({
    name: '',
    startDate: new Date().toISOString().slice(0, 10),
    dueDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    status: 'Planning' as ProjectStatus,
    durationDays: 30,
  });

  // Task Tree / List State + Sort & Filter
  const [collapsedTaskIds, setCollapsedTaskIds] = useState<Set<string>>(new Set());
  const [quickTaskTitle, setQuickTaskTitle] = useState('');
  const [taskSearch, setTaskSearch] = useState('');
  const [taskStatusFilter, setTaskStatusFilter] = useState<string>('all');
  const [taskPriorityFilter, setTaskPriorityFilter] = useState<string>('all');
  const [taskAssigneeFilter, setTaskAssigneeFilter] = useState<string>('all');
  const [showTaskColFilters, setShowTaskColFilters] = useState(false);
  const [taskColFilters, setTaskColFilters] = useState({
    title: '',
    assignee: '',
    dueDate: '',
    priority: '',
    status: '',
  });
  const { sort: taskSort, requestSort: requestTaskSort } = useTableSort<TaskListSortKey>(null, 'asc');

  // Project Updates Form
  const [updateMsg, setUpdateMsg] = useState('');
  const [updateHealth, setUpdateHealth] = useState<ProjectUpdate['healthStatus']>('On Track');
  const [updateStatusDate, setUpdateStatusDate] = useState(new Date().toISOString().slice(0, 10));

  // Type-Specific Log State (Presales / Implement / Support) + Sort & Column Filter
  const [logSearch, setLogSearch] = useState('');
  const [logStatusFilter, setLogStatusFilter] = useState<string>('all');
  const [showLogColFilters, setShowLogColFilters] = useState(false);
  const [logColFilters, setLogColFilters] = useState({
    date1: '',
    text1: '',
    contact: '',
    via: '',
    date2: '',
    date3: '',
    ref: '',
    status: '',
    pic: '',
    remark: '',
  });
  const { sort: logSort, requestSort: requestLogSort } = useTableSort<LogSortKey>(null, 'asc');

  const [logModalOpen, setLogModalOpen] = useState(false);
  const [editingLog, setEditingLog] = useState<ProjectLogEntry | null>(null);
  const [logForm, setLogForm] = useState({
    picUserId: currentUser.id,
    remark: '',
    contactRole: '',
    contactPhone: '',
    contactTelegram: '',
    // Support
    issueDate: new Date().toISOString().slice(0, 10),
    description: '',
    raisedByContactId: '',
    raisedByName: '',
    via: 'Telegram' as SupportChannel,
    resolvedDate: '',
    supportStatus: 'Open' as SupportLogStatus,
    // Presales
    logDate: new Date().toISOString().slice(0, 10),
    inquiry: '',
    customerContactId: '',
    customerContactName: '',
    demoDate: '',
    quotationRef: '',
    presalesStage: 'Discovery' as PresalesStage,
    // Implement
    phase: '',
    scope: '',
    targetDate: new Date().toISOString().slice(0, 10),
    uatDate: '',
    goLiveDate: '',
    implementStatus: 'Planned' as ImplementLogStatus,
  });

  // Ranked configured Project Roles
  const rankedProjectRoles = useMemo(
    () => sortProjectRolesByRank(state.projectRoles),
    [state.projectRoles]
  );

  // Project Create/Edit Form
  const [pForm, setPForm] = useState({
    name: '',
    description: '',
    projectType: 'Implement' as ProjectType,
    status: 'Active' as ProjectStatus,
    priority: 'High' as ProjectPriority,
    startDate: new Date().toISOString().slice(0, 10),
    dueDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    customerId: state.customers[0]?.id ?? '',
    vendorId: state.vendors[0]?.id ?? '',
    productId: state.products[0]?.id ?? '',
    pms: [] as ProjectPM[],
  });
  const [pmDraft, setPmDraft] = useState({
    category: 'Internal (eCam)' as ProjectPMCategory,
    userId: state.users[0]?.id ?? '',
    contactId: '',
    name: '',
    email: '',
    roles: [] as string[],
    customRole: '',
  });
  const [pmRowRoleDrafts, setPmRowRoleDrafts] = useState<Record<string, string>>({});

  const filteredProjects = useMemo(() => {
    const pq = pmQuery.trim().toLowerCase();
    const sq = projectQuery.trim().toLowerCase();
    const base = accessibleProjects
      .filter((p) => (includeArchived ? true : !p.archived))
      .filter((p) => (typeFilter === 'all' ? true : (p.projectType ?? 'Implement') === typeFilter))
      .filter((p) => (statusFilter === 'all' ? true : p.status === statusFilter))
      .filter((p) => (priorityFilter === 'all' ? true : p.priority === priorityFilter))
      .filter((p) => {
        if (!sq) return true;
        const custName = state.customers.find((c) => c.id === p.customerId)?.name.toLowerCase() ?? '';
        const vendName = state.vendors.find((v) => v.id === p.vendorId)?.name.toLowerCase() ?? '';
        const prodName = state.products.find((pr) => pr.id === p.productId)?.name.toLowerCase() ?? '';
        const pmMatch = p.pms.some(
          (pm) =>
            pm.name.toLowerCase().includes(sq) ||
            getStakeholderRoles(pm).join(' ').toLowerCase().includes(sq)
        );
        return (
          p.name.toLowerCase().includes(sq) ||
          custName.includes(sq) ||
          vendName.includes(sq) ||
          prodName.includes(sq) ||
          pmMatch
        );
      })
      .filter((p) => {
        if (!pq) return true;
        return p.pms.some(
          (pm) =>
            pm.name.toLowerCase().includes(pq) ||
            pm.category.toLowerCase().includes(pq) ||
            getStakeholderRoles(pm).join(' ').toLowerCase().includes(pq)
        );
      })
      .filter((p) => {
        if (!overdueOnly) return true;
        return state.tasks.some((t) => t.projectId === p.id && !t.archived && isTaskOverdue(t));
      })
      .filter((p) => {
        const custName = state.customers.find((c) => c.id === p.customerId)?.name ?? 'Internal';
        const prodName = state.products.find((pr) => pr.id === p.productId)?.name ?? 'General';
        if (!matchesText(p.name, projColFilters.name)) return false;
        if (!matchesText(`${custName} · ${prodName}`, projColFilters.customerProduct)) return false;
        if (!matchesText(p.projectType ?? 'Implement', projColFilters.projectType)) return false;
        if (!matchesText(p.status, projColFilters.status)) return false;
        if (!matchesText(p.priority, projColFilters.priority)) return false;
        if (!matchesText(p.dueDate, projColFilters.dueDate)) return false;
        return true;
      });

    if (!projSort.key) return base;
    const priorityRank: Record<ProjectPriority, number> = { Low: 1, Medium: 2, High: 3, Critical: 4 };
    return sortRows(base, projSort, {
      name: (p) => p.name,
      customerProduct: (p) => {
        const c = state.customers.find((x) => x.id === p.customerId)?.name ?? '';
        const pr = state.products.find((x) => x.id === p.productId)?.name ?? '';
        return `${c} ${pr}`.trim();
      },
      projectType: (p) => p.projectType ?? 'Implement',
      status: (p) => p.status,
      priority: (p) => priorityRank[p.priority] ?? 0,
      progress: (p) => {
        const pts = state.tasks.filter((t) => t.projectId === p.id && !t.archived);
        if (pts.length === 0) return -1;
        return Math.round((pts.filter((t) => t.status === 'done').length / pts.length) * 100);
      },
      dueDate: (p) => p.dueDate,
    });
  }, [
    accessibleProjects,
    state.customers,
    state.vendors,
    state.products,
    state.tasks,
    includeArchived,
    typeFilter,
    statusFilter,
    priorityFilter,
    projectQuery,
    pmQuery,
    overdueOnly,
    projColFilters,
    projSort,
  ]);

  const activeProject = useMemo(
    () =>
      accessibleProjects.find((p) => p.id === selectedProjectId) ??
      filteredProjects[0] ??
      accessibleProjects[0],
    [accessibleProjects, selectedProjectId, filteredProjects]
  );

  useEffect(() => {
    if (activeProject && activeProject.id !== selectedProjectId) {
      setSelectedProjectId(activeProject.id);
    } else if (!activeProject && selectedProjectId) {
      setSelectedProjectId('');
    }
  }, [activeProject, selectedProjectId]);

  const activeProjectType: ProjectType = activeProject?.projectType ?? 'Implement';
  const availableTabs = useMemo(
    () => getTabsForProjectType(activeProjectType),
    [activeProjectType]
  );
  const effectiveSubView: ProjectSubView = availableTabs.some((t) => t.id === subView)
    ? subView
    : availableTabs[0].id;
  const activeLogType: ProjectType =
    effectiveSubView === 'presales-log'
      ? 'Presales'
      : effectiveSubView === 'implement-log'
      ? 'Implement'
      : effectiveSubView === 'support-log'
      ? 'Support'
      : activeProjectType;

  useEffect(() => {
    if (!availableTabs.some((t) => t.id === subView)) {
      setSubView(availableTabs[0].id);
    }
  }, [availableTabs, subView]);

  const activeCustomer = useMemo(
    () => (activeProject ? state.customers.find((c) => c.id === activeProject.customerId) : undefined),
    [state.customers, activeProject]
  );
  const activeCustomerContacts = activeCustomer?.contacts ?? [];

  const projectLogs = useMemo(() => {
    if (!activeProject) return [];
    const q = logSearch.trim().toLowerCase();
    const list = state.projectLogs
      .filter((l) => l.projectId === activeProject.id && l.projectType === activeLogType)
      .filter((l) => {
        if (logStatusFilter === 'all') return true;
        if (activeLogType === 'Support') return (l.supportStatus ?? 'Open') === logStatusFilter;
        if (activeLogType === 'Presales') return (l.presalesStage ?? 'Discovery') === logStatusFilter;
        return (l.implementStatus ?? 'Planned') === logStatusFilter;
      })
      .filter((l) => {
        if (!q) return true;
        return [
          l.description,
          l.raisedByName,
          l.via,
          l.remark,
          l.inquiry,
          l.customerContactName,
          l.quotationRef,
          l.phase,
          l.scope,
          l.picName,
        ]
          .filter(Boolean)
          .some((val) => val!.toLowerCase().includes(q));
      })
      .filter((l) => {
        const picName = state.users.find((u) => u.id === l.picUserId)?.fullName ?? l.picName ?? '';
        const date1 =
          activeLogType === 'Support'
            ? l.issueDate ?? ''
            : activeLogType === 'Presales'
            ? l.logDate ?? ''
            : l.phase ?? '';
        const text1 =
          activeLogType === 'Support'
            ? l.description ?? ''
            : activeLogType === 'Presales'
            ? l.inquiry ?? ''
            : l.scope ?? '';
        const contact =
          activeLogType === 'Support'
            ? l.raisedByName ?? ''
            : activeLogType === 'Presales'
            ? l.customerContactName ?? ''
            : '';
        const statusVal =
          activeLogType === 'Support'
            ? l.supportStatus ?? 'Open'
            : activeLogType === 'Presales'
            ? l.presalesStage ?? 'Discovery'
            : l.implementStatus ?? 'Planned';
        const date2 =
          activeLogType === 'Support'
            ? l.resolvedDate ?? ''
            : activeLogType === 'Presales'
            ? l.demoDate ?? ''
            : l.targetDate ?? '';
        const date3 = activeLogType === 'Implement' ? l.uatDate ?? '' : '';

        if (!matchesText(date1, logColFilters.date1)) return false;
        if (!matchesText(text1, logColFilters.text1)) return false;
        if (!matchesText(contact, logColFilters.contact)) return false;
        if (!matchesText(l.via ?? '', logColFilters.via)) return false;
        if (!matchesText(date2, logColFilters.date2)) return false;
        if (!matchesText(date3, logColFilters.date3)) return false;
        if (!matchesText(activeLogType === 'Presales' ? l.quotationRef ?? '' : l.goLiveDate ?? '', logColFilters.ref)) {
          return false;
        }
        if (!matchesText(statusVal, logColFilters.status)) return false;
        if (!matchesText(picName, logColFilters.pic)) return false;
        if (!matchesText(l.remark ?? '', logColFilters.remark)) return false;
        return true;
      });

    if (!logSort.key) return list;
    return sortRows(list, logSort, {
      date1: (l) =>
        activeLogType === 'Support'
          ? l.issueDate ?? ''
          : activeLogType === 'Presales'
          ? l.logDate ?? ''
          : l.phase ?? '',
      text1: (l) =>
        activeLogType === 'Support'
          ? l.description ?? ''
          : activeLogType === 'Presales'
          ? l.inquiry ?? ''
          : l.scope ?? '',
      contact: (l) =>
        activeLogType === 'Support'
          ? l.raisedByName ?? ''
          : activeLogType === 'Presales'
          ? l.customerContactName ?? ''
          : '',
      via: (l) => l.via ?? '',
      date2: (l) =>
        activeLogType === 'Support'
          ? l.resolvedDate ?? ''
          : activeLogType === 'Presales'
          ? l.demoDate ?? ''
          : l.targetDate ?? '',
      date3: (l) => (activeLogType === 'Implement' ? l.uatDate ?? '' : ''),
      ref: (l) => (activeLogType === 'Presales' ? l.quotationRef ?? '' : l.goLiveDate ?? ''),
      status: (l) =>
        activeLogType === 'Support'
          ? l.supportStatus ?? 'Open'
          : activeLogType === 'Presales'
          ? l.presalesStage ?? 'Discovery'
          : l.implementStatus ?? 'Planned',
      pic: (l) => state.users.find((u) => u.id === l.picUserId)?.fullName ?? l.picName ?? '',
      remark: (l) => l.remark ?? '',
    });
  }, [state.projectLogs, state.users, activeProject, activeLogType, logSearch, logStatusFilter, logColFilters, logSort]);

  const totalProjectLogCount = useMemo(
    () =>
      activeProject
        ? state.projectLogs.filter(
            (l) => l.projectId === activeProject.id && l.projectType === activeProjectType
          ).length
        : 0,
    [state.projectLogs, activeProject, activeProjectType]
  );

  const projectTasks = useMemo(
    () =>
      activeProject
        ? state.tasks.filter((t) => t.projectId === activeProject.id && !t.archived)
        : [],
    [state.tasks, activeProject]
  );

  const flattenedTasks = useMemo(
    () => flattenTaskTree(projectTasks, collapsedTaskIds),
    [projectTasks, collapsedTaskIds]
  );

  const hasActiveTaskFilters =
    taskSearch.trim() !== '' ||
    taskStatusFilter !== 'all' ||
    taskPriorityFilter !== 'all' ||
    taskAssigneeFilter !== 'all' ||
    Object.values(taskColFilters).some((v) => v.trim() !== '');

  const visibleListTasks = useMemo(() => {
    const tq = taskSearch.trim().toLowerCase();
    const filtered = flattenedTasks.filter(({ task }) => {
      if (taskStatusFilter !== 'all' && task.status !== taskStatusFilter) return false;
      if (taskPriorityFilter !== 'all' && task.priority !== taskPriorityFilter) return false;
      if (taskAssigneeFilter !== 'all' && (task.assigneeId ?? '') !== taskAssigneeFilter) return false;
      const assigneeName = state.users.find((u) => u.id === task.assigneeId)?.fullName ?? '';
      if (tq && ![task.title, assigneeName, task.priority, task.status].join(' ').toLowerCase().includes(tq)) {
        return false;
      }
      if (!matchesText(task.title, taskColFilters.title)) return false;
      if (!matchesText(assigneeName, taskColFilters.assignee)) return false;
      if (!matchesText(task.dueDate, taskColFilters.dueDate)) return false;
      if (!matchesText(task.priority, taskColFilters.priority)) return false;
      if (!matchesText(task.status, taskColFilters.status)) return false;
      return true;
    });
    if (!taskSort.key) return filtered;
    const priorityRank: Record<string, number> = { Low: 1, Medium: 2, High: 3, Critical: 4 };
    return sortRows(filtered, taskSort, {
      title: (row) => row.task.title,
      assignee: (row) => state.users.find((u) => u.id === row.task.assigneeId)?.fullName ?? '',
      dueDate: (row) => row.task.dueDate,
      priority: (row) => priorityRank[row.task.priority] ?? 0,
      status: (row) => row.task.status,
    });
  }, [
    flattenedTasks,
    taskSearch,
    taskStatusFilter,
    taskPriorityFilter,
    taskAssigneeFilter,
    taskColFilters,
    taskSort,
    state.users,
  ]);

  const toggleCollapse = (taskId: string) => {
    setCollapsedTaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  };

  const openCreateProjectModal = () => {
    const defaultCustomerId = state.customers[0]?.id ?? '';
    const defaultVendorId = state.vendors[0]?.id ?? '';
    const defaultProductId = state.products.find((p) => p.vendorId === defaultVendorId)?.id ?? '';
    const defaultPmRole =
      rankedProjectRoles.find((r) => r.name.toLowerCase() === 'project manager')?.name ??
      rankedProjectRoles[0]?.name ??
      'Project Manager';
    setEditingProject(null);
    setPForm({
      name: '',
      description: '',
      projectType: 'Implement',
      status: 'Active',
      priority: 'Medium',
      startDate: new Date().toISOString().slice(0, 10),
      dueDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      customerId: defaultCustomerId,
      vendorId: defaultVendorId,
      productId: defaultProductId,
      pms: [
        {
          id: `pm-${Date.now()}`,
          userId: currentUser.id,
          name: currentUser.fullName,
          email: currentUser.email,
          roles: [defaultPmRole],
          role: defaultPmRole,
          category: 'Internal (eCam)',
        },
      ],
    });
    setPmDraft({
      category: 'Internal (eCam)',
      userId: state.users.find((u) => u.isActive)?.id ?? '',
      contactId: '',
      name: '',
      email: '',
      roles: [],
      customRole: '',
    });
    setPmRowRoleDrafts({});
    setProjectModalOpen(true);
  };

  const openEditProjectModal = (proj: Project) => {
    const vendorProducts = state.products.filter((p) => p.vendorId === proj.vendorId);
    const validProductId = vendorProducts.some((p) => p.id === proj.productId)
      ? proj.productId
      : vendorProducts[0]?.id ?? '';
    const normalizedPms = sortProjectStakeholdersByRank(
      proj.pms.map((pm) => {
        const roles = getStakeholderRoles(pm, state.projectRoles);
        return {
          ...pm,
          roles,
          role: roles.length > 0 ? roles.join(', ') : undefined,
        };
      }),
      state.projectRoles
    );
    setEditingProject(proj);
    setPForm({
      name: proj.name,
      description: proj.description,
      projectType: proj.projectType ?? 'Implement',
      status: proj.status,
      priority: proj.priority,
      startDate: proj.startDate,
      dueDate: proj.dueDate,
      customerId: proj.customerId,
      vendorId: proj.vendorId,
      productId: validProductId,
      pms: normalizedPms,
    });
    setPmDraft({
      category: 'Internal (eCam)',
      userId: state.users.find((u) => u.isActive)?.id ?? '',
      contactId: '',
      name: '',
      email: '',
      roles: [],
      customRole: '',
    });
    setPmRowRoleDrafts({});
    setProjectModalOpen(true);
  };

  const modalVendorProducts = useMemo(() => {
    if (!pForm.vendorId) return [];
    return state.products.filter((p) => p.vendorId === pForm.vendorId);
  }, [pForm.vendorId, state.products]);

  const modalExternalContacts = useMemo(() => {
    if (pmDraft.category === 'Customer Contact') {
      return state.customers.find((c) => c.id === pForm.customerId)?.contacts ?? [];
    }
    if (pmDraft.category === 'Vendor Contact') {
      return state.vendors.find((v) => v.id === pForm.vendorId)?.contacts ?? [];
    }
    return [];
  }, [pmDraft.category, pForm.customerId, pForm.vendorId, state.customers, state.vendors]);

  const toggleDraftRole = (roleName: string) => {
    const trimmed = roleName.trim();
    if (!trimmed) return;
    setPmDraft((prev) => {
      const exists = prev.roles.some((r) => r.toLowerCase() === trimmed.toLowerCase());
      return {
        ...prev,
        roles: exists
          ? prev.roles.filter((r) => r.toLowerCase() !== trimmed.toLowerCase())
          : [...prev.roles, trimmed],
      };
    });
  };

  const addCustomRoleToDraft = () => {
    const trimmed = pmDraft.customRole.trim();
    if (!trimmed) return;
    setPmDraft((prev) => {
      const exists = prev.roles.some((r) => r.toLowerCase() === trimmed.toLowerCase());
      return {
        ...prev,
        roles: exists ? prev.roles : [...prev.roles, trimmed],
        customRole: '',
      };
    });
  };

  const addRoleToExistingPm = (pmId: string, rawRole: string) => {
    const trimmed = rawRole.trim();
    if (!trimmed) return;
    setPForm((prev) => {
      const updated = prev.pms.map((pm) => {
        if (pm.id !== pmId) return pm;
        const cur = getStakeholderRoles(pm, state.projectRoles);
        if (cur.some((r) => r.toLowerCase() === trimmed.toLowerCase())) return pm;
        const nextRoles = getStakeholderRoles(
          { roles: [...cur, trimmed] },
          state.projectRoles
        );
        return { ...pm, roles: nextRoles, role: nextRoles.join(', ') };
      });
      return {
        ...prev,
        pms: sortProjectStakeholdersByRank(updated, state.projectRoles),
      };
    });
  };

  const removeRoleFromExistingPm = (pmId: string, roleToRemove: string) => {
    setPForm((prev) => {
      const updated = prev.pms.map((pm) => {
        if (pm.id !== pmId) return pm;
        const nextRoles = getStakeholderRoles(pm, state.projectRoles).filter(
          (r) => r.toLowerCase() !== roleToRemove.toLowerCase()
        );
        return {
          ...pm,
          roles: nextRoles,
          role: nextRoles.length > 0 ? nextRoles.join(', ') : undefined,
        };
      });
      return {
        ...prev,
        pms: sortProjectStakeholdersByRank(updated, state.projectRoles),
      };
    });
  };

  const handleAddPmToForm = () => {
    const pendingCustom = pmDraft.customRole.trim();
    const collected = [...pmDraft.roles];
    if (pendingCustom && !collected.some((r) => r.toLowerCase() === pendingCustom.toLowerCase())) {
      collected.push(pendingCustom);
    }

    if (pmDraft.category === 'Internal (eCam)') {
      const user = state.users.find((u) => u.id === pmDraft.userId);
      if (!user) return;
      const finalRoles = getStakeholderRoles({ roles: collected }, state.projectRoles);
      const nextPm: ProjectPM = {
        id: `pm-${Date.now()}`,
        userId: user.id,
        name: user.fullName,
        email: user.email,
        roles: finalRoles,
        role: finalRoles.length > 0 ? finalRoles.join(', ') : undefined,
        category: 'Internal (eCam)',
      };
      setPForm((prev) => ({
        ...prev,
        pms: sortProjectStakeholdersByRank([...prev.pms, nextPm], state.projectRoles),
      }));
      setPmDraft((prev) => ({ ...prev, roles: [], customRole: '' }));
    } else {
      const pickedContact =
        pmDraft.contactId && pmDraft.contactId !== '__custom__'
          ? modalExternalContacts.find((c) => c.id === pmDraft.contactId)
          : undefined;

      if (pickedContact) {
        const seededRoles =
          collected.length > 0
            ? collected
            : pickedContact.role
            ? [pickedContact.role]
            : [];
        const finalRoles = getStakeholderRoles({ roles: seededRoles }, state.projectRoles);
        const nextPm: ProjectPM = {
          id: `pm-${Date.now()}`,
          contactId: pickedContact.id,
          name: pickedContact.name,
          email: pickedContact.email ?? '',
          phone: pickedContact.phone,
          telegram: pickedContact.telegram,
          roles: finalRoles,
          role: finalRoles.length > 0 ? finalRoles.join(', ') : undefined,
          category: pmDraft.category,
        };
        setPForm((prev) => ({
          ...prev,
          pms: sortProjectStakeholdersByRank([...prev.pms, nextPm], state.projectRoles),
        }));
        setPmDraft((prev) => ({ ...prev, contactId: '', name: '', email: '', roles: [], customRole: '' }));
        return;
      }

      if (!pmDraft.name.trim()) return;
      const finalRoles = getStakeholderRoles({ roles: collected }, state.projectRoles);
      const nextPm: ProjectPM = {
        id: `pm-${Date.now()}`,
        name: pmDraft.name.trim(),
        email: pmDraft.email.trim(),
        roles: finalRoles,
        role: finalRoles.length > 0 ? finalRoles.join(', ') : undefined,
        category: pmDraft.category,
      };
      setPForm((prev) => ({
        ...prev,
        pms: sortProjectStakeholdersByRank([...prev.pms, nextPm], state.projectRoles),
      }));
      setPmDraft((prev) => ({ ...prev, contactId: '', name: '', email: '', roles: [], customRole: '' }));
    }
  };

  const ensureCustomerStaffContact = (
    rawName: string,
    role?: string,
    phone?: string,
    telegram?: string
  ): { id?: string; name: string } => {
    const trimmedName = rawName.trim();
    if (!trimmedName) return { name: '' };
    if (!activeCustomer) return { name: trimmedName };

    const existing = (activeCustomer.contacts ?? []).find(
      (c) => c.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (existing) {
      return { id: existing.id, name: existing.name };
    }

    const createdContact: ExternalContact = {
      id: `cc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      name: trimmedName,
      role: role?.trim() || undefined,
      phone: phone?.trim() || undefined,
      telegram: telegram?.trim() || undefined,
    };
    updateCustomer(activeCustomer.id, {
      contacts: [...(activeCustomer.contacts ?? []), createdContact],
    });
    notify(`Added "${createdContact.name}" to ${activeCustomer.name} staff directory`, 'info');
    return { id: createdContact.id, name: createdContact.name };
  };

  const openCreateLogModal = () => {
    const today = new Date().toISOString().slice(0, 10);
    const firstCustomerContact = activeCustomerContacts[0];
    setEditingLog(null);
    setLogForm({
      picUserId: currentUser.id,
      remark: '',
      contactRole: '',
      contactPhone: '',
      contactTelegram: '',
      issueDate: today,
      description: '',
      raisedByContactId: firstCustomerContact?.id ?? '__custom__',
      raisedByName: '',
      via: 'Telegram',
      resolvedDate: '',
      supportStatus: 'Open',
      logDate: today,
      inquiry: '',
      customerContactId: firstCustomerContact?.id ?? '__custom__',
      customerContactName: '',
      demoDate: '',
      quotationRef: '',
      presalesStage: 'Discovery',
      phase: '',
      scope: '',
      targetDate: today,
      uatDate: '',
      goLiveDate: '',
      implementStatus: 'Planned',
    });
    setLogModalOpen(true);
  };

  const openEditLogModal = (entry: ProjectLogEntry) => {
    const today = new Date().toISOString().slice(0, 10);
    setEditingLog(entry);
    setLogForm({
      picUserId: entry.picUserId ?? currentUser.id,
      remark: entry.remark ?? '',
      contactRole: '',
      contactPhone: '',
      contactTelegram: '',
      issueDate: entry.issueDate ?? today,
      description: entry.description ?? '',
      raisedByContactId:
        entry.raisedByContactId && activeCustomerContacts.some((c) => c.id === entry.raisedByContactId)
          ? entry.raisedByContactId
          : '__custom__',
      raisedByName: entry.raisedByName ?? '',
      via: entry.via ?? 'Telegram',
      resolvedDate: entry.resolvedDate ?? '',
      supportStatus: entry.supportStatus ?? 'Open',
      logDate: entry.logDate ?? today,
      inquiry: entry.inquiry ?? '',
      customerContactId:
        entry.customerContactId && activeCustomerContacts.some((c) => c.id === entry.customerContactId)
          ? entry.customerContactId
          : '__custom__',
      customerContactName: entry.customerContactName ?? '',
      demoDate: entry.demoDate ?? '',
      quotationRef: entry.quotationRef ?? '',
      presalesStage: entry.presalesStage ?? 'Discovery',
      phase: entry.phase ?? '',
      scope: entry.scope ?? '',
      targetDate: entry.targetDate ?? today,
      uatDate: entry.uatDate ?? '',
      goLiveDate: entry.goLiveDate ?? '',
      implementStatus: entry.implementStatus ?? 'Planned',
    });
    setLogModalOpen(true);
  };

  const handleQuickResolveSupport = (
    entry: ProjectLogEntry,
    targetStatus: 'Resolved' | 'Closed'
  ) => {
    if (!editable) return;
    const today = new Date().toISOString().slice(0, 10);
    updateProjectLog(entry.id, {
      supportStatus: targetStatus,
      resolvedDate: entry.resolvedDate || today,
    });
    notify(
      targetStatus === 'Closed'
        ? 'Support case resolved and closed'
        : 'Support case marked as Resolved'
    );
  };

  const handleSaveLogEntry = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editable || !activeProject) return;
    const picUser = state.users.find((u) => u.id === logForm.picUserId);

    if (activeLogType === 'Support') {
      if (!logForm.description.trim()) {
        notify('Please enter an issue description.', 'warning');
        return;
      }
      const existingContact =
        logForm.raisedByContactId && logForm.raisedByContactId !== '__custom__'
          ? activeCustomerContacts.find((c) => c.id === logForm.raisedByContactId)
          : undefined;
      const resolvedPerson = existingContact
        ? { id: existingContact.id, name: existingContact.name }
        : ensureCustomerStaffContact(
            logForm.raisedByName,
            logForm.contactRole,
            logForm.contactPhone,
            logForm.contactTelegram
          );
      const payload = {
        projectId: activeProject.id,
        projectType: 'Support' as ProjectType,
        picUserId: logForm.picUserId,
        picName: picUser?.fullName ?? '',
        issueDate: logForm.issueDate,
        description: logForm.description.trim(),
        raisedByContactId: resolvedPerson.id,
        raisedByName: resolvedPerson.name,
        via: logForm.via,
        resolvedDate: logForm.resolvedDate,
        supportStatus: logForm.supportStatus,
        remark: logForm.remark.trim(),
      };
      editingLog ? updateProjectLog(editingLog.id, payload) : createProjectLog(payload);
    } else if (activeLogType === 'Presales') {
      if (!logForm.inquiry.trim()) {
        notify('Please enter the presales inquiry or requirement.', 'warning');
        return;
      }
      const existingContact =
        logForm.customerContactId && logForm.customerContactId !== '__custom__'
          ? activeCustomerContacts.find((c) => c.id === logForm.customerContactId)
          : undefined;
      const resolvedPerson = existingContact
        ? { id: existingContact.id, name: existingContact.name }
        : ensureCustomerStaffContact(
            logForm.customerContactName,
            logForm.contactRole,
            logForm.contactPhone,
            logForm.contactTelegram
          );
      const payload = {
        projectId: activeProject.id,
        projectType: 'Presales' as ProjectType,
        picUserId: logForm.picUserId,
        picName: picUser?.fullName ?? '',
        logDate: logForm.logDate,
        inquiry: logForm.inquiry.trim(),
        customerContactId: resolvedPerson.id,
        customerContactName: resolvedPerson.name,
        via: logForm.via,
        demoDate: logForm.demoDate,
        quotationRef: logForm.quotationRef.trim(),
        presalesStage: logForm.presalesStage,
        remark: logForm.remark.trim(),
      };
      editingLog ? updateProjectLog(editingLog.id, payload) : createProjectLog(payload);
    } else {
      if (!logForm.phase.trim()) {
        notify('Please enter the implementation phase or milestone.', 'warning');
        return;
      }
      const payload = {
        projectId: activeProject.id,
        projectType: 'Implement' as ProjectType,
        picUserId: logForm.picUserId,
        picName: picUser?.fullName ?? '',
        phase: logForm.phase.trim(),
        scope: logForm.scope.trim(),
        targetDate: logForm.targetDate,
        uatDate: logForm.uatDate,
        goLiveDate: logForm.goLiveDate,
        implementStatus: logForm.implementStatus,
        remark: logForm.remark.trim(),
      };
      editingLog ? updateProjectLog(editingLog.id, payload) : createProjectLog(payload);
    }

    setLogModalOpen(false);
  };

  const handleExportProjectLogsCsv = () => {
    if (!activeProject) return;
    const slug = activeProject.name.toLowerCase().replace(/\s+/g, '-');
    if (activeLogType === 'Support') {
      const rows = projectLogs.map((l) => [
        l.issueDate ?? '',
        l.description ?? '',
        l.raisedByName ?? '',
        l.via ?? '',
        state.users.find((u) => u.id === l.picUserId)?.fullName ?? l.picName ?? '',
        l.supportStatus ?? 'Open',
        l.resolvedDate ?? '',
        l.remark ?? '',
      ]);
      downloadCsv(
        `${slug}-support-log.csv`,
        ['Issue Date', 'Description', 'Raised By (Customer)', 'Via', 'PIC', 'Status', 'Resolved Date', 'Remark'],
        rows
      );
    } else if (activeLogType === 'Presales') {
      const rows = projectLogs.map((l) => [
        l.logDate ?? '',
        l.inquiry ?? '',
        l.customerContactName ?? '',
        l.via ?? '',
        l.demoDate ?? '',
        l.quotationRef ?? '',
        l.presalesStage ?? 'Discovery',
        state.users.find((u) => u.id === l.picUserId)?.fullName ?? l.picName ?? '',
        l.remark ?? '',
      ]);
      downloadCsv(
        `${slug}-presales-log.csv`,
        ['Log Date', 'Inquiry / Requirement', 'Customer Contact', 'Via', 'Demo Date', 'Quotation / Ref', 'Stage', 'PIC', 'Remark'],
        rows
      );
    } else {
      const rows = projectLogs.map((l) => [
        l.phase ?? '',
        l.scope ?? '',
        l.targetDate ?? '',
        l.uatDate ?? '',
        l.goLiveDate ?? '',
        l.implementStatus ?? 'Planned',
        state.users.find((u) => u.id === l.picUserId)?.fullName ?? l.picName ?? '',
        l.remark ?? '',
      ]);
      downloadCsv(
        `${slug}-implementation-log.csv`,
        ['Phase / Milestone', 'Scope / Deliverable', 'Target Date', 'UAT Date', 'Go-Live Date', 'Status', 'PIC', 'Remark'],
        rows
      );
    }
    notify(`Exported ${activeLogType} log CSV`);
  };

  const openDuplicateModal = (proj: Project) => {
    const durationDays = Math.max(0, diffDaysInclusive(proj.startDate, proj.dueDate) - 1);
    const today = new Date().toISOString().slice(0, 10);
    setDuplicateModalProject(proj);
    setDupForm({
      name: `${proj.name} (Copy)`,
      startDate: today,
      dueDate: addDaysIso(today, durationDays),
      status: 'Planning',
      durationDays,
    });
  };

  const handleDuplicateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editable || !duplicateModalProject || !dupForm.name.trim()) return;
    if (dupForm.dueDate < dupForm.startDate) {
      notify('Due date cannot be earlier than start date.', 'warning');
      return;
    }
    const created = duplicateProject(duplicateModalProject.id, {
      name: dupForm.name.trim(),
      startDate: dupForm.startDate,
      dueDate: dupForm.dueDate,
      status: dupForm.status,
    });
    setDuplicateModalProject(null);
    if (created) {
      setSelectedProjectId(created.id);
      setSubView(getTabsForProjectType(created.projectType ?? 'Implement')[0].id);
      if (statusFilter !== 'all' && statusFilter !== created.status) {
        setStatusFilter('all');
      }
      setLogSearch('');
      setLogStatusFilter('all');
    }
  };

  const handleProjectSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editable || !pForm.name.trim()) return;
    const cleanedPms = sortProjectStakeholdersByRank(
      pForm.pms.map((pm) => {
        const roles = getStakeholderRoles(pm, state.projectRoles);
        return {
          ...pm,
          roles,
          role: roles.length > 0 ? roles.join(', ') : undefined,
        };
      }),
      state.projectRoles
    );
    const ecamUserIds = cleanedPms.map((p) => p.userId).filter((x): x is string => Boolean(x));

    if (editingProject) {
      updateProject(editingProject.id, {
        ...pForm,
        pms: cleanedPms,
        memberIds: Array.from(new Set([...editingProject.memberIds, ...ecamUserIds])),
      });
    } else {
      const created = createProject({
        ...pForm,
        pms: cleanedPms,
        ownerId: currentUser.id,
        memberIds: Array.from(new Set([currentUser.id, ...ecamUserIds])),
        archived: false,
        isTemplate: false,
        visibleColumns: [
          'status',
          'priority',
          'assignee',
          'startDate',
          'dueDate',
          'dependencies',
          'attachments',
        ],
      });
      setSelectedProjectId(created.id);
      setSubView(getTabsForProjectType(created.projectType ?? 'Implement')[0].id);
    }
    setProjectModalOpen(false);
  };

  const handleQuickAddRootTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editable || !activeProject || !quickTaskTitle.trim()) return;
    createTask({
      projectId: activeProject.id,
      parentId: null,
      title: quickTaskTitle.trim(),
      description: '',
      assigneeId: currentUser.id,
      startDate: activeProject.startDate,
      dueDate: activeProject.dueDate,
      status: 'todo',
      priority: 'Medium',
      predecessorIds: [],
      attachments: [],
      archived: false,
      order: projectTasks.filter((t) => !t.parentId).length + 1,
    });
    setQuickTaskTitle('');
  };

  const handleExportTasksCsv = () => {
    if (!activeProject) return;
    const rows = flattenedTasks.map(({ task, depth }) => {
      const assignee = state.users.find((u) => u.id === task.assigneeId)?.fullName ?? 'Unassigned';
      const preds = task.predecessorIds
        .map((pid) => state.tasks.find((t) => t.id === pid)?.title ?? pid)
        .join('; ');
      return [
        `${'  '.repeat(depth)}${task.title}`,
        task.status,
        task.priority,
        assignee,
        task.startDate,
        task.dueDate,
        preds,
      ];
    });
    downloadCsv(
      `${activeProject.name.toLowerCase().replace(/\s+/g, '-')}-tasks.csv`,
      ['Task Title', 'Status', 'Priority', 'Assignee (PIC)', 'Start Date', 'Due Date', 'Predecessors'],
      rows
    );
    notify('Exported project tasks CSV');
  };

  return (
    <div className="space-y-5">
      {/* Top Project Filter & Preset Bar */}
      <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-[240px]">
            <div className="flex items-center gap-2 pr-2">
              <span className="text-sm font-display font-semibold text-neutral-900 dark:text-neutral-100 whitespace-nowrap">
                {isAdmin ? 'All Projects' : 'My Projects'}
              </span>
              <span className="text-xs font-mono-tabular text-neutral-500 dark:text-neutral-400">
                ({accessibleProjects.length})
              </span>
            </div>

            <div className="relative flex-1 min-w-[200px] max-w-xs">
              <Search className="h-3.5 w-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={projectQuery}
                onChange={(e) => setProjectQuery(e.target.value)}
                placeholder="Search name, customer, product..."
                className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black pl-8 pr-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as ProjectType | 'all')}
              className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
            >
              <option value="all">All Types</option>
              <option value="Presales">Presales</option>
              <option value="Implement">Implement</option>
              <option value="Support">Support</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as ProjectStatus | 'all')}
              className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
            >
              <option value="all">All Statuses</option>
              <option value="Planning">Planning</option>
              <option value="Active">Active</option>
              <option value="On Hold">On Hold</option>
              <option value="Completed">Completed</option>
            </select>

            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value as ProjectPriority | 'all')}
              className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
            >
              <option value="all">All Priorities</option>
              <option value="Critical">Critical</option>
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Low">Low</option>
            </select>

            <div className="relative">
              <Search className="h-3.5 w-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={pmQuery}
                onChange={(e) => setPmQuery(e.target.value)}
                placeholder="Filter by PM..."
                className="pl-8 pr-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black text-xs w-36 text-neutral-900 dark:text-neutral-100"
              />
            </div>

            <button
              type="button"
              onClick={() => setOverdueOnly((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium ${
                overdueOnly
                  ? 'border-red-500/40 bg-red-50 dark:bg-red-500/10 text-red-700 dark:text-red-400'
                  : 'border-neutral-200 dark:border-zinc-800 text-neutral-600 dark:text-neutral-300'
              }`}
            >
              Overdue
            </button>

            <button
              type="button"
              onClick={() => setIncludeArchived((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium ${
                includeArchived
                  ? 'border-sky-500/40 bg-sky-50 dark:bg-sky-500/10 text-sky-700 dark:text-sky-400'
                  : 'border-neutral-200 dark:border-zinc-800 text-neutral-600 dark:text-neutral-300'
              }`}
            >
              Show Archived
            </button>

            {editable && (
              <div className="flex items-center gap-1.5">
                <ExcelImportActions
                  compact
                  templateTitle="Download Projects Excel Template (.xlsx)"
                  importTitle="Import Projects from Excel (.xlsx / .csv)"
                  onDownloadTemplate={() =>
                    downloadExcelTemplate('projects-import-template.xlsx', 'Projects', [
                      { header: 'Name', example: 'Fleet GPS Rollout Phase 1', width: 28 },
                      { header: 'Project Type', example: 'Implement', width: 14 },
                      { header: 'Status', example: 'Active', width: 14 },
                      { header: 'Priority', example: 'High', width: 12 },
                      { header: 'Start Date', example: new Date().toISOString().slice(0, 10), width: 14 },
                      { header: 'Due Date', example: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10), width: 14 },
                      { header: 'Customer', example: '', width: 20 },
                      { header: 'Vendor', example: '', width: 20 },
                      { header: 'Product', example: '', width: 20 },
                      { header: 'Description', example: 'Initial deployment & customer handoff', width: 38 },
                    ])
                  }
                  onImportRows={importProjects}
                  onError={(msg) => notify(msg, 'error')}
                />
                <button
                  type="button"
                  onClick={openCreateProjectModal}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>New Project</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Saveable Filter Presets */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-100 dark:border-zinc-800">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-neutral-400 flex items-center gap-1 mr-1">
              <Bookmark className="h-3.5 w-3.5" /> Presets:
            </span>
            {state.filterPresets.map((fp) => (
              <div
                key={fp.id}
                className="inline-flex items-center rounded-md border border-neutral-200 dark:border-zinc-800 overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => {
                    setPriorityFilter(fp.priority);
                    setPmQuery(fp.pmQuery);
                    setOverdueOnly(fp.overdueOnly);
                    setIncludeArchived(fp.includeArchived);
                  }}
                  className="px-2 py-1 text-xs hover:bg-neutral-50 dark:hover:bg-zinc-900 text-neutral-700 dark:text-neutral-300"
                >
                  {fp.name}
                </button>
                <button
                  type="button"
                  onClick={() => deleteFilterPreset(fp.id)}
                  className="px-1.5 py-1 text-neutral-400 hover:text-red-600 dark:hover:text-red-400 border-l border-neutral-200 dark:border-zinc-800"
                  aria-label={`Delete preset ${fp.name}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="Save current filter as..."
              className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1 text-xs w-44 text-neutral-900 dark:text-neutral-100"
            />
            <button
              type="button"
              disabled={!presetName.trim()}
              onClick={() => {
                saveFilterPreset({
                  name: presetName.trim(),
                  priority: priorityFilter,
                  pmQuery,
                  overdueOnly,
                  includeArchived,
                });
                setPresetName('');
              }}
              className="px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-zinc-900 disabled:opacity-40"
            >
              Save Preset
            </button>
          </div>
        </div>
      </div>

      {/* Project Browser Controls & Scalable Selector (Cards / Compact List) */}
      {accessibleProjects.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="text-xs text-neutral-500 dark:text-neutral-400 flex flex-wrap items-center gap-1.5 min-w-0">
              <span className="font-mono-tabular">
                Showing {filteredProjects.length} of {accessibleProjects.length} project
                {accessibleProjects.length === 1 ? '' : 's'}
              </span>
              {activeProject && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="truncate max-w-md text-neutral-700 dark:text-neutral-300">
                    Active: <strong className="font-medium">{activeProject.name}</strong>
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {browserMode === 'table' && !browserCollapsed && (
                <ColumnFilterToggleButton
                  open={showProjColFilters}
                  activeCount={Object.values(projColFilters).filter((v) => v.trim() !== '').length}
                  onToggle={() => setShowProjColFilters((v) => !v)}
                  onClear={() =>
                    setProjColFilters({
                      name: '',
                      customerProduct: '',
                      projectType: '',
                      status: '',
                      priority: '',
                      dueDate: '',
                    })
                  }
                />
              )}
              <div className="flex items-center gap-0.5 p-0.5 bg-neutral-100 dark:bg-zinc-900 rounded-lg border border-neutral-200/70 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => {
                    setBrowserMode('cards');
                    setBrowserCollapsed(false);
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                    browserMode === 'cards'
                      ? 'bg-white dark:bg-black text-neutral-900 dark:text-neutral-100 shadow-xs'
                      : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100'
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                  <span>Cards</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBrowserMode('table');
                    setBrowserCollapsed(false);
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                    browserMode === 'table'
                      ? 'bg-white dark:bg-black text-neutral-900 dark:text-neutral-100 shadow-xs'
                      : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100'
                  }`}
                >
                  <List className="h-3.5 w-3.5" />
                  <span>Compact List</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setBrowserCollapsed((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-zinc-900 whitespace-nowrap"
              >
                {browserCollapsed ? (
                  <>
                    <ChevronDown className="h-3.5 w-3.5" />
                    <span>Show List</span>
                  </>
                ) : (
                  <>
                    <ChevronUp className="h-3.5 w-3.5" />
                    <span>Collapse</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {!browserCollapsed && (
            <>
              {filteredProjects.length === 0 ? (
                <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-8 text-center space-y-2.5">
                  <div className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                    No projects match the current filter criteria
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setProjectQuery('');
                      setTypeFilter('all');
                      setStatusFilter('all');
                      setPriorityFilter('all');
                      setPmQuery('');
                      setOverdueOnly(false);
                      setProjColFilters({
                        name: '',
                        customerProduct: '',
                        projectType: '',
                        status: '',
                        priority: '',
                        dueDate: '',
                      });
                    }}
                    className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
                  >
                    Reset all filters
                  </button>
                </div>
              ) : browserMode === 'table' ? (
                <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] overflow-hidden">
                  <div className="max-h-[340px] overflow-auto">
                    <table className="w-full text-left border-collapse">
                      <thead className="sticky top-0 z-10 bg-neutral-50 dark:bg-zinc-950 border-b border-neutral-200 dark:border-zinc-800 text-xs font-medium">
                        <tr>
                          <SortableTh label="Project" sortKey="name" sort={projSort} onSort={requestProjSort} className="py-2.5 px-4" />
                          <SortableTh label="Customer · Product" sortKey="customerProduct" sort={projSort} onSort={requestProjSort} className="py-2.5 px-3" />
                          <SortableTh label="Type" sortKey="projectType" sort={projSort} onSort={requestProjSort} className="py-2.5 px-3" />
                          <SortableTh label="Status" sortKey="status" sort={projSort} onSort={requestProjSort} className="py-2.5 px-3" />
                          <SortableTh label="Priority" sortKey="priority" sort={projSort} onSort={requestProjSort} className="py-2.5 px-3" />
                          <SortableTh label="Progress" sortKey="progress" sort={projSort} onSort={requestProjSort} className="py-2.5 px-3" />
                          <SortableTh label="Due Date" sortKey="dueDate" sort={projSort} onSort={requestProjSort} className="py-2.5 px-3" />
                          {editable && <th className="py-2.5 px-4 text-right text-neutral-500 dark:text-neutral-400 font-medium">Duplicate</th>}
                        </tr>
                        {showProjColFilters && (
                          <tr className="border-t border-neutral-200 dark:border-zinc-800 bg-neutral-100/80 dark:bg-zinc-900">
                            <th className="py-1.5 px-3">
                              <ColumnFilterInput value={projColFilters.name} onChange={(v) => setProjColFilters((p) => ({ ...p, name: v }))} placeholder="Project..." />
                            </th>
                            <th className="py-1.5 px-2">
                              <ColumnFilterInput value={projColFilters.customerProduct} onChange={(v) => setProjColFilters((p) => ({ ...p, customerProduct: v }))} placeholder="Customer / Product..." />
                            </th>
                            <th className="py-1.5 px-2">
                              <ColumnFilterInput value={projColFilters.projectType} onChange={(v) => setProjColFilters((p) => ({ ...p, projectType: v }))} placeholder="Type..." />
                            </th>
                            <th className="py-1.5 px-2">
                              <ColumnFilterInput value={projColFilters.status} onChange={(v) => setProjColFilters((p) => ({ ...p, status: v }))} placeholder="Status..." />
                            </th>
                            <th className="py-1.5 px-2">
                              <ColumnFilterInput value={projColFilters.priority} onChange={(v) => setProjColFilters((p) => ({ ...p, priority: v }))} placeholder="Priority..." />
                            </th>
                            <th className="py-1.5 px-2" />
                            <th className="py-1.5 px-2">
                              <ColumnFilterInput value={projColFilters.dueDate} onChange={(v) => setProjColFilters((p) => ({ ...p, dueDate: v }))} placeholder="YYYY-MM..." />
                            </th>
                            {editable && <th className="py-1.5 px-3" />}
                          </tr>
                        )}
                      </thead>
                      <tbody className="divide-y divide-neutral-100 dark:divide-zinc-800/80 text-xs">
                        {filteredProjects.map((proj) => {
                          const isSelected = activeProject?.id === proj.id;
                          const cust = state.customers.find((c) => c.id === proj.customerId);
                          const prod = state.products.find((pr) => pr.id === proj.productId);
                          const pTasks = state.tasks.filter((t) => t.projectId === proj.id && !t.archived);
                          const doneCount = pTasks.filter((t) => t.status === 'done').length;
                          const pct = pTasks.length > 0 ? Math.round((doneCount / pTasks.length) * 100) : 0;
                          const supportLogs =
                            proj.projectType === 'Support' && pTasks.length === 0
                              ? state.projectLogs.filter(
                                  (l) => l.projectId === proj.id && l.projectType === 'Support'
                                )
                              : [];
                          const openLogs = supportLogs.filter(
                            (l) => l.supportStatus === 'Open' || l.supportStatus === 'In Progress' || !l.supportStatus
                          ).length;
                          const closedLogs = supportLogs.filter(
                            (l) => l.supportStatus === 'Resolved' || l.supportStatus === 'Closed'
                          ).length;

                          return (
                            <tr
                              key={proj.id}
                              onClick={() => {
                                setSelectedProjectId(proj.id);
                                setSubView(getTabsForProjectType(proj.projectType ?? 'Implement')[0].id);
                                setLogSearch('');
                                setLogStatusFilter('all');
                              }}
                              className={`h-10 cursor-pointer transition-colors ${
                                isSelected
                                  ? 'bg-sky-50/70 dark:bg-sky-500/10'
                                  : 'hover:bg-neutral-50 dark:hover:bg-zinc-900/50'
                              }`}
                            >
                              <td className="py-2 px-4 font-medium text-neutral-900 dark:text-neutral-100 max-w-[260px]">
                                <div className="truncate">
                                  {proj.name}
                                  {proj.archived && (
                                    <span className="ml-1.5 text-[11px] font-normal text-neutral-400">
                                      (Archived)
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-2 px-3 text-neutral-600 dark:text-neutral-400 max-w-[220px]">
                                <div className="truncate">
                                  {cust?.name ?? 'Internal'} · {prod?.name ?? 'General'}
                                </div>
                              </td>
                              <td className="py-2 px-3 text-neutral-600 dark:text-neutral-300 whitespace-nowrap">
                                {proj.projectType ?? 'Implement'}
                              </td>
                              <td className="py-2 px-3 whitespace-nowrap">
                                <ProjectStatusBadge status={proj.status} />
                              </td>
                              <td className="py-2 px-3 whitespace-nowrap">
                                <PriorityBadge priority={proj.priority} />
                              </td>
                              <td className="py-2 px-3 whitespace-nowrap font-mono-tabular text-neutral-600 dark:text-neutral-400">
                                {pTasks.length > 0 ? (
                                  <div className="flex items-center gap-2">
                                    <span>
                                      {doneCount}/{pTasks.length} done
                                    </span>
                                    <div className="w-14 h-1.5 rounded-full bg-neutral-200 dark:bg-zinc-800 overflow-hidden">
                                      <div
                                        className="h-full bg-sky-600 dark:bg-sky-500"
                                        style={{ width: `${pct}%` }}
                                      />
                                    </div>
                                  </div>
                                ) : proj.projectType === 'Support' && supportLogs.length > 0 ? (
                                  <span>
                                    {openLogs} open · {closedLogs} resolved
                                  </span>
                                ) : (
                                  <span className="text-neutral-400">No tasks</span>
                                )}
                              </td>
                              <td className="py-2 px-3 whitespace-nowrap font-mono-tabular text-neutral-600 dark:text-neutral-400">
                                {proj.dueDate}
                              </td>
                              {editable && (
                                <td className="py-2 px-4 text-right whitespace-nowrap">
                                  <button
                                    type="button"
                                    title={`Duplicate ${proj.name}`}
                                    aria-label={`Duplicate ${proj.name}`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openDuplicateModal(proj);
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-neutral-200 dark:border-zinc-800 hover:bg-neutral-100 dark:hover:bg-zinc-800 text-neutral-700 dark:text-neutral-200"
                                  >
                                    <Copy className="h-3 w-3" />
                                    <span>Duplicate</span>
                                  </button>
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div className="max-h-[380px] overflow-y-auto pr-1 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                  {filteredProjects.map((proj) => {
                    const isSelected = activeProject?.id === proj.id;
                    const cust = state.customers.find((c) => c.id === proj.customerId);
                    const prod = state.products.find((pr) => pr.id === proj.productId);
                    const pTasks = state.tasks.filter((t) => t.projectId === proj.id && !t.archived);
                    const doneCount = pTasks.filter((t) => t.status === 'done').length;
                    const pct = pTasks.length > 0 ? Math.round((doneCount / pTasks.length) * 100) : 0;
                    const supportLogs =
                      proj.projectType === 'Support' && pTasks.length === 0
                        ? state.projectLogs.filter(
                            (l) => l.projectId === proj.id && l.projectType === 'Support'
                          )
                        : [];
                    const openLogs = supportLogs.filter(
                      (l) => l.supportStatus === 'Open' || l.supportStatus === 'In Progress' || !l.supportStatus
                    ).length;
                    const closedLogs = supportLogs.filter(
                      (l) => l.supportStatus === 'Resolved' || l.supportStatus === 'Closed'
                    ).length;

                    return (
                      <div
                        key={proj.id}
                        onClick={() => {
                          setSelectedProjectId(proj.id);
                          setSubView(getTabsForProjectType(proj.projectType ?? 'Implement')[0].id);
                          setLogSearch('');
                          setLogStatusFilter('all');
                        }}
                        className={`rounded-xl border p-3.5 cursor-pointer transition-colors space-y-2.5 ${
                          isSelected
                            ? 'border-sky-600 dark:border-sky-500 bg-sky-50/40 dark:bg-sky-500/10'
                            : 'border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] hover:border-neutral-300 dark:hover:border-zinc-700'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                              {cust?.name ?? 'Internal'} · {prod?.name ?? 'General'} · {proj.projectType ?? 'Implement'}
                              {proj.archived && ' · Archived'}
                            </div>
                            <h3 className="text-sm font-display font-semibold text-neutral-900 dark:text-neutral-100 truncate mt-0.5">
                              {proj.name}
                            </h3>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <PriorityBadge priority={proj.priority} />
                            {editable && (
                              <button
                                type="button"
                                title={`Duplicate ${proj.name}`}
                                aria-label={`Duplicate ${proj.name}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openDuplicateModal(proj);
                                }}
                                className="p-1 rounded-md text-neutral-400 hover:text-sky-600 dark:hover:text-sky-400 hover:bg-neutral-100 dark:hover:bg-zinc-800"
                              >
                                <Copy className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 text-xs">
                          <ProjectStatusBadge status={proj.status} />
                          <span className="font-mono-tabular text-neutral-500 dark:text-neutral-400">
                            {pTasks.length > 0
                              ? `${doneCount}/${pTasks.length} done`
                              : proj.projectType === 'Support' && supportLogs.length > 0
                              ? `${openLogs} open · ${closedLogs} resolved`
                              : 'No tasks'}
                            {' · Due '}
                            {proj.dueDate}
                          </span>
                        </div>

                        {pTasks.length > 0 && (
                          <div className="h-1 w-full rounded-full bg-neutral-200/80 dark:bg-zinc-800 overflow-hidden">
                            <div
                              className="h-full bg-sky-600 dark:bg-sky-500 transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {accessibleProjects.length === 0 && (
        <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-10 text-center space-y-3">
          <FolderKanban className="h-9 w-9 text-neutral-300 dark:text-zinc-700 mx-auto" />
          <div className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
            {isAdmin
              ? 'No projects created yet'
              : 'No projects created by you or assigned to you as a stakeholder yet'}
          </div>
          {editable && (
            <button
              type="button"
              onClick={openCreateProjectModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Create Your First Project</span>
            </button>
          )}
        </div>
      )}

      {/* Selected Project Workspace */}
      {activeProject && (
        <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] overflow-hidden">
          {/* Project Header & Sub-View Switcher */}
          <div className="p-5 border-b border-neutral-200 dark:border-zinc-800 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1 max-w-3xl">
                <div className="flex flex-wrap items-center gap-2">
                  <FolderKanban className="h-5 w-5 text-sky-600 dark:text-sky-400" />
                  <h2 className="text-lg font-display font-bold text-neutral-900 dark:text-neutral-100">
                    {activeProject.name}
                  </h2>
                  <ProjectStatusBadge status={activeProject.status} />
                  <PriorityBadge priority={activeProject.priority} />
                </div>
                <p className="text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
                  {activeProject.description}
                </p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-neutral-500 dark:text-neutral-400 pt-1">
                  <span>
                    Type:{' '}
                    <strong className="font-medium text-neutral-800 dark:text-neutral-200">
                      {activeProjectType}
                    </strong>
                  </span>
                  <span>
                    Customer:{' '}
                    <strong className="font-medium text-neutral-800 dark:text-neutral-200">
                      {state.customers.find((c) => c.id === activeProject.customerId)?.name ?? 'N/A'}
                    </strong>
                  </span>
                  <span>
                    Vendor:{' '}
                    <strong className="font-medium text-neutral-800 dark:text-neutral-200">
                      {state.vendors.find((v) => v.id === activeProject.vendorId)?.name ?? 'N/A'}
                    </strong>
                  </span>
                  <span>
                    Product:{' '}
                    <strong className="font-medium text-neutral-800 dark:text-neutral-200">
                      {state.products.find((p) => p.id === activeProject.productId)?.name ?? 'N/A'}
                    </strong>
                  </span>
                  <span className="font-mono-tabular">
                    {activeProject.startDate} → {activeProject.dueDate}
                  </span>
                </div>

                {/* Multi-Category Stakeholders & Roles (Auto-Sorted by Configured Role Rank) */}
                <div className="flex flex-wrap items-center gap-2 pt-1.5">
                  {sortProjectStakeholdersByRank(activeProject.pms, state.projectRoles).map((pm) => {
                    const rolesList = getStakeholderRoles(pm, state.projectRoles);
                    return (
                      <span
                        key={pm.id}
                        className="inline-flex items-center gap-1.5 rounded-md border border-neutral-200 dark:border-zinc-800 px-2 py-0.5 text-[11px] text-neutral-700 dark:text-neutral-300"
                      >
                        <span className="text-sky-600 dark:text-sky-400 font-medium">{pm.category}:</span>
                        <span>
                          {pm.name}
                          {rolesList.length > 0 ? ` — ${rolesList.join(' · ')}` : ''}
                          {pm.telegram ? ` · ${pm.telegram}` : pm.phone ? ` · ${pm.phone}` : ''}
                        </span>
                      </span>
                    );
                  })}
                  {editable && (
                    <button
                      type="button"
                      onClick={() => openEditProjectModal(activeProject)}
                      className="text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:underline px-1"
                    >
                      {activeProject.pms.length === 0 ? '+ Add Stakeholder & Role' : 'Manage Roles'}
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportTasksCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-zinc-900"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Export CSV</span>
                </button>
                {editable && (
                  <>
                    <button
                      type="button"
                      onClick={() => openDuplicateModal(activeProject)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-zinc-900 whitespace-nowrap"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      <span>Duplicate</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditProjectModal(activeProject)}
                      className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-zinc-900"
                    >
                      Edit Project
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateProject(activeProject.id, { archived: !activeProject.archived })
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-zinc-900"
                    >
                      <Archive className="h-3.5 w-3.5" />
                      <span>{activeProject.archived ? 'Unarchive' : 'Archive'}</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Sub-View Tabs (Scoped by Project Type) */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-neutral-100 dark:border-zinc-800">
              <div className="flex flex-wrap items-center gap-1 p-1 bg-neutral-100 dark:bg-zinc-900 rounded-lg">
                {availableTabs.map(({ id, label, Icon }) => {
                  const tabCount =
                    id === 'list' || id === 'ms-project'
                      ? projectTasks.length
                      : id === 'support-log' || id === 'presales-log' || id === 'implement-log'
                      ? totalProjectLogCount
                      : 0;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setSubView(id);
                        setLogSearch('');
                        setLogStatusFilter('all');
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                        effectiveSubView === id
                          ? 'bg-white dark:bg-black text-neutral-900 dark:text-neutral-100 shadow-sm'
                          : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{label}</span>
                      {tabCount > 0 && (
                        <span className="font-mono-tabular text-[11px] text-neutral-500 dark:text-neutral-400">
                          ({tabCount})
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                {editable && (effectiveSubView === 'list' || effectiveSubView === 'ms-project') && (
                  <ExcelImportActions
                    compact
                    templateTitle="Download Tasks Excel Template (.xlsx)"
                    importTitle="Import Tasks into Project from Excel (.xlsx / .csv)"
                    onDownloadTemplate={() =>
                      downloadExcelTemplate('tasks-import-template.xlsx', 'Tasks', [
                        { header: 'Title', example: 'Configure Telemetry Gateway', width: 28 },
                        { header: 'Parent Task', example: '', width: 22 },
                        { header: 'Status', example: 'todo', width: 14 },
                        { header: 'Priority', example: 'High', width: 12 },
                        { header: 'Assignee Email', example: 'chansathya.khy@ecamsolution.com', width: 30 },
                        { header: 'Start Date', example: activeProject.startDate, width: 14 },
                        { header: 'Due Date', example: activeProject.dueDate, width: 14 },
                        { header: 'Predecessors', example: '', width: 22 },
                        { header: 'Description', example: 'Install and verify production endpoints', width: 36 },
                      ])
                    }
                    onImportRows={(rows) => importTasks(activeProject.id, rows)}
                    onError={(msg) => notify(msg, 'error')}
                  />
                )}
              </div>
            </div>
          </div>

          {/* SUB-VIEW: MICROSOFT PROJECT STYLE SPLIT PLANNER (IMPLEMENT) */}
          {effectiveSubView === 'ms-project' && (
            <MsProjectPlanner
              project={activeProject}
              tasks={projectTasks}
              users={state.users}
              editable={editable}
              onOpenTaskDrawer={onOpenTaskDrawer}
              onCreateTask={createTask}
              onUpdateTask={updateTask}
              onDuplicateTask={duplicateTask}
              onBulkUpdateTasks={bulkUpdateTasks}
              onNotify={notify}
            />
          )}

          {/* SUB-VIEW: TO-DO LIST / RECURSIVE LIST TREE */}
          {effectiveSubView === 'list' && (
            <div className="space-y-0">
              <div className="px-5 py-3 border-b border-neutral-200 dark:border-zinc-800 bg-neutral-50/70 dark:bg-zinc-950/60 flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[180px] max-w-xs">
                  <Search className="h-3.5 w-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={taskSearch}
                    onChange={(e) => setTaskSearch(e.target.value)}
                    placeholder="Filter tasks..."
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black pl-8 pr-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                  />
                </div>
                <select
                  value={taskStatusFilter}
                  onChange={(e) => setTaskStatusFilter(e.target.value)}
                  className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-700 dark:text-neutral-200"
                >
                  <option value="all">All Statuses</option>
                  <option value="todo">To Do</option>
                  <option value="in progress">In Progress</option>
                  <option value="done">Done</option>
                  <option value="blocked">Blocked</option>
                </select>
                <select
                  value={taskPriorityFilter}
                  onChange={(e) => setTaskPriorityFilter(e.target.value)}
                  className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-700 dark:text-neutral-200"
                >
                  <option value="all">All Priorities</option>
                  <option value="Critical">Critical</option>
                  <option value="High">High</option>
                  <option value="Medium">Medium</option>
                  <option value="Low">Low</option>
                </select>
                <select
                  value={taskAssigneeFilter}
                  onChange={(e) => setTaskAssigneeFilter(e.target.value)}
                  className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-700 dark:text-neutral-200"
                >
                  <option value="all">All Assignees</option>
                  {state.users.filter((u) => u.isActive).map((u) => (
                    <option key={u.id} value={u.id}>{u.fullName}</option>
                  ))}
                </select>
                <ColumnFilterToggleButton
                  open={showTaskColFilters}
                  activeCount={Object.values(taskColFilters).filter((v) => v.trim() !== '').length}
                  onToggle={() => setShowTaskColFilters((v) => !v)}
                  onClear={() => setTaskColFilters({ title: '', assignee: '', dueDate: '', priority: '', status: '' })}
                />
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-neutral-200 dark:border-zinc-800 text-xs font-medium">
                      <SortableTh label="Task" sortKey="title" sort={taskSort} onSort={requestTaskSort} className="py-2.5 px-5" />
                      <SortableTh label="Assignee" sortKey="assignee" sort={taskSort} onSort={requestTaskSort} className="py-2.5 px-3" />
                      <SortableTh label="Due Date" sortKey="dueDate" sort={taskSort} onSort={requestTaskSort} className="py-2.5 px-3" />
                      <SortableTh label="Priority" sortKey="priority" sort={taskSort} onSort={requestTaskSort} className="py-2.5 px-3" />
                      <SortableTh label="Status" sortKey="status" sort={taskSort} onSort={requestTaskSort} className="py-2.5 px-3" />
                      {editable && <th className="py-2.5 px-5 text-right text-neutral-500 dark:text-neutral-400 font-medium">Actions</th>}
                    </tr>
                    {showTaskColFilters && (
                      <tr className="border-b border-neutral-200 dark:border-zinc-800 bg-neutral-50/80 dark:bg-zinc-900/40">
                        <th className="py-1.5 px-4">
                          <ColumnFilterInput value={taskColFilters.title} onChange={(v) => setTaskColFilters((p) => ({ ...p, title: v }))} placeholder="Task title..." />
                        </th>
                        <th className="py-1.5 px-2">
                          <ColumnFilterInput value={taskColFilters.assignee} onChange={(v) => setTaskColFilters((p) => ({ ...p, assignee: v }))} placeholder="Assignee..." />
                        </th>
                        <th className="py-1.5 px-2">
                          <ColumnFilterInput value={taskColFilters.dueDate} onChange={(v) => setTaskColFilters((p) => ({ ...p, dueDate: v }))} placeholder="YYYY-MM..." />
                        </th>
                        <th className="py-1.5 px-2">
                          <ColumnFilterInput value={taskColFilters.priority} onChange={(v) => setTaskColFilters((p) => ({ ...p, priority: v }))} placeholder="Priority..." />
                        </th>
                        <th className="py-1.5 px-2">
                          <ColumnFilterInput value={taskColFilters.status} onChange={(v) => setTaskColFilters((p) => ({ ...p, status: v }))} placeholder="Status..." />
                        </th>
                        {editable && <th className="py-1.5 px-4" />}
                      </tr>
                    )}
                  </thead>
                  <tbody className="divide-y divide-neutral-100 dark:divide-zinc-800 text-xs">
                    {visibleListTasks.map(({ task, depth, hasChildren }) => {
                      const assignee = state.users.find((u) => u.id === task.assigneeId);
                      const overdue = isTaskOverdue(task);
                      const conflicts = getTaskScheduleConflicts(task, projectTasks);
                      const showTreeIndent = !taskSort.key && !hasActiveTaskFilters;
                      return (
                        <tr
                          key={task.id}
                          className={
                            overdue
                              ? 'bg-red-50/40 dark:bg-red-500/10 hover:bg-red-50/70 dark:hover:bg-red-500/15'
                              : 'hover:bg-neutral-50 dark:hover:bg-zinc-900/60'
                          }
                        >
                          <td className="py-2.5 px-5 min-w-[220px]">
                            <div
                              className="flex items-center gap-2 min-w-0"
                              style={{ paddingLeft: showTreeIndent ? `${depth * 20}px` : undefined }}
                            >
                              {showTreeIndent && hasChildren ? (
                                <button
                                  type="button"
                                  onClick={() => toggleCollapse(task.id)}
                                  className="p-0.5 rounded text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                                  aria-label="Toggle subtasks"
                                >
                                  {collapsedTaskIds.has(task.id) ? (
                                    <ChevronRight className="h-4 w-4" />
                                  ) : (
                                    <ChevronDown className="h-4 w-4" />
                                  )}
                                </button>
                              ) : (
                                showTreeIndent && <span className="w-5 shrink-0" />
                              )}

                              <button
                                type="button"
                                onClick={() => onOpenTaskDrawer(task.id)}
                                className={`text-sm font-medium text-left truncate hover:text-sky-600 dark:hover:text-sky-400 ${
                                  overdue ? 'text-red-700 dark:text-red-400' : 'text-neutral-900 dark:text-neutral-100'
                                }`}
                              >
                                {task.title}
                              </button>

                              {conflicts.length > 0 && (
                                <span
                                  title="Schedule conflict: starts before predecessor finishes"
                                  className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded px-1.5 py-0.5 shrink-0"
                                >
                                  <AlertTriangle className="h-3 w-3" />
                                  Conflict
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {assignee ? (
                              <div className="flex items-center gap-1.5 text-neutral-600 dark:text-neutral-400">
                                <UserAvatar name={assignee.fullName} avatarUrl={assignee.avatarUrl} size="xs" />
                                <span className="max-w-[120px] truncate">{assignee.fullName}</span>
                              </div>
                            ) : (
                              <span className="text-neutral-400">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={`font-mono-tabular ${
                                overdue ? 'text-red-600 dark:text-red-400 font-semibold' : 'text-neutral-500'
                              }`}
                            >
                              {task.dueDate}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <PriorityBadge priority={task.priority} />
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {editable ? (
                              <select
                                value={task.status}
                                aria-label={`Status for ${task.title}`}
                                onChange={(e) => updateTask(task.id, { status: e.target.value as TaskStatus })}
                                className="rounded-md border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black px-2 py-1 text-xs text-neutral-800 dark:text-neutral-200"
                              >
                                <option value="todo">To Do</option>
                                <option value="in progress">In Progress</option>
                                <option value="done">Done</option>
                                <option value="blocked">Blocked</option>
                              </select>
                            ) : (
                              <TaskStatusBadge status={task.status} />
                            )}
                          </td>
                          {editable && (
                            <td className="py-2.5 px-5 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => duplicateTask(task.id)}
                                  title="Duplicate task subtree"
                                  className="p-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                                >
                                  <Copy className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => deleteTask(task.id)}
                                  title="Delete task"
                                  className="p-1 text-neutral-400 hover:text-red-600 dark:hover:text-red-400"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                    {visibleListTasks.length === 0 && (
                      <tr>
                        <td
                          colSpan={editable ? 6 : 5}
                          className="p-8 text-center text-sm text-neutral-500 dark:text-neutral-400"
                        >
                          {projectTasks.length === 0 ? 'No tasks in this project yet.' : 'No tasks match the active filters.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {editable && (
                <form
                  onSubmit={handleQuickAddRootTask}
                  className="p-4 bg-neutral-50 dark:bg-black border-t border-neutral-200 dark:border-zinc-800 flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={quickTaskTitle}
                    onChange={(e) => setQuickTaskTitle(e.target.value)}
                    placeholder="Add a new root task to this project..."
                    className="flex-1 rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] px-3 py-2 text-xs text-neutral-900 dark:text-neutral-100"
                  />
                  <button
                    type="submit"
                    disabled={!quickTaskTitle.trim()}
                    className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium disabled:opacity-40"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Task
                  </button>
                </form>
              )}
            </div>
          )}

          {/* SUB-VIEW: PROJECT STATUS UPDATES (WITH SELECTABLE MEETING/STATUS DATE + LOGGED AUDIT DATE) */}
          {effectiveSubView === 'updates' && (
            <div className="p-5 space-y-5">
              {editable && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!updateMsg.trim()) return;
                    postProjectUpdate(
                      activeProject.id,
                      updateMsg.trim(),
                      updateHealth,
                      updateStatusDate
                    );
                    setUpdateMsg('');
                  }}
                  className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-neutral-700 dark:text-neutral-200">
                      Post Project Status Update
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 text-xs text-neutral-600 dark:text-neutral-400">
                        <span>Status / Meeting Date:</span>
                        <input
                          type="date"
                          required
                          value={updateStatusDate}
                          onChange={(e) => setUpdateStatusDate(e.target.value)}
                          className="font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] px-2.5 py-1 text-xs text-neutral-900 dark:text-neutral-100"
                        />
                      </label>
                      <select
                        value={updateHealth}
                        onChange={(e) =>
                          setUpdateHealth(e.target.value as ProjectUpdate['healthStatus'])
                        }
                        className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] px-2.5 py-1 text-xs text-neutral-900 dark:text-neutral-100"
                      >
                        <option value="On Track">On Track</option>
                        <option value="At Risk">At Risk</option>
                        <option value="Delayed">Delayed</option>
                      </select>
                    </div>
                  </div>
                  <textarea
                    rows={2}
                    value={updateMsg}
                    onChange={(e) => setUpdateMsg(e.target.value)}
                    placeholder="Share milestone progress, meeting notes, blockers, or stakeholder decisions..."
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-3 text-xs text-neutral-900 dark:text-neutral-100"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-neutral-400">
                      System will also record the exact logged date/time automatically.
                    </span>
                    <button
                      type="submit"
                      disabled={!updateMsg.trim()}
                      className="px-4 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium disabled:opacity-40"
                    >
                      Post Update
                    </button>
                  </div>
                </form>
              )}

              <div className="space-y-3">
                {state.projectUpdates
                  .filter((u) => u.projectId === activeProject.id)
                  .sort((a, b) => {
                    const aDate = a.statusDate ?? a.createdAt.slice(0, 10);
                    const bDate = b.statusDate ?? b.createdAt.slice(0, 10);
                    return bDate.localeCompare(aDate) || b.createdAt.localeCompare(a.createdAt);
                  })
                  .map((upd) => {
                    const author = state.users.find((u) => u.id === upd.authorId);
                    const healthCls =
                      upd.healthStatus === 'On Track'
                        ? 'text-sky-700 bg-sky-50 border-sky-200 dark:text-sky-400 dark:bg-sky-500/10 dark:border-sky-500/30'
                        : upd.healthStatus === 'At Risk'
                        ? 'text-amber-700 bg-amber-50 border-amber-200 dark:text-amber-400 dark:bg-amber-500/10 dark:border-amber-500/30'
                        : 'text-red-700 bg-red-50 border-red-200 dark:text-red-400 dark:bg-red-500/10 dark:border-red-500/30';
                    const meetingDate = upd.statusDate ?? upd.createdAt.slice(0, 10);
                    const loggedDisplay = `${upd.createdAt.slice(0, 10)} ${upd.createdAt.slice(11, 16)}`;
                    return (
                      <div
                        key={upd.id}
                        className="rounded-xl border border-neutral-200 dark:border-zinc-800 p-4 space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <UserAvatar
                              name={author?.fullName ?? 'Team'}
                              avatarUrl={author?.avatarUrl}
                              size="xs"
                            />
                            <span className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                              {author?.fullName}
                            </span>
                            <span className={`rounded border px-2 py-0.5 text-[11px] font-medium ${healthCls}`}>
                              {upd.healthStatus}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 text-[11px] font-mono-tabular text-neutral-500 dark:text-neutral-400">
                            <span className="font-semibold text-neutral-800 dark:text-neutral-200">
                              Status Date: {meetingDate}
                            </span>
                            <span>·</span>
                            <span>Logged: {loggedDisplay}</span>
                          </div>
                        </div>
                        <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed whitespace-pre-line">
                          {upd.message}
                        </p>
                      </div>
                    );
                  })}

                {state.projectUpdates.filter((u) => u.projectId === activeProject.id).length === 0 && (
                  <div className="p-8 text-center text-xs text-neutral-500 dark:text-neutral-400">
                    No status updates recorded yet.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* SUB-VIEW: TYPE-SPECIFIC LOG (PRESALES / IMPLEMENT / SUPPORT) */}
          {(effectiveSubView === 'presales-log' ||
            effectiveSubView === 'implement-log' ||
            effectiveSubView === 'support-log') && (
            <div className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-display font-semibold text-neutral-900 dark:text-neutral-100">
                    {activeLogType === 'Support'
                      ? 'Support Issue & Resolution Log'
                      : activeLogType === 'Presales'
                      ? 'Presales Inquiry, Demo & Quotation Log'
                      : 'Implementation Milestone & Go-Live Log'}
                  </h3>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 font-mono-tabular">
                    {projectLogs.length} {projectLogs.length === 1 ? 'entry' : 'entries'} · {activeLogType}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="h-3.5 w-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={logSearch}
                      onChange={(e) => setLogSearch(e.target.value)}
                      placeholder="Search log entries..."
                      className="pl-8 pr-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black text-xs w-44 text-neutral-900 dark:text-neutral-100"
                    />
                  </div>

                  <select
                    value={logStatusFilter}
                    onChange={(e) => setLogStatusFilter(e.target.value)}
                    className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="all">
                      {activeLogType === 'Presales' ? 'All Stages' : 'All Statuses'}
                    </option>
                    {activeLogType === 'Support' && (
                      <>
                        <option value="Open">Open</option>
                        <option value="In Progress">In Progress</option>
                        <option value="Resolved">Resolved</option>
                        <option value="Closed">Closed</option>
                      </>
                    )}
                    {activeLogType === 'Presales' && (
                      <>
                        <option value="Discovery">Discovery</option>
                        <option value="Demo Scheduled">Demo Scheduled</option>
                        <option value="Proposal Sent">Proposal Sent</option>
                        <option value="Negotiation">Negotiation</option>
                        <option value="Won">Won</option>
                        <option value="Lost">Lost</option>
                      </>
                    )}
                    {activeLogType === 'Implement' && (
                      <>
                        <option value="Planned">Planned</option>
                        <option value="In Progress">In Progress</option>
                        <option value="UAT">UAT</option>
                        <option value="Go-Live">Go-Live</option>
                        <option value="Completed">Completed</option>
                      </>
                    )}
                  </select>

                  <ColumnFilterToggleButton
                    open={showLogColFilters}
                    activeCount={Object.values(logColFilters).filter((v) => v.trim() !== '').length}
                    onToggle={() => setShowLogColFilters((v) => !v)}
                    onClear={() =>
                      setLogColFilters({
                        date1: '',
                        text1: '',
                        contact: '',
                        via: '',
                        date2: '',
                        date3: '',
                        ref: '',
                        status: '',
                        pic: '',
                        remark: '',
                      })
                    }
                  />

                  <button
                    type="button"
                    onClick={handleExportProjectLogsCsv}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-zinc-900 whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Export Log CSV</span>
                  </button>

                  {editable && (
                    <button
                      type="button"
                      onClick={openCreateLogModal}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium whitespace-nowrap"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>
                        {activeLogType === 'Support'
                          ? 'Log Support Issue'
                          : activeLogType === 'Presales'
                          ? 'Log Presales Activity'
                          : 'Log Milestone'}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              <div className="rounded-lg border border-neutral-200 dark:border-zinc-800 overflow-x-auto">
                {activeLogType === 'Support' && (
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-neutral-200 dark:border-zinc-800 text-xs font-medium">
                        <SortableTh label="Issue Date" sortKey="date1" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        <SortableTh label="Description" sortKey="text1" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        <SortableTh label="Raised By (Customer)" sortKey="contact" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        <SortableTh label="Via" sortKey="via" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        <SortableTh label="PIC" sortKey="pic" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        <SortableTh label="Status" sortKey="status" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        <SortableTh label="Resolved Date" sortKey="date2" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        <SortableTh label="Remark" sortKey="remark" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        {editable && <th className="py-2.5 px-3 text-right text-neutral-500 dark:text-neutral-400 font-medium">Actions</th>}
                      </tr>
                      {showLogColFilters && (
                        <tr className="border-b border-neutral-200 dark:border-zinc-800 bg-neutral-50/80 dark:bg-zinc-900/40">
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.date1} onChange={(v) => setLogColFilters((p) => ({ ...p, date1: v }))} placeholder="Date..." /></th>
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.text1} onChange={(v) => setLogColFilters((p) => ({ ...p, text1: v }))} placeholder="Description..." /></th>
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.contact} onChange={(v) => setLogColFilters((p) => ({ ...p, contact: v }))} placeholder="Customer..." /></th>
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.via} onChange={(v) => setLogColFilters((p) => ({ ...p, via: v }))} placeholder="Via..." /></th>
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.pic} onChange={(v) => setLogColFilters((p) => ({ ...p, pic: v }))} placeholder="PIC..." /></th>
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.status} onChange={(v) => setLogColFilters((p) => ({ ...p, status: v }))} placeholder="Status..." /></th>
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.date2} onChange={(v) => setLogColFilters((p) => ({ ...p, date2: v }))} placeholder="Resolved..." /></th>
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.remark} onChange={(v) => setLogColFilters((p) => ({ ...p, remark: v }))} placeholder="Remark..." /></th>
                          {editable && <th className="py-1.5 px-2" />}
                        </tr>
                      )}
                    </thead>
                    <tbody className="divide-y divide-neutral-100 dark:divide-zinc-800 text-xs">
                      {projectLogs.map((entry) => {
                        const pic = state.users.find((u) => u.id === entry.picUserId);
                        const contact = activeCustomerContacts.find(
                          (c) => c.id === entry.raisedByContactId
                        );
                        const status = entry.supportStatus ?? 'Open';
                        const statusCls =
                          status === 'Resolved' || status === 'Closed'
                            ? 'text-emerald-700 bg-emerald-50 border-emerald-200 dark:text-emerald-400 dark:bg-emerald-500/10 dark:border-emerald-500/30'
                            : status === 'In Progress'
                            ? 'text-sky-700 bg-sky-50 border-sky-200 dark:text-sky-400 dark:bg-sky-500/10 dark:border-sky-500/30'
                            : 'text-amber-700 bg-amber-50 border-amber-200 dark:text-amber-400 dark:bg-amber-500/10 dark:border-amber-500/30';
                        return (
                          <tr key={entry.id} className="hover:bg-neutral-50 dark:hover:bg-zinc-900/60 align-top">
                            <td className="py-2.5 px-3 font-mono-tabular whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                              {entry.issueDate || '—'}
                            </td>
                            <td className="py-2.5 px-3 text-neutral-900 dark:text-neutral-100 min-w-[200px] max-w-[300px] break-words">
                              {entry.description || '—'}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                              <div className="font-medium">{entry.raisedByName || contact?.name || '—'}</div>
                              {(contact?.role || contact?.telegram || contact?.phone) && (
                                <div className="text-[11px] text-neutral-500 dark:text-neutral-400">
                                  {[contact?.role, contact?.telegram || contact?.phone]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                              {entry.via || '—'}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                              {pic?.fullName ?? entry.picName ?? '—'}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span className={`inline-block rounded border px-2 py-0.5 text-[11px] font-medium ${statusCls}`}>
                                {status}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 font-mono-tabular whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                              {entry.resolvedDate || '—'}
                            </td>
                            <td className="py-2.5 px-3 text-neutral-600 dark:text-neutral-400 min-w-[140px] max-w-[220px] break-words">
                              {entry.remark || '—'}
                            </td>
                            {editable && (
                              <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  {(status === 'Open' || status === 'In Progress') && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => handleQuickResolveSupport(entry, 'Resolved')}
                                        title="Quick Resolve case"
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 text-[11px] font-medium"
                                      >
                                        <Check className="h-3 w-3" />
                                        <span>Resolve</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleQuickResolveSupport(entry, 'Closed')}
                                        title="Resolve & Close case immediately"
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-neutral-200 dark:border-zinc-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-zinc-800 text-[11px] font-medium"
                                      >
                                        <CheckCircle2 className="h-3 w-3" />
                                        <span>Close</span>
                                      </button>
                                    </>
                                  )}
                                  {status === 'Resolved' && (
                                    <button
                                      type="button"
                                      onClick={() => handleQuickResolveSupport(entry, 'Closed')}
                                      title="Close resolved case"
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 text-[11px] font-medium"
                                    >
                                      <CheckCircle2 className="h-3 w-3" />
                                      <span>Close Case</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => openEditLogModal(entry)}
                                    className="p-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                                    aria-label="Edit support log entry"
                                  >
                                    <Edit2 className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => deleteProjectLog(entry.id)}
                                    className="p-1 text-neutral-400 hover:text-red-600 dark:hover:text-red-400"
                                    aria-label="Delete support log entry"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}

                {activeLogType === 'Presales' && (
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-neutral-200 dark:border-zinc-800 text-xs font-medium">
                        <SortableTh label="Log Date" sortKey="date1" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        <SortableTh label="Inquiry / Requirement" sortKey="text1" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        <SortableTh label="Customer Contact" sortKey="contact" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        <SortableTh label="Via" sortKey="via" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        <SortableTh label="Demo Date" sortKey="date2" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        <SortableTh label="Quotation / Ref" sortKey="ref" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        <SortableTh label="Stage" sortKey="status" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        <SortableTh label="PIC" sortKey="pic" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        <SortableTh label="Remark" sortKey="remark" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        {editable && <th className="py-2.5 px-3 text-right text-neutral-500 dark:text-neutral-400 font-medium">Actions</th>}
                      </tr>
                      {showLogColFilters && (
                        <tr className="border-b border-neutral-200 dark:border-zinc-800 bg-neutral-50/80 dark:bg-zinc-900/40">
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.date1} onChange={(v) => setLogColFilters((p) => ({ ...p, date1: v }))} placeholder="Date..." /></th>
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.text1} onChange={(v) => setLogColFilters((p) => ({ ...p, text1: v }))} placeholder="Inquiry..." /></th>
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.contact} onChange={(v) => setLogColFilters((p) => ({ ...p, contact: v }))} placeholder="Contact..." /></th>
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.via} onChange={(v) => setLogColFilters((p) => ({ ...p, via: v }))} placeholder="Via..." /></th>
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.date2} onChange={(v) => setLogColFilters((p) => ({ ...p, date2: v }))} placeholder="Demo..." /></th>
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.ref} onChange={(v) => setLogColFilters((p) => ({ ...p, ref: v }))} placeholder="Quote..." /></th>
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.status} onChange={(v) => setLogColFilters((p) => ({ ...p, status: v }))} placeholder="Stage..." /></th>
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.pic} onChange={(v) => setLogColFilters((p) => ({ ...p, pic: v }))} placeholder="PIC..." /></th>
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.remark} onChange={(v) => setLogColFilters((p) => ({ ...p, remark: v }))} placeholder="Remark..." /></th>
                          {editable && <th className="py-1.5 px-2" />}
                        </tr>
                      )}
                    </thead>
                    <tbody className="divide-y divide-neutral-100 dark:divide-zinc-800 text-xs">
                      {projectLogs.map((entry) => {
                        const pic = state.users.find((u) => u.id === entry.picUserId);
                        const stage = entry.presalesStage ?? 'Discovery';
                        const stageCls =
                          stage === 'Won'
                            ? 'text-emerald-700 bg-emerald-50 border-emerald-200 dark:text-emerald-400 dark:bg-emerald-500/10 dark:border-emerald-500/30'
                            : stage === 'Lost'
                            ? 'text-red-700 bg-red-50 border-red-200 dark:text-red-400 dark:bg-red-500/10 dark:border-red-500/30'
                            : 'text-sky-700 bg-sky-50 border-sky-200 dark:text-sky-400 dark:bg-sky-500/10 dark:border-sky-500/30';
                        return (
                          <tr key={entry.id} className="hover:bg-neutral-50 dark:hover:bg-zinc-900/60 align-top">
                            <td className="py-2.5 px-3 font-mono-tabular whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                              {entry.logDate || '—'}
                            </td>
                            <td className="py-2.5 px-3 text-neutral-900 dark:text-neutral-100 min-w-[200px] max-w-[280px] break-words">
                              {entry.inquiry || '—'}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                              {entry.customerContactName || '—'}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                              {entry.via || '—'}
                            </td>
                            <td className="py-2.5 px-3 font-mono-tabular whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                              {entry.demoDate || '—'}
                            </td>
                            <td className="py-2.5 px-3 font-mono-tabular whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                              {entry.quotationRef || '—'}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span className={`inline-block rounded border px-2 py-0.5 text-[11px] font-medium ${stageCls}`}>
                                {stage}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                              {pic?.fullName ?? entry.picName ?? '—'}
                            </td>
                            <td className="py-2.5 px-3 text-neutral-600 dark:text-neutral-400 min-w-[140px] max-w-[220px] break-words">
                              {entry.remark || '—'}
                            </td>
                            {editable && (
                              <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => openEditLogModal(entry)}
                                  className="p-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                                  aria-label="Edit presales log entry"
                                >
                                  <Edit2 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => deleteProjectLog(entry.id)}
                                  className="p-1 text-neutral-400 hover:text-red-600 dark:hover:text-red-400"
                                  aria-label="Delete presales log entry"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}

                {activeLogType === 'Implement' && (
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-neutral-200 dark:border-zinc-800 text-xs font-medium">
                        <SortableTh label="Phase / Milestone" sortKey="date1" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        <SortableTh label="Scope / Deliverable" sortKey="text1" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        <SortableTh label="Target Date" sortKey="date2" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        <SortableTh label="UAT Date" sortKey="date3" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        <SortableTh label="Go-Live Date" sortKey="ref" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        <SortableTh label="Status" sortKey="status" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        <SortableTh label="PIC" sortKey="pic" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        <SortableTh label="Remark" sortKey="remark" sort={logSort} onSort={requestLogSort} className="py-2.5 px-3" />
                        {editable && <th className="py-2.5 px-3 text-right text-neutral-500 dark:text-neutral-400 font-medium">Actions</th>}
                      </tr>
                      {showLogColFilters && (
                        <tr className="border-b border-neutral-200 dark:border-zinc-800 bg-neutral-50/80 dark:bg-zinc-900/40">
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.date1} onChange={(v) => setLogColFilters((p) => ({ ...p, date1: v }))} placeholder="Phase..." /></th>
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.text1} onChange={(v) => setLogColFilters((p) => ({ ...p, text1: v }))} placeholder="Scope..." /></th>
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.date2} onChange={(v) => setLogColFilters((p) => ({ ...p, date2: v }))} placeholder="Target..." /></th>
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.date3} onChange={(v) => setLogColFilters((p) => ({ ...p, date3: v }))} placeholder="UAT..." /></th>
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.ref} onChange={(v) => setLogColFilters((p) => ({ ...p, ref: v }))} placeholder="Go-Live..." /></th>
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.status} onChange={(v) => setLogColFilters((p) => ({ ...p, status: v }))} placeholder="Status..." /></th>
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.pic} onChange={(v) => setLogColFilters((p) => ({ ...p, pic: v }))} placeholder="PIC..." /></th>
                          <th className="py-1.5 px-2"><ColumnFilterInput value={logColFilters.remark} onChange={(v) => setLogColFilters((p) => ({ ...p, remark: v }))} placeholder="Remark..." /></th>
                          {editable && <th className="py-1.5 px-2" />}
                        </tr>
                      )}
                    </thead>
                    <tbody className="divide-y divide-neutral-100 dark:divide-zinc-800 text-xs">
                      {projectLogs.map((entry) => {
                        const pic = state.users.find((u) => u.id === entry.picUserId);
                        const status = entry.implementStatus ?? 'Planned';
                        const statusCls =
                          status === 'Completed' || status === 'Go-Live'
                            ? 'text-emerald-700 bg-emerald-50 border-emerald-200 dark:text-emerald-400 dark:bg-emerald-500/10 dark:border-emerald-500/30'
                            : status === 'UAT'
                            ? 'text-amber-700 bg-amber-50 border-amber-200 dark:text-amber-400 dark:bg-amber-500/10 dark:border-amber-500/30'
                            : 'text-sky-700 bg-sky-50 border-sky-200 dark:text-sky-400 dark:bg-sky-500/10 dark:border-sky-500/30';
                        return (
                          <tr key={entry.id} className="hover:bg-neutral-50 dark:hover:bg-zinc-900/60 align-top">
                            <td className="py-2.5 px-3 font-medium text-neutral-900 dark:text-neutral-100 whitespace-nowrap">
                              {entry.phase || '—'}
                            </td>
                            <td className="py-2.5 px-3 text-neutral-700 dark:text-neutral-300 min-w-[200px] max-w-[280px] break-words">
                              {entry.scope || '—'}
                            </td>
                            <td className="py-2.5 px-3 font-mono-tabular whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                              {entry.targetDate || '—'}
                            </td>
                            <td className="py-2.5 px-3 font-mono-tabular whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                              {entry.uatDate || '—'}
                            </td>
                            <td className="py-2.5 px-3 font-mono-tabular whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                              {entry.goLiveDate || '—'}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span className={`inline-block rounded border px-2 py-0.5 text-[11px] font-medium ${statusCls}`}>
                                {status}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap text-neutral-700 dark:text-neutral-300">
                              {pic?.fullName ?? entry.picName ?? '—'}
                            </td>
                            <td className="py-2.5 px-3 text-neutral-600 dark:text-neutral-400 min-w-[140px] max-w-[220px] break-words">
                              {entry.remark || '—'}
                            </td>
                            {editable && (
                              <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => openEditLogModal(entry)}
                                  className="p-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                                  aria-label="Edit implementation log entry"
                                >
                                  <Edit2 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => deleteProjectLog(entry.id)}
                                  className="p-1 text-neutral-400 hover:text-red-600 dark:hover:text-red-400"
                                  aria-label="Delete implementation log entry"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}

                {projectLogs.length === 0 && (
                  <div className="py-12 px-4 text-center space-y-3">
                    <ClipboardList className="h-8 w-8 text-neutral-300 dark:text-zinc-700 mx-auto" />
                    <div className="text-xs text-neutral-500 dark:text-neutral-400">
                      No {activeLogType.toLowerCase()} log entries recorded for this project yet.
                    </div>
                    {editable && (
                      <button
                        type="button"
                        onClick={openCreateLogModal}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>
                          {activeLogType === 'Support'
                            ? 'Log First Support Issue'
                            : activeLogType === 'Presales'
                            ? 'Log First Presales Entry'
                            : 'Log First Implementation Milestone'}
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Create / Edit Project Modal */}
      {projectModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/65" onClick={() => setProjectModalOpen(false)} />
          <div className="relative z-10 w-full max-w-2xl rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] shadow-2xl max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-neutral-200 dark:border-zinc-800 flex items-center justify-between">
              <h3 className="text-base font-display font-semibold text-neutral-900 dark:text-neutral-100">
                {editingProject ? `Edit ${editingProject.name}` : 'Create New Project'}
              </h3>
              <button type="button" onClick={() => setProjectModalOpen(false)} className="text-neutral-400 hover:text-neutral-200">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleProjectSubmit} className="p-6 overflow-y-auto space-y-4 text-sm">
              <div>
                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Project Name</label>
                <input
                  required
                  type="text"
                  value={pForm.name}
                  onChange={(e) => setPForm({ ...pForm, name: e.target.value })}
                  className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Description</label>
                <textarea
                  rows={2}
                  value={pForm.description}
                  onChange={(e) => setPForm({ ...pForm, description: e.target.value })}
                  className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Project Type</label>
                  <select
                    value={pForm.projectType}
                    onChange={(e) => setPForm({ ...pForm, projectType: e.target.value as ProjectType })}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-xs text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="Presales">Presales</option>
                    <option value="Implement">Implement</option>
                    <option value="Support">Support</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Status</label>
                  <select
                    value={pForm.status}
                    onChange={(e) => setPForm({ ...pForm, status: e.target.value as ProjectStatus })}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-xs text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="Planning">Planning</option>
                    <option value="Active">Active</option>
                    <option value="On Hold">On Hold</option>
                    <option value="Completed">Completed</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Priority</label>
                  <select
                    value={pForm.priority}
                    onChange={(e) => setPForm({ ...pForm, priority: e.target.value as ProjectPriority })}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-xs text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="Low">Low</option>
                    <option value="Medium">Medium</option>
                    <option value="High">High</option>
                    <option value="Critical">Critical</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Start</label>
                  <input
                    type="date"
                    value={pForm.startDate}
                    onChange={(e) => setPForm({ ...pForm, startDate: e.target.value })}
                    className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2 py-2 text-xs text-neutral-900 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Due</label>
                  <input
                    type="date"
                    value={pForm.dueDate}
                    onChange={(e) => setPForm({ ...pForm, dueDate: e.target.value })}
                    className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2 py-2 text-xs text-neutral-900 dark:text-neutral-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Customer</label>
                  <select
                    value={pForm.customerId}
                    onChange={(e) => {
                      setPForm({ ...pForm, customerId: e.target.value });
                      setPmDraft((prev) => ({ ...prev, contactId: '' }));
                    }}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-xs text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="">None (Internal)</option>
                    {state.customers.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Vendor</label>
                  <select
                    value={pForm.vendorId}
                    onChange={(e) => {
                      const nextVendorId = e.target.value;
                      const nextProducts = state.products.filter((p) => p.vendorId === nextVendorId);
                      const keepProduct = nextProducts.some((p) => p.id === pForm.productId);
                      setPForm({
                        ...pForm,
                        vendorId: nextVendorId,
                        productId: keepProduct ? pForm.productId : nextProducts[0]?.id ?? '',
                      });
                      setPmDraft((prev) => ({ ...prev, contactId: '' }));
                    }}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-xs text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="">None</option>
                    {state.vendors.map((v) => (
                      <option key={v.id} value={v.id}>{v.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Product</label>
                  <select
                    value={pForm.productId}
                    onChange={(e) => setPForm({ ...pForm, productId: e.target.value })}
                    disabled={!pForm.vendorId || modalVendorProducts.length === 0}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-xs text-neutral-900 dark:text-neutral-100 disabled:opacity-60"
                  >
                    {!pForm.vendorId ? (
                      <option value="">Select a Vendor first...</option>
                    ) : modalVendorProducts.length === 0 ? (
                      <option value="">No products linked to vendor</option>
                    ) : (
                      <>
                        <option value="">None</option>
                        {modalVendorProducts.map((pr) => (
                          <option key={pr.id} value={pr.id}>{pr.name}</option>
                        ))}
                      </>
                    )}
                  </select>
                  {pForm.vendorId && modalVendorProducts.length === 0 && (
                    <p className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">
                      Link products to this vendor in Project Config.
                    </p>
                  )}
                </div>
              </div>

              {/* Multi-Category Project Stakeholders & Multiple Roles */}
              <div className="pt-2 border-t border-neutral-100 dark:border-zinc-800 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
                    Project Stakeholders &amp; Roles (Multiple roles supported · Sorted by Project Config rank)
                  </div>
                  <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                    Internal (eCam) roles sync to each stakeholder&apos;s Portfolio
                  </span>
                </div>

                {pForm.pms.length > 0 && (
                  <div className="divide-y divide-neutral-100 dark:divide-zinc-800 rounded-lg border border-neutral-200 dark:border-zinc-800">
                    {pForm.pms.map((pm) => {
                      const assignedRoles = getStakeholderRoles(pm, state.projectRoles);
                      const rowDraft = pmRowRoleDrafts[pm.id] ?? '';
                      return (
                        <div key={pm.id} className="px-3 py-2.5 space-y-2 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0 flex items-center gap-1.5">
                              <span className="font-medium text-sky-600 dark:text-sky-400 whitespace-nowrap">
                                {pm.category}:
                              </span>
                              <span className="font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                                {pm.name}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setPForm((prev) => ({ ...prev, pms: prev.pms.filter((x) => x.id !== pm.id) }))
                              }
                              className="p-1 text-neutral-400 hover:text-red-600 dark:hover:text-red-400"
                              aria-label={`Remove stakeholder ${pm.name}`}
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {assignedRoles.length === 0 ? (
                              <span className="text-[11px] text-neutral-400 italic">No role assigned</span>
                            ) : (
                              assignedRoles.map((rName) => (
                                <span
                                  key={rName}
                                  className="inline-flex items-center gap-1 rounded border border-sky-200 dark:border-sky-500/30 bg-sky-50 dark:bg-sky-500/10 px-2 py-0.5 text-[11px] font-medium text-sky-700 dark:text-sky-300"
                                >
                                  <span>{rName}</span>
                                  <button
                                    type="button"
                                    onClick={() => removeRoleFromExistingPm(pm.id, rName)}
                                    className="text-sky-500 hover:text-red-600 dark:hover:text-red-400"
                                    aria-label={`Remove role ${rName}`}
                                  >
                                    <X className="h-2.5 w-2.5" />
                                  </button>
                                </span>
                              ))
                            )}

                            <select
                              value=""
                              aria-label={`Add configured role for ${pm.name}`}
                              onChange={(e) => {
                                if (e.target.value) addRoleToExistingPm(pm.id, e.target.value);
                              }}
                              className="rounded border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2 py-0.5 text-[11px] text-neutral-700 dark:text-neutral-300"
                            >
                              <option value="">+ Add Role...</option>
                              {rankedProjectRoles
                                .filter((r) => !assignedRoles.some((ar) => ar.toLowerCase() === r.name.toLowerCase()))
                                .map((r) => (
                                  <option key={r.id} value={r.name}>
                                    {r.name}
                                  </option>
                                ))}
                            </select>

                            <div className="inline-flex items-center gap-1">
                              <input
                                type="text"
                                value={rowDraft}
                                onChange={(e) =>
                                  setPmRowRoleDrafts((prev) => ({ ...prev, [pm.id]: e.target.value }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    if (rowDraft.trim()) {
                                      addRoleToExistingPm(pm.id, rowDraft);
                                      setPmRowRoleDrafts((prev) => ({ ...prev, [pm.id]: '' }));
                                    }
                                  }
                                }}
                                placeholder="Custom role..."
                                className="w-28 rounded border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2 py-0.5 text-[11px] text-neutral-900 dark:text-neutral-100"
                              />
                              {rowDraft.trim() && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    addRoleToExistingPm(pm.id, rowDraft);
                                    setPmRowRoleDrafts((prev) => ({ ...prev, [pm.id]: '' }));
                                  }}
                                  className="px-1.5 py-0.5 rounded bg-sky-600 text-white text-[10px] font-medium"
                                >
                                  Add
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="space-y-2.5 rounded-lg border border-neutral-200/80 dark:border-zinc-800/80 bg-neutral-50/60 dark:bg-black/40 p-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={pmDraft.category}
                      onChange={(e) =>
                        setPmDraft({
                          ...pmDraft,
                          category: e.target.value as ProjectPMCategory,
                          contactId: '',
                          name: '',
                          email: '',
                          roles: [],
                          customRole: '',
                        })
                      }
                      className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                    >
                      <option value="Internal (eCam)">Internal (eCam)</option>
                      <option value="Customer Contact">Customer Contact</option>
                      <option value="Vendor Contact">Vendor Contact</option>
                    </select>

                    {pmDraft.category === 'Internal (eCam)' ? (
                      <select
                        value={pmDraft.userId}
                        onChange={(e) => setPmDraft({ ...pmDraft, userId: e.target.value })}
                        className="flex-1 min-w-[160px] rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                      >
                        {state.users
                          .filter((u) => u.isActive)
                          .map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.fullName}
                            </option>
                          ))}
                      </select>
                    ) : (
                      <>
                        {modalExternalContacts.length > 0 && (
                          <select
                            value={pmDraft.contactId}
                            onChange={(e) => {
                              const cid = e.target.value;
                              const picked = modalExternalContacts.find((c) => c.id === cid);
                              setPmDraft((prev) => ({
                                ...prev,
                                contactId: cid,
                                roles:
                                  picked?.role && prev.roles.length === 0
                                    ? [picked.role]
                                    : prev.roles,
                              }));
                            }}
                            className="flex-1 min-w-[180px] rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                          >
                            <option value="">
                              Select {pmDraft.category === 'Customer Contact' ? 'Customer' : 'Vendor'} Staff...
                            </option>
                            {modalExternalContacts.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                                {c.role ? ` — ${c.role}` : ''}
                                {c.telegram ? ` (${c.telegram})` : c.phone ? ` (${c.phone})` : ''}
                              </option>
                            ))}
                            <option value="__custom__">+ Enter custom contact manually</option>
                          </select>
                        )}
                        {(modalExternalContacts.length === 0 || pmDraft.contactId === '__custom__') && (
                          <>
                            <input
                              type="text"
                              placeholder="Contact Name"
                              value={pmDraft.name}
                              onChange={(e) => setPmDraft({ ...pmDraft, name: e.target.value })}
                              className="flex-1 min-w-[140px] rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                            />
                            <input
                              type="text"
                              placeholder="Email / Telegram (Optional)"
                              value={pmDraft.email}
                              onChange={(e) => setPmDraft({ ...pmDraft, email: e.target.value })}
                              className="flex-1 min-w-[140px] rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                            />
                          </>
                        )}
                      </>
                    )}
                  </div>

                  {/* Multi-Role Picker Chips from Project Config */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                      Select one or more roles ({pmDraft.roles.length} selected):
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {rankedProjectRoles.map((roleOpt) => {
                        const selected = pmDraft.roles.some(
                          (r) => r.toLowerCase() === roleOpt.name.toLowerCase()
                        );
                        return (
                          <button
                            key={roleOpt.id}
                            type="button"
                            onClick={() => toggleDraftRole(roleOpt.name)}
                            className={`px-2 py-1 rounded border text-[11px] font-medium transition-colors ${
                              selected
                                ? 'border-sky-600 bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/50'
                                : 'border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black text-neutral-600 dark:text-neutral-300 hover:border-neutral-300 dark:hover:border-zinc-700'
                            }`}
                          >
                            {selected ? '✓ ' : '+ '}
                            {roleOpt.name}
                          </button>
                        );
                      })}
                      {pmDraft.roles
                        .filter(
                          (r) =>
                            !rankedProjectRoles.some(
                              (pr) => pr.name.toLowerCase() === r.toLowerCase()
                            )
                        )
                        .map((customR) => (
                          <button
                            key={customR}
                            type="button"
                            onClick={() => toggleDraftRole(customR)}
                            className="px-2 py-1 rounded border border-sky-600 bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/50 text-[11px] font-medium"
                          >
                            ✓ {customR}
                          </button>
                        ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      placeholder="Or type custom role and press + Role"
                      value={pmDraft.customRole}
                      onChange={(e) => setPmDraft((prev) => ({ ...prev, customRole: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addCustomRoleToDraft();
                        }
                      }}
                      className="flex-1 min-w-[180px] rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                    />
                    <button
                      type="button"
                      disabled={!pmDraft.customRole.trim()}
                      onClick={addCustomRoleToDraft}
                      className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black text-xs font-medium text-neutral-700 dark:text-neutral-200 disabled:opacity-40"
                    >
                      + Role
                    </button>
                    <button
                      type="button"
                      onClick={handleAddPmToForm}
                      className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium whitespace-nowrap"
                    >
                      Add Stakeholder
                    </button>
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-neutral-200 dark:border-zinc-800 flex items-center justify-between gap-2">
                {editingProject ? (
                  <button
                    type="button"
                    onClick={() => {
                      deleteProject(editingProject.id);
                      setProjectModalOpen(false);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete Project
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setProjectModalOpen(false)}
                    className="px-4 py-2 rounded-lg border border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-700 dark:text-neutral-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium"
                  >
                    {editingProject ? 'Save Project' : 'Create Project'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Duplicate Project Modal */}
      {duplicateModalProject && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/65" onClick={() => setDuplicateModalProject(null)} />
          <div className="relative z-10 w-full max-w-lg rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] shadow-2xl">
            <div className="px-6 py-4 border-b border-neutral-200 dark:border-zinc-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-display font-semibold text-neutral-900 dark:text-neutral-100">
                  Duplicate Project
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                  Source: {duplicateModalProject.name} ({duplicateModalProject.projectType ?? 'Implement'})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDuplicateModalProject(null)}
                className="text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                aria-label="Close duplicate modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleDuplicateSubmit} className="p-6 space-y-4 text-sm">
              <div>
                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  New Project Name <span className="text-red-500">*</span>
                </label>
                <input
                  required
                  type="text"
                  value={dupForm.name}
                  onChange={(e) => setDupForm((prev) => ({ ...prev, name: e.target.value }))}
                  className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    Start Date
                  </label>
                  <input
                    required
                    type="date"
                    value={dupForm.startDate}
                    onChange={(e) => {
                      const nextStart = e.target.value;
                      setDupForm((prev) => ({
                        ...prev,
                        startDate: nextStart,
                        dueDate: nextStart ? addDaysIso(nextStart, prev.durationDays) : prev.dueDate,
                      }));
                    }}
                    className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-xs text-neutral-900 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    Due Date
                  </label>
                  <input
                    required
                    type="date"
                    value={dupForm.dueDate}
                    onChange={(e) => setDupForm((prev) => ({ ...prev, dueDate: e.target.value }))}
                    className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-xs text-neutral-900 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    Initial Status
                  </label>
                  <select
                    value={dupForm.status}
                    onChange={(e) =>
                      setDupForm((prev) => ({ ...prev, status: e.target.value as ProjectStatus }))
                    }
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-xs text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="Planning">Planning</option>
                    <option value="Active">Active</option>
                    <option value="On Hold">On Hold</option>
                  </select>
                </div>
              </div>

              <div className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black px-3.5 py-2.5 text-xs text-neutral-600 dark:text-neutral-400 space-y-1">
                <p>
                  Copies{' '}
                  <strong className="font-mono-tabular text-neutral-900 dark:text-neutral-100">
                    {state.tasks.filter((t) => t.projectId === duplicateModalProject.id && !t.archived).length}
                  </strong>{' '}
                  task(s) reset to <strong className="text-neutral-900 dark:text-neutral-100">todo</strong> and{' '}
                  <strong className="font-mono-tabular text-neutral-900 dark:text-neutral-100">
                    {duplicateModalProject.pms.length}
                  </strong>{' '}
                  stakeholder role(s), with task dates shifted to match the new start date.
                </p>
                <p className="text-[11px] text-neutral-500 dark:text-neutral-500">
                  Status updates and project activity logs are not copied.
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-neutral-200 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setDuplicateModalProject(null)}
                  className="px-4 py-2 rounded-lg border border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-700 dark:text-neutral-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>Create Duplicate</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add / Edit Type-Specific Log Entry Modal */}
      {logModalOpen && activeProject && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/65" onClick={() => setLogModalOpen(false)} />
          <div className="relative z-10 w-full max-w-xl rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] shadow-2xl max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-neutral-200 dark:border-zinc-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-display font-semibold text-neutral-900 dark:text-neutral-100">
                  {editingLog
                    ? `Edit ${activeLogType} Log Entry`
                    : `Log ${activeLogType} Entry`}
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                  {activeProject.name} · {activeCustomer?.name ?? 'Internal'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLogModalOpen(false)}
                className="text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                aria-label="Close log modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveLogEntry} className="p-6 overflow-y-auto space-y-4 text-xs">
              {activeLogType === 'Support' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                        Issue Date
                      </label>
                      <input
                        type="date"
                        required
                        value={logForm.issueDate}
                        onChange={(e) => setLogForm({ ...logForm, issueDate: e.target.value })}
                        className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-neutral-900 dark:text-neutral-100"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                        Via Channel
                      </label>
                      <select
                        value={logForm.via}
                        onChange={(e) => setLogForm({ ...logForm, via: e.target.value as SupportChannel })}
                        className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-neutral-900 dark:text-neutral-100"
                      >
                        <option value="Telegram">Telegram</option>
                        <option value="Email">Email</option>
                        <option value="Phone">Phone</option>
                        <option value="On-site">On-site</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                        Status
                      </label>
                      <select
                        value={logForm.supportStatus}
                        onChange={(e) => {
                          const nextStatus = e.target.value as SupportLogStatus;
                          const shouldAutoFillResolved =
                            (nextStatus === 'Resolved' || nextStatus === 'Closed') &&
                            !logForm.resolvedDate;
                          setLogForm({
                            ...logForm,
                            supportStatus: nextStatus,
                            resolvedDate: shouldAutoFillResolved
                              ? new Date().toISOString().slice(0, 10)
                              : logForm.resolvedDate,
                          });
                        }}
                        className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-neutral-900 dark:text-neutral-100"
                      >
                        <option value="Open">Open</option>
                        <option value="In Progress">In Progress</option>
                        <option value="Resolved">Resolved</option>
                        <option value="Closed">Closed</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                      Issue Description <span className="text-red-500">*</span>
                    </label>
                    <textarea
                      required
                      rows={3}
                      value={logForm.description}
                      onChange={(e) => setLogForm({ ...logForm, description: e.target.value })}
                      placeholder="Describe the reported issue, symptom, or customer request..."
                      className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-neutral-900 dark:text-neutral-100"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                        Raised By (Customer)
                      </label>
                      {activeCustomerContacts.length > 0 && (
                        <select
                          value={logForm.raisedByContactId}
                          onChange={(e) =>
                            setLogForm({ ...logForm, raisedByContactId: e.target.value })
                          }
                          className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-neutral-900 dark:text-neutral-100"
                        >
                          {activeCustomerContacts.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                              {c.role ? ` (${c.role})` : ''}
                            </option>
                          ))}
                          <option value="__custom__">+ Add new / enter manually...</option>
                        </select>
                      )}
                      {(activeCustomerContacts.length === 0 ||
                        logForm.raisedByContactId === '__custom__') && (
                        <div className={`${activeCustomerContacts.length > 0 ? 'mt-2' : ''} space-y-2`}>
                          <input
                            type="text"
                            value={logForm.raisedByName}
                            onChange={(e) => setLogForm({ ...logForm, raisedByName: e.target.value })}
                            placeholder={
                              activeCustomer
                                ? `New contact name (auto-adds to ${activeCustomer.name})`
                                : 'Customer requester name'
                            }
                            className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-neutral-900 dark:text-neutral-100"
                          />
                          {activeCustomer && (
                            <div className="grid grid-cols-3 gap-1.5">
                              <input
                                type="text"
                                value={logForm.contactRole}
                                onChange={(e) => setLogForm({ ...logForm, contactRole: e.target.value })}
                                placeholder="Role (opt.)"
                                className="rounded-md border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2 py-1 text-[11px] text-neutral-900 dark:text-neutral-100"
                              />
                              <input
                                type="text"
                                value={logForm.contactPhone}
                                onChange={(e) => setLogForm({ ...logForm, contactPhone: e.target.value })}
                                placeholder="Phone (opt.)"
                                className="rounded-md border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2 py-1 text-[11px] text-neutral-900 dark:text-neutral-100"
                              />
                              <input
                                type="text"
                                value={logForm.contactTelegram}
                                onChange={(e) => setLogForm({ ...logForm, contactTelegram: e.target.value })}
                                placeholder="Telegram (opt.)"
                                className="rounded-md border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2 py-1 text-[11px] text-neutral-900 dark:text-neutral-100"
                              />
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                        PIC (Support Assignee)
                      </label>
                      <select
                        value={logForm.picUserId}
                        onChange={(e) => setLogForm({ ...logForm, picUserId: e.target.value })}
                        className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-neutral-900 dark:text-neutral-100"
                      >
                        {state.users
                          .filter((u) => u.isActive)
                          .map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.fullName}
                            </option>
                          ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                        Resolved Date (Optional)
                      </label>
                      <input
                        type="date"
                        value={logForm.resolvedDate}
                        onChange={(e) => setLogForm({ ...logForm, resolvedDate: e.target.value })}
                        className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-neutral-900 dark:text-neutral-100"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                        Remark
                      </label>
                      <input
                        type="text"
                        value={logForm.remark}
                        onChange={(e) => setLogForm({ ...logForm, remark: e.target.value })}
                        placeholder="Root cause, workaround, or follow-up note"
                        className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-neutral-900 dark:text-neutral-100"
                      />
                    </div>
                  </div>
                </>
              )}

              {activeLogType === 'Presales' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                        Log Date
                      </label>
                      <input
                        type="date"
                        required
                        value={logForm.logDate}
                        onChange={(e) => setLogForm({ ...logForm, logDate: e.target.value })}
                        className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-neutral-900 dark:text-neutral-100"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                        Via Channel
                      </label>
                      <select
                        value={logForm.via}
                        onChange={(e) => setLogForm({ ...logForm, via: e.target.value as SupportChannel })}
                        className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-neutral-900 dark:text-neutral-100"
                      >
                        <option value="Telegram">Telegram</option>
                        <option value="Email">Email</option>
                        <option value="Phone">Phone</option>
                        <option value="On-site">On-site</option>
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                        Presales Stage
                      </label>
                      <select
                        value={logForm.presalesStage}
                        onChange={(e) =>
                          setLogForm({ ...logForm, presalesStage: e.target.value as PresalesStage })
                        }
                        className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-neutral-900 dark:text-neutral-100"
                      >
                        <option value="Discovery">Discovery</option>
                        <option value="Demo Scheduled">Demo Scheduled</option>
                        <option value="Proposal Sent">Proposal Sent</option>
                        <option value="Negotiation">Negotiation</option>
                        <option value="Won">Won</option>
                        <option value="Lost">Lost</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                      Inquiry / Requirement <span className="text-red-500">*</span>
                    </label>
                    <textarea
                      required
                      rows={3}
                      value={logForm.inquiry}
                      onChange={(e) => setLogForm({ ...logForm, inquiry: e.target.value })}
                      placeholder="Summarize client requirements, pain points, or demo scope..."
                      className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-neutral-900 dark:text-neutral-100"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                        Customer Contact
                      </label>
                      {activeCustomerContacts.length > 0 && (
                        <select
                          value={logForm.customerContactId}
                          onChange={(e) =>
                            setLogForm({ ...logForm, customerContactId: e.target.value })
                          }
                          className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-neutral-900 dark:text-neutral-100"
                        >
                          {activeCustomerContacts.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                              {c.role ? ` (${c.role})` : ''}
                            </option>
                          ))}
                          <option value="__custom__">+ Add new / enter manually...</option>
                        </select>
                      )}
                      {(activeCustomerContacts.length === 0 ||
                        logForm.customerContactId === '__custom__') && (
                        <input
                          type="text"
                          value={logForm.customerContactName}
                          onChange={(e) =>
                            setLogForm({ ...logForm, customerContactName: e.target.value })
                          }
                          placeholder={
                            activeCustomer
                              ? `New contact name (auto-adds to ${activeCustomer.name})`
                              : 'Customer contact name'
                          }
                          className={`${activeCustomerContacts.length > 0 ? 'mt-2' : ''} w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-neutral-900 dark:text-neutral-100`}
                        />
                      )}
                    </div>

                    <div>
                      <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                        PIC
                      </label>
                      <select
                        value={logForm.picUserId}
                        onChange={(e) => setLogForm({ ...logForm, picUserId: e.target.value })}
                        className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-neutral-900 dark:text-neutral-100"
                      >
                        {state.users
                          .filter((u) => u.isActive)
                          .map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.fullName}
                            </option>
                          ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                        Demo Date (Optional)
                      </label>
                      <input
                        type="date"
                        value={logForm.demoDate}
                        onChange={(e) => setLogForm({ ...logForm, demoDate: e.target.value })}
                        className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-neutral-900 dark:text-neutral-100"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                        Quotation / Ref (Optional)
                      </label>
                      <input
                        type="text"
                        value={logForm.quotationRef}
                        onChange={(e) => setLogForm({ ...logForm, quotationRef: e.target.value })}
                        placeholder="e.g. QT-2026-041"
                        className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-neutral-900 dark:text-neutral-100"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                      Remark
                    </label>
                    <input
                      type="text"
                      value={logForm.remark}
                      onChange={(e) => setLogForm({ ...logForm, remark: e.target.value })}
                      placeholder="Next step, pricing notes, or competitor feedback"
                      className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-neutral-900 dark:text-neutral-100"
                    />
                  </div>
                </>
              )}

              {activeLogType === 'Implement' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                        Phase / Milestone <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={logForm.phase}
                        onChange={(e) => setLogForm({ ...logForm, phase: e.target.value })}
                        placeholder="e.g. Phase 1: Core Setup & UAT"
                        className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-neutral-900 dark:text-neutral-100"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                        Status
                      </label>
                      <select
                        value={logForm.implementStatus}
                        onChange={(e) =>
                          setLogForm({
                            ...logForm,
                            implementStatus: e.target.value as ImplementLogStatus,
                          })
                        }
                        className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-neutral-900 dark:text-neutral-100"
                      >
                        <option value="Planned">Planned</option>
                        <option value="In Progress">In Progress</option>
                        <option value="UAT">UAT</option>
                        <option value="Go-Live">Go-Live</option>
                        <option value="Completed">Completed</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                      Scope / Deliverable
                    </label>
                    <textarea
                      rows={3}
                      value={logForm.scope}
                      onChange={(e) => setLogForm({ ...logForm, scope: e.target.value })}
                      placeholder="List deliverables, integrations, or sign-off criteria..."
                      className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-neutral-900 dark:text-neutral-100"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                        Target Date
                      </label>
                      <input
                        type="date"
                        value={logForm.targetDate}
                        onChange={(e) => setLogForm({ ...logForm, targetDate: e.target.value })}
                        className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-neutral-900 dark:text-neutral-100"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                        UAT Date (Optional)
                      </label>
                      <input
                        type="date"
                        value={logForm.uatDate}
                        onChange={(e) => setLogForm({ ...logForm, uatDate: e.target.value })}
                        className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-neutral-900 dark:text-neutral-100"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                        Go-Live Date (Optional)
                      </label>
                      <input
                        type="date"
                        value={logForm.goLiveDate}
                        onChange={(e) => setLogForm({ ...logForm, goLiveDate: e.target.value })}
                        className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-neutral-900 dark:text-neutral-100"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                        PIC
                      </label>
                      <select
                        value={logForm.picUserId}
                        onChange={(e) => setLogForm({ ...logForm, picUserId: e.target.value })}
                        className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-2 text-neutral-900 dark:text-neutral-100"
                      >
                        {state.users
                          .filter((u) => u.isActive)
                          .map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.fullName}
                            </option>
                          ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                        Remark
                      </label>
                      <input
                        type="text"
                        value={logForm.remark}
                        onChange={(e) => setLogForm({ ...logForm, remark: e.target.value })}
                        placeholder="Deployment notes, client sign-off, or risks"
                        className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-neutral-900 dark:text-neutral-100"
                      />
                    </div>
                  </div>
                </>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-neutral-200 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setLogModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-700 dark:text-neutral-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium"
                >
                  {editingLog ? 'Save Changes' : 'Save Entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
