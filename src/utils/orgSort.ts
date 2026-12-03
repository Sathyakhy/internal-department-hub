import { Position, ProjectPM, ProjectRoleItem, User } from '../types';

export function sortPositionsByRank(positions: Position[]): Position[] {
  return [...positions].sort((a, b) => {
    const rankDiff = (b.priorityLevel ?? 0) - (a.priorityLevel ?? 0);
    if (rankDiff !== 0) return rankDiff;
    const titleDiff = a.title.localeCompare(b.title);
    if (titleDiff !== 0) return titleDiff;
    return a.level.localeCompare(b.level);
  });
}

export function sortProjectRolesByRank(projectRoles: ProjectRoleItem[]): ProjectRoleItem[] {
  return [...projectRoles].sort((a, b) => {
    const rankDiff = (b.priorityLevel ?? 0) - (a.priorityLevel ?? 0);
    if (rankDiff !== 0) return rankDiff;
    return a.name.localeCompare(b.name);
  });
}

export function getStakeholderRoles(
  pm: Pick<ProjectPM, 'role' | 'roles'>,
  projectRoles?: ProjectRoleItem[]
): string[] {
  const raw =
    pm.roles && pm.roles.length > 0
      ? pm.roles
      : pm.role
      ? pm.role
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const r of raw) {
    const trimmed = r.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(trimmed);
  }
  if (!projectRoles || projectRoles.length === 0 || deduped.length <= 1) {
    return deduped;
  }
  const rankMap = new Map<string, number>();
  for (const pr of projectRoles) {
    rankMap.set(pr.name.trim().toLowerCase(), pr.priorityLevel ?? 0);
  }
  return [...deduped].sort((a, b) => {
    const ra = rankMap.get(a.toLowerCase()) ?? Number.NEGATIVE_INFINITY;
    const rb = rankMap.get(b.toLowerCase()) ?? Number.NEGATIVE_INFINITY;
    if (rb !== ra) return rb - ra;
    return a.localeCompare(b);
  });
}

export function sortProjectStakeholdersByRank(
  pms: ProjectPM[],
  projectRoles: ProjectRoleItem[]
): ProjectPM[] {
  const rankMap = new Map<string, number>();
  for (const pr of projectRoles) {
    rankMap.set(pr.name.trim().toLowerCase(), pr.priorityLevel ?? 0);
  }
  const bestRank = (pm: ProjectPM): number => {
    const roles = getStakeholderRoles(pm);
    if (roles.length === 0) return Number.NEGATIVE_INFINITY;
    let maxRank = Number.NEGATIVE_INFINITY;
    for (const r of roles) {
      const rank = rankMap.get(r.toLowerCase());
      if (rank !== undefined && rank > maxRank) maxRank = rank;
    }
    return maxRank;
  };
  return [...pms].sort((a, b) => {
    const rankDiff = bestRank(b) - bestRank(a);
    if (rankDiff !== 0) return rankDiff;
    return a.name.localeCompare(b.name);
  });
}

export function compareUsersByRankAndJoinDate(
  a: User,
  b: User,
  posMap: Map<string, Position>
): number {
  const posA = a.positionId ? posMap.get(a.positionId) : undefined;
  const posB = b.positionId ? posMap.get(b.positionId) : undefined;

  const rankA = posA ? posA.priorityLevel : Number.NEGATIVE_INFINITY;
  const rankB = posB ? posB.priorityLevel : Number.NEGATIVE_INFINITY;
  if (rankB !== rankA) return rankB - rankA;

  const dateA = a.startDate?.trim() || '';
  const dateB = b.startDate?.trim() || '';
  if (dateA && dateB) {
    const dateDiff = dateA.localeCompare(dateB);
    if (dateDiff !== 0) return dateDiff;
  } else if (dateA !== dateB) {
    return dateA ? -1 : 1;
  }

  return a.fullName.localeCompare(b.fullName);
}

export function sortUsersByRankAndJoinDate(users: User[], positions: Position[]): User[] {
  const posMap = new Map<string, Position>(positions.map((p) => [p.id, p]));
  return [...users].sort((a, b) => compareUsersByRankAndJoinDate(a, b, posMap));
}

