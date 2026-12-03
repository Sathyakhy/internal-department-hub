import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, CornerDownRight, Search, Users, X } from 'lucide-react';
import { Position, User } from '../../types';
import {
  buildStaffOrgTree,
  filterStaffOrgTree,
  StaffOrgTreeNode,
} from '../../utils/orgSort';
import { UserAvatar } from './UserAvatar';

interface StaffTreePickerProps {
  users: User[];
  positions: Position[];
  selectedUserId: string;
  currentUserId: string;
  onSelect: (userId: string) => void;
  id?: string;
}

export const StaffTreePicker: React.FC<StaffTreePickerProps> = ({
  users,
  positions,
  selectedUserId,
  currentUserId,
  onSelect,
  id = 'portfolio-employee-select',
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const orgTree = useMemo(() => buildStaffOrgTree(users, positions), [users, positions]);
  const filteredTree = useMemo(
    () => filterStaffOrgTree(orgTree, query),
    [orgTree, query]
  );

  const selectedUser = useMemo(
    () => users.find((u) => u.id === selectedUserId) ?? users[0],
    [users, selectedUserId]
  );
  const selectedPosition = useMemo(
    () => positions.find((p) => p.id === selectedUser?.positionId),
    [positions, selectedUser]
  );

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => searchInputRef.current?.focus(), 20);

    const handleMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const handleSelectUser = (userId: string) => {
    onSelect(userId);
    setOpen(false);
    setQuery('');
  };

  const renderNode = (node: StaffOrgTreeNode): React.ReactNode => {
    const isSelected = node.user.id === selectedUserId;
    const isMe = node.user.id === currentUserId;
    const tierLabel = node.isRoot
      ? 'Head'
      : node.isManager
      ? 'Supervisor'
      : 'Member';

    const indentPx = 10 + node.depth * 18;

    return (
      <React.Fragment key={node.user.id}>
        <button
          type="button"
          role="option"
          aria-selected={isSelected}
          onClick={() => handleSelectUser(node.user.id)}
          style={{ paddingLeft: `${indentPx}px` }}
          className={`w-full pr-3 py-2 flex items-center justify-between gap-2.5 text-left transition-colors ${
            isSelected
              ? 'bg-sky-50/90 dark:bg-sky-950/50 text-sky-900 dark:text-sky-100'
              : node.isRoot
              ? 'bg-neutral-50/80 dark:bg-zinc-900/60 hover:bg-neutral-100/80 dark:hover:bg-zinc-900 text-neutral-900 dark:text-neutral-100'
              : node.isManager
              ? 'bg-neutral-50/40 dark:bg-zinc-900/30 hover:bg-neutral-100/70 dark:hover:bg-zinc-900 text-neutral-900 dark:text-neutral-100'
              : 'hover:bg-neutral-50 dark:hover:bg-zinc-900/60 text-neutral-800 dark:text-neutral-200'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {node.depth > 0 && (
              <CornerDownRight className="h-3.5 w-3.5 text-neutral-400 dark:text-zinc-500 shrink-0" />
            )}
            <UserAvatar name={node.user.fullName} avatarUrl={node.user.avatarUrl} size="xs" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className={`text-xs truncate ${
                    node.isRoot || node.isManager ? 'font-semibold' : 'font-medium'
                  }`}
                >
                  {node.user.fullName}
                  {isMe ? ' (Me)' : ''}
                </span>
                {(node.isRoot || node.isManager) && (
                  <span
                    className={`shrink-0 text-[10px] font-medium px-1.5 py-0.5 rounded border ${
                      node.isRoot
                        ? 'border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300'
                        : 'border-neutral-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-neutral-600 dark:text-neutral-300'
                    }`}
                  >
                    {tierLabel}
                    {node.descendantCount > 0 ? ` · ${node.descendantCount}` : ''}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                {node.position?.title ?? 'Team Member'}
                {node.user.department ? ` · ${node.user.department}` : ''}
              </div>
            </div>
          </div>

          {isSelected && (
            <Check className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
          )}
        </button>

        {node.children.length > 0 && (
          <div className="divide-y divide-neutral-100/70 dark:divide-zinc-800/40">
            {node.children.map((child) => renderNode(child))}
          </div>
        )}
      </React.Fragment>
    );
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-2 rounded-lg border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black hover:border-neutral-300 dark:hover:border-zinc-700 px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100 transition-colors max-w-[260px]"
      >
        {selectedUser && (
          <UserAvatar name={selectedUser.fullName} avatarUrl={selectedUser.avatarUrl} size="xs" />
        )}
        <div className="min-w-0 text-left">
          <div className="font-medium truncate">
            {selectedUser ? (
              <>
                {selectedUser.fullName}
                {selectedUser.id === currentUserId ? ' (Me)' : ''}
              </>
            ) : (
              'Select staff'
            )}
          </div>
          {selectedPosition && (
            <div className="text-[10px] text-neutral-500 dark:text-neutral-400 truncate leading-tight">
              {selectedPosition.title}
            </div>
          )}
        </div>
        <ChevronDown
          className={`h-3.5 w-3.5 text-neutral-400 shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Organizational Staff Selector"
          className="absolute right-0 mt-1.5 z-40 w-[340px] sm:w-[390px] max-w-[calc(100vw-2rem)] rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] shadow-xl overflow-hidden"
        >
          <div className="p-2.5 border-b border-neutral-200 dark:border-zinc-800 bg-neutral-50/70 dark:bg-zinc-950/60 space-y-2">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search staff, title, or department..."
                className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black pl-8 pr-7 py-1.5 text-xs text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 focus:outline-none focus:border-sky-500"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                  aria-label="Clear staff search"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <div className="flex items-center justify-between text-[11px] text-neutral-500 dark:text-neutral-400 px-0.5">
              <span className="inline-flex items-center gap-1">
                <Users className="h-3 w-3" />
                <span>Ordered by Org Hierarchy &amp; Seniority</span>
              </span>
              <span className="font-mono-tabular">{users.length} staff</span>
            </div>
          </div>

          <div className="max-h-[340px] overflow-y-auto divide-y divide-neutral-100 dark:divide-zinc-800/60">
            {filteredTree.length > 0 ? (
              filteredTree.map((rootNode) => renderNode(rootNode))
            ) : (
              <div className="p-6 text-center text-xs text-neutral-500 dark:text-neutral-400">
                No staff members match &ldquo;{query}&rdquo;.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
