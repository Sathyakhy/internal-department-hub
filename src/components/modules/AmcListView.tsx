import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Edit2,
  FileCheck2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { AmcContract, AmcCoverageLevel, AmcStatus } from '../../types';
import { downloadExcelTemplate } from '../../utils/excel';
import { downloadCsv } from '../../utils/rbac';
import { matchesText, sortRows, useTableSort } from '../../utils/tableSort';
import { ExcelImportActions } from '../common/ExcelImportActions';
import {
  ColumnFilterInput,
  ColumnFilterToggleButton,
  SortableTh,
} from '../common/SortableTableHeader';

const SLA_TIERS: AmcCoverageLevel[] = ['24x7', '8x5 NBD', 'Preventive + On-Call', 'Software Support'];
const AMC_STATUSES: AmcStatus[] = ['Active', 'Expiring Soon', 'Expired', 'Pending Renewal', 'Cancelled'];

const STATUS_BADGE: Record<AmcStatus, string> = {
  Active: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-400',
  'Expiring Soon': 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-400',
  Expired: 'border-red-200 bg-red-50 text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400',
  'Pending Renewal': 'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-400',
  Cancelled: 'border-neutral-200 bg-neutral-100 text-neutral-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-neutral-400',
};

type AmcSortKey =
  | 'contractNumber'
  | 'title'
  | 'customer'
  | 'vendorProduct'
  | 'assetsCount'
  | 'pic'
  | 'startDate'
  | 'endDate'
  | 'contractValue'
  | 'slaTier'
  | 'status';

interface AmcColFilters {
  contractNumber: string;
  title: string;
  customer: string;
  vendorProduct: string;
  assets: string;
  pic: string;
  startDate: string;
  endDate: string;
  slaTier: string;
  status: string;
}

const EMPTY_COL_FILTERS: AmcColFilters = {
  contractNumber: '',
  title: '',
  customer: '',
  vendorProduct: '',
  assets: '',
  pic: '',
  startDate: '',
  endDate: '',
  slaTier: '',
  status: '',
};

