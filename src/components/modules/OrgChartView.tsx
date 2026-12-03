import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toJpeg } from 'html-to-image';
import { jsPDF } from 'jspdf';
import {
  AlertTriangle,
  Download,
  FileImage,
  FileText,
  Mail,
  MapPin,
  Maximize2,
  Minus,
  Pencil,
  Phone,
  Plus,
  RotateCcw,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { Position, User, VacantRole } from '../../types';
import { compareUsersByRankAndJoinDate, sortUsersByRankAndJoinDate } from '../../utils/orgSort';
import { fitPortraitUrlToSquare } from '../../utils/imageUpload';
import { UserAvatar } from '../common/UserAvatar';

const PHOTO_SIZE = 64;
const NODE_WIDTH = 168;
const NODE_HEIGHT = 148;
const CARD_TOP_PAD = 10;
const AVATAR_CENTER_OFFSET_Y = CARD_TOP_PAD + PHOTO_SIZE / 2; // 42px

const H_GAP = 32;
const V_GAP_TOP = 54;
const V_GAP_CHAIN = 22;
const STACK_INDENT = 28;
const RAIL_GAP = 22;
const GRID_COL_GAP = 32;

// A4 Landscape 1.414:1 base dimensions with equal 48px margins on all sides
const CANVAS_MARGIN = 48;
const A4_BASE_WIDTH = 1684;
const A4_BASE_HEIGHT = 1190;
const BANNER_HEIGHT = 64;
const TREE_START_Y = CANVAS_MARGIN + BANNER_HEIGHT + 32; // 144px

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2.5;

type TreeEntry =
  | { kind: 'user'; id: string; user: User; position: Position | undefined }
  | { kind: 'vacant'; id: string; vacant: VacantRole };

interface TreeNode {
  entry: TreeEntry;
  children: TreeNode[];
  depth: number;
  teamSize: number;
  relLeft: number;
  relRight: number;
  subtreeWidth: number;
  subtreeHeight: number;
  x: number;
  y: number;
}

type EdgeSpec =
  | {
      id: string;
      kind: 'orthogonal-down';
      fromX: number;
      fromY: number;
      midY: number;
      toX: number;
      toY: number;
    }
  | {
      id: string;
      kind: 'straight-down';
      x: number;
      fromY: number;
      toY: number;
    }
  | {
      id: string;
      kind: 'chain-spine';
      x: number;
      fromY: number;
      toY: number;
    }
  | {
      id: string;
      kind: 'chain-branch';
      fromX: number;
      toX: number;
      y: number;
    }
  | {
      id: string;
      kind: 'mentor';
      fromX: number;
      fromY: number;
      toX: number;
      toY: number;
      mentorName: string;
    };

interface UndoEntry {
  id: string;
  label: string;
  managerLinks: Record<string, string | null>;
  vacantRoles: VacantRole[];
}

interface DragSession {
  userId: string;
  startX: number;
  startY: number;
  clientX: number;
  clientY: number;
  active: boolean;
}

type HoverTarget =
  | { kind: 'user'; id: string; valid: boolean }
  | { kind: 'vacant'; id: string; valid: boolean }
  | null;

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function orderCenterOutward<T>(sortedDescending: T[]): T[] {
  const result: T[] = [];
  sortedDescending.forEach((item, index) => {
    if (index === 0) {
      result.push(item);
    } else if (index % 2 === 1) {
      result.push(item);
    } else {
      result.unshift(item);
    }
  });
  return result;
}

function collectDescendantIds(userId: string, users: User[]): Set<string> {
  const activeUsers = users.filter((u) => u.isActive);
  const childrenByMgr = new Map<string, string[]>();
  for (const u of activeUsers) {
    if (u.managerId && u.managerId !== u.id) {
      const arr = childrenByMgr.get(u.managerId) ?? [];
      arr.push(u.id);
      childrenByMgr.set(u.managerId, arr);
    }
  }
  const descendants = new Set<string>();
  const queue = [userId];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    const kids = childrenByMgr.get(curr) ?? [];
    for (const k of kids) {
      if (!descendants.has(k) && k !== userId) {
        descendants.add(k);
        queue.push(k);
      }
    }
  }
  return descendants;
}

