import { supabase } from '../integrations/supabase/client';
import type { Json } from '../integrations/supabase/types';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { addDaysIso } from '../data/projectTemplates';
import {
  DEFAULT_ASSET_CATEGORIES,
  DEFAULT_CERT_BG,
  DEFAULT_PROJECT_ROLES,
  LEGACY_DEFAULT_CERT_BG,
  SEED_STATE,
} from '../data/seedData';
import {
  AmcContract,
  AmcCoverageLevel,
  AmcStatus,
  Announcement,
  AnnualAccomplishment,
  AppState,
  AssetCategory,
  AssetCategoryItem,
  AssetItem,
  AssetStatus,
  AuditLogEntry,
  BrandingSettings,
  Course,
  CustomerEntity,
  Enrollment,
  ModuleId,
  OnboardingChecklistItem,
  PermissionLevel,
  Position,
  ProductEntity,
  ProductHolding,
  Project,
  ProjectFilterPreset,
  ProjectLogEntry,
  ProjectRoleItem,
  ProjectType,
  ProjectUpdate,
  QuizAttempt,
  Role,
  Task,
  TimelineColumnKey,
  ToastMessage,
  User,
  VacantRole,
  VendorEntity,
} from '../types';
import { getRowField, parseBooleanCell } from '../utils/excel';
import { optimizeDataUrlImage } from '../utils/imageUpload';
import { getStakeholderRoles } from '../utils/orgSort';
import { canEditModule, canViewModule, getEffectivePermission } from '../utils/rbac';
import { hasJoinedOverMonths } from '../utils/tenure';

export type CloudSyncStatus = 'connecting' | 'synced' | 'error' | 'offline';

const MAX_CLOUD_PAYLOAD_BYTES = 12_000_000;

const clone = <T,>(val: T): T => JSON.parse(JSON.stringify(val));

const uid = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

function isTransientNetworkMessage(msg: string): boolean {
  const lower = msg.toLowerCase();
  return (
    lower.includes('networkerror') ||
    lower.includes('failed to fetch') ||
    lower.includes('load failed') ||
    lower.includes('network request failed') ||
    lower.includes('aborterror') ||
    lower.includes('the operation was aborted') ||
    lower.includes('offline')
  );
}

function applyTenuredOnboardingToUser(user: User, onboardingItems: OnboardingChecklistItem[]): User {
  if (!hasJoinedOverMonths(user.startDate, 3)) return user;
  const requiredIds = onboardingItems.map((i) => i.id);
  const completedSet = new Set(user.onboardingCompletedIds);
  const missingAny = requiredIds.some((id) => !completedSet.has(id));
  if (!user.isNewJoiner && !missingAny) return user;
  return {
    ...user,
    isNewJoiner: false,
    onboardingCompletedIds: Array.from(new Set([...user.onboardingCompletedIds, ...requiredIds])),
  };
}

function applyTenuredOnboardingToUsers(users: User[], onboardingItems: OnboardingChecklistItem[]): User[] {
  return users.map((u) => applyTenuredOnboardingToUser(u, onboardingItems));
}

function buildHydratedState(prev: AppState, incoming: Partial<AppState>): AppState {
  const savedCertBg = incoming.branding?.defaultCertificateBg;
  const upgradedCertBg =
    !savedCertBg || savedCertBg === LEGACY_DEFAULT_CERT_BG ? DEFAULT_CERT_BG : savedCertBg;
  const baseSeed = clone(SEED_STATE);
  const nextOnboardingItems = incoming.onboardingItems ?? prev.onboardingItems ?? baseSeed.onboardingItems;
  const rawUsers = incoming.users && incoming.users.length > 0 ? incoming.users : prev.users;
  const nextUsers = applyTenuredOnboardingToUsers(rawUsers, nextOnboardingItems);
  const rawRoles = incoming.roles && incoming.roles.length > 0 ? incoming.roles : prev.roles;
  const nextRoles = rawRoles.map((r) => ({
    ...r,
    permissions: {
      ...r.permissions,
      portfolio: r.permissions?.portfolio ?? 'edit',
      assets: r.permissions?.assets ?? (r.id === 'role-admin' || r.id === 'role-pm' ? 'edit' : 'view'),
      amc: r.permissions?.amc ?? (r.id === 'role-admin' || r.id === 'role-pm' ? 'edit' : 'view'),
    },
  }));
  const validCurrentUserId = nextUsers.some((u) => u.id === prev.currentUserId)
    ? prev.currentUserId
    : nextUsers[0]?.id ?? prev.currentUserId;

  const nextCustomers = (incoming.customers ?? prev.customers ?? baseSeed.customers).map((c) => ({
    ...c,
    contactEmail: c.contactEmail ?? '',
    contacts: c.contacts ?? [],
  }));
  const nextVendors = (incoming.vendors ?? prev.vendors ?? baseSeed.vendors).map((v) => ({
    ...v,
    contactEmail: v.contactEmail ?? '',
    contacts: v.contacts ?? [],
  }));
  const rawProjects = incoming.projects ?? prev.projects ?? baseSeed.projects;
  const removedTemplateProjectIds = new Set(
    rawProjects.filter((p) => p.isTemplate).map((p) => p.id)
  );
  const nextProjects: Project[] = rawProjects
    .filter((p) => !p.isTemplate)
    .map((p) => ({
      ...p,
      projectType: p.projectType ?? ('Implement' as ProjectType),
    }));
  const validVendorIds = new Set(nextVendors.map((v) => v.id));
  const rawProducts = incoming.products ?? prev.products ?? baseSeed.products;
  const nextProducts: ProductEntity[] = rawProducts.map((p) => {
    const raw = p as ProductEntity & { code?: string };
    const existingVendor = raw.vendorId && validVendorIds.has(raw.vendorId) ? raw.vendorId : '';
    const inferredVendorFromProject =
      nextProjects.find((proj) => proj.productId === raw.id && validVendorIds.has(proj.vendorId))?.vendorId ?? '';
    return {
      id: raw.id,
      name: raw.name,
      vendorId: existingVendor || inferredVendorFromProject || nextVendors[0]?.id || '',
      description: raw.description ?? '',
    };
  });
  const nextTasks = (incoming.tasks ?? prev.tasks ?? baseSeed.tasks).filter(
    (t) => !removedTemplateProjectIds.has(t.projectId)
  );

  const nextProjectUpdates = (incoming.projectUpdates ?? prev.projectUpdates ?? baseSeed.projectUpdates).map(
    (u) => ({
      ...u,
      statusDate: u.statusDate ?? u.createdAt.slice(0, 10),
    })
  );

  const nextProjectRoles =
    incoming.projectRoles && incoming.projectRoles.length > 0
      ? incoming.projectRoles
      : prev.projectRoles && prev.projectRoles.length > 0
      ? prev.projectRoles
      : clone(DEFAULT_PROJECT_ROLES);

  const nextAssetCategories =
    incoming.assetCategories && incoming.assetCategories.length > 0
      ? incoming.assetCategories
      : prev.assetCategories && prev.assetCategories.length > 0
      ? prev.assetCategories
      : clone(DEFAULT_ASSET_CATEGORIES);

  const nextAssets = (incoming.assets ?? prev.assets ?? []).map((a) => ({
    ...a,
    quantity:
      typeof a.quantity === 'number' && Number.isFinite(a.quantity) && a.quantity >= 1
        ? Math.round(a.quantity)
        : 1,
  }));

  return {
    ...baseSeed,
    ...prev,
    ...incoming,
    branding: {
      ...SEED_STATE.branding,
      ...prev.branding,
      ...(incoming.branding ?? {}),
      defaultCertificateBg: upgradedCertBg,
    },
    roles: nextRoles,
    onboardingItems: nextOnboardingItems,
    users: nextUsers,
    vacantRoles: incoming.vacantRoles ?? prev.vacantRoles ?? baseSeed.vacantRoles ?? [],
    customers: nextCustomers,
    vendors: nextVendors,
    products: nextProducts,
    projectRoles: nextProjectRoles,
    assetCategories: nextAssetCategories,
    assets: nextAssets,
    amcContracts: incoming.amcContracts ?? prev.amcContracts ?? [],
    projects: nextProjects,
    tasks: nextTasks,
    projectUpdates: nextProjectUpdates,
    projectLogs: incoming.projectLogs ?? prev.projectLogs ?? [],
    productHoldings: incoming.productHoldings ?? prev.productHoldings ?? [],
    accomplishments: incoming.accomplishments ?? prev.accomplishments ?? [],
    isAuthenticated: prev.isAuthenticated,
    currentUserId: validCurrentUserId,
  };
}

function scrubAuditValue(val: unknown): unknown {
  if (!val) return null;
  try {
    const str = JSON.stringify(val, (_k, v) =>
      typeof v === 'string' && v.startsWith('data:') && v.length > 200 ? '[MEDIA_OMITTED]' : v
    );
    if (str.length > 400) return '[SUMMARY_ONLY]';
    return JSON.parse(str);
  } catch {
    return null;
  }
}

function serializeForCloud(s: AppState): Json {
  const { isAuthenticated: _ignoredAuth, currentUserId: _ignoredUser, auditLogs, ...rest } = s;
  const trimmedAudits = (auditLogs ?? []).slice(0, 8).map((log) => ({
    ...log,
    before: scrubAuditValue(log.before),
    after: scrubAuditValue(log.after),
  }));
  return {
    ...rest,
    auditLogs: trimmedAudits,
  } as unknown as Json;
}

function findLargestInlineAssets(snapshot: AppState): string[] {
  const hits: { label: string; bytes: number }[] = [];
  for (const c of snapshot.courses) {
    for (const m of c.modules) {
      for (const l of m.lessons) {
        if (l.content?.startsWith('data:') && l.content.length >= 250_000) {
          hits.push({
            label: `${l.title} (${(l.content.length / 1024 / 1024).toFixed(1)} MB)`,
            bytes: l.content.length,
          });
        }
      }
    }
  }
  for (const t of snapshot.tasks) {
    for (const a of t.attachments) {
      if (a.url?.startsWith('data:') && a.url.length >= 250_000) {
        hits.push({
          label: `${a.name} (${(a.url.length / 1024 / 1024).toFixed(1)} MB)`,
          bytes: a.url.length,
        });
      }
    }
  }
  return hits
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 3)
    .map((h) => h.label);
}

const IDB_NAME = 'department_os_cache';
const IDB_STORE = 'snapshots';
const IDB_PENDING_KEY = 'pending_main';

function openBackupDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function savePendingBackup(data: Partial<AppState>, savedAt: string): Promise<void> {
  const db = await openBackupDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put({ data, savedAt }, IDB_PENDING_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

async function loadPendingBackup(): Promise<{ data: Partial<AppState>; savedAt: string } | null> {
  const db = await openBackupDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_PENDING_KEY);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as { data: Partial<AppState>; savedAt: string } | undefined) ?? null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

async function clearPendingBackup(): Promise<void> {
  const db = await openBackupDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(IDB_PENDING_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

const OFFLOAD_THRESHOLD_BYTES = 120_000;

function dataUrlToUploadBlob(dataUrl: string): { blob: Blob; ext: string; mime: string } | null {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1 || !dataUrl.startsWith('data:')) return null;
  const header = dataUrl.slice(5, commaIdx);
  const payload = dataUrl.slice(commaIdx + 1);
  const mime = header.split(';')[0] || 'application/octet-stream';
  const isBase64 = header.includes(';base64');
  const extMap: Record<string, string> = {
    'application/pdf': 'pdf',
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'video/mp4': 'mp4',
    'video/webm': 'webm',
  };
  const ext = extMap[mime] ?? 'bin';
  try {
    if (isBase64) {
      const binary = atob(payload);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return { blob: new Blob([bytes], { type: mime }), ext, mime };
    }
    return { blob: new Blob([decodeURIComponent(payload)], { type: mime }), ext, mime };
  } catch {
    return null;
  }
}

const SESSION_KEY = 'department_os_session_user';
function readSessionUserId(): string | null {
  try { return localStorage.getItem(SESSION_KEY); } catch { return null; }
}
function writeSessionUserId(id: string | null) {
  try { id ? localStorage.setItem(SESSION_KEY, id) : localStorage.removeItem(SESSION_KEY); } catch { /* ignore */ }
}
function restoreSession(s: AppState): AppState {
  const id = readSessionUserId();
  const u = id ? s.users.find((x) => x.id === id && x.isActive) : undefined;
  return u ? { ...s, isAuthenticated: true, currentUserId: u.id } : s;
}

function loadInitialState(): AppState {
  const seeded = clone(SEED_STATE);
  return {
    ...seeded,
    users: applyTenuredOnboardingToUsers(seeded.users, seeded.onboardingItems),
  };
}

interface AppContextValue {
  state: AppState;
  currentUser: User;
  toasts: ToastMessage[];
  dismissToast: (id: string) => void;
  notify: (title: string, type?: ToastMessage['type']) => void;
  isCloudHydrating: boolean;
  cloudStatus: CloudSyncStatus;
  lastCloudSyncAt: string | null;
  pushLocalToCloud: () => Promise<boolean>;
  pullCloudToLocal: () => Promise<boolean>;
  getPerm: (moduleId: ModuleId) => PermissionLevel;
  canView: (moduleId: ModuleId) => boolean;
  canEdit: (moduleId: ModuleId) => boolean;

  // Auth
  login: (email: string, password: string) => boolean;
  logout: () => void;

  // Branding & Theme
  updateBranding: (patch: Partial<BrandingSettings>) => void;
  toggleTheme: () => void;
  resetDemoData: () => void;

  // Roles (RBAC)
  createRole: (role: Omit<Role, 'id'>) => void;
  updateRole: (id: string, patch: Partial<Role>) => void;
  deleteRole: (id: string) => void;

  // Positions
  createPosition: (pos: Omit<Position, 'id'>) => void;
  updatePosition: (id: string, patch: Partial<Position>) => void;
  deletePosition: (id: string) => void;

  // Staff & Profile
  createStaff: (user: Omit<User, 'id' | 'onboardingCompletedIds'>) => void;
  updateStaff: (id: string, patch: Partial<User>) => void;
  deleteStaff: (id: string) => void;
  updateOwnProfile: (patch: Partial<Pick<User, 'fullName' | 'avatarUrl' | 'location' | 'phone' | 'bio' | 'password'>>) => void;
  createVacantRole: (role: Omit<VacantRole, 'id' | 'isVacant' | 'createdAt'>) => VacantRole;
  deleteVacantRole: (id: string) => void;
  assignStaffToVacantRole: (userId: string, vacantRoleId: string) => void;
  restoreOrgUndoSnapshot: (snapshot: {
    managerLinks: Record<string, string | null>;
    vacantRoles: VacantRole[];
    label?: string;
  }) => void;

  // Onboarding
  toggleOnboardingItem: (userId: string, itemId: string) => void;
  createOnboardingItem: (item: Omit<OnboardingChecklistItem, 'id'>) => void;
  deleteOnboardingItem: (id: string) => void;

  // Announcements
  createAnnouncement: (ann: Omit<Announcement, 'id' | 'createdAt' | 'authorId'>) => void;
  updateAnnouncement: (id: string, patch: Partial<Announcement>) => void;
  deleteAnnouncement: (id: string) => void;

  // Project Config (Customers, Vendors, Products, Project Roles)
  createCustomer: (item: Omit<CustomerEntity, 'id'>) => void;
  updateCustomer: (id: string, patch: Partial<CustomerEntity>) => void;
  deleteCustomer: (id: string) => void;
  createVendor: (item: Omit<VendorEntity, 'id'>) => void;
  updateVendor: (id: string, patch: Partial<VendorEntity>) => void;
  deleteVendor: (id: string) => void;
  createProduct: (item: Omit<ProductEntity, 'id'>) => void;
  updateProduct: (id: string, patch: Partial<ProductEntity>) => void;
  deleteProduct: (id: string) => void;
  createProjectRole: (item: Omit<ProjectRoleItem, 'id'>) => void;
  updateProjectRole: (id: string, patch: Partial<ProjectRoleItem>) => void;
  deleteProjectRole: (id: string) => void;
  createAssetCategory: (item: Omit<AssetCategoryItem, 'id'>) => AssetCategoryItem;
  updateAssetCategory: (id: string, patch: Partial<AssetCategoryItem>) => void;
  deleteAssetCategory: (id: string) => void;

  // Asset Inventory & AMC List
  createAsset: (item: Omit<AssetItem, 'id' | 'createdAt' | 'updatedAt'>) => AssetItem;
  updateAsset: (id: string, patch: Partial<AssetItem>) => void;
  deleteAsset: (id: string) => void;
  createAmcContract: (item: Omit<AmcContract, 'id' | 'createdAt' | 'updatedAt'>) => AmcContract;
  updateAmcContract: (id: string, patch: Partial<AmcContract>) => void;
  deleteAmcContract: (id: string) => void;
  renewAmcContract: (id: string) => void;

  // Projects & Tasks
  createProject: (proj: Omit<Project, 'id' | 'createdAt'>) => Project;
  updateProject: (id: string, patch: Partial<Project>) => void;
  deleteProject: (id: string) => void;
  duplicateProject: (
    sourceProjectId: string,
    options: {
      name: string;
      startDate: string;
      dueDate: string;
      status: Project['status'];
    }
  ) => Project | null;
  postProjectUpdate: (
    projectId: string,
    message: string,
    healthStatus: ProjectUpdate['healthStatus'],
    statusDate?: string
  ) => void;
  createProjectLog: (entry: Omit<ProjectLogEntry, 'id' | 'createdAt' | 'updatedAt'>) => ProjectLogEntry;
  updateProjectLog: (id: string, patch: Partial<ProjectLogEntry>) => void;
  deleteProjectLog: (id: string) => void;
  saveFilterPreset: (preset: Omit<ProjectFilterPreset, 'id'>) => void;
  deleteFilterPreset: (id: string) => void;
  updateProjectVisibleColumns: (projectId: string, columns: TimelineColumnKey[]) => void;

  createTask: (task: Omit<Task, 'id' | 'updatedAt'>) => Task;
  updateTask: (id: string, patch: Partial<Task>) => void;
  deleteTask: (id: string) => void;
  duplicateTask: (id: string) => void;
  bulkUpdateTasks: (taskIds: string[], patch: Partial<Pick<Task, 'status' | 'assigneeId' | 'archived'>>) => void;

  // LMS Courses & Enrollments
  createCourse: (course: Omit<Course, 'id' | 'createdAt'>) => Course;
  updateCourse: (id: string, patch: Partial<Course>) => void;
  deleteCourse: (id: string) => void;
  enrollInCourse: (userId: string, courseId: string) => void;
  toggleLessonCompletion: (userId: string, courseId: string, lessonId: string) => void;
  submitQuizAttempt: (userId: string, courseId: string, answers: number[]) => QuizAttempt;

  // My Portfolio (Product Holdings & Annual Accomplishments)
  createProductHolding: (holding: Omit<ProductHolding, 'id' | 'updatedAt'>) => ProductHolding;
  createProductHoldingsBatch: (
    holdings: Omit<ProductHolding, 'id' | 'updatedAt'>[],
    categoryLabel?: string
  ) => ProductHolding[];
  updateProductHolding: (id: string, patch: Partial<ProductHolding>) => void;
  deleteProductHolding: (id: string) => void;
  createAccomplishment: (acc: Omit<AnnualAccomplishment, 'id' | 'createdAt' | 'updatedAt'>) => AnnualAccomplishment;
  updateAccomplishment: (id: string, patch: Partial<AnnualAccomplishment>) => void;
  deleteAccomplishment: (id: string) => void;

  // Bulk Excel Imports
  importPositions: (rows: Record<string, string>[]) => void;
  importStaff: (rows: Record<string, string>[]) => void;
  importConfigEntities: (
    kind: 'customers' | 'vendors' | 'products' | 'project-roles' | 'asset-categories',
    rows: Record<string, string>[]
  ) => void;
  importAssets: (rows: Record<string, string>[]) => void;
  importAmcContracts: (rows: Record<string, string>[]) => void;
  importProjects: (rows: Record<string, string>[]) => void;
  importTasks: (projectId: string, rows: Record<string, string>[]) => void;
  importOnboardingItems: (rows: Record<string, string>[]) => void;
  importAnnouncements: (rows: Record<string, string>[]) => void;
}

const AppStoreContext = createContext<AppContextValue | null>(null);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<AppState>(loadInitialState);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const notify = useCallback((title: string, type: ToastMessage['type'] = 'success') => {
    const id = uid('toast');
    setToasts((prev) => [...prev, { id, title, type }]);
    const durationMs =
      type === 'error'
        ? 9000
        : type === 'warning'
        ? 7000
        : title.length > 75
        ? 6000
        : 4000;
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, durationMs);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const [isCloudHydrating, setIsCloudHydrating] = useState<boolean>(() => Boolean(supabase));
  const [cloudStatus, setCloudStatus] = useState<CloudSyncStatus>(() =>
    supabase ? 'connecting' : 'offline'
  );
  const [lastCloudSyncAt, setLastCloudSyncAt] = useState<string | null>(null);

  const stateRef = useRef(state);
  stateRef.current = state;

  const cloudReady = useRef(false);
  const rowExistsInCloudRef = useRef(false);
  const pendingSave = useRef(false);
  const isSavingRef = useRef(false);
  const queuedSaveRef = useRef(false);
  const lastSavedPayloadRef = useRef<string | null>(null);
  const remoteUpdatedAt = useRef<string | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryCountRef = useRef(0);
  const failedOffloadKeysRef = useRef<Set<string>>(new Set());
  const storageBucketMissingRef = useRef(false);
  const checkedImageSignaturesRef = useRef<Set<string>>(new Set());
  const lastRefreshCheckAtRef = useRef(0);
  const isUnloadingRef = useRef(false);

  const offloadOversizedInlineAssets = useCallback(async (snapshot: AppState): Promise<AppState> => {
    const client = supabase;

    const uploadDataUrl = async (dataUrl: string, keyPrefix: string): Promise<string> => {
      if (
        !client ||
        storageBucketMissingRef.current ||
        !dataUrl ||
        !dataUrl.startsWith('data:') ||
        dataUrl.length < OFFLOAD_THRESHOLD_BYTES
      ) {
        return dataUrl;
      }
      const sig = `${dataUrl.length}:${dataUrl.slice(0, 64)}`;
      if (failedOffloadKeysRef.current.has(sig)) return dataUrl;

      const parsed = dataUrlToUploadBlob(dataUrl);
      if (!parsed) return dataUrl;
      const path = `auto-assets/${keyPrefix}-${Date.now().toString(36)}.${parsed.ext}`;
      try {
        const { error } = await client.storage.from('lms-media').upload(path, parsed.blob, {
          contentType: parsed.mime,
          upsert: true,
        });
        if (error) {
          const msg = (error.message ?? '').toLowerCase();
          if (msg.includes('bucket') || msg.includes('not found')) {
            storageBucketMissingRef.current = true;
          }
          failedOffloadKeysRef.current.add(sig);
          return dataUrl;
        }
        const { data } = client.storage.from('lms-media').getPublicUrl(path);
        return data?.publicUrl || dataUrl;
      } catch {
        failedOffloadKeysRef.current.add(sig);
        return dataUrl;
      }
    };

    const compactImageIfNeeded = async (
      dataUrl: string,
      thresholdBytes: number,
      options: {
        maxWidth: number;
        maxHeight: number;
        quality: number;
        preserveTransparency?: boolean;
        outputMime?: 'image/jpeg' | 'image/webp' | 'image/png';
      }
    ): Promise<string> => {
      if (
        !dataUrl ||
        !dataUrl.startsWith('data:image/') ||
        dataUrl.startsWith('data:image/svg+xml') ||
        dataUrl.length < thresholdBytes
      ) {
        return dataUrl;
      }
      const sig = `img:${options.maxWidth}:${dataUrl.length}:${dataUrl.slice(0, 48)}`;
      if (checkedImageSignaturesRef.current.has(sig)) return dataUrl;
      checkedImageSignaturesRef.current.add(sig);
      const optimized = await optimizeDataUrlImage(dataUrl, options);
      if (optimized.length < dataUrl.length) {
        checkedImageSignaturesRef.current.add(
          `img:${options.maxWidth}:${optimized.length}:${optimized.slice(0, 48)}`
        );
        return optimized;
      }
      return dataUrl;
    };

    let changed = false;
    const nextBranding = { ...snapshot.branding };
    if (nextBranding.logoUrl?.startsWith('data:')) {
      let nextLogo = await uploadDataUrl(nextBranding.logoUrl, 'logo');
      nextLogo = await compactImageIfNeeded(nextLogo, 35_000, {
        maxWidth: 360,
        maxHeight: 360,
        quality: 0.84,
        preserveTransparency: true,
      });
      if (nextLogo !== nextBranding.logoUrl) {
        nextBranding.logoUrl = nextLogo;
        changed = true;
      }
    }
    if (
      nextBranding.defaultCertificateBg?.startsWith('data:') &&
      nextBranding.defaultCertificateBg.length >= OFFLOAD_THRESHOLD_BYTES
    ) {
      let nextCert = await uploadDataUrl(nextBranding.defaultCertificateBg, 'cert-bg');
      nextCert = await compactImageIfNeeded(nextCert, OFFLOAD_THRESHOLD_BYTES, {
        maxWidth: 1400,
        maxHeight: 1000,
        quality: 0.8,
      });
      if (nextCert !== nextBranding.defaultCertificateBg) {
        nextBranding.defaultCertificateBg = nextCert;
        changed = true;
      }
    }

    const nextUsers = await Promise.all(
      snapshot.users.map(async (u) => {
        if (!u.avatarUrl?.startsWith('data:')) return u;
        let nextAvatar = await uploadDataUrl(u.avatarUrl, `avatar-${u.id}`);
        nextAvatar = await compactImageIfNeeded(nextAvatar, 280_000, {
          maxWidth: 1600,
          maxHeight: 1600,
          quality: 0.92,
          outputMime: 'image/webp',
        });
        if (nextAvatar !== u.avatarUrl) {
          changed = true;
          return { ...u, avatarUrl: nextAvatar };
        }
        return u;
      })
    );

    const nextCourses = await Promise.all(
      snapshot.courses.map(async (c) => {
        let courseChanged = false;
        let certOverride = c.certificateBgOverride;
        if (certOverride?.startsWith('data:') && certOverride.length >= OFFLOAD_THRESHOLD_BYTES) {
          let nextOverride = await uploadDataUrl(certOverride, `crs-cert-${c.id}`);
          nextOverride = await compactImageIfNeeded(nextOverride, OFFLOAD_THRESHOLD_BYTES, {
            maxWidth: 1400,
            maxHeight: 1000,
            quality: 0.8,
          });
          if (nextOverride !== certOverride) {
            certOverride = nextOverride;
            courseChanged = true;
            changed = true;
          }
        }
        const nextModules = await Promise.all(
          c.modules.map(async (m) => {
            let modChanged = false;
            const nextLessons = await Promise.all(
              m.lessons.map(async (l) => {
                if (!l.content?.startsWith('data:')) return l;
                let nextContent = await uploadDataUrl(l.content, `lesson-${l.id}`);
                nextContent = await compactImageIfNeeded(nextContent, 100_000, {
                  maxWidth: 1280,
                  maxHeight: 1280,
                  quality: 0.78,
                  preserveTransparency: true,
                });
                if (nextContent !== l.content) {
                  modChanged = true;
                  courseChanged = true;
                  changed = true;
                  return { ...l, content: nextContent };
                }
                return l;
              })
            );
            return modChanged ? { ...m, lessons: nextLessons } : m;
          })
        );
        return courseChanged ? { ...c, certificateBgOverride: certOverride, modules: nextModules } : c;
      })
    );

    const nextTasks = await Promise.all(
      snapshot.tasks.map(async (t) => {
        if (!t.attachments.some((a) => a.url?.startsWith('data:') && a.url.length >= 100_000)) {
          return t;
        }
        let taskChanged = false;
        const nextAttachments = await Promise.all(
          t.attachments.map(async (att) => {
            if (!att.url?.startsWith('data:')) return att;
            let nextUrl = await uploadDataUrl(att.url, `att-${att.id}`);
            nextUrl = await compactImageIfNeeded(nextUrl, 100_000, {
              maxWidth: 1280,
              maxHeight: 1280,
              quality: 0.78,
              preserveTransparency: true,
            });
            if (nextUrl !== att.url) {
              taskChanged = true;
              changed = true;
              return { ...att, url: nextUrl };
            }
            return att;
          })
        );
        return taskChanged ? { ...t, attachments: nextAttachments } : t;
      })
    );

    if (!changed) return snapshot;
    const slimmed: AppState = {
      ...snapshot,
      branding: nextBranding,
      users: nextUsers,
      courses: nextCourses,
      tasks: nextTasks,
    };
    setState((prev) => ({
      ...prev,
      branding: nextBranding,
      users: nextUsers,
      courses: nextCourses,
      tasks: nextTasks,
    }));
    return slimmed;
  }, []);

  const persistWorkspaceSnapshot = useCallback(
    async (
      snapshot: AppState,
      options?: { force?: boolean; silentError?: boolean; isRetry?: boolean }
    ): Promise<boolean> => {
      const client = supabase;
      if (!client) return false;

      if (isUnloadingRef.current) {
        void savePendingBackup(snapshot, new Date().toISOString());
        return false;
      }

      if (isSavingRef.current) {
        queuedSaveRef.current = true;
        return false;
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        void savePendingBackup(snapshot, new Date().toISOString());
        setCloudStatus('offline');
        return false;
      }

      isSavingRef.current = true;
      queuedSaveRef.current = false;

      try {
        const preparedSnapshot = await offloadOversizedInlineAssets(snapshot);
        const payload = serializeForCloud(preparedSnapshot);
        const payloadJson = JSON.stringify(payload);

        if (!options?.force && payloadJson === lastSavedPayloadRef.current) {
          pendingSave.current = false;
          retryCountRef.current = 0;
          return true;
        }

        if (payloadJson.length > MAX_CLOUD_PAYLOAD_BYTES) {
          pendingSave.current = false;
          setCloudStatus('error');
          if (!options?.silentError) {
            notify(
              `Save failed: workspace data size (${(payloadJson.length / 1024 / 1024).toFixed(1)} MB) exceeds the ${(MAX_CLOUD_PAYLOAD_BYTES / 1024 / 1024).toFixed(1)} MB cloud database limit. Remove large embedded files or replace them with external URLs.`,
              'error'
            );
          }
          return false;
        }

        const nowIso = new Date().toISOString();
        let writeError: { code?: string; message?: string } | null = null;

        if (rowExistsInCloudRef.current) {
          const { error } = await client
            .from('workspace_state')
            .update({ data: payload, updated_at: nowIso })
            .eq('id', 'main');
          writeError = error;
        } else {
          const { error } = await client
            .from('workspace_state')
            .upsert({ id: 'main', data: payload, updated_at: nowIso });
          writeError = error;
          if (!error) rowExistsInCloudRef.current = true;
        }

        if (writeError) {
          const msg = writeError.message ?? '';
          const isTimeout = writeError.code === '57014' || msg.toLowerCase().includes('timeout');
          const isNetworkErr = isTransientNetworkMessage(msg);
          const attempt = retryCountRef.current;

          // Preserve latest changes locally in IndexedDB so edits are never lost
          void savePendingBackup(preparedSnapshot, nowIso);

          // Ignore fetch aborts triggered when the browser reloads or closes the page
          if (isUnloadingRef.current) {
            return false;
          }

          if (attempt < 3) {
            console.warn(`Cloud save retry ${attempt + 1}/3`, writeError);
            setCloudStatus('connecting');
            const delayMs = attempt === 0 ? 2500 : attempt === 1 ? 6000 : 12000;
            retryCountRef.current = attempt + 1;
            if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
            retryTimerRef.current = setTimeout(() => {
              retryTimerRef.current = null;
              void persistWorkspaceSnapshot(stateRef.current, { isRetry: true });
            }, delayMs);

            if (!options?.silentError && !options?.isRetry) {
              const sizeMb = (payloadJson.length / 1024 / 1024).toFixed(2);
              notify(
                isTimeout
                  ? `Database save timed out (${sizeMb} MB payload). Changes kept locally and retrying in ${Math.round(delayMs / 1000)}s...`
                  : isNetworkErr
                  ? `Network connection interrupted while saving. Changes kept locally and retrying in ${Math.round(delayMs / 1000)}s...`
                  : `Failed to save changes to database${msg ? ` (${msg})` : ''}. Retrying...`,
                'warning'
              );
            }
          } else {
            const oversized = findLargestInlineAssets(preparedSnapshot);
            if (isTimeout || isNetworkErr) {
              console.warn(
                isTimeout && oversized.length > 0
                  ? 'Cloud save timed out due to oversized embedded files:'
                  : 'Cloud save deferred due to transient network/timeout issue (saved locally in IndexedDB):',
                oversized.length > 0 ? oversized : msg,
                writeError
              );
              setCloudStatus(
                typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'connecting'
              );
              // Keep retrying softly in the background every 30s until network recovers
              if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
              retryTimerRef.current = setTimeout(() => {
                retryTimerRef.current = null;
                if (pendingSave.current && !isUnloadingRef.current) {
                  void persistWorkspaceSnapshot(stateRef.current, { isRetry: true, silentError: true });
                }
              }, 30000);
            } else {
              console.error('Cloud save failed', writeError);
              setCloudStatus('error');
            }

            if (!options?.silentError) {
              const sizeMb = (payloadJson.length / 1024 / 1024).toFixed(2);
              const assetHint =
                oversized.length > 0
                  ? ` Largest embedded files: ${oversized.join(', ')}.`
                  : '';
              notify(
                isTimeout
                  ? `Changes saved locally, but cloud sync timed out (${sizeMb} MB payload).${assetHint} Replace large inline PDFs with external links (or create the Supabase "lms-media" storage bucket).`
                  : isNetworkErr
                  ? 'Changes saved locally. Waiting for network connection to sync with cloud...'
                  : `Failed to save changes to database${msg ? ` (${msg})` : ''}.`,
                isTimeout || isNetworkErr ? 'warning' : 'error'
              );
            }
          }
          return false;
        }

        const wasRetrying = retryCountRef.current > 0;
        retryCountRef.current = 0;
        if (retryTimerRef.current) {
          clearTimeout(retryTimerRef.current);
          retryTimerRef.current = null;
        }
        lastSavedPayloadRef.current = payloadJson;
        pendingSave.current = false;
        remoteUpdatedAt.current = nowIso;
        setLastCloudSyncAt(nowIso);
        setCloudStatus('synced');
        void clearPendingBackup();
        if (wasRetrying) {
          notify('Connection recovered — changes saved to database', 'success');
        }
        return true;
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err ?? '');
        const isNetworkErr = err instanceof TypeError || isTransientNetworkMessage(errMsg);
        void savePendingBackup(snapshot, new Date().toISOString());

        if (isUnloadingRef.current) {
          return false;
        }

        if (isNetworkErr) {
          console.warn('Transient network error during cloud save (kept locally):', err);
          setCloudStatus(
            typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'connecting'
          );
          if (!retryTimerRef.current) {
            retryTimerRef.current = setTimeout(() => {
              retryTimerRef.current = null;
              if (pendingSave.current && !isUnloadingRef.current) {
                void persistWorkspaceSnapshot(stateRef.current, { isRetry: true, silentError: true });
              }
            }, 6000);
          }
          if (!options?.silentError && !options?.isRetry) {
            notify('Network connection interrupted. Changes saved locally and retrying...', 'warning');
          }
        } else {
          console.error('Unexpected cloud save error', err);
          setCloudStatus('error');
          if (!options?.silentError && !options?.isRetry) {
            const detail = errMsg ? ` (${errMsg})` : '';
            notify(`Error while saving changes to database${detail}.`, 'error');
          }
        }
        return false;
      } finally {
        isSavingRef.current = false;
        if (queuedSaveRef.current && !isUnloadingRef.current) {
          queuedSaveRef.current = false;
          setTimeout(() => {
            void persistWorkspaceSnapshot(stateRef.current, { silentError: true });
          }, 150);
        }
      }
    },
    [notify, offloadOversizedInlineAssets]
  );

  // Hydrate exclusively from Supabase workspace_state ('main') on initial load
  useEffect(() => {
    const client = supabase;
    if (!client) {
      setCloudStatus('offline');
      setIsCloudHydrating(false);
      return;
    }

    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const hydrate = async (attempt: number) => {
      try {
        const { data, error } = await client
          .from('workspace_state')
          .select('data, updated_at')
          .eq('id', 'main')
          .maybeSingle();

        if (cancelled) return;

        if (error) {
          const isNetErr = isTransientNetworkMessage(error.message ?? '');
          if (isNetErr) {
            console.warn('Transient cloud load failure, retrying...', error);
          } else {
            console.error('Cloud load failed', error);
          }
          setCloudStatus(isNetErr ? 'connecting' : 'error');
          setIsCloudHydrating(false);
          if (attempt <= 3) {
            if (attempt === 1) {
              notify(
                `Could not reach database on startup${error.message ? ` (${error.message})` : ''}. Retrying...`,
                isNetErr ? 'warning' : 'error'
              );
            }
            retryTimer = setTimeout(() => {
              if (!cancelled && !cloudReady.current) {
                void hydrate(attempt + 1);
              }
            }, attempt * 2500);
          } else if (isNetErr) {
            setCloudStatus('error');
          }
          return;
        }

        if (!data || !data.data || Object.keys(data.data as Record<string, unknown>).length === 0) {
          rowExistsInCloudRef.current = Boolean(data);
          const seeded = restoreSession(clone(SEED_STATE));
          setState(seeded);
          const ok = await persistWorkspaceSnapshot(seeded, { force: true });
          if (cancelled) return;
          if (ok) {
            cloudReady.current = true;
          }
          setIsCloudHydrating(false);
          return;
        }

        rowExistsInCloudRef.current = true;
        const remoteData = data.data as Partial<AppState>;
        const pendingLocal = await loadPendingBackup();
        const remoteTs = data.updated_at ? new Date(data.updated_at).getTime() : 0;
        const localTs = pendingLocal?.savedAt ? new Date(pendingLocal.savedAt).getTime() : 0;
        const useLocalBackup = Boolean(pendingLocal?.data && localTs > remoteTs);

        const hydrated = restoreSession(
          buildHydratedState(stateRef.current, useLocalBackup ? pendingLocal!.data : remoteData)
        );
        lastSavedPayloadRef.current = JSON.stringify(
          serializeForCloud(
            useLocalBackup ? buildHydratedState(stateRef.current, remoteData) : hydrated
          )
        );
        remoteUpdatedAt.current = data.updated_at ?? null;
        pendingSave.current = useLocalBackup;
        setState(hydrated);
        setLastCloudSyncAt(data.updated_at ?? null);
        setCloudStatus(useLocalBackup ? 'connecting' : 'synced');
        cloudReady.current = true;
        setIsCloudHydrating(false);
        if (useLocalBackup) {
          notify('Restored unsynced local changes — retrying cloud sync', 'info');
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err ?? '');
        const isNetErr = err instanceof TypeError || isTransientNetworkMessage(msg);
        if (isNetErr && attempt <= 3) {
          console.warn('Transient cloud sync error during startup, retrying...', err);
          setCloudStatus('connecting');
          retryTimer = setTimeout(() => {
            if (!cancelled && !cloudReady.current) {
              void hydrate(attempt + 1);
            }
          }, attempt * 2500);
          return;
        }
        if (isNetErr) {
          console.warn('Cloud sync deferred due to network unavailability on startup', err);
        } else {
          console.error('Unexpected cloud sync error', err);
        }
        setCloudStatus('error');
        setIsCloudHydrating(false);
      }
    };

    void hydrate(1);

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [notify, persistWorkspaceSnapshot]);

  // Debounced cloud save whenever state mutates after hydration
  useEffect(() => {
    const client = supabase;
    if (!client || !cloudReady.current) return;

    const payloadJson = JSON.stringify(serializeForCloud(state));
    if (payloadJson === lastSavedPayloadRef.current) {
      return;
    }

    pendingSave.current = true;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);

    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      void persistWorkspaceSnapshot(stateRef.current);
    }, 1000);

    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [state, persistWorkspaceSnapshot]);

  useEffect(() => {
    if (lastCloudSyncAt) remoteUpdatedAt.current = lastCloudSyncAt;
  }, [lastCloudSyncAt]);

  // Flush pending saves & guard page reload while a save is still in flight
  useEffect(() => {
    const client = supabase;
    if (!client) return;

    const persistLocalOnly = () => {
      if (!pendingSave.current || !cloudReady.current) return;
      void savePendingBackup(stateRef.current, new Date().toISOString());
    };

    const flush = () => {
      if (!pendingSave.current || !cloudReady.current) return;
      void savePendingBackup(stateRef.current, new Date().toISOString());
      if (isUnloadingRef.current) return;
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      void persistWorkspaceSnapshot(stateRef.current, { silentError: true });
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      isUnloadingRef.current = true;
      if (pendingSave.current || isSavingRef.current) {
        persistLocalOnly();
        e.preventDefault();
        e.returnValue = '';
      }
    };

    const handlePageHide = () => {
      isUnloadingRef.current = true;
      persistLocalOnly();
    };

    const handlePageShow = () => {
      isUnloadingRef.current = false;
      if (pendingSave.current && cloudReady.current) {
        void persistWorkspaceSnapshot(stateRef.current, { isRetry: true, silentError: true });
      }
    };

    const refresh = async (forceCheck = false) => {
      if (!cloudReady.current || pendingSave.current || isSavingRef.current || isUnloadingRef.current) {
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const now = Date.now();
      if (!forceCheck && now - lastRefreshCheckAtRef.current < 15_000) return;
      lastRefreshCheckAtRef.current = now;

      try {
        // Lightweight metadata check first (~100 bytes) to avoid pulling multi-MB JSONB every 15-30s
        const { data: meta, error: metaError } = await client
          .from('workspace_state')
          .select('updated_at')
          .eq('id', 'main')
          .maybeSingle();
        if (metaError || !meta?.updated_at || pendingSave.current || isSavingRef.current) return;
        if (meta.updated_at === remoteUpdatedAt.current) return;

        const remoteTs = new Date(meta.updated_at).getTime();
        const localTs = remoteUpdatedAt.current ? new Date(remoteUpdatedAt.current).getTime() : 0;
        if (remoteTs <= localTs + 1000) return;

        const { data, error } = await client
          .from('workspace_state')
          .select('data, updated_at')
          .eq('id', 'main')
          .maybeSingle();
        if (error || !data?.data || pendingSave.current || isSavingRef.current) return;

        const hydrated = buildHydratedState(stateRef.current, data.data as Partial<AppState>);
        lastSavedPayloadRef.current = JSON.stringify(serializeForCloud(hydrated));
        remoteUpdatedAt.current = data.updated_at;
        setState(hydrated);
        setLastCloudSyncAt(data.updated_at);
        setCloudStatus('synced');
      } catch {
        // Ignore background refresh network glitches
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flush();
      } else {
        isUnloadingRef.current = false;
        if (pendingSave.current && cloudReady.current) {
          void persistWorkspaceSnapshot(stateRef.current, { isRetry: true, silentError: true });
        } else {
          void refresh();
        }
      }
    };

    const onFocus = () => {
      isUnloadingRef.current = false;
      if (pendingSave.current && cloudReady.current) {
        void persistWorkspaceSnapshot(stateRef.current, { isRetry: true, silentError: true });
      } else {
        void refresh();
      }
    };

    const onOnline = () => {
      isUnloadingRef.current = false;
      if (pendingSave.current && cloudReady.current) {
        void persistWorkspaceSnapshot(stateRef.current, { isRetry: true });
      } else {
        void refresh(true);
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    const interval = setInterval(() => {
      void refresh(true);
    }, 30000);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
      clearInterval(interval);
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };
  }, [persistWorkspaceSnapshot]);

  const pushLocalToCloud = useCallback(async (): Promise<boolean> => {
    if (!supabase) {
      notify('Cloud database is not configured.', 'error');
      return false;
    }
    setCloudStatus('connecting');
    const ok = await persistWorkspaceSnapshot(stateRef.current, { force: true });
    if (!ok) return false;
    cloudReady.current = true;
    notify('Workspace data saved to cloud database');
    return true;
  }, [notify, persistWorkspaceSnapshot]);

  const pullCloudToLocal = useCallback(async (): Promise<boolean> => {
    if (!supabase) {
      notify('Cloud database is not configured.', 'error');
      return false;
    }
    setCloudStatus('connecting');
    try {
      const { data, error } = await supabase
        .from('workspace_state')
        .select('data, updated_at')
        .eq('id', 'main')
        .maybeSingle();

      if (error) {
        const isNetErr = isTransientNetworkMessage(error.message ?? '');
        if (isNetErr) {
          console.warn('Manual cloud pull interrupted by network error', error);
        } else {
          console.error('Manual cloud pull failed', error);
        }
        setCloudStatus('error');
        notify('Failed to load workspace data from database.', 'error');
        return false;
      }
      const remoteData = (data?.data ?? null) as Partial<AppState> | null;
      if (!remoteData || Object.keys(remoteData).length === 0) {
        setCloudStatus('synced');
        notify('No saved workspace data found in cloud database yet.', 'info');
        return false;
      }

      const hydrated = buildHydratedState(stateRef.current, remoteData);
      lastSavedPayloadRef.current = JSON.stringify(serializeForCloud(hydrated));
      remoteUpdatedAt.current = data?.updated_at ?? null;
      pendingSave.current = false;
      setState(hydrated);
      cloudReady.current = true;
      setLastCloudSyncAt(data?.updated_at ?? new Date().toISOString());
      setCloudStatus('synced');
      notify('Loaded workspace data from cloud database');
      return true;
    } catch (err) {
      console.warn('Manual cloud pull network error', err);
      setCloudStatus('error');
      notify('Network error while loading workspace data from database.', 'error');
      return false;
    }
  }, [notify]);



  // Sync Tailwind dark class
  useEffect(() => {
    const root = document.documentElement;
    if (state.branding.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [state.branding.theme]);

  const currentUser = useMemo(
    () => state.users.find((u) => u.id === state.currentUserId) ?? state.users[0],
    [state.users, state.currentUserId]
  );

  const getPerm = useCallback(
    (moduleId: ModuleId) => getEffectivePermission(currentUser, state.roles, moduleId),
    [currentUser, state.roles]
  );

  const canView = useCallback(
    (moduleId: ModuleId) => canViewModule(currentUser, state.roles, moduleId),
    [currentUser, state.roles]
  );

  const canEdit = useCallback(
    (moduleId: ModuleId) => canEditModule(currentUser, state.roles, moduleId),
    [currentUser, state.roles]
  );

  const makeAudit = useCallback(
    (
      prevState: AppState,
      action: AuditLogEntry['action'],
      module: ModuleId,
      table: string,
      recordId: string,
      summary: string,
      before: unknown,
      after: unknown
    ): AuditLogEntry => {
      const actor = prevState.users.find((u) => u.id === prevState.currentUserId) ?? prevState.users[0];
      return {
        id: uid('aud'),
        actorId: actor?.id ?? 'system',
        actorName: actor?.fullName ?? 'System',
        timestamp: new Date().toISOString(),
        action,
        module,
        table,
        recordId,
        summary,
        before: before ? clone(before) : null,
        after: after ? clone(after) : null,
      };
    },
    []
  );

  // Auth
  const login = useCallback(
    (email: string, password: string) => {
      const normalized = email.trim().toLowerCase();
      const matched = state.users.find(
        (u) => u.email.toLowerCase() === normalized && u.password === password && u.isActive
      );
      if (!matched) {
        notify('Invalid email, password, or inactive account.', 'error');
        return false;
      }
      setState((prev) => ({
        ...prev,
        isAuthenticated: true,
        currentUserId: matched.id,
      }));
      writeSessionUserId(matched.id);
      notify(`Signed in as ${matched.fullName}`, 'success');
      return true;
    },
    [state.users, notify]
  );

  const logout = useCallback(() => {
    writeSessionUserId(null);
    setState((prev) => ({ ...prev, isAuthenticated: false }));
  }, []);

  // Branding & Settings
  const updateBranding = useCallback(
    (patch: Partial<BrandingSettings>) => {
      setState((prev) => {
        const nextBranding = { ...prev.branding, ...patch };
        const audit = makeAudit(
          prev,
          'UPDATE',
          'settings',
          'branding',
          'branding-settings',
          'Updated workspace branding and theme settings',
          prev.branding,
          nextBranding
        );
        return {
          ...prev,
          branding: nextBranding,
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Settings saved');
    },
    [makeAudit, notify]
  );

  const toggleTheme = useCallback(() => {
    setState((prev) => ({
      ...prev,
      branding: {
        ...prev.branding,
        theme: prev.branding.theme === 'dark' ? 'light' : 'dark',
      },
    }));
  }, []);

  const resetDemoData = useCallback(async () => {
    const fresh = clone(SEED_STATE);
    fresh.isAuthenticated = true;
    writeSessionUserId(fresh.currentUserId);
    setState(fresh);
    if (supabase) {
      const ok = await persistWorkspaceSnapshot(fresh, { force: true });
      if (ok) {
        cloudReady.current = true;
        notify('Demo data restored to Supabase database defaults', 'info');
      }
      return;
    }
    notify('Demo data restored to defaults', 'info');
  }, [notify, persistWorkspaceSnapshot]);

  // Roles
  const createRole = useCallback(
    (role: Omit<Role, 'id'>) => {
      const newRole: Role = { ...role, id: uid('role') };
      setState((prev) => {
        const audit = makeAudit(
          prev,
          'CREATE',
          'admin',
          'roles',
          newRole.id,
          `Created role "${newRole.name}"`,
          null,
          newRole
        );
        return { ...prev, roles: [...prev.roles, newRole], auditLogs: [audit, ...prev.auditLogs] };
      });
      notify(`Role "${role.name}" created`);
    },
    [makeAudit, notify]
  );

  const updateRole = useCallback(
    (id: string, patch: Partial<Role>) => {
      setState((prev) => {
        const existing = prev.roles.find((r) => r.id === id);
        if (!existing) return prev;
        const updated = { ...existing, ...patch };
        const audit = makeAudit(
          prev,
          'UPDATE',
          'admin',
          'roles',
          id,
          `Updated permissions for role "${updated.name}"`,
          existing,
          updated
        );
        return {
          ...prev,
          roles: prev.roles.map((r) => (r.id === id ? updated : r)),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Role permissions updated');
    },
    [makeAudit, notify]
  );

  const deleteRole = useCallback(
    (id: string) => {
      setState((prev) => {
        const existing = prev.roles.find((r) => r.id === id);
        if (!existing) return prev;
        const audit = makeAudit(
          prev,
          'DELETE',
          'admin',
          'roles',
          id,
          `Deleted role "${existing.name}"`,
          existing,
          null
        );
        return {
          ...prev,
          roles: prev.roles.filter((r) => r.id !== id),
          users: prev.users.map((u) => ({ ...u, roleIds: u.roleIds.filter((rid) => rid !== id) })),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Role deleted');
    },
    [makeAudit, notify]
  );

  // Positions
  const createPosition = useCallback(
    (pos: Omit<Position, 'id'>) => {
      const created: Position = { ...pos, id: uid('pos') };
      setState((prev) => {
        const audit = makeAudit(
          prev,
          'CREATE',
          'positions',
          'positions',
          created.id,
          `Added position "${created.title}" (${created.level})`,
          null,
          created
        );
        return { ...prev, positions: [...prev.positions, created], auditLogs: [audit, ...prev.auditLogs] };
      });
      notify(`Position "${pos.title}" added`);
    },
    [makeAudit, notify]
  );

  const updatePosition = useCallback(
    (id: string, patch: Partial<Position>) => {
      setState((prev) => {
        const existing = prev.positions.find((p) => p.id === id);
        if (!existing) return prev;
        const updated = { ...existing, ...patch };
        const audit = makeAudit(
          prev,
          'UPDATE',
          'positions',
          'positions',
          id,
          `Updated position "${updated.title}"`,
          existing,
          updated
        );
        return {
          ...prev,
          positions: prev.positions.map((p) => (p.id === id ? updated : p)),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Position updated');
    },
    [makeAudit, notify]
  );

  const deletePosition = useCallback(
    (id: string) => {
      setState((prev) => {
        const existing = prev.positions.find((p) => p.id === id);
        if (!existing) return prev;
        const audit = makeAudit(
          prev,
          'DELETE',
          'positions',
          'positions',
          id,
          `Removed position "${existing.title}"`,
          existing,
          null
        );
        return {
          ...prev,
          positions: prev.positions.filter((p) => p.id !== id),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Position deleted');
    },
    [makeAudit, notify]
  );

  // Staff (with Auto-Enrollment in LMS courses flagged autoAssignNewJoiners!)
  const createStaff = useCallback(
    (userInput: Omit<User, 'id' | 'onboardingCompletedIds'>) => {
      const baseCreated: User = {
        ...userInput,
        id: uid('usr'),
        onboardingCompletedIds: [],
      };
      let autoCompletedCount = 0;
      setState((prev) => {
        const created = applyTenuredOnboardingToUser(baseCreated, prev.onboardingItems);
        const autoCourses = created.isNewJoiner
          ? prev.courses.filter((c) => c.autoAssignNewJoiners)
          : [];
        autoCompletedCount = autoCourses.length;
        const now = new Date().toISOString();
        const newEnrollments: Enrollment[] = autoCourses.map((course) => ({
          id: uid('enr'),
          userId: created.id,
          courseId: course.id,
          completedLessonIds: [],
          quizAttempts: [],
          passed: false,
          completedAt: null,
          enrolledAt: now,
        }));

        const audit = makeAudit(
          prev,
          'CREATE',
          'staff',
          'users',
          created.id,
          created.isNewJoiner
            ? `Created staff profile for ${created.fullName} (auto-enrolled in ${newEnrollments.length} LMS course${
                newEnrollments.length === 1 ? '' : 's'
              })`
            : `Created staff profile for ${created.fullName} (onboarding auto-completed for 3+ months tenure)`,
          null,
          created
        );
        return {
          ...prev,
          users: [...prev.users, created],
          enrollments: [...prev.enrollments, ...newEnrollments],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify(
        hasJoinedOverMonths(baseCreated.startDate, 3)
          ? `Added ${userInput.fullName} (onboarding auto-completed for 3+ months tenure)`
          : `Added ${userInput.fullName} & auto-enrolled in ${autoCompletedCount} onboarding course${autoCompletedCount === 1 ? '' : 's'}`
      );
    },
    [makeAudit, notify]
  );

  const updateStaff = useCallback(
    (id: string, patch: Partial<User>) => {
      setState((prev) => {
        const existing = prev.users.find((u) => u.id === id);
        if (!existing) return prev;
        const updated = applyTenuredOnboardingToUser({ ...existing, ...patch }, prev.onboardingItems);
        const audit = makeAudit(
          prev,
          'UPDATE',
          'staff',
          'users',
          id,
          `Updated staff profile for ${updated.fullName}`,
          existing,
          updated
        );
        return {
          ...prev,
          users: prev.users.map((u) => (u.id === id ? updated : u)),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Staff profile updated');
    },
    [makeAudit, notify]
  );

  const deleteStaff = useCallback(
    (id: string) => {
      setState((prev) => {
        if (prev.users.length <= 1 || prev.currentUserId === id) {
          return prev;
        }
        const existing = prev.users.find((u) => u.id === id);
        if (!existing) return prev;
        const audit = makeAudit(
          prev,
          'DELETE',
          'staff',
          'users',
          id,
          `Removed staff profile for ${existing.fullName}`,
          existing,
          null
        );
        return {
          ...prev,
          users: prev.users
            .filter((u) => u.id !== id)
            .map((u) => ({
              ...u,
              managerId: u.managerId === id ? null : u.managerId,
              mentorId: u.mentorId === id ? null : u.mentorId,
            })),
          vacantRoles: (prev.vacantRoles ?? []).map((v) =>
            v.managerId === id ? { ...v, managerId: null } : v
          ),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Staff member removed');
    },
    [makeAudit, notify]
  );

  const createVacantRole = useCallback(
    (roleInput: Omit<VacantRole, 'id' | 'isVacant' | 'createdAt'>): VacantRole => {
      const created: VacantRole = {
        ...roleInput,
        id: uid('vac'),
        isVacant: true,
        createdAt: new Date().toISOString().slice(0, 10),
      };
      setState((prev) => {
        const audit = makeAudit(
          prev,
          'CREATE',
          'org-chart',
          'vacantRoles',
          created.id,
          `Added planned/vacant role: ${created.title}`,
          null,
          created
        );
        return {
          ...prev,
          vacantRoles: [...(prev.vacantRoles ?? []), created],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify(`Added vacant role "${created.title}"`);
      return created;
    },
    [makeAudit, notify]
  );

  const deleteVacantRole = useCallback(
    (id: string) => {
      setState((prev) => {
        const existing = (prev.vacantRoles ?? []).find((v) => v.id === id);
        if (!existing) return prev;
        const audit = makeAudit(
          prev,
          'DELETE',
          'org-chart',
          'vacantRoles',
          id,
          `Removed vacant role: ${existing.title}`,
          existing,
          null
        );
        return {
          ...prev,
          vacantRoles: (prev.vacantRoles ?? []).filter((v) => v.id !== id),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Vacant role removed', 'info');
    },
    [makeAudit, notify]
  );

  const assignStaffToVacantRole = useCallback(
    (userId: string, vacantRoleId: string) => {
      setState((prev) => {
        const user = prev.users.find((u) => u.id === userId);
        const vacant = (prev.vacantRoles ?? []).find((v) => v.id === vacantRoleId);
        if (!user || !vacant) return prev;
        const nextManagerId = vacant.managerId && vacant.managerId !== user.id ? vacant.managerId : null;
        const updatedUser: User = { ...user, managerId: nextManagerId };
        const audit = makeAudit(
          prev,
          'UPDATE',
          'org-chart',
          'users',
          user.id,
          `Assigned ${user.fullName} to planned slot "${vacant.title}"`,
          { managerId: user.managerId, vacant },
          { managerId: nextManagerId }
        );
        return {
          ...prev,
          users: prev.users.map((u) => (u.id === userId ? updatedUser : u)),
          vacantRoles: (prev.vacantRoles ?? []).filter((v) => v.id !== vacantRoleId),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Assigned staff member to planned role slot');
    },
    [makeAudit, notify]
  );

  const restoreOrgUndoSnapshot = useCallback(
    (snapshot: {
      managerLinks: Record<string, string | null>;
      vacantRoles: VacantRole[];
      label?: string;
    }) => {
      setState((prev) => {
        const audit = makeAudit(
          prev,
          'UPDATE',
          'org-chart',
          'users',
          'org-undo',
          snapshot.label ? `Undid ${snapshot.label}` : 'Undid org chart change',
          null,
          null
        );
        return {
          ...prev,
          users: prev.users.map((u) =>
            Object.prototype.hasOwnProperty.call(snapshot.managerLinks, u.id)
              ? { ...u, managerId: snapshot.managerLinks[u.id] }
              : u
          ),
          vacantRoles: clone(snapshot.vacantRoles),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify(snapshot.label ? `Undid ${snapshot.label}` : 'Reverted org chart change', 'info');
    },
    [makeAudit, notify]
  );

  const updateOwnProfile = useCallback(
    (patch: Partial<Pick<User, 'fullName' | 'avatarUrl' | 'location' | 'phone' | 'bio' | 'password'>>) => {
      setState((prev) => {
        const existing = prev.users.find((u) => u.id === prev.currentUserId);
        if (!existing) return prev;
        const updated = { ...existing, ...patch };
        const audit = makeAudit(
          prev,
          'UPDATE',
          'profile',
          'users',
          existing.id,
          `Updated personal profile for ${updated.fullName}`,
          existing,
          updated
        );
        return {
          ...prev,
          users: prev.users.map((u) => (u.id === existing.id ? updated : u)),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Profile updated');
    },
    [makeAudit, notify]
  );

  // Onboarding
  const toggleOnboardingItem = useCallback(
    (userId: string, itemId: string) => {
      setState((prev) => {
        const user = prev.users.find((u) => u.id === userId);
        if (!user) return prev;
        const has = user.onboardingCompletedIds.includes(itemId);
        const nextIds = has
          ? user.onboardingCompletedIds.filter((x) => x !== itemId)
          : [...user.onboardingCompletedIds, itemId];
        const updated = { ...user, onboardingCompletedIds: nextIds };
        const audit = makeAudit(
          prev,
          'UPDATE',
          'onboarding',
          'users',
          userId,
          `${has ? 'Unchecked' : 'Completed'} onboarding item for ${user.fullName}`,
          { onboardingCompletedIds: user.onboardingCompletedIds },
          { onboardingCompletedIds: nextIds }
        );
        return {
          ...prev,
          users: prev.users.map((u) => (u.id === userId ? updated : u)),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
    },
    [makeAudit]
  );

  const createOnboardingItem = useCallback(
    (item: Omit<OnboardingChecklistItem, 'id'>) => {
      const created: OnboardingChecklistItem = { ...item, id: uid('ob') };
      setState((prev) => {
        const audit = makeAudit(
          prev,
          'CREATE',
          'onboarding',
          'onboarding_items',
          created.id,
          `Added onboarding checklist task "${created.title}"`,
          null,
          created
        );
        const nextOnboardingItems = [...prev.onboardingItems, created];
        return {
          ...prev,
          onboardingItems: nextOnboardingItems,
          users: applyTenuredOnboardingToUsers(prev.users, nextOnboardingItems),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Onboarding checklist item added');
    },
    [makeAudit, notify]
  );

  const deleteOnboardingItem = useCallback(
    (id: string) => {
      setState((prev) => {
        const existing = prev.onboardingItems.find((i) => i.id === id);
        if (!existing) return prev;
        const audit = makeAudit(
          prev,
          'DELETE',
          'onboarding',
          'onboarding_items',
          id,
          `Removed onboarding checklist task "${existing.title}"`,
          existing,
          null
        );
        return {
          ...prev,
          onboardingItems: prev.onboardingItems.filter((i) => i.id !== id),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Checklist item removed');
    },
    [makeAudit, notify]
  );

  // Announcements
  const createAnnouncement = useCallback(
    (ann: Omit<Announcement, 'id' | 'createdAt' | 'authorId'>) => {
      setState((prev) => {
        const created: Announcement = {
          ...ann,
          id: uid('ann'),
          authorId: prev.currentUserId,
          createdAt: new Date().toISOString(),
        };
        const audit = makeAudit(
          prev,
          'CREATE',
          'announcements',
          'announcements',
          created.id,
          `Published announcement "${created.title}"`,
          null,
          created
        );
        return {
          ...prev,
          announcements: [created, ...prev.announcements],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Announcement published');
    },
    [makeAudit, notify]
  );

  const updateAnnouncement = useCallback(
    (id: string, patch: Partial<Announcement>) => {
      setState((prev) => {
        const existing = prev.announcements.find((a) => a.id === id);
        if (!existing) return prev;
        const updated = { ...existing, ...patch };
        const audit = makeAudit(
          prev,
          'UPDATE',
          'announcements',
          'announcements',
          id,
          `Updated announcement "${updated.title}"`,
          existing,
          updated
        );
        return {
          ...prev,
          announcements: prev.announcements.map((a) => (a.id === id ? updated : a)),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Announcement updated');
    },
    [makeAudit, notify]
  );

  const deleteAnnouncement = useCallback(
    (id: string) => {
      setState((prev) => {
        const existing = prev.announcements.find((a) => a.id === id);
        if (!existing) return prev;
        const audit = makeAudit(
          prev,
          'DELETE',
          'announcements',
          'announcements',
          id,
          `Deleted announcement "${existing.title}"`,
          existing,
          null
        );
        return {
          ...prev,
          announcements: prev.announcements.filter((a) => a.id !== id),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Announcement deleted');
    },
    [makeAudit, notify]
  );

  // Project Config Entities
  const createCustomer = useCallback(
    (item: Omit<CustomerEntity, 'id'>) => {
      const created: CustomerEntity = {
        ...item,
        contactEmail: item.contactEmail ?? '',
        contacts: item.contacts ?? [],
        id: uid('cust'),
      };
      setState((prev) => {
        const audit = makeAudit(
          prev,
          'CREATE',
          'project-config',
          'customers',
          created.id,
          `Added customer "${created.name}"`,
          null,
          created
        );
        return { ...prev, customers: [...prev.customers, created], auditLogs: [audit, ...prev.auditLogs] };
      });
      notify('Customer added');
    },
    [makeAudit, notify]
  );

  const updateCustomer = useCallback(
    (id: string, patch: Partial<CustomerEntity>) => {
      setState((prev) => {
        const existing = prev.customers.find((c) => c.id === id);
        if (!existing) return prev;
        const updated = { ...existing, ...patch };
        const audit = makeAudit(
          prev,
          'UPDATE',
          'project-config',
          'customers',
          id,
          `Updated customer "${updated.name}"`,
          existing,
          updated
        );
        return {
          ...prev,
          customers: prev.customers.map((c) => (c.id === id ? updated : c)),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Customer updated');
    },
    [makeAudit, notify]
  );

  const deleteCustomer = useCallback(
    (id: string) => {
      setState((prev) => {
        const existing = prev.customers.find((c) => c.id === id);
        if (!existing) return prev;
        const audit = makeAudit(
          prev,
          'DELETE',
          'project-config',
          'customers',
          id,
          `Deleted customer "${existing.name}"`,
          existing,
          null
        );
        return {
          ...prev,
          customers: prev.customers.filter((c) => c.id !== id),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Customer deleted');
    },
    [makeAudit, notify]
  );

  const createVendor = useCallback(
    (item: Omit<VendorEntity, 'id'>) => {
      const created: VendorEntity = {
        ...item,
        contactEmail: item.contactEmail ?? '',
        contacts: item.contacts ?? [],
        id: uid('vend'),
      };
      setState((prev) => {
        const audit = makeAudit(
          prev,
          'CREATE',
          'project-config',
          'vendors',
          created.id,
          `Added vendor "${created.name}"`,
          null,
          created
        );
        return { ...prev, vendors: [...prev.vendors, created], auditLogs: [audit, ...prev.auditLogs] };
      });
      notify('Vendor added');
    },
    [makeAudit, notify]
  );

  const updateVendor = useCallback(
    (id: string, patch: Partial<VendorEntity>) => {
      setState((prev) => {
        const existing = prev.vendors.find((v) => v.id === id);
        if (!existing) return prev;
        const updated = { ...existing, ...patch };
        const audit = makeAudit(
          prev,
          'UPDATE',
          'project-config',
          'vendors',
          id,
          `Updated vendor "${updated.name}"`,
          existing,
          updated
        );
        return {
          ...prev,
          vendors: prev.vendors.map((v) => (v.id === id ? updated : v)),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Vendor updated');
    },
    [makeAudit, notify]
  );

  const deleteVendor = useCallback(
    (id: string) => {
      setState((prev) => {
        const existing = prev.vendors.find((v) => v.id === id);
        if (!existing) return prev;
        const audit = makeAudit(
          prev,
          'DELETE',
          'project-config',
          'vendors',
          id,
          `Deleted vendor "${existing.name}"`,
          existing,
          null
        );
        return {
          ...prev,
          vendors: prev.vendors.filter((v) => v.id !== id),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Vendor deleted');
    },
    [makeAudit, notify]
  );

  const createProduct = useCallback(
    (item: Omit<ProductEntity, 'id'>) => {
      const created: ProductEntity = { ...item, id: uid('prod') };
      setState((prev) => {
        const audit = makeAudit(
          prev,
          'CREATE',
          'project-config',
          'products',
          created.id,
          `Added product "${created.name}"`,
          null,
          created
        );
        return { ...prev, products: [...prev.products, created], auditLogs: [audit, ...prev.auditLogs] };
      });
      notify('Product added');
    },
    [makeAudit, notify]
  );

  const updateProduct = useCallback(
    (id: string, patch: Partial<ProductEntity>) => {
      setState((prev) => {
        const existing = prev.products.find((p) => p.id === id);
        if (!existing) return prev;
        const updated = { ...existing, ...patch };
        const audit = makeAudit(
          prev,
          'UPDATE',
          'project-config',
          'products',
          id,
          `Updated product "${updated.name}"`,
          existing,
          updated
        );
        return {
          ...prev,
          products: prev.products.map((p) => (p.id === id ? updated : p)),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Product updated');
    },
    [makeAudit, notify]
  );

  const deleteProduct = useCallback(
    (id: string) => {
      setState((prev) => {
        const existing = prev.products.find((p) => p.id === id);
        if (!existing) return prev;
        const audit = makeAudit(
          prev,
          'DELETE',
          'project-config',
          'products',
          id,
          `Deleted product "${existing.name}"`,
          existing,
          null
        );
        return {
          ...prev,
          products: prev.products.filter((p) => p.id !== id),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Product deleted');
    },
    [makeAudit, notify]
  );

  // Project Roles (Project Config)
  const createProjectRole = useCallback(
    (item: Omit<ProjectRoleItem, 'id'>) => {
      const created: ProjectRoleItem = { ...item, id: uid('prole') };
      setState((prev) => {
        const audit = makeAudit(
          prev,
          'CREATE',
          'project-config',
          'project_roles',
          created.id,
          `Created project role "${created.name}"`,
          null,
          created
        );
        return {
          ...prev,
          projectRoles: [...prev.projectRoles, created],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify(`Project role "${created.name}" added`);
    },
    [makeAudit, notify]
  );

  const updateProjectRole = useCallback(
    (id: string, patch: Partial<ProjectRoleItem>) => {
      setState((prev) => {
        const existing = prev.projectRoles.find((r) => r.id === id);
        if (!existing) return prev;
        const updated = { ...existing, ...patch };
        const renamed = existing.name !== updated.name;
        const nextProjects = renamed
          ? prev.projects.map((proj) => ({
              ...proj,
              pms: proj.pms.map((pm) => {
                const curRoles = getStakeholderRoles(pm);
                const hasOld = curRoles.some((r) => r.toLowerCase() === existing.name.trim().toLowerCase());
                if (!hasOld) return pm;
                const mappedRoles = Array.from(
                  new Set(
                    curRoles.map((r) =>
                      r.toLowerCase() === existing.name.trim().toLowerCase() ? updated.name : r
                    )
                  )
                );
                return {
                  ...pm,
                  roles: mappedRoles,
                  role: mappedRoles.join(', '),
                };
              }),
            }))
          : prev.projects;
        const audit = makeAudit(
          prev,
          'UPDATE',
          'project-config',
          'project_roles',
          id,
          `Updated project role "${updated.name}"`,
          existing,
          updated
        );
        return {
          ...prev,
          projectRoles: prev.projectRoles.map((r) => (r.id === id ? updated : r)),
          projects: nextProjects,
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Project role updated');
    },
    [makeAudit, notify]
  );

  const deleteProjectRole = useCallback(
    (id: string) => {
      setState((prev) => {
        const existing = prev.projectRoles.find((r) => r.id === id);
        if (!existing) return prev;
        const audit = makeAudit(
          prev,
          'DELETE',
          'project-config',
          'project_roles',
          id,
          `Deleted project role "${existing.name}"`,
          existing,
          null
        );
        return {
          ...prev,
          projectRoles: prev.projectRoles.filter((r) => r.id !== id),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Project role deleted');
    },
    [makeAudit, notify]
  );

  // Asset Categories (Config)
  const createAssetCategory = useCallback(
    (item: Omit<AssetCategoryItem, 'id'>): AssetCategoryItem => {
      const created: AssetCategoryItem = {
        ...item,
        name: item.name.trim(),
        description: item.description.trim(),
        id: uid('acat'),
      };
      setState((prev) => {
        const exists = prev.assetCategories.some(
          (c) => c.name.trim().toLowerCase() === created.name.toLowerCase()
        );
        if (exists || !created.name) return prev;
        const audit = makeAudit(
          prev,
          'CREATE',
          'project-config',
          'asset_categories',
          created.id,
          `Created asset category "${created.name}"`,
          null,
          created
        );
        return {
          ...prev,
          assetCategories: [...prev.assetCategories, created],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify(`Asset category "${created.name}" added`);
      return created;
    },
    [makeAudit, notify]
  );

  const updateAssetCategory = useCallback(
    (id: string, patch: Partial<AssetCategoryItem>) => {
      setState((prev) => {
        const existing = prev.assetCategories.find((c) => c.id === id);
        if (!existing) return prev;
        const updated: AssetCategoryItem = {
          ...existing,
          ...patch,
          name: (patch.name ?? existing.name).trim(),
          description: (patch.description ?? existing.description).trim(),
        };
        if (!updated.name) return prev;
        const renamed = existing.name.trim().toLowerCase() !== updated.name.toLowerCase();
        const nextAssets = renamed
          ? prev.assets.map((a) =>
              a.category.trim().toLowerCase() === existing.name.trim().toLowerCase()
                ? { ...a, category: updated.name, updatedAt: new Date().toISOString() }
                : a
            )
          : prev.assets;
        const audit = makeAudit(
          prev,
          'UPDATE',
          'project-config',
          'asset_categories',
          id,
          `Updated asset category "${updated.name}"`,
          existing,
          updated
        );
        return {
          ...prev,
          assetCategories: prev.assetCategories.map((c) => (c.id === id ? updated : c)),
          assets: nextAssets,
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Asset category updated');
    },
    [makeAudit, notify]
  );

  const deleteAssetCategory = useCallback(
    (id: string) => {
      setState((prev) => {
        const existing = prev.assetCategories.find((c) => c.id === id);
        if (!existing) return prev;
        const audit = makeAudit(
          prev,
          'DELETE',
          'project-config',
          'asset_categories',
          id,
          `Deleted asset category "${existing.name}"`,
          existing,
          null
        );
        return {
          ...prev,
          assetCategories: prev.assetCategories.filter((c) => c.id !== id),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Asset category deleted');
    },
    [makeAudit, notify]
  );

  // Asset Inventory
  const createAsset = useCallback(
    (item: Omit<AssetItem, 'id' | 'createdAt' | 'updatedAt'>): AssetItem => {
      const now = new Date().toISOString();
      const qty =
        typeof item.quantity === 'number' && Number.isFinite(item.quantity) && item.quantity >= 1
          ? Math.round(item.quantity)
          : 1;
      const created: AssetItem = {
        ...item,
        quantity: qty,
        id: uid('ast'),
        createdAt: now,
        updatedAt: now,
      };
      setState((prev) => {
        const audit = makeAudit(
          prev,
          'CREATE',
          'assets',
          'assets',
          created.id,
          `Added asset "${created.assetTag} · ${created.name}" (Qty: ${qty})`,
          null,
          created
        );
        return {
          ...prev,
          assets: [created, ...prev.assets],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify(`Asset "${created.assetTag || created.name}" added`);
      return created;
    },
    [makeAudit, notify]
  );

  const updateAsset = useCallback(
    (id: string, patch: Partial<AssetItem>) => {
      setState((prev) => {
        const existing = prev.assets.find((a) => a.id === id);
        if (!existing) return prev;
        const nextQty =
          patch.quantity !== undefined
            ? Number.isFinite(patch.quantity) && patch.quantity >= 1
              ? Math.round(patch.quantity)
              : 1
            : existing.quantity ?? 1;
        const updated: AssetItem = {
          ...existing,
          ...patch,
          quantity: nextQty,
          updatedAt: new Date().toISOString(),
        };
        const audit = makeAudit(
          prev,
          'UPDATE',
          'assets',
          'assets',
          id,
          `Updated asset "${updated.assetTag} · ${updated.name}"`,
          existing,
          updated
        );
        return {
          ...prev,
          assets: prev.assets.map((a) => (a.id === id ? updated : a)),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Asset updated');
    },
    [makeAudit, notify]
  );

  const deleteAsset = useCallback(
    (id: string) => {
      setState((prev) => {
        const existing = prev.assets.find((a) => a.id === id);
        if (!existing) return prev;
        const audit = makeAudit(
          prev,
          'DELETE',
          'assets',
          'assets',
          id,
          `Deleted asset "${existing.assetTag} · ${existing.name}"`,
          existing,
          null
        );
        return {
          ...prev,
          assets: prev.assets.filter((a) => a.id !== id),
          amcContracts: prev.amcContracts.map((c) =>
            c.assetIds.includes(id)
              ? { ...c, assetIds: c.assetIds.filter((aid) => aid !== id), updatedAt: new Date().toISOString() }
              : c
          ),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Asset deleted');
    },
    [makeAudit, notify]
  );

  // AMC Contracts
  const createAmcContract = useCallback(
    (item: Omit<AmcContract, 'id' | 'createdAt' | 'updatedAt'>): AmcContract => {
      const now = new Date().toISOString();
      const created: AmcContract = {
        ...item,
        id: uid('amc'),
        createdAt: now,
        updatedAt: now,
      };
      setState((prev) => {
        const audit = makeAudit(
          prev,
          'CREATE',
          'amc',
          'amc_contracts',
          created.id,
          `Created AMC "${created.contractNumber} · ${created.title}"`,
          null,
          created
        );
        return {
          ...prev,
          amcContracts: [created, ...prev.amcContracts],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify(`AMC contract "${created.contractNumber || created.title}" created`);
      return created;
    },
    [makeAudit, notify]
  );

  const updateAmcContract = useCallback(
    (id: string, patch: Partial<AmcContract>) => {
      setState((prev) => {
        const existing = prev.amcContracts.find((c) => c.id === id);
        if (!existing) return prev;
        const updated: AmcContract = {
          ...existing,
          ...patch,
          updatedAt: new Date().toISOString(),
        };
        const audit = makeAudit(
          prev,
          'UPDATE',
          'amc',
          'amc_contracts',
          id,
          `Updated AMC "${updated.contractNumber} · ${updated.title}"`,
          existing,
          updated
        );
        return {
          ...prev,
          amcContracts: prev.amcContracts.map((c) => (c.id === id ? updated : c)),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('AMC contract updated');
    },
    [makeAudit, notify]
  );

  const deleteAmcContract = useCallback(
    (id: string) => {
      setState((prev) => {
        const existing = prev.amcContracts.find((c) => c.id === id);
        if (!existing) return prev;
        const audit = makeAudit(
          prev,
          'DELETE',
          'amc',
          'amc_contracts',
          id,
          `Deleted AMC "${existing.contractNumber} · ${existing.title}"`,
          existing,
          null
        );
        return {
          ...prev,
          amcContracts: prev.amcContracts.filter((c) => c.id !== id),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('AMC contract deleted');
    },
    [makeAudit, notify]
  );

  const renewAmcContract = useCallback(
    (id: string) => {
      setState((prev) => {
        const existing = prev.amcContracts.find((c) => c.id === id);
        if (!existing) return prev;
        const baseEnd = /^\d{4}-\d{2}-\d{2}$/.test(existing.endDate)
          ? existing.endDate
          : new Date().toISOString().slice(0, 10);
        const startObj = new Date(`${baseEnd}T00:00:00Z`);
        startObj.setUTCDate(startObj.getUTCDate() + 1);
        const nextStart = startObj.toISOString().slice(0, 10);
        const endObj = new Date(`${baseEnd}T00:00:00Z`);
        endObj.setUTCFullYear(endObj.getUTCFullYear() + 1);
        const nextEnd = endObj.toISOString().slice(0, 10);
        const updated: AmcContract = {
          ...existing,
          startDate: nextStart,
          endDate: nextEnd,
          status: 'Active',
          updatedAt: new Date().toISOString(),
        };
        const audit = makeAudit(
          prev,
          'UPDATE',
          'amc',
          'amc_contracts',
          id,
          `Renewed AMC "${updated.contractNumber}" to ${nextStart} → ${nextEnd}`,
          existing,
          updated
        );
        return {
          ...prev,
          amcContracts: prev.amcContracts.map((c) => (c.id === id ? updated : c)),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('AMC contract renewed for 1 year');
    },
    [makeAudit, notify]
  );

  // Projects & Tasks
  const createProject = useCallback(
    (proj: Omit<Project, 'id' | 'createdAt'>) => {
      const created: Project = {
        ...proj,
        isTemplate: false,
        id: uid('proj'),
        createdAt: new Date().toISOString(),
      };
      setState((prev) => {
        const audit = makeAudit(
          prev,
          'CREATE',
          'projects',
          'projects',
          created.id,
          `Created project "${created.name}"`,
          null,
          created
        );
        return {
          ...prev,
          projects: [created, ...prev.projects],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify(`Project "${proj.name}" created`);
      return created;
    },
    [makeAudit, notify]
  );

  const updateProject = useCallback(
    (id: string, patch: Partial<Project>) => {
      setState((prev) => {
        const existing = prev.projects.find((p) => p.id === id);
        if (!existing) return prev;
        const updated = { ...existing, ...patch };
        const audit = makeAudit(
          prev,
          'UPDATE',
          'projects',
          'projects',
          id,
          `Updated project "${updated.name}"`,
          existing,
          updated
        );
        return {
          ...prev,
          projects: prev.projects.map((p) => (p.id === id ? updated : p)),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Project updated');
    },
    [makeAudit, notify]
  );

  const deleteProject = useCallback(
    (id: string) => {
      setState((prev) => {
        const existing = prev.projects.find((p) => p.id === id);
        if (!existing) return prev;
        const audit = makeAudit(
          prev,
          'DELETE',
          'projects',
          'projects',
          id,
          `Deleted project "${existing.name}"`,
          existing,
          null
        );
        return {
          ...prev,
          projects: prev.projects.filter((p) => p.id !== id),
          tasks: prev.tasks.filter((t) => t.projectId !== id),
          projectUpdates: prev.projectUpdates.filter((u) => u.projectId !== id),
          projectLogs: prev.projectLogs.filter((l) => l.projectId !== id),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Project deleted');
    },
    [makeAudit, notify]
  );

  const duplicateProject = useCallback(
    (
      sourceProjectId: string,
      options: {
        name: string;
        startDate: string;
        dueDate: string;
        status: Project['status'];
      }
    ) => {
      let createdProject: Project | null = null;
      let copiedTaskCount = 0;

      setState((prev) => {
        const src = prev.projects.find((p) => p.id === sourceProjectId);
        if (!src) return prev;

        const projId = uid('proj');
        const nextName = options.name.trim() || `${src.name} (Copy)`;
        const nextStart = options.startDate || src.startDate;
        const nextDue = options.dueDate || src.dueDate;
        const stakeholderUserIds = (src.pms ?? [])
          .map((pm) => pm.userId)
          .filter((x): x is string => Boolean(x));

        createdProject = {
          ...clone(src),
          id: projId,
          name: nextName,
          startDate: nextStart,
          dueDate: nextDue,
          status: options.status,
          isTemplate: false,
          archived: false,
          ownerId: prev.currentUserId,
          memberIds: Array.from(new Set([prev.currentUserId, ...stakeholderUserIds])),
          createdAt: new Date().toISOString(),
        };

        const oldStartMs = new Date(`${src.startDate}T00:00:00Z`).getTime();
        const newStartMs = new Date(`${nextStart}T00:00:00Z`).getTime();
        const deltaDays =
          !Number.isNaN(oldStartMs) && !Number.isNaN(newStartMs)
            ? Math.round((newStartMs - oldStartMs) / 86400000)
            : 0;

        const srcTasks = prev.tasks.filter((t) => t.projectId === sourceProjectId && !t.archived);
        const idMap = new Map<string, string>();
        for (const t of srcTasks) {
          idMap.set(t.id, uid('tsk'));
        }
        const nowIso = new Date().toISOString();

        const clonedTasks: Task[] = srcTasks.map((t) => ({
          ...clone(t),
          id: idMap.get(t.id)!,
          projectId: projId,
          parentId: t.parentId ? idMap.get(t.parentId) ?? null : null,
          predecessorIds: t.predecessorIds
            .map((pid) => idMap.get(pid))
            .filter((x): x is string => Boolean(x)),
          startDate: deltaDays !== 0 ? addDaysIso(t.startDate, deltaDays) : t.startDate,
          dueDate: deltaDays !== 0 ? addDaysIso(t.dueDate, deltaDays) : t.dueDate,
          status: 'todo',
          progress: 0,
          completedAt: null,
          updatedAt: nowIso,
        }));

        copiedTaskCount = clonedTasks.length;

        const audit = makeAudit(
          prev,
          'CREATE',
          'projects',
          'projects',
          projId,
          `Duplicated project "${src.name}" as "${createdProject.name}" (${copiedTaskCount} tasks reset to todo)`,
          null,
          createdProject
        );

        return {
          ...prev,
          projects: [createdProject, ...prev.projects],
          tasks: [...prev.tasks, ...clonedTasks],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });

      if (createdProject) {
        notify(
          `Duplicated project "${(createdProject as Project).name}"${
            copiedTaskCount > 0 ? ` (${copiedTaskCount} tasks reset to todo)` : ''
          }`
        );
      }
      return createdProject;
    },
    [makeAudit, notify]
  );

  const postProjectUpdate = useCallback(
    (
      projectId: string,
      message: string,
      healthStatus: ProjectUpdate['healthStatus'],
      statusDate?: string
    ) => {
      setState((prev) => {
        const nowIso = new Date().toISOString();
        const created: ProjectUpdate = {
          id: uid('upd'),
          projectId,
          authorId: prev.currentUserId,
          message,
          healthStatus,
          statusDate: statusDate || nowIso.slice(0, 10),
          createdAt: nowIso,
        };
        const audit = makeAudit(
          prev,
          'CREATE',
          'projects',
          'project_updates',
          created.id,
          `Posted ${healthStatus} update (${created.statusDate}) on project`,
          null,
          created
        );
        return {
          ...prev,
          projectUpdates: [created, ...prev.projectUpdates],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Project status update posted');
    },
    [makeAudit, notify]
  );

  const createProjectLog = useCallback(
    (entry: Omit<ProjectLogEntry, 'id' | 'createdAt' | 'updatedAt'>) => {
      const now = new Date().toISOString();
      const created: ProjectLogEntry = {
        ...entry,
        id: uid('plog'),
        createdAt: now,
        updatedAt: now,
      };
      setState((prev) => {
        const audit = makeAudit(
          prev,
          'CREATE',
          'projects',
          'project_logs',
          created.id,
          `Added ${created.projectType} log entry`,
          null,
          created
        );
        return {
          ...prev,
          projectLogs: [created, ...prev.projectLogs],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify(`${entry.projectType} log entry added`);
      return created;
    },
    [makeAudit, notify]
  );

  const updateProjectLog = useCallback(
    (id: string, patch: Partial<ProjectLogEntry>) => {
      setState((prev) => {
        const existing = prev.projectLogs.find((l) => l.id === id);
        if (!existing) return prev;
        const updated: ProjectLogEntry = {
          ...existing,
          ...patch,
          updatedAt: new Date().toISOString(),
        };
        const audit = makeAudit(
          prev,
          'UPDATE',
          'projects',
          'project_logs',
          id,
          `Updated ${updated.projectType} log entry`,
          existing,
          updated
        );
        return {
          ...prev,
          projectLogs: prev.projectLogs.map((l) => (l.id === id ? updated : l)),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Log entry updated');
    },
    [makeAudit, notify]
  );

  const deleteProjectLog = useCallback(
    (id: string) => {
      setState((prev) => {
        const existing = prev.projectLogs.find((l) => l.id === id);
        if (!existing) return prev;
        const audit = makeAudit(
          prev,
          'DELETE',
          'projects',
          'project_logs',
          id,
          `Deleted ${existing.projectType} log entry`,
          existing,
          null
        );
        return {
          ...prev,
          projectLogs: prev.projectLogs.filter((l) => l.id !== id),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Log entry removed', 'info');
    },
    [makeAudit, notify]
  );

  const saveFilterPreset = useCallback(
    (preset: Omit<ProjectFilterPreset, 'id'>) => {
      const created: ProjectFilterPreset = { ...preset, id: uid('fp') };
      setState((prev) => ({
        ...prev,
        filterPresets: [...prev.filterPresets, created],
      }));
      notify(`Saved filter preset "${preset.name}"`);
    },
    [notify]
  );

  const deleteFilterPreset = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        filterPresets: prev.filterPresets.filter((f) => f.id !== id),
      }));
      notify('Filter preset deleted');
    },
    [notify]
  );

  const updateProjectVisibleColumns = useCallback((projectId: string, columns: TimelineColumnKey[]) => {
    setState((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => (p.id === projectId ? { ...p, visibleColumns: columns } : p)),
    }));
  }, []);

  const createTask = useCallback(
    (taskInput: Omit<Task, 'id' | 'updatedAt'>) => {
      const nowIso = new Date().toISOString();
      const todayStr = nowIso.slice(0, 10);
      const created: Task = {
        ...taskInput,
        id: uid('tsk'),
        progress:
          taskInput.progress !== undefined
            ? taskInput.progress
            : taskInput.status === 'done'
            ? 100
            : 0,
        completedAt:
          taskInput.status === 'done'
            ? taskInput.completedAt || todayStr
            : null,
        updatedAt: nowIso,
      };
      setState((prev) => {
        const audit = makeAudit(
          prev,
          'CREATE',
          'projects',
          'tasks',
          created.id,
          `Created task "${created.title}"`,
          null,
          created
        );
        return {
          ...prev,
          tasks: [...prev.tasks, created],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify(`Task "${taskInput.title}" created`);
      return created;
    },
    [makeAudit, notify]
  );

  const updateTask = useCallback(
    (id: string, patch: Partial<Task>) => {
      setState((prev) => {
        const existing = prev.tasks.find((t) => t.id === id);
        if (!existing) return prev;
        const nowIso = new Date().toISOString();
        const todayStr = nowIso.slice(0, 10);
        const nextStatus = patch.status ?? existing.status;
        const nextProgress =
          patch.progress !== undefined
            ? patch.progress
            : patch.status === 'done'
            ? 100
            : patch.status === 'todo'
            ? 0
            : existing.progress;
        const nextCompletedAt =
          nextStatus === 'done'
            ? patch.completedAt !== undefined
              ? patch.completedAt || todayStr
              : existing.status !== 'done' || !existing.completedAt
              ? todayStr
              : existing.completedAt
            : null;
        const updated: Task = {
          ...existing,
          ...patch,
          progress: nextProgress,
          completedAt: nextCompletedAt,
          updatedAt: nowIso,
        };
        const audit = makeAudit(
          prev,
          'UPDATE',
          'projects',
          'tasks',
          id,
          `Updated task "${updated.title}"`,
          existing,
          updated
        );
        return {
          ...prev,
          tasks: prev.tasks.map((t) => (t.id === id ? updated : t)),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
    },
    [makeAudit]
  );

  const deleteTask = useCallback(
    (id: string) => {
      setState((prev) => {
        const existing = prev.tasks.find((t) => t.id === id);
        if (!existing) return prev;
        // Gather all descendants recursively
        const toDelete = new Set<string>([id]);
        let added = true;
        while (added) {
          added = false;
          for (const t of prev.tasks) {
            if (t.parentId && toDelete.has(t.parentId) && !toDelete.has(t.id)) {
              toDelete.add(t.id);
              added = true;
            }
          }
        }
        const audit = makeAudit(
          prev,
          'DELETE',
          'projects',
          'tasks',
          id,
          `Deleted task "${existing.title}" (${toDelete.size} item${toDelete.size > 1 ? 's' : ''})`,
          existing,
          null
        );
        return {
          ...prev,
          tasks: prev.tasks
            .filter((t) => !toDelete.has(t.id))
            .map((t) => ({
              ...t,
              predecessorIds: t.predecessorIds.filter((pid) => !toDelete.has(pid)),
            })),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Task deleted');
    },
    [makeAudit, notify]
  );

  const duplicateTask = useCallback(
    (id: string) => {
      setState((prev) => {
        const root = prev.tasks.find((t) => t.id === id);
        if (!root) return prev;

        const subtreeIds = new Set<string>([id]);
        let added = true;
        while (added) {
          added = false;
          for (const t of prev.tasks) {
            if (t.parentId && subtreeIds.has(t.parentId) && !subtreeIds.has(t.id)) {
              subtreeIds.add(t.id);
              added = true;
            }
          }
        }

        const subtree = prev.tasks.filter((t) => subtreeIds.has(t.id));
        const idMap = new Map<string, string>();
        for (const t of subtree) {
          idMap.set(t.id, uid('tsk'));
        }
        const now = new Date().toISOString();
        const clones: Task[] = subtree.map((t) => ({
          ...clone(t),
          id: idMap.get(t.id)!,
          title: t.id === id ? `${t.title} (Copy)` : t.title,
          parentId: t.id === id ? root.parentId : idMap.get(t.parentId!) ?? null,
          predecessorIds: t.predecessorIds.map((pid) => idMap.get(pid) ?? pid),
          completedAt: t.status === 'done' ? t.completedAt ?? now.slice(0, 10) : null,
          updatedAt: now,
        }));

        const audit = makeAudit(
          prev,
          'CREATE',
          'projects',
          'tasks',
          idMap.get(id)!,
          `Duplicated task "${root.title}" (${clones.length} node${clones.length > 1 ? 's' : ''})`,
          null,
          clones[0]
        );

        return {
          ...prev,
          tasks: [...prev.tasks, ...clones],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Task duplicated');
    },
    [makeAudit, notify]
  );

  const bulkUpdateTasks = useCallback(
    (taskIds: string[], patch: Partial<Pick<Task, 'status' | 'assigneeId' | 'archived'>>) => {
      if (!taskIds.length) return;
      const targetSet = new Set(taskIds);
      setState((prev) => {
        const now = new Date().toISOString();
        const todayStr = now.slice(0, 10);
        const beforeSnap = prev.tasks.filter((t) => targetSet.has(t.id)).map((t) => ({ id: t.id, status: t.status, assigneeId: t.assigneeId, archived: t.archived }));
        const updatedTasks = prev.tasks.map((t) => {
          if (!targetSet.has(t.id)) return t;
          const nextStatus = patch.status ?? t.status;
          const nextCompletedAt =
            nextStatus === 'done'
              ? t.status !== 'done' || !t.completedAt
                ? todayStr
                : t.completedAt
              : null;
          return { ...t, ...patch, completedAt: nextCompletedAt, updatedAt: now };
        });
        const afterSnap = updatedTasks.filter((t) => targetSet.has(t.id)).map((t) => ({ id: t.id, status: t.status, assigneeId: t.assigneeId, archived: t.archived }));
        const audit = makeAudit(
          prev,
          'UPDATE',
          'projects',
          'tasks',
          taskIds.join(','),
          `Bulk updated ${taskIds.length} task(s)`,
          beforeSnap,
          afterSnap
        );
        return {
          ...prev,
          tasks: updatedTasks,
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify(`Updated ${taskIds.length} selected task(s)`);
    },
    [makeAudit, notify]
  );

  // LMS Courses & Enrollments
  const createCourse = useCallback(
    (courseInput: Omit<Course, 'id' | 'createdAt'>) => {
      const created: Course = {
        ...courseInput,
        id: uid('crs'),
        createdAt: new Date().toISOString(),
      };
      setState((prev) => {
        const audit = makeAudit(
          prev,
          'CREATE',
          'learning',
          'courses',
          created.id,
          `Created LMS course "${created.title}"`,
          null,
          created
        );
        return {
          ...prev,
          courses: [created, ...prev.courses],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify(`Course "${courseInput.title}" created`);
      return created;
    },
    [makeAudit, notify]
  );

  const updateCourse = useCallback(
    (id: string, patch: Partial<Course>) => {
      setState((prev) => {
        const existing = prev.courses.find((c) => c.id === id);
        if (!existing) return prev;
        const updated = { ...existing, ...patch };
        const audit = makeAudit(
          prev,
          'UPDATE',
          'learning',
          'courses',
          id,
          `Updated LMS course "${updated.title}"`,
          existing,
          updated
        );
        return {
          ...prev,
          courses: prev.courses.map((c) => (c.id === id ? updated : c)),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Course updated');
    },
    [makeAudit, notify]
  );

  const deleteCourse = useCallback(
    (id: string) => {
      setState((prev) => {
        const existing = prev.courses.find((c) => c.id === id);
        if (!existing) return prev;
        const audit = makeAudit(
          prev,
          'DELETE',
          'learning',
          'courses',
          id,
          `Deleted LMS course "${existing.title}"`,
          existing,
          null
        );
        return {
          ...prev,
          courses: prev.courses.filter((c) => c.id !== id),
          enrollments: prev.enrollments.filter((e) => e.courseId !== id),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Course deleted');
    },
    [makeAudit, notify]
  );

  const enrollInCourse = useCallback(
    (userId: string, courseId: string) => {
      setState((prev) => {
        const exists = prev.enrollments.some((e) => e.userId === userId && e.courseId === courseId);
        if (exists) return prev;
        const created: Enrollment = {
          id: uid('enr'),
          userId,
          courseId,
          completedLessonIds: [],
          quizAttempts: [],
          passed: false,
          completedAt: null,
          enrolledAt: new Date().toISOString(),
        };
        const audit = makeAudit(
          prev,
          'CREATE',
          'learning',
          'enrollments',
          created.id,
          `Enrolled in course`,
          null,
          created
        );
        return {
          ...prev,
          enrollments: [...prev.enrollments, created],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Enrolled in course');
    },
    [makeAudit, notify]
  );

  const checkCoursePassed = (course: Course, completedLessonIds: string[], quizPassed: boolean) => {
    const allLessonIds = course.modules.flatMap((m) => m.lessons.map((l) => l.id));
    const allLessonsDone = allLessonIds.length === 0 || allLessonIds.every((lid) => completedLessonIds.includes(lid));
    if (course.completionRule === 'All Lessons') return allLessonsDone;
    if (course.completionRule === 'Quiz Pass') return quizPassed;
    return allLessonsDone && quizPassed;
  };

  const toggleLessonCompletion = useCallback(
    (userId: string, courseId: string, lessonId: string) => {
      setState((prev) => {
        const course = prev.courses.find((c) => c.id === courseId);
        if (!course) return prev;
        const existing = prev.enrollments.find((e) => e.userId === userId && e.courseId === courseId);
        if (!existing) return prev;
        const has = existing.completedLessonIds.includes(lessonId);
        const nextLessons = has
          ? existing.completedLessonIds.filter((x) => x !== lessonId)
          : [...existing.completedLessonIds, lessonId];
        const anyQuizPassed = existing.quizAttempts.some((a) => a.passed);
        const isPassed = checkCoursePassed(course, nextLessons, anyQuizPassed);
        const updated: Enrollment = {
          ...existing,
          completedLessonIds: nextLessons,
          passed: isPassed,
          completedAt: isPassed ? existing.completedAt ?? new Date().toISOString() : null,
        };
        return {
          ...prev,
          enrollments: prev.enrollments.map((e) => (e.id === existing.id ? updated : e)),
        };
      });
    },
    []
  );

  const submitQuizAttempt = useCallback(
    (userId: string, courseId: string, answers: number[]): QuizAttempt => {
      let attemptResult: QuizAttempt = {
        id: uid('qa'),
        score: 0,
        passed: false,
        answers,
        submittedAt: new Date().toISOString(),
      };
      setState((prev) => {
        const course = prev.courses.find((c) => c.id === courseId);
        const existing = prev.enrollments.find((e) => e.userId === userId && e.courseId === courseId);
        if (!course || !existing) return prev;

        const questions = course.quiz.questions;
        const correctCount = questions.reduce(
          (acc, q, idx) => (answers[idx] === q.correctIndex ? acc + 1 : acc),
          0
        );
        const score = questions.length > 0 ? Math.round((correctCount / questions.length) * 100) : 100;
        const quizPassed = score >= course.quiz.passingScore;
        attemptResult = {
          id: uid('qa'),
          score,
          passed: quizPassed,
          answers,
          submittedAt: new Date().toISOString(),
        };

        const nextAttempts = [...existing.quizAttempts, attemptResult];
        const anyQuizPassed = nextAttempts.some((a) => a.passed);
        const coursePassed = checkCoursePassed(course, existing.completedLessonIds, anyQuizPassed);

        const updated: Enrollment = {
          ...existing,
          quizAttempts: nextAttempts,
          passed: coursePassed,
          completedAt: coursePassed ? existing.completedAt ?? new Date().toISOString() : existing.completedAt,
        };

        const audit = makeAudit(
          prev,
          'UPDATE',
          'learning',
          'enrollments',
          existing.id,
          `Submitted quiz for "${course.title}" (${score}% — ${quizPassed ? 'Passed' : 'Failed'})`,
          { passed: existing.passed, attemptCount: existing.quizAttempts.length },
          { passed: updated.passed, attemptCount: updated.quizAttempts.length, score }
        );

        return {
          ...prev,
          enrollments: prev.enrollments.map((e) => (e.id === existing.id ? updated : e)),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      return attemptResult;
    },
    [makeAudit]
  );

  // My Portfolio (Product Holdings & Annual Accomplishments)
  const createProductHolding = useCallback(
    (holdingInput: Omit<ProductHolding, 'id' | 'updatedAt'>) => {
      const created: ProductHolding = {
        ...holdingInput,
        id: uid('hold'),
        updatedAt: new Date().toISOString(),
      };
      setState((prev) => {
        const productName = prev.products.find((p) => p.id === created.productId)?.name ?? 'Product';
        const ownerName = prev.users.find((u) => u.id === created.userId)?.fullName ?? 'Staff';
        const audit = makeAudit(
          prev,
          'CREATE',
          'portfolio',
          'product_holdings',
          created.id,
          `Assigned "${productName}" (${created.role}) to ${ownerName}`,
          null,
          created
        );
        return {
          ...prev,
          productHoldings: [created, ...prev.productHoldings],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Product added to portfolio');
      return created;
    },
    [makeAudit, notify]
  );

  const createProductHoldingsBatch = useCallback(
    (holdingInputs: Omit<ProductHolding, 'id' | 'updatedAt'>[], categoryLabel?: string) => {
      if (holdingInputs.length === 0) return [];
      const now = new Date().toISOString();
      const createdList: ProductHolding[] = holdingInputs.map((input, idx) => ({
        ...input,
        id: `${uid('hold')}-${idx}`,
        updatedAt: now,
      }));

      setState((prev) => {
        const ownerName = prev.users.find((u) => u.id === createdList[0].userId)?.fullName ?? 'Staff';
        const productNames = createdList
          .map((item) => prev.products.find((p) => p.id === item.productId)?.name ?? 'Product')
          .join(', ');
        const summary = categoryLabel
          ? `Assigned category "${categoryLabel}" (${createdList.length} product${createdList.length === 1 ? '' : 's'}: ${productNames}) to ${ownerName}`
          : `Assigned ${createdList.length} product${createdList.length === 1 ? '' : 's'} (${productNames}) to ${ownerName}`;
        const audit = makeAudit(
          prev,
          'CREATE',
          'portfolio',
          'product_holdings',
          createdList[0].id,
          summary,
          null,
          createdList
        );
        return {
          ...prev,
          productHoldings: [...createdList, ...prev.productHoldings],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });

      notify(
        categoryLabel
          ? `Assigned ${createdList.length} product${createdList.length === 1 ? '' : 's'} in ${categoryLabel} to portfolio`
          : `Assigned ${createdList.length} product${createdList.length === 1 ? '' : 's'} to portfolio`
      );
      return createdList;
    },
    [makeAudit, notify]
  );

  const updateProductHolding = useCallback(
    (id: string, patch: Partial<ProductHolding>) => {
      setState((prev) => {
        const existing = prev.productHoldings.find((h) => h.id === id);
        if (!existing) return prev;
        const updated: ProductHolding = {
          ...existing,
          ...patch,
          updatedAt: new Date().toISOString(),
        };
        const productName = prev.products.find((p) => p.id === updated.productId)?.name ?? 'Product';
        const audit = makeAudit(
          prev,
          'UPDATE',
          'portfolio',
          'product_holdings',
          id,
          `Updated product holding "${productName}" (${updated.status})`,
          existing,
          updated
        );
        return {
          ...prev,
          productHoldings: prev.productHoldings.map((h) => (h.id === id ? updated : h)),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Product holding updated');
    },
    [makeAudit, notify]
  );

  const deleteProductHolding = useCallback(
    (id: string) => {
      setState((prev) => {
        const existing = prev.productHoldings.find((h) => h.id === id);
        if (!existing) return prev;
        const productName = prev.products.find((p) => p.id === existing.productId)?.name ?? 'Product';
        const audit = makeAudit(
          prev,
          'DELETE',
          'portfolio',
          'product_holdings',
          id,
          `Removed product holding "${productName}"`,
          existing,
          null
        );
        return {
          ...prev,
          productHoldings: prev.productHoldings.filter((h) => h.id !== id),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Product holding removed');
    },
    [makeAudit, notify]
  );

  const createAccomplishment = useCallback(
    (accInput: Omit<AnnualAccomplishment, 'id' | 'createdAt' | 'updatedAt'>) => {
      const now = new Date().toISOString();
      const created: AnnualAccomplishment = {
        ...accInput,
        id: uid('acc'),
        createdAt: now,
        updatedAt: now,
      };
      setState((prev) => {
        const ownerName = prev.users.find((u) => u.id === created.userId)?.fullName ?? 'Staff';
        const audit = makeAudit(
          prev,
          'CREATE',
          'portfolio',
          'annual_accomplishments',
          created.id,
          `Logged ${created.year} accomplishment "${created.title}" for ${ownerName}`,
          null,
          created
        );
        return {
          ...prev,
          accomplishments: [created, ...prev.accomplishments],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Accomplishment recorded');
      return created;
    },
    [makeAudit, notify]
  );

  const updateAccomplishment = useCallback(
    (id: string, patch: Partial<AnnualAccomplishment>) => {
      setState((prev) => {
        const existing = prev.accomplishments.find((a) => a.id === id);
        if (!existing) return prev;
        const updated: AnnualAccomplishment = {
          ...existing,
          ...patch,
          updatedAt: new Date().toISOString(),
        };
        const audit = makeAudit(
          prev,
          'UPDATE',
          'portfolio',
          'annual_accomplishments',
          id,
          `Updated ${updated.year} accomplishment "${updated.title}"`,
          existing,
          updated
        );
        return {
          ...prev,
          accomplishments: prev.accomplishments.map((a) => (a.id === id ? updated : a)),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Accomplishment updated');
    },
    [makeAudit, notify]
  );

  const deleteAccomplishment = useCallback(
    (id: string) => {
      setState((prev) => {
        const existing = prev.accomplishments.find((a) => a.id === id);
        if (!existing) return prev;
        const audit = makeAudit(
          prev,
          'DELETE',
          'portfolio',
          'annual_accomplishments',
          id,
          `Deleted ${existing.year} accomplishment "${existing.title}"`,
          existing,
          null
        );
        return {
          ...prev,
          accomplishments: prev.accomplishments.filter((a) => a.id !== id),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });
      notify('Accomplishment removed');
    },
    [makeAudit, notify]
  );

  // Bulk Excel Imports
  const importPositions = useCallback(
    (rows: Record<string, string>[]) => {
      let importedCount = 0;
      let skippedCount = 0;

      setState((prev) => {
        const existingTitles = new Set(prev.positions.map((p) => p.title.trim().toLowerCase()));
        const added: Position[] = [];

        for (const row of rows) {
          const title = getRowField(row, 'title', 'positiontitle', 'name').trim();
          if (!title) continue;
          const normTitle = title.toLowerCase();
          if (existingTitles.has(normTitle)) {
            skippedCount++;
            continue;
          }
          existingTitles.add(normTitle);

          const level = getRowField(row, 'level', 'band', 'bandlevel') || 'L4';
          const rawRank = Number(getRowField(row, 'prioritylevel', 'priorityrank', 'priority', 'rank'));
          const priorityLevel = Number.isFinite(rawRank) && rawRank > 0 ? Math.min(200, Math.max(1, Math.round(rawRank))) : 50;
          const description = getRowField(row, 'description', 'desc');

          added.push({
            id: uid('pos'),
            title,
            level,
            priorityLevel,
            description,
          });
        }

        importedCount = added.length;
        if (added.length === 0) return prev;

        const audit = makeAudit(
          prev,
          'CREATE',
          'positions',
          'positions',
          added.map((a) => a.id).join(','),
          `Imported ${added.length} position(s) from Excel`,
          null,
          added
        );

        return {
          ...prev,
          positions: [...prev.positions, ...added],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });

      if (importedCount > 0) {
        notify(
          `Imported ${importedCount} position${importedCount === 1 ? '' : 's'}${skippedCount ? ` (${skippedCount} duplicate skipped)` : ''}`,
          'success'
        );
      } else {
        notify('No new positions imported (missing title or all duplicates).', 'warning');
      }
    },
    [makeAudit, notify]
  );

  const importStaff = useCallback(
    (rows: Record<string, string>[]) => {
      let importedCount = 0;
      let skippedCount = 0;

      setState((prev) => {
        const today = new Date().toISOString().slice(0, 10);
        const existingEmails = new Set(prev.users.map((u) => u.email.trim().toLowerCase()));
        const posByTitle = new Map(prev.positions.map((p) => [p.title.trim().toLowerCase(), p.id]));
        const roleByName = new Map(prev.roles.map((r) => [r.name.trim().toLowerCase(), r.id]));
        const fallbackRoleId =
          prev.roles.find((r) => r.id === 'role-joiner')?.id ??
          prev.roles.find((r) => r.id === 'role-staff')?.id ??
          prev.roles[0]?.id;

        interface PendingStaff {
          user: User;
          managerRef: string;
          mentorRef: string;
        }

        const pending: PendingStaff[] = [];

        for (const row of rows) {
          const fullName = getRowField(row, 'fullname', 'name', 'staffname').trim();
          const email = getRowField(row, 'email', 'workemail').trim();
          if (!fullName || !email) continue;
          const normEmail = email.toLowerCase();
          if (existingEmails.has(normEmail)) {
            skippedCount++;
            continue;
          }
          existingEmails.add(normEmail);

          const posTitle = getRowField(row, 'positiontitle', 'position', 'jobtitle').toLowerCase();
          const positionId = (posTitle && posByTitle.get(posTitle)) || prev.positions[0]?.id || '';

          const rolesRaw = getRowField(row, 'roles', 'role', 'systemroles');
          const resolvedRoleIds = rolesRaw
            ? rolesRaw
                .split(/[,;]+/)
                .map((s) => roleByName.get(s.trim().toLowerCase()))
                .filter((x): x is string => Boolean(x))
            : [];
          const roleIds = resolvedRoleIds.length > 0 ? Array.from(new Set(resolvedRoleIds)) : fallbackRoleId ? [fallbackRoleId] : [];

          const rawStart = getRowField(row, 'startdate', 'joineddate');
          const startDate = /^\d{4}-\d{2}-\d{2}$/.test(rawStart) ? rawStart : today;

          pending.push({
            user: {
              id: uid('usr'),
              fullName,
              email,
              password: getRowField(row, 'password') || 'password123',
              avatarUrl: '',
              department: getRowField(row, 'department', 'dept') || 'General',
              location: getRowField(row, 'location', 'office') || 'HQ',
              phone: getRowField(row, 'phone', 'phonenumber'),
              bio: getRowField(row, 'bio', 'notes'),
              positionId,
              managerId: null,
              mentorId: null,
              startDate,
              isActive: parseBooleanCell(getRowField(row, 'isactive', 'active'), true),
              isNewJoiner: parseBooleanCell(getRowField(row, 'isnewjoiner', 'newjoiner'), true),
              roleIds,
              onboardingCompletedIds: [],
            },
            managerRef: getRowField(row, 'manager', 'manageremail', 'managername', 'directmanager').toLowerCase(),
            mentorRef: getRowField(row, 'mentor', 'mentoremail', 'mentorname').toLowerCase(),
          });
        }

        importedCount = pending.length;
        if (pending.length === 0) return prev;

        const allUsers = [...prev.users, ...pending.map((p) => p.user)];
        const byEmail = new Map(allUsers.map((u) => [u.email.trim().toLowerCase(), u.id]));
        const byName = new Map(allUsers.map((u) => [u.fullName.trim().toLowerCase(), u.id]));

        const createdUsers: User[] = pending.map(({ user, managerRef, mentorRef }) => {
          const resolvedManager = managerRef ? byEmail.get(managerRef) ?? byName.get(managerRef) ?? null : null;
          const resolvedMentor = mentorRef ? byEmail.get(mentorRef) ?? byName.get(mentorRef) ?? null : null;
          return applyTenuredOnboardingToUser(
            {
              ...user,
              managerId: resolvedManager && resolvedManager !== user.id ? resolvedManager : null,
              mentorId: resolvedMentor && resolvedMentor !== user.id ? resolvedMentor : null,
            },
            prev.onboardingItems
          );
        });

        const autoCourses = prev.courses.filter((c) => c.autoAssignNewJoiners);
        const now = new Date().toISOString();
        const newEnrollments: Enrollment[] = [];
        for (const u of createdUsers) {
          if (!u.isNewJoiner) continue;
          for (const course of autoCourses) {
            newEnrollments.push({
              id: uid('enr'),
              userId: u.id,
              courseId: course.id,
              completedLessonIds: [],
              quizAttempts: [],
              passed: false,
              completedAt: null,
              enrolledAt: now,
            });
          }
        }

        const audit = makeAudit(
          prev,
          'CREATE',
          'staff',
          'users',
          createdUsers.map((u) => u.id).join(','),
          `Imported ${createdUsers.length} staff member(s) from Excel`,
          null,
          createdUsers
        );

        return {
          ...prev,
          users: [...prev.users, ...createdUsers],
          enrollments: [...prev.enrollments, ...newEnrollments],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });

      if (importedCount > 0) {
        notify(
          `Imported ${importedCount} staff profile${importedCount === 1 ? '' : 's'}${skippedCount ? ` (${skippedCount} duplicate skipped)` : ''}`,
          'success'
        );
      } else {
        notify('No new staff profiles imported (ensure Full Name & unique Email are provided).', 'warning');
      }
    },
    [makeAudit, notify]
  );

  const importConfigEntities = useCallback(
    (
      kind: 'customers' | 'vendors' | 'products' | 'project-roles' | 'asset-categories',
      rows: Record<string, string>[]
    ) => {
      let importedCount = 0;
      let skippedMissingVendor = 0;

      setState((prev) => {
        if (kind === 'customers') {
          const added: CustomerEntity[] = [];
          for (const row of rows) {
            const name = getRowField(row, 'name', 'customername').trim();
            if (!name) continue;
            added.push({
              id: uid('cust'),
              name,
              industry: getRowField(row, 'industry', 'sector') || 'Enterprise',
              contactEmail: getRowField(row, 'contactemail', 'email') || '',
              contacts: [],
            });
          }
          importedCount = added.length;
          if (added.length === 0) return prev;
          const audit = makeAudit(
            prev,
            'CREATE',
            'project-config',
            'customers',
            added.map((a) => a.id).join(','),
            `Imported ${added.length} customer(s) from Excel`,
            null,
            added
          );
          return { ...prev, customers: [...prev.customers, ...added], auditLogs: [audit, ...prev.auditLogs] };
        }

        if (kind === 'vendors') {
          const added: VendorEntity[] = [];
          for (const row of rows) {
            const name = getRowField(row, 'name', 'vendorname').trim();
            if (!name) continue;
            added.push({
              id: uid('vend'),
              name,
              specialty: getRowField(row, 'specialty', 'category') || 'Partner',
              contactEmail: getRowField(row, 'supportemail', 'contactemail', 'email') || '',
              contacts: [],
            });
          }
          importedCount = added.length;
          if (added.length === 0) return prev;
          const audit = makeAudit(
            prev,
            'CREATE',
            'project-config',
            'vendors',
            added.map((a) => a.id).join(','),
            `Imported ${added.length} vendor(s) from Excel`,
            null,
            added
          );
          return { ...prev, vendors: [...prev.vendors, ...added], auditLogs: [audit, ...prev.auditLogs] };
        }

        if (kind === 'project-roles') {
          const existingNames = new Set(prev.projectRoles.map((r) => r.name.trim().toLowerCase()));
          const added: ProjectRoleItem[] = [];
          for (const row of rows) {
            const name = getRowField(row, 'name', 'rolename', 'role').trim();
            if (!name || existingNames.has(name.toLowerCase())) continue;
            existingNames.add(name.toLowerCase());
            const rawRank = Number(getRowField(row, 'priority', 'prioritylevel', 'rank'));
            added.push({
              id: uid('prole'),
              name,
              priorityLevel: Number.isFinite(rawRank) && rawRank > 0 ? Math.min(100, Math.round(rawRank)) : 50,
              description: getRowField(row, 'description', 'desc'),
            });
          }
          importedCount = added.length;
          if (added.length === 0) return prev;
          const audit = makeAudit(
            prev,
            'CREATE',
            'project-config',
            'project_roles',
            added.map((a) => a.id).join(','),
            `Imported ${added.length} project role(s) from Excel`,
            null,
            added
          );
          return { ...prev, projectRoles: [...prev.projectRoles, ...added], auditLogs: [audit, ...prev.auditLogs] };
        }

        if (kind === 'asset-categories') {
          const existingNames = new Set(prev.assetCategories.map((c) => c.name.trim().toLowerCase()));
          const added: AssetCategoryItem[] = [];
          for (const row of rows) {
            const name = getRowField(row, 'name', 'category', 'categoryname').trim();
            if (!name || existingNames.has(name.toLowerCase())) continue;
            existingNames.add(name.toLowerCase());
            added.push({
              id: uid('acat'),
              name,
              description: getRowField(row, 'description', 'desc').trim(),
            });
          }
          importedCount = added.length;
          if (added.length === 0) return prev;
          const audit = makeAudit(
            prev,
            'CREATE',
            'project-config',
            'asset_categories',
            added.map((a) => a.id).join(','),
            `Imported ${added.length} asset category(ies) from Excel`,
            null,
            added
          );
          return {
            ...prev,
            assetCategories: [...prev.assetCategories, ...added],
            auditLogs: [audit, ...prev.auditLogs],
          };
        }

        const vendorByName = new Map(prev.vendors.map((v) => [v.name.trim().toLowerCase(), v.id]));
        const added: ProductEntity[] = [];
        for (const row of rows) {
          const name = getRowField(row, 'name', 'productname').trim();
          if (!name) continue;
          const vendorKey = getRowField(row, 'vendor', 'vendorname', 'supplier').trim().toLowerCase();
          const vendorId = vendorKey ? vendorByName.get(vendorKey) ?? '' : '';
          if (!vendorId) {
            skippedMissingVendor += 1;
            continue;
          }
          added.push({
            id: uid('prod'),
            name,
            vendorId,
            description: getRowField(row, 'category', 'productcategory', 'description', 'desc'),
          });
        }
        importedCount = added.length;
        if (added.length === 0) return prev;
        const audit = makeAudit(
          prev,
          'CREATE',
          'project-config',
          'products',
          added.map((a) => a.id).join(','),
          `Imported ${added.length} product(s) from Excel`,
          null,
          added
        );
        return { ...prev, products: [...prev.products, ...added], auditLogs: [audit, ...prev.auditLogs] };
      });

      const singularLabel =
        kind === 'project-roles'
          ? 'project role'
          : kind === 'asset-categories'
          ? 'asset category'
          : kind.slice(0, -1);
      if (importedCount > 0) {
        notify(
          `Imported ${importedCount} ${singularLabel}(s) from Excel${
            skippedMissingVendor > 0 ? ` (${skippedMissingVendor} skipped without matching Vendor)` : ''
          }`,
          'success'
        );
      } else if (skippedMissingVendor > 0) {
        notify('Each product must match an existing Vendor name in Project Config.', 'warning');
      } else {
        notify(`No valid ${singularLabel} rows found in spreadsheet.`, 'warning');
      }
    },
    [makeAudit, notify]
  );

  const importAssets = useCallback(
    (rows: Record<string, string>[]) => {
      let importedCount = 0;

      setState((prev) => {
        const configuredCatNames = prev.assetCategories.map((c) => c.name);
        const VALID_STATUSES: AssetStatus[] = [
          'Active',
          'In Stock',
          'Under Maintenance',
          'Retired',
          'Decommissioned',
        ];
        const customerByName = new Map(prev.customers.map((c) => [c.name.trim().toLowerCase(), c.id]));
        const vendorByName = new Map(prev.vendors.map((v) => [v.name.trim().toLowerCase(), v.id]));
        const productByName = new Map(prev.products.map((p) => [p.name.trim().toLowerCase(), p]));
        const projectByName = new Map(prev.projects.map((p) => [p.name.trim().toLowerCase(), p.id]));
        const userByEmail = new Map(prev.users.map((u) => [u.email.trim().toLowerCase(), u.id]));
        const userByName = new Map(prev.users.map((u) => [u.fullName.trim().toLowerCase(), u.id]));
        const now = new Date().toISOString();

        const added: AssetItem[] = [];
        const newCategories: AssetCategoryItem[] = [];
        const knownCatLower = new Set(configuredCatNames.map((n) => n.trim().toLowerCase()));

        rows.forEach((row, idx) => {
          const name = getRowField(row, 'name', 'assetname', 'title').trim();
          const assetTag = getRowField(row, 'assettag', 'tag', 'code').trim() || `AST-${Date.now().toString().slice(-4)}-${idx + 1}`;
          if (!name && !getRowField(row, 'assettag', 'tag')) return;

          const rawCatTrimmed = getRowField(row, 'category', 'type').trim();
          const rawCat = rawCatTrimmed.toLowerCase();
          let category: AssetCategory =
            configuredCatNames.find((c) => c.trim().toLowerCase() === rawCat) ??
            (rawCatTrimmed || configuredCatNames[0] || 'Accessory / Other');

          if (rawCatTrimmed && !knownCatLower.has(rawCat)) {
            knownCatLower.add(rawCat);
            newCategories.push({
              id: uid('acat'),
              name: rawCatTrimmed,
              description: '',
            });
          }

          const rawStatus = getRowField(row, 'status').toLowerCase();
          const status = VALID_STATUSES.find((s) => s.toLowerCase() === rawStatus) ?? 'Active';

          const prodKey = getRowField(row, 'product', 'productname').toLowerCase();
          const matchedProd = prodKey ? productByName.get(prodKey) : undefined;
          const vendKey = getRowField(row, 'vendor', 'vendorname').toLowerCase();
          const vendorId = (vendKey && vendorByName.get(vendKey)) || matchedProd?.vendorId || '';
          const productId = matchedProd && (!vendorId || matchedProd.vendorId === vendorId) ? matchedProd.id : '';

          const custKey = getRowField(row, 'customer', 'customername').toLowerCase();
          const projKey = getRowField(row, 'project', 'projectname').toLowerCase();
          const picKey = getRowField(row, 'pic', 'custodian', 'assignedto', 'owner').toLowerCase();
          const assignedUserId = (picKey && (userByEmail.get(picKey) || userByName.get(picKey))) || '';

          const rawQty = Number(getRowField(row, 'quantity', 'qty', 'units', 'count').replace(/[^0-9.-]/g, ''));
          const quantity = Number.isFinite(rawQty) && rawQty >= 1 ? Math.round(rawQty) : 1;

          const rawCost = Number(getRowField(row, 'cost', 'unitcost', 'price', 'value').replace(/[^0-9.-]/g, ''));
          const rawPurchase = getRowField(row, 'purchasedate', 'purchase');
          const rawWarranty = getRowField(row, 'warrantyenddate', 'warrantyend', 'warranty');

          added.push({
            id: uid('ast'),
            assetTag,
            name: name || assetTag,
            category,
            quantity,
            serialNumber: getRowField(row, 'serialnumber', 'serial', 'sn'),
            model: getRowField(row, 'model'),
            vendorId,
            productId,
            customerId: (custKey && customerByName.get(custKey)) || '',
            projectId: (projKey && projectByName.get(projKey)) || '',
            assignedUserId,
            location: getRowField(row, 'location', 'site'),
            purchaseDate: /^\d{4}-\d{2}-\d{2}$/.test(rawPurchase) ? rawPurchase : '',
            warrantyEndDate: /^\d{4}-\d{2}-\d{2}$/.test(rawWarranty) ? rawWarranty : '',
            cost: Number.isFinite(rawCost) && getRowField(row, 'cost', 'unitcost', 'price', 'value') !== '' ? rawCost : null,
            status,
            notes: getRowField(row, 'notes', 'remark', 'description'),
            createdAt: now,
            updatedAt: now,
          });
        });

        importedCount = added.length;
        if (added.length === 0) return prev;
        const audit = makeAudit(
          prev,
          'CREATE',
          'assets',
          'assets',
          added.map((a) => a.id).join(','),
          `Imported ${added.length} asset(s) from Excel`,
          null,
          added
        );
        return {
          ...prev,
          assetCategories:
            newCategories.length > 0
              ? [...prev.assetCategories, ...newCategories]
              : prev.assetCategories,
          assets: [...added, ...prev.assets],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });

      if (importedCount > 0) {
        notify(`Imported ${importedCount} asset${importedCount === 1 ? '' : 's'} from Excel`, 'success');
      } else {
        notify('No valid asset rows found in spreadsheet.', 'warning');
      }
    },
    [makeAudit, notify]
  );

  const importAmcContracts = useCallback(
    (rows: Record<string, string>[]) => {
      let importedCount = 0;

      setState((prev) => {
        const VALID_SLAS: AmcCoverageLevel[] = ['24x7', '8x5 NBD', 'Preventive + On-Call', 'Software Support'];
        const VALID_STATUSES: AmcStatus[] = ['Active', 'Expiring Soon', 'Expired', 'Pending Renewal', 'Cancelled'];
        const customerByName = new Map(prev.customers.map((c) => [c.name.trim().toLowerCase(), c.id]));
        const vendorByName = new Map(prev.vendors.map((v) => [v.name.trim().toLowerCase(), v.id]));
        const productByName = new Map(prev.products.map((p) => [p.name.trim().toLowerCase(), p]));
        const projectByName = new Map(prev.projects.map((p) => [p.name.trim().toLowerCase(), p.id]));
        const assetByTag = new Map(prev.assets.map((a) => [a.assetTag.trim().toLowerCase(), a.id]));
        const assetByName = new Map(prev.assets.map((a) => [a.name.trim().toLowerCase(), a.id]));
        const userByEmail = new Map(prev.users.map((u) => [u.email.trim().toLowerCase(), u.id]));
        const userByName = new Map(prev.users.map((u) => [u.fullName.trim().toLowerCase(), u.id]));
        const today = new Date().toISOString().slice(0, 10);
        const nextYear = new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
        const now = new Date().toISOString();

        const added: AmcContract[] = [];
        rows.forEach((row, idx) => {
          const title = getRowField(row, 'title', 'contracttitle', 'name').trim();
          const contractNumber = getRowField(row, 'contractnumber', 'contractno', 'ref').trim() || `AMC-${Date.now().toString().slice(-4)}-${idx + 1}`;
          if (!title && !getRowField(row, 'contractnumber', 'contractno')) return;

          const prodKey = getRowField(row, 'product', 'productname').toLowerCase();
          const matchedProd = prodKey ? productByName.get(prodKey) : undefined;
          const vendKey = getRowField(row, 'vendor', 'vendorname').toLowerCase();
          const vendorId = (vendKey && vendorByName.get(vendKey)) || matchedProd?.vendorId || '';
          const productId = matchedProd && (!vendorId || matchedProd.vendorId === vendorId) ? matchedProd.id : '';

          const custKey = getRowField(row, 'customer', 'customername').toLowerCase();
          const projKey = getRowField(row, 'project', 'projectname').toLowerCase();
          const picKey = getRowField(row, 'pic', 'owner', 'assignedto').toLowerCase();
          const picUserId = (picKey && (userByEmail.get(picKey) || userByName.get(picKey))) || prev.currentUserId;

          const rawAssets = getRowField(row, 'assets', 'assettags', 'coveredassets');
          const assetIds = rawAssets
            ? Array.from(
                new Set(
                  rawAssets
                    .split(/[;,]+/)
                    .map((s) => s.trim().toLowerCase())
                    .map((k) => assetByTag.get(k) || assetByName.get(k))
                    .filter((x): x is string => Boolean(x))
                )
              )
            : [];

          const rawSla = getRowField(row, 'slatier', 'sla', 'coverage').toLowerCase();
          const slaTier = VALID_SLAS.find((s) => s.toLowerCase() === rawSla) ?? '8x5 NBD';
          const rawStatus = getRowField(row, 'status').toLowerCase();
          const status = VALID_STATUSES.find((s) => s.toLowerCase() === rawStatus) ?? 'Active';
          const rawStart = getRowField(row, 'startdate', 'start');
          const rawEnd = getRowField(row, 'enddate', 'end', 'expirydate');
          const rawValue = Number(getRowField(row, 'contractvalue', 'value', 'amount').replace(/[^0-9.-]/g, ''));

          added.push({
            id: uid('amc'),
            contractNumber,
            title: title || contractNumber,
            customerId: (custKey && customerByName.get(custKey)) || '',
            vendorId,
            productId,
            projectId: (projKey && projectByName.get(projKey)) || '',
            assetIds,
            picUserId,
            startDate: /^\d{4}-\d{2}-\d{2}$/.test(rawStart) ? rawStart : today,
            endDate: /^\d{4}-\d{2}-\d{2}$/.test(rawEnd) ? rawEnd : nextYear,
            contractValue: Number.isFinite(rawValue) && getRowField(row, 'contractvalue', 'value', 'amount') !== '' ? rawValue : null,
            slaTier,
            status,
            autoRenew: parseBooleanCell(getRowField(row, 'autorenew', 'renew'), false),
            notes: getRowField(row, 'notes', 'remark', 'description'),
            createdAt: now,
            updatedAt: now,
          });
        });

        importedCount = added.length;
        if (added.length === 0) return prev;
        const audit = makeAudit(
          prev,
          'CREATE',
          'amc',
          'amc_contracts',
          added.map((a) => a.id).join(','),
          `Imported ${added.length} AMC contract(s) from Excel`,
          null,
          added
        );
        return { ...prev, amcContracts: [...added, ...prev.amcContracts], auditLogs: [audit, ...prev.auditLogs] };
      });

      if (importedCount > 0) {
        notify(`Imported ${importedCount} AMC contract${importedCount === 1 ? '' : 's'} from Excel`, 'success');
      } else {
        notify('No valid AMC contract rows found in spreadsheet.', 'warning');
      }
    },
    [makeAudit, notify]
  );

  const importProjects = useCallback(
    (rows: Record<string, string>[]) => {
      let importedCount = 0;

      setState((prev) => {
        const today = new Date().toISOString().slice(0, 10);
        const defaultDue = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
        const actor = prev.users.find((u) => u.id === prev.currentUserId) ?? prev.users[0];
        const customerByName = new Map(prev.customers.map((c) => [c.name.trim().toLowerCase(), c.id]));
        const vendorByName = new Map(prev.vendors.map((v) => [v.name.trim().toLowerCase(), v.id]));
        const productByName = new Map<string, ProductEntity>();
        for (const p of prev.products) {
          productByName.set(p.name.trim().toLowerCase(), p);
        }

        const VALID_TYPES: ProjectType[] = ['Presales', 'Implement', 'Support'];
        const VALID_STATUSES: Project['status'][] = ['Planning', 'Active', 'On Hold', 'Completed'];
        const VALID_PRIORITIES: Project['priority'][] = ['Low', 'Medium', 'High', 'Critical'];

        const added: Project[] = [];
        for (const row of rows) {
          const name = getRowField(row, 'name', 'projectname', 'title').trim();
          if (!name) continue;

          const rawType = getRowField(row, 'type', 'projecttype').toLowerCase();
          const projectType = VALID_TYPES.find((t) => t.toLowerCase() === rawType) ?? 'Implement';

          const rawStatus = getRowField(row, 'status').toLowerCase();
          const status = VALID_STATUSES.find((s) => s.toLowerCase() === rawStatus) ?? 'Active';

          const rawPriority = getRowField(row, 'priority').toLowerCase();
          const priority = VALID_PRIORITIES.find((p) => p.toLowerCase() === rawPriority) ?? 'Medium';

          const rawStart = getRowField(row, 'startdate');
          const rawDue = getRowField(row, 'duedate', 'enddate');
          const startDate = /^\d{4}-\d{2}-\d{2}$/.test(rawStart) ? rawStart : today;
          const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDue) ? rawDue : defaultDue;

          const custKey = getRowField(row, 'customer', 'customername').toLowerCase();
          const vendKey = getRowField(row, 'vendor', 'vendorname').toLowerCase();
          const prodKey = getRowField(row, 'product', 'productname').toLowerCase();

          const matchedProduct = prodKey ? productByName.get(prodKey) : undefined;
          const vendorId =
            (vendKey && vendorByName.get(vendKey)) ||
            matchedProduct?.vendorId ||
            prev.vendors[0]?.id ||
            '';
          const productId =
            matchedProduct && (!vendorId || matchedProduct.vendorId === vendorId)
              ? matchedProduct.id
              : prev.products.find((p) => p.vendorId === vendorId)?.id ?? '';

          added.push({
            id: uid('proj'),
            name,
            description: getRowField(row, 'description', 'desc'),
            projectType,
            status,
            priority,
            startDate,
            dueDate,
            ownerId: actor?.id ?? prev.currentUserId,
            customerId: (custKey && customerByName.get(custKey)) || prev.customers[0]?.id || '',
            vendorId,
            productId,
            pms: actor
              ? [
                  {
                    id: uid('pm'),
                    userId: actor.id,
                    name: actor.fullName,
                    email: actor.email,
                    category: 'Internal (eCam)',
                  },
                ]
              : [],
            memberIds: actor ? [actor.id] : [],
            archived: false,
            isTemplate: false,
            visibleColumns: ['status', 'priority', 'assignee', 'startDate', 'dueDate', 'dependencies', 'attachments'],
            createdAt: new Date().toISOString(),
          });
        }

        importedCount = added.length;
        if (added.length === 0) return prev;

        const audit = makeAudit(
          prev,
          'CREATE',
          'projects',
          'projects',
          added.map((a) => a.id).join(','),
          `Imported ${added.length} project(s) from Excel`,
          null,
          added
        );

        return {
          ...prev,
          projects: [...added, ...prev.projects],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });

      if (importedCount > 0) {
        notify(`Imported ${importedCount} project${importedCount === 1 ? '' : 's'}`, 'success');
      } else {
        notify('No valid projects found in spreadsheet.', 'warning');
      }
    },
    [makeAudit, notify]
  );

  const importTasks = useCallback(
    (projectId: string, rows: Record<string, string>[]) => {
      let importedCount = 0;

      setState((prev) => {
        const project = prev.projects.find((p) => p.id === projectId);
        if (!project) return prev;

        const existingProjectTasks = prev.tasks.filter((t) => t.projectId === projectId && !t.archived);
        const byEmail = new Map(prev.users.map((u) => [u.email.trim().toLowerCase(), u.id]));
        const byName = new Map(prev.users.map((u) => [u.fullName.trim().toLowerCase(), u.id]));

        const VALID_PRIORITIES: Task['priority'][] = ['Low', 'Medium', 'High', 'Critical'];
        const normalizeStatus = (raw: string): Task['status'] => {
          const s = raw.trim().toLowerCase();
          if (s === 'in progress' || s === 'inprogress' || s === 'progress') return 'in progress';
          if (s === 'done' || s === 'completed' || s === 'complete') return 'done';
          if (s === 'blocked') return 'blocked';
          return 'todo';
        };

        interface PendingTask {
          task: Task;
          parentRef: string;
          predRefs: string[];
        }

        const pending: PendingTask[] = [];
        const baseOrder = existingProjectTasks.length;

        rows.forEach((row, idx) => {
          const title = getRowField(row, 'title', 'tasktitle', 'name').trim();
          if (!title) return;

          const assigneeRef = getRowField(row, 'assignee', 'assigneeemail', 'assigneename', 'pic').toLowerCase();
          const assigneeId = assigneeRef ? byEmail.get(assigneeRef) ?? byName.get(assigneeRef) ?? null : null;

          const rawStart = getRowField(row, 'startdate');
          const rawDue = getRowField(row, 'duedate', 'enddate');
          const startDate = /^\d{4}-\d{2}-\d{2}$/.test(rawStart) ? rawStart : project.startDate;
          const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDue) ? rawDue : project.dueDate;

          const rawPriority = getRowField(row, 'priority').toLowerCase();
          const priority = VALID_PRIORITIES.find((p) => p.toLowerCase() === rawPriority) ?? 'Medium';

          const parentRef = getRowField(row, 'parenttask', 'parent', 'parenttasktitle').trim().toLowerCase();
          const predRaw = getRowField(row, 'predecessors', 'predecessortitles', 'dependencies');
          const predRefs = predRaw
            ? predRaw
                .split(/[;,]+/)
                .map((s) => s.trim().toLowerCase())
                .filter(Boolean)
            : [];

          const normalizedStatus = normalizeStatus(getRowField(row, 'status'));
          const nowIso = new Date().toISOString();
          pending.push({
            task: {
              id: uid('tsk'),
              projectId,
              parentId: null,
              title,
              description: getRowField(row, 'description', 'desc'),
              assigneeId,
              startDate,
              dueDate,
              status: normalizedStatus,
              priority,
              predecessorIds: [],
              attachments: [],
              archived: false,
              order: baseOrder + idx + 1,
              completedAt: normalizedStatus === 'done' ? nowIso.slice(0, 10) : null,
              updatedAt: nowIso,
            },
            parentRef,
            predRefs,
          });
        });

        importedCount = pending.length;
        if (pending.length === 0) return prev;

        const titleToId = new Map<string, string>();
        for (const t of existingProjectTasks) {
          titleToId.set(t.title.trim().toLowerCase(), t.id);
        }
        for (const p of pending) {
          titleToId.set(p.task.title.trim().toLowerCase(), p.task.id);
        }

        const added: Task[] = pending.map(({ task, parentRef, predRefs }) => {
          const parentId = parentRef ? titleToId.get(parentRef) ?? null : null;
          const predecessorIds = predRefs
            .map((ref) => titleToId.get(ref))
            .filter((id): id is string => Boolean(id) && id !== task.id);
          return {
            ...task,
            parentId: parentId && parentId !== task.id ? parentId : null,
            predecessorIds: Array.from(new Set(predecessorIds)),
          };
        });

        const audit = makeAudit(
          prev,
          'CREATE',
          'projects',
          'tasks',
          added.map((a) => a.id).join(','),
          `Imported ${added.length} task(s) into "${project.name}" from Excel`,
          null,
          added
        );

        return {
          ...prev,
          tasks: [...prev.tasks, ...added],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });

      if (importedCount > 0) {
        notify(`Imported ${importedCount} task${importedCount === 1 ? '' : 's'} into project`, 'success');
      } else {
        notify('No valid task rows found in spreadsheet.', 'warning');
      }
    },
    [makeAudit, notify]
  );

  const importOnboardingItems = useCallback(
    (rows: Record<string, string>[]) => {
      let importedCount = 0;

      setState((prev) => {
        const VALID_CATS: OnboardingChecklistItem['category'][] = [
          'IT & Access',
          'HR & Compliance',
          'Team & Tooling',
          'Architecture',
        ];
        const added: OnboardingChecklistItem[] = [];
        const baseOrder = prev.onboardingItems.length;

        rows.forEach((row, idx) => {
          const title = getRowField(row, 'title', 'task', 'step', 'name').trim();
          if (!title) return;
          const rawCat = getRowField(row, 'category').toLowerCase();
          const category =
            VALID_CATS.find((c) => c.toLowerCase() === rawCat) ??
            (rawCat.includes('it') ? 'IT & Access' : rawCat.includes('hr') ? 'HR & Compliance' : rawCat.includes('arch') ? 'Architecture' : 'Team & Tooling');
          const rawOrder = Number(getRowField(row, 'order', 'sortorder'));

          added.push({
            id: uid('ob'),
            title,
            description: getRowField(row, 'description', 'desc') || 'Required department onboarding step.',
            category,
            order: Number.isFinite(rawOrder) && rawOrder > 0 ? Math.round(rawOrder) : baseOrder + idx + 1,
          });
        });

        importedCount = added.length;
        if (added.length === 0) return prev;

        const audit = makeAudit(
          prev,
          'CREATE',
          'onboarding',
          'onboarding_items',
          added.map((a) => a.id).join(','),
          `Imported ${added.length} onboarding checklist step(s) from Excel`,
          null,
          added
        );

        const nextOnboardingItems = [...prev.onboardingItems, ...added];
        return {
          ...prev,
          onboardingItems: nextOnboardingItems,
          users: applyTenuredOnboardingToUsers(prev.users, nextOnboardingItems),
          auditLogs: [audit, ...prev.auditLogs],
        };
      });

      if (importedCount > 0) {
        notify(`Imported ${importedCount} onboarding step${importedCount === 1 ? '' : 's'}`, 'success');
      } else {
        notify('No valid onboarding checklist rows found in spreadsheet.', 'warning');
      }
    },
    [makeAudit, notify]
  );

  const importAnnouncements = useCallback(
    (rows: Record<string, string>[]) => {
      let importedCount = 0;

      setState((prev) => {
        const VALID_CATS: Announcement['category'][] = ['General', 'Policy', 'Release', 'Culture'];
        const added: Announcement[] = [];
        const now = new Date().toISOString();

        for (const row of rows) {
          const title = getRowField(row, 'headline', 'title', 'subject').trim();
          const body = getRowField(row, 'message', 'body', 'content', 'description').trim();
          if (!title || !body) continue;

          const rawCat = getRowField(row, 'category').toLowerCase();
          const category = VALID_CATS.find((c) => c.toLowerCase() === rawCat) ?? 'General';

          added.push({
            id: uid('ann'),
            title,
            body,
            category,
            pinned: parseBooleanCell(getRowField(row, 'pinned', 'pin'), true),
            active: parseBooleanCell(getRowField(row, 'active'), true),
            authorId: prev.currentUserId,
            createdAt: now,
          });
        }

        importedCount = added.length;
        if (added.length === 0) return prev;

        const audit = makeAudit(
          prev,
          'CREATE',
          'announcements',
          'announcements',
          added.map((a) => a.id).join(','),
          `Imported ${added.length} announcement(s) from Excel`,
          null,
          added
        );

        return {
          ...prev,
          announcements: [...added, ...prev.announcements],
          auditLogs: [audit, ...prev.auditLogs],
        };
      });

      if (importedCount > 0) {
        notify(`Imported ${importedCount} announcement${importedCount === 1 ? '' : 's'}`, 'success');
      } else {
        notify('No valid announcements found (ensure Headline & Message columns are filled).', 'warning');
      }
    },
    [makeAudit, notify]
  );

  const value: AppContextValue = {
    state,
    currentUser,
    toasts,
    dismissToast,
    notify,
    isCloudHydrating,
    cloudStatus,
    lastCloudSyncAt,
    pushLocalToCloud,
    pullCloudToLocal,
    getPerm,
    canView,
    canEdit,
    login,
    logout,
    updateBranding,
    toggleTheme,
    resetDemoData,
    createRole,
    updateRole,
    deleteRole,
    createPosition,
    updatePosition,
    deletePosition,
    createStaff,
    updateStaff,
    deleteStaff,
    updateOwnProfile,
    createVacantRole,
    deleteVacantRole,
    assignStaffToVacantRole,
    restoreOrgUndoSnapshot,
    toggleOnboardingItem,
    createOnboardingItem,
    deleteOnboardingItem,
    createAnnouncement,
    updateAnnouncement,
    deleteAnnouncement,
    createCustomer,
    updateCustomer,
    deleteCustomer,
    createVendor,
    updateVendor,
    deleteVendor,
    createProduct,
    updateProduct,
    deleteProduct,
    createProjectRole,
    updateProjectRole,
    deleteProjectRole,
    createAssetCategory,
    updateAssetCategory,
    deleteAssetCategory,
    createAsset,
    updateAsset,
    deleteAsset,
    createAmcContract,
    updateAmcContract,
    deleteAmcContract,
    renewAmcContract,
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
    updateProjectVisibleColumns,
    createTask,
    updateTask,
    deleteTask,
    duplicateTask,
    bulkUpdateTasks,
    createCourse,
    updateCourse,
    deleteCourse,
    enrollInCourse,
    toggleLessonCompletion,
    submitQuizAttempt,
    createProductHolding,
    createProductHoldingsBatch,
    updateProductHolding,
    deleteProductHolding,
    createAccomplishment,
    updateAccomplishment,
    deleteAccomplishment,
    importPositions,
    importStaff,
    importConfigEntities,
    importAssets,
    importAmcContracts,
    importProjects,
    importTasks,
    importOnboardingItems,
    importAnnouncements,
  };

  return <AppStoreContext.Provider value={value}>{children}</AppStoreContext.Provider>;
};

export function useAppStore() {
  const ctx = useContext(AppStoreContext);
  if (!ctx) throw new Error('useAppStore must be used inside AppProvider');
  return ctx;
}
