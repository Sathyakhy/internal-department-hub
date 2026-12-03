export type ModuleId =
  | 'dashboard'
  | 'onboarding'
  | 'projects'
  | 'learning'
  | 'tasks'
  | 'portfolio'
  | 'assets'
  | 'amc'
  | 'staff'
  | 'org-chart'
  | 'announcements'
  | 'profile'
  | 'admin'
  | 'positions'
  | 'project-config'
  | 'settings';

export type PermissionLevel = 'none' | 'view' | 'edit';

export type ModulePermissions = Record<ModuleId, PermissionLevel>;

export interface Role {
  id: string;
  name: string;
  description: string;
  isSystem?: boolean;
  permissions: ModulePermissions;
}

export interface Position {
  id: string;
  title: string;
  level: string;
  priorityLevel: number; // Higher = higher rank in org chart sibling sort
  description: string;
}

export type PositionHistoryChangeType = 'Initial Role' | 'Promotion' | 'Transfer' | 'Role Change';

export interface PositionHistoryEntry {
  id: string;
  positionId?: string;
  title: string;
  department: string;
  changeType: PositionHistoryChangeType;
  startDate: string; // YYYY-MM-DD
  endDate: string | null; // null when isCurrent is true
  isCurrent: boolean;
  notes?: string;
}

export interface User {
  id: string;
  fullName: string;
  email: string;
  password: string;
  avatarUrl: string;
  department: string;
  location: string;
  phone: string;
  bio: string;
  positionId: string;
  managerId: string | null;
  mentorId: string | null;
  startDate: string; // YYYY-MM-DD
  isActive: boolean;
  isNewJoiner: boolean;
  roleIds: string[];
  onboardingCompletedIds: string[];
  positionHistory?: PositionHistoryEntry[];
}

export interface VacantRole {
  id: string;
  title: string;
  managerId: string | null;
  department?: string;
  isVacant: true;
  createdAt: string;
}

export interface OnboardingChecklistItem {
  id: string;
  title: string;
  description: string;
  category: 'IT & Access' | 'HR & Compliance' | 'Team & Tooling' | 'Architecture';
  order: number;
}

export interface Announcement {
  id: string;
  title: string;
  body: string;
  category: 'General' | 'Policy' | 'Release' | 'Culture';
  pinned: boolean;
  active: boolean;
  authorId: string;
  createdAt: string;
}

export interface ExternalContact {
  id: string;
  name: string;
  role?: string;
  phone?: string;
  telegram?: string;
  email?: string;
  notes?: string;
}

export interface CustomerEntity {
  id: string;
  name: string;
  industry: string;
  contactEmail: string;
  contacts?: ExternalContact[];
}

export interface VendorEntity {
  id: string;
  name: string;
  specialty: string;
  contactEmail: string;
  contacts?: ExternalContact[];
}

export interface ProductEntity {
  id: string;
  name: string;
  vendorId: string;
  description: string;
}

export interface ProjectRoleItem {
  id: string;
  name: string;
  priorityLevel: number; // Higher = higher rank (auto-sorted like Positions)
  description: string;
}

export type AssetCategory = string;

export interface AssetCategoryItem {
  id: string;
  name: string;
  description: string;
}

export type AssetStatus =
  | 'Active'
  | 'In Stock'
  | 'Under Maintenance'
  | 'Retired'
  | 'Decommissioned';