function buildOrgLayout(users: User[], vacantRoles: VacantRole[], positions: Position[]) {
  const activeUsers = users.filter((u) => u.isActive);
  if (activeUsers.length === 0 && vacantRoles.length === 0) {
    return {
      nodes: [] as TreeNode[],
      edges: [] as EdgeSpec[],
      width: A4_BASE_WIDTH,
      height: A4_BASE_HEIGHT,
      nodeMap: new Map<string, TreeNode>(),
    };
  }

  const activeMap = new Map<string, User>(activeUsers.map((u) => [u.id, u]));
  const posMap = new Map<string, Position>(positions.map((p) => [p.id, p]));

  // Cycle detection: trace managerId chains and break cycles deterministically
  const brokenCycleRoots = new Set<string>();
  const globalVisited = new Set<string>();

  for (const user of activeUsers) {
    if (globalVisited.has(user.id)) continue;
    const path: string[] = [];
    const pathSet = new Set<string>();
    let curr: User | undefined = user;
    while (curr && curr.managerId && activeMap.has(curr.managerId)) {
      if (pathSet.has(curr.id)) {
        const cycleStartIdx = path.indexOf(curr.id);
        const cycleIds = path.slice(cycleStartIdx);
        cycleIds.sort((aId, bId) =>
          compareUsersByRankAndJoinDate(activeMap.get(aId)!, activeMap.get(bId)!, posMap)
        );
        brokenCycleRoots.add(cycleIds[0]);
        break;
      }
      if (globalVisited.has(curr.id)) break;
      path.push(curr.id);
      pathSet.add(curr.id);
      curr = activeMap.get(curr.managerId);
    }
    for (const id of path) globalVisited.add(id);
  }

  const getEffectiveManagerId = (managerId: string | null, selfId?: string): string | null => {
    if (selfId && brokenCycleRoots.has(selfId)) return null;
    if (managerId && activeMap.has(managerId) && managerId !== selfId) {
      return managerId;
    }
    return null;
  };

  const userChildrenMap = new Map<string | null, User[]>();
  for (const u of activeUsers) {
    const mgrId = getEffectiveManagerId(u.managerId, u.id);
    const list = userChildrenMap.get(mgrId) ?? [];
    list.push(u);
    userChildrenMap.set(mgrId, list);
  }

  const vacantChildrenMap = new Map<string | null, VacantRole[]>();
  for (const v of vacantRoles) {
    const mgrId = getEffectiveManagerId(v.managerId);
    const list = vacantChildrenMap.get(mgrId) ?? [];
    list.push(v);
    vacantChildrenMap.set(mgrId, list);
  }

  const sortSiblings = (siblings: User[]): User[] =>
    [...siblings].sort((a, b) => compareUsersByRankAndJoinDate(a, b, posMap));

  const sortVacants = (items: VacantRole[]): VacantRole[] =>
    [...items].sort((a, b) => a.title.localeCompare(b.title));

  // Build nodes bottom-up with balanced 2-column sub-grids for >=4 direct reports
  // and center-outward Tier-2 column ordering under root nodes.
  const buildNode = (entry: TreeEntry, depth: number, visitedInBranch: Set<string>): TreeNode => {
    if (entry.kind === 'vacant') {
      return {
        entry,
        children: [],
        depth,
        teamSize: 1,
        relLeft: 0,
        relRight: NODE_WIDTH,
        subtreeWidth: NODE_WIDTH,
        subtreeHeight: NODE_HEIGHT,
        x: 0,
        y: 0,
      };
    }

    visitedInBranch.add(entry.user.id);
    const rawUserKids = (userChildrenMap.get(entry.user.id) ?? []).filter(
      (k) => !visitedInBranch.has(k.id)
    );
    const orderedUserKids = sortSiblings(rawUserKids);
    const orderedVacantKids = sortVacants(vacantChildrenMap.get(entry.user.id) ?? []);

    const rawChildNodes: TreeNode[] = [
      ...orderedUserKids.map((k) =>
        buildNode(
          { kind: 'user', id: k.id, user: k, position: posMap.get(k.positionId) },
          depth + 1,
          new Set(visitedInBranch)
        )
      ),
      ...orderedVacantKids.map((v) =>
        buildNode({ kind: 'vacant', id: v.id, vacant: v }, depth + 1, new Set(visitedInBranch))
      ),
    ];

    // Symmetrical Column Balancing: under Department Head (depth 0), sort Tier-2 columns
    // descending by total team size and arrange center-outward.
    const children =
      depth === 0 && rawChildNodes.length > 1
        ? orderCenterOutward(
            [...rawChildNodes].sort((a, b) => {
              if (b.teamSize !== a.teamSize) return b.teamSize - a.teamSize;
              if (a.entry.kind !== b.entry.kind) return a.entry.kind === 'user' ? -1 : 1;
              if (a.entry.kind === 'user' && b.entry.kind === 'user') {
                return compareUsersByRankAndJoinDate(a.entry.user, b.entry.user, posMap);
              }
              return 0;
            })
          )
        : rawChildNodes;

    const teamSize = 1 + children.reduce((sum, c) => sum + c.teamSize, 0);

    if (depth === 0) {
      const childrenWidth =
        children.length > 0
          ? children.reduce((sum, c) => sum + c.subtreeWidth, 0) + H_GAP * (children.length - 1)
          : 0;
      const subtreeWidth = Math.max(NODE_WIDTH, childrenWidth);
      const maxChildHeight = children.reduce((m, c) => Math.max(m, c.subtreeHeight), 0);
      const subtreeHeight =
        children.length > 0 ? NODE_HEIGHT + V_GAP_TOP + maxChildHeight : NODE_HEIGHT;

      return {
        entry,
        children,
        depth,
        teamSize,
        relLeft: 0,
        relRight: subtreeWidth,
        subtreeWidth,
        subtreeHeight,
        x: 0,
        y: TREE_START_Y,
      };
    }

    if (children.length === 0) {
      return {
        entry,
        children,
        depth,
        teamSize,
        relLeft: 0,
        relRight: NODE_WIDTH,
        subtreeWidth: NODE_WIDTH,
        subtreeHeight: NODE_HEIGHT,
        x: 0,
        y: 0,
      };
    }

    // Max Stack Depth rule: >= 4 direct reports use a balanced 2-column sub-grid
    // straddling the central vertical spine under the supervisor.
    if (children.length >= 4) {
      const spineRelX = NODE_WIDTH / 2;
      let relLeft = 0;
      let relRight = NODE_WIDTH;
      let totalHeight = NODE_HEIGHT;

      for (let i = 0; i < children.length; i += 2) {
        const leftChild = children[i];
        const rightChild = children[i + 1];
        const leftCardRelX = spineRelX - GRID_COL_GAP / 2 - leftChild.relRight;
        relLeft = Math.min(relLeft, leftCardRelX + leftChild.relLeft);
        let rowHeight = leftChild.subtreeHeight;

        if (rightChild) {
          const rightCardRelX = spineRelX + GRID_COL_GAP / 2 - rightChild.relLeft;
          relRight = Math.max(relRight, rightCardRelX + rightChild.relRight);
          rowHeight = Math.max(rowHeight, rightChild.subtreeHeight);
        }
        totalHeight += V_GAP_CHAIN + rowHeight;
      }

      return {
        entry,
        children,
        depth,
        teamSize,
        relLeft,
        relRight,
        subtreeWidth: relRight - relLeft,
        subtreeHeight: totalHeight,
        x: 0,
        y: 0,
      };
    }

    // 1..3 direct reports: vertical stack <= 3 tiers
    const useRail = children.length >= 2;
    const childIndent = useRail ? STACK_INDENT : 0;
    let relLeft = 0;
    let relRight = NODE_WIDTH;
    let totalHeight = NODE_HEIGHT;

    for (const child of children) {
      relLeft = Math.min(relLeft, childIndent + child.relLeft);
      relRight = Math.max(relRight, childIndent + child.relRight);
      totalHeight += V_GAP_CHAIN + child.subtreeHeight;
    }

    return {
      entry,
      children,
      depth,
      teamSize,
      relLeft,
      relRight,
      subtreeWidth: relRight - relLeft,
      subtreeHeight: totalHeight,
      x: 0,
      y: 0,
    };
  };

  const rootEntries: TreeEntry[] = [
    ...sortSiblings(userChildrenMap.get(null) ?? []).map((u) => ({
      kind: 'user' as const,
      id: u.id,
      user: u,
      position: posMap.get(u.positionId),
    })),
    ...sortVacants(vacantChildrenMap.get(null) ?? []).map((v) => ({
      kind: 'vacant' as const,
      id: v.id,
      vacant: v,
    })),
  ];

  const rootNodes = rootEntries.map((r) => buildNode(r, 0, new Set()));

  const assignSubtreePositions = (node: TreeNode, nodeX: number, nodeY: number) => {
    node.x = nodeX;
    node.y = nodeY;
    if (node.children.length === 0) return;

    if (node.children.length >= 4) {
      const spineX = nodeX + NODE_WIDTH / 2;
      let cursorY = nodeY + NODE_HEIGHT + V_GAP_CHAIN;

      for (let i = 0; i < node.children.length; i += 2) {
        const leftChild = node.children[i];
        const rightChild = node.children[i + 1];
        const leftX = spineX - GRID_COL_GAP / 2 - leftChild.relRight;
        assignSubtreePositions(leftChild, leftX, cursorY);

        let rowHeight = leftChild.subtreeHeight;
        if (rightChild) {
          const rightX = spineX + GRID_COL_GAP / 2 - rightChild.relLeft;
          assignSubtreePositions(rightChild, rightX, cursorY);
          rowHeight = Math.max(rowHeight, rightChild.subtreeHeight);
        }
        cursorY += rowHeight + V_GAP_CHAIN;
      }
      return;
    }

    const useRail = node.children.length >= 2;
    const childX = nodeX + (useRail ? STACK_INDENT : 0);
    let cursorY = nodeY + NODE_HEIGHT + V_GAP_CHAIN;

    for (const child of node.children) {
      assignSubtreePositions(child, childX, cursorY);
      cursorY += child.subtreeHeight + V_GAP_CHAIN;
    }
  };

  const assignRootPositions = (root: TreeNode, startX: number) => {
    root.y = TREE_START_Y;
    if (root.children.length === 0) {
      root.x = startX + (root.subtreeWidth - NODE_WIDTH) / 2;
      return;
    }

    const totalKidsWidth =
      root.children.reduce((sum, c) => sum + c.subtreeWidth, 0) + H_GAP * (root.children.length - 1);
    let cursorX = startX + (root.subtreeWidth - totalKidsWidth) / 2;
    const childY = TREE_START_Y + NODE_HEIGHT + V_GAP_TOP;

    for (const child of root.children) {
      assignSubtreePositions(child, cursorX - child.relLeft, childY);
      cursorX += child.subtreeWidth + H_GAP;
    }

    // Center root node over its own subtree span so it aligns with the
    // centered "Department Structure" title regardless of asymmetric child widths.
    root.x = startX + (root.subtreeWidth - NODE_WIDTH) / 2;
  };

  const totalRootsWidth =
    rootNodes.reduce((sum, r) => sum + r.subtreeWidth, 0) + H_GAP * Math.max(0, rootNodes.length - 1);

  // Measure preliminary height to determine A4 Landscape (1.414:1) canvas with equal 48px margins
  let tempCursor = CANVAS_MARGIN;
  for (const r of rootNodes) {
    assignRootPositions(r, tempCursor);
    tempCursor += r.subtreeWidth + H_GAP;
  }

  let rawMaxBottom = TREE_START_Y + NODE_HEIGHT;
  const scanHeight = (node: TreeNode) => {
    rawMaxBottom = Math.max(rawMaxBottom, node.y + NODE_HEIGHT);
    for (const c of node.children) scanHeight(c);
  };
  for (const r of rootNodes) scanHeight(r);

  const minWidth = Math.max(A4_BASE_WIDTH, totalRootsWidth + CANVAS_MARGIN * 2);
  const minHeight = Math.max(A4_BASE_HEIGHT, rawMaxBottom + CANVAS_MARGIN);
  const canvasWidth = Math.max(minWidth, Math.round(minHeight * Math.SQRT2));
  const canvasHeight = Math.round(canvasWidth / Math.SQRT2);

  // Center horizontally inside the A4 Landscape frame while preserving >= 48px margins
  const forestStartX = Math.max(CANVAS_MARGIN, Math.round((canvasWidth - totalRootsWidth) / 2));
  let rootCursor = forestStartX;
  for (const r of rootNodes) {
    assignRootPositions(r, rootCursor);
    rootCursor += r.subtreeWidth + H_GAP;
  }

  // Keep a single root node strictly aligned on the exact canvas centerline
  // directly beneath the centered "Department Structure" title.
  if (rootNodes.length === 1) {
    rootNodes[0].x = Math.round(canvasWidth / 2 - NODE_WIDTH / 2);
  }

  const flatNodes: TreeNode[] = [];
  const nodeMap = new Map<string, TreeNode>();

  const collect = (node: TreeNode) => {
    flatNodes.push(node);
    nodeMap.set(node.entry.id, node);
    for (const c of node.children) collect(c);
  };
  for (const r of rootNodes) collect(r);

  const edges: EdgeSpec[] = [];

  for (const node of flatNodes) {
    if (node.children.length === 0) continue;

    if (node.depth === 0) {
      const fromX = node.x + NODE_WIDTH / 2;
      const fromY = node.y + NODE_HEIGHT + 4;
      const midY = fromY + 22;

      for (const child of node.children) {
        const toX = child.x + NODE_WIDTH / 2;
        const toY = child.y;
        if (Math.abs(fromX - toX) < 0.5) {
          edges.push({
            id: `mgr-${node.entry.id}-${child.entry.id}`,
            kind: 'straight-down',
            x: fromX,
            fromY,
            toY,
          });
        } else {
          edges.push({
            id: `mgr-${node.entry.id}-${child.entry.id}`,
            kind: 'orthogonal-down',
            fromX,
            fromY,
            midY,
            toX,
            toY,
          });
        }
      }
      continue;
    }

    // 2-Column Sub-Grid (>= 4 direct reports): central vertical spine + left/right branches
    if (node.children.length >= 4) {
      const spineX = node.x + NODE_WIDTH / 2;
      const spineStartY = node.y + NODE_HEIGHT + 4;
      const lastChild = node.children[node.children.length - 1];
      const secondLastChild = node.children[node.children.length - 2];
      const lastRowY = Math.max(
        lastChild.y + AVATAR_CENTER_OFFSET_Y,
        secondLastChild ? secondLastChild.y + AVATAR_CENTER_OFFSET_Y : 0
      );

      edges.push({
        id: `spine-${node.entry.id}`,
        kind: 'chain-spine',
        x: spineX,
        fromY: spineStartY,
        toY: lastRowY,
      });

      node.children.forEach((child, idx) => {
        const isLeftCol = idx % 2 === 0;
        const targetEdgeX = isLeftCol ? child.x + NODE_WIDTH : child.x;
        edges.push({
          id: `mgr-${node.entry.id}-${child.entry.id}`,
          kind: 'chain-branch',
          fromX: spineX,
          toX: targetEdgeX,
          y: child.y + AVATAR_CENTER_OFFSET_Y,
        });
      });
      continue;
    }

    // 1..3 direct reports
    if (node.children.length === 1) {
      const child = node.children[0];
      edges.push({
        id: `mgr-${node.entry.id}-${child.entry.id}`,
        kind: 'straight-down',
        x: node.x + NODE_WIDTH / 2,
        fromY: node.y + NODE_HEIGHT + 4,
        toY: child.y,
      });
    } else {
      const railX = node.children[0].x - RAIL_GAP;
      const railStartY = node.y + NODE_HEIGHT + 4;
      const lastChild = node.children[node.children.length - 1];
      const railEndY = lastChild.y + AVATAR_CENTER_OFFSET_Y;

      edges.push({
        id: `spine-${node.entry.id}`,
        kind: 'chain-spine',
        x: railX,
        fromY: railStartY,
        toY: railEndY,
      });

      for (const child of node.children) {
        edges.push({
          id: `mgr-${node.entry.id}-${child.entry.id}`,
          kind: 'chain-branch',
          fromX: railX,
          toX: child.x,
          y: child.y + AVATAR_CENTER_OFFSET_Y,
        });
      }
    }
  }

  for (const node of flatNodes) {
    if (node.entry.kind !== 'user') continue;
    const mentorId = node.entry.user.mentorId;
    if (mentorId && nodeMap.has(mentorId) && mentorId !== node.entry.user.id) {
      const mentorNode = nodeMap.get(mentorId)!;
      if (mentorNode.entry.kind !== 'user') continue;
      edges.push({
        id: `mnt-${mentorNode.entry.id}-${node.entry.id}`,
        kind: 'mentor',
        fromX: mentorNode.x + NODE_WIDTH / 2,
        fromY: mentorNode.y + NODE_HEIGHT,
        toX: node.x + NODE_WIDTH / 2,
        toY: node.y,
        mentorName: mentorNode.entry.user.fullName,
      });
    }
  }

  return {
    nodes: flatNodes,
    edges,
    width: canvasWidth,
    height: canvasHeight,
    nodeMap,
  };
}

