import React, { useState } from 'react';
import {
  Building2,
  Edit2,
  Package,
  Plus,
  Trash2,
  Truck,
  Users,
  X,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { ExternalContact } from '../../types';
import { downloadExcelTemplate } from '../../utils/excel';
import { ExcelImportActions } from '../common/ExcelImportActions';

type ConfigTab = 'customers' | 'vendors' | 'products';

const EMPTY_CONTACT_DRAFT = {
  id: '',
  name: '',
  role: '',
  phone: '',
  telegram: '',
  email: '',
  notes: '',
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
    importConfigEntities,
    notify,
  } = useAppStore();

  const editable = canEdit('project-config');
  const [tab, setTab] = useState<ConfigTab>('customers');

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

  const openCreate = () => {
    setEditingId(null);
    setForm({
      name: '',
      secondary: tab === 'products' ? state.vendors[0]?.id ?? '' : '',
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

    // Auto-include any pending typed contact inside the entity modal so users never lose unsaved contact input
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
      sLabel: 'Industry (Optional)',
      tLabel: 'Contact Email (Optional)',
      sHeader: 'Industry',
      tHeader: 'Contact Email',
      Icon: Building2,
    },
    vendors: {
      title: 'Vendors',
      sLabel: 'Specialty (Optional)',
      tLabel: 'Support Email (Optional)',
      sHeader: 'Specialty',
      tHeader: 'Support Email',
      Icon: Truck,
    },
    products: {
      title: 'Products',
      sLabel: 'Vendor',
      tLabel: 'Description',
      sHeader: 'Vendor',
      tHeader: 'Description',
      Icon: Package,
    },
  }[tab];

  const isEmpty =
    (tab === 'customers' && state.customers.length === 0) ||
    (tab === 'vendors' && state.vendors.length === 0) ||
    (tab === 'products' && state.products.length === 0);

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

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-neutral-100 dark:bg-zinc-900 rounded-lg">
          {(['customers', 'vendors', 'products'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors ${
                tab === t
                  ? 'bg-white dark:bg-black text-neutral-900 dark:text-neutral-100 shadow-sm'
                  : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        {editable && (
          <div className="flex items-center gap-2">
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
                } else {
                  downloadExcelTemplate('products-import-template.xlsx', 'Products', [
                    { header: 'Name', example: 'Fleet Core Suite', width: 24 },
                    {
                      header: 'Vendor',
                      example: state.vendors[0]?.name ?? 'Cloud Infrastructure Provider',
                      width: 28,
                    },
                    {
                      header: 'Description',
                      example: 'Primary telemetry & fleet management platform',
                      width: 40,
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
              <span>Add {labels.title.slice(0, -1)}</span>
            </button>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-500 dark:text-neutral-400">
              <th className="py-3 px-4">Name</th>
              <th className="py-3 px-4">{labels.sHeader}</th>
              <th className="py-3 px-4">{labels.tHeader}</th>
              {tab !== 'products' && <th className="py-3 px-4">Staff Contacts</th>}
              {editable && <th className="py-3 px-4 text-right">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100 dark:divide-zinc-800 text-sm">
            {tab === 'customers' &&
              state.customers.map((c) => {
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
              state.vendors.map((v) => {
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
              state.products.map((p) => {
                const vendorName = state.vendors.find((v) => v.id === p.vendorId)?.name;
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

            {isEmpty && (
              <tr>
                <td
                  colSpan={tab === 'products' ? (editable ? 4 : 3) : editable ? 5 : 4}
                  className="py-10 px-4 text-center text-sm text-neutral-500 dark:text-neutral-400"
                >
                  No {labels.title.toLowerCase()} added yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Add / Edit Customer, Vendor, or Product Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="fixed inset-0 bg-black/65" onClick={() => setModalOpen(false)} />
          <div className="relative z-10 w-full max-w-2xl rounded-xl border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-[#0A0A0C] shadow-2xl max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-neutral-200 dark:border-zinc-800 flex items-center justify-between">
              <h3 className="text-base font-display font-semibold text-neutral-900 dark:text-neutral-100">
                {editingId ? `Edit ${labels.title.slice(0, -1)}` : `Add ${labels.title.slice(0, -1)}`}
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
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    Name <span className="text-red-500">*</span>
                  </label>
                  <input
                    required
                    type="text"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder={tab === 'customers' ? 'e.g. Acme Corp' : tab === 'vendors' ? 'e.g. AWS Partner' : 'Product name'}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    {labels.sLabel} {tab === 'products' && <span className="text-red-500">*</span>}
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
                <div>
                  <label className="block text-xs font-medium text-neutral-600 dark:text-neutral-400 mb-1">
                    {labels.tLabel} {tab === 'products' && <span className="text-red-500">*</span>}
                  </label>
                  <input
                    required={tab === 'products'}
                    type={tab === 'products' ? 'text' : 'email'}
                    value={form.tertiary}
                    onChange={(e) => setForm({ ...form, tertiary: e.target.value })}
                    placeholder={tab === 'products' ? 'Short description' : 'Optional email'}
                    className="w-full rounded-lg border border-neutral-200 dark:border-zinc-800 bg-white dark:bg-black px-3 py-2 text-sm text-neutral-900 dark:text-neutral-100"
                  />
                </div>
              </div>

              {tab !== 'products' && (
                <div className="pt-4 border-t border-neutral-200 dark:border-zinc-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                        Staff Contacts ({modalContacts.length})
                      </h4>
                      <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                        Log people at this {tab === 'customers' ? 'customer' : 'vendor'} so you can pick them as Project PIC or Support contacts.
                      </p>
                    </div>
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

            <div className="p-6 overflow-y-auto space-y-5">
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

              <div className="rounded-lg border border-neutral-200 dark:border-zinc-800 overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-neutral-200 dark:border-zinc-800 text-xs font-medium text-neutral-500 dark:text-neutral-400">
                      <th className="py-2.5 px-3">Name</th>
                      <th className="py-2.5 px-3">Role</th>
                      <th className="py-2.5 px-3">Phone</th>
                      <th className="py-2.5 px-3">Telegram</th>
                      <th className="py-2.5 px-3">Email</th>
                      <th className="py-2.5 px-3">Notes</th>
                      {editable && <th className="py-2.5 px-3 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-100 dark:divide-zinc-800 text-xs">
                    {(activeStaffEntity.contacts ?? []).map((c) => (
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
                    {(activeStaffEntity.contacts ?? []).length === 0 && (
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
