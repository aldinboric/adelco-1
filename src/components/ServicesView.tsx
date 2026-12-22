import { Ban, CheckCircle2, GripVertical, ImagePlus, Pencil, Plus, Trash2, Wrench, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  chargeRangeLabel,
  parseCeilingQuantity,
  type ChargeInput,
} from '../../shared/charge.ts';
import {
  isServicePreview,
  SERVICE_PRICE_LABEL,
  SERVICE_TYPES,
  serviceAmountLabel,
  serviceAmountLines,
  servicePriceSuffix,
  serviceStatus,
  serviceStatusLabel,
  serviceTypeLabel,
  serviceUnitsForType,
  type ServiceStatus,
  type ServiceType,
} from '../../shared/service.ts';
import {
  UNIT_WORDS,
  unitCellLabel,
  unitChoiceLabel,
  type ServiceUnit,
} from '../../shared/unit.ts';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useReorderableList } from '../hooks/useReorderableList';
import type { Service } from '../types';
import { apiFetch } from '../utils/api';
import { centsToDollarsInput, dollarsInputToCents, getImageUrl } from '../utils/format';
import { ConfirmModal } from './ConfirmModal';
import { ExportPdfButton } from './ExportPdfButton';
import { ProductThumbnail } from './ProductThumbnail';
import { TableSkeleton } from './TableSkeleton';