interface PortraitFrameProps {
  name: string;
  avatarUrl?: string;
  forcedLight: boolean;
}

const PortraitFrame: React.FC<PortraitFrameProps> = ({ name, avatarUrl, forcedLight }) => {
  const [imgError, setImgError] = useState(false);
  const [fittedSrc, setFittedSrc] = useState<string | undefined>(avatarUrl);

  useEffect(() => {
    setImgError(false);
    setFittedSrc(avatarUrl);
    if (!avatarUrl) return;
    let cancelled = false;
    fitPortraitUrlToSquare(avatarUrl, 192).then((nextUrl) => {
      if (!cancelled) {
        setFittedSrc(nextUrl);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [avatarUrl]);

  const ringBorderCls = forcedLight
    ? 'border-blue-600'
    : 'border-blue-600 dark:border-blue-500';

  if (avatarUrl && !imgError) {
    return (
      <div
        style={{ width: PHOTO_SIZE, height: PHOTO_SIZE }}
        className="relative mx-auto rounded-xl overflow-hidden shadow-xs shrink-0 bg-slate-200 dark:bg-zinc-800"
      >
        <img
          key={fittedSrc || avatarUrl}
          src={fittedSrc || avatarUrl}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="absolute inset-0 block w-full h-full object-cover object-top scale-[1.03] select-none"
          draggable={false}
        />
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 rounded-xl border-2 ${ringBorderCls}`}
        />
      </div>
    );
  }

  return (
    <div
      style={{ width: PHOTO_SIZE, height: PHOTO_SIZE }}
      aria-label={name}
      className={`mx-auto rounded-xl border-2 flex items-center justify-center shadow-xs shrink-0 select-none ${
        forcedLight
          ? 'border-blue-600 bg-blue-50 text-blue-700'
          : 'border-blue-600 dark:border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-200'
      }`}
    >
      <span className="text-base font-display font-bold tracking-tight">{getInitials(name)}</span>
    </div>
  );
};

export const OrgChartView: React.FC = () => {
  const {
    state,
    canEdit,
    notify,
    updateStaff,
    createVacantRole,
    deleteVacantRole,
    assignStaffToVacantRole,
    restoreOrgUndoSnapshot,
  } = useAppStore();

  const canEditOrg = canEdit('org-chart');
  const viewportRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<HTMLDivElement>(null);

  const layout = useMemo(
    () => buildOrgLayout(state.users, state.vacantRoles ?? [], state.positions),
    [state.users, state.vacantRoles, state.positions]
  );

  const [zoom, setZoom] = useState<number>(0.85);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [showMentorship, setShowMentorship] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  // Edit mode (default OFF, permission-gated)
  const [isEditMode, setIsEditMode] = useState(false);
  const effectiveEditMode = canEditOrg && isEditMode;

  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [dragSession, setDragSession] = useState<DragSession | null>(null);
  const [hoverTarget, setHoverTarget] = useState<HoverTarget>(null);
  const suppressNextCardClickRef = useRef(false);

  // Add Vacant Role modal state
  const [vacantModalOpen, setVacantModalOpen] = useState(false);
  const [vacantForm, setVacantForm] = useState<{
    title: string;
    managerId: string;
    department: string;
  }>({
    title: '',
    managerId: '',
    department: '',
  });

  const panStartRef = useRef<{
    clientX: number;
    clientY: number;
    panX: number;
    panY: number;
    moved: boolean;
  } | null>(null);
  const hasInitializedRef = useRef(false);

  useEffect(() => {
    if (!canEditOrg && isEditMode) {
      setIsEditMode(false);
    }
  }, [canEditOrg, isEditMode]);

  const activeUsers = useMemo(
    () => sortUsersByRankAndJoinDate(state.users.filter((u) => u.isActive), state.positions),
    [state.users, state.positions]
  );

  const invalidDropUserIds = useMemo(() => {
    if (!dragSession?.active) return new Set<string>();
    const blocked = collectDescendantIds(dragSession.userId, state.users);
    blocked.add(dragSession.userId);
    return blocked;
  }, [dragSession?.active, dragSession?.userId, state.users]);

  const computeFitState = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || layout.width === 0 || layout.height === 0) {
      return { z: 1, x: 0, y: 0 };
    }
    const vw = vp.clientWidth;
    const vh = vp.clientHeight;
    const fitScale = Math.min((vw - 32) / layout.width, (vh - 32) / layout.height, 1.15);
    const clampedZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(fitScale.toFixed(2))));
    const centeredX = (vw - layout.width * clampedZoom) / 2;
    const centeredY = Math.max(12, (vh - layout.height * clampedZoom) / 2);
    return { z: clampedZoom, x: centeredX, y: centeredY };
  }, [layout.width, layout.height]);

  const computeInitialReadableState = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || layout.width === 0 || layout.height === 0) {
      return { z: 0.85, x: 0, y: 16 };
    }
    const vw = vp.clientWidth;
    const vh = vp.clientHeight;
    const fitScale = Math.min((vw - 32) / layout.width, (vh - 32) / layout.height, 1.05);
    const initialZoom = Math.max(0.55, Math.min(1.05, Number(fitScale.toFixed(2))));
    const centeredX = (vw - layout.width * initialZoom) / 2;
    const topOrCenteredY =
      layout.height * initialZoom <= vh - 24
        ? (vh - layout.height * initialZoom) / 2
        : 12;
    return { z: initialZoom, x: centeredX, y: topOrCenteredY };
  }, [layout.width, layout.height]);

  const fitView = useCallback(() => {
    const { z, x, y } = computeFitState();
    setZoom(z);
    setPan({ x, y });
  }, [computeFitState]);

  const setExactZoom = useCallback((targetZoom: number) => {
    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(targetZoom.toFixed(2))));
    const vp = viewportRef.current;
    if (!vp) {
      setZoom(nextZoom);
      return;
    }
    const cx = vp.clientWidth / 2;
    const cy = vp.clientHeight / 2;
    setZoom((prevZoom) => {
      if (prevZoom === nextZoom) return prevZoom;
      const ratio = nextZoom / prevZoom;
      setPan((prevPan) => ({
        x: cx - (cx - prevPan.x) * ratio,
        y: cy - (cy - prevPan.y) * ratio,
      }));
      return nextZoom;
    });
  }, []);

  useEffect(() => {
    if (!hasInitializedRef.current && layout.nodes.length > 0) {
      hasInitializedRef.current = true;
      const { z, x, y } = computeInitialReadableState();
      setZoom(z);
      setPan({ x, y });
    }
  }, [layout.nodes.length, computeInitialReadableState]);

  const pushUndo = useCallback(
    (label: string, affectedUserIds: string[]) => {
      const managerLinks: Record<string, string | null> = {};
      for (const uid of affectedUserIds) {
        const u = state.users.find((x) => x.id === uid);
        if (u) managerLinks[uid] = u.managerId;
      }
      setUndoStack((prev) => [
        {
          id: `undo-${Date.now().toString(36)}`,
          label,
          managerLinks,
          vacantRoles: JSON.parse(JSON.stringify(state.vacantRoles ?? [])) as VacantRole[],
        },
        ...prev.slice(0, 19),
      ]);
    },
    [state.users, state.vacantRoles]
  );

  const handleUndo = useCallback(() => {
    const top = undoStack[0];
    if (!top) return;
    restoreOrgUndoSnapshot({
      managerLinks: top.managerLinks,
      vacantRoles: top.vacantRoles,
      label: top.label,
    });
    setUndoStack((prev) => prev.slice(1));
  }, [undoStack, restoreOrgUndoSnapshot]);

  // Resolve drop target under screen pointer coordinates
  const findDropTargetAtPoint = useCallback(
    (clientX: number, clientY: number, draggedUserId: string): HoverTarget => {
      const elements = document.elementsFromPoint(clientX, clientY);
      for (const el of elements) {
        const card = (el as HTMLElement).closest?.('[data-drop-kind]') as HTMLElement | null;
        if (!card) continue;
        const kind = card.dataset.dropKind;
        const id = card.dataset.dropId;
        if (!kind || !id) continue;
        if (kind === 'user') {
          if (id === draggedUserId) return { kind: 'user', id, valid: false };
          const valid = !invalidDropUserIds.has(id);
          return { kind: 'user', id, valid };
        }
        if (kind === 'vacant') {
          const vacant = (state.vacantRoles ?? []).find((v) => v.id === id);
          const mgrBlocked = Boolean(vacant?.managerId && invalidDropUserIds.has(vacant.managerId));
          return { kind: 'vacant', id, valid: !mgrBlocked };
        }
      }
      return null;
    },
    [invalidDropUserIds, state.vacantRoles]
  );

  const commitDrop = useCallback(
    (draggedUserId: string, target: HoverTarget) => {
      if (!target) return;
      const draggedUser = state.users.find((u) => u.id === draggedUserId);
      if (!draggedUser) return;

      if (!target.valid) {
        if (target.kind === 'user' && target.id === draggedUserId) return;
        notify(
          'Cannot assign a manager under their own descendant or create a circular reporting line.',
          'warning'
        );
        return;
      }

      if (target.kind === 'user') {
        if (draggedUser.managerId === target.id) {
          notify(`${draggedUser.fullName} already reports to this supervisor.`, 'info');
          return;
        }
        const targetUser = state.users.find((u) => u.id === target.id);
        pushUndo(`move ${draggedUser.fullName}`, [draggedUserId]);
        updateStaff(draggedUserId, { managerId: target.id });
        if (targetUser) {
          notify(`${draggedUser.fullName} now reports to ${targetUser.fullName} (synced to Staff Directory)`);
        }
        return;
      }

      if (target.kind === 'vacant') {
        const vacant = (state.vacantRoles ?? []).find((v) => v.id === target.id);
        if (!vacant) return;
        pushUndo(`assign ${draggedUser.fullName} to "${vacant.title}"`, [draggedUserId]);
        assignStaffToVacantRole(draggedUserId, target.id);
      }
    },
    [state.users, state.vacantRoles, pushUndo, updateStaff, assignStaffToVacantRole, notify]
  );

  // Global window pointer listeners during card drag in Edit Mode
  useEffect(() => {
    if (!dragSession) return;

    const handleWindowMove = (e: PointerEvent) => {
      const dx = e.clientX - dragSession.startX;
      const dy = e.clientY - dragSession.startY;
      const movedEnough = dragSession.active || Math.hypot(dx, dy) > 6;

      setDragSession((prev) =>
        prev
          ? {
              ...prev,
              clientX: e.clientX,
              clientY: e.clientY,
              active: movedEnough,
            }
          : null
      );

      if (movedEnough) {
        suppressNextCardClickRef.current = true;
        setHoverTarget(findDropTargetAtPoint(e.clientX, e.clientY, dragSession.userId));
      }
    };

    const handleWindowUp = (e: PointerEvent) => {
      if (dragSession.active) {
        const target = findDropTargetAtPoint(e.clientX, e.clientY, dragSession.userId);
        commitDrop(dragSession.userId, target);
        setTimeout(() => {
          suppressNextCardClickRef.current = false;
        }, 50);
      }
      setDragSession(null);
      setHoverTarget(null);
    };

    window.addEventListener('pointermove', handleWindowMove);
    window.addEventListener('pointerup', handleWindowUp);
    window.addEventListener('pointercancel', handleWindowUp);
    return () => {
      window.removeEventListener('pointermove', handleWindowMove);
      window.removeEventListener('pointerup', handleWindowUp);
      window.removeEventListener('pointercancel', handleWindowUp);
    };
  }, [dragSession, findDropTargetAtPoint, commitDrop]);

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const vp = viewportRef.current;
    const delta = e.deltaY < 0 ? 0.1 : -0.1;
    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number((zoom + delta).toFixed(2))));
    if (!vp) {
      setZoom(nextZoom);
      return;
    }
    const rect = vp.getBoundingClientRect();
    const anchorX = e.clientX - rect.left;
    const anchorY = e.clientY - rect.top;
    const ratio = nextZoom / zoom;
    setZoom(nextZoom);
    setPan((prevPan) => ({
      x: anchorX - (anchorX - prevPan.x) * ratio,
      y: anchorY - (anchorY - prevPan.y) * ratio,
    }));
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('[data-org-card="true"]')) return;
    setIsPanning(true);
    panStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      panX: pan.x,
      panY: pan.y,
      moved: false,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isPanning || !panStartRef.current) return;
    const dx = e.clientX - panStartRef.current.clientX;
    const dy = e.clientY - panStartRef.current.clientY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      panStartRef.current.moved = true;
    }
    setPan({
      x: panStartRef.current.panX + dx,
      y: panStartRef.current.panY + dy,
    });
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (!isPanning) return;
    setIsPanning(false);
    panStartRef.current = null;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer wasn't captured
    }
  };

  const openAddVacantModal = (managerId?: string) => {
    const defaultMgr = managerId ?? activeUsers[0]?.id ?? '';
    const mgrUser = state.users.find((u) => u.id === defaultMgr);
    setVacantForm({
      title: '',
      managerId: defaultMgr,
      department: mgrUser?.department ?? 'General',
    });
    setVacantModalOpen(true);
  };

  const handleCreateVacantRole = (e: React.FormEvent) => {
    e.preventDefault();
    const title = vacantForm.title.trim();
    if (!title) {
      notify('Please enter a role title for the vacant slot.', 'warning');
      return;
    }
    pushUndo(`add vacant role "${title}"`, []);
    createVacantRole({
      title,
      managerId: vacantForm.managerId || null,
      department: vacantForm.department.trim() || undefined,
    });
    setVacantModalOpen(false);
  };

  const handleRemoveVacantRole = (vacant: VacantRole) => {
    pushUndo(`remove vacant role "${vacant.title}"`, []);
    deleteVacantRole(vacant.id);
  };

  const captureChartAsJpegDataUrl = async (): Promise<string | null> => {
    if (!exportRef.current) return null;
    const imgs = Array.from(exportRef.current.querySelectorAll('img'));
    await Promise.all(
      imgs.map((img) =>
        img.complete
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              img.onload = () => resolve();
              img.onerror = () => resolve();
            })
      )
    );
    return toJpeg(exportRef.current, {
      quality: 0.96,
      pixelRatio: 2,
      backgroundColor: '#FFFFFF',
      width: layout.width,
      height: layout.height,
      skipFonts: true,
    });
  };

  const handleExportJpeg = async () => {
    if (layout.nodes.length === 0) return;
    setExporting(true);
    try {
      const dataUrl = await captureChartAsJpegDataUrl();
      if (!dataUrl) return;
      const link = document.createElement('a');
      link.download = 'department-structure-org-chart.jpg';
      link.href = dataUrl;
      link.click();
      notify('Exported high-resolution A4 Landscape Org Chart JPEG');
    } catch {
      notify('Failed to export JPEG', 'error');
    } finally {
      setExporting(false);
    }
  };

  const handleExportPdf = async () => {
    if (layout.nodes.length === 0) return;
    setExporting(true);
    try {
      const dataUrl = await captureChartAsJpegDataUrl();
      if (!dataUrl) return;
      const pdf = new jsPDF({
        orientation: 'landscape',
        unit: 'mm',
        format: 'a4',
      });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const margin = 6;
      const availW = pageW - margin * 2;
      const availH = pageH - margin * 2;
      const scale = Math.min(availW / layout.width, availH / layout.height);
      const drawW = layout.width * scale;
      const drawH = layout.height * scale;
      const offsetX = (pageW - drawW) / 2;
      const offsetY = (pageH - drawH) / 2;

      pdf.addImage(dataUrl, 'JPEG', offsetX, offsetY, drawW, drawH, undefined, 'FAST');
      pdf.save('department-structure-org-chart.pdf');
      notify('Exported A4 Landscape PDF');
    } catch {
      notify('Failed to export PDF', 'error');
    } finally {
      setExporting(false);
    }
  };

  const selectedUser = useMemo(
    () => (selectedUserId ? state.users.find((u) => u.id === selectedUserId) : undefined),
    [state.users, selectedUserId]
  );

  const selectedDirectReports = useMemo(() => {
    if (!selectedUser) return [];
    return sortUsersByRankAndJoinDate(
      state.users.filter((u) => u.isActive && u.managerId === selectedUser.id),
      state.positions
    );
  }, [selectedUser, state.users, state.positions]);

  const draggedUserObj = useMemo(
    () => (dragSession?.active ? state.users.find((u) => u.id === dragSession.userId) : undefined),
    [dragSession, state.users]
  );

  if (layout.nodes.length === 0) {
    return (
      <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-12 text-center">
        <Users className="h-10 w-10 text-neutral-300 dark:text-neutral-700 mx-auto mb-3" />
        <h2 className="text-base font-display font-semibold text-neutral-900 dark:text-neutral-100">
          No staff profiles found
        </h2>
        <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
          Add active staff profiles in the Staff Directory to generate the Department Structure automatically.
        </p>
      </div>
    );
  }

  const renderTreeScene = (forcedLight: boolean) => {
    const mentorEdges = showMentorship ? layout.edges.filter((e) => e.kind === 'mentor') : [];
    const structureEdges = layout.edges.filter((e) => e.kind !== 'mentor');
    const lineStroke = forcedLight ? '#2563EB' : '#3B82F6';
    const interactive = !forcedLight;

    return (
      <div
        style={{ width: layout.width, height: layout.height }}
        className={`relative select-none ${
          forcedLight ? 'bg-white text-slate-900' : 'bg-transparent text-slate-900 dark:text-slate-100'
        }`}
      >
        {/* Top Centered "Department Structure" Banner with Equal 48px Outer Margins */}
        <div
          style={{ left: CANVAS_MARGIN, right: CANVAS_MARGIN, top: CANVAS_MARGIN, height: BANNER_HEIGHT }}
          className="absolute flex items-center gap-6"
        >
          <div className={`flex-1 h-[2px] ${forcedLight ? 'bg-blue-600' : 'bg-blue-600 dark:bg-blue-500'}`} />
          <div
            className={`px-8 py-2.5 rounded-xl text-center shadow-sm shrink-0 ${
              forcedLight ? 'bg-blue-600 text-white' : 'bg-blue-600 dark:bg-blue-500 text-white'
            }`}
          >
            <div className="text-[14.5px] font-display font-semibold leading-tight tracking-tight">
              Department
            </div>
            <div className="text-[14.5px] font-display font-semibold leading-tight tracking-tight">
              Structure
            </div>
          </div>
          <div className={`flex-1 h-[2px] ${forcedLight ? 'bg-blue-600' : 'bg-blue-600 dark:bg-blue-500'}`} />
        </div>

        {/* SVG Hierarchy Lines & Arrowheads */}
        <svg
          width={layout.width}
          height={layout.height}
          className="absolute inset-0 pointer-events-none"
        >
          {structureEdges.map((edge) => {
            if (edge.kind === 'orthogonal-down') {
              const lineEndY = edge.toY - 7;
              return (
                <g key={edge.id}>
                  <path
                    d={`M ${edge.fromX} ${edge.fromY} L ${edge.fromX} ${edge.midY} L ${edge.toX} ${edge.midY} L ${edge.toX} ${lineEndY}`}
                    fill="none"
                    stroke={lineStroke}
                    strokeWidth={1.75}
                    strokeLinejoin="round"
                  />
                  <polygon
                    points={`${edge.toX},${edge.toY - 1} ${edge.toX - 4},${edge.toY - 8} ${edge.toX + 4},${edge.toY - 8}`}
                    fill={lineStroke}
                  />
                </g>
              );
            }

            if (edge.kind === 'straight-down') {
              const lineEndY = edge.toY - 7;
              return (
                <g key={edge.id}>
                  <line
                    x1={edge.x}
                    y1={edge.fromY}
                    x2={edge.x}
                    y2={lineEndY}
                    stroke={lineStroke}
                    strokeWidth={1.75}
                  />
                  <polygon
                    points={`${edge.x},${edge.toY - 1} ${edge.x - 4},${edge.toY - 8} ${edge.x + 4},${edge.toY - 8}`}
                    fill={lineStroke}
                  />
                </g>
              );
            }

            if (edge.kind === 'chain-spine') {
              return (
                <line
                  key={edge.id}
                  x1={edge.x}
                  y1={edge.fromY}
                  x2={edge.x}
                  y2={edge.toY}
                  stroke={lineStroke}
                  strokeWidth={1.75}
                />
              );
            }

            if (edge.kind === 'chain-branch') {
              const dir = edge.toX >= edge.fromX ? 1 : -1;
              const lineEndX = edge.toX - dir * 7;
              const tipX = edge.toX - dir * 1;
              const baseX = edge.toX - dir * 8;
              return (
                <g key={edge.id}>
                  <line
                    x1={edge.fromX}
                    y1={edge.y}
                    x2={lineEndX}
                    y2={edge.y}
                    stroke={lineStroke}
                    strokeWidth={1.75}
                  />
                  <polygon
                    points={`${tipX},${edge.y} ${baseX},${edge.y - 4} ${baseX},${edge.y + 4}`}
                    fill={lineStroke}
                  />
                </g>
              );
            }

            return null;
          })}

          {mentorEdges.map((edge, idx) => {
            if (edge.kind !== 'mentor') return null;
            const sameRow = Math.abs(edge.fromY - edge.toY) < NODE_HEIGHT + 16;
            const pathD = sameRow
              ? `M ${edge.fromX} ${edge.fromY} L ${edge.fromX} ${Math.max(edge.fromY, edge.toY) + 18 + (idx % 3) * 8} L ${edge.toX} ${Math.max(edge.fromY, edge.toY) + 18 + (idx % 3) * 8} L ${edge.toX} ${edge.toY + NODE_HEIGHT}`
              : `M ${edge.fromX} ${edge.fromY} L ${edge.fromX} ${edge.fromY + (edge.toY - edge.fromY) * 0.35 + (idx % 3) * 8} L ${edge.toX} ${edge.fromY + (edge.toY - edge.fromY) * 0.35 + (idx % 3) * 8} L ${edge.toX} ${edge.toY}`;
            return (
              <path
                key={edge.id}
                d={pathD}
                fill="none"
                stroke="#0284C7"
                strokeWidth={1.5}
                strokeDasharray="6 4"
                strokeLinejoin="round"
              />
            );
          })}
        </svg>

        {/* Uniform Fixed-Height Nodes (Staff & Vacant/Planned Slots) */}
        {layout.nodes.map((node) => {
          if (node.entry.kind === 'vacant') {
            const vacant = node.entry.vacant;
            const isHovered =
              interactive && hoverTarget?.kind === 'vacant' && hoverTarget.id === vacant.id;
            const isValidHover = isHovered && hoverTarget?.valid;
            const isInvalidHover = isHovered && !hoverTarget?.valid;
            const isDraggingActive = interactive && Boolean(dragSession?.active);
            const mgrBlocked = Boolean(
              vacant.managerId && invalidDropUserIds.has(vacant.managerId)
            );

            return (
              <div
                key={vacant.id}
                data-org-card="true"
                data-drop-kind="vacant"
                data-drop-id={vacant.id}
                style={{
                  left: node.x,
                  top: node.y,
                  width: NODE_WIDTH,
                  height: NODE_HEIGHT,
                  paddingTop: CARD_TOP_PAD,
                }}
                className={`group absolute rounded-xl border-2 border-dashed px-2 pb-2 flex flex-col items-center text-center overflow-hidden transition-all ${
                  isValidHover
                    ? 'border-emerald-500 bg-emerald-50/90 dark:bg-emerald-950/40 ring-2 ring-emerald-500/40 scale-[1.02]'
                    : isInvalidHover
                    ? 'border-rose-500 bg-rose-50/90 dark:bg-rose-950/40 ring-2 ring-rose-500/40'
                    : isDraggingActive && !mgrBlocked
                    ? forcedLight
                      ? 'border-blue-400 bg-blue-50/40'
                      : 'border-blue-400/80 dark:border-blue-500/60 bg-blue-50/40 dark:bg-blue-950/20'
                    : forcedLight
                    ? 'border-slate-300 bg-slate-50/80'
                    : 'border-slate-300 dark:border-zinc-700 bg-slate-50/80 dark:bg-zinc-900/50'
                }`}
              >
                {interactive && effectiveEditMode && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveVacantRole(vacant);
                    }}
                    title="Remove vacant slot"
                    aria-label={`Remove vacant slot ${vacant.title}`}
                    className="absolute top-1.5 right-1.5 p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-white/90 dark:hover:bg-zinc-800 opacity-0 group-hover:opacity-100 transition-opacity"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}

                <div
                  style={{ width: PHOTO_SIZE, height: PHOTO_SIZE }}
                  className={`mx-auto rounded-xl border-2 border-dashed flex items-center justify-center shrink-0 ${
                    forcedLight
                      ? 'border-slate-300 bg-white text-slate-400'
                      : 'border-slate-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-slate-400 dark:text-slate-500'
                  }`}
                >
                  <UserPlus className="h-6 w-6" />
                </div>

                <div className="mt-2 w-full px-0.5">
                  <div
                    className={`text-[12.5px] font-display font-bold leading-tight tracking-tight truncate ${
                      forcedLight ? 'text-slate-800' : 'text-slate-800 dark:text-slate-100'
                    }`}
                    title={vacant.title}
                  >
                    {vacant.title}
                  </div>
                  <div
                    className="mt-0.5 h-[28px] text-[11px] font-medium leading-[1.25] line-clamp-2 overflow-hidden"
                    style={{ color: forcedLight ? '#334155' : undefined }}
                  >
                    <span className={forcedLight ? 'text-[#334155]' : 'text-[#334155] dark:text-slate-300'}>
                      {isDraggingActive && !mgrBlocked
                        ? 'Drop staff here to fill'
                        : vacant.department
                        ? `${vacant.department} · Planned`
                        : 'Vacant · Planned'}
                    </span>
                  </div>
                </div>
              </div>
            );
          }

          const user = node.entry.user;
          const mentorUser =
            showMentorship && user.mentorId
              ? state.users.find((u) => u.id === user.mentorId && u.isActive)
              : undefined;
          const isMentoringSomeone =
            showMentorship &&
            mentorEdges.some((e) => e.kind === 'mentor' && e.mentorName === user.fullName);
          const roleTitle =
            node.entry.position?.title ??
            (user.roleIds.includes('role-admin') ? 'Administrator' : 'Staff Member');

          const isBeingDragged =
            interactive && dragSession?.active && dragSession.userId === user.id;
          const isHovered =
            interactive && hoverTarget?.kind === 'user' && hoverTarget.id === user.id;
          const isValidHover = isHovered && hoverTarget?.valid;
          const isInvalidHover = isHovered && !hoverTarget?.valid;
          const isPossibleValidTarget =
            interactive &&
            dragSession?.active &&
            user.id !== dragSession.userId &&
            !invalidDropUserIds.has(user.id);

          return (
            <div
              key={user.id}
              role="button"
              tabIndex={interactive ? 0 : -1}
              data-org-card="true"
              data-drop-kind="user"
              data-drop-id={user.id}
              onPointerDown={(e) => {
                if (!interactive || !effectiveEditMode) return;
                if ((e.target as HTMLElement).closest('[data-card-action="true"]')) return;
                e.stopPropagation();
                setDragSession({
                  userId: user.id,
                  startX: e.clientX,
                  startY: e.clientY,
                  clientX: e.clientX,
                  clientY: e.clientY,
                  active: false,
                });
              }}
              onClick={() => {
                if (!interactive) return;
                if (suppressNextCardClickRef.current) return;
                setSelectedUserId(user.id);
              }}
              onKeyDown={(e) => {
                if (!interactive) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSelectedUserId(user.id);
                }
              }}
              style={{
                left: node.x,
                top: node.y,
                width: NODE_WIDTH,
                height: NODE_HEIGHT,
                paddingTop: CARD_TOP_PAD,
              }}
              className={`group absolute rounded-xl border px-2 pb-1.5 flex flex-col items-center text-center overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                forcedLight
                  ? 'border-slate-200 bg-white'
                  : effectiveEditMode
                  ? `cursor-grab active:cursor-grabbing transition-all ${
                      isBeingDragged
                        ? 'opacity-35 border-blue-400 bg-blue-50/40 dark:bg-blue-950/30'
                        : isValidHover
                        ? 'border-blue-500 bg-blue-50/80 dark:bg-blue-950/40 ring-2 ring-blue-500/40 scale-[1.02]'
                        : isInvalidHover
                        ? 'border-rose-500 bg-rose-50/80 dark:bg-rose-950/40 ring-2 ring-rose-500/40'
                        : isPossibleValidTarget
                        ? 'border-blue-300 dark:border-blue-700 bg-white dark:bg-zinc-900/90'
                        : 'border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/90 hover:border-blue-400 dark:hover:border-blue-500'
                    }`
                  : 'border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/90 cursor-pointer transition-transform duration-150 hover:-translate-y-0.5 hover:border-blue-400 dark:hover:border-blue-500'
              }`}
            >
              {interactive && effectiveEditMode && !dragSession?.active && (
                <button
                  type="button"
                  data-card-action="true"
                  onClick={(e) => {
                    e.stopPropagation();
                    openAddVacantModal(user.id);
                  }}
                  title={`Add vacant role under ${user.fullName}`}
                  aria-label={`Add vacant role under ${user.fullName}`}
                  className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-md border border-slate-200 dark:border-zinc-700 bg-white/95 dark:bg-zinc-800 text-[10px] font-medium text-slate-600 dark:text-slate-300 hover:text-blue-600 hover:border-blue-400 opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap"
                >
                  + Vacant
                </button>
              )}

              <PortraitFrame
                name={user.fullName}
                avatarUrl={user.avatarUrl}
                forcedLight={forcedLight}
              />

              <div className="mt-2 w-full px-0.5">
                <div
                  className={`text-[13px] font-display font-bold leading-tight tracking-tight truncate ${
                    forcedLight
                      ? 'text-slate-900'
                      : 'text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400'
                  }`}
                  title={user.fullName}
                >
                  {user.fullName}
                </div>
                <div
                  className={`mt-0.5 h-[28px] text-[11px] font-medium leading-[1.25] line-clamp-2 overflow-hidden ${
                    forcedLight ? 'text-[#334155]' : 'text-[#334155] dark:text-slate-300'
                  }`}
                  title={roleTitle}
                >
                  {roleTitle}
                </div>
                {showMentorship && (mentorUser || isMentoringSomeone) && (
                  <div className="text-[10px] font-medium leading-none text-sky-600 dark:text-sky-400 truncate">
                    {[isMentoringSomeone ? 'Mentor' : '', mentorUser ? 'Mentee' : '']
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Toolbar Controls */}
      <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setExactZoom(zoom - 0.15)}
            disabled={zoom <= MIN_ZOOM}
            className="p-1.5 rounded-lg border border-neutral-200 dark:border-zinc-800 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-zinc-900 disabled:opacity-40"
            aria-label="Zoom out"
          >
            <Minus className="h-4 w-4" />
          </button>

          <input
            type="range"
            min={Math.round(MIN_ZOOM * 100)}
            max={Math.round(MAX_ZOOM * 100)}
            step={5}
            value={Math.round(zoom * 100)}
            onChange={(e) => setExactZoom(Number(e.target.value) / 100)}
            className="w-24 sm:w-32 accent-blue-600"
            aria-label="Zoom percentage slider"
          />

          <span className="w-12 text-center font-mono-tabular text-xs font-semibold text-neutral-700 dark:text-neutral-200">
            {Math.round(zoom * 100)}%
          </span>

          <button
            type="button"
            onClick={() => setExactZoom(zoom + 0.15)}
            disabled={zoom >= MAX_ZOOM}
            className="p-1.5 rounded-lg border border-neutral-200 dark:border-zinc-800 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-zinc-900 disabled:opacity-40"
            aria-label="Zoom in"
          >
            <Plus className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => setExactZoom(1)}
            className="ml-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 dark:border-zinc-800 text-xs font-mono-tabular font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-zinc-900 whitespace-nowrap shrink-0"
          >
            100%
          </button>

          <button
            type="button"
            onClick={fitView}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-zinc-900 whitespace-nowrap shrink-0"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            <span>Fit View</span>
          </button>

          <button
            type="button"
            onClick={() => setShowMentorship((prev) => !prev)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              showMentorship
                ? 'border-sky-600 bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300'
                : 'border-neutral-200 dark:border-zinc-800 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-zinc-900'
            }`}
          >
            <UserCheck className="h-3.5 w-3.5" />
            <span>Mentorship Lines</span>
          </button>

          {canEditOrg && (
            <>
              <div className="h-5 w-px bg-neutral-200 dark:bg-zinc-800 mx-0.5 hidden sm:block" />
              <button
                type="button"
                aria-pressed={effectiveEditMode}
                onClick={() => setIsEditMode((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  effectiveEditMode
                    ? 'border-blue-600 bg-blue-600 text-white shadow-xs'
                    : 'border-neutral-200 dark:border-zinc-800 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-zinc-900'
                }`}
              >
                <Pencil className="h-3.5 w-3.5" />
                <span>{effectiveEditMode ? 'Edit Mode: On' : 'Edit Mode'}</span>
              </button>

              {effectiveEditMode && (
                <button
                  type="button"
                  onClick={() => openAddVacantModal()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-dashed border-blue-500 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30 text-xs font-medium whitespace-nowrap shrink-0"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  <span>Add Vacant Role</span>
                </button>
              )}

              {undoStack.length > 0 && (
                <button
                  type="button"
                  onClick={handleUndo}
                  title={`Undo: ${undoStack[0].label}`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 text-xs font-medium whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Undo</span>
                </button>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={exporting}
            onClick={handleExportJpeg}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-zinc-900 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <FileImage className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
            <span>{exporting ? 'Exporting...' : 'Export JPEG'}</span>
          </button>
          <button
            type="button"
            disabled={exporting}
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{exporting ? 'Exporting...' : 'Export PDF'}</span>
          </button>
        </div>
      </div>

      {/* Large Interactive Pan/Zoom Canvas */}
      <div
        ref={viewportRef}
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className={`relative w-full h-[calc(100vh-205px)] min-h-[680px] rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#050507] overflow-hidden touch-none ${
          dragSession?.active ? 'cursor-grabbing' : isPanning ? 'cursor-grabbing' : 'cursor-grab'
        }`}
        style={{
          backgroundImage:
            'radial-gradient(circle, rgba(148, 163, 184, 0.16) 1px, transparent 1px)',
          backgroundSize: '24px 24px',
        }}
      >
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: '0 0',
          }}
          className="absolute top-0 left-0"
        >
          {renderTreeScene(false)}
        </div>

        <div className="pointer-events-none absolute bottom-3 left-4 text-[11px] text-neutral-500 dark:text-neutral-400">
          {effectiveEditMode
            ? 'Edit Mode active · Drag staff onto a supervisor or vacant slot to reassign · Drag empty canvas to pan'
            : 'Drag to move · Scroll to zoom · Click a portrait for profile details'}
        </div>
      </div>

      {/* Floating Drag Ghost Preview */}
      {dragSession?.active && draggedUserObj && (
        <div
          style={{
            left: dragSession.clientX + 14,
            top: dragSession.clientY + 14,
          }}
          className="fixed z-50 pointer-events-none rounded-xl border border-blue-500 bg-white/95 dark:bg-zinc-900/95 shadow-xl px-3 py-2 flex items-center gap-2.5 max-w-[240px]"
        >
          <UserAvatar
            name={draggedUserObj.fullName}
            avatarUrl={draggedUserObj.avatarUrl}
            size="sm"
          />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              {draggedUserObj.fullName}
            </div>
            <div
              className={`text-[10.5px] flex items-center gap-1 truncate ${
                hoverTarget && !hoverTarget.valid
                  ? 'text-rose-600 dark:text-rose-400 font-medium'
                  : hoverTarget?.valid
                  ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {hoverTarget && !hoverTarget.valid ? (
                <>
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  <span>Circular reporting blocked</span>
                </>
              ) : hoverTarget?.valid ? (
                <span>
                  {hoverTarget.kind === 'vacant' ? 'Release to fill vacant slot' : 'Release to set supervisor'}
                </span>
              ) : (
                <span>Drop on supervisor or vacant slot</span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Hidden Unclipped Forced-Light Export Stage (A4 Landscape 1.414:1, 2x Resolution Capture) */}
      <div aria-hidden="true" className="fixed -left-[99999px] top-0 pointer-events-none">
        <div ref={exportRef} style={{ width: layout.width, height: layout.height }}>
          {renderTreeScene(true)}
        </div>
      </div>

      {/* Add Vacant Role Modal */}
      {vacantModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/60" onClick={() => setVacantModalOpen(false)} />
          <form
            onSubmit={handleCreateVacantRole}
            className="relative z-10 w-full max-w-md rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-display font-semibold text-neutral-900 dark:text-neutral-100">
                <UserPlus className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <span>Add Planned / Vacant Role</span>
              </div>
              <button
                type="button"
                onClick={() => setVacantModalOpen(false)}
                className="p-1 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                  Role Title
                </label>
                <input
                  type="text"
                  required
                  value={vacantForm.title}
                  onChange={(e) => setVacantForm((f) => ({ ...f, title: e.target.value }))}
                  placeholder="e.g., Senior Implementation Engineer"
                  list="org-position-suggestions"
                  className="w-full rounded-lg border border-neutral-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <datalist id="org-position-suggestions">
                  {state.positions.map((pos) => (
                    <option key={pos.id} value={pos.title} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                  Reports To (Supervisor)
                </label>
                <select
                  value={vacantForm.managerId}
                  onChange={(e) => {
                    const mgr = state.users.find((u) => u.id === e.target.value);
                    setVacantForm((f) => ({
                      ...f,
                      managerId: e.target.value,
                      department: mgr?.department || f.department,
                    }));
                  }}
                  className="w-full rounded-lg border border-neutral-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">Top-Level Root</option>
                  {activeUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.fullName}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-700 dark:text-neutral-300 mb-1">
                  Department (Optional)
                </label>
                <input
                  type="text"
                  value={vacantForm.department}
                  onChange={(e) => setVacantForm((f) => ({ ...f, department: e.target.value }))}
                  placeholder="e.g., Implementation"
                  className="w-full rounded-lg border border-neutral-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setVacantModalOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-neutral-200 dark:border-zinc-700 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-zinc-900"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium"
              >
                Add Vacant Slot
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Read-Only Profile Quick-View Drawer */}
      {selectedUser && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="fixed inset-0 bg-black/60" onClick={() => setSelectedUserId(null)} />
          <div className="relative z-10 w-full max-w-md bg-white dark:bg-[#0A0A0C] border-l border-neutral-200 dark:border-zinc-800 h-full flex flex-col shadow-2xl">
            <div className="px-6 py-4 border-b border-neutral-200 dark:border-zinc-800 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-display font-semibold text-neutral-900 dark:text-neutral-100">
                <FileText className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <span>Staff Quick-View</span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedUserId(null)}
                className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                aria-label="Close quick-view"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              <div className="flex items-center gap-4">
                <UserAvatar name={selectedUser.fullName} avatarUrl={selectedUser.avatarUrl} size="xl" />
                <div>
                  <h3 className="text-lg font-display font-bold text-neutral-900 dark:text-neutral-100">
                    {selectedUser.fullName}
                  </h3>
                  <p className="text-sm font-medium text-blue-600 dark:text-blue-400">
                    {state.positions.find((p) => p.id === selectedUser.positionId)?.title ??
                      (selectedUser.roleIds.includes('role-admin') ? 'Administrator' : 'Staff Member')}
                  </p>
                  <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                    {selectedUser.department} · Started{' '}
                    <span className="font-mono-tabular">{selectedUser.startDate}</span>
                  </p>
                </div>
              </div>

              {selectedUser.bio && (
                <p className="text-sm text-neutral-600 dark:text-neutral-300 leading-relaxed">
                  {selectedUser.bio}
                </p>
              )}

              <div className="space-y-3 pt-3 border-t border-neutral-100 dark:border-zinc-800 text-sm">
                <div className="flex items-center gap-3 text-neutral-600 dark:text-neutral-300">
                  <Mail className="h-4 w-4 text-neutral-400 shrink-0" />
                  <span className="truncate">{selectedUser.email}</span>
                </div>
                <div className="flex items-center gap-3 text-neutral-600 dark:text-neutral-300">
                  <Phone className="h-4 w-4 text-neutral-400 shrink-0" />
                  <span className="font-mono-tabular">{selectedUser.phone || 'Not provided'}</span>
                </div>
                <div className="flex items-center gap-3 text-neutral-600 dark:text-neutral-300">
                  <MapPin className="h-4 w-4 text-neutral-400 shrink-0" />
                  <span>{selectedUser.location || 'HQ'}</span>
                </div>
              </div>

              <div className="space-y-3 pt-4 border-t border-neutral-100 dark:border-zinc-800 text-xs">
                <div>
                  <span className="text-neutral-500 dark:text-neutral-400">Direct Manager:</span>
                  <div className="mt-1 font-medium text-neutral-900 dark:text-neutral-100">
                    {selectedUser.managerId
                      ? state.users.find((u) => u.id === selectedUser.managerId)?.fullName ?? 'None'
                      : 'Top-Level Root'}
                  </div>
                </div>

                <div>
                  <span className="text-neutral-500 dark:text-neutral-400">Assigned Mentor:</span>
                  <div className="mt-1 font-medium text-neutral-900 dark:text-neutral-100 flex items-center gap-1.5">
                    <UserCheck className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400" />
                    <span>
                      {selectedUser.mentorId
                        ? state.users.find((u) => u.id === selectedUser.mentorId)?.fullName ?? 'None'
                        : 'None assigned'}
                    </span>
                  </div>
                </div>

                <div>
                  <span className="text-neutral-500 dark:text-neutral-400">Direct Reports:</span>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {selectedDirectReports.map((rep) => (
                      <button
                        key={rep.id}
                        type="button"
                        onClick={() => setSelectedUserId(rep.id)}
                        className="px-2.5 py-1 rounded-md border border-neutral-200 dark:border-zinc-800 hover:border-blue-500 text-neutral-700 dark:text-neutral-200"
                      >
                        {rep.fullName}
                      </button>
                    ))}
                    {selectedDirectReports.length === 0 && (
                      <span className="text-neutral-400">No direct reports</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-neutral-100 dark:border-zinc-800 text-[11px] text-neutral-400">
                {canEditOrg
                  ? 'Toggle Edit Mode in the toolbar to drag reporting lines or manage vacant roles.'
                  : 'Org Chart quick-view is read-only. Manage reporting lines in Staff Directory.'}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
