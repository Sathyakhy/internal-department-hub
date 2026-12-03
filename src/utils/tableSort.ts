import { useCallback, useState } from 'react';

export type SortDirection = 'asc' | 'desc';

export interface SortState<K extends string = string> {
  key: K | null;
  direction: SortDirection;
}

export function toggleSortState<K extends string>(prev: SortState<K>, key: K): SortState<K> {
  if (prev.key !== key) {
    return { key, direction: 'asc' };
  }
  if (prev.direction === 'asc') {
    return { key, direction: 'desc' };
  }
  return { key: null, direction: 'asc' };
}

export function useTableSort<K extends string>(
  initialKey: K | null = null,
  initialDirection: SortDirection = 'asc'
) {
  const [sort, setSort] = useState<SortState<K>>({
    key: initialKey,
    direction: initialDirection,
  });

  const requestSort = useCallback((key: K) => {
    setSort((prev) => toggleSortState(prev, key));
  }, []);

  const resetSort = useCallback(() => {
    setSort({ key: initialKey, direction: initialDirection });
  }, [initialKey, initialDirection]);

  return { sort, setSort, requestSort, resetSort };
}

export function compareValues(
  a: string | number | boolean | null | undefined,
  b: string | number | boolean | null | undefined,
  direction: SortDirection = 'asc'
): number {
  const aEmpty = a === null || a === undefined || a === '';
  const bEmpty = b === null || b === undefined || b === '';
  if (aEmpty && bEmpty) return 0;
  // Always keep empty values at the bottom for clean reading
  if (aEmpty) return 1;
  if (bEmpty) return -1;

  let cmp = 0;
  if (typeof a === 'number' && typeof b === 'number') {
    cmp = a - b;
  } else if (typeof a === 'boolean' && typeof b === 'boolean') {
    cmp = Number(a) - Number(b);
  } else {
    cmp = String(a).localeCompare(String(b), undefined, {
      numeric: true,
      sensitivity: 'base',
    });
  }

  return direction === 'asc' ? cmp : -cmp;
}

export function sortRows<T, K extends string>(
  rows: readonly T[],
  sort: SortState<K>,
  accessors: Record<K, (row: T) => string | number | boolean | null | undefined>
): T[] {
  if (!sort.key) return [...rows];
  const getter = accessors[sort.key];
  if (!getter) return [...rows];
  return [...rows].sort((a, b) => compareValues(getter(a), getter(b), sort.direction));
}

export function matchesText(value: string | number | null | undefined, filter: string | undefined): boolean {
  const q = (filter ?? '').trim().toLowerCase();
  if (!q) return true;
  if (value === null || value === undefined) return false;
  return String(value).toLowerCase().includes(q);
}
