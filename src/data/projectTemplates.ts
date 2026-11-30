import { Project, ProjectType, Task } from '../types';

interface BlueprintTaskDef {
  key: string;
  parentKey?: string;
  title: string;
  description: string;
  offsetStartDays: number;
  durationDays: number;
  isMilestone?: boolean;
  priority: Task['priority'];
  predecessorKeys: string[];
}

export function addDaysIso(baseIso: string, deltaDays: number): string {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(baseIso) ? new Date(`${baseIso}T00:00:00Z`) : new Date();
  if (Number.isNaN(base.getTime())) return new Date().toISOString().slice(0, 10);
  base.setUTCDate(base.getUTCDate() + deltaDays);
  return base.toISOString().slice(0, 10);
}

export function diffDaysInclusive(startIso: string, dueIso: string): number {
  const s = new Date(`${startIso}T00:00:00Z`).getTime();
  const e = new Date(`${dueIso}T00:00:00Z`).getTime();
  if (Number.isNaN(s) || Number.isNaN(e)) return 1;
  return Math.max(0, Math.round((e - s) / 86400000) + 1);
}

const BLUEPRINTS: Record<ProjectType, BlueprintTaskDef[]> = {
  Presales: [
    {
      key: 'pre-1',
      title: 'Discovery & Requirement Qualification',
      description: 'Capture customer business goals, pain points, and technical constraints.',
      offsetStartDays: 0,
      durationDays: 3,
      priority: 'High',
      predecessorKeys: [],
    },
    {
      key: 'pre-2',
      title: 'Solution Architecture & Demo Preparation',
      description: 'Prepare tailored demo environment, integration scope, and architecture slides.',
      offsetStartDays: 3,
      durationDays: 4,
      priority: 'High',
      predecessorKeys: ['pre-1'],
    },
    {
      key: 'pre-3',
      title: 'Client Technical Demo & Q&A',
      description: 'Conduct live product demonstration and confirm technical fit with customer stakeholders.',
      offsetStartDays: 7,
      durationDays: 1,
      isMilestone: true,
      priority: 'Critical',
      predecessorKeys: ['pre-2'],
    },
    {
      key: 'pre-4',
      title: 'Commercial Quotation & Proposal Submission',
      description: 'Finalize BoM, licensing, implementation effort, and send official proposal.',
      offsetStartDays: 8,
      durationDays: 3,
      priority: 'High',
      predecessorKeys: ['pre-3'],
    },
    {
      key: 'pre-5',
      title: 'Negotiation & Handover to Implementation',
      description: 'Close commercial terms and hand over signed scope to the delivery team.',
      offsetStartDays: 11,
      durationDays: 3,
      priority: 'Medium',
      predecessorKeys: ['pre-4'],
    },
  ],
  Implement: [
    {
      key: 'imp-1',
      title: 'Phase 1: Initiation & Environment Setup',
      description: 'Summary phase covering project kickoff and baseline infrastructure setup.',
      offsetStartDays: 0,
      durationDays: 6,
      priority: 'High',
      predecessorKeys: [],
    },
    {
      key: 'imp-1-1',
      parentKey: 'imp-1',
      title: 'Project Kickoff & Scope Alignment',
      description: 'Align stakeholders, timeline baseline, and communication channels.',
      offsetStartDays: 0,
      durationDays: 2,
      priority: 'High',
      predecessorKeys: [],
    },
    {
      key: 'imp-1-2',
      parentKey: 'imp-1',
      title: 'Cloud / Server Provisioning & Access',
      description: 'Provision staging and production environments, credentials, and network rules.',
      offsetStartDays: 2,
      durationDays: 4,
      priority: 'High',
      predecessorKeys: ['imp-1-1'],
    },
    {
      key: 'imp-2',
      title: 'Phase 2: System Configuration & Integration',
      description: 'Summary phase for core setup, data migration, and third-party connectors.',
      offsetStartDays: 6,
      durationDays: 9,
      priority: 'High',
      predecessorKeys: ['imp-1-2'],
    },
    {
      key: 'imp-2-1',
      parentKey: 'imp-2',
      title: 'Core Module Configuration & Roles',
      description: 'Configure workflows, user roles, master data, and custom rules.',
      offsetStartDays: 6,
      durationDays: 5,
      priority: 'High',
      predecessorKeys: ['imp-1-2'],
    },
    {
      key: 'imp-2-2',
      parentKey: 'imp-2',
      title: 'Data Migration & API Integration',
      description: 'Import historical data and verify external system / vendor integrations.',
      offsetStartDays: 11,
      durationDays: 4,
      priority: 'High',
      predecessorKeys: ['imp-2-1'],
    },
    {
      key: 'imp-3',
      title: 'Phase 3: User Acceptance Testing (UAT)',
      description: 'Execute UAT test scripts with customer key users and resolve feedback items.',
      offsetStartDays: 15,
      durationDays: 5,
      priority: 'Critical',
      predecessorKeys: ['imp-2-2'],
    },
    {
      key: 'imp-3-1',
      parentKey: 'imp-3',
      title: 'UAT Sign-Off Milestone',
      description: 'Formal written customer approval to proceed to production deployment.',
      offsetStartDays: 20,
      durationDays: 0,
      isMilestone: true,
      priority: 'Critical',
      predecessorKeys: ['imp-3'],
    },
    {
      key: 'imp-4',
      title: 'Phase 4: Production Go-Live & Support Handover',
      description: 'Cutover to production, hypercare monitoring, and formal handover to Support.',
      offsetStartDays: 20,
      durationDays: 3,
      priority: 'Critical',
      predecessorKeys: ['imp-3-1'],
    },
  ],
  Support: [
    {
      key: 'sup-1',
      title: 'Support Channel & SLA Onboarding',
      description: 'Confirm Telegram/Email escalation contacts, SLA targets, and response workflow.',
      offsetStartDays: 0,
      durationDays: 2,
      priority: 'High',
      predecessorKeys: [],
    },
    {
      key: 'sup-2',
      title: 'Environment Access & Runbook Verification',
      description: 'Verify diagnostic access, monitoring alerts, and backup/recovery procedures.',
      offsetStartDays: 2,
      durationDays: 3,
      priority: 'Medium',
      predecessorKeys: ['sup-1'],
    },
    {
      key: 'sup-3',
      title: 'Ongoing Ticket Triage & Monthly Health Review',
      description: 'Track incoming customer issues in Support Log and review SLA compliance.',
      offsetStartDays: 5,
      durationDays: 5,
      priority: 'Medium',
      predecessorKeys: ['sup-2'],
    },
  ],
};