export interface AssetItem {
  id: string;
  assetTag: string;
  name: string;
  category: AssetCategory;
  quantity: number;
  serialNumber: string;
  model: string;
  vendorId: string;
  productId: string;
  customerId: string;
  projectId: string;
  assignedUserId: string;
  location: string;
  purchaseDate: string;
  warrantyEndDate: string;
  cost: number | null;
  status: AssetStatus;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export type AmcStatus =
  | 'Active'
  | 'Expiring Soon'
  | 'Expired'
  | 'Pending Renewal'
  | 'Cancelled';

export type AmcCoverageLevel = '24x7' | '8x5 NBD' | 'Preventive + On-Call' | 'Software Support';

export interface AmcContract {
  id: string;
  contractNumber: string;
  title: string;
  customerId: string;
  vendorId: string;
  productId: string;
  projectId: string;
  assetIds: string[];
  picUserId: string;
  startDate: string;
  endDate: string;
  contractValue: number | null;
  slaTier: AmcCoverageLevel;
  status: AmcStatus;
  autoRenew: boolean;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export type ProjectPMCategory = 'Internal (eCam)' | 'Customer Contact' | 'Vendor Contact';

export interface ProjectPM {
  id: string;
  userId?: string;
  contactId?: string;
  name: string;
  email: string;
  phone?: string;
  telegram?: string;
  role?: string;
  roles?: string[];
  category: ProjectPMCategory;
}

export type ProjectType = 'Presales' | 'Implement' | 'Support';
export type SupportChannel = 'Telegram' | 'Email' | 'Phone' | 'On-site';
export type SupportLogStatus = 'Open' | 'In Progress' | 'Resolved' | 'Closed';
export type PresalesStage =
  | 'Discovery'
  | 'Demo Scheduled'
  | 'Proposal Sent'
  | 'Negotiation'
  | 'Won'
  | 'Lost';
export type ImplementLogStatus =
  | 'Planned'
  | 'In Progress'
  | 'UAT'
  | 'Go-Live'
  | 'Completed';

export interface ProjectLogEntry {
  id: string;
  projectId: string;
  projectType: ProjectType;
  picUserId?: string;
  picName?: string;
  remark: string;
  createdAt: string;
  updatedAt: string;
  // Support template fields
  issueDate?: string;
  description?: string;
  raisedByContactId?: string;
  raisedByName?: string;
  via?: SupportChannel;
  resolvedDate?: string;
  supportStatus?: SupportLogStatus;
  // Presales template fields
  logDate?: string;
  inquiry?: string;
  customerContactId?: string;
  customerContactName?: string;
  demoDate?: string;
  quotationRef?: string;
  presalesStage?: PresalesStage;
  // Implement template fields
  phase?: string;
  scope?: string;
  targetDate?: string;
  uatDate?: string;
  goLiveDate?: string;
  implementStatus?: ImplementLogStatus;
}

export type ProjectStatus = 'Planning' | 'Active' | 'On Hold' | 'Completed';
export type ProjectPriority = 'Low' | 'Medium' | 'High' | 'Critical';

export type TimelineColumnKey =
  | 'status'
  | 'priority'
  | 'assignee'
  | 'startDate'
  | 'dueDate'
  | 'dependencies'
  | 'attachments';

export interface Project {
  id: string;
  name: string;
  description: string;
  projectType?: ProjectType;
  status: ProjectStatus;
  priority: ProjectPriority;
  startDate: string;
  dueDate: string;
  ownerId: string;
  customerId: string;
  vendorId: string;
  productId: string;
  pms: ProjectPM[];
  memberIds: string[];
  archived: boolean;
  isTemplate: boolean;
  visibleColumns: TimelineColumnKey[];
  createdAt: string;
}

export type TaskStatus = 'todo' | 'in progress' | 'done' | 'blocked';
export type TaskPriority = 'Low' | 'Medium' | 'High' | 'Critical';

export interface TaskAttachment {
  id: string;
  name: string;
  size: string;
  type: string;
  url: string;
  uploadedAt: string;
}

export interface Task {
  id: string;
  projectId: string;
  parentId: string | null;
  title: string;
  description: string;
  assigneeId: string | null;
  startDate: string;
  dueDate: string;
  durationDays?: number;
  progress?: number; // 0 - 100
  isMilestone?: boolean;
  status: TaskStatus;
  priority: TaskPriority;
  predecessorIds: string[];
  attachments: TaskAttachment[];
  archived: boolean;
  order: number;
  completedAt?: string | null; // YYYY-MM-DD actual completion date
  updatedAt: string;
}

export interface ProjectUpdate {
  id: string;
  projectId: string;
  authorId: string;
  message: string;
  healthStatus: 'On Track' | 'At Risk' | 'Delayed';
  statusDate?: string; // YYYY-MM-DD meeting / status date
  createdAt: string; // Immutable logged timestamp
}

export interface ProjectFilterPreset {
  id: string;
  name: string;
  priority: ProjectPriority | 'all';
  pmQuery: string;
  overdueOnly: boolean;
  includeArchived: boolean;
}

export type LessonType = 'text' | 'video' | 'pdf' | 'image' | 'link';

export interface Lesson {
  id: string;
  title: string;
  type: LessonType;
  durationMinutes: number;
  content: string; // Markdown/text or URL or Data URL
  order: number;
}

export interface CourseModule {
  id: string;
  title: string;
  order: number;
  lessons: Lesson[];
}

export interface QuizQuestion {
  id: string;
  prompt: string;
  options: string[];
  correctIndex: number;
}

export interface Quiz {
  passingScore: number; // 0 - 100
  questions: QuizQuestion[];
}

export type CompletionRule = 'All Lessons' | 'Quiz Pass' | 'Both';

export interface Course {
  id: string;
  title: string;
  category: string;
  description: string;
  status: 'Draft' | 'Published';
  prerequisiteCourseIds: string[];
  completionRule: CompletionRule;
  autoAssignNewJoiners: boolean;
  assignedUserIds?: string[];
  assignedDepartments?: string[];
  certificateBgOverride: string;
  modules: CourseModule[];
  quiz: Quiz;
  createdAt: string;
}

export interface QuizAttempt {
  id: string;
  score: number;
  passed: boolean;
  answers: number[];
  submittedAt: string;
}

export interface Enrollment {
  id: string;
  userId: string;
  courseId: string;
  completedLessonIds: string[];
  quizAttempts: QuizAttempt[];
  passed: boolean;
  completedAt: string | null;
  enrolledAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorId: string;
  actorName: string;
  timestamp: string;
  action: 'CREATE' | 'UPDATE' | 'DELETE';
  module: ModuleId;
  table: string;
  recordId: string;
  summary: string;
  before: unknown;
  after: unknown;
}

export interface BrandingSettings {
  appName: string;
  tagline: string;
  heroText: string;
  logoUrl: string;
  defaultCertificateBg: string;
  theme: 'light' | 'dark';
}

export type ProductOwnershipRole = 'Primary' | 'Backup' | 'Implementation' | 'Support';
export type ProductHoldingStatus = 'Active' | 'Handed Over';

export interface ProductHolding {
  id: string;
  userId: string;
  productId: string;
  role: ProductOwnershipRole;
  status: ProductHoldingStatus;
  assignedDate: string; // YYYY-MM-DD
  notes: string;
  updatedAt: string;
}

export type AccomplishmentCategory =
  | 'Delivery'
  | 'System Ownership'
  | 'Process Improvement'
  | 'Mentorship'
  | 'Recognition';

export interface AnnualAccomplishment {
  id: string;
  userId: string;
  year: number;
  title: string;
  category: AccomplishmentCategory;
  projectId?: string | null;
  productId?: string | null;
  date: string; // YYYY-MM-DD
  impact: string;
  managerNotes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ToastMessage {
  id: string;
  title: string;
  type: 'success' | 'info' | 'warning' | 'error';
}

export interface AppState {
  branding: BrandingSettings;
  isAuthenticated: boolean;
  currentUserId: string;
  roles: Role[];
  positions: Position[];
  users: User[];
  vacantRoles: VacantRole[];
  onboardingItems: OnboardingChecklistItem[];
  announcements: Announcement[];
  customers: CustomerEntity[];
  vendors: VendorEntity[];
  products: ProductEntity[];
  projectRoles: ProjectRoleItem[];
  assetCategories: AssetCategoryItem[];
  assets: AssetItem[];
  amcContracts: AmcContract[];
  projects: Project[];
  tasks: Task[];
  projectUpdates: ProjectUpdate[];
  projectLogs: ProjectLogEntry[];
  filterPresets: ProjectFilterPreset[];
  courses: Course[];
  enrollments: Enrollment[];
  productHoldings: ProductHolding[];
  accomplishments: AnnualAccomplishment[];
  auditLogs: AuditLogEntry[];
}
