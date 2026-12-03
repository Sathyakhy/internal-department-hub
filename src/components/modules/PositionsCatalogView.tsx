import React, { useMemo, useState } from 'react';
import { Briefcase, Edit2, Plus, Search, Trash2, X } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { Position } from '../../types';
import { downloadExcelTemplate } from '../../utils/excel';
import { sortPositionsByRank } from '../../utils/orgSort';
import { matchesText, sortRows, useTableSort } from '../../utils/tableSort';
import {
  ColumnFilterInput,
  ColumnFilterToggleButton,
  SortableTh,
} from '../common/SortableTableHeader';
import { ExcelImportActions } from '../common/ExcelImportActions';

export const PositionsCatalogView: React.FC = () => {
  const { state, canEdit, createPosition, updatePosition, deletePosition, importPositions, notify } = useAppStore();
  const editable = canEdit('positions');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Position | null>(null);
  const [form, setForm] = useState({
    title: '',
    level: 'L4',
    priorityLevel: 50,
    description: '',
  });

  const [search, setSearch] = useState('');
  const [levelFilter, setLevelFilter] = useState('all');

  const { sort, requestSort } = useTableSort<
    'title' | 'level' | 'priorityLevel' | 'count' | 'description'
  >('priorityLevel', 'desc');

  const [showColFilters, setShowColFilters] = useState(false);
  const [colFilters, setColFilters] = useState({
    title: '',
    level: '',
    priorityLevel: '',
    count: '',
    description: '',
  });

  const allLevels = useMemo(() => {
    const set = new Set<string>();
    for (const p of state.positions) {
      if (p.level?.trim()) set.add(p.level.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [state.positions]);

  const activeColFilterCount = useMemo(() => {
    return Object.values(colFilters).filter((v) => v.trim().length > 0).length;
  }, [colFilters]);

  const sortedAndFiltered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = state.positions.map((pos) => {
      const count = state.users.filter((u) => u.isActive && u.positionId === pos.id).length;
      return { pos, count };
    });

    const filtered = rows.filter(({ pos, count }) => {
      if (levelFilter !== 'all' && pos.level.toLowerCase() !== levelFilter.toLowerCase()) {
        return false;
      }
      if (q) {
        const matchTitle = pos.title.toLowerCase().includes(q);
        const matchLevel = pos.level.toLowerCase().includes(q);
        const matchDesc = pos.description.toLowerCase().includes(q);
        if (!matchTitle && !matchLevel && !matchDesc) return false;
      }
      if (!matchesText(pos.title, colFilters.title)) return false;
      if (!matchesText(pos.level, colFilters.level)) return false;
      if (!matchesText(pos.priorityLevel, colFilters.priorityLevel)) return false;
      if (!matchesText(count, colFilters.count)) return false;
      if (!matchesText(pos.description, colFilters.description)) return false;
      return true;
    });

    if (sort.key === null) {
      return [...filtered].sort((a, b) => {
        const rankDiff = (b.pos.priorityLevel ?? 0) - (a.pos.priorityLevel ?? 0);
        if (rankDiff !== 0) return rankDiff;
        return a.pos.title.localeCompare(b.pos.title);
      });
    }

    return sortRows(filtered, sort, {
      title: ({ pos }) => pos.title,
      level: ({ pos }) => pos.level,
      priorityLevel: ({ pos }) => pos.priorityLevel,
      count: ({ count }) => count,
      description: ({ pos }) => pos.description,
    });
  }, [state.positions, state.users, search, levelFilter, colFilters, sort]);

  const openCreate = () => {
    setEditing(null);
    setForm({ title: '', level: 'L4', priorityLevel: 50, description: '' });
    setModalOpen(true);
  };

  const openEdit = (pos: Position) => {
    setEditing(pos);
    setForm({
      title: pos.title,
      level: pos.level,
      priorityLevel: pos.priorityLevel,
      description: pos.description,
    });
    setModalOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editable || !form.title.trim()) return;
    if (editing) {
      updatePosition(editing.id, form);
    } else {
      createPosition(form);
    }
    setModalOpen(false);
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-display font-semibold text-neutral-900 dark:text-neutral-100">
            Positions Catalog
          </h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            Defines job titles, career bands, and priority rank used for deterministic Org Chart sibling sorting.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px]">
            <Search className="h-3.5 w-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search positions..."
              className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black pl-8 pr-3 py-1.5 text-xs text-neutral-900 dark:text-neutral-100 focus:outline-none focus:border-sky-500"
            />
          </div>

          {allLevels.length > 0 && (
            <select
              value={levelFilter}
              onChange={(e) => setLevelFilter(e.target.value)}
              className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
            >
              <option value="all">All Levels</option>
              {allLevels.map((lvl) => (
                <option key={lvl} value={lvl}>
                  {lvl}
                </option>
              ))}
            </select>
          )}

          <ColumnFilterToggleButton
            open={showColFilters}
            activeCount={activeColFilterCount}
            onToggle={() => setShowColFilters((v) => !v)}
            onClear={() =>
              setColFilters({
                title: '',
                level: '',
                priorityLevel: '',
                count: '',
                description: '',
              })
            }
          />

          {editable && (
            <>
              <ExcelImportActions
                templateTitle="Download Positions Excel Template (.xlsx)"
                importTitle="Import Positions from Excel (.xlsx / .csv)"
                onDownloadTemplate={() =>
                  downloadExcelTemplate('positions-import-template.xlsx', 'Positions', [
                    { header: 'Title', example: 'Senior Engineer', width: 24 },
                    { header: 'Level', example: 'L4', width: 12 },
                    { header: 'Priority Rank', example: 60, width: 16 },
                    { header: 'Description', example: 'Technical delivery and architecture mentoring', width: 42 },
                  ])
                }
                onImportRows={importPositions}
                onError={(msg) => notify(msg, 'error')}
              />
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium whitespace-nowrap"
              >
                <Plus className="h-4 w-4" />
                <span>Add Position</span>
              </button>
            </>
          )}
        </div>
      </div>

      <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-500 dark:text-neutral-400">
              <SortableTh label="Position Title" sortKey="title" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="Band / Level" sortKey="level" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="Org Priority Rank" sortKey="priorityLevel" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="Active Staff" sortKey="count" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="Description" sortKey="description" sort={sort} onSort={requestSort} className="py-3 px-4" />
              {editable && <th className="py-3 px-4 text-right">Actions</th>}
            </tr>
            {showColFilters && (
              <tr className="border-b border-neutral-200 dark:border-zinc-800 bg-neutral-50/70 dark:bg-zinc-900/40">
                <th className="py-1.5 px-3">
                  <ColumnFilterInput
                    value={colFilters.title}
                    onChange={(v) => setColFilters((p) => ({ ...p, title: v }))}
                    placeholder="Filter title..."
                  />
                </th>
                <th className="py-1.5 px-3">
                  <ColumnFilterInput
                    value={colFilters.level}
                    onChange={(v) => setColFilters((p) => ({ ...p, level: v }))}
                    placeholder="Filter level..."
                  />
                </th>
                <th className="py-1.5 px-3">
                  <ColumnFilterInput
                    value={colFilters.priorityLevel}
                    onChange={(v) => setColFilters((p) => ({ ...p, priorityLevel: v }))}
                    placeholder="Filter rank..."
                  />
                </th>
                <th className="py-1.5 px-3">
                  <ColumnFilterInput
                    value={colFilters.count}
                    onChange={(v) => setColFilters((p) => ({ ...p, count: v }))}
                    placeholder="Filter count..."
                  />
                </th>
                <th className="py-1.5 px-3">
                  <ColumnFilterInput
                    value={colFilters.description}
                    onChange={(v) => setColFilters((p) => ({ ...p, description: v }))}
                    placeholder="Filter description..."
                  />
                </th>
                {editable && <th className="py-1.5 px-3" />}
              </tr>
            )}
          </thead>
          <tbody className="divide-y divide-neutral-100 dark:divide-zinc-800 text-sm">
            {sortedAndFiltered.map(({ pos, count }) => {
              return (
                <tr key={pos.id} className="hover:bg-neutral-50 dark:hover:bg-zinc-900/60">
                  <td className="py-3 px-4 font-medium text-neutral-900 dark:text-neutral-100 flex items-center gap-2 whitespace-nowrap">
                    <Briefcase className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" />
                    <span>{pos.title}</span>
                  </td>
                  <td className="py-3 px-4 font-mono-tabular text-xs text-neutral-700 dark:text-neutral-300">
                    {pos.level}
                  </td>
                  <td className="py-3 px-4 font-mono-tabular text-xs font-semibold text-amber-600 dark:text-amber-400">
                    {pos.priorityLevel}
                  </td>
                  <td className="py-3 px-4 font-mono-tabular text-xs text-neutral-600 dark:text-neutral-400">
                    {count}
                  </td>
                  <td className="py-3 px-4 text-xs text-neutral-500 dark:text-neutral-400 max-w-md">
                    {pos.description}
                  </td>
                  {editable && (
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openEdit(pos)}
                        className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                        aria-label={`Edit ${pos.title}`}
                      >
                        <Edit2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deletePosition(pos.id)}
                        className="p-1.5 rounded-lg text-neutral-400 hover:text-red-600 dark:hover:text-red-400"
                        aria-label={`Delete ${pos.title}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
            {sortedAndFiltered.length === 0 && (
              <tr>
                <td
                  colSpan={editable ? 6 : 5}
                  className="py-10 px-4 text-center text-sm text-neutral-500 dark:text-neutral-400"
                >
                  No positions match your search and filter criteria.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/65" onClick={() => setModalOpen(false)} />
          <div className="relative z-10 w-full max-w-md rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-display font-semibold text-neutral-900 dark:text-neutral-100">
                {editing ? 'Edit Position' : 'New Position'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="text-neutral-400 hover:text-neutral-200">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Title</label>
                <input
                  required
                  type="text"
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Level</label>
                  <input
                    required
                    type="text"
                    value={form.level}
                    onChange={(e) => setForm({ ...form, level: e.target.value })}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    Priority Rank (1-100)
                  </label>
                  <input
                    required
                    type="number"
                    min={1}
                    max={200}
                    value={form.priorityLevel}
                    onChange={(e) => setForm({ ...form, priorityLevel: Number(e.target.value) })}
                    className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Description</label>
                <textarea
                  rows={3}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-700 dark:text-neutral-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium"
                >
                  {editing ? 'Save Changes' : 'Create Position'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