export interface StaffOrgTreeNode {
  user: User;
  position: Position | undefined;
  depth: number;
  isRoot: boolean;
  isManager: boolean;
  descendantCount: number;
  children: StaffOrgTreeNode[];
}

/**
 * Builds a cycle-safe organizational tree from `users` using `managerId`,
 * ordering roots and siblings at every depth by seniority
 * (Position.priorityLevel descending, then earlier startDate ascending).
 */
export function buildStaffOrgTree(users: User[], positions: Position[]): StaffOrgTreeNode[] {
  if (users.length === 0) return [];

  const userMap = new Map<string, User>(users.map((u) => [u.id, u]));
  const posMap = new Map<string, Position>(positions.map((p) => [p.id, p]));

  // Break any circular manager chains deterministically by keeping the highest-seniority member as root
  const brokenCycleRoots = new Set<string>();
  const globalVisited = new Set<string>();

  for (const user of users) {
    if (globalVisited.has(user.id)) continue;
    const path: string[] = [];
    const pathSet = new Set<string>();
    let curr: User | undefined = user;
    while (curr && curr.managerId && userMap.has(curr.managerId)) {
      if (pathSet.has(curr.id)) {
        const cycleStartIdx = path.indexOf(curr.id);
        const cycleIds = path.slice(cycleStartIdx);
        cycleIds.sort((aId, bId) =>
          compareUsersByRankAndJoinDate(userMap.get(aId)!, userMap.get(bId)!, posMap)
        );
        brokenCycleRoots.add(cycleIds[0]);
        break;
      }
      if (globalVisited.has(curr.id)) break;
      path.push(curr.id);
      pathSet.add(curr.id);
      curr = userMap.get(curr.managerId);
    }
    for (const id of path) globalVisited.add(id);
  }

  const getEffectiveManagerId = (u: User): string | null => {
    if (brokenCycleRoots.has(u.id)) return null;
    if (u.managerId && u.managerId !== u.id && userMap.has(u.managerId)) {
      return u.managerId;
    }
    return null;
  };

  const childrenByManager = new Map<string | null, User[]>();
  for (const u of users) {
    const mgrId = getEffectiveManagerId(u);
    const list = childrenByManager.get(mgrId) ?? [];
    list.push(u);
    childrenByManager.set(mgrId, list);
  }

  const sortSiblings = (list: User[]): User[] =>
    [...list].sort((a, b) => compareUsersByRankAndJoinDate(a, b, posMap));

  const buildNode = (u: User, depth: number, visited: Set<string>): StaffOrgTreeNode => {
    const nextVisited = new Set(visited);
    nextVisited.add(u.id);
    const rawChildren = sortSiblings(
      (childrenByManager.get(u.id) ?? []).filter((c) => !nextVisited.has(c.id))
    );
    const childNodes = rawChildren.map((child) => buildNode(child, depth + 1, nextVisited));
    const descendantCount = childNodes.reduce((sum, c) => sum + 1 + c.descendantCount, 0);

    return {
      user: u,
      position: u.positionId ? posMap.get(u.positionId) : undefined,
      depth,
      isRoot: depth === 0,
      isManager: childNodes.length > 0,
      descendantCount,
      children: childNodes,
    };
  };

  const roots = sortSiblings(childrenByManager.get(null) ?? []);
  return roots.map((r) => buildNode(r, 0, new Set<string>()));
}

/**
 * Filters an organizational tree by search query on name, position title, or department,
 * keeping ancestor branches visible whenever any descendant matches.
 */
export function filterStaffOrgTree(nodes: StaffOrgTreeNode[], query: string): StaffOrgTreeNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;

  const result: StaffOrgTreeNode[] = [];
  for (const node of nodes) {
    const selfMatches =
      node.user.fullName.toLowerCase().includes(q) ||
      (node.position?.title.toLowerCase().includes(q) ?? false) ||
      node.user.department.toLowerCase().includes(q);
    const filteredChildren = filterStaffOrgTree(node.children, q);

    if (selfMatches || filteredChildren.length > 0) {
      result.push({
        ...node,
        children: filteredChildren.length > 0 ? filteredChildren : selfMatches ? node.children : [],
      });
    }
  }
  return result;
}

