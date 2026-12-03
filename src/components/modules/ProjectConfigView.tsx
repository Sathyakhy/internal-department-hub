import React, { useMemo, useState } from 'react';
import {
  Building2,
  Edit2,
  Package,
  Plus,
  Search,
  ShieldCheck,
  Tag,
  Trash2,
  Truck,
  Users,
  X,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { ExternalContact } from '../../types';
import { downloadExcelTemplate } from '../../utils/excel';
import { getStakeholderRoles, sortProjectRolesByRank } from '../../utils/orgSort';
import { matchesText, sortRows, useTableSort } from '../../utils/tableSort';
import { ExcelImportActions } from '../common/ExcelImportActions';
import {
  ColumnFilterInput,
  ColumnFilterToggleButton,
  SortableTh,
} from '../common/SortableTableHeader';

type ConfigTab = 'customers' | 'vendors' | 'products' | 'project-roles' | 'asset-categories';
type MainSortKey = 'name' | 'secondary' | 'tertiary' | 'extra';
type ContactSortKey = 'name' | 'role' | 'phone' | 'telegram' | 'email' | 'notes';

const EMPTY_CONTACT_DRAFT = {
  id: '',
  name: '',
  role: '',
  phone: '',
  telegram: '',
  email: '',
  notes: '',
};

const EMPTY_COL_FILTERS = {
  name: '',
  secondary: '',
  tertiary: '',
  extra: '',
};

export const ProjectConfigView: React.FC = () => {
  const {
    state,
    canEdit,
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
    importConfigEntities,
    notify,
  } = useAppStore();

  const editable = canEdit('project-config');
  const [tab, setTab] = useState<ConfigTab>('customers');
  const [search, setSearch] = useState('');
  const [showColFilters, setShowColFilters] = useState(false);
  const [colFilters, setColFilters] = useState(EMPTY_COL_FILTERS);
  const { sort, requestSort, setSort } = useTableSort<MainSortKey>(null, 'asc');

  // Add/Edit Entity Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', secondary: '', tertiary: '' });
  const [modalContacts, setModalContacts] = useState<ExternalContact[]>([]);
  const [modalContactDraft, setModalContactDraft] = useState(EMPTY_CONTACT_DRAFT);

  // Dedicated Staff Contacts Modal for quick management from table rows
  const [staffModalTarget, setStaffModalTarget] = useState<{
    kind: 'customers' | 'vendors';
    id: string;
  } | null>(null);
  const [contactDraft, setContactDraft] = useState(EMPTY_CONTACT_DRAFT);
  const [contactSearch, setContactSearch] = useState('');
  const [showContactColFilters, setShowContactColFilters] = useState(false);
  const [contactColFilters, setContactColFilters] = useState({
    name: '',
    role: '',
    phone: '',
    telegram: '',
    email: '',
    notes: '',
  });
  const { sort: contactSort, requestSort: requestContactSort } = useTableSort<ContactSortKey>('name', 'asc');

  const handleTabChange = (nextTab: ConfigTab) => {
    setTab(nextTab);
    setSearch('');
    setColFilters(EMPTY_COL_FILTERS);
    setSort({ key: null, direction: 'asc' });
  };

  const openCreate = () => {
    setEditingId(null);
    setForm({
      name: '',
      secondary: tab === 'products' ? state.vendors[0]?.id ?? '' : tab === 'project-roles' ? '50' : '',
      tertiary: '',
    });
    setModalContacts([]);
    setModalContactDraft(EMPTY_CONTACT_DRAFT);
    setModalOpen(true);
  };

  const openEdit = (
    id: string,
    name: string,
    secondary: string,
    tertiary: string,
    contacts: ExternalContact[] = []
  ) => {
    setEditingId(id);
    setForm({ name, secondary, tertiary });
    setModalContacts(contacts.map((c) => ({ ...c })));
    setModalContactDraft(EMPTY_CONTACT_DRAFT);
    setModalOpen(true);
  };

  const handleSaveModalContactDraft = () => {
    if (!modalContactDraft.name.trim()) {
      notify('Staff contact name is required.', 'warning');
      return;
    }
    const nextItem: ExternalContact = {
      id: modalContactDraft.id || `extc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      name: modalContactDraft.name.trim(),
      role: modalContactDraft.role.trim() || undefined,
      phone: modalContactDraft.phone.trim() || undefined,
      telegram: modalContactDraft.telegram.trim() || undefined,
      email: modalContactDraft.email.trim() || undefined,
      notes: modalContactDraft.notes.trim() || undefined,
    };
    setModalContacts((prev) =>
      modalContactDraft.id
        ? prev.map((c) => (c.id === modalContactDraft.id ? nextItem : c))
        : [...prev, nextItem]
    );
    setModalContactDraft(EMPTY_CONTACT_DRAFT);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editable || !form.name.trim()) return;

    let finalContacts = modalContacts;
    if (modalContactDraft.name.trim()) {
      const pending: ExternalContact = {
        id:
          modalContactDraft.id ||
          `extc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        name: modalContactDraft.name.trim(),
        role: modalContactDraft.role.trim() || undefined,
        phone: modalContactDraft.phone.trim() || undefined,
        telegram: modalContactDraft.telegram.trim() || undefined,
        email: modalContactDraft.email.trim() || undefined,
        notes: modalContactDraft.notes.trim() || undefined,
      };
      finalContacts = modalContactDraft.id
        ? modalContacts.map((c) => (c.id === modalContactDraft.id ? pending : c))
        : [...modalContacts, pending];
    }

    if (tab === 'customers') {
      const payload = {
        name: form.name.trim(),
        industry: form.secondary.trim(),
        contactEmail: form.tertiary.trim(),
        contacts: finalContacts,
      };
      editingId ? updateCustomer(editingId, payload) : createCustomer(payload);
    } else if (tab === 'vendors') {
      const payload = {
        name: form.name.trim(),
        specialty: form.secondary.trim(),
        contactEmail: form.tertiary.trim(),
        contacts: finalContacts,
      };
      editingId ? updateVendor(editingId, payload) : createVendor(payload);
    } else if (tab === 'project-roles') {
      const rawRank = Number(form.secondary);
      const priorityLevel = Number.isFinite(rawRank) ? Math.max(1, Math.min(200, Math.round(rawRank))) : 50;
      const payload = {
        name: form.name.trim(),
        priorityLevel,
        description: form.tertiary.trim(),
      };
      editingId ? updateProjectRole(editingId, payload) : createProjectRole(payload);
    } else if (tab === 'asset-categories') {
      const nameTrimmed = form.name.trim();
      const duplicate = state.assetCategories.some(
        (c) => c.id !== editingId && c.name.trim().toLowerCase() === nameTrimmed.toLowerCase()
      );
      if (duplicate) {
        notify(`Asset category "${nameTrimmed}" already exists.`, 'warning');
        return;
      }
      const payload = {
        name: nameTrimmed,
        description: form.tertiary.trim(),
      };
      editingId ? updateAssetCategory(editingId, payload) : createAssetCategory(payload);
    } else {
      if (!form.secondary) {
        notify('Please link this product to a Vendor.', 'warning');
        return;
      }
      const payload = {
        name: form.name.trim(),
        vendorId: form.secondary,
        description: form.tertiary.trim(),
      };
      editingId ? updateProduct(editingId, payload) : createProduct(payload);
    }
    setModalOpen(false);
  };

  const activeStaffEntity = staffModalTarget
    ? staffModalTarget.kind === 'customers'
      ? state.customers.find((c) => c.id === staffModalTarget.id)
      : state.vendors.find((v) => v.id === staffModalTarget.id)
    : undefined;

  const openStaffManager = (kind: 'customers' | 'vendors', id: string) => {
    setStaffModalTarget({ kind, id });
    setContactDraft(EMPTY_CONTACT_DRAFT);
    setContactSearch('');
    setShowContactColFilters(false);
    setContactColFilters({ name: '', role: '', phone: '', telegram: '', email: '', notes: '' });
  };

  const handleSaveStaffContact = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editable || !staffModalTarget || !activeStaffEntity) return;
    if (!contactDraft.name.trim()) {
      notify('Contact name is required.', 'warning');
      return;
    }

    const currentContacts = activeStaffEntity.contacts ?? [];
    const savedContact: ExternalContact = {
      id:
        contactDraft.id ||
        `extc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      name: contactDraft.name.trim(),
      role: contactDraft.role.trim() || undefined,
      phone: contactDraft.phone.trim() || undefined,
      telegram: contactDraft.telegram.trim() || undefined,
      email: contactDraft.email.trim() || undefined,
      notes: contactDraft.notes.trim() || undefined,
    };

    const nextContacts = contactDraft.id
      ? currentContacts.map((c) => (c.id === contactDraft.id ? savedContact : c))
      : [...currentContacts, savedContact];

    if (staffModalTarget.kind === 'customers') {
      updateCustomer(activeStaffEntity.id, { contacts: nextContacts });
    } else {
      updateVendor(activeStaffEntity.id, { contacts: nextContacts });
    }
    setContactDraft(EMPTY_CONTACT_DRAFT);
  };

  const handleDeleteStaffContact = (contactId: string) => {
    if (!editable || !staffModalTarget || !activeStaffEntity) return;
    const nextContacts = (activeStaffEntity.contacts ?? []).filter((c) => c.id !== contactId);
    if (staffModalTarget.kind === 'customers') {
      updateCustomer(activeStaffEntity.id, { contacts: nextContacts });
    } else {
      updateVendor(activeStaffEntity.id, { contacts: nextContacts });
    }
    if (contactDraft.id === contactId) {
      setContactDraft(EMPTY_CONTACT_DRAFT);
    }
  };

  const labels = {
    customers: {
      title: 'Customers',
      singular: 'Customer',
      sLabel: 'Industry (Optional)',
      tLabel: 'Contact Email (Optional)',
      sHeader: 'Industry',
      tHeader: 'Contact Email',
      extraHeader: 'Staff Contacts',
      Icon: Building2,
    },
    vendors: {
      title: 'Vendors',
      singular: 'Vendor',
      sLabel: 'Specialty (Optional)',
      tLabel: 'Support Email (Optional)',
      sHeader: 'Specialty',
      tHeader: 'Support Email',
      extraHeader: 'Staff Contacts',
      Icon: Truck,
    },
    products: {
      title: 'Products',
      singular: 'Product',
      sLabel: 'Vendor',
      tLabel: 'Category',
      sHeader: 'Vendor',
      tHeader: 'Category',
      extraHeader: '',
      Icon: Package,
    },
    'project-roles': {
      title: 'Project Roles',
      singular: 'Project Role',
      sLabel: 'Priority Rank (1-100)',
      tLabel: 'Description (Optional)',
      sHeader: 'Priority Rank',
      tHeader: 'Projects Using',
      extraHeader: 'Description',
      Icon: ShieldCheck,
    },
    'asset-categories': {
      title: 'Asset Categories',
      singular: 'Asset Category',
      sLabel: '',
      tLabel: 'Description (Optional)',
      sHeader: 'Assets / Units',
      tHeader: 'Description',
      extraHeader: '',
      Icon: Tag,
    },
  }[tab];

  const assetCategoryUsageMap = useMemo(() => {
    const map = new Map<string, { items: number; units: number }>();
    for (const a of state.assets) {
      const key = a.category.trim().toLowerCase();
      if (!key) continue;
      const prev = map.get(key) ?? { items: 0, units: 0 };
      prev.items += 1;
      prev.units += Math.max(1, a.quantity ?? 1);
      map.set(key, prev);
    }
    return map;
  }, [state.assets]);

  const roleUsageCountMap = useMemo(() => {
    const counts = new Map<string, number>();
    for (const proj of state.projects) {
      if (proj.archived) continue;
      const rolesInProject = new Set<string>();
      for (const pm of proj.pms) {
        for (const r of getStakeholderRoles(pm)) {
          rolesInProject.add(r.toLowerCase());
        }
      }
      for (const rKey of rolesInProject) {
        counts.set(rKey, (counts.get(rKey) ?? 0) + 1);
      }
    }
    return counts;
  }, [state.projects]);

  const activeColFilterCount = Object.values(colFilters).filter((v) => v.trim() !== '').length;

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = state.customers.filter((c) => {
      const staffText = (c.contacts ?? []).map((x) => `${x.name} ${x.role ?? ''}`).join(' ');
      if (q && ![c.name, c.industry, c.contactEmail, staffText].join(' ').toLowerCase().includes(q)) {
        return false;
      }
      if (!matchesText(c.name, colFilters.name)) return false;
      if (!matchesText(c.industry, colFilters.secondary)) return false;
      if (!matchesText(c.contactEmail, colFilters.tertiary)) return false;
      if (!matchesText(staffText || String((c.contacts ?? []).length), colFilters.extra)) return false;
      return true;
    });
    return sortRows(list, sort, {
      name: (c) => c.name,
      secondary: (c) => c.industry,
      tertiary: (c) => c.contactEmail,
      extra: (c) => (c.contacts ?? []).length,
    });
  }, [state.customers, search, colFilters, sort]);

  const filteredVendors = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = state.vendors.filter((v) => {
      const staffText = (v.contacts ?? []).map((x) => `${x.name} ${x.role ?? ''}`).join(' ');
      if (q && ![v.name, v.specialty, v.contactEmail, staffText].join(' ').toLowerCase().includes(q)) {
        return false;
      }
      if (!matchesText(v.name, colFilters.name)) return false;
      if (!matchesText(v.specialty, colFilters.secondary)) return false;
      if (!matchesText(v.contactEmail, colFilters.tertiary)) return false;
      if (!matchesText(staffText || String((v.contacts ?? []).length), colFilters.extra)) return false;
      return true;
    });
    return sortRows(list, sort, {
      name: (v) => v.name,
      secondary: (v) => v.specialty,
      tertiary: (v) => v.contactEmail,
      extra: (v) => (v.contacts ?? []).length,
    });
  }, [state.vendors, search, colFilters, sort]);

  const vendorNameMap = useMemo(
    () => new Map(state.vendors.map((v) => [v.id, v.name])),
    [state.vendors]
  );

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = state.products.filter((p) => {
      const vName = vendorNameMap.get(p.vendorId) ?? '';
      if (q && ![p.name, vName, p.description].join(' ').toLowerCase().includes(q)) {
        return false;
      }
      if (!matchesText(p.name, colFilters.name)) return false;
      if (!matchesText(vName, colFilters.secondary)) return false;
      if (!matchesText(p.description, colFilters.tertiary)) return false;
      return true;
    });
    return sortRows(list, sort, {
      name: (p) => p.name,
      secondary: (p) => vendorNameMap.get(p.vendorId) ?? '',
      tertiary: (p) => p.description,
      extra: () => '',
    });
  }, [state.products, vendorNameMap, search, colFilters, sort]);

  const filteredProjectRoles = useMemo(() => {
    const q = search.trim().toLowerCase();
    const ranked = sortProjectRolesByRank(state.projectRoles).filter((r) => {
      const usageCount = roleUsageCountMap.get(r.name.trim().toLowerCase()) ?? 0;
      if (q && ![r.name, String(r.priorityLevel), r.description].join(' ').toLowerCase().includes(q)) {
        return false;
      }
      if (!matchesText(r.name, colFilters.name)) return false;
      if (!matchesText(String(r.priorityLevel), colFilters.secondary)) return false;
      if (!matchesText(String(usageCount), colFilters.tertiary)) return false;
      if (!matchesText(r.description, colFilters.extra)) return false;
      return true;
    });
    if (!sort.key) return ranked;
    return sortRows(ranked, sort, {
      name: (r) => r.name,
      secondary: (r) => r.priorityLevel,
      tertiary: (r) => roleUsageCountMap.get(r.name.trim().toLowerCase()) ?? 0,
      extra: (r) => r.description,
    });
  }, [state.projectRoles, roleUsageCountMap, search, colFilters, sort]);

  const filteredAssetCategories = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = state.assetCategories.filter((c) => {
      const usage = assetCategoryUsageMap.get(c.name.trim().toLowerCase()) ?? { items: 0, units: 0 };
      const usageText = `${usage.items} ${usage.units}`;
      if (q && ![c.name, c.description, usageText].join(' ').toLowerCase().includes(q)) {
        return false;
      }
      if (!matchesText(c.name, colFilters.name)) return false;
      if (!matchesText(usageText, colFilters.secondary)) return false;
      if (!matchesText(c.description, colFilters.tertiary)) return false;
      return true;
    });
    return sortRows(list, sort, {
      name: (c) => c.name,
      secondary: (c) => assetCategoryUsageMap.get(c.name.trim().toLowerCase())?.units ?? 0,
      tertiary: (c) => c.description,
      extra: () => '',
    });
  }, [state.assetCategories, assetCategoryUsageMap, search, colFilters, sort]);

  const filteredModalContacts = useMemo(() => {
    const contacts = activeStaffEntity?.contacts ?? [];
    const q = contactSearch.trim().toLowerCase();
    const list = contacts.filter((c) => {
      if (
        q &&
        ![c.name, c.role ?? '', c.phone ?? '', c.telegram ?? '', c.email ?? '', c.notes ?? '']
          .join(' ')
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      if (!matchesText(c.name, contactColFilters.name)) return false;
      if (!matchesText(c.role, contactColFilters.role)) return false;
      if (!matchesText(c.phone, contactColFilters.phone)) return false;
      if (!matchesText(c.telegram, contactColFilters.telegram)) return false;
      if (!matchesText(c.email, contactColFilters.email)) return false;
      if (!matchesText(c.notes, contactColFilters.notes)) return false;
      return true;
    });
    return sortRows(list, contactSort, {
      name: (c) => c.name,
      role: (c) => c.role ?? '',
      phone: (c) => c.phone ?? '',
      telegram: (c) => c.telegram ?? '',
      email: (c) => c.email ?? '',
      notes: (c) => c.notes ?? '',
    });
  }, [activeStaffEntity, contactSearch, contactColFilters, contactSort]);

  const isEmpty =
    (tab === 'customers' && filteredCustomers.length === 0) ||
    (tab === 'vendors' && filteredVendors.length === 0) ||
    (tab === 'products' && filteredProducts.length === 0) ||
    (tab === 'project-roles' && filteredProjectRoles.length === 0) ||
    (tab === 'asset-categories' && filteredAssetCategories.length === 0);

  const renderStaffPreview = (contacts: ExternalContact[] = []) => {
    if (contacts.length === 0) {
      return <span className="text-xs text-neutral-400">No staff logged</span>;
    }
    const preview = contacts
      .slice(0, 2)
      .map((c) => (c.role ? `${c.name} (${c.role})` : c.name))
      .join(', ');
    const extra = contacts.length > 2 ? ` +${contacts.length - 2} more` : '';
    return (
      <span className="text-xs text-neutral-700 dark:text-neutral-300">
        {preview}
        {extra}
      </span>
    );
  };

  const tabItems: { id: ConfigTab; label: string; count: number }[] = [
    { id: 'customers', label: 'Customers', count: state.customers.length },
    { id: 'vendors', label: 'Vendors', count: state.vendors.length },
    { id: 'products', label: 'Products', count: state.products.length },
    { id: 'project-roles', label: 'Project Roles', count: state.projectRoles.length },
    { id: 'asset-categories', label: 'Asset Categories', count: state.assetCategories.length },
  ];

  const colSpanCount =
    tab === 'products' || tab === 'asset-categories'
      ? editable
        ? 4
        : 3
      : editable
      ? 5
      : 4;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-neutral-100 dark:bg-zinc-900 rounded-lg">
          {tabItems.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => handleTabChange(t.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === t.id
                  ? 'bg-white dark:bg-black text-neutral-900 dark:text-neutral-100 shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100'
              }`}
            >
              <span>{t.label}</span>
              <span className="ml-1.5 font-mono-tabular text-[11px] text-neutral-400">({t.count})</span>
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px]">
            <Search className="h-3.5 w-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Search ${labels.title.toLowerCase()}...`}
              className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black pl-8 pr-3 py-1.5 text-xs text-neutral-900 dark:text-neutral-100 focus:outline-none focus:border-sky-500"
            />
          </div>
          <ColumnFilterToggleButton
            open={showColFilters}
            activeCount={activeColFilterCount}
            onToggle={() => setShowColFilters((v) => !v)}
            onClear={() => setColFilters(EMPTY_COL_FILTERS)}
          />
          {editable && (
            <>
              <ExcelImportActions
                templateTitle={`Download ${labels.title} Excel Template (.xlsx)`}
                importTitle={`Import ${labels.title} from Excel (.xlsx / .csv)`}
                onDownloadTemplate={() => {
                  if (tab === 'customers') {
                    downloadExcelTemplate('customers-import-template.xlsx', 'Customers', [
                      { header: 'Name', example: 'Acme Logistics', width: 24 },
                      { header: 'Industry', example: 'Supply Chain', width: 20 },
                      { header: 'Contact Email', example: '', width: 28 },
                    ]);
                  } else if (tab === 'vendors') {
                    downloadExcelTemplate('vendors-import-template.xlsx', 'Vendors', [
                      { header: 'Name', example: 'CloudNet Partners', width: 24 },
                      { header: 'Specialty', example: 'Cloud Infrastructure', width: 22 },
                      { header: 'Support Email', example: '', width: 28 },
                    ]);
                  } else if (tab === 'project-roles') {
                    downloadExcelTemplate('project-roles-import-template.xlsx', 'Project Roles', [
                      { header: 'Name', example: 'Security Auditor', width: 24 },
                      { header: 'Priority Rank', example: 72, width: 16 },
                      { header: 'Description', example: 'Performs pre-go-live security review and compliance sign-off', width: 42 },
                    ]);
                  } else if (tab === 'asset-categories') {
                    downloadExcelTemplate('asset-categories-import-template.xlsx', 'Asset Categories', [
                      { header: 'Name', example: 'Biometric Terminal', width: 26 },
                      { header: 'Description', example: 'Fingerprint and facial access control terminals', width: 42 },
                    ]);
                  } else {
                    downloadExcelTemplate('products-import-template.xlsx', 'Products', [
                      { header: 'Name', example: 'Fleet Core Suite', width: 24 },
                      {
                        header: 'Vendor',
                        example: state.vendors[0]?.name ?? 'Cloud Infrastructure Provider',
                        width: 28,
                      },
                      {
                        header: 'Category',
                        example: 'Hardware Security / Telemetry',
                        width: 30,
                      },
                    ]);
                  }
                }}
                onImportRows={(rows) => importConfigEntities(tab, rows)}
                onError={(msg) => notify(msg, 'error')}
              />
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium whitespace-nowrap"
              >
                <Plus className="h-4 w-4" />
                <span>Add {labels.singular}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {tab === 'project-roles' && (
        <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-neutral-50/80 dark:bg-zinc-900/40 px-4 py-2.5 text-xs text-neutral-600 dark:text-neutral-400">
          Project Roles are automatically ranked from highest to lowest Priority Rank (like Positions Catalog) when assigning and displaying project stakeholders.
        </div>
      )}

      {tab === 'asset-categories' && (
        <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-neutral-50/80 dark:bg-zinc-900/40 px-4 py-2.5 text-xs text-neutral-600 dark:text-neutral-400">
          Configured Asset Categories populate dropdowns and filters in Asset Inventory. Renaming a category automatically updates linked assets.
        </div>
      )}

      <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-neutral-200 dark:border-zinc-800 text-xs font-medium">
              <SortableTh
                label={
                  tab === 'project-roles'
                    ? 'Role Name'
                    : tab === 'asset-categories'
                    ? 'Category Name'
                    : 'Name'
                }
                sortKey="name"
                sort={sort}
                onSort={requestSort}
                className="py-3 px-4"
              />
              <SortableTh label={labels.sHeader} sortKey="secondary" sort={sort} onSort={requestSort} className="py-3 px-4" />
              <SortableTh label={labels.tHeader} sortKey="tertiary" sort={sort} onSort={requestSort} className="py-3 px-4" />
              {tab !== 'products' && tab !== 'asset-categories' && (
                <SortableTh label={labels.extraHeader} sortKey="extra" sort={sort} onSort={requestSort} className="py-3 px-4" />
              )}
              {editable && <th className="py-3 px-4 text-right text-neutral-500 dark:text-neutral-400 font-medium">Actions</th>}
            </tr>
            {showColFilters && (
              <tr className="border-b border-neutral-200 dark:border-zinc-800 bg-neutral-50/80 dark:bg-zinc-900/40">
                <th className="py-2 px-3">
                  <ColumnFilterInput value={colFilters.name} onChange={(v) => setColFilters((p) => ({ ...p, name: v }))} placeholder="Filter name..." />
                </th>
                <th className="py-2 px-3">
                  <ColumnFilterInput value={colFilters.secondary} onChange={(v) => setColFilters((p) => ({ ...p, secondary: v }))} placeholder={`Filter ${labels.sHeader.toLowerCase()}...`} />
                </th>
                <th className="py-2 px-3">
                  <ColumnFilterInput value={colFilters.tertiary} onChange={(v) => setColFilters((p) => ({ ...p, tertiary: v }))} placeholder={`Filter ${labels.tHeader.toLowerCase()}...`} />
                </th>
                {tab !== 'products' && tab !== 'asset-categories' && (
                  <th className="py-2 px-3">
                    <ColumnFilterInput value={colFilters.extra} onChange={(v) => setColFilters((p) => ({ ...p, extra: v }))} placeholder={`Filter ${labels.extraHeader.toLowerCase()}...`} />
                  </th>
                )}
                {editable && <th className="py-2 px-3" />}
              </tr>
            )}
          </thead>
          <tbody className="divide-y divide-neutral-100 dark:divide-zinc-800 text-sm">
            {tab === 'customers' &&
              filteredCustomers.map((c) => {
                const contacts = c.contacts ?? [];
                return (
                  <tr key={c.id} className="hover:bg-neutral-50 dark:hover:bg-zinc-900/60">
                    <td className="py-3 px-4 font-medium text-neutral-900 dark:text-neutral-100">{c.name}</td>
                    <td className="py-3 px-4 text-xs text-neutral-600 dark:text-neutral-400">
                      {c.industry || '—'}
                    </td>
                    <td className="py-3 px-4 text-xs font-mono-tabular text-neutral-600 dark:text-neutral-400">
                      {c.contactEmail || '—'}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => openStaffManager('customers', c.id)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-zinc-800 hover:bg-neutral-100 dark:hover:bg-zinc-800 text-xs font-medium text-neutral-700 dark:text-neutral-200 whitespace-nowrap"
                        >
                          <Users className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                          <span className="font-mono-tabular">Staff ({contacts.length})</span>
                        </button>
                        {renderStaffPreview(contacts)}
                      </div>
                    </td>
                    {editable && (
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEdit(c.id, c.name, c.industry, c.contactEmail, contacts)}
                          className="p-1.5 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                          aria-label={`Edit ${c.name}`}
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteCustomer(c.id)}
                          className="p-1.5 text-neutral-400 hover:text-red-600 dark:hover:text-red-400"
                          aria-label={`Delete ${c.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}

            {tab === 'vendors' &&
              filteredVendors.map((v) => {
                const contacts = v.contacts ?? [];
                return (
                  <tr key={v.id} className="hover:bg-neutral-50 dark:hover:bg-zinc-900/60">
                    <td className="py-3 px-4 font-medium text-neutral-900 dark:text-neutral-100">{v.name}</td>
                    <td className="py-3 px-4 text-xs text-neutral-600 dark:text-neutral-400">
                      {v.specialty || '—'}
                    </td>
                    <td className="py-3 px-4 text-xs font-mono-tabular text-neutral-600 dark:text-neutral-400">
                      {v.contactEmail || '—'}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => openStaffManager('vendors', v.id)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-neutral-200 dark:border-zinc-800 hover:bg-neutral-100 dark:hover:bg-zinc-800 text-xs font-medium text-neutral-700 dark:text-neutral-200 whitespace-nowrap"
                        >
                          <Users className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                          <span className="font-mono-tabular">Staff ({contacts.length})</span>
                        </button>
                        {renderStaffPreview(contacts)}
                      </div>
                    </td>
                    {editable && (
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEdit(v.id, v.name, v.specialty, v.contactEmail, contacts)}
                          className="p-1.5 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                          aria-label={`Edit ${v.name}`}
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteVendor(v.id)}
                          className="p-1.5 text-neutral-400 hover:text-red-600 dark:hover:text-red-400"
                          aria-label={`Delete ${v.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}

            {tab === 'products' &&
              filteredProducts.map((p) => {
                const vendorName = vendorNameMap.get(p.vendorId);
                return (
                  <tr key={p.id} className="hover:bg-neutral-50 dark:hover:bg-zinc-900/60">
                    <td className="py-3 px-4 font-medium text-neutral-900 dark:text-neutral-100">{p.name}</td>
                    <td className="py-3 px-4 text-xs text-neutral-700 dark:text-neutral-300">
                      {vendorName || <span className="text-amber-600 dark:text-amber-400">Vendor required</span>}
                    </td>
                    <td className="py-3 px-4 text-xs text-neutral-600 dark:text-neutral-400">{p.description}</td>
                    {editable && (
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEdit(p.id, p.name, p.vendorId, p.description)}
                          className="p-1.5 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                          aria-label={`Edit ${p.name}`}
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteProduct(p.id)}
                          className="p-1.5 text-neutral-400 hover:text-red-600 dark:hover:text-red-400"
                          aria-label={`Delete ${p.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}

            {tab === 'project-roles' &&
              filteredProjectRoles.map((role) => {
                const usageCount = roleUsageCountMap.get(role.name.trim().toLowerCase()) ?? 0;
                return (
                  <tr key={role.id} className="hover:bg-neutral-50 dark:hover:bg-zinc-900/60">
                    <td className="py-3 px-4 font-medium text-neutral-900 dark:text-neutral-100 flex items-center gap-2 whitespace-nowrap">
                      <ShieldCheck className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" />
                      <span>{role.name}</span>
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-xs font-semibold text-amber-600 dark:text-amber-400">
                      {role.priorityLevel}
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-xs text-neutral-600 dark:text-neutral-300">
                      {usageCount}
                    </td>
                    <td className="py-3 px-4 text-xs text-neutral-500 dark:text-neutral-400 max-w-md">
                      {role.description || '—'}
                    </td>
                    {editable && (
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            openEdit(role.id, role.name, String(role.priorityLevel), role.description)
                          }
                          className="p-1.5 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                          aria-label={`Edit ${role.name}`}
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteProjectRole(role.id)}
                          className="p-1.5 text-neutral-400 hover:text-red-600 dark:hover:text-red-400"
                          aria-label={`Delete ${role.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}

            {tab === 'asset-categories' &&
              filteredAssetCategories.map((cat) => {
                const usage = assetCategoryUsageMap.get(cat.name.trim().toLowerCase()) ?? {
                  items: 0,
                  units: 0,
                };
                return (
                  <tr key={cat.id} className="hover:bg-neutral-50 dark:hover:bg-zinc-900/60">
                    <td className="py-3 px-4 font-medium text-neutral-900 dark:text-neutral-100 flex items-center gap-2 whitespace-nowrap">
                      <Tag className="h-4 w-4 text-sky-600 dark:text-sky-400 shrink-0" />
                      <span>{cat.name}</span>
                    </td>
                    <td className="py-3 px-4 font-mono-tabular text-xs text-neutral-600 dark:text-neutral-300 whitespace-nowrap">
                      {usage.items} {usage.items === 1 ? 'record' : 'records'} · {usage.units} unit{usage.units === 1 ? '' : 's'}
                    </td>
                    <td className="py-3 px-4 text-xs text-neutral-500 dark:text-neutral-400 max-w-md">
                      {cat.description || '—'}
                    </td>
                    {editable && (
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEdit(cat.id, cat.name, '', cat.description)}
                          className="p-1.5 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                          aria-label={`Edit ${cat.name}`}
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteAssetCategory(cat.id)}
                          className="p-1.5 text-neutral-400 hover:text-red-600 dark:hover:text-red-400"
                          aria-label={`Delete ${cat.name}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}

            {isEmpty && (
              <tr>
                <td
                  colSpan={colSpanCount}
                  className="py-10 px-4 text-center text-sm text-neutral-500 dark:text-neutral-400"
                >
                  No {labels.title.toLowerCase()} found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Add / Edit Entity Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/65" onClick={() => setModalOpen(false)} />
          <div className="relative z-10 w-full max-w-2xl rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] shadow-2xl max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-neutral-200 dark:border-zinc-800 flex items-center justify-between">
              <h3 className="text-base font-display font-semibold text-neutral-900 dark:text-neutral-100">
                {editingId ? `Edit ${labels.singular}` : `Add ${labels.singular}`}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-4">
              <div className={`grid grid-cols-1 ${tab === 'asset-categories' ? 'sm:grid-cols-2' : 'sm:grid-cols-3'} gap-3`}>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    {tab === 'project-roles'
                      ? 'Role Name'
                      : tab === 'asset-categories'
                      ? 'Category Name'
                      : 'Name'}{' '}
                    <span className="text-red-500">*</span>
                  </label>
                  <input
                    required
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder={
                      tab === 'customers'
                        ? 'e.g. Acme Corp'
                        : tab === 'vendors'
                        ? 'e.g. AWS Partner'
                        : tab === 'project-roles'
                        ? 'e.g. Solution Architect'
                        : tab === 'asset-categories'
                        ? 'e.g. Biometric Terminal'
                        : 'Product name'
                    }
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
                {tab !== 'asset-categories' && (
                  <div>
                    <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                      {labels.sLabel}{' '}
                      {(tab === 'products' || tab === 'project-roles') && (
                        <span className="text-red-500">*</span>
                      )}
                    </label>
                    {tab === 'products' ? (
                      <select
                        required
                        value={form.secondary}
                        onChange={(e) => setForm({ ...form, secondary: e.target.value })}
                        className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                      >
                        <option value="">Select a vendor...</option>
                        {state.vendors.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                      </select>
                    ) : tab === 'project-roles' ? (
                      <input
                        required
                        type="number"
                        min={1}
                        max={200}
                        value={form.secondary}
                        onChange={(e) => setForm({ ...form, secondary: e.target.value })}
                        className="w-full font-mono-tabular rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                      />
                    ) : (
                      <input
                        type="text"
                        value={form.secondary}
                        onChange={(e) => setForm({ ...form, secondary: e.target.value })}
                        className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                      />
                    )}
                    {tab === 'products' && state.vendors.length === 0 && (
                      <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
                        Add a Vendor in the Vendors tab first.
                      </p>
                    )}
                  </div>
                )}
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    {labels.tLabel} {tab === 'products' && <span className="text-red-500">*</span>}
                  </label>
                  <input
                    required={tab === 'products'}
                    type={
                      tab === 'products' || tab === 'project-roles' || tab === 'asset-categories'
                        ? 'text'
                        : 'email'
                    }
                    list={tab === 'products' ? 'product-category-suggestions' : undefined}
                    value={form.tertiary}
                    onChange={(e) => setForm({ ...form, tertiary: e.target.value })}
                    placeholder={
                      tab === 'products'
                        ? 'e.g. HSM / PKI / Cloud / Security'
                        : tab === 'project-roles' || tab === 'asset-categories'
                        ? 'Short description'
                        : 'Optional email'
                    }
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                  {tab === 'products' && (
                    <datalist id="product-category-suggestions">
                      {Array.from(
                        new Set(
                          state.products
                            .map((p) => p.description?.trim())
                            .filter((c): c is string => Boolean(c))
                        )
                      )
                        .sort((a, b) => a.localeCompare(b))
                        .map((cat) => (
                          <option key={cat} value={cat} />
                        ))}
                    </datalist>
                  )}
                </div>
              </div>

              {(tab === 'customers' || tab === 'vendors') && (
                <div className="pt-4 border-t border-neutral-200 dark:border-zinc-800 space-y-3">
                  <div>
                    <h4 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                      Staff Contacts ({modalContacts.length})
                    </h4>
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      Log people at this {tab === 'customers' ? 'customer' : 'vendor'} so you can pick them as Project PIC or Support contacts.
                    </p>
                  </div>

                  {modalContacts.length > 0 && (
                    <div className="divide-y divide-neutral-100 dark:divide-zinc-800 rounded-lg border border-neutral-200 dark:border-zinc-800">
                      {modalContacts.map((c) => (
                        <div key={c.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                          <div className="min-w-0">
                            <div className="font-medium text-neutral-900 dark:text-neutral-100">
                              {c.name}
                              {c.role && (
                                <span className="text-neutral-500 dark:text-neutral-400 font-normal">
                                  {' · '}
                                  {c.role}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-neutral-500 dark:text-neutral-400 flex flex-wrap gap-x-2">
                              {c.phone && <span className="font-mono-tabular">Tel: {c.phone}</span>}
                              {c.telegram && <span>TG: {c.telegram}</span>}
                              {c.email && <span>{c.email}</span>}
                              {c.notes && <span>· {c.notes}</span>}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                setModalContactDraft({
                                  id: c.id,
                                  name: c.name,
                                  role: c.role ?? '',
                                  phone: c.phone ?? '',
                                  telegram: c.telegram ?? '',
                                  email: c.email ?? '',
                                  notes: c.notes ?? '',
                                })
                              }
                              className="p-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                              aria-label={`Edit contact ${c.name}`}
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setModalContacts((prev) => prev.filter((x) => x.id !== c.id))
                              }
                              className="p-1 text-neutral-400 hover:text-red-600 dark:hover:text-red-400"
                              aria-label={`Remove contact ${c.name}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                    <input
                      type="text"
                      placeholder="Staff Name *"
                      value={modalContactDraft.name}
                      onChange={(e) =>
                        setModalContactDraft({ ...modalContactDraft, name: e.target.value })
                      }
                      className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                    />
                    <input
                      type="text"
                      placeholder="Role / Position"
                      value={modalContactDraft.role}
                      onChange={(e) =>
                        setModalContactDraft({ ...modalContactDraft, role: e.target.value })
                      }
                      className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                    />
                    <input
                      type="text"
                      placeholder="Phone"
                      value={modalContactDraft.phone}
                      onChange={(e) =>
                        setModalContactDraft({ ...modalContactDraft, phone: e.target.value })
                      }
                      className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                    />
                    <input
                      type="text"
                      placeholder="Telegram (@handle)"
                      value={modalContactDraft.telegram}
                      onChange={(e) =>
                        setModalContactDraft({ ...modalContactDraft, telegram: e.target.value })
                      }
                      className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                    />
                    <input
                      type="email"
                      placeholder="Email (optional)"
                      value={modalContactDraft.email}
                      onChange={(e) =>
                        setModalContactDraft({ ...modalContactDraft, email: e.target.value })
                      }
                      className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                    />
                    <input
                      type="text"
                      placeholder="Notes (optional)"
                      value={modalContactDraft.notes}
                      onChange={(e) =>
                        setModalContactDraft({ ...modalContactDraft, notes: e.target.value })
                      }
                      className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSaveModalContactDraft}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-zinc-800 hover:bg-neutral-50 dark:hover:bg-zinc-900 text-xs font-medium text-neutral-700 dark:text-neutral-200"
                    >
                      <Plus className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                      <span>{modalContactDraft.id ? 'Update Staff Contact' : 'Add Staff Contact'}</span>
                    </button>
                    {modalContactDraft.id && (
                      <button
                        type="button"
                        onClick={() => setModalContactDraft(EMPTY_CONTACT_DRAFT)}
                        className="text-xs text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300"
                      >
                        Cancel edit
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-neutral-200 dark:border-zinc-800">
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
                  Save
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Dedicated Staff Contacts Directory Modal */}
      {staffModalTarget && activeStaffEntity && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/65" onClick={() => setStaffModalTarget(null)} />
          <div className="relative z-10 w-full max-w-3xl rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] shadow-2xl max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-neutral-200 dark:border-zinc-800 flex items-center justify-between">
              <div>
                <h3 className="text-base font-display font-semibold text-neutral-900 dark:text-neutral-100">
                  {activeStaffEntity.name} — Staff Contacts
                </h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-0.5">
                  {staffModalTarget.kind === 'customers' ? 'Customer' : 'Vendor'} personnel available for Project PIC & Support logs
                </p>
              </div>
              <button
                type="button"
                onClick={() => setStaffModalTarget(null)}
                className="text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                aria-label="Close staff modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4">
              {editable && (
                <form
                  onSubmit={handleSaveStaffContact}
                  className="rounded-lg border border-neutral-200 dark:border-zinc-800 bg-neutral-50/70 dark:bg-black p-4 space-y-3"
                >
                  <div className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">
                    {contactDraft.id ? 'Edit Staff Contact' : 'Log New Staff Contact'}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-500 mb-1">
                        Name <span className="text-red-500">*</span>
                      </label>
                      <input
                        required
                        type="text"
                        placeholder="Full name"
                        value={contactDraft.name}
                        onChange={(e) => setContactDraft({ ...contactDraft, name: e.target.value })}
                        className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-500 mb-1">Role (Optional)</label>
                      <input
                        type="text"
                        placeholder="e.g. IT Manager"
                        value={contactDraft.role}
                        onChange={(e) => setContactDraft({ ...contactDraft, role: e.target.value })}
                        className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-500 mb-1">Phone (Optional)</label>
                      <input
                        type="text"
                        placeholder="+855 ..."
                        value={contactDraft.phone}
                        onChange={(e) => setContactDraft({ ...contactDraft, phone: e.target.value })}
                        className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-500 mb-1">Telegram (Optional)</label>
                      <input
                        type="text"
                        placeholder="@username"
                        value={contactDraft.telegram}
                        onChange={(e) => setContactDraft({ ...contactDraft, telegram: e.target.value })}
                        className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-500 mb-1">Email (Optional)</label>
                      <input
                        type="email"
                        placeholder="name@company.com"
                        value={contactDraft.email}
                        onChange={(e) => setContactDraft({ ...contactDraft, email: e.target.value })}
                        className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-neutral-500 mb-1">Notes (Optional)</label>
                      <input
                        type="text"
                        placeholder="Availability / notes"
                        value={contactDraft.notes}
                        onChange={(e) => setContactDraft({ ...contactDraft, notes: e.target.value })}
                        className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] px-2.5 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    {contactDraft.id && (
                      <button
                        type="button"
                        onClick={() => setContactDraft(EMPTY_CONTACT_DRAFT)}
                        className="px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-600 dark:text-neutral-300"
                      >
                        Cancel Edit
                      </button>
                    )}
                    <button
                      type="submit"
                      className="px-3.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium"
                    >
                      {contactDraft.id ? 'Update Contact' : 'Add Staff Contact'}
                    </button>
                  </div>
                </form>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="h-3.5 w-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={contactSearch}
                    onChange={(e) => setContactSearch(e.target.value)}
                    placeholder="Filter staff contacts..."
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-neutral-50 dark:bg-black pl-8 pr-3 py-1.5 text-xs text-neutral-900 dark:text-neutral-100"
                  />
                </div>
                <ColumnFilterToggleButton
                  open={showContactColFilters}
                  activeCount={Object.values(contactColFilters).filter((v) => v.trim() !== '').length}
                  onToggle={() => setShowContactColFilters((v) => !v)}
                  onClear={() => setContactColFilters({ name: '', role: '', phone: '', telegram: '', email: '', notes: '' })}
                />
              </div>

              <div className="rounded-lg border border-neutral-200 dark:border-zinc-800 overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-neutral-200 dark:border-zinc-800 text-xs font-medium">
                      <SortableTh label="Name" sortKey="name" sort={contactSort} onSort={requestContactSort} className="py-2.5 px-3" />
                      <SortableTh label="Role" sortKey="role" sort={contactSort} onSort={requestContactSort} className="py-2.5 px-3" />
                      <SortableTh label="Phone" sortKey="phone" sort={contactSort} onSort={requestContactSort} className="py-2.5 px-3" />
                      <SortableTh label="Telegram" sortKey="telegram" sort={contactSort} onSort={requestContactSort} className="py-2.5 px-3" />
                      <SortableTh label="Email" sortKey="email" sort={contactSort} onSort={requestContactSort} className="py-2.5 px-3" />
                      <SortableTh label="Notes" sortKey="notes" sort={contactSort} onSort={requestContactSort} className="py-2.5 px-3" />
                      {editable && <th className="py-2.5 px-3 text-right text-neutral-500 dark:text-neutral-400 font-medium">Actions</th>}
                    </tr>
                    {showContactColFilters && (
                      <tr className="border-b border-neutral-200 dark:border-zinc-800 bg-neutral-50/80 dark:bg-zinc-900/40">
                        <th className="py-1.5 px-2">
                          <ColumnFilterInput value={contactColFilters.name} onChange={(v) => setContactColFilters((p) => ({ ...p, name: v }))} placeholder="Name..." />
                        </th>
                        <th className="py-1.5 px-2">
                          <ColumnFilterInput value={contactColFilters.role} onChange={(v) => setContactColFilters((p) => ({ ...p, role: v }))} placeholder="Role..." />
                        </th>
                        <th className="py-1.5 px-2">
                          <ColumnFilterInput value={contactColFilters.phone} onChange={(v) => setContactColFilters((p) => ({ ...p, phone: v }))} placeholder="Phone..." />
                        </th>
                        <th className="py-1.5 px-2">
                          <ColumnFilterInput value={contactColFilters.telegram} onChange={(v) => setContactColFilters((p) => ({ ...p, telegram: v }))} placeholder="TG..." />
                        </th>
                        <th className="py-1.5 px-2">
                          <ColumnFilterInput value={contactColFilters.email} onChange={(v) => setContactColFilters((p) => ({ ...p, email: v }))} placeholder="Email..." />
                        </th>
                        <th className="py-1.5 px-2">
                          <ColumnFilterInput value={contactColFilters.notes} onChange={(v) => setContactColFilters((p) => ({ ...p, notes: v }))} placeholder="Notes..." />
                        </th>
                        {editable && <th className="py-1.5 px-2" />}
                      </tr>
                    )}
                  </thead>
                  <tbody className="divide-y divide-neutral-100 dark:divide-zinc-800 text-xs">
                    {filteredModalContacts.map((c) => (
                      <tr key={c.id} className="hover:bg-neutral-50 dark:hover:bg-zinc-900/60">
                        <td className="py-2.5 px-3 font-medium text-neutral-900 dark:text-neutral-100 whitespace-nowrap">
                          {c.name}
                        </td>
                        <td className="py-2.5 px-3 text-neutral-600 dark:text-neutral-400">{c.role || '—'}</td>
                        <td className="py-2.5 px-3 font-mono-tabular text-neutral-600 dark:text-neutral-400 whitespace-nowrap">
                          {c.phone || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-sky-600 dark:text-sky-400 whitespace-nowrap">
                          {c.telegram || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-neutral-600 dark:text-neutral-400">{c.email || '—'}</td>
                        <td className="py-2.5 px-3 text-neutral-500 dark:text-neutral-400 max-w-[180px] break-words">
                          {c.notes || '—'}
                        </td>
                        {editable && (
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() =>
                                setContactDraft({
                                  id: c.id,
                                  name: c.name,
                                  role: c.role ?? '',
                                  phone: c.phone ?? '',
                                  telegram: c.telegram ?? '',
                                  email: c.email ?? '',
                                  notes: c.notes ?? '',
                                })
                              }
                              className="p-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                              aria-label={`Edit ${c.name}`}
                            >
                              <Edit2 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteStaffContact(c.id)}
                              className="p-1 text-neutral-400 hover:text-red-600 dark:hover:text-red-400"
                              aria-label={`Delete ${c.name}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                    {filteredModalContacts.length === 0 && (
                      <tr>
                        <td
                          colSpan={editable ? 7 : 6}
                          className="py-8 px-4 text-center text-xs text-neutral-500 dark:text-neutral-400"
                        >
                          No staff contacts logged for {activeStaffEntity.name} yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
