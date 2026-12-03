import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  Download,
  Edit2,
  FolderKanban,
  Layers,
  ListChecks,
  Package,
  Plus,
  Search,
  Tag,
  Trash2,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import {
  AccomplishmentCategory,
  AnnualAccomplishment,
  ProductEntity,
  ProductHolding,
  ProductHoldingStatus,
  ProductOwnershipRole,
  TaskPriority,
  TaskStatus,
  VendorEntity,
} from '../../types';
import { getStakeholderRoles, sortUsersByRankAndJoinDate } from '../../utils/orgSort';
import {
  CalendarQuarter,
  downloadCsv,
  getCalendarQuarter,
  getDescendantReportIds,
  getTaskCompletionDate,
  getTaskCompletionYear,
  isTaskOverdue,
} from '../../utils/rbac';
import { matchesText, sortRows, useTableSort } from '../../utils/tableSort';
import {
  ColumnFilterInput,
  ColumnFilterToggleButton,
  SortableTh,
} from '../common/SortableTableHeader';
import { PriorityBadge, ProjectStatusBadge, TaskStatusBadge } from '../common/StatusBadge';
import { StaffTreePicker } from '../common/StaffTreePicker';
import { UserAvatar } from '../common/UserAvatar';

interface MyPortfolioViewProps {
  onOpenTaskDrawer: (taskId: string) => void;
}

type PortfolioTab = 'on-hand' | 'tasks' | 'annual';

const OWNERSHIP_ROLES: ProductOwnershipRole[] = ['Primary', 'Backup', 'Implementation', 'Support'];
const HOLDING_STATUSES: ProductHoldingStatus[] = ['Active', 'Handed Over'];
const ACCOMPLISHMENT_CATEGORIES: AccomplishmentCategory[] = [
  'Delivery',
  'System Ownership',
  'Process Improvement',
  'Mentorship',
  'Recognition',
];

