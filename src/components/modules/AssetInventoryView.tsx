import React, { useMemo, useState } from 'react';
import {
  Copy,
  Download,
  Edit2,
  HardDrive,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { AssetCategory, AssetItem, AssetStatus } from '../../types';
import { downloadExcelTemplate } from '../../utils/excel';
import { downloadCsv } from '../../utils/rbac';
import { matchesText, sortRows, useTableSort } from '../../utils/tableSort';
import { ExcelImportActions } from '../common/ExcelImportActions';
import {
  ColumnFilterInput,
  ColumnFilterToggleButton,
  SortableTh,
} from '../common/SortableTableHeader';

const ASSET_CATEGORIES: AssetCategory[] = [
  'Server / Appliance',
  'Network / Security',
  'Workstation / Laptop',
  'Software License',
  'Demo / Lab Unit',
  'Accessory / Other',
];

const ASSET_STATUSES: AssetStatus[] = [
  'Active',
  'In Stock',
  'Under Maintenance',
  'Retired',
  'Decommissioned',
];

const STATUS_BADGE: Record<AssetStatus, string> = {
  Active: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-400',
  'In Stock': 'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-400',
  'Under Maintenance': 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-400',
  Retired: 'border-neutral-200 bg-neutral-100 text-neutral-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-neutral-400',
  Decommissioned: 'border-red-200 bg-red-50 text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400',
};

type AssetSortKey =
  | 'assetTag'
  | 'name'
  | 'category'
  | 'modelSerial'
  | 'vendorProduct'
  | 'customerLocation'
  | 'pic'
  | 'warrantyEndDate'
  | 'cost'
  | 'status';

interface AssetColFilters {
  assetTag: string;
  name: string;
  category: string;
  modelSerial: string;
  vendorProduct: string;
  customerLocation: string;
  pic: string;
  warrantyEndDate: string;
  status: string;
}

const EMPTY_COL_FILTERS: AssetColFilters = {
  assetTag: '',
  name: '',
  category: '',
  modelSerial: '',
  vendorProduct: '',
  customerLocation: '',
  pic: '',
  warrantyEndDate: '',
  status: '',
};

export const AssetInventoryView: React.FC = () => {
  const {
    state,
    canEdit,
    createAsset,
    updateAsset,
    deleteAsset,
    importAssets,
    notify,
  } = useAppStore();
  const editable = canEdit('assets');

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [vendorFilter, setVendorFilter] = useState<string>('all');
  const [customerFilter, setCustomerFilter] = useState<string>('all');
  const [showColFilters, setShowColFilters] = useState(false);
  const [colFilters, setColFilters] = useState<AssetColFilters>(EMPTY_COL_FILTERS);
  const { sort, requestSort } = useTableSort<AssetSortKey>('assetTag', 'asc');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<AssetItem | null>(null);
  const [form, setForm] = useState({
    assetTag: '',
    name: '',
    category: 'Server / Appliance' as AssetCategory,
    serialNumber: '',
    model: '',
    vendorId: '',
    productId: '',
    customerId: '',
    projectId: '',
    assignedUserId: '',
    location: '',
    purchaseDate: '',
    warrantyEndDate: '',
    cost: '' as string,
    status: 'Active' as AssetStatus,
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
  const userMap = useMemo(
    () => new Map(state.users.map((u) => [u.id, u])),
    [state.users]
  );

  const todayStr = new Date().toISOString().slice(0, 10);
  const in60DaysStr = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);

  const kpis = useMemo(() => {
    const total = state.assets.length;
    const active = state.assets.filter((a) => a.status === 'Active').length;
    const inStock = state.assets.filter((a) => a.status === 'In Stock').length;
    const maintenanceOrExpiring = state.assets.filter(
      (a) =>
        a.status === 'Under Maintenance' ||
        (Boolean(a.warrantyEndDate) && a.warrantyEndDate <= in60DaysStr && a.status !== 'Retired' && a.status !== 'Decommissioned')
    ).length;
    const totalValue = state.assets.reduce((acc, a) => acc + (a.cost ?? 0), 0);
    return { total, active, inStock, maintenanceOrExpiring, totalValue };
  }, [state.assets, in60DaysStr]);

  const amcCountByAsset = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of state.amcContracts) {
      if (c.status === 'Cancelled') continue;
      for (const aid of c.assetIds) {
        map.set(aid, (map.get(aid) ?? 0) + 1);
      }
    }
    return map;
  }, [state.amcContracts]);

  const activeColFilterCount = Object.values(colFilters).filter((v) => v.trim() !== '').length;

  const filteredAndSorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = state.assets.filter((a) => {
      if (categoryFilter !== 'all' && a.category !== categoryFilter) return false;
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (vendorFilter !== 'all' && a.vendorId !== vendorFilter) return false;
      if (customerFilter !== 'all' && a.customerId !== customerFilter) return false;

      const vendorName = a.vendorId ? vendorMap.get(a.vendorId) ?? '' : '';
      const productName = a.productId ? productMap.get(a.productId)?.name ?? '' : '';
      const vendorProduct = [vendorName, productName].filter(Boolean).join(' · ');
      const customerName = a.customerId ? customerMap.get(a.customerId) ?? '' : '';
      const projectName = a.projectId ? projectMap.get(a.projectId) ?? '' : '';
      const customerLocation = [customerName, a.location, projectName].filter(Boolean).join(' · ');
      const modelSerial = [a.model, a.serialNumber].filter(Boolean).join(' / ');
      const picName = a.assignedUserId ? userMap.get(a.assignedUserId)?.fullName ?? '' : '';

      if (q) {
        const haystack = [
          a.assetTag,
          a.name,
          a.category,
          modelSerial,
          vendorProduct,
          customerLocation,
          picName,
          a.status,
          a.notes,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      if (!matchesText(a.assetTag, colFilters.assetTag)) return false;
      if (!matchesText(a.name, colFilters.name)) return false;
      if (!matchesText(a.category, colFilters.category)) return false;
      if (!matchesText(modelSerial, colFilters.modelSerial)) return false;
      if (!matchesText(vendorProduct, colFilters.vendorProduct)) return false;
      if (!matchesText(customerLocation, colFilters.customerLocation)) return false;
      if (!matchesText(picName, colFilters.pic)) return false;
      if (!matchesText(a.warrantyEndDate, colFilters.warrantyEndDate)) return false;
      if (!matchesText(a.status, colFilters.status)) return false;
      return true;
    });

    return sortRows(filtered, sort, {
      assetTag: (a) => a.assetTag,
      name: (a) => a.name,
      category: (a) => a.category,
      modelSerial: (a) => `${a.model} ${a.serialNumber}`.trim(),
      vendorProduct: (a) => {
        const v = a.vendorId ? vendorMap.get(a.vendorId) ?? '' : '';
        const p = a.productId ? productMap.get(a.productId)?.name ?? '' : '';
        return `${v} ${p}`.trim();
      },
      customerLocation: (a) => {
        const c = a.customerId ? customerMap.get(a.customerId) ?? '' : '';
        return `${c} ${a.location}`.trim();
      },
      pic: (a) => (a.assignedUserId ? userMap.get(a.assignedUserId)?.fullName ?? '' : ''),
      warrantyEndDate: (a) => a.warrantyEndDate,
      cost: (a) => a.cost ?? null,
      status: (a) => a.status,
    });
  }, [
    state.assets,
    categoryFilter,
    statusFilter,
    vendorFilter,
    customerFilter,
    search,
    colFilters,
    sort,
    vendorMap,
    productMap,
    customerMap,
    projectMap,
    userMap,
  ]);

  const formVendorProducts = useMemo(() => {
    if (!form.vendorId) return state.products;
    return state.products.filter((p) => p.vendorId === form.vendorId);
  }, [state.products, form.vendorId]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      assetTag: `AST-${String(state.assets.length + 1).padStart(4, '0')}`,
      name: '',
      category: 'Server / Appliance',
      serialNumber: '',
      model: '',
      vendorId: state.vendors[0]?.id ?? '',
      productId: '',
      customerId: '',
      projectId: '',
      assignedUserId: '',
      location: '',
      purchaseDate: todayStr,
      warrantyEndDate: '',
      cost: '',
      status: 'Active',
      notes: '',
    });
    setModalOpen(true);
  };

  const openEdit = (asset: AssetItem) => {
    setEditing(asset);
    setForm({
      assetTag: asset.assetTag,
      name: asset.name,
      category: asset.category,
      serialNumber: asset.serialNumber,
      model: asset.model,
      vendorId: asset.vendorId,
      productId: asset.productId,
      customerId: asset.customerId,
      projectId: asset.projectId,
      assignedUserId: asset.assignedUserId,
      location: asset.location,
      purchaseDate: asset.purchaseDate,
      warrantyEndDate: asset.warrantyEndDate,
      cost: asset.cost !== null && asset.cost !== undefined ? String(asset.cost) : '',
      status: asset.status,
      notes: asset.notes,
    });
    setModalOpen(true);
  };

  const openDuplicate = (asset: AssetItem) => {
    setEditing(null);
    setForm({
      assetTag: `${asset.assetTag}-COPY`,
      name: asset.name,
      category: asset.category,
      serialNumber: '',
      model: asset.model,
      vendorId: asset.vendorId,
      productId: asset.productId,
      customerId: asset.customerId,
      projectId: asset.projectId,
      assignedUserId: asset.assignedUserId,
      location: asset.location,
      purchaseDate: asset.purchaseDate,
      warrantyEndDate: asset.warrantyEndDate,
      cost: asset.cost !== null && asset.cost !== undefined ? String(asset.cost) : '',
      status: 'In Stock',
      notes: asset.notes,
    });
    setModalOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editable || !form.name.trim() || !form.assetTag.trim()) return;
    const parsedCost = form.cost.trim() === '' ? null : Number(form.cost);
    const payload = {
      assetTag: form.assetTag.trim(),
      name: form.name.trim(),
      category: form.category,
      serialNumber: form.serialNumber.trim(),
      model: form.model.trim(),
      vendorId: form.vendorId,
      productId: form.productId,
      customerId: form.customerId,
      projectId: form.projectId,
      assignedUserId: form.assignedUserId,
      location: form.location.trim(),
      purchaseDate: form.purchaseDate,
      warrantyEndDate: form.warrantyEndDate,
      cost: Number.isFinite(parsedCost) ? parsedCost : null,
      status: form.status,
      notes: form.notes.trim(),
    };
    if (editing) {
      updateAsset(editing.id, payload);
    } else {
      createAsset(payload);
    }
    setModalOpen(false);
  };

  const handleExportCsv = () => {
    downloadCsv(
      `asset-inventory-${todayStr}.csv`,
      [
        'Asset Tag',
        'Name',
        'Category',
        'Model',
        'Serial Number',
        'Vendor',
        'Product',
        'Customer',
        'Project',
        'Location',
        'PIC / Custodian',
        'Purchase Date',
        'Warranty End',
        'Cost (USD)',
        'Status',
        'Notes',
      ],
      filteredAndSorted.map((a) => [
        a.assetTag,
        a.name,
        a.category,
        a.model,
        a.serialNumber,
        a.vendorId ? vendorMap.get(a.vendorId) ?? '' : '',
        a.productId ? productMap.get(a.productId)?.name ?? '' : '',
        a.customerId ? customerMap.get(a.customerId) ?? '' : '',
        a.projectId ? projectMap.get(a.projectId) ?? '' : '',
        a.location,
        a.assignedUserId ? userMap.get(a.assignedUserId)?.fullName ?? '' : '',
        a.purchaseDate,
        a.warrantyEndDate,
        a.cost ?? '',
        a.status,
        a.notes,
      ])
    );
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-display font-semibold text-neutral-900 dark:text-neutral-100">
            Asset Inventory
          </h2>
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            Track hardware appliances, network security gear, licenses, lab units, warranty expiries, and customer deployments.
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
                templateTitle="Download Asset Inventory Excel Template (.xlsx)"
                importTitle="Import Assets from Excel (.xlsx / .csv)"
                onDownloadTemplate={() =>
                  downloadExcelTemplate('asset-inventory-template.xlsx', 'Assets', [
                    { header: 'Asset Tag', example: 'AST-0001', width: 14 },
                    { header: 'Name', example: 'Futurex HSM Appliance', width: 26 },
                    { header: 'Category', example: 'Network / Security', width: 20 },
                    { header: 'Model', example: 'Vectera Plus', width: 18 },
                    { header: 'Serial Number', example: 'SN-FX-99812', width: 18 },
                    { header: 'Vendor', example: state.vendors[0]?.name || 'Cloud Infrastructure Provider', width: 24 },
                    { header: 'Product', example: state.products[0]?.name || 'Department OS Platform', width: 24 },
                    { header: 'Customer', example: state.customers[0]?.name || 'Enterprise Client Corp', width: 24 },
                    { header: 'Location', example: 'Primary DC Rack B2', width: 22 },
                    { header: 'PIC', example: state.users[0]?.email || '', width: 26 },
                    { header: 'Purchase Date', example: '2026-01-15', width: 14 },
                    { header: 'Warranty End Date', example: '2029-01-15', width: 16 },
                    { header: 'Cost', example: 12500, width: 12 },
                    { header: 'Status', example: 'Active', width: 16 },
                    { header: 'Notes', example: 'Production cluster node 1', width: 30 },
                  ])
                }
                onImportRows={importAssets}
                onError={(msg) => notify(msg, 'error')}
              />
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium whitespace-nowrap"
              >
                <Plus className="h-4 w-4" />
                <span>Add Asset</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-3.5">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">Total Assets</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-xl font-display font-bold font-mono-tabular text-neutral-900 dark:text-neutral-100">
              {kpis.total}
            </span>
            <span className="text-[11px] font-mono-tabular text-neutral-400">
              {kpis.totalValue > 0 ? `$${kpis.totalValue.toLocaleString()}` : 'Tracked'}
            </span>
          </div>
        </div>
        <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-3.5">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">Active / Deployed</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-xl font-display font-bold font-mono-tabular text-emerald-600 dark:text-emerald-400">
              {kpis.active}
            </span>
            <span className="text-[11px] text-neutral-400">In production</span>
          </div>
        </div>
        <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-3.5">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">In Stock / Lab</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-xl font-display font-bold font-mono-tabular text-sky-600 dark:text-sky-400">
              {kpis.inStock}
            </span>
            <span className="text-[11px] text-neutral-400">Ready to deploy</span>
          </div>
        </div>
        <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-3.5">
          <div className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">Maint. / Warranty ≤60d</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-xl font-display font-bold font-mono-tabular text-amber-600 dark:text-amber-400">
              {kpis.maintenanceOrExpiring}
            </span>
            <span className="text-[11px] text-neutral-400">Needs attention</span>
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
            placeholder="Search tag, name, serial, vendor, customer, PIC..."
            className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black pl-8 pr-3 py-1.5 text-xs text-neutral-900 dark:text-neutral-100 focus:outline-none focus:border-sky-500"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-700 dark:text-neutral-200"
        >
          <option value="all">All Categories</option>
          {ASSET_CATEGORIES.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-700 dark:text-neutral-200"
        >
          <option value="all">All Statuses</option>
          {ASSET_STATUSES.map((s) => (
            <option key={s} value={s}>{s}</option>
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
              <SortableTh label="Asset Tag" sortKey="assetTag" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="Asset Name" sortKey="name" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="Category" sortKey="category" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="Model / Serial" sortKey="modelSerial" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="Vendor · Product" sortKey="vendorProduct" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="Customer / Location" sortKey="customerLocation" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="PIC" sortKey="pic" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="Warranty End" sortKey="warrantyEndDate" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label="Status" sortKey="status" sort={sort} onSort={requestSort} className="py-3 px-4" />
              {editable && <th className="py-3 px-4 text-right text-neutral-500 dark:text-neutral-400 font-medium">Actions</th>}
            </tr>
            {showColFilters && (
              <tr className="border-b border-neutral-200 dark:border-zinc-800 bg-neutral-50/80 dark:bg-zinc-900/40">
                <th className="py-2 px-3">
                  <ColumnFilterInput value={colFilters.assetTag} onChange={(v) => setColFilters((p) => ({ ...p, assetTag: v }))} placeholder="Tag..." />
                </th>
                <th className="py-2 px-3">
                  <ColumnFilterInput value={colFilters.name} onChange={(v) => setColFilters((p) => ({ ...p, name: v }))} placeholder="Name..." />
                </th>
                <th className="py-2 px-3">
                  <ColumnFilterInput value={colFilters.category} onChange={(v) => setColFilters((p) => ({ ...p, category: v }))} placeholder="Category..." />
                </th>
                <th className="py-2 px-3">
                  <ColumnFilterInput value={colFilters.modelSerial} onChange={(v) => setColFilters((p) => ({ ...p, modelSerial: v }))} placeholder="Model / SN..." />
                </th>
                <th className="py-2 px-3">
                  <ColumnFilterInput value={colFilters.vendorProduct} onChange={(v) => setColFilters((p) => ({ ...p, vendorProduct: v }))} placeholder="Vendor / Product..." />
                </th>
                <th className="py-2 px-3">
                  <ColumnFilterInput value={colFilters.customerLocation} onChange={(v) => setColFilters((p) => ({ ...p, customerLocation: v }))} placeholder="Customer / Site..." />
                </th>
                <th className="py-2 px-3">
                  <ColumnFilterInput value={colFilters.pic} onChange={(v) => setColFilters((p) => ({ ...p, pic: v }))} placeholder="PIC..." />
                </th>
                <th className="py-2 px-3">
                  <ColumnFilterInput value={colFilters.warrantyEndDate} onChange={(v) => setColFilters((p) => ({ ...p, warrantyEndDate: v }))} placeholder="YYYY-MM..." />
                </th>
                <th className="py-2 px-3">
                  <ColumnFilterInput value={colFilters.status} onChange={(v) => setColFilters((p) => ({ ...p, status: v }))} placeholder="Status..." />
                </th>
                {editable && <th className="py-2 px-3" />}
              </tr>
            )}
          </thead>
          <tbody className="divide-y divide-neutral-100 dark:divide-zinc-800 text-sm">
            {filteredAndSorted.map((asset) => {
              const vendorName = asset.vendorId ? vendorMap.get(asset.vendorId) : '';
              const productName = asset.productId ? productMap.get(asset.productId)?.name : '';
              const customerName = asset.customerId ? customerMap.get(asset.customerId) : '';
              const projectName = asset.projectId ? projectMap.get(asset.projectId) : '';
              const picUser = asset.assignedUserId ? userMap.get(asset.assignedUserId) : undefined;
              const warrantyExpiring =
                Boolean(asset.warrantyEndDate) &&
                asset.warrantyEndDate >= todayStr &&
                asset.warrantyEndDate <= in60DaysStr;
              const warrantyExpired = Boolean(asset.warrantyEndDate) && asset.warrantyEndDate < todayStr;
              const amcCount = amcCountByAsset.get(asset.id) ?? 0;

              return (
                <tr key={asset.id} className="hover:bg-neutral-50 dark:hover:bg-zinc-900/60">
                  <td className="py-3 px-4 font-mono-tabular text-xs font-semibold text-sky-700 dark:text-sky-400 whitespace-nowrap">
                    {asset.assetTag}
                  </td>
                  <td className="py-3 px-4 min-w-[180px]">
                    <div className="font-medium text-neutral-900 dark:text-neutral-100">{asset.name}</div>
                    {amcCount > 0 && (
                      <div className="text-[11px] font-mono-tabular text-emerald-600 dark:text-emerald-400">
                        {amcCount} active AMC
                      </div>
                    )}
                  </td>
                  <td className="py-3 px-4 text-xs text-neutral-600 dark:text-neutral-300 whitespace-nowrap">
                    {asset.category}
                  </td>
                  <td className="py-3 px-4 text-xs text-neutral-600 dark:text-neutral-300">
                    <div className="font-medium text-neutral-800 dark:text-neutral-200">{asset.model || '—'}</div>
                    {asset.serialNumber && (
                      <div className="font-mono-tabular text-[11px] text-neutral-400">SN: {asset.serialNumber}</div>
                    )}
                  </td>
                  <td className="py-3 px-4 text-xs text-neutral-600 dark:text-neutral-300">
                    <div>{vendorName || '—'}</div>
                    {productName && <div className="text-[11px] text-neutral-400">{productName}</div>}
                  </td>
                  <td className="py-3 px-4 text-xs text-neutral-600 dark:text-neutral-300">
                    <div>{customerName || asset.location || '—'}</div>
                    {(asset.location && customerName) || projectName ? (
                      <div className="text-[11px] text-neutral-400">
                        {[customerName ? asset.location : '', projectName].filter(Boolean).join(' · ')}
                      </div>
                    ) : null}
                  </td>
                  <td className="py-3 px-4 text-xs text-neutral-700 dark:text-neutral-300 whitespace-nowrap">
                    {picUser?.fullName ?? '—'}
                  </td>
                  <td className="py-3 px-4 font-mono-tabular text-xs whitespace-nowrap">
                    {asset.warrantyEndDate ? (
                      <span
                        className={`inline-flex items-center gap-1 ${
                          warrantyExpired
                            ? 'text-red-600 dark:text-red-400 font-medium'
                            : warrantyExpiring
                            ? 'text-amber-600 dark:text-amber-400 font-medium'
                            : 'text-neutral-600 dark:text-neutral-300'
                        }`}
                      >
                        {(warrantyExpired || warrantyExpiring) && <ShieldAlert className="h-3 w-3" />}
                        <span>{asset.warrantyEndDate}</span>
                      </span>
                    ) : (
                      <span className="text-neutral-400">—</span>
                    )}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <span className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-medium ${STATUS_BADGE[asset.status]}`}>
                      {asset.status}
                    </span>
                  </td>
                  {editable && (
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openDuplicate(asset)}
                        title="Duplicate asset"
                        className="p-1.5 rounded-lg text-neutral-400 hover:text-sky-600 dark:hover:text-sky-400"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(asset)}
                        title="Edit asset"
                        className="p-1.5 rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                      >
                        <Edit2 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteAsset(asset.id)}
                        title="Delete asset"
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
                <td colSpan={editable ? 10 : 9} className="py-12 px-4 text-center">
                  <HardDrive className="h-8 w-8 mx-auto text-neutral-300 dark:text-zinc-700 mb-2" />
                  <p className="text-sm font-medium text-neutral-700 dark:text-neutral-300">
                    {state.assets.length === 0
                      ? 'No assets recorded in inventory yet.'
                      : 'No assets match the active search or column filters.'}
                  </p>
                  {editable && state.assets.length === 0 && (
                    <button
                      type="button"
                      onClick={openCreate}
                      className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add First Asset</span>
                    </button>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Add / Edit Asset Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/65" onClick={() => setModalOpen(false)} />
          <div className="relative z-10 w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-display font-semibold text-neutral-900 dark:text-neutral-100">
                {editing ? `Edit Asset · ${editing.assetTag}` : 'Register Asset'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="text-neutral-400 hover:text-neutral-200">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    Asset Tag *
                  </label>
                  <input
                    required
                    type="text"
                    value={form.assetTag}
                    onChange={(e) => setForm({ ...form, assetTag: e.target.value })}
                    placeholder="AST-0001"
                    className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    Asset Name *
                  </label>
                  <input
                    required
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g., Futurex Vectera Plus HSM"
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Category</label>
                  <select
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value as AssetCategory })}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  >
                    {ASSET_CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Model</label>
                  <input
                    type="text"
                    value={form.model}
                    onChange={(e) => setForm({ ...form, model: e.target.value })}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Serial Number</label>
                  <input
                    type="text"
                    value={form.serialNumber}
                    onChange={(e) => setForm({ ...form, serialNumber: e.target.value })}
                    className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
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
                    <option value="">— None —</option>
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Customer</label>
                  <select
                    value={form.customerId}
                    onChange={(e) => setForm({ ...form, customerId: e.target.value })}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="">— Internal / Unassigned —</option>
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

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Custodian / PIC</label>
                  <select
                    value={form.assignedUserId}
                    onChange={(e) => setForm({ ...form, assignedUserId: e.target.value })}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  >
                    <option value="">— Unassigned —</option>
                    {state.users.filter((u) => u.isActive).map((u) => (
                      <option key={u.id} value={u.id}>{u.fullName}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Site / Location</label>
                  <input
                    type="text"
                    value={form.location}
                    onChange={(e) => setForm({ ...form, location: e.target.value })}
                    placeholder="e.g., HQ Lab / Customer DC"
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Status</label>
                  <select
                    value={form.status}
                    onChange={(e) => setForm({ ...form, status: e.target.value as AssetStatus })}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  >
                    {ASSET_STATUSES.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Purchase Date</label>
                  <input
                    type="date"
                    value={form.purchaseDate}
                    onChange={(e) => setForm({ ...form, purchaseDate: e.target.value })}
                    className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Warranty End Date</label>
                  <input
                    type="date"
                    value={form.warrantyEndDate}
                    onChange={(e) => setForm({ ...form, warrantyEndDate: e.target.value })}
                    className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">Cost (USD)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={form.cost}
                    onChange={(e) => setForm({ ...form, cost: e.target.value })}
                    placeholder="0.00"
                    className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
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
                  {editing ? 'Save Changes' : 'Save Asset'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