interface ServicesViewProps {
  services: Service[];
  loading: boolean;
  canManage?: boolean;
  canReorder?: boolean;
  canExport?: boolean;
  /** The Service the server just returned, whole: the table takes it as-is, with no re-read. */
  onSaved: (service: Service) => void;
  /** A field written on one Service only — the availability switch answers with the bare row. */
  onPatched: (id: number, patch: Partial<Service>) => void;
  onRemoved: (id: number) => void;
  onOrderSaved: (ids: number[]) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

/** Says why a Preview cannot be offered, for the Status cell's tooltip. */
const PREVIEW_STATUS_HINT = 'Nothing to bill with yet - this service has no price and no charge';

/** What the panel says the chosen Service Type buys, in the seller's own terms. */
const TYPE_HELP: Record<ServiceType, string> = {
  inclusive:
    'All-inclusive: the amount already contains the workers and the products, so the job is charged by what it measures.',
  labor:
    "Labor: the amount contains a worker's time alone, so the service is charged by the Worker-hour and by nothing else.",
};

/**
 * One editable Charge row: the ceiling of a range in the Service's measure, and the amount that
 * covers the work up to it. The floor is never typed — it is the row above (ADR-0020).
 */
interface ChargeRowDraft {
  key: string;
  ceiling: string;
  amount: string;
}

function newChargeKey(): string {
  return `charge-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function newChargeRow(): ChargeRowDraft {
  return { key: newChargeKey(), ceiling: '', amount: '' };
}

/** A row nothing has been typed into: saving with only such rows means no Charge at all. */
function isEmptyChargeRow(row: ChargeRowDraft): boolean {
  return !row.ceiling.trim() && !row.amount.trim();
}

/**
 * What each row prints beneath it while the schedule is being typed. The seller types ceilings
 * alone, so the panel reads them back as the ranges they will be: `Up to 1000 sf`, then
 * `1000 – 1500 sf`. A row that cannot be a range yet says what it still needs — a ceiling, a
 * ceiling above zero, or one that rises above the row before it — and never shifts the floor
 * under the rows below, so nothing is drawn as a range it is not.
 */
function draftChargeNotes(rows: ChargeRowDraft[], unit: ServiceUnit): string[] {
  const { symbol } = UNIT_WORDS[unit];
  let floor = 0;
  return rows.map((row) => {
    const ceiling = parseCeilingQuantity(row.ceiling);
    if (ceiling === null) return 'State the ceiling of this range, such as 1000.';
    if (ceiling <= 0) return 'A ceiling is above zero, such as 1000.';
    if (ceiling <= floor) return `This ceiling must rise above ${floor} ${symbol}.`;
    const label = chargeRangeLabel({ floor_qty: floor, ceiling_qty: ceiling }, unit);
    floor = ceiling;
    return `Reads as ${label}.`;
  });
}

/**
 * The measure a Service opens on: the first its Type offers, so choosing a Type rewrites the
 * measure beside it rather than leaving the seller with a pairing that Type cannot price.
 */
function openingUnit(type: ServiceType): ServiceUnit {
  return serviceUnitsForType(type)[0];
}

export function ServicesView({
  services,
  loading,
  canManage = true,
  canReorder = false,
  canExport = true,
  onSaved,
  onPatched,
  onRemoved,
  onOrderSaved,
  onNotify,
}: ServicesViewProps) {
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [editingService, setEditingService] = useState<Service | null>(null);
  const [nameInput, setNameInput] = useState('');
  // The Type decides the measures, so it is chosen before the measure that follows it
  // (ADR-0019). A new Service opens All-inclusive, the commonest way work is sold.
  const [typeInput, setTypeInput] = useState<ServiceType>('inclusive');
  const [unitInput, setUnitInput] = useState<ServiceUnit>(openingUnit('inclusive'));
  const [priceInput, setPriceInput] = useState('');
  // The rows of a measure-charged Service's Charge Schedule, added and removed in place.
  const [chargeRows, setChargeRows] = useState<ChargeRowDraft[]>([newChargeRow()]);
  // The photo the row is recognized by: the file just chosen, what the row already holds, or
  // the choice to drop what it holds.
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [removeImage, setRemoveImage] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<Service | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Locally reordered list (optimistic drag & drop, synced from server props)
  const {
    ordered: orderedServices,
    dragId,
    setDragId,
    overId,
    setOverId,
    handleDrop,
  } = useReorderableList(
    services,
    '/api/services/reorder',
    'Service',
    canReorder,
    onOrderSaved,
    onNotify
  );

  const isModalOpen = addModalOpen || editingService !== null;
  const chargesInEach = unitInput === 'ea';
  const priceCents = dollarsInputToCents(priceInput);
  // A row the seller has typed into: a Schedule made of blank rows is no Schedule at all.
  const namedChargeRows = chargeRows.filter((row) => !isEmptyChargeRow(row));
  // What each row reads as while it is typed, so the schedule shows its ranges before a save.
  const chargeNotes = draftChargeNotes(chargeRows, unitInput);

  // A Service with nothing to bill with is a Preview, and saving one is explicit (ADR-0018):
  // a Price in Each, or at least one Charge on a measure.
  const willSaveAsPreview = chargesInEach ? priceCents === null : namedChargeRows.length === 0;

  const openAddModal = () => {
    setEditingService(null);
    setNameInput('');
    setTypeInput('inclusive');
    setUnitInput(openingUnit('inclusive'));
    setPriceInput('');
    setChargeRows([newChargeRow()]);
    clearPhoto();
    setFormError(null);
    setAddModalOpen(true);
  };

  const openEditModal = (service: Service) => {
    setAddModalOpen(false);
    setEditingService(service);
    setNameInput(service.name);
    setTypeInput(service.type);
    setUnitInput(service.unit);
    setPriceInput(service.price_cents === null ? '' : centsToDollarsInput(service.price_cents));
    // What was saved is what the panel shows when it is reopened, in the order it reads.
    setChargeRows(
      service.charges.length > 0
        ? service.charges.map((charge) => ({
            key: newChargeKey(),
            ceiling: String(charge.ceiling_qty),
            amount: centsToDollarsInput(charge.price_cents),
          }))
        : [newChargeRow()]
    );
    // The photo the row already holds shows until the seller chooses another one or drops it.
    clearPhoto();
    setImagePreviewUrl(getImageUrl(service.image_path));
    setFormError(null);
  };

  const closeModal = () => {
    setAddModalOpen(false);
    setEditingService(null);
    setNameInput('');
    setTypeInput('inclusive');
    setUnitInput(openingUnit('inclusive'));
    setPriceInput('');
    setChargeRows([newChargeRow()]);
    clearPhoto();
    setFormError(null);
  };

  useEscapeToClose(isModalOpen, closeModal);

  // A chosen photo is previewed from the browser's own copy of it, and that copy is released
  // when the panel moves on: the chosen file, the saved photo and the placeholder are three
  // states of one slot, so a new preview always drops the last one.
  useEffect(() => {
    return () => {
      if (imagePreviewUrl?.startsWith('blob:')) URL.revokeObjectURL(imagePreviewUrl);
    };
  }, [imagePreviewUrl]);

  /** The photo slot, empty: nothing chosen, nothing shown, nothing to remove. */
  const clearPhoto = () => {
    setImageFile(null);
    setImagePreviewUrl(null);
    setRemoveImage(false);
  };

  /** The seller's choice to drop the photo the row holds; it leaves with the save. */
  const dropPhoto = () => {
    setImageFile(null);
    setImagePreviewUrl(null);
    setRemoveImage(true);
  };

  const choosePhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    if (!file) return;
    if (imagePreviewUrl?.startsWith('blob:')) URL.revokeObjectURL(imagePreviewUrl);
    setImageFile(file);
    setRemoveImage(false);
    setImagePreviewUrl(URL.createObjectURL(file));
  };

  const addChargeRow = () => setChargeRows((prev) => [...prev, newChargeRow()]);
  const removeChargeRow = (key: string) =>
    setChargeRows((prev) => prev.filter((row) => row.key !== key));
  const updateChargeRow = (key: string, patch: Partial<ChargeRowDraft>) =>
    setChargeRows((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  /** Choosing a Type rewrites the measure beside it, rather than adding a second control. */
  const chooseType = (type: ServiceType) => {
    setTypeInput(type);
    setUnitInput(openingUnit(type));
    // A Price belongs to Each alone: a Service charged by a measure holds none (ADR-0020).
    if (openingUnit(type) !== 'ea') setPriceInput('');
  };

  /**
   * The schedule as the request carries it: the rows typed into, in the order they read. The
   * rules themselves are the server's — this only spares the seller a round trip for a figure
   * the form can already see is not a figure.
   */
  const readChargeRows = (): ChargeInput[] | null => {
    // Only rows after the last one typed into may be blank, so the number a row is refused with
    // is the number it shows and the number the server answers with.
    const lastNamed = chargeRows.reduce(
      (last, row, index) => (isEmptyChargeRow(row) ? last : index),
      -1
    );
    const charges: ChargeInput[] = [];
    for (let index = 0; index <= lastNamed; index += 1) {
      const row = chargeRows[index];
      if (isEmptyChargeRow(row)) {
        setFormError(
          `Charge #${index + 1} is empty: state its ceiling and amount, or remove the row.`
        );
        return null;
      }
      const ceiling = parseCeilingQuantity(row.ceiling);
      if (ceiling === null || ceiling <= 0) {
        setFormError(`Please give charge #${index + 1} a ceiling above zero, such as 1000.`);
        return null;
      }
      const cents = dollarsInputToCents(row.amount);
      if (cents === null) {
        setFormError(`Please give charge #${index + 1} an amount of zero or more, such as 150.00.`);
        return null;
      }
      charges.push({ ceiling_qty: ceiling, price_cents: cents });
    }
    return charges;
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const trimmedName = nameInput.trim();
    if (!trimmedName) {
      setFormError('Please enter a service name.');
      return;
    }
    if (chargesInEach && priceInput.trim() && priceCents === null) {
      setFormError('Please enter a price of zero or more, such as 60.00.');
      return;
    }

    const charges = chargesInEach ? [] : readChargeRows();
    if (charges === null) return;

    setSaving(true);
    try {
      const formData = new FormData();
      formData.append('name', trimmedName);
      formData.append('type', typeInput);
      formData.append('unit', unitInput);
      // The one Price an Each Service charges by travels in cents, as every amount does.
      if (chargesInEach && priceCents !== null) formData.append('price_cents', String(priceCents));
      // A Schedule travels whole on every save of a measure-charged Service, so a Charge the
      // seller removed is removed here too.
      if (!chargesInEach) formData.append('charges', JSON.stringify(charges));
      // A Preview is an explicit choice, never a save that happens to leave an amount blank.
      if (willSaveAsPreview) formData.append('saveAsPreview', 'true');
      // The photo travels whole on every save, and dropping it is said out loud, so a save that
      // omits both leaves the row's photo as it was.
      if (imageFile) formData.append('image', imageFile);
      if (removeImage) formData.append('remove_image', 'true');

      const endpoint = editingService ? `/api/services/${editingService.id}` : '/api/services';
      const method = editingService ? 'PUT' : 'POST';
      const res = await apiFetch(endpoint, { method, body: formData });
      const data = (await res.json()) as Service & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to save service.');

      // The saved row comes back whole, so the table takes it as-is and needs no re-read.
      onSaved(data);
      onNotify(
        'success',
        willSaveAsPreview
          ? `${trimmedName} saved as a Preview - add an amount to make it billable.`
          : editingService
            ? 'Service updated.'
            : 'Service added.'
      );
      closeModal();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save service.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleAvailability = async (service: Service) => {
    try {
      const next = service.is_available === 1 ? false : true;
      const res = await apiFetch(`/api/services/${service.id}/availability`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_available: next }),
      });
      if (!res.ok) throw new Error('Failed to update availability.');
      // Only the flag changed, so the row keeps what it already knows about its amounts.
      onPatched(service.id, { is_available: next ? 1 : 0 });
      // The row's word is its own: a Service with nothing to bill with reads as a Preview whether
      // it is offered or withheld, so the notice says what the badge beside it will say.
      const status = serviceStatus(service, next);
      onNotify(
        'success',
        status === 'preview'
          ? `${service.name} stays a Preview until it holds an amount.`
          : `${service.name} is now ${serviceStatusLabel(status)}.`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Availability update failed.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await apiFetch(`/api/services/${deleteTarget.id}`, { method: 'DELETE' });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to delete service.');
      onRemoved(deleteTarget.id);
      onNotify('success', `${deleteTarget.name} permanently deleted.`);
      setDeleteTarget(null);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setDeleting(false);
    }
  };

  const previewCount = services.filter(isServicePreview).length;
  const availableCount = services.filter(
    (service) => serviceStatus(service, service.is_available === 1) === 'available'
  ).length;

  const statusBadgeClass = (status: ServiceStatus): string =>
    status === 'preview'
      ? 'inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700'
      : status === 'unavailable'
        ? 'ui-badge-unavailable'
        : 'ui-badge-available';

  return (
    <div className="space-y-4">
      {/* Toolbar — the Products card's, counting work rather than goods */}
      <div className="ui-card flex flex-wrap items-center justify-between gap-4 px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-500">
          <span className="font-semibold text-slate-800">{services.length} total services</span>
          <span className="text-slate-300" aria-hidden="true">·</span>
          <span>{availableCount} available for new quotes</span>
          {previewCount > 0 && (
            <>
              <span className="text-slate-300" aria-hidden="true">·</span>
              <span className="rounded-full bg-amber-50 px-2 py-0.5 font-semibold text-amber-700 border border-amber-200">
                {previewCount} preview{previewCount === 1 ? '' : 's'}
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {canExport && (
            <ExportPdfButton
              baseUrl="/api/services/export"
              fallbackBaseName="adelco-services"
              onError={(msg) => onNotify('error', msg)}
            />
          )}
          {canManage && (
            <button type="button" onClick={openAddModal} className="ui-btn-green">
              <Plus className="h-3.5 w-3.5" />
              Add Service
            </button>
          )}
        </div>
      </div>

      {/* Table (ID, Service, Type, Unit, Rates, Status, Actions — Sizes and Colors stay off it) */}
      <div className="ui-card overflow-hidden">
        {loading ? (
          <TableSkeleton rows={4} cells={['h-4 w-8', 'h-10 w-10', 'h-4 w-56']} />
        ) : services.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-400">
              <Wrench className="h-5 w-5" />
            </div>
            <h3 className="text-sm font-semibold text-slate-900">No services yet</h3>
            <p className="mt-1 max-w-sm text-xs text-slate-500">
              Add the work you sell - a cleanup, a mowing, an install - and say what it is charged
              by.
            </p>
            {canManage && (
              <button type="button" onClick={openAddModal} className="ui-btn-primary mt-4">
                <Plus className="h-3.5 w-3.5" />
                Add First Service
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-max border-collapse text-left text-sm">
              <thead>
                <tr className="ui-table-head">
                  {canReorder && <th className="px-2 py-3 w-10" aria-label="Reorder" />}
                  <th className="px-4 py-3 w-16 text-left">#</th>
                  <th className="px-4 py-3 text-left">Service</th>
                  <th className="px-4 py-3 w-32 text-left">Type</th>
                  <th className="px-4 py-3 w-24 text-left">Unit</th>
                  <th className="px-4 py-3 w-56 text-left">Rates</th>
                  <th className="px-4 py-3 w-32 text-left">Status</th>
                  {canManage && <th className="px-4 py-3 w-52 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {orderedServices.map((service, idx) => {
                  const unavailable = service.is_available === 0;
                  const status = serviceStatus(service, service.is_available === 1);
                  const isDragging = dragId === service.id;
                  const isDropTarget =
                    overId === service.id && dragId !== null && dragId !== service.id;
                  return (
                    <tr
                      key={service.id}
                      draggable={canReorder}
                      onDragStart={() => canReorder && setDragId(service.id)}
                      onDragOver={(e) => {
                        if (!canReorder) return;
                        e.preventDefault();
                        setOverId(service.id);
                      }}
                      onDrop={(e) => {
                        if (!canReorder) return;
                        e.preventDefault();
                        handleDrop(service.id);
                      }}
                      onDragEnd={() => {
                        setDragId(null);
                        setOverId(null);
                      }}
                      className={`transition-colors ${
                        isDragging
                          ? 'opacity-40'
                          : isDropTarget
                            ? 'bg-[#eef4fc]'
                            : unavailable
                              ? 'bg-slate-50/80 text-slate-400'
                              : 'bg-white hover:bg-slate-50/70'
                      }`}
                    >
                      {canReorder && (
                        <td className="px-2 py-3 text-left">
                          <span
                            className="inline-flex cursor-grab text-slate-400 hover:text-slate-600 active:cursor-grabbing"
                            title="Drag to reorder"
                          >
                            <GripVertical className="h-4 w-4" />
                          </span>
                        </td>
                      )}
                      <td className="px-4 py-3 text-left font-mono text-xs tabular-nums text-slate-400">
                        {idx + 1}
                      </td>
                      <td className="px-4 py-3 text-left">
                        <div className="flex items-center gap-3">
                          <div className={`shrink-0 ${unavailable ? 'opacity-50' : ''}`}>
                            <ProductThumbnail imagePath={service.image_path} alt={service.name} />
                          </div>
                          <span
                            className={`font-medium ${
                              unavailable ? 'text-slate-400 line-through' : 'text-slate-900'
                            }`}
                          >
                            {service.name}
                          </span>
                        </div>
                      </td>
                      <td
                        className={`px-4 py-3 text-left text-xs ${
                          unavailable ? 'text-slate-400' : 'text-slate-600'
                        }`}
                      >
                        {serviceTypeLabel(service.type)}
                      </td>
                      {/* The measure stands in its own column as its symbol, the way the
                          Products table reads it, and spelled in full in the tooltip. */}
                      <td
                        className={`px-4 py-3 text-left text-xs ${
                          unavailable ? 'text-slate-400' : 'text-slate-600'
                        }`}
                        title={unitChoiceLabel(service.unit)}
                      >
                        {unitCellLabel(service.unit)}
                      </td>
                      {/* The amounts in the measure's symbol, so a Charge still reads as the
                          range it covers (ADR-0020): the one Price of an Each service, the
                          ranges of a Charge Schedule, or a Preview's honest absence. */}
                      <td
                        className={`px-4 py-3 text-left text-xs ${
                          unavailable ? 'text-slate-400' : 'text-slate-600'
                        }`}
                      >
                        <ul
                          className={`space-y-0.5 font-mono text-[11px] font-normal tabular-nums ${
                            unavailable ? 'text-slate-400' : 'text-slate-500'
                          }`}
                        >
                          {serviceAmountLines(service).map((line) => (
                            <li key={line}>{line}</li>
                          ))}
                        </ul>
                      </td>
                      <td className="px-4 py-3 text-left">
                        <span
                          className={statusBadgeClass(status)}
                          title={status === 'preview' ? PREVIEW_STATUS_HINT : undefined}
                        >
                          {serviceStatusLabel(status)}
                        </span>
                      </td>
                      {canManage && (
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(service)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap transition-colors"
                            >
                              <Pencil className="h-3 w-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleAvailability(service)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap transition-colors"
                              title={
                                service.is_available === 1
                                  ? 'Stop offering this service'
                                  : 'Offer this service again'
                              }
                            >
                              {service.is_available === 1 ? (
                                <>
                                  <Ban className="h-3 w-3 text-amber-600" />
                                  Disable
                                </>
                              ) : (
                                <>
                                  <CheckCircle2 className="h-3 w-3 text-[#2a6f3b]" />
                                  Enable
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(service)}
                              className="inline-flex cursor-pointer items-center rounded-lg border border-red-200/80 bg-white p-1.5 text-red-600 hover:bg-red-50 transition-colors"
                              title="Delete service"
                              aria-label={`Delete ${service.name}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Service panel — the product panel's shell, with work inside it */}
      {isModalOpen && (
        <div
          className="ui-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="service-modal-title"
        >
          <div className="flex min-h-full items-center justify-center p-4">
            <div className="ui-modal-panel flex max-h-[85vh] max-w-lg flex-col overflow-hidden">
              <div className="ui-modal-header shrink-0">
                <h3 id="service-modal-title" className="text-base font-semibold text-slate-900">
                  {editingService
                    ? `Edit Service #${
                        orderedServices.findIndex((s) => s.id === editingService.id) + 1
                      }`
                    : 'Add Service'}
                </h3>
                <button type="button" onClick={closeModal} className="ui-icon-btn" aria-label="Close">
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleSave} className="flex min-h-0 flex-1 flex-col">
                <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
                  {formError && (
                    <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                      {formError}
                    </div>
                  )}

                  {willSaveAsPreview && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
                      <span className="font-semibold">
                        Saving with nothing to bill with creates a Preview.
                      </span>{' '}
                      A Preview stays visibly incomplete and is not offered for new quotes until
                      it holds an amount.
                    </div>
                  )}

                  <div>
                    <label className="ui-label" htmlFor="service-name">
                      Service Name
                    </label>
                    <input
                      id="service-name"
                      type="text"
                      maxLength={120}
                      value={nameInput}
                      onChange={(e) => setNameInput(e.target.value)}
                      placeholder="e.g. Garden Cleanup"
                      className="ui-input"
                      autoFocus
                      required
                    />
                  </div>

                  {/* The Type says what the amount already contains, and so which measures the
                      Service may charge by (ADR-0019). */}
                  <div>
                    <label className="ui-label" htmlFor="service-type">
                      Service Type
                    </label>
                    <select
                      id="service-type"
                      value={typeInput}
                      onChange={(e) => chooseType(e.target.value as ServiceType)}
                      title="What this service's amount already contains"
                      className="ui-input"
                    >
                      {SERVICE_TYPES.map((type) => (
                        <option key={type} value={type}>
                          {serviceTypeLabel(type)}
                        </option>
                      ))}
                    </select>
                    <p className="mt-1.5 text-[11px] text-slate-500">{TYPE_HELP[typeInput]}</p>
                  </div>

                  {/* The measures on offer are the Type's, so the seller never pairs them. */}
                  <div>
                    <label className="ui-label" htmlFor="service-unit">
                      Charged By
                    </label>
                    <select
                      id="service-unit"
                      value={unitInput}
                      onChange={(e) => {
                        const next = e.target.value as ServiceUnit;
                        setUnitInput(next);
                        if (next !== 'ea') setPriceInput('');
                      }}
                      title="The measure this service is charged by"
                      className="ui-input"
                    >
                      {serviceUnitsForType(typeInput).map((unit) => (
                        <option key={unit} value={unit}>
                          {unitChoiceLabel(unit)}
                        </option>
                      ))}
                    </select>
                  </div>

                  {chargesInEach ? (
                    <div>
                      <label className="ui-label" htmlFor="service-price">
                        {SERVICE_PRICE_LABEL}
                      </label>
                      <div className="relative">
                        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-xs text-slate-400">
                          $
                        </span>
                        <input
                          id="service-price"
                          type="number"
                          step="0.01"
                          min="0"
                          value={priceInput}
                          onChange={(e) => setPriceInput(e.target.value)}
                          placeholder="0.00"
                          className="ui-input pl-6 pr-10 text-right font-mono tabular-nums"
                        />
                        {/* The measure the amount is per, written where it is charged. */}
                        <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 font-mono text-[10px] text-slate-400">
                          {servicePriceSuffix(unitInput)}
                        </span>
                      </div>
                      <p className="mt-1.5 text-[11px] text-slate-500">
                        {priceCents === null
                          ? 'Each works as a whole number of visits - leave the price empty only for a Preview.'
                          : `Reads as ${serviceAmountLabel({
                              unit: unitInput,
                              price_cents: priceCents,
                              charges: [],
                            })}.`}
                      </p>
                    </div>
                  ) : (
                    <div>
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <label className="block text-xs font-semibold text-slate-700">
                          Charge Schedule
                        </label>
                        <button
                          type="button"
                          onClick={addChargeRow}
                          className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[#084091] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#084091] hover:bg-[#084091] hover:text-white transition-colors"
                        >
                          <Plus className="h-3 w-3" />
                          Add charge
                        </button>
                      </div>

                      <div className="space-y-2">
                        {chargeRows.map((row, idx) => {
                          const note = chargeNotes[idx];
                          return (
                            <div
                              key={row.key}
                              className="rounded-xl border border-slate-200/90 bg-slate-50/80 p-2.5"
                            >
                              <div className="flex items-center gap-1.5">
                                <span className="w-4 shrink-0 text-center font-mono text-[11px] text-slate-400">
                                  {idx + 1}
                                </span>
                                {/* Only the ceiling is typed: the floor is the row above, and
                                    zero for the first (ADR-0020). */}
                                <div className="relative w-28 shrink-0">
                                  <input
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    value={row.ceiling}
                                    onChange={(e) =>
                                      updateChargeRow(row.key, { ceiling: e.target.value })
                                    }
                                    placeholder="1000"
                                    title={`The ceiling of charge #${idx + 1}`}
                                    aria-label={`Charge #${idx + 1} ceiling`}
                                    className="w-full rounded-lg border border-slate-300/90 bg-white py-1.5 pl-2.5 pr-8 text-right font-mono text-xs tabular-nums text-slate-900 placeholder:text-slate-400 focus:border-[#084091] focus:outline-none"
                                  />
                                  <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 font-mono text-[10px] text-slate-400">
                                    {UNIT_WORDS[unitInput].symbol}
                                  </span>
                                </div>
                                <div className="relative w-32 shrink-0">
                                  <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 font-mono text-xs text-slate-400">
                                    $
                                  </span>
                                  <input
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    value={row.amount}
                                    onChange={(e) =>
                                      updateChargeRow(row.key, { amount: e.target.value })
                                    }
                                    placeholder="0.00"
                                    title={`The amount this range comes to`}
                                    aria-label={`Charge #${idx + 1} amount`}
                                    className="w-full rounded-lg border border-slate-300/90 bg-white py-1.5 pl-5 pr-2 text-right font-mono text-xs tabular-nums text-slate-900 placeholder:text-slate-400 focus:border-[#084091] focus:outline-none"
                                  />
                                </div>
                                <button
                                  type="button"
                                  onClick={() => removeChargeRow(row.key)}
                                  className="shrink-0 rounded-lg p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                                  title="Remove charge"
                                  aria-label={`Remove charge #${idx + 1}`}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                              <p className="mt-1.5 pl-5 text-[11px] text-slate-500">{note}</p>
                            </div>
                          );
                        })}
                      </div>

                      <p className="mt-1.5 text-[11px] text-slate-500">
                        The first charge runs from zero, so it is the service minimum; each
                        following one picks up where the last ended. The last is a ceiling: work
                        beyond it has no amount.
                        {typeInput === 'labor' &&
                          ' Each amount is per worker, since a Worker-hour is one worker for one hour.'}{' '}
                        With no charge at all the service is saved as a Preview, and the badge
                        keeps saying so until it holds one.
                      </p>
                    </div>
                  )}

                  {/* The photo the row is recognized by, in the frame the products card uses:
                      the chosen file, the saved one, or the same placeholder when there is none.
                      The file input is named by the "Choose Image" label that wraps it. */}
                  <div>
                    <span className="ui-label">Service Thumbnail Image</span>
                    <div className="flex items-center gap-4 rounded-xl border border-slate-200/80 bg-slate-50/80 p-3.5">
                      {imagePreviewUrl && !removeImage ? (
                        <img
                          src={imagePreviewUrl}
                          alt="Service preview"
                          className="h-14 w-14 shrink-0 rounded-lg border border-slate-200 bg-white object-contain p-1"
                        />
                      ) : (
                        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg border border-dashed border-slate-300 bg-white text-slate-400">
                          <ImagePlus className="h-5 w-5" />
                        </div>
                      )}

                      <div className="min-w-0 flex-1 space-y-1.5">
                        <label className="ui-btn-secondary py-1.5">
                          <ImagePlus className="h-3.5 w-3.5 text-[#084091]" />
                          Choose Image
                          <input
                            type="file"
                            accept="image/*"
                            onChange={choosePhoto}
                            className="sr-only"
                          />
                        </label>
                        <p className="text-[11px] text-slate-500">
                          A PNG, JPEG, WebP or GIF up to 10 MB. Automatically resized to a
                          compact 128×128 thumbnail for tables & PDFs.
                        </p>
                        {imagePreviewUrl && !removeImage && (
                          <button
                            type="button"
                            onClick={dropPhoto}
                            className="text-[11px] font-medium text-red-600 hover:underline"
                          >
                            Remove image
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="ui-modal-footer shrink-0">
                  <button type="button" onClick={closeModal} disabled={saving} className="ui-btn-secondary">
                    Cancel
                  </button>
                  <button type="submit" disabled={saving} className="ui-btn-primary">
                    {saving
                      ? 'Saving...'
                      : willSaveAsPreview
                        ? 'Save as Preview'
                        : editingService
                          ? 'Save Changes'
                          : 'Add Service'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={deleteTarget !== null}
        title="Delete Service?"
        message={`Are you sure you want to permanently delete "${
          deleteTarget?.name ?? ''
        }"? A service declares nothing and nothing declares it, so no other row changes.`}
        confirmLabel="Delete Permanently"
        tone="danger"
        busy={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