export const MyPortfolioView: React.FC<MyPortfolioViewProps> = ({ onOpenTaskDrawer }) => {
  const {
    state,
    currentUser,
    canEdit,
    createProductHolding,
    createProductHoldingsBatch,
    updateProductHolding,
    deleteProductHolding,
    createAccomplishment,
    updateAccomplishment,
    deleteAccomplishment,
    createTask,
    updateTask,
    notify,
  } = useAppStore();

  const currentYear = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [selectedQuarter, setSelectedQuarter] = useState<'all' | CalendarQuarter>('all');
  const [selectedUserId, setSelectedUserId] = useState<string>(currentUser.id);
  const [activeTab, setActiveTab] = useState<PortfolioTab>('on-hand');

  // Project Tasks & Assigned Projects filters
  const [assignedRoleFilter, setAssignedRoleFilter] = useState<string>('all');
  const [taskProjectFilter, setTaskProjectFilter] = useState<string>('all');
  const [taskStatusFilter, setTaskStatusFilter] = useState<TaskStatus | 'all'>('all');
  const [taskQuery, setTaskQuery] = useState<string>('');

  // Products on hand category & search filters + table sort/filter
  const [productSearch, setProductSearch] = useState<string>('');
  const [productCategoryFilter, setProductCategoryFilter] = useState<string>('all');
  const [collapsedCategories, setCollapsedCategories] = useState<Set<string>>(new Set());
  const { sort: productSort, requestSort: requestProductSort } = useTableSort<
    'name' | 'vendor' | 'role' | 'status' | 'assignedDate'
  >('name', 'asc');
  const [showProductColFilters, setShowProductColFilters] = useState(false);
  const [productColFilters, setProductColFilters] = useState({
    name: '',
    vendor: '',
    role: '',
    status: '',
    assignedDate: '',
    notes: '',
  });

  // Table sort & column filters for Project Tasks
  const { sort: taskSort, requestSort: requestTaskSort } = useTableSort<
    'title' | 'priority' | 'dueDate' | 'status'
  >('dueDate', 'asc');
  const [showTaskColFilters, setShowTaskColFilters] = useState(false);
  const [taskColFilters, setTaskColFilters] = useState({
    title: '',
    priority: '',
    dueDate: '',
    status: '',
  });

  // Table sort & column filters for Completed Tasks in Period
  const { sort: completedSort, requestSort: requestCompletedSort } = useTableSort<
    'title' | 'project' | 'quarter' | 'priority' | 'completedAt'
  >('completedAt', 'desc');
  const [showCompletedColFilters, setShowCompletedColFilters] = useState(false);
  const [completedColFilters, setCompletedColFilters] = useState({
    title: '',
    project: '',
    quarter: '',
    priority: '',
    completedAt: '',
  });

  // Product Holding Modal
  const [holdingModalOpen, setHoldingModalOpen] = useState(false);
  const [editingHolding, setEditingHolding] = useState<ProductHolding | null>(null);
  const [holdingAssignMode, setHoldingAssignMode] = useState<'category' | 'single'>('category');
  const [selectedCategory, setSelectedCategory] = useState<string>('');
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [holdingForm, setHoldingForm] = useState({
    productId: '',
    role: 'Primary' as ProductOwnershipRole,
    status: 'Active' as ProductHoldingStatus,
    assignedDate: new Date().toISOString().slice(0, 10),
    notes: '',
  });

  // Quick Task Modal
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [taskForm, setTaskForm] = useState({
    projectId: '',
    title: '',
    description: '',
    priority: 'Medium' as TaskPriority,
    status: 'todo' as TaskStatus,
    startDate: new Date().toISOString().slice(0, 10),
    dueDate: new Date().toISOString().slice(0, 10),
    completedAt: new Date().toISOString().slice(0, 10),
  });

  // Annual Accomplishment Modal
  const [accModalOpen, setAccModalOpen] = useState(false);
  const [editingAcc, setEditingAcc] = useState<AnnualAccomplishment | null>(null);
  const [accForm, setAccForm] = useState({
    title: '',
    category: 'Delivery' as AccomplishmentCategory,
    date: new Date().toISOString().slice(0, 10),
    projectId: '',
    productId: '',
    impact: '',
    managerNotes: '',
  });

  const isAdmin = currentUser.roleIds.includes('role-admin');
  const editable = canEdit('portfolio');

  // Direct + indirect subordinates from org chart
  const reportIds = useMemo(
    () => getDescendantReportIds(state.users, currentUser.id),
    [state.users, currentUser.id]
  );

  const selectableUsers = useMemo(() => {
    const active = state.users.filter((u) => u.isActive || u.id === currentUser.id);
    const allowed = isAdmin
      ? active
      : active.filter((u) => u.id === currentUser.id || reportIds.has(u.id));
    return sortUsersByRankAndJoinDate(allowed, state.positions);
  }, [state.users, state.positions, currentUser.id, isAdmin, reportIds]);

  const canSwitchEmployee = selectableUsers.length > 1;

  // Keep selectedUserId valid if user switches login or staff list changes
  useEffect(() => {
    if (!selectableUsers.some((u) => u.id === selectedUserId)) {
      setSelectedUserId(currentUser.id);
    }
  }, [selectableUsers, selectedUserId, currentUser.id]);

  // Reset project & role filters when switching employee
  useEffect(() => {
    setTaskProjectFilter('all');
    setAssignedRoleFilter('all');
  }, [selectedUserId]);

  const viewedUser = useMemo(
    () => state.users.find((u) => u.id === selectedUserId) ?? currentUser,
    [state.users, selectedUserId, currentUser]
  );
  const isInspectingTeamMember = viewedUser.id !== currentUser.id;
  const viewedUserPosition = state.positions.find((p) => p.id === viewedUser.positionId);

  // Available years for selector
  const availableYears = useMemo(() => {
    const years = new Set<number>([currentYear, currentYear - 1, currentYear - 2]);
    for (const t of state.tasks) {
      if (t.assigneeId !== viewedUser.id || t.archived) continue;
      const y = Number(getTaskCompletionYear(t));
      if (Number.isFinite(y) && y >= 2000) years.add(y);
    }
    for (const a of state.accomplishments) {
      if (a.userId !== viewedUser.id) continue;
      if (Number.isFinite(a.year)) years.add(a.year);
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [currentYear, state.tasks, state.accomplishments, viewedUser.id]);

  // Holdings for viewed user
  const userHoldings = useMemo(() => {
    return state.productHoldings
      .filter((h) => h.userId === viewedUser.id)
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'Active' ? -1 : 1;
        return b.assignedDate.localeCompare(a.assignedDate);
      });
  }, [state.productHoldings, viewedUser.id]);

  const activeHoldingsCount = useMemo(
    () => userHoldings.filter((h) => h.status === 'Active').length,
    [userHoldings]
  );

  // Count distinct categories on hand (active categories & total categories)
  const activeCategoriesCount = useMemo(() => {
    const set = new Set<string>();
    for (const h of userHoldings) {
      if (h.status !== 'Active') continue;
      const product = state.products.find((p) => p.id === h.productId);
      set.add((product?.description?.trim() || 'General').toLowerCase());
    }
    return set.size;
  }, [userHoldings, state.products]);

  // All distinct product categories across catalog (normalized case-insensitively)
  const allProductCategories = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of state.products) {
      const cat = p.description?.trim() || 'General';
      const key = cat.toLowerCase();
      if (!map.has(key)) map.set(key, cat);
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [state.products]);

  const userAssignedProductIds = useMemo(
    () => new Set(userHoldings.map((h) => h.productId)),
    [userHoldings]
  );

  const getProductsInCategory = (categoryName: string) =>
    state.products.filter(
      (p) => (p.description?.trim() || 'General').toLowerCase() === categoryName.toLowerCase()
    );

  // Category counts across all userHoldings (for quick summary strip)
  const categoryCountSummary = useMemo(() => {
    const map = new Map<string, { category: string; active: number; total: number }>();
    for (const h of userHoldings) {
      const product = state.products.find((p) => p.id === h.productId);
      const catName = product?.description?.trim() || 'General';
      const key = catName.toLowerCase();
      if (!map.has(key)) {
        map.set(key, { category: catName, active: 0, total: 0 });
      }
      const entry = map.get(key)!;
      entry.total += 1;
      if (h.status === 'Active') entry.active += 1;
    }
    return Array.from(map.values()).sort((a, b) => a.category.localeCompare(b.category));
  }, [userHoldings, state.products]);

  // Group userHoldings by Category with sub-products sorted & filtered for table display
  const holdingsByCategory = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    const groups = new Map<
      string,
      {
        category: string;
        items: {
          holding: ProductHolding;
          product?: ProductEntity;
          vendor?: VendorEntity;
        }[];
        activeCount: number;
        handedOverCount: number;
      }
    >();

    for (const holding of userHoldings) {
      const product = state.products.find((p) => p.id === holding.productId);
      const vendor = product ? state.vendors.find((v) => v.id === product.vendorId) : undefined;
      const catName = product?.description?.trim() || 'General';

      if (
        productCategoryFilter !== 'all' &&
        catName.toLowerCase() !== productCategoryFilter.toLowerCase()
      ) {
        continue;
      }

      if (q) {
        const matchName = product?.name.toLowerCase().includes(q) ?? false;
        const matchCat = catName.toLowerCase().includes(q);
        const matchVendor = vendor?.name.toLowerCase().includes(q) ?? false;
        const matchNotes = holding.notes?.toLowerCase().includes(q) ?? false;
        const matchRole = holding.role.toLowerCase().includes(q);
        if (!matchName && !matchCat && !matchVendor && !matchNotes && !matchRole) {
          continue;
        }
      }

      // Column-level filters
      if (
        productColFilters.name.trim() &&
        !matchesText(`${catName} ${product?.name ?? ''}`, productColFilters.name)
      ) {
        continue;
      }
      if (!matchesText(vendor?.name ?? '', productColFilters.vendor)) continue;
      if (!matchesText(holding.role, productColFilters.role)) continue;
      if (!matchesText(holding.status, productColFilters.status)) continue;
      if (!matchesText(holding.assignedDate, productColFilters.assignedDate)) continue;
      if (!matchesText(holding.notes ?? '', productColFilters.notes)) continue;

      const key = catName.toLowerCase();
      if (!groups.has(key)) {
        groups.set(key, {
          category: catName,
          items: [],
          activeCount: 0,
          handedOverCount: 0,
        });
      }

      const g = groups.get(key)!;
      g.items.push({ holding, product, vendor });
      if (holding.status === 'Active') g.activeCount++;
      else g.handedOverCount++;
    }

    const sortedGroups = Array.from(groups.values()).map((g) => ({
      ...g,
      items: sortRows(g.items, productSort, {
        name: (item) => item.product?.name ?? 'Archived Product',
        vendor: (item) => item.vendor?.name ?? '',
        role: (item) => item.holding.role,
        status: (item) => item.holding.status,
        assignedDate: (item) => item.holding.assignedDate,
      }),
    }));

    return sortedGroups.sort((a, b) =>
      productSort.key === 'name' && productSort.direction === 'desc'
        ? b.category.localeCompare(a.category)
        : a.category.localeCompare(b.category)
    );
  }, [
    userHoldings,
    state.products,
    state.vendors,
    productSearch,
    productCategoryFilter,
    productColFilters,
    productSort,
  ]);

  const toggleCategoryCollapse = (category: string) => {
    const key = category.toLowerCase();
    setCollapsedCategories((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // Tasks assigned to viewed user (non-archived)
  const userTasks = useMemo(
    () => state.tasks.filter((t) => !t.archived && t.assigneeId === viewedUser.id),
    [state.tasks, viewedUser.id]
  );

  // Projects linked to viewed user: strictly assigned in Project Stakeholders & Roles only
  // (Excludes project creator / ownerId, unroled memberIds, and task-only links)
  const assignedProjects = useMemo(() => {
    return state.projects
      .filter((p) => !p.archived && !p.isTemplate)
      .filter((p) =>
        p.pms.some((pm) => pm.category === 'Internal (eCam)' && pm.userId === viewedUser.id)
      )
      .sort((a, b) => {
        if (a.status === 'Completed' && b.status !== 'Completed') return 1;
        if (a.status !== 'Completed' && b.status === 'Completed') return -1;
        return a.dueDate.localeCompare(b.dueDate);
      });
  }, [state.projects, viewedUser.id]);

  // Projects relevant for Tab 2 (Project Tasks): assigned stakeholder projects + projects with tasks assigned to viewedUser
  const taskScopeProjects = useMemo(() => {
    const taskProjectIds = new Set(userTasks.map((t) => t.projectId));
    const assignedIds = new Set(assignedProjects.map((p) => p.id));
    return state.projects
      .filter((p) => !p.archived && !p.isTemplate)
      .filter((p) => assignedIds.has(p.id) || taskProjectIds.has(p.id))
      .sort((a, b) => {
        if (a.status === 'Completed' && b.status !== 'Completed') return 1;
        if (a.status !== 'Completed' && b.status === 'Completed') return -1;
        return a.dueDate.localeCompare(b.dueDate);
      });
  }, [state.projects, assignedProjects, userTasks]);

  // Strictly only return explicitly assigned stakeholder roles from project.pms
  // Never return synthetic 'Project Owner', 'Team Member', or 'Task Assignee'
  const getProjectUserRoles = (
    project: (typeof assignedProjects)[number],
    userId: string
  ): string[] => {
    const matchingPms = project.pms.filter(
      (pm) => pm.category === 'Internal (eCam)' && pm.userId === userId
    );
    const roles: string[] = [];
    for (const pm of matchingPms) {
      roles.push(...getStakeholderRoles(pm, state.projectRoles));
    }
    return Array.from(new Set(roles));
  };

  const assignedProjectEntries = useMemo(
    () =>
      assignedProjects.map((project) => ({
        project,
        roles: getProjectUserRoles(project, viewedUser.id),
      })),
    [assignedProjects, viewedUser.id, state.projectRoles]
  );

  const availableProjectRoles = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of assignedProjectEntries) {
      for (const role of entry.roles) {
        counts.set(role, (counts.get(role) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [assignedProjectEntries]);

  const filteredAssignedProjects = useMemo(() => {
    if (assignedRoleFilter === 'all') return assignedProjectEntries;
    return assignedProjectEntries.filter((entry) => entry.roles.includes(assignedRoleFilter));
  }, [assignedProjectEntries, assignedRoleFilter]);

  const activeProjectsCount = useMemo(
    () => assignedProjects.filter((p) => p.status !== 'Completed').length,
    [assignedProjects]
  );

  const openTasksCount = useMemo(
    () => userTasks.filter((t) => t.status !== 'done').length,
    [userTasks]
  );

  // Completed tasks in selectedYear
  const completedTasksInYear = useMemo(() => {
    const yrStr = String(selectedYear);
    return userTasks
      .filter((t) => t.status === 'done' && getTaskCompletionYear(t) === yrStr)
      .sort((a, b) => getTaskCompletionDate(b).localeCompare(getTaskCompletionDate(a)));
  }, [userTasks, selectedYear]);

  // Custom accomplishments in selectedYear
  const accomplishmentsInYear = useMemo(() => {
    return state.accomplishments
      .filter((a) => a.userId === viewedUser.id && a.year === selectedYear)
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [state.accomplishments, viewedUser.id, selectedYear]);

  const totalCompletedInYear = completedTasksInYear.length + accomplishmentsInYear.length;

  const quarterlySummary = useMemo(() => {
    const definitions: { quarter: CalendarQuarter; label: string; range: string }[] = [
      { quarter: 1, label: 'Q1', range: 'Jan – Mar' },
      { quarter: 2, label: 'Q2', range: 'Apr – Jun' },
      { quarter: 3, label: 'Q3', range: 'Jul – Sep' },
      { quarter: 4, label: 'Q4', range: 'Oct – Dec' },
    ];
    return definitions.map((def) => {
      const tasksCount = completedTasksInYear.filter(
        (t) => getCalendarQuarter(getTaskCompletionDate(t)) === def.quarter
      ).length;
      const milestonesCount = accomplishmentsInYear.filter(
        (a) => getCalendarQuarter(a.date) === def.quarter
      ).length;
      return {
        ...def,
        tasksCount,
        milestonesCount,
        total: tasksCount + milestonesCount,
      };
    });
  }, [completedTasksInYear, accomplishmentsInYear]);

  const filteredCompletedTasksInPeriod = useMemo(() => {
    if (selectedQuarter === 'all') return completedTasksInYear;
    return completedTasksInYear.filter(
      (t) => getCalendarQuarter(getTaskCompletionDate(t)) === selectedQuarter
    );
  }, [completedTasksInYear, selectedQuarter]);

  const sortedAndFilteredCompletedTasks = useMemo(() => {
    const matched = filteredCompletedTasksInPeriod.filter((t) => {
      const proj = state.projects.find((p) => p.id === t.projectId);
      const prod = proj ? state.products.find((pr) => pr.id === proj.productId) : null;
      const quarter = getCalendarQuarter(getTaskCompletionDate(t));
      if (!matchesText(t.title, completedColFilters.title)) return false;
      if (
        !matchesText(proj?.name, completedColFilters.project) &&
        !matchesText(prod?.name, completedColFilters.project)
      ) {
        return false;
      }
      if (!matchesText(quarter ? `Q${quarter}` : '', completedColFilters.quarter)) return false;
      if (!matchesText(t.priority, completedColFilters.priority)) return false;
      if (!matchesText(getTaskCompletionDate(t), completedColFilters.completedAt)) return false;
      return true;
    });

    return sortRows(matched, completedSort, {
      title: (t) => t.title,
      project: (t) => {
        const p = state.projects.find((pr) => pr.id === t.projectId);
        return p?.name ?? '';
      },
      quarter: (t) => getCalendarQuarter(getTaskCompletionDate(t)) ?? 0,
      priority: (t) => t.priority,
      completedAt: (t) => getTaskCompletionDate(t),
    });
  }, [
    filteredCompletedTasksInPeriod,
    completedColFilters,
    completedSort,
    state.projects,
    state.products,
  ]);

  const filteredAccomplishmentsInPeriod = useMemo(() => {
    if (selectedQuarter === 'all') return accomplishmentsInYear;
    return accomplishmentsInYear.filter((a) => getCalendarQuarter(a.date) === selectedQuarter);
  }, [accomplishmentsInYear, selectedQuarter]);

  const periodLabel =
    selectedQuarter === 'all' ? `${selectedYear}` : `Q${selectedQuarter} ${selectedYear}`;

  // Filtered tasks grouped by assigned project with sorting and column filtering
  const groupedProjectTasks = useMemo(() => {
    const q = taskQuery.trim().toLowerCase();
    const filteredTasks = userTasks
      .filter((t) => (taskProjectFilter === 'all' ? true : t.projectId === taskProjectFilter))
      .filter((t) => (taskStatusFilter === 'all' ? true : t.status === taskStatusFilter))
      .filter((t) => (!q ? true : t.title.toLowerCase().includes(q) || t.description.toLowerCase().includes(q)))
      .filter((t) => {
        if (!matchesText(t.title, taskColFilters.title)) return false;
        if (!matchesText(t.priority, taskColFilters.priority)) return false;
        if (!matchesText(t.dueDate, taskColFilters.dueDate)) return false;
        if (!matchesText(t.status, taskColFilters.status)) return false;
        return true;
      });

    const projectScope =
      taskProjectFilter === 'all'
        ? taskScopeProjects
        : taskScopeProjects.filter((p) => p.id === taskProjectFilter);

    return projectScope
      .map((project) => {
        const rawTasks = filteredTasks.filter((t) => t.projectId === project.id);
        const sortedTasks = sortRows(rawTasks, taskSort, {
          title: (t) => t.title,
          priority: (t) => t.priority,
          dueDate: (t) => t.dueDate,
          status: (t) => t.status,
        });
        return {
          project,
          roles: getProjectUserRoles(project, viewedUser.id),
          product: state.products.find((pr) => pr.id === project.productId),
          tasks: sortedTasks,
        };
      })
      .filter((group) => group.tasks.length > 0 || taskProjectFilter !== 'all');
  }, [
    userTasks,
    taskScopeProjects,
    state.products,
    taskProjectFilter,
    taskStatusFilter,
    taskQuery,
    taskColFilters,
    taskSort,
    viewedUser.id,
    state.projectRoles,
  ]);

  // Modal helpers
  const computeDefaultProductIdsForCategory = (catName: string): string[] => {
    const prods = getProductsInCategory(catName);
    const unassigned = prods.filter((p) => !userAssignedProductIds.has(p.id)).map((p) => p.id);
    return unassigned;
  };

  const openAddHoldingModal = (presetCategory?: string) => {
    setEditingHolding(null);
    setHoldingAssignMode('category');
    const targetCategory = presetCategory || allProductCategories[0] || 'General';
    setSelectedCategory(targetCategory);
    setSelectedProductIds(computeDefaultProductIdsForCategory(targetCategory));

    const matchingProducts = getProductsInCategory(targetCategory);
    const defaultProduct =
      matchingProducts.find((p) => !userAssignedProductIds.has(p.id))?.id ??
      matchingProducts[0]?.id ??
      state.products[0]?.id ??
      '';

    setHoldingForm({
      productId: defaultProduct,
      role: 'Primary',
      status: 'Active',
      assignedDate: new Date().toISOString().slice(0, 10),
      notes: '',
    });
    setHoldingModalOpen(true);
  };

  const handleSelectHoldingCategory = (nextCat: string) => {
    setSelectedCategory(nextCat);
    setSelectedProductIds(computeDefaultProductIdsForCategory(nextCat));
  };

  const openEditHoldingModal = (holding: ProductHolding) => {
    setEditingHolding(holding);
    setHoldingAssignMode('single');
    setHoldingForm({
      productId: holding.productId,
      role: holding.role,
      status: holding.status,
      assignedDate: holding.assignedDate,
      notes: holding.notes,
    });
    setHoldingModalOpen(true);
  };

  const handleSaveHolding = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editable) return;
    if (editingHolding) {
      if (!holdingForm.productId) return;
      updateProductHolding(editingHolding.id, {
        productId: holdingForm.productId,
        role: holdingForm.role,
        status: holdingForm.status,
        assignedDate: holdingForm.assignedDate,
        notes: holdingForm.notes.trim(),
      });
      setHoldingModalOpen(false);
      return;
    }

    if (holdingAssignMode === 'category') {
      if (selectedProductIds.length === 0) {
        notify('Select at least one product in this category to assign.', 'warning');
        return;
      }
      createProductHoldingsBatch(
        selectedProductIds.map((productId) => ({
          userId: viewedUser.id,
          productId,
          role: holdingForm.role,
          status: holdingForm.status,
          assignedDate: holdingForm.assignedDate,
          notes: holdingForm.notes.trim(),
        })),
        selectedCategory
      );
      setHoldingModalOpen(false);
      return;
    }

    if (!holdingForm.productId) return;
    createProductHolding({
      userId: viewedUser.id,
      productId: holdingForm.productId,
      role: holdingForm.role,
      status: holdingForm.status,
      assignedDate: holdingForm.assignedDate,
      notes: holdingForm.notes.trim(),
    });
    setHoldingModalOpen(false);
  };

  const openQuickTaskModal = (presetProjectId?: string) => {
    const defaultProjectId =
      presetProjectId && presetProjectId !== 'all'
        ? presetProjectId
        : taskProjectFilter !== 'all'
        ? taskProjectFilter
        : taskScopeProjects[0]?.id ?? '';
    const today = new Date().toISOString().slice(0, 10);
    setTaskForm({
      projectId: defaultProjectId,
      title: '',
      description: '',
      priority: 'Medium',
      status: 'todo',
      startDate: today,
      dueDate: today,
      completedAt: today,
    });
    setTaskModalOpen(true);
  };

  const handleCreatePortfolioTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editable || !taskForm.projectId || !taskForm.title.trim()) return;
    const existingCount = state.tasks.filter((t) => t.projectId === taskForm.projectId).length;
    createTask({
      projectId: taskForm.projectId,
      parentId: null,
      title: taskForm.title.trim(),
      description: taskForm.description.trim(),
      assigneeId: viewedUser.id,
      startDate: taskForm.startDate,
      dueDate: taskForm.dueDate,
      status: taskForm.status,
      priority: taskForm.priority,
      predecessorIds: [],
      attachments: [],
      archived: false,
      order: existingCount + 1,
      completedAt:
        taskForm.status === 'done'
          ? taskForm.completedAt || new Date().toISOString().slice(0, 10)
          : null,
    });
    setTaskModalOpen(false);
  };

  const openAddAccModal = () => {
    setEditingAcc(null);
    const todayStr = new Date().toISOString().slice(0, 10);
    const currentQuarter = getCalendarQuarter(todayStr);
    const quarterDefaultMonth: Record<CalendarQuarter, string> = {
      1: '03-15',
      2: '06-15',
      3: '09-15',
      4: '12-15',
    };
    const defaultDate =
      selectedQuarter !== 'all'
        ? selectedYear === currentYear && currentQuarter === selectedQuarter
          ? todayStr
          : `${selectedYear}-${quarterDefaultMonth[selectedQuarter]}`
        : selectedYear === currentYear
        ? todayStr
        : `${selectedYear}-12-15`;
    setAccForm({
      title: '',
      category: 'Delivery',
      date: defaultDate,
      projectId: assignedProjects[0]?.id ?? '',
      productId: userHoldings[0]?.productId ?? '',
      impact: '',
      managerNotes: '',
    });
    setAccModalOpen(true);
  };

  const handleExportAnnualCsv = () => {
    const milestoneRows = filteredAccomplishmentsInPeriod.map((acc) => {
      const proj = acc.projectId ? state.projects.find((p) => p.id === acc.projectId) : null;
      const prod = acc.productId ? state.products.find((p) => p.id === acc.productId) : null;
      const q = getCalendarQuarter(acc.date);
      return {
        sortDate: acc.date,
        cells: [
          viewedUser.fullName,
          selectedYear,
          q ? `Q${q}` : '',
          'Milestone',
          acc.date,
          acc.title,
          acc.category,
          proj?.name ?? '',
          prod?.name ?? '',
          acc.impact,
          acc.managerNotes ?? '',
        ],
      };
    });

    const taskRows = filteredCompletedTasksInPeriod.map((task) => {
      const proj = state.projects.find((p) => p.id === task.projectId);
      const prod = proj ? state.products.find((pr) => pr.id === proj.productId) : null;
      const doneDate = getTaskCompletionDate(task);
      const q = getCalendarQuarter(doneDate);
      return {
        sortDate: doneDate,
        cells: [
          viewedUser.fullName,
          selectedYear,
          q ? `Q${q}` : '',
          'Completed Task',
          doneDate,
          task.title,
          task.priority,
          proj?.name ?? '',
          prod?.name ?? '',
          task.description,
          '',
        ],
      };
    });

    const combined = [...milestoneRows, ...taskRows].sort((a, b) =>
      b.sortDate.localeCompare(a.sortDate)
    );
    const slug = viewedUser.fullName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'employee';
    const qSuffix = selectedQuarter === 'all' ? 'full-year' : `Q${selectedQuarter}`;
    downloadCsv(
      `${slug}-portfolio-${selectedYear}-${qSuffix}.csv`,
      [
        'Employee',
        'Year',
        'Quarter',
        'Type',
        'Date',
        'Title',
        'Category / Priority',
        'Project',
        'Product',
        'Impact / Description',
        'Manager Review Notes',
      ],
      combined.map((r) => r.cells)
    );
    notify(`Exported ${combined.length} record${combined.length === 1 ? '' : 's'} for ${periodLabel}`);
  };

  const openEditAccModal = (acc: AnnualAccomplishment) => {
    setEditingAcc(acc);
    setAccForm({
      title: acc.title,
      category: acc.category,
      date: acc.date,
      projectId: acc.projectId ?? '',
      productId: acc.productId ?? '',
      impact: acc.impact,
      managerNotes: acc.managerNotes ?? '',
    });
    setAccModalOpen(true);
  };

  const handleSaveAcc = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editable || !accForm.title.trim()) return;
    const derivedYear = Number(accForm.date.slice(0, 4)) || selectedYear;
    if (editingAcc) {
      updateAccomplishment(editingAcc.id, {
        title: accForm.title.trim(),
        category: accForm.category,
        date: accForm.date,
        year: derivedYear,
        projectId: accForm.projectId || null,
        productId: accForm.productId || null,
        impact: accForm.impact.trim(),
        managerNotes: accForm.managerNotes.trim() || undefined,
      });
    } else {
      createAccomplishment({
        userId: viewedUser.id,
        year: derivedYear,
        title: accForm.title.trim(),
        category: accForm.category,
        date: accForm.date,
        projectId: accForm.projectId || null,
        productId: accForm.productId || null,
        impact: accForm.impact.trim(),
        managerNotes: accForm.managerNotes.trim() || undefined,
      });
    }
    if (derivedYear !== selectedYear) {
      setSelectedYear(derivedYear);
    }
    setAccModalOpen(false);
  };

  return (
    <div className="space-y-6">
      {/* Header & Role Controls */}
      <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <UserAvatar name={viewedUser.fullName} avatarUrl={viewedUser.avatarUrl} size="lg" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-display font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                {isInspectingTeamMember ? `${viewedUser.fullName}'s Portfolio` : 'My Portfolio'}
              </h2>
              {isInspectingTeamMember && (
                <span className="inline-flex items-center gap-1 rounded-md border border-sky-200 dark:border-sky-900 bg-sky-50 dark:bg-sky-950/40 px-2 py-0.5 text-[11px] font-medium text-sky-700 dark:text-sky-300">
                  <Users className="h-3 w-3" />
                  Team Review Mode
                </span>
              )}
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">
              {viewedUserPosition?.title ?? 'Team Member'} · {viewedUser.department} · Products, project tasks &amp; annual record
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isInspectingTeamMember && (
            <button
              type="button"
              onClick={() => setSelectedUserId(currentUser.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-zinc-900 transition-colors"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>My Portfolio</span>
            </button>
          )}

          {canSwitchEmployee && (
            <div className="flex items-center gap-2">
              <label htmlFor="portfolio-employee-select" className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                Staff
              </label>
              <StaffTreePicker
                id="portfolio-employee-select"
                users={selectableUsers}
                positions={state.positions}
                selectedUserId={viewedUser.id}
                currentUserId={currentUser.id}
                onSelect={setSelectedUserId}
              />
            </div>
          )}

          <div className="flex items-center gap-2">
            <label htmlFor="portfolio-year-select" className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
              Year
            </label>
            <select
              id="portfolio-year-select"
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black px-3 py-1.5 text-xs font-mono-tabular font-medium text-neutral-900 dark:text-neutral-100"
            >
              {availableYears.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* 4 Compact Summary KPI Cards with Subtle Color Accents */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-gradient-to-br from-sky-50/50 via-white to-white dark:from-sky-950/20 dark:via-[#0A0A0C] dark:to-[#0A0A0C] hover:border-sky-300/80 dark:hover:border-sky-800/80 transition-colors p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-neutral-600 dark:text-neutral-300 whitespace-nowrap truncate">
              Products on Hand
            </span>
            <span className="h-7 w-7 rounded-lg bg-sky-50 dark:bg-sky-950/60 border border-sky-200/80 dark:border-sky-800/70 flex items-center justify-center shrink-0">
              <Package className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
            </span>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl sm:text-[28px] leading-none font-display font-bold font-mono-tabular text-neutral-900 dark:text-neutral-100">
              {activeCategoriesCount}
            </span>
            <span className="text-xs font-medium text-sky-700 dark:text-sky-400 whitespace-nowrap">
              {activeCategoriesCount === 1 ? 'category' : 'categories'}
            </span>
          </div>
          <div className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
            {activeHoldingsCount} active sub-product{activeHoldingsCount === 1 ? '' : 's'}
            {userHoldings.length - activeHoldingsCount > 0
              ? ` · ${userHoldings.length - activeHoldingsCount} handed over`
              : ''}
          </div>
        </div>

        <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-gradient-to-br from-indigo-50/50 via-white to-white dark:from-indigo-950/20 dark:via-[#0A0A0C] dark:to-[#0A0A0C] hover:border-indigo-300/80 dark:hover:border-indigo-800/80 transition-colors p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-neutral-600 dark:text-neutral-300 whitespace-nowrap truncate">
              Assigned Projects
            </span>
            <span className="h-7 w-7 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/80 dark:border-indigo-800/70 flex items-center justify-center shrink-0">
              <FolderKanban className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
            </span>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl sm:text-[28px] leading-none font-display font-bold font-mono-tabular text-neutral-900 dark:text-neutral-100">
              {activeProjectsCount}
            </span>
            <span className="text-xs font-medium text-indigo-700 dark:text-indigo-400 whitespace-nowrap">
              active
            </span>
          </div>
          <div className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
            {assignedProjects.length} stakeholder assigned · {assignedProjects.length - activeProjectsCount} completed
          </div>
        </div>

        <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-gradient-to-br from-amber-50/50 via-white to-white dark:from-amber-950/20 dark:via-[#0A0A0C] dark:to-[#0A0A0C] hover:border-amber-300/80 dark:hover:border-amber-800/80 transition-colors p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-neutral-600 dark:text-neutral-300 whitespace-nowrap truncate">
              Open Tasks
            </span>
            <span className="h-7 w-7 rounded-lg bg-amber-50 dark:bg-amber-950/60 border border-amber-200/80 dark:border-amber-800/70 flex items-center justify-center shrink-0">
              <ListChecks className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
            </span>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl sm:text-[28px] leading-none font-display font-bold font-mono-tabular text-neutral-900 dark:text-neutral-100">
              {openTasksCount}
            </span>
            <span className="text-xs font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap">
              open
            </span>
          </div>
          <div className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
            {userTasks.filter((t) => t.status === 'blocked').length} blocked ·{' '}
            {userTasks.filter((t) => t.status === 'in progress').length} in progress
          </div>
        </div>

        <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-gradient-to-br from-emerald-50/50 via-white to-white dark:from-emerald-950/20 dark:via-[#0A0A0C] dark:to-[#0A0A0C] hover:border-emerald-300/80 dark:hover:border-emerald-800/80 transition-colors p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-neutral-600 dark:text-neutral-300 whitespace-nowrap truncate">
              Completed in {selectedYear}
            </span>
            <span className="h-7 w-7 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200/80 dark:border-emerald-800/70 flex items-center justify-center shrink-0">
              <Trophy className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            </span>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl sm:text-[28px] leading-none font-display font-bold font-mono-tabular text-neutral-900 dark:text-neutral-100">
              {totalCompletedInYear}
            </span>
            <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
              total
            </span>
          </div>
          <div className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
            {completedTasksInYear.length} tasks · {accomplishmentsInYear.length} milestones
          </div>
        </div>
      </div>

      {/* Sub-Tabs Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-neutral-100 dark:bg-zinc-900 rounded-lg border border-neutral-200 dark:border-zinc-800">
          {[
            { id: 'on-hand' as const, label: 'On Hand (Products & Projects)', Icon: Layers },
            { id: 'tasks' as const, label: 'Project Tasks', Icon: CheckSquare },
            { id: 'annual' as const, label: `Annual Accomplishment Record (${selectedYear})`, Icon: Award },
          ].map(({ id, label, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-white dark:bg-black text-neutral-900 dark:text-neutral-100 shadow-sm'
                    : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: ON HAND (PRODUCTS & PROJECTS) */}
      {activeTab === 'on-hand' && (
        <div className="space-y-6">
          {/* Products / Systems on Hand (Table grouped by Category with Sub-Products) */}
          <section className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] overflow-hidden">
            <div className="p-5 border-b border-neutral-200 dark:border-zinc-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-display font-semibold text-neutral-900 dark:text-neutral-100">
                      Products &amp; Systems on Hand
                    </h3>
                    <span className="font-mono-tabular text-[11px] font-semibold text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 rounded px-2 py-0.5">
                      {activeCategoriesCount} {activeCategoriesCount === 1 ? 'Category' : 'Categories'} · {activeHoldingsCount} Active Sub-Products
                    </span>
                  </div>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                    Counted by Product Category with expandable sub-products underneath each category
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative min-w-[180px]">
                    <Search className="h-3.5 w-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={productSearch}
                      onChange={(e) => setProductSearch(e.target.value)}
                      placeholder="Search category / sub-product..."
                      className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black pl-8 pr-3 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                    />
                  </div>

                  {allProductCategories.length > 0 && (
                    <select
                      value={productCategoryFilter}
                      onChange={(e) => setProductCategoryFilter(e.target.value)}
                      className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                    >
                      <option value="all">
                        All Categories ({categoryCountSummary.length})
                      </option>
                      {allProductCategories.map((cat) => {
                        const cnt =
                          categoryCountSummary.find(
                            (c) => c.category.toLowerCase() === cat.toLowerCase()
                          )?.total ?? 0;
                        return (
                          <option key={cat} value={cat}>
                            {cat} ({cnt})
                          </option>
                        );
                      })}
                    </select>
                  )}

                  <ColumnFilterToggleButton
                    open={showProductColFilters}
                    activeCount={
                      Object.values(productColFilters).filter((v) => v.trim().length > 0).length
                    }
                    onToggle={() => setShowProductColFilters((v) => !v)}
                    onClear={() =>
                      setProductColFilters({
                        name: '',
                        vendor: '',
                        role: '',
                        status: '',
                        assignedDate: '',
                        notes: '',
                      })
                    }
                  />

                  {holdingsByCategory.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (collapsedCategories.size === holdingsByCategory.length) {
                          setCollapsedCategories(new Set());
                        } else {
                          setCollapsedCategories(
                            new Set(holdingsByCategory.map((g) => g.category.toLowerCase()))
                          );
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-zinc-900 whitespace-nowrap"
                    >
                      {collapsedCategories.size === holdingsByCategory.length
                        ? 'Expand All'
                        : 'Collapse All'}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      const rows: (string | number)[][] = [];
                      for (const g of holdingsByCategory) {
                        for (const { holding, product, vendor } of g.items) {
                          rows.push([
                            g.category,
                            product?.name ?? 'Archived Product',
                            vendor?.name ?? '',
                            holding.role,
                            holding.status,
                            holding.assignedDate,
                            holding.notes ?? '',
                          ]);
                        }
                      }
                      const slug =
                        viewedUser.fullName
                          .toLowerCase()
                          .replace(/[^a-z0-9]+/g, '-')
                          .replace(/^-|-$/g, '') || 'staff';
                      downloadCsv(
                        `${slug}-products-on-hand.csv`,
                        ['Category', 'Sub-Product', 'Vendor', 'Ownership Role', 'Status', 'Assigned Date', 'Notes'],
                        rows
                      );
                    }}
                    disabled={holdingsByCategory.length === 0}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-zinc-900 disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Export CSV</span>
                  </button>

                  {editable && (
                    <button
                      type="button"
                      onClick={() => openAddHoldingModal()}
                      disabled={state.products.length === 0}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap transition-colors"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Assign Category / Product</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Quick Category Count Breakdown Bar */}
              {categoryCountSummary.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                  <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                    Count by Category:
                  </span>
                  <button
                    type="button"
                    onClick={() => setProductCategoryFilter('all')}
                    className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      productCategoryFilter === 'all'
                        ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300'
                        : 'border-neutral-200 dark:border-zinc-800 text-neutral-600 dark:text-neutral-400 hover:border-neutral-300'
                    }`}
                  >
                    All ({categoryCountSummary.length})
                  </button>
                  {categoryCountSummary.map((entry) => {
                    const isActiveFilter =
                      productCategoryFilter.toLowerCase() === entry.category.toLowerCase();
                    return (
                      <button
                        key={entry.category}
                        type="button"
                        onClick={() =>
                          setProductCategoryFilter((prev) =>
                            prev.toLowerCase() === entry.category.toLowerCase()
                              ? 'all'
                              : entry.category
                          )
                        }
                        className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                          isActiveFilter
                            ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300'
                            : 'border-neutral-200 dark:border-zinc-800 text-neutral-700 dark:text-neutral-300 hover:border-sky-400'
                        }`}
                      >
                        <span>{entry.category}</span>
                        <span className="font-mono-tabular text-[10px] text-neutral-500 dark:text-neutral-400">
                          {entry.active}/{entry.total}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {state.products.length === 0 && (
              <div className="m-5 rounded-lg border border-dashed border-neutral-200 dark:border-zinc-800 p-4 text-xs text-neutral-500 dark:text-neutral-400">
                No products are configured yet. Add products under Administration → Project Config to assign them here.
              </div>
            )}

            {holdingsByCategory.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-neutral-200 dark:border-zinc-800 text-xs font-medium">
                      <SortableTh
                        label="Category / Sub-Product"
                        sortKey="name"
                        sort={productSort}
                        onSort={requestProductSort}
                        className="py-2.5 px-5"
                      />
                      <SortableTh
                        label="Vendor"
                        sortKey="vendor"
                        sort={productSort}
                        onSort={requestProductSort}
                        className="py-2.5 px-4"
                      />
                      <SortableTh
                        label="Ownership Role"
                        sortKey="role"
                        sort={productSort}
                        onSort={requestProductSort}
                        className="py-2.5 px-4"
                      />
                      <SortableTh
                        label="Status"
                        sortKey="status"
                        sort={productSort}
                        onSort={requestProductSort}
                        className="py-2.5 px-4"
                      />
                      <SortableTh
                        label="Assigned Date"
                        sortKey="assignedDate"
                        sort={productSort}
                        onSort={requestProductSort}
                        className="py-2.5 px-4"
                      />
                      <th className="py-2.5 px-4 text-neutral-500 dark:text-neutral-400 font-medium">
                        Notes
                      </th>
                      {editable && (
                        <th className="py-2.5 px-5 text-right text-neutral-500 dark:text-neutral-400 font-medium">
                          Actions
                        </th>
                      )}
                    </tr>
                    {showProductColFilters && (
                      <tr className="border-b border-neutral-200 dark:border-zinc-800 bg-neutral-50/70 dark:bg-zinc-900/40">
                        <th className="py-1.5 px-5">
                          <ColumnFilterInput
                            value={productColFilters.name}
                            onChange={(v) =>
                              setProductColFilters((p) => ({ ...p, name: v }))
                            }
                            placeholder="Filter category / product..."
                          />
                        </th>
                        <th className="py-1.5 px-4">
                          <ColumnFilterInput
                            value={productColFilters.vendor}
                            onChange={(v) =>
                              setProductColFilters((p) => ({ ...p, vendor: v }))
                            }
                            placeholder="Filter vendor..."
                          />
                        </th>
                        <th className="py-1.5 px-4">
                          <ColumnFilterInput
                            value={productColFilters.role}
                            onChange={(v) =>
                              setProductColFilters((p) => ({ ...p, role: v }))
                            }
                            placeholder="Filter role..."
                          />
                        </th>
                        <th className="py-1.5 px-4">
                          <ColumnFilterInput
                            value={productColFilters.status}
                            onChange={(v) =>
                              setProductColFilters((p) => ({ ...p, status: v }))
                            }
                            placeholder="Filter status..."
                          />
                        </th>
                        <th className="py-1.5 px-4">
                          <ColumnFilterInput
                            value={productColFilters.assignedDate}
                            onChange={(v) =>
                              setProductColFilters((p) => ({ ...p, assignedDate: v }))
                            }
                            placeholder="Filter date..."
                          />
                        </th>
                        <th className="py-1.5 px-4">
                          <ColumnFilterInput
                            value={productColFilters.notes}
                            onChange={(v) =>
                              setProductColFilters((p) => ({ ...p, notes: v }))
                            }
                            placeholder="Filter notes..."
                          />
                        </th>
                        {editable && <th className="py-1.5 px-5" />}
                      </tr>
                    )}
                  </thead>
                  <tbody className="divide-y divide-neutral-100 dark:divide-zinc-800/70 text-sm">
                    {holdingsByCategory.map((catGroup) => {
                      const isCollapsed = collapsedCategories.has(
                        catGroup.category.toLowerCase()
                      );
                      const catalogInCat = getProductsInCategory(catGroup.category);
                      const missingInCatCount = catalogInCat.filter(
                        (p) => !userAssignedProductIds.has(p.id)
                      ).length;
                      const distinctVendors = Array.from(
                        new Set(
                          catGroup.items
                            .map((i) => i.vendor?.name)
                            .filter((v): v is string => Boolean(v))
                        )
                      );

                      return (
                        <React.Fragment key={catGroup.category}>
                          {/* Parent Category Row */}
                          <tr className="bg-neutral-50/90 dark:bg-zinc-900/60 hover:bg-neutral-100/70 dark:hover:bg-zinc-900 transition-colors">
                            <td className="py-2.5 px-5">
                              <button
                                type="button"
                                onClick={() => toggleCategoryCollapse(catGroup.category)}
                                className="inline-flex items-center gap-2 text-left group"
                              >
                                {isCollapsed ? (
                                  <ChevronRight className="h-4 w-4 text-neutral-400 group-hover:text-neutral-700 dark:group-hover:text-neutral-200 shrink-0" />
                                ) : (
                                  <ChevronDown className="h-4 w-4 text-neutral-400 group-hover:text-neutral-700 dark:group-hover:text-neutral-200 shrink-0" />
                                )}
                                <span className="h-6 w-6 rounded-md bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800/80 flex items-center justify-center shrink-0">
                                  <Tag className="h-3 w-3 text-sky-600 dark:text-sky-400" />
                                </span>
                                <span className="font-display font-semibold text-neutral-900 dark:text-neutral-100">
                                  {catGroup.category}
                                </span>
                                <span className="font-mono-tabular text-[11px] font-semibold text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/50 border border-sky-200 dark:border-sky-800 rounded px-1.5 py-0.5">
                                  {catGroup.items.length}{' '}
                                  {catGroup.items.length === 1 ? 'sub-product' : 'sub-products'}
                                </span>
                              </button>
                            </td>
                            <td className="py-2.5 px-4 text-xs text-neutral-500 dark:text-neutral-400">
                              {distinctVendors.length > 0 ? distinctVendors.join(', ') : '—'}
                            </td>
                            <td className="py-2.5 px-4 text-xs text-neutral-400">—</td>
                            <td className="py-2.5 px-4 text-xs font-mono-tabular text-neutral-600 dark:text-neutral-400">
                              {catGroup.activeCount} active
                              {catGroup.handedOverCount > 0 &&
                                ` · ${catGroup.handedOverCount} handed over`}
                            </td>
                            <td className="py-2.5 px-4 text-xs text-neutral-400">
                              {catalogInCat.length > 0
                                ? `${catalogInCat.length} in catalog`
                                : '—'}
                            </td>
                            <td className="py-2.5 px-4 text-xs text-neutral-400">—</td>
                            {editable && (
                              <td className="py-2.5 px-5 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => openAddHoldingModal(catGroup.category)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black text-[11px] font-medium text-neutral-700 dark:text-neutral-200 hover:border-sky-500 hover:text-sky-600 transition-colors"
                                >
                                  <Plus className="h-3 w-3" />
                                  <span>
                                    {missingInCatCount > 0
                                      ? `Assign Missing (${missingInCatCount})`
                                      : 'Assign'}
                                  </span>
                                </button>
                              </td>
                            )}
                          </tr>

                          {/* Sub-Product Rows under Category */}
                          {!isCollapsed &&
                            catGroup.items.map(({ holding, product, vendor }) => {
                              const isHandedOver = holding.status === 'Handed Over';
                              return (
                                <tr
                                  key={holding.id}
                                  className={`hover:bg-neutral-50 dark:hover:bg-zinc-900/50 transition-colors ${
                                    isHandedOver ? 'opacity-70' : ''
                                  }`}
                                >
                                  <td className="py-2.5 pl-12 pr-4">
                                    <div className="flex items-center gap-2 min-w-0">
                                      <CornerDownRight className="h-3.5 w-3.5 text-neutral-400 shrink-0" />
                                      <span className="font-medium text-neutral-900 dark:text-neutral-100 truncate">
                                        {product?.name ?? 'Archived Product'}
                                      </span>
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-4 text-xs text-neutral-600 dark:text-neutral-400">
                                    {vendor?.name ?? '—'}
                                  </td>
                                  <td className="py-2.5 px-4 text-xs font-medium text-sky-700 dark:text-sky-400">
                                    {holding.role}
                                  </td>
                                  <td className="py-2.5 px-4 text-xs">
                                    <span
                                      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${
                                        isHandedOver
                                          ? 'border-neutral-200 dark:border-zinc-800 bg-neutral-100 dark:bg-zinc-900 text-neutral-600 dark:text-neutral-400'
                                          : 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                                      }`}
                                    >
                                      {holding.status}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-4 text-xs font-mono-tabular text-neutral-600 dark:text-neutral-400 whitespace-nowrap">
                                    {holding.assignedDate}
                                  </td>
                                  <td className="py-2.5 px-4 text-xs text-neutral-600 dark:text-neutral-400 max-w-xs truncate">
                                    {holding.notes || '—'}
                                  </td>
                                  {editable && (
                                    <td className="py-2.5 px-5 text-right whitespace-nowrap">
                                      <div className="inline-flex items-center gap-1">
                                        <button
                                          type="button"
                                          onClick={() => openEditHoldingModal(holding)}
                                          className="p-1.5 rounded text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                                          aria-label={`Edit ${product?.name ?? 'product holding'}`}
                                        >
                                          <Edit2 className="h-3.5 w-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => deleteProductHolding(holding.id)}
                                          className="p-1.5 rounded text-neutral-400 hover:text-red-600 dark:hover:text-red-400"
                                          aria-label={`Remove ${product?.name ?? 'product holding'}`}
                                        >
                                          <Trash2 className="h-3.5 w-3.5" />
                                        </button>
                                      </div>
                                    </td>
                                  )}
                                </tr>
                              );
                            })}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : userHoldings.length > 0 ? (
              <div className="p-8 text-center text-xs text-neutral-500 dark:text-neutral-400">
                No products or categories match your search and filter criteria.
              </div>
            ) : (
              <div className="p-8 text-center text-xs text-neutral-500 dark:text-neutral-400">
                No products assigned yet. Click &ldquo;Assign Category / Product&rdquo; to track systems and products on hand.
              </div>
            )}
          </section>

          {/* Assigned Projects */}
          <section className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-display font-semibold text-neutral-900 dark:text-neutral-100">
                  Assigned Projects
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                  Projects where {isInspectingTeamMember ? viewedUser.fullName : 'you'} are assigned in Project Stakeholders &amp; Roles · Click a project to view its tasks
                </p>
              </div>

              {assignedProjectEntries.length > 0 && (
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="portfolio-project-role-filter"
                    className="text-xs font-medium text-neutral-500 dark:text-neutral-400 whitespace-nowrap"
                  >
                    Stakeholder Role:
                  </label>
                  <select
                    id="portfolio-project-role-filter"
                    value={assignedRoleFilter}
                    onChange={(e) => setAssignedRoleFilter(e.target.value)}
                    className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black px-3 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="all">All Roles ({assignedProjectEntries.length})</option>
                    {availableProjectRoles.map(([roleName, count]) => (
                      <option key={roleName} value={roleName}>
                        {roleName} ({count})
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {filteredAssignedProjects.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredAssignedProjects.map(({ project, roles }) => {
                  const product = state.products.find((p) => p.id === project.productId);
                  const vendor = product ? state.vendors.find((v) => v.id === product.vendorId) : undefined;
                  const projectUserTasks = userTasks.filter((t) => t.projectId === project.id);
                  const doneCount = projectUserTasks.filter((t) => t.status === 'done').length;
                  const totalCount = projectUserTasks.length;
                  const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
                  const roleLabel = roles.join(' · ');

                  return (
                    <button
                      key={project.id}
                      type="button"
                      onClick={() => {
                        setTaskProjectFilter(project.id);
                        setActiveTab('tasks');
                      }}
                      className="text-left rounded-xl border border-neutral-200 dark:border-zinc-800 bg-neutral-50/50 dark:bg-black/40 hover:border-sky-500 dark:hover:border-sky-500/60 p-4 transition-colors space-y-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-display font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                            {project.name}
                          </div>
                          <div className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 truncate">
                            {product ? `${product.name}${vendor ? ` (${vendor.name})` : ''}` : 'No product linked'}
                            {' · '}
                            {project.projectType ?? 'Implement'}
                          </div>
                          {roles.length > 0 && (
                            <div className="text-xs text-neutral-600 dark:text-neutral-300 mt-1 truncate">
                              Role:{' '}
                              <span className="font-medium text-sky-700 dark:text-sky-400">{roleLabel}</span>
                            </div>
                          )}
                        </div>
                        <ProjectStatusBadge status={project.status} />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs text-neutral-600 dark:text-neutral-400">
                          <span className="font-mono-tabular">
                            {doneCount} / {totalCount} tasks completed
                          </span>
                          <span className="font-mono-tabular">Due {project.dueDate}</span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-neutral-200 dark:bg-zinc-800 overflow-hidden">
                          <div
                            className="h-full bg-sky-600 dark:bg-sky-500 transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : assignedProjectEntries.length > 0 ? (
              <div className="rounded-lg border border-dashed border-neutral-200 dark:border-zinc-800 p-8 text-center space-y-2">
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  No assigned projects match the stakeholder role &ldquo;{assignedRoleFilter}&rdquo;.
                </p>
                <button
                  type="button"
                  onClick={() => setAssignedRoleFilter('all')}
                  className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline"
                >
                  Show all roles
                </button>
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-neutral-200 dark:border-zinc-800 p-8 text-center text-xs text-neutral-500 dark:text-neutral-400">
                No projects linked to {isInspectingTeamMember ? viewedUser.fullName : 'your account'} yet.
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: PROJECT TASKS */}
      {activeTab === 'tasks' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[240px]">
              <div className="relative flex-1 min-w-[180px] max-w-xs">
                <Search className="h-4 w-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={taskQuery}
                  onChange={(e) => setTaskQuery(e.target.value)}
                  placeholder="Search project tasks..."
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <select
                value={taskProjectFilter}
                onChange={(e) => setTaskProjectFilter(e.target.value)}
                className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black px-3 py-2 text-xs text-neutral-900 dark:text-neutral-100 max-w-[240px]"
              >
                <option value="all">All Task Projects ({taskScopeProjects.length})</option>
                {taskScopeProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-1 p-1 bg-neutral-100 dark:bg-zinc-900 rounded-lg">
                {(['all', 'todo', 'in progress', 'blocked', 'done'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setTaskStatusFilter(st)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize whitespace-nowrap transition-colors ${
                      taskStatusFilter === st
                        ? 'bg-white dark:bg-zinc-800 text-neutral-900 dark:text-neutral-100 shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100'
                    }`}
                  >
                    {st === 'all' ? 'All' : st}
                  </button>
                ))}
              </div>

              <ColumnFilterToggleButton
                open={showTaskColFilters}
                activeCount={
                  Object.values(taskColFilters).filter((v) => v.trim().length > 0).length
                }
                onToggle={() => setShowTaskColFilters((v) => !v)}
                onClear={() =>
                  setTaskColFilters({ title: '', priority: '', dueDate: '', status: '' })
                }
              />
            </div>

            {editable && (
              <button
                type="button"
                onClick={() => openQuickTaskModal()}
                disabled={taskScopeProjects.length === 0}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Quick Task</span>
              </button>
            )}
          </div>

          {groupedProjectTasks.length > 0 ? (
            <div className="space-y-4">
              {groupedProjectTasks.map(({ project, roles, product, tasks }) => (
                <div
                  key={project.id}
                  className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] overflow-hidden"
                >
                  <div className="px-5 py-3.5 border-b border-neutral-200 dark:border-zinc-800 bg-neutral-50/70 dark:bg-zinc-950/60 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="text-sm font-display font-semibold text-neutral-900 dark:text-neutral-100">
                          {project.name}
                        </h4>
                        <ProjectStatusBadge status={project.status} />
                      </div>
                      <div className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                        Product: {product ? product.name : 'Unassigned'}
                        {roles.length > 0 && (
                          <>
                            {' · '}Role:{' '}
                            <span className="font-medium text-sky-700 dark:text-sky-400">
                              {roles.join(', ')}
                            </span>
                          </>
                        )}
                        {' · '}
                        <span className="font-mono-tabular">{tasks.length}</span> shown
                      </div>
                    </div>

                    {editable && (
                      <button
                        type="button"
                        onClick={() => openQuickTaskModal(project.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:border-sky-500 transition-colors whitespace-nowrap"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>Quick Task</span>
                      </button>
                    )}
                  </div>

                  {tasks.length > 0 ? (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-neutral-100 dark:border-zinc-800/80 text-xs font-medium">
                            <SortableTh
                              label="Task"
                              sortKey="title"
                              sort={taskSort}
                              onSort={requestTaskSort}
                              className="py-2.5 px-5"
                            />
                            <SortableTh
                              label="Priority"
                              sortKey="priority"
                              sort={taskSort}
                              onSort={requestTaskSort}
                              className="py-2.5 px-4"
                            />
                            <SortableTh
                              label="Due Date"
                              sortKey="dueDate"
                              sort={taskSort}
                              onSort={requestTaskSort}
                              className="py-2.5 px-4"
                            />
                            <SortableTh
                              label="Status"
                              sortKey="status"
                              sort={taskSort}
                              onSort={requestTaskSort}
                              className="py-2.5 px-5"
                            />
                          </tr>
                          {showTaskColFilters && (
                            <tr className="border-b border-neutral-100 dark:border-zinc-800 bg-neutral-50/70 dark:bg-zinc-900/40">
                              <th className="py-1.5 px-5">
                                <ColumnFilterInput
                                  value={taskColFilters.title}
                                  onChange={(v) =>
                                    setTaskColFilters((p) => ({ ...p, title: v }))
                                  }
                                  placeholder="Filter task..."
                                />
                              </th>
                              <th className="py-1.5 px-4">
                                <ColumnFilterInput
                                  value={taskColFilters.priority}
                                  onChange={(v) =>
                                    setTaskColFilters((p) => ({ ...p, priority: v }))
                                  }
                                  placeholder="Filter priority..."
                                />
                              </th>
                              <th className="py-1.5 px-4">
                                <ColumnFilterInput
                                  value={taskColFilters.dueDate}
                                  onChange={(v) =>
                                    setTaskColFilters((p) => ({ ...p, dueDate: v }))
                                  }
                                  placeholder="Filter due date..."
                                />
                              </th>
                              <th className="py-1.5 px-5">
                                <ColumnFilterInput
                                  value={taskColFilters.status}
                                  onChange={(v) =>
                                    setTaskColFilters((p) => ({ ...p, status: v }))
                                  }
                                  placeholder="Filter status..."
                                />
                              </th>
                            </tr>
                          )}
                        </thead>
                        <tbody className="divide-y divide-neutral-100 dark:divide-zinc-800/70 text-sm">
                          {tasks.map((task) => {
                            const overdue = isTaskOverdue(task);
                            return (
                              <tr
                                key={task.id}
                                className={
                                  overdue
                                    ? 'bg-red-50/40 dark:bg-red-950/15 hover:bg-red-50/80 dark:hover:bg-red-950/30'
                                    : 'hover:bg-neutral-50 dark:hover:bg-zinc-900/50'
                                }
                              >
                                <td className="py-3 px-5">
                                  <button
                                    type="button"
                                    onClick={() => onOpenTaskDrawer(task.id)}
                                    className="font-medium text-neutral-900 dark:text-neutral-100 hover:text-sky-600 dark:hover:text-sky-400 text-left flex items-center gap-2"
                                  >
                                    {overdue && <AlertTriangle className="h-3.5 w-3.5 text-red-600 shrink-0" />}
                                    <span>{task.title}</span>
                                  </button>
                                </td>
                                <td className="py-3 px-4">
                                  <PriorityBadge priority={task.priority} />
                                </td>
                                <td
                                  className={`py-3 px-4 text-xs font-mono-tabular whitespace-nowrap ${
                                    overdue
                                      ? 'text-red-600 dark:text-red-400 font-semibold'
                                      : 'text-neutral-600 dark:text-neutral-400'
                                  }`}
                                >
                                  {task.dueDate}
                                </td>
                                <td className="py-3 px-5">
                                  {editable ? (
                                    <div className="flex flex-wrap items-center gap-2">
                                      <select
                                        value={task.status}
                                        onChange={(e) => updateTask(task.id, { status: e.target.value as TaskStatus })}
                                        className="rounded-md border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black px-2.5 py-1 text-xs text-neutral-800 dark:text-neutral-200"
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
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="p-6 text-center text-xs text-neutral-500 dark:text-neutral-400">
                      No tasks match your filters in this project.
                    </div>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-10 text-center text-sm text-neutral-500 dark:text-neutral-400">
              {taskScopeProjects.length === 0
                ? 'No assigned projects or tasks yet. Tasks appear here once assigned.'
                : 'No tasks match your current filters.'}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: ANNUAL ACCOMPLISHMENT RECORD */}
      {activeTab === 'annual' && (
        <div className="space-y-6">
          {/* Quarter Filter & Export Bar */}
          <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
                Quarterly Filter ({selectedYear})
              </span>
              <div className="flex items-center gap-1 p-1 bg-neutral-100 dark:bg-zinc-900 rounded-lg">
                {(['all', 1, 2, 3, 4] as const).map((q) => {
                  const active = selectedQuarter === q;
                  return (
                    <button
                      key={String(q)}
                      type="button"
                      onClick={() => setSelectedQuarter(q)}
                      className={`px-3 py-1 text-xs font-medium rounded-md whitespace-nowrap transition-colors ${
                        active
                          ? 'bg-white dark:bg-zinc-800 text-neutral-900 dark:text-neutral-100 shadow-sm'
                          : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100'
                      }`}
                    >
                      {q === 'all' ? 'All Year' : `Q${q}`}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              onClick={handleExportAnnualCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black hover:border-sky-500 text-xs font-medium text-neutral-800 dark:text-neutral-200 whitespace-nowrap transition-colors"
            >
              <Download className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
              <span>Export {selectedQuarter === 'all' ? `${selectedYear} CSV` : `Q${selectedQuarter} ${selectedYear} CSV`}</span>
            </button>
          </div>

          {/* Q1 - Q4 Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {quarterlySummary.map((qItem) => {
              const isSelected = selectedQuarter === qItem.quarter;
              return (
                <button
                  key={qItem.quarter}
                  type="button"
                  onClick={() =>
                    setSelectedQuarter((prev) => (prev === qItem.quarter ? 'all' : qItem.quarter))
                  }
                  className={`text-left rounded-xl border p-4 transition-colors ${
                    isSelected
                      ? 'border-sky-500 dark:border-sky-500/70 bg-sky-50/40 dark:bg-sky-950/20'
                      : 'border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] hover:border-neutral-300 dark:hover:border-zinc-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-display font-semibold text-neutral-900 dark:text-neutral-100">
                      {qItem.label} · {selectedYear}
                    </span>
                    <span className="text-[11px] font-mono-tabular text-neutral-500 dark:text-neutral-400">
                      {qItem.range}
                    </span>
                  </div>
                  <div className="mt-2.5 text-2xl font-display font-bold font-mono-tabular text-neutral-900 dark:text-neutral-100">
                    {qItem.total}
                  </div>
                  <div className="mt-1 text-xs text-neutral-500 dark:text-neutral-400 font-mono-tabular">
                    {qItem.tasksCount} tasks · {qItem.milestonesCount} milestones
                  </div>
                </button>
              );
            })}
          </div>

          {/* Custom Milestones & Achievements */}
          <section className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-display font-semibold text-neutral-900 dark:text-neutral-100">
                  Milestones &amp; Key Achievements — {periodLabel}
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                  Document major deliverables, ownership wins, and manager review notes for {periodLabel}
                </p>
              </div>
              {editable && (
                <button
                  type="button"
                  onClick={openAddAccModal}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Milestone</span>
                </button>
              )}
            </div>

            {filteredAccomplishmentsInPeriod.length > 0 ? (
              <div className="space-y-3">
                {filteredAccomplishmentsInPeriod.map((acc) => {
                  const proj = acc.projectId ? state.projects.find((p) => p.id === acc.projectId) : null;
                  const prod = acc.productId ? state.products.find((p) => p.id === acc.productId) : null;
                  const quarter = getCalendarQuarter(acc.date);
                  return (
                    <div
                      key={acc.id}
                      className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-neutral-50/50 dark:bg-black/40 p-4 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-display font-semibold text-neutral-900 dark:text-neutral-100">
                              {acc.title}
                            </span>
                            <span className="text-xs text-sky-700 dark:text-sky-400 font-medium">
                              {acc.category}
                            </span>
                          </div>
                          <div className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5 font-mono-tabular">
                            {quarter ? `Q${quarter} · ` : ''}
                            {acc.date}
                            {proj ? ` · Project: ${proj.name}` : ''}
                            {prod ? ` · Product: ${prod.name}` : ''}
                          </div>
                        </div>

                        {editable && (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => openEditAccModal(acc)}
                              className="p-1.5 rounded text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                              aria-label={`Edit ${acc.title}`}
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => deleteAccomplishment(acc.id)}
                              className="p-1.5 rounded text-neutral-400 hover:text-red-600 dark:hover:text-red-400"
                              aria-label={`Delete ${acc.title}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>

                      {acc.impact && (
                        <p className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed">
                          {acc.impact}
                        </p>
                      )}

                      {acc.managerNotes && (
                        <div className="rounded-lg border border-sky-200/80 dark:border-sky-900/60 bg-sky-50/60 dark:bg-sky-950/30 px-3 py-2 text-xs text-sky-900 dark:text-sky-200">
                          <span className="font-semibold">Manager Review Note:</span> {acc.managerNotes}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-neutral-200 dark:border-zinc-800 p-8 text-center text-xs text-neutral-500 dark:text-neutral-400">
                No custom milestones recorded for {periodLabel} yet. Click &ldquo;Add Milestone&rdquo; to log key impact and achievements.
              </div>
            )}
          </section>

          {/* Auto-Pulled Completed Tasks with Sort & Filters */}
          <section className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] overflow-hidden">
            <div className="px-5 py-4 border-b border-neutral-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-display font-semibold text-neutral-900 dark:text-neutral-100">
                  Completed Tasks in {periodLabel}
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                  Automatically synchronized from all completed project tasks in {periodLabel}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <ColumnFilterToggleButton
                  open={showCompletedColFilters}
                  activeCount={
                    Object.values(completedColFilters).filter((v) => v.trim().length > 0).length
                  }
                  onToggle={() => setShowCompletedColFilters((v) => !v)}
                  onClear={() =>
                    setCompletedColFilters({
                      title: '',
                      project: '',
                      quarter: '',
                      priority: '',
                      completedAt: '',
                    })
                  }
                />
                <span className="inline-flex items-center gap-1.5 text-xs font-mono-tabular text-emerald-700 dark:text-emerald-400 font-medium ml-2">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {sortedAndFilteredCompletedTasks.length} completed
                </span>
              </div>
            </div>

            {sortedAndFilteredCompletedTasks.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-neutral-100 dark:border-zinc-800 text-xs font-medium">
                      <SortableTh
                        label="Completed Task"
                        sortKey="title"
                        sort={completedSort}
                        onSort={requestCompletedSort}
                        className="py-2.5 px-5"
                      />
                      <SortableTh
                        label="Project & Product"
                        sortKey="project"
                        sort={completedSort}
                        onSort={requestCompletedSort}
                        className="py-2.5 px-4"
                      />
                      <SortableTh
                        label="Quarter"
                        sortKey="quarter"
                        sort={completedSort}
                        onSort={requestCompletedSort}
                        className="py-2.5 px-4"
                      />
                      <SortableTh
                        label="Priority"
                        sortKey="priority"
                        sort={completedSort}
                        onSort={requestCompletedSort}
                        className="py-2.5 px-4"
                      />
                      <SortableTh
                        label="Actual Complete Date"
                        sortKey="completedAt"
                        sort={completedSort}
                        onSort={requestCompletedSort}
                        className="py-2.5 px-5"
                      />
                    </tr>
                    {showCompletedColFilters && (
                      <tr className="border-b border-neutral-100 dark:border-zinc-800 bg-neutral-50/70 dark:bg-zinc-900/40">
                        <th className="py-1.5 px-5">
                          <ColumnFilterInput
                            value={completedColFilters.title}
                            onChange={(v) =>
                              setCompletedColFilters((p) => ({ ...p, title: v }))
                            }
                            placeholder="Filter task..."
                          />
                        </th>
                        <th className="py-1.5 px-4">
                          <ColumnFilterInput
                            value={completedColFilters.project}
                            onChange={(v) =>
                              setCompletedColFilters((p) => ({ ...p, project: v }))
                            }
                            placeholder="Filter project / product..."
                          />
                        </th>
                        <th className="py-1.5 px-4">
                          <ColumnFilterInput
                            value={completedColFilters.quarter}
                            onChange={(v) =>
                              setCompletedColFilters((p) => ({ ...p, quarter: v }))
                            }
                            placeholder="Filter quarter (1-4)..."
                          />
                        </th>
                        <th className="py-1.5 px-4">
                          <ColumnFilterInput
                            value={completedColFilters.priority}
                            onChange={(v) =>
                              setCompletedColFilters((p) => ({ ...p, priority: v }))
                            }
                            placeholder="Filter priority..."
                          />
                        </th>
                        <th className="py-1.5 px-5">
                          <ColumnFilterInput
                            value={completedColFilters.completedAt}
                            onChange={(v) =>
                              setCompletedColFilters((p) => ({ ...p, completedAt: v }))
                            }
                            placeholder="Filter date..."
                          />
                        </th>
                      </tr>
                    )}
                  </thead>
                  <tbody className="divide-y divide-neutral-100 dark:divide-zinc-800/70 text-sm">
                    {sortedAndFilteredCompletedTasks.map((task) => {
                      const project = state.projects.find((p) => p.id === task.projectId);
                      const product = project
                        ? state.products.find((pr) => pr.id === project.productId)
                        : null;
                      const doneDate = getTaskCompletionDate(task);
                      const quarter = getCalendarQuarter(doneDate);
                      return (
                        <tr
                          key={task.id}
                          className="hover:bg-neutral-50 dark:hover:bg-zinc-900/50"
                        >
                          <td className="py-3 px-5">
                            <button
                              type="button"
                              onClick={() => onOpenTaskDrawer(task.id)}
                              className="font-medium text-neutral-900 dark:text-neutral-100 hover:text-sky-600 dark:hover:text-sky-400 text-left"
                            >
                              {task.title}
                            </button>
                          </td>
                          <td className="py-3 px-4 text-xs text-neutral-600 dark:text-neutral-400">
                            {project?.name ?? 'Unknown Project'}
                            {product ? ` · ${product.name}` : ''}
                          </td>
                          <td className="py-3 px-4 text-xs font-mono-tabular text-neutral-600 dark:text-neutral-400 whitespace-nowrap">
                            {quarter ? `Q${quarter}` : '—'}
                          </td>
                          <td className="py-3 px-4">
                            <PriorityBadge priority={task.priority} />
                          </td>
                          <td className="py-3 px-5 text-xs font-mono-tabular text-neutral-600 dark:text-neutral-400 whitespace-nowrap">
                            {editable ? (
                              <input
                                type="date"
                                aria-label={`Actual complete date for ${task.title}`}
                                value={doneDate}
                                onChange={(e) =>
                                  updateTask(task.id, { completedAt: e.target.value })
                                }
                                className="font-mono-tabular rounded-md border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black px-2 py-1 text-xs text-neutral-800 dark:text-neutral-200"
                              />
                            ) : (
                              doneDate
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-8 text-center text-xs text-neutral-500 dark:text-neutral-400">
                No completed tasks found in {periodLabel}. Tasks marked Done appear here automatically.
              </div>
            )}
          </section>
        </div>
      )}

      {/* Product Holding Modal */}
      {holdingModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/65" onClick={() => setHoldingModalOpen(false)} />
          <div className="relative z-10 w-full max-w-lg rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] shadow-2xl max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-neutral-200 dark:border-zinc-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-display font-semibold text-neutral-900 dark:text-neutral-100">
                  {editingHolding
                    ? 'Edit Product Holding'
                    : `Assign Products to ${viewedUser.fullName}`}
                </h3>
                {!editingHolding && (
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                    Assign an entire Product Category (e.g. HSM) or pick a single product
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setHoldingModalOpen(false)}
                className="p-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveHolding} className="p-6 overflow-y-auto space-y-4 text-sm">
              {!editingHolding && (
                <div className="grid grid-cols-2 gap-1 p-1 bg-neutral-100 dark:bg-zinc-900 rounded-lg border border-neutral-200 dark:border-zinc-800">
                  <button
                    type="button"
                    onClick={() => setHoldingAssignMode('category')}
                    className={`py-1.5 px-3 rounded-md text-xs font-medium transition-colors ${
                      holdingAssignMode === 'category'
                        ? 'bg-white dark:bg-black text-neutral-900 dark:text-neutral-100 shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100'
                    }`}
                  >
                    By Product Category
                  </button>
                  <button
                    type="button"
                    onClick={() => setHoldingAssignMode('single')}
                    className={`py-1.5 px-3 rounded-md text-xs font-medium transition-colors ${
                      holdingAssignMode === 'single'
                        ? 'bg-white dark:bg-black text-neutral-900 dark:text-neutral-100 shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100'
                    }`}
                  >
                    Single Product
                  </button>
                </div>
              )}

              {!editingHolding && holdingAssignMode === 'category' ? (
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                      Product Category
                    </label>
                    <select
                      required
                      value={selectedCategory}
                      onChange={(e) => handleSelectHoldingCategory(e.target.value)}
                      className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                    >
                      {allProductCategories.map((cat) => {
                        const count = getProductsInCategory(cat).length;
                        return (
                          <option key={cat} value={cat}>
                            {cat} ({count} {count === 1 ? 'product' : 'products'})
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  {selectedCategory && (() => {
                    const catProducts = getProductsInCategory(selectedCategory);
                    const unassignedIds = catProducts
                      .filter((p) => !userAssignedProductIds.has(p.id))
                      .map((p) => p.id);
                    const allIds = catProducts.map((p) => p.id);
                    return (
                      <div className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-neutral-50/70 dark:bg-zinc-950/50 p-3 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                            Products in {selectedCategory} ({selectedProductIds.length} of {catProducts.length} selected)
                          </span>
                          <div className="flex items-center gap-2 text-[11px]">
                            {unassignedIds.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setSelectedProductIds(unassignedIds)}
                                className="text-sky-600 dark:text-sky-400 hover:underline font-medium"
                              >
                                Unassigned ({unassignedIds.length})
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setSelectedProductIds(allIds)}
                              className="text-sky-600 dark:text-sky-400 hover:underline font-medium"
                            >
                              Select All
                            </button>
                            <button
                              type="button"
                              onClick={() => setSelectedProductIds([])}
                              className="text-neutral-500 hover:underline"
                            >
                              Clear
                            </button>
                          </div>
                        </div>

                        <div className="max-h-44 overflow-y-auto divide-y divide-neutral-200/70 dark:divide-zinc-800/70 rounded-md border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black">
                          {catProducts.map((p) => {
                            const vendor = state.vendors.find((v) => v.id === p.vendorId);
                            const alreadyOwned = userAssignedProductIds.has(p.id);
                            const checked = selectedProductIds.includes(p.id);
                            return (
                              <label
                                key={p.id}
                                className="flex items-center justify-between gap-2 px-3 py-2 text-xs cursor-pointer hover:bg-neutral-50 dark:hover:bg-zinc-900/60"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      setSelectedProductIds((prev) =>
                                        e.target.checked
                                          ? [...prev, p.id]
                                          : prev.filter((id) => id !== p.id)
                                      );
                                    }}
                                    className="rounded border-neutral-300 accent-sky-600 shrink-0"
                                  />
                                  <div className="min-w-0">
                                    <span className="font-medium text-neutral-900 dark:text-neutral-100 block truncate">
                                      {p.name}
                                    </span>
                                    {vendor && (
                                      <span className="text-[11px] text-neutral-500 dark:text-neutral-400 block truncate">
                                        {vendor.name}
                                      </span>
                                    )}
                                  </div>
                                </div>
                                {alreadyOwned && (
                                  <span className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900">
                                    Already on hand
                                  </span>
                                )}
                              </label>
                            );
                          })}
                          {catProducts.length === 0 && (
                            <div className="p-3 text-xs text-neutral-500 text-center">
                              No products found in this category.
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    Product / System (Grouped by Category)
                  </label>
                  <select
                    required
                    value={holdingForm.productId}
                    onChange={(e) =>
                      setHoldingForm((prev) => ({ ...prev, productId: e.target.value }))
                    }
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="">Select a product...</option>
                    {allProductCategories.map((cat) => {
                      const prods = getProductsInCategory(cat);
                      if (prods.length === 0) return null;
                      return (
                        <optgroup key={cat} label={`Category: ${cat}`}>
                          {prods.map((p) => {
                            const v = state.vendors.find((vend) => vend.id === p.vendorId);
                            return (
                              <option key={p.id} value={p.id}>
                                {p.name}
                                {v ? ` (${v.name})` : ''}
                              </option>
                            );
                          })}
                        </optgroup>
                      );
                    })}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    Ownership Role
                  </label>
                  <select
                    value={holdingForm.role}
                    onChange={(e) =>
                      setHoldingForm((prev) => ({ ...prev, role: e.target.value as ProductOwnershipRole }))
                    }
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  >
                    {OWNERSHIP_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    Status
                  </label>
                  <select
                    value={holdingForm.status}
                    onChange={(e) =>
                      setHoldingForm((prev) => ({ ...prev, status: e.target.value as ProductHoldingStatus }))
                    }
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  >
                    {HOLDING_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    Assigned Date
                  </label>
                  <input
                    type="date"
                    required
                    value={holdingForm.assignedDate}
                    onChange={(e) => setHoldingForm((prev) => ({ ...prev, assignedDate: e.target.value }))}
                    className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  Scope &amp; Responsibility Notes
                </label>
                <textarea
                  rows={3}
                  value={holdingForm.notes}
                  onChange={(e) => setHoldingForm((prev) => ({ ...prev, notes: e.target.value }))}
                  placeholder="Modules owned, SLA responsibilities, deployment/support scope..."
                  className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setHoldingModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-700 dark:text-neutral-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!editingHolding && holdingAssignMode === 'category' && selectedProductIds.length === 0}
                  className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-medium"
                >
                  {editingHolding
                    ? 'Save Changes'
                    : holdingAssignMode === 'category'
                    ? `Assign ${selectedProductIds.length} ${selectedProductIds.length === 1 ? 'Product' : 'Products'} (${selectedCategory})`
                    : 'Add Product'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Task Modal */}
      {taskModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/65" onClick={() => setTaskModalOpen(false)} />
          <div className="relative z-10 w-full max-w-lg rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] shadow-2xl">
            <div className="px-6 py-4 border-b border-neutral-200 dark:border-zinc-800 flex items-center justify-between">
              <h3 className="text-base font-display font-semibold text-neutral-900 dark:text-neutral-100">
                Quick Task · {viewedUser.fullName}
              </h3>
              <button
                type="button"
                onClick={() => setTaskModalOpen(false)}
                className="p-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreatePortfolioTask} className="p-6 space-y-4 text-sm">
              <div>
                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  Assigned Project
                </label>
                <select
                  required
                  value={taskForm.projectId}
                  onChange={(e) => setTaskForm((prev) => ({ ...prev, projectId: e.target.value }))}
                  className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                >
                  <option value="">Select project...</option>
                  {taskScopeProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  Task Title
                </label>
                <input
                  required
                  type="text"
                  value={taskForm.title}
                  onChange={(e) => setTaskForm((prev) => ({ ...prev, title: e.target.value }))}
                  placeholder="e.g. Deploy Q3 security patches"
                  className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    Priority
                  </label>
                  <select
                    value={taskForm.priority}
                    onChange={(e) =>
                      setTaskForm((prev) => ({ ...prev, priority: e.target.value as TaskPriority }))
                    }
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="Low">Low</option>
                    <option value="Medium">Medium</option>
                    <option value="High">High</option>
                    <option value="Critical">Critical</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    Status
                  </label>
                  <select
                    value={taskForm.status}
                    onChange={(e) => {
                      const nextStatus = e.target.value as TaskStatus;
                      setTaskForm((prev) => ({
                        ...prev,
                        status: nextStatus,
                        completedAt:
                          nextStatus === 'done'
                            ? prev.completedAt || new Date().toISOString().slice(0, 10)
                            : prev.completedAt,
                      }));
                    }}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="todo">To Do</option>
                    <option value="in progress">In Progress</option>
                    <option value="blocked">Blocked</option>
                    <option value="done">Done</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    Start Date
                  </label>
                  <input
                    type="date"
                    value={taskForm.startDate}
                    onChange={(e) => setTaskForm((prev) => ({ ...prev, startDate: e.target.value }))}
                    className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    Due Date
                  </label>
                  <input
                    type="date"
                    value={taskForm.dueDate}
                    onChange={(e) => setTaskForm((prev) => ({ ...prev, dueDate: e.target.value }))}
                    className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
              </div>

              {taskForm.status === 'done' && (
                <div>
                  <label className="block text-xs font-medium text-emerald-700 dark:text-emerald-400 mb-1">
                    Actual Complete Date (for KPI &amp; Annual Record)
                  </label>
                  <input
                    type="date"
                    required
                    value={taskForm.completedAt}
                    onChange={(e) => setTaskForm((prev) => ({ ...prev, completedAt: e.target.value }))}
                    className="w-full font-mono-tabular rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/40 dark:bg-emerald-950/30 px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  Description (Optional)
                </label>
                <textarea
                  rows={3}
                  value={taskForm.description}
                  onChange={(e) => setTaskForm((prev) => ({ ...prev, description: e.target.value }))}
                  className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setTaskModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-700 dark:text-neutral-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium"
                >
                  Create Task
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Annual Accomplishment Modal */}
      {accModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/65" onClick={() => setAccModalOpen(false)} />
          <div className="relative z-10 w-full max-w-lg rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] shadow-2xl max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-neutral-200 dark:border-zinc-800 flex items-center justify-between">
              <h3 className="text-base font-display font-semibold text-neutral-900 dark:text-neutral-100">
                {editingAcc ? 'Edit Accomplishment' : 'Add Milestone / Accomplishment'}
              </h3>
              <button
                type="button"
                onClick={() => setAccModalOpen(false)}
                className="p-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveAcc} className="p-6 overflow-y-auto space-y-4 text-sm">
              <div>
                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  Milestone / Achievement Title
                </label>
                <input
                  required
                  type="text"
                  value={accForm.title}
                  onChange={(e) => setAccForm((prev) => ({ ...prev, title: e.target.value }))}
                  placeholder="e.g. Zero-downtime ERP database migration"
                  className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    Category
                  </label>
                  <select
                    value={accForm.category}
                    onChange={(e) =>
                      setAccForm((prev) => ({ ...prev, category: e.target.value as AccomplishmentCategory }))
                    }
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  >
                    {ACCOMPLISHMENT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    Date
                  </label>
                  <input
                    required
                    type="date"
                    value={accForm.date}
                    onChange={(e) => setAccForm((prev) => ({ ...prev, date: e.target.value }))}
                    className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    Linked Project (Optional)
                  </label>
                  <select
                    value={accForm.projectId}
                    onChange={(e) => setAccForm((prev) => ({ ...prev, projectId: e.target.value }))}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="">None</option>
                    {state.projects
                      .filter((p) => !p.archived && !p.isTemplate)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    Linked Product (Optional)
                  </label>
                  <select
                    value={accForm.productId}
                    onChange={(e) => setAccForm((prev) => ({ ...prev, productId: e.target.value }))}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="">None</option>
                    {state.products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  Impact &amp; Results Summary
                </label>
                <textarea
                  rows={3}
                  value={accForm.impact}
                  onChange={(e) => setAccForm((prev) => ({ ...prev, impact: e.target.value }))}
                  placeholder="Describe measurable outcomes, reliability improvements, or business value..."
                  className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                  Manager Review Notes (Optional)
                </label>
                <textarea
                  rows={2}
                  value={accForm.managerNotes}
                  onChange={(e) => setAccForm((prev) => ({ ...prev, managerNotes: e.target.value }))}
                  placeholder="Supervisor feedback or review comments..."
                  className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAccModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-700 dark:text-neutral-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium"
                >
                  {editingAcc ? 'Save Changes' : 'Record Accomplishment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
