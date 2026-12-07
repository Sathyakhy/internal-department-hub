import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toPng } from 'html-to-image';
import { jsPDF } from 'jspdf';
import {
  AlertTriangle,
  Award,
  Briefcase,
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
  ZoomIn,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { Position, User, VacantRole } from '../../types';
import { compareUsersByRankAndJoinDate, sortUsersByRankAndJoinDate } from '../../utils/orgSort';
import { fitPortraitUrlToSquare } from '../../utils/imageUpload';
import { formatMonthYear, formatTenure } from '../../utils/tenure';
import { UserAvatar } from '../common/UserAvatar';

const PHOTO_SIZE = 64;
const NODE_WIDTH = 168;
const NODE_HEIGHT = 148;
const CARD_TOP_PAD = 10;
const AVATAR_CENTER_OFFSET_Y = CARD_TOP_PAD + PHOTO_SIZE / 2; // 42px

const H_GAP = 44;
const V_GAP_TOP = 48;
const V_GAP_CHAIN = 24;
const STACK_INDENT = 28;
const RAIL_GAP = 22;
const GRID_COL_GAP = 22;

type OrgArrangement = 'balanced' | 'rank-ltr' | 'rank-rtl';

// Tight outer margin around actual chart bounds (avoids excessive blank whitespace)
const CANVAS_MARGIN = 20;
const MIN_CANVAS_CONTENT_WIDTH = 440;
const BANNER_HEIGHT = 50;
const TREE_START_Y = CANVAS_MARGIN + BANNER_HEIGHT + 20; // 90px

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

function buildOrgLayout(
  users: User[],
  vacantRoles: VacantRole[],
  positions: Position[],
  showMentorship = false,
  arrangement: OrgArrangement = 'balanced'
) {
  const activeUsers = users.filter((u) => u.isActive);
  if (activeUsers.length === 0 && vacantRoles.length === 0) {
    return {
      nodes: [] as TreeNode[],
      edges: [] as EdgeSpec[],
      width: 640,
      height: 360,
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

  const posTitlePriorityMap = new Map<string, number>();
  for (const p of positions) {
    posTitlePriorityMap.set(p.title.trim().toLowerCase(), p.priorityLevel);
  }

  const sortSiblings = (siblings: User[]): User[] =>
    [...siblings].sort((a, b) => compareUsersByRankAndJoinDate(a, b, posMap));

  const sortVacants = (items: VacantRole[]): VacantRole[] =>
    [...items].sort((a, b) => {
      const pA = posTitlePriorityMap.get(a.title.trim().toLowerCase()) ?? -1;
      const pB = posTitlePriorityMap.get(b.title.trim().toLowerCase()) ?? -1;
      if (pB !== pA) return pB - pA;
      return a.title.localeCompare(b.title);
    });

  // Build nodes bottom-up with balanced 2-column sub-grids for >=4 direct reports
  // and either balanced center-anchored or strict L->R rank Tier-2 ordering under root nodes.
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

    let children = rawChildNodes;
    if (depth === 0 && rawChildNodes.length > 1) {
      if (arrangement === 'balanced') {
        const getPosRank = (n: TreeNode): number => {
          if (n.entry.kind === 'user') {
            return n.entry.position?.priorityLevel ?? Number.NEGATIVE_INFINITY;
          }
          return (
            posTitlePriorityMap.get(n.entry.vacant.title.trim().toLowerCase()) ??
            Number.NEGATIVE_INFINITY
          );
        };

        const topRank = rawChildNodes.reduce(
          (max, n) => (n.entry.kind === 'user' ? Math.max(max, getPosRank(n)) : max),
          Number.NEGATIVE_INFINITY
        );

        children = [...rawChildNodes].sort((a, b) => {
          if (a.entry.kind !== b.entry.kind) return a.entry.kind === 'user' ? -1 : 1;
          const rankA = getPosRank(a);
          const rankB = getPosRank(b);
          if (rankB !== rankA) return rankB - rankA;

          if (a.teamSize !== b.teamSize) {
            // Within the top non-root rank (e.g. Managers), place smaller team before bigger team
            // so the bigger team moves inward toward the middle while keeping strict rank L->R order.
            if (rankA === topRank) {
              return a.teamSize - b.teamSize;
            }
            return b.teamSize - a.teamSize;
          }

          if (b.subtreeWidth !== a.subtreeWidth) return b.subtreeWidth - a.subtreeWidth;
          const nameA = a.entry.kind === 'user' ? a.entry.user.fullName : a.entry.vacant.title;
          const nameB = b.entry.kind === 'user' ? b.entry.user.fullName : b.entry.vacant.title;
          return nameA.localeCompare(nameB);
        });
      } else if (arrangement === 'rank-rtl') {
        children = [...rawChildNodes].reverse();
      } else {
        children = [...rawChildNodes];
      }
    }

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
    let relLeft = useRail ? Math.min(0, STACK_INDENT - RAIL_GAP) : 0;
    let relRight = NODE_WIDTH;
    let totalHeight = NODE_HEIGHT;

    for (const child of children) {
      const childXOffset = useRail ? STACK_INDENT - child.relLeft : 0;
      relLeft = Math.min(relLeft, childXOffset + child.relLeft);
      relRight = Math.max(relRight, childXOffset + child.relRight);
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

  const orderedRootEntries =
    arrangement === 'rank-rtl' ? [...rootEntries].reverse() : rootEntries;
  const rootNodes = orderedRootEntries.map((r) => buildNode(r, 0, new Set()));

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
    let cursorY = nodeY + NODE_HEIGHT + V_GAP_CHAIN;

    for (const child of node.children) {
      const childX = useRail ? nodeX + STACK_INDENT - child.relLeft : nodeX;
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

    // Center root node over the midpoint of its direct reports' card centers,
    // snapping to the middle child if already within 24px to avoid awkward tiny jogs.
    const firstChild = root.children[0];
    const lastChild = root.children[root.children.length - 1];
    const firstCenter = firstChild.x + NODE_WIDTH / 2;
    const lastCenter = lastChild.x + NODE_WIDTH / 2;
    const midpointX = (firstCenter + lastCenter) / 2 - NODE_WIDTH / 2;

    if (root.children.length % 2 === 1) {
      const centerChild = root.children[Math.floor(root.children.length / 2)];
      root.x = Math.abs(midpointX - centerChild.x) <= 24 ? centerChild.x : midpointX;
    } else {
      root.x = midpointX;
    }
  };

  // Lay out roots from x=0 first, then tightly frame the canvas around actual visual bounds
  let tempCursor = 0;
  for (const r of rootNodes) {
    assignRootPositions(r, tempCursor);
    tempCursor += r.subtreeWidth + H_GAP;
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
      const fromY = node.y + NODE_HEIGHT;
      const midY = fromY + Math.round(V_GAP_TOP / 2);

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
      const spineStartY = node.y + NODE_HEIGHT;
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
        fromY: node.y + NODE_HEIGHT,
        toY: child.y,
      });
    } else {
      const railX = node.x + STACK_INDENT - RAIL_GAP;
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

  // Compute exact tight visual bounds across all placed nodes & connector lines
  let minVisualX = Number.POSITIVE_INFINITY;
  let maxVisualX = Number.NEGATIVE_INFINITY;
  let maxVisualY = TREE_START_Y + NODE_HEIGHT;

  for (const node of flatNodes) {
    minVisualX = Math.min(minVisualX, node.x);
    maxVisualX = Math.max(maxVisualX, node.x + NODE_WIDTH);
    maxVisualY = Math.max(maxVisualY, node.y + NODE_HEIGHT);
  }

  for (const edge of edges) {
    if (edge.kind === 'chain-spine') {
      minVisualX = Math.min(minVisualX, edge.x - 2);
      maxVisualX = Math.max(maxVisualX, edge.x + 2);
    } else if (edge.kind === 'mentor' && showMentorship) {
      const sameRow = Math.abs(edge.fromY - edge.toY) < NODE_HEIGHT + 16;
      if (sameRow) {
        maxVisualY = Math.max(maxVisualY, Math.max(edge.fromY, edge.toY) + 36);
      }
    }
  }

  if (!Number.isFinite(minVisualX) || !Number.isFinite(maxVisualX)) {
    minVisualX = 0;
    maxVisualX = NODE_WIDTH;
  }

  let canvasWidth: number;
  let shiftX: number;

  if (rootNodes.length === 1) {
    // Keep single root node directly centered under the "Department Structure" banner
    // while wrapping the left/right tree tightly with CANVAS_MARGIN.
    const rootCenterX = rootNodes[0].x + NODE_WIDTH / 2;
    const leftHalf = Math.max(MIN_CANVAS_CONTENT_WIDTH / 2, rootCenterX - minVisualX);
    const rightHalf = Math.max(MIN_CANVAS_CONTENT_WIDTH / 2, maxVisualX - rootCenterX);
    const halfContentWidth = Math.ceil(Math.max(leftHalf, rightHalf));
    canvasWidth = halfContentWidth * 2 + CANVAS_MARGIN * 2;
    shiftX = Math.round(canvasWidth / 2 - rootCenterX);
  } else {
    const visualSpan = Math.max(1, maxVisualX - minVisualX);
    const contentWidth = Math.max(MIN_CANVAS_CONTENT_WIDTH, Math.ceil(visualSpan));
    canvasWidth = contentWidth + CANVAS_MARGIN * 2;
    shiftX = Math.round((canvasWidth - visualSpan) / 2 - minVisualX);
  }

  if (shiftX !== 0) {
    for (const node of flatNodes) {
      node.x += shiftX;
    }
    for (const edge of edges) {
      if (edge.kind === 'orthogonal-down' || edge.kind === 'chain-branch' || edge.kind === 'mentor') {
        edge.fromX += shiftX;
        edge.toX += shiftX;
      } else if (edge.kind === 'straight-down' || edge.kind === 'chain-spine') {
        edge.x += shiftX;
      }
    }
  }

  const canvasHeight = Math.ceil(maxVisualY) + CANVAS_MARGIN;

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
    fitPortraitUrlToSquare(avatarUrl).then((nextUrl) => {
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

  const [showMentorship, setShowMentorship] = useState(false);
  const [arrangement, setArrangement] = useState<OrgArrangement>('balanced');

  const layout = useMemo(
    () =>
      buildOrgLayout(
        state.users,
        state.vacantRoles ?? [],
        state.positions,
        showMentorship,
        arrangement
      ),
    [state.users, state.vacantRoles, state.positions, showMentorship, arrangement]
  );

  const [zoom, setZoom] = useState<number>(0.85);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [photoPreview, setPhotoPreview] = useState<{ name: string; url: string } | null>(null);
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

  const captureChartAsPngDataUrl = async (): Promise<string | null> => {
    if (!exportRef.current) return null;
    if (document.fonts?.ready) {
      await document.fonts.ready.catch(() => undefined);
    }
    const imgs = Array.from(exportRef.current.querySelectorAll('img'));
    await Promise.all(
      imgs.map(async (img) => {
        if (!img.complete) {
          await new Promise<void>((resolve) => {
            img.onload = () => resolve();
            img.onerror = () => resolve();
          });
        }
        if (typeof img.decode === 'function') {
          await img.decode().catch(() => undefined);
        }
      })
    );

    const maxDim = Math.max(layout.width, layout.height);
    const area = Math.max(1, layout.width * layout.height);
    const maxRatioByDim = maxDim > 0 ? 10000 / maxDim : 4;
    const maxRatioByArea = Math.sqrt(48_000_000 / area);
    const pixelRatio = Math.max(
      2,
      Math.min(4, Number(Math.min(maxRatioByDim, maxRatioByArea).toFixed(2)))
    );

    const baseOpts = {
      pixelRatio,
      backgroundColor: '#FFFFFF',
      width: layout.width,
      height: layout.height,
    };

    try {
      return await toPng(exportRef.current, { ...baseOpts, skipFonts: false });
    } catch {
      return await toPng(exportRef.current, { ...baseOpts, skipFonts: true });
    }
  };

  const handleExportPng = async () => {
    if (layout.nodes.length === 0) return;
    setExporting(true);
    try {
      const dataUrl = await captureChartAsPngDataUrl();
      if (!dataUrl) return;
      const link = document.createElement('a');
      link.download = 'department-structure-org-chart.png';
      link.href = dataUrl;
      link.click();
      notify('Exported high-resolution Org Chart PNG');
    } catch {
      notify('Failed to export image', 'error');
    } finally {
      setExporting(false);
    }
  };

  const handleExportPdf = async () => {
    if (layout.nodes.length === 0) return;
    setExporting(true);
    try {
      const dataUrl = await captureChartAsPngDataUrl();
      if (!dataUrl) return;

      // Match the PDF page aspect ratio to the tight chart dimensions so there is no wasted whitespace
      const pxToMm = 0.264583;
      const marginMm = 4;
      const rawW = layout.width * pxToMm;
      const rawH = layout.height * pxToMm;
      const targetLongestMm = Math.max(210, Math.min(380, Math.max(rawW, rawH)));
      const scaleToMm = targetLongestMm / Math.max(rawW, rawH);
      const contentW = rawW * scaleToMm;
      const contentH = rawH * scaleToMm;
      const pageW = contentW + marginMm * 2;
      const pageH = contentH + marginMm * 2;

      const pdf = new jsPDF({
        orientation: pageW >= pageH ? 'landscape' : 'portrait',
        unit: 'mm',
        format: [pageW, pageH],
        compress: true,
      });

      const actualPageW = pdf.internal.pageSize.getWidth();
      const actualPageH = pdf.internal.pageSize.getHeight();
      const availW = actualPageW - marginMm * 2;
      const availH = actualPageH - marginMm * 2;
      const fitScale = Math.min(availW / layout.width, availH / layout.height);
      const drawW = layout.width * fitScale;
      const drawH = layout.height * fitScale;
      const offsetX = (actualPageW - drawW) / 2;
      const offsetY = (actualPageH - drawH) / 2;

      pdf.addImage(dataUrl, 'PNG', offsetX, offsetY, drawW, drawH, undefined, 'FAST');
      pdf.save('department-structure-org-chart.pdf');
      notify('Exported high-resolution tight-fit Org Chart PDF');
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
        {/* Top Centered "Department Structure" Banner with Tight Outer Margins */}
        <div
          style={{ left: CANVAS_MARGIN, right: CANVAS_MARGIN, top: CANVAS_MARGIN, height: BANNER_HEIGHT }}
          className="absolute flex items-center gap-4"
        >
          <div className={`flex-1 h-[2px] ${forcedLight ? 'bg-blue-600' : 'bg-blue-600 dark:bg-blue-500'}`} />
          <div
            className={`px-6 py-1.5 rounded-xl text-center shadow-sm shrink-0 ${
              forcedLight ? 'bg-blue-600 text-white' : 'bg-blue-600 dark:bg-blue-500 text-white'
            }`}
          >
            <div className="text-[13.5px] font-display font-semibold leading-tight tracking-tight">
              Department
            </div>
            <div className="text-[13.5px] font-display font-semibold leading-tight tracking-tight">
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
                  ? 'border-slate-300 bg-white shadow-xs'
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

          <div
            role="group"
            aria-label="Organization chart arrangement"
            className="inline-flex items-center rounded-lg border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-zinc-900/70 p-0.5 shrink-0"
          >
            <button
              type="button"
              onClick={() => setArrangement('balanced')}
              aria-pressed={arrangement === 'balanced'}
              title="Arrange by position rank L→R (ignoring seniority) with Manager small-to-big team progression"
              className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                arrangement === 'balanced'
                  ? 'bg-white dark:bg-zinc-800 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              Balanced
            </button>
            <button
              type="button"
              onClick={() => setArrangement('rank-ltr')}
              aria-pressed={arrangement === 'rank-ltr'}
              title="Arrange branches left-to-right by position rank and seniority"
              className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                arrangement === 'rank-ltr'
                  ? 'bg-white dark:bg-zinc-800 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              L→R
            </button>
            <button
              type="button"
              onClick={() => setArrangement('rank-rtl')}
              aria-pressed={arrangement === 'rank-rtl'}
              title="Arrange branches right-to-left by position rank and seniority"
              className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                arrangement === 'rank-rtl'
                  ? 'bg-white dark:bg-zinc-800 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white'
              }`}
            >
              R→L
            </button>
          </div>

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
            onClick={handleExportPng}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-zinc-900 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <FileImage className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
            <span>{exporting ? 'Exporting...' : 'Export PNG'}</span>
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

      {/* Hidden Unclipped Forced-Light Export Stage (Tight Content Bounds, High-DPI Capture) */}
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
            <div className="px-5 py-3.5 border-b border-neutral-200 dark:border-zinc-800 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-display font-semibold text-neutral-900 dark:text-neutral-100">
                <FileText className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <span>Staff Profile</span>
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

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div className="flex items-center gap-3.5">
                {selectedUser.avatarUrl ? (
                  <button
                    type="button"
                    onClick={() =>
                      setPhotoPreview({ name: selectedUser.fullName, url: selectedUser.avatarUrl })
                    }
                    title="View full-resolution photo"
                    className="group relative shrink-0 rounded-full focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <UserAvatar
                      name={selectedUser.fullName}
                      avatarUrl={selectedUser.avatarUrl}
                      size="xl"
                    />
                    <span className="absolute -bottom-0.5 -right-0.5 h-5 w-5 rounded-full bg-white dark:bg-zinc-900 border border-neutral-200 dark:border-zinc-700 flex items-center justify-center text-neutral-600 dark:text-neutral-300 shadow-xs group-hover:text-blue-600 dark:group-hover:text-blue-400">
                      <ZoomIn className="h-3 w-3" />
                    </span>
                  </button>
                ) : (
                  <UserAvatar
                    name={selectedUser.fullName}
                    avatarUrl={selectedUser.avatarUrl}
                    size="xl"
                  />
                )}
                <div className="min-w-0">
                  <h3 className="text-base font-display font-bold text-neutral-900 dark:text-neutral-100 truncate">
                    {selectedUser.fullName}
                  </h3>
                  <p className="text-xs font-medium text-blue-600 dark:text-blue-400 truncate">
                    {state.positions.find((p) => p.id === selectedUser.positionId)?.title ??
                      (selectedUser.roleIds.includes('role-admin') ? 'Administrator' : 'Staff Member')}
                  </p>
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                    {selectedUser.department} · Started{' '}
                    <span className="font-mono-tabular">
                      {selectedUser.startDate}
                      {selectedUser.startDate ? ` (${formatTenure(selectedUser.startDate)})` : ''}
                    </span>
                  </p>
                </div>
              </div>

              {selectedUser.bio && (
                <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                  {selectedUser.bio}
                </p>
              )}

              <div className="space-y-2 pt-3 border-t border-neutral-100 dark:border-zinc-800 text-xs">
                <div className="flex items-center gap-2.5 text-neutral-600 dark:text-neutral-300">
                  <Mail className="h-3.5 w-3.5 text-neutral-400 shrink-0" />
                  <span className="truncate">{selectedUser.email}</span>
                </div>
                <div className="flex items-center gap-2.5 text-neutral-600 dark:text-neutral-300">
                  <Phone className="h-3.5 w-3.5 text-neutral-400 shrink-0" />
                  <span className="font-mono-tabular">{selectedUser.phone || 'Not provided'}</span>
                </div>
                <div className="flex items-center gap-2.5 text-neutral-600 dark:text-neutral-300">
                  <MapPin className="h-3.5 w-3.5 text-neutral-400 shrink-0" />
                  <span>{selectedUser.location || 'HQ'}</span>
                </div>
              </div>

              <div className="space-y-2.5 pt-3 border-t border-neutral-100 dark:border-zinc-800 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="text-[11px] text-neutral-500 dark:text-neutral-400">Direct Manager</span>
                    <div className="mt-0.5 font-medium text-neutral-900 dark:text-neutral-100">
                      {selectedUser.managerId ? (
                        (() => {
                          const mgr = state.users.find((u) => u.id === selectedUser.managerId);
                          return mgr ? (
                            <button
                              type="button"
                              onClick={() => setSelectedUserId(mgr.id)}
                              className="text-left hover:text-blue-600 dark:hover:text-blue-400 underline-offset-2 hover:underline"
                            >
                              {mgr.fullName}
                            </button>
                          ) : (
                            'None'
                          );
                        })()
                      ) : (
                        'Top-Level Root'
                      )}
                    </div>
                  </div>

                  <div>
                    <span className="text-[11px] text-neutral-500 dark:text-neutral-400">Assigned Mentor</span>
                    <div className="mt-0.5 font-medium text-neutral-900 dark:text-neutral-100 flex items-center gap-1">
                      <UserCheck className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400 shrink-0" />
                      {selectedUser.mentorId ? (
                        (() => {
                          const mnt = state.users.find((u) => u.id === selectedUser.mentorId);
                          return mnt ? (
                            <button
                              type="button"
                              onClick={() => setSelectedUserId(mnt.id)}
                              className="text-left hover:text-blue-600 dark:hover:text-blue-400 underline-offset-2 hover:underline truncate"
                            >
                              {mnt.fullName}
                            </button>
                          ) : (
                            <span>None</span>
                          );
                        })()
                      ) : (
                        <span className="text-neutral-400 font-normal">None assigned</span>
                      )}
                    </div>
                  </div>
                </div>

                <div>
                  <span className="text-[11px] text-neutral-500 dark:text-neutral-400">Direct Reports</span>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {selectedDirectReports.map((rep) => (
                      <button
                        key={rep.id}
                        type="button"
                        onClick={() => setSelectedUserId(rep.id)}
                        className="px-2 py-0.5 rounded-md border border-neutral-200 dark:border-zinc-800 hover:border-blue-500 text-neutral-700 dark:text-neutral-200"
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

              {(selectedUser.positionHistory ?? []).length > 0 && (
                <div className="space-y-2.5 pt-3 border-t border-neutral-100 dark:border-zinc-800">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                    <Briefcase className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                    <span>Career History</span>
                  </div>
                  <div className="relative ml-2 pl-4 space-y-2.5">
                    {[...(selectedUser.positionHistory ?? [])]
                      .sort((a, b) => (a.isCurrent === b.isCurrent ? (b.startDate || '').localeCompare(a.startDate || '') : a.isCurrent ? -1 : 1))
                      .map((entry, idx, arr) => (
                        <div key={entry.id} className="relative">
                          {idx < arr.length - 1 && (
                            <span
                              aria-hidden="true"
                              className="absolute -left-4 top-2.5 bottom-[-12px] w-px bg-neutral-200 dark:bg-zinc-800"
                            />
                          )}
                          <span
                            aria-hidden="true"
                            className={`absolute -left-[19px] top-1 h-2 w-2 rounded-full ${
                              entry.isCurrent
                                ? 'bg-blue-600 dark:bg-blue-400'
                                : 'bg-neutral-400 dark:bg-zinc-600'
                            }`}
                          />
                          <div className="text-xs font-medium text-neutral-900 dark:text-neutral-100">
                            {entry.title}
                          </div>
                          <div className="text-[11px] text-neutral-500 dark:text-neutral-400 font-mono-tabular">
                            {entry.changeType} · {formatMonthYear(entry.startDate)} –{' '}
                            {entry.isCurrent ? 'Present' : formatMonthYear(entry.endDate)}
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              )}

              {(() => {
                const earned = state.enrollments.filter(
                  (e) => e.userId === selectedUser.id && e.passed
                );
                if (earned.length === 0) return null;
                return (
                  <div className="space-y-2 pt-3 border-t border-neutral-100 dark:border-zinc-800">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                      <Award className="h-3.5 w-3.5 text-amber-500" />
                      <span>Earned Certifications ({earned.length})</span>
                    </div>
                    <div className="space-y-1.5">
                      {earned.map((enr) => {
                        const crs = state.courses.find((c) => c.id === enr.courseId);
                        return (
                          <div
                            key={enr.id}
                            className="rounded-lg border border-neutral-200 dark:border-zinc-800 px-2.5 py-1.5 text-xs flex items-center justify-between gap-2"
                          >
                            <span className="font-medium text-neutral-800 dark:text-neutral-200 truncate">
                              {crs?.title ?? 'Course'}
                            </span>
                            <span className="text-[11px] font-mono-tabular text-neutral-400 shrink-0">
                              {enr.completedAt?.slice(0, 10) ?? ''}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              <div className="pt-3 border-t border-neutral-100 dark:border-zinc-800 text-[11px] text-neutral-400">
                {canEditOrg
                  ? 'Toggle Edit Mode in the toolbar to drag reporting lines or manage vacant roles.'
                  : 'Org Chart quick-view is read-only. Manage reporting lines in Staff Directory.'}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Full-Resolution Portrait Lightbox */}
      {photoPreview && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/80" onClick={() => setPhotoPreview(null)} />
          <div className="relative z-10 max-w-2xl rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-3 shadow-2xl">
            <div className="flex items-center justify-between gap-3 pb-2.5 px-1">
              <span className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 truncate">
                {photoPreview.name}
              </span>
              <button
                type="button"
                onClick={() => setPhotoPreview(null)}
                className="p-1 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                aria-label="Close photo preview"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <img
              src={photoPreview.url}
              alt={photoPreview.name}
              referrerPolicy="no-referrer"
              className="max-h-[78vh] max-w-[85vw] rounded-lg object-contain bg-neutral-100 dark:bg-zinc-900"
            />
          </div>
        </div>
      )}
    </div>
  );
};