export function buildStarterTasksForProject(
  projectId: string,
  projectType: ProjectType,
  startDate: string,
  _dueDate: string,
  assigneeId: string | null,
  deterministicPrefix?: string
): Task[] {
  const defs = BLUEPRINTS[projectType] ?? BLUEPRINTS.Implement;
  const nowIso = new Date().toISOString();
  const idMap = new Map<string, string>();

  defs.forEach((def, idx) => {
    const id = deterministicPrefix
      ? `${deterministicPrefix}-${def.key}`
      : `tsk-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 5)}`;
    idMap.set(def.key, id);
  });

  return defs.map((def, idx) => {
    const start = addDaysIso(startDate, def.offsetStartDays);
    const span = def.durationDays <= 0 ? 0 : def.durationDays - 1;
    const due = addDaysIso(start, span);
    return {
      id: idMap.get(def.key)!,
      projectId,
      parentId: def.parentKey ? idMap.get(def.parentKey) ?? null : null,
      title: def.title,
      description: def.description,
      assigneeId,
      startDate: start,
      dueDate: due,
      durationDays: def.durationDays,
      progress: 0,
      isMilestone: Boolean(def.isMilestone || def.durationDays === 0),
      status: 'todo',
      priority: def.priority,
      predecessorIds: def.predecessorKeys
        .map((pk) => idMap.get(pk))
        .filter((x): x is string => Boolean(x)),
      attachments: [],
      archived: false,
      order: idx + 1,
      completedAt: null,
      updatedAt: nowIso,
    };
  });
}

export const STARTER_TEMPLATE_PROJECTS: Project[] = [
  {
    id: 'tpl-presales-starter',
    name: 'Presales Engagement Blueprint (Template)',
    description: 'Standard discovery, technical demo, quotation, and handover workflow for Presales projects.',
    projectType: 'Presales',
    status: 'Planning',
    priority: 'High',
    startDate: '2026-11-01',
    dueDate: '2026-11-15',
    ownerId: 'usr-admin',
    customerId: 'cust-1',
    vendorId: 'vend-1',
    productId: 'prod-1',
    pms: [],
    memberIds: ['usr-admin'],
    archived: false,
    isTemplate: true,
    visibleColumns: ['status', 'priority', 'assignee', 'startDate', 'dueDate'],
    createdAt: '2026-11-01T00:00:00.000Z',
  },
  {
    id: 'tpl-implement-starter',
    name: 'Implementation Rollout Blueprint (Template)',
    description: 'MS Project-ready WBS phases from initiation & environment setup through UAT sign-off and Go-Live.',
    projectType: 'Implement',
    status: 'Planning',
    priority: 'High',
    startDate: '2026-11-01',
    dueDate: '2026-11-25',
    ownerId: 'usr-admin',
    customerId: 'cust-1',
    vendorId: 'vend-1',
    productId: 'prod-1',
    pms: [],
    memberIds: ['usr-admin'],
    archived: false,
    isTemplate: true,
    visibleColumns: ['status', 'priority', 'assignee', 'startDate', 'dueDate', 'dependencies'],
    createdAt: '2026-11-01T00:00:00.000Z',
  },
  {
    id: 'tpl-support-starter',
    name: 'Customer Support Retainer Blueprint (Template)',
    description: 'Dedicated Support workspace focused on customer issue tracking, SLA channels, and quick case closure.',
    projectType: 'Support',
    status: 'Active',
    priority: 'Medium',
    startDate: '2026-11-01',
    dueDate: '2026-11-15',
    ownerId: 'usr-admin',
    customerId: 'cust-1',
    vendorId: 'vend-1',
    productId: 'prod-1',
    pms: [],
    memberIds: ['usr-admin'],
    archived: false,
    isTemplate: true,
    visibleColumns: ['status', 'priority', 'assignee', 'startDate', 'dueDate'],
    createdAt: '2026-11-01T00:00:00.000Z',
  },
];

export const STARTER_TEMPLATE_TASKS: Task[] = [
  ...buildStarterTasksForProject('tpl-presales-starter', 'Presales', '2026-11-01', '2026-11-15', 'usr-admin', 'tpltsk'),
  ...buildStarterTasksForProject('tpl-implement-starter', 'Implement', '2026-11-01', '2026-11-25', 'usr-admin', 'tpltsk'),
  ...buildStarterTasksForProject('tpl-support-starter', 'Support', '2026-11-01', '2026-11-15', 'usr-admin', 'tpltsk'),
];