export const AmcListView: React.FC = () => {
  const {
    state,
    canEdit,
    createAmcContract,
    updateAmcContract,
    deleteAmcContract,
    renewAmcContract,
    importAmcContracts,
    notify,
  } = useAppStore();
  const editable = canEdit('amc');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [slaFilter, setSlaFilter] = useState<string>('all');
  const [vendorFilter, setVendorFilter] = useState<string>('all');
  const [customerFilter, setCustomerFilter] = useState<string>('all');
  const [showColFilters, setShowColFilters] = useState(false);
  const [colFilters, setColFilters] = useState<AmcColFilters>(EMPTY_COL_FILTERS);
  const { sort, requestSort } = useTableSort<AmcSortKey>('endDate', 'asc');

  const todayStr = new Date().toISOString().slice(0, 10);
  const nextYearStr = new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
  const in60DaysStr = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AmcContract | null>(null);
  const [form, setForm] = useState({
    contractNumber: '',
    title: '',
    customerId: '',
    vendorId: '',
    productId: '',
    projectId: '',
    assetIds: [] as string[],
    picUserId: state.currentUserId,
    startDate: todayStr,
    endDate: nextYearStr,
    contractValue: '',
    slaTier: '8x5 NBD' as AmcCoverageLevel,
    status: 'Active' as AmcStatus,
    autoRenew: false,
    notes: '',
  });

  const customerMap = useMemo(
    () => new Map(state.customers.map((c) => [c.id, c.name])),
    [state.customers]
  );
  const vendorMap = useMemo(
    () => new Map(state.vendors.map((v) => [v.id, v.name])),
    [state.vendors]
  );
  const productMap = useMemo(
    () => new Map(state.products.map((p) => [p.id, p])),
    [state.products]
  );
  const projectMap = useMemo(
    () => new Map(state.projects.map((p) => [p.id, p.name])),
    [state.projects]
  );
  const assetMap = useMemo(
    () => new Map(state.assets.map((a) => [a.id, a])),
    [state.assets]
  );
  const userMap = useMemo(
    () => new Map(state.users.map((u) => [u.id, u])),
    [state.users]
  );

  const getEffectiveStatus = (c: AmcContract): AmcStatus => {
    if (c.status === 'Cancelled' || c.status === 'Pending Renewal') return c.status;
    if (c.endDate && c.endDate < todayStr) return 'Expired';
    if (c.endDate && c.endDate <= in60DaysStr) return 'Expiring Soon';
    return c.status;
  };

  const kpis = useMemo(() => {
    const total = state.amcContracts.length;
    let active = 0;
    let expiringSoon = 0;
    let expiredOrPending = 0;
    let totalValue = 0;
    for (const c of state.amcContracts) {
      const eff = getEffectiveStatus(c);
      if (eff === 'Active') active += 1;
      else if (eff === 'Expiring Soon') expiringSoon += 1;
      else if (eff === 'Expired' || eff === 'Pending Renewal') expiredOrPending += 1;
      if (eff !== 'Cancelled') totalValue += c.contractValue ?? 0;
    }
    return { total, active, expiringSoon, expiredOrPending, totalValue };
  }, [state.amcContracts, todayStr, in60DaysStr]);

  const activeColFilterCount = Object.values(colFilters).filter((v) => v.trim() !== '').length;

  const filteredAndSorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = state.amcContracts.filter((c) => {
      const effStatus = getEffectiveStatus(c);
      if (statusFilter !== 'all' && effStatus !== statusFilter && c.status !== statusFilter) return false;
      if (slaFilter !== 'all' && c.slaTier !== slaFilter) return false;
      if (vendorFilter !== 'all' && c.vendorId !== vendorFilter) return false;
      if (customerFilter !== 'all' && c.customerId !== customerFilter) return false;

      const customerName = c.customerId ? customerMap.get(c.customerId) ?? '' : '';
      const vendorName = c.vendorId ? vendorMap.get(c.vendorId) ?? '' : '';
      const productName = c.productId ? productMap.get(c.productId)?.name ?? '' : '';
      const vendorProduct = [vendorName, productName].filter(Boolean).join(' · ');
      const assetSummary = c.assetIds
        .map((id) => assetMap.get(id))
        .filter(Boolean)
        .map((a) => `${a!.assetTag} ${a!.name}`)
        .join(', ');
      const picName = c.picUserId ? userMap.get(c.picUserId)?.fullName ?? '' : '';

      if (q) {
        const haystack = [
          c.contractNumber,
          c.title,
          customerName,
          vendorProduct,
          assetSummary,
          picName,
          c.slaTier,
          effStatus,
          c.notes,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      if (!matchesText(c.contractNumber, colFilters.contractNumber)) return false;
      if (!matchesText(c.title, colFilters.title)) return false;
      if (!matchesText(customerName, colFilters.customer)) return false;
      if (!matchesText(vendorProduct, colFilters.vendorProduct)) return false;
      if (!matchesText(assetSummary || String(c.assetIds.length), colFilters.assets)) return false;
      if (!matchesText(picName, colFilters.pic)) return false;
      if (!matchesText(c.startDate, colFilters.startDate)) return false;
      if (!matchesText(c.endDate, colFilters.endDate)) return false;
      if (!matchesText(c.slaTier, colFilters.slaTier)) return false;
      if (!matchesText(effStatus, colFilters.status)) return false;
      return true;
    });

    return sortRows(filtered, sort, {
      contractNumber: (c) => c.contractNumber,
      title: (c) => c.title,
      customer: (c) => (c.customerId ? customerMap.get(c.customerId) ?? '' : ''),
      vendorProduct: (c) => {
        const v = c.vendorId ? vendorMap.get(c.vendorId) ?? '' : '';
        const p = c.productId ? productMap.get(c.productId)?.name ?? '' : '';
        return `${v} ${p}`.trim();
      },
      assetsCount: (c) => c.assetIds.length,
      pic: (c) => (c.picUserId ? userMap.get(c.picUserId)?.fullName ?? '' : ''),
      startDate: (c) => c.startDate,
      endDate: (c) => c.endDate,
      contractValue: (c) => c.contractValue ?? null,
      slaTier: (c) => c.slaTier,
      status: (c) => getEffectiveStatus(c),
    });
  }, [
    state.amcContracts,
    statusFilter,
    slaFilter,
    vendorFilter,
    customerFilter,
    search,
    colFilters,
    sort,
    customerMap,
    vendorMap,
    productMap,
    assetMap,
    userMap,
    todayStr,
    in60DaysStr,
  ]);

  const formVendorProducts = useMemo(() => {
    if (!form.vendorId) return state.products;
    return state.products.filter((p) => p.vendorId === form.vendorId);
  }, [state.products, form.vendorId]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      contractNumber: `AMC-${new Date().getFullYear()}-${String(state.amcContracts.length + 1).padStart(3, '0')}`,
      title: '',
      customerId: state.customers[0]?.id ?? '',
      vendorId: state.vendors[0]?.id ?? '',
      productId: '',
      projectId: '',
      assetIds: [],
      picUserId: state.currentUserId,
      startDate: todayStr,
      endDate: nextYearStr,
      contractValue: '',
      slaTier: '8x5 NBD',
      status: 'Active',
      autoRenew: false,
      notes: '',
    });
    setModalOpen(true);
  };

  const openEdit = (c: AmcContract) => {
    setEditing(c);
    setForm({
      contractNumber: c.contractNumber,
      title: c.title,
      customerId: c.customerId,
      vendorId: c.vendorId,
      productId: c.productId,
      projectId: c.projectId,
      assetIds: [...c.assetIds],
      picUserId: c.picUserId,
      startDate: c.startDate,
      endDate: c.endDate,
      contractValue: c.contractValue !== null && c.contractValue !== undefined ? String(c.contractValue) : '',
      slaTier: c.slaTier,
      status: c.status,
      autoRenew: c.autoRenew,
      notes: c.notes,
    });
    setModalOpen(true);
  };

  const toggleAssetId = (assetId: string) => {
    setForm((prev) => ({
      ...prev,
      assetIds: prev.assetIds.includes(assetId)
        ? prev.assetIds.filter((id) => id !== assetId)
        : [...prev.assetIds, assetId],
    }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editable || !form.contractNumber.trim() || !form.title.trim()) return;
    const parsedVal = form.contractValue.trim() === '' ? null : Number(form.contractValue);
    const payload = {
      contractNumber: form.contractNumber.trim(),
      title: form.title.trim(),
      customerId: form.customerId,
      vendorId: form.vendorId,
      productId: form.productId,
      projectId: form.projectId,
      assetIds: form.assetIds,
      picUserId: form.picUserId,
      startDate: form.startDate,
      endDate: form.endDate,
      contractValue: Number.isFinite(parsedVal) ? parsedVal : null,
      slaTier: form.slaTier,
      status: form.status,
      autoRenew: form.autoRenew,
      notes: form.notes.trim(),
    };
    if (editing) {
      updateAmcContract(editing.id, payload);
    } else {
      createAmcContract(payload);
    }
    setModalOpen(false);
  };

  const handleExportCsv = () => {
    downloadCsv(
      `amc-contracts-${todayStr}.csv`,
      [
        'Contract #',
        'Title',
        'Customer',
        'Vendor',
        'Product',
        'Project',
        'Covered Assets',
        'PIC',
        'Start Date',
        'End Date',
        'Contract Value (USD)',
        'SLA Tier',
        'Status',
        'Auto Renew',
        'Notes',
      ],
      filteredAndSorted.map((c) => [
        c.contractNumber,
        c.title,
        c.customerId ? customerMap.get(c.customerId) ?? '' : '',
        c.vendorId ? vendorMap.get(c.vendorId) ?? '' : '',
        c.productId ? productMap.get(c.productId)?.name ?? '' : '',
        c.projectId ? projectMap.get(c.projectId) ?? '' : '',
        c.assetIds.map((id) => assetMap.get(id)?.assetTag || id).join('; '),
        c.picUserId ? userMap.get(c.picUserId)?.fullName ?? '' : '',
        c.startDate,
        c.endDate,
        c.contractValue ?? '',
        c.slaTier,
        getEffectiveStatus(c),
        c.autoRenew ? 'Yes' : 'No',
        c.notes,
      ])
    );
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-display font-semibold text-neutral-900 dark:text-neutral-100">
            AMC List (Annual Maintenance Contracts)
          </h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            Monitor annual maintenance agreements, SLA coverage tiers, covered assets, contract values, and upcoming renewals.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-zinc-900 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export CSV</span>
          </button>
          {editable && (
            <>
              <ExcelImportActions
                templateTitle="Download AMC List Excel Template (.xlsx)"
                importTitle="Import AMC Contracts from Excel (.xlsx / .csv)"
                onDownloadTemplate={() =>
                  downloadExcelTemplate('amc-contracts-template.xlsx', 'AMC List', [
                    { header: 'Contract Number', example: 'AMC-2026-001', width: 18 },
                    { header: 'Title', example: 'Annual HSM Support & Maintenance', width: 32 },
                    { header: 'Customer', example: state.customers[0]?.name || 'Enterprise Client Corp', width: 24 },
                    { header: 'Vendor', example: state.vendors[0]?.name || 'Cloud Infrastructure Provider', width: 24 },
                    { header: 'Product', example: state.products[0]?.name || 'Department OS Platform', width: 24 },
                    { header: 'Assets', example: state.assets[0]?.assetTag || 'AST-0001', width: 20 },
                    { header: 'PIC', example: state.users[0]?.email || '', width: 26 },
                    { header: 'Start Date', example: todayStr, width: 14 },
                    { header: 'End Date', example: nextYearStr, width: 14 },
                    { header: 'Contract Value', example: 8500, width: 14 },
                    { header: 'SLA Tier', example: '24x7', width: 18 },
                    { header: 'Status', example: 'Active', width: 16 },
                    { header: 'Auto Renew', example: 'No', width: 12 },
                    { header: 'Notes', example: 'Includes quarterly preventive maintenance', width: 32 },
                  ])
                }
                onImportRows={importAmcContracts}
                onError={(msg) => notify(msg, 'error')}
              />
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium whitespace-nowrap"
              >
                <Plus className="h-4 w-4" />
                <span>Add AMC Contract</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-3.5">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">Active Contracts</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-xl font-display font-bold font-mono-tabular text-emerald-600 dark:text-emerald-400">
              {kpis.active}
            </span>
            <span className="text-[11px] font-mono-tabular text-neutral-400">of {kpis.total} total</span>
          </div>
        </div>
        <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-3.5">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">Expiring ≤60 Days</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-xl font-display font-bold font-mono-tabular text-amber-600 dark:text-amber-400">
              {kpis.expiringSoon}
            </span>
            <span className="text-[11px] text-neutral-400">Renewal due soon</span>
          </div>
        </div>
        <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-3.5">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">Expired / Pending</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-xl font-display font-bold font-mono-tabular text-red-600 dark:text-red-400">
              {kpis.expiredOrPending}
            </span>
            <span className="text-[11px] text-neutral-400">Action required</span>
          </div>
        </div>
        <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-3.5">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">Contract Value</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-xl font-display font-bold font-mono-tabular text-neutral-900 dark:text-neutral-100">
              ${kpis.totalValue.toLocaleString()}
            </span>
            <span className="text-[11px] text-neutral-400">Non-cancelled</span>
          </div>
        </div>
      </div>

      {/* Filters Toolbar */}
      <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-3 flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="h-3.5 w-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search contract #, title, customer, vendor, asset tag, PIC..."
            className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black pl-8 pr-3 py-1.5 text-xs text-neutral-900 dark:text-neutral-100 focus:outline-none focus:border-sky-500"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-700 dark:text-neutral-200"
        >
          <option value="all">All Statuses</option>
          {AMC_STATUSES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <select
          value={slaFilter}
          onChange={(e) => setSlaFilter(e.target.value)}
          className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-700 dark:text-neutral-200"
        >
          <option value="all">All SLA Tiers</option>
          {SLA_TIERS.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
        <select
          value={vendorFilter}
          onChange={(e) => setVendorFilter(e.target.value)}
          className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-700 dark:text-neutral-200"
        >
          <option value="all">All Vendors</option>
          {state.vendors.map((v) => (
            <option key={v.id} value={v.id}>{v.name}</option>
          ))}
        </select>
        <select
          value={customerFilter}
          onChange={(e) => setCustomerFilter(e.target.value)}
          className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-700 dark:text-neutral-200"
        >
          <option value="all">All Customers</option>
          {state.customers.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        <ColumnFilterToggleButton
          open={showColFilters}
          activeCount={activeColFilterCount}
          onToggle={() => setShowColFilters((v) => !v)}
          onClear={() => setColFilters(EMPTY_COL_FILTERS)}
        />
      </div>

      {/* Table */}
      <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-neutral-200 dark:border-zinc-800 text-xs font-medium">
              <SortableTh label="Contract #" sortKey="contractNumber" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="Title" sortKey="title" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="Customer" sortKey="customer" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="Vendor · Product" sortKey="vendorProduct" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="Assets" sortKey="assetsCount" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="PIC" sortKey="pic" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="Start Date" sortKey="startDate" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="End Date" sortKey="endDate" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="Value" sortKey="contractValue" sort={sort} onSort={requestSort} align="right" className="py-3 px-4" />
              <SortableTh label="SLA" sortKey="slaTier" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="Status" sortKey="status" sort={sort} onSort={requestSort} className="py-3 px-4" />
              {editable && <th className="py-3 px-4 text-right text-neutral-500 dark:text-neutral-400 font-medium">Actions</th>}
            </tr>
            {showColFilters && (
              <tr className="border-b border-neutral-200 dark:border-zinc-800 bg-neutral-50/80 dark:bg-zinc-900/40">
                <th className="py-2 px-3">
                  <ColumnFilterInput value={colFilters.contractNumber} onChange={(v) => setColFilters((p) => ({ ...p, contractNumber: v }))} placeholder="Contract..." />
                </th>
                <th className="py-2 px-3">
                  <ColumnFilterInput value={colFilters.title} onChange={(v) => setColFilters((p) => ({ ...p, title: v }))} placeholder="Title..." />
                </th>
                <th className="py-2 px-3">
                  <ColumnFilterInput value={colFilters.customer} onChange={(v) => setColFilters((p) => ({ ...p, customer: v }))} placeholder="Customer..." />
                </th>
                <th className="py-2 px-3">
                  <ColumnFilterInput value={colFilters.vendorProduct} onChange={(v) => setColFilters((p) => ({ ...p, vendorProduct: v }))} placeholder="Vendor / Product..." />
                </th>
                <th className="py-2 px-3">
                  <ColumnFilterInput value={colFilters.assets} onChange={(v) => setColFilters((p) => ({ ...p, assets: v }))} placeholder="Asset tag..." />
                </th>
                <th className="py-2 px-3">
                  <ColumnFilterInput value={colFilters.pic} onChange={(v) => setColFilters((p) => ({ ...p, pic: v }))} placeholder="PIC..." />
                </th>
                <th className="py-2 px-3">
                  <ColumnFilterInput value={colFilters.startDate} onChange={(v) => setColFilters((p) => ({ ...p, startDate: v }))} placeholder="YYYY-MM..." />
                </th>
                <th className="py-2 px-3">
                  <ColumnFilterInput value={colFilters.endDate} onChange={(v) => setColFilters((p) => ({ ...p, endDate: v }))} placeholder="YYYY-MM..." />
                </th>
                <th className="py-2 px-3" />
                <th className="py-2 px-3">
                  <ColumnFilterInput value={colFilters.slaTier} onChange={(v) => setColFilters((p) => ({ ...p, slaTier: v }))} placeholder="SLA..." />
                </th>
                <th className="py-2 px-3">
                  <ColumnFilterInput value={colFilters.status} onChange={(v) => setColFilters((p) => ({ ...p, status: v }))} placeholder="Status..." />
                </th>
                {editable && <th className="py-2 px-3" />}
              </tr>
            )}
          </thead>
          <tbody className="divide-y divide-neutral-100 dark:divide-zinc-800 text-sm">
            {filteredAndSorted.map((c) => {
              const effStatus = getEffectiveStatus(c);
              const customerName = c.customerId ? customerMap.get(c.customerId) : '';
              const vendorName = c.vendorId ? vendorMap.get(c.vendorId) : '';
              const productName = c.productId ? productMap.get(c.productId)?.name : '';
              const picName = c.picUserId ? userMap.get(c.picUserId)?.fullName : '';
              const coveredAssets = c.assetIds.map((id) => assetMap.get(id)).filter(Boolean);

              return (
                <tr key={c.id} className="hover:bg-neutral-50 dark:hover:bg-zinc-900/60">
                  <td className="py-3 px-4 font-mono-tabular text-xs font-semibold text-sky-700 dark:text-sky-400 whitespace-nowrap">
                    {c.contractNumber}
                  </td>
                  <td className="py-3 px-4 min-w-[200px]">
                    <div className="font-medium text-neutral-900 dark:text-neutral-100">{c.title}</div>
                    {c.autoRenew && (
                      <div className="text-[11px] text-neutral-400">Auto-renew enabled</div>
                    )}
                  </td>
                  <td className="py-3 px-4 text-xs text-neutral-700 dark:text-neutral-300">
                    {customerName || '—'}
                  </td>
                  <td className="py-3 px-4 text-xs text-neutral-600 dark:text-neutral-300">
                    <div>{vendorName || '—'}</div>
                    {productName && <div className="text-[11px] text-neutral-400">{productName}</div>}
                  </td>
                  <td className="py-3 px-4 text-xs text-neutral-600 dark:text-neutral-300">
                    {coveredAssets.length > 0 ? (
                      <div>
                        <span className="font-mono-tabular font-medium text-neutral-800 dark:text-neutral-200">
                          {coveredAssets.length} asset{coveredAssets.length === 1 ? '' : 's'}
                        </span>
                        <div className="text-[11px] font-mono-tabular text-neutral-400 truncate max-w-[160px]">
                          {coveredAssets.map((a) => a!.assetTag).join(', ')}
                        </div>
                      </div>
                    ) : (
                      <span className="text-neutral-400">—</span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-xs text-neutral-700 dark:text-neutral-300 whitespace-nowrap">
                    {picName || '—'}
                  </td>
                  <td className="py-3 px-4 font-mono-tabular text-xs text-neutral-600 dark:text-neutral-300 whitespace-nowrap">
                    {c.startDate || '—'}
                  </td>
                  <td className="py-3 px-4 font-mono-tabular text-xs whitespace-nowrap">
                    <span
                      className={`inline-flex items-center gap-1 ${
                        effStatus === 'Expired'
                          ? 'text-red-600 dark:text-red-400 font-medium'
                          : effStatus === 'Expiring Soon'
                          ? 'text-amber-600 dark:text-amber-400 font-medium'
                          : 'text-neutral-600 dark:text-neutral-300'
                      }`}
                    >
                      {(effStatus === 'Expired' || effStatus === 'Expiring Soon') && (
                        <AlertTriangle className="h-3 w-3" />
                      )}
                      <span>{c.endDate || '—'}</span>
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right font-mono-tabular text-xs text-neutral-800 dark:text-neutral-200 whitespace-nowrap">
                    {c.contractValue !== null && c.contractValue !== undefined
                      ? `$${c.contractValue.toLocaleString()}`
                      : '—'}
                  </td>
                  <td className="py-3 px-4 text-xs font-mono-tabular text-neutral-700 dark:text-neutral-300 whitespace-nowrap">
                    {c.slaTier}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <span className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${STATUS_BADGE[effStatus]}`}>
                      {effStatus}
                    </span>
                  </td>
                  {editable && (
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => renewAmcContract(c.id)}
                        title="Renew contract +1 year"
                        className="p-1.5 rounded-lg text-neutral-400 hover:text-emerald-600 dark:hover:text-emerald-400"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(c)}
                        title="Edit AMC contract"
                        className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                      >
                        <Edit2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteAmcContract(c.id)}
                        title="Delete AMC contract"
                        className="p-1.5 rounded-lg text-neutral-400 hover:text-red-600 dark:hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
            {filteredAndSorted.length === 0 && (
              <tr>
                <td colSpan={editable ? 12 : 11} className="py-12 px-4 text-center">
                  <FileCheck2 className="h-8 w-8 mx-auto text-neutral-300 dark:text-zinc-700 mb-2" />
                  <p className="text-sm font-medium text-neutral-700 dark:text-neutral-300">
                    {state.amcContracts.length === 0
                      ? 'No AMC contracts recorded yet.'
                      : 'No AMC contracts match the active search or column filters.'}
                  </p>
                  {editable && state.amcContracts.length === 0 && (
                    <button
                      type="button"
                      onClick={openCreate}
                      className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add First AMC Contract</span>
                    </button>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Add / Edit AMC Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/65" onClick={() => setModalOpen(false)} />
          <div className="relative z-10 w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-display font-semibold text-neutral-900 dark:text-neutral-100">
                {editing ? `Edit AMC · ${editing.contractNumber}` : 'New AMC Contract'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="text-neutral-400 hover:text-neutral-200">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    Contract # *
                  </label>
                  <input
                    required
                    type="text"
                    value={form.contractNumber}
                    onChange={(e) => setForm({ ...form, contractNumber: e.target.value })}
                    className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    Contract Title *
                  </label>
                  <input
                    required
                    type="text"
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                    placeholder="e.g., Acleda Bank HSM Annual Maintenance"
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Customer</label>
                  <select
                    value={form.customerId}
                    onChange={(e) => setForm({ ...form, customerId: e.target.value })}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="">— Select Customer —</option>
                    {state.customers.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Linked Project</label>
                  <select
                    value={form.projectId}
                    onChange={(e) => setForm({ ...form, projectId: e.target.value })}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="">— None —</option>
                    {state.projects.filter((p) => !p.archived).map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Vendor</label>
                  <select
                    value={form.vendorId}
                    onChange={(e) => {
                      const nextVendor = e.target.value;
                      const currentProd = state.products.find((p) => p.id === form.productId);
                      setForm({
                        ...form,
                        vendorId: nextVendor,
                        productId: currentProd && currentProd.vendorId === nextVendor ? form.productId : '',
                      });
                    }}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="">— Select Vendor —</option>
                    {state.vendors.map((v) => (
                      <option key={v.id} value={v.id}>{v.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Product</label>
                  <select
                    value={form.productId}
                    onChange={(e) => setForm({ ...form, productId: e.target.value })}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="">— None —</option>
                    {formVendorProducts.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">PIC</label>
                  <select
                    value={form.picUserId}
                    onChange={(e) => setForm({ ...form, picUserId: e.target.value })}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  >
                    {state.users.filter((u) => u.isActive).map((u) => (
                      <option key={u.id} value={u.id}>{u.fullName}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">SLA Tier</label>
                  <select
                    value={form.slaTier}
                    onChange={(e) => setForm({ ...form, slaTier: e.target.value as AmcCoverageLevel })}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  >
                    {SLA_TIERS.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Status</label>
                  <select
                    value={form.status}
                    onChange={(e) => setForm({ ...form, status: e.target.value as AmcStatus })}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  >
                    {AMC_STATUSES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Start Date</label>
                  <input
                    required
                    type="date"
                    value={form.startDate}
                    onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                    className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">End Date</label>
                  <input
                    required
                    type="date"
                    value={form.endDate}
                    onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                    className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Value (USD)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={form.contractValue}
                    onChange={(e) => setForm({ ...form, contractValue: e.target.value })}
                    placeholder="0.00"
                    className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
              </div>

              {state.assets.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1.5">
                    Covered Assets ({form.assetIds.length} selected)
                  </label>
                  <div className="max-h-36 overflow-y-auto rounded-lg border border-neutral-200 dark:border-zinc-800 p-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {state.assets.map((asset) => {
                      const checked = form.assetIds.includes(asset.id);
                      return (
                        <label
                          key={asset.id}
                          className={`flex items-center gap-2 px-2 py-1.5 rounded text-xs cursor-pointer transition-colors ${
                            checked
                              ? 'bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300'
                              : 'hover:bg-neutral-50 dark:hover:bg-zinc-900 text-neutral-700 dark:text-neutral-300'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleAssetId(asset.id)}
                            className="rounded border-neutral-300"
                          />
                          <span className="font-mono-tabular text-[11px] font-semibold">{asset.assetTag}</span>
                          <span className="truncate">{asset.name}</span>
                          {(asset.quantity ?? 1) > 1 && (
                            <span className="font-mono-tabular text-[10px] text-neutral-500 dark:text-neutral-400 shrink-0">
                              ×{asset.quantity}
                            </span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2">
                <input
                  id="amc-autorenew"
                  type="checkbox"
                  checked={form.autoRenew}
                  onChange={(e) => setForm({ ...form, autoRenew: e.target.checked })}
                  className="rounded border-neutral-300"
                />
                <label htmlFor="amc-autorenew" className="text-xs text-neutral-700 dark:text-neutral-300">
                  Auto-renew enabled on contract anniversary
                </label>
              </div>

              <div>
                <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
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
                  {editing ? 'Save Changes' : 'Create AMC Contract'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
