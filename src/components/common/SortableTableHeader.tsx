import React from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Filter, X } from 'lucide-react';
import { SortState } from '../../utils/tableSort';

interface SortableThProps<K extends string> {
  label: string;
  sortKey: K;
  sort: SortState<K>;
  onSort: (key: K) => void;
  align?: 'left' | 'right' | 'center';
  className?: string;
}

export function SortableTh<K extends string>({
  label,
  sortKey,
  sort,
  onSort,
  align = 'left',
  className = '',
}: SortableThProps<K>) {
  const isActive = sort.key === sortKey;
  const justifyCls =
    align === 'right' ? 'justify-end text-right' : align === 'center' ? 'justify-center text-center' : 'justify-start text-left';

  return (
    <th className={`select-none ${className}`}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`group inline-flex items-center gap-1 w-full font-medium whitespace-nowrap transition-colors ${justifyCls} ${
          isActive
            ? 'text-sky-700 dark:text-sky-400'
            : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100'
        }`}
        title={`Sort by ${label}`}
      >
        <span>{label}</span>
        {isActive ? (
          sort.direction === 'asc' ? (
            <ArrowUp className="h-3 w-3 shrink-0 text-sky-600 dark:text-sky-400" />
          ) : (
            <ArrowDown className="h-3 w-3 shrink-0 text-sky-600 dark:text-sky-400" />
          )
        ) : (
          <ArrowUpDown className="h-3 w-3 shrink-0 opacity-40 group-hover:opacity-90 transition-opacity" />
        )}
      </button>
    </th>
  );
}

interface ColumnFilterToggleButtonProps {
  open: boolean;
  activeCount: number;
  onToggle: () => void;
  onClear?: () => void;
}

export const ColumnFilterToggleButton: React.FC<ColumnFilterToggleButtonProps> = ({
  open,
  activeCount,
  onToggle,
  onClear,
}) => (
  <div className="inline-flex items-center gap-1.5">
    <button
      type="button"
      onClick={onToggle}
      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap transition-colors ${
        open || activeCount > 0
          ? 'border-sky-600 bg-sky-50 text-sky-700 dark:bg-sky-500/10 dark:text-sky-400 dark:border-sky-500/50'
          : 'border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black text-neutral-600 dark:text-neutral-300 hover:bg-neutral-50 dark:hover:bg-zinc-900'
      }`}
    >
      <Filter className="h-3.5 w-3.5" />
      <span>Column Filters</span>
      {activeCount > 0 && (
        <span className="font-mono-tabular text-[11px] font-semibold">({activeCount})</span>
      )}
    </button>
    {activeCount > 0 && onClear && (
      <button
        type="button"
        onClick={onClear}
        title="Clear column filters"
        className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-neutral-200 dark:border-zinc-800 text-xs text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
      >
        <X className="h-3 w-3" />
        <span>Clear</span>
      </button>
    )}
  </div>
);

interface ColumnFilterInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}

export const ColumnFilterInput: React.FC<ColumnFilterInputProps> = ({
  value,
  onChange,
  placeholder = 'Filter...',
}) => (
  <input
    type="text"
    value={value}
    onChange={(e) => onChange(e.target.value)}
    placeholder={placeholder}
    className="w-full min-w-[70px] rounded border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2 py-1 text-[11px] font-normal text-neutral-800 dark:text-neutral-200 placeholder:text-neutral-400 focus:outline-none focus:border-sky-500"
  />
);
