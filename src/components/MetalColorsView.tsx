import {
  Ban,
  CheckCircle2,
  GripVertical,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { colorStatusLabel, colorUsageLabel } from '../../shared/productColor.ts';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useReorderableList } from '../hooks/useReorderableList';
import type { MetalColor } from '../types';
import { apiFetch } from '../utils/api';
import { normalizeHexPreview } from '../utils/format';
import { ConfirmModal } from './ConfirmModal';
import { ExportPdfButton } from './ExportPdfButton';
import { TableSkeleton } from './TableSkeleton';

/**
 * The gutter every column keeps on both sides — the reorder handle and the Actions buttons
 * included. One value for the whole table, so the columns read as one rhythm of gaps instead
 * of a run of different ones.
 */
const CELL_PAD = 'px-4 py-3';

/**
 * How the table divides its width: every column states a share of it, so the room the table
 * has over its content is spread across all of them at once.
 *
 * The shares are drawn from what each column holds — the swatch and a name take the largest, a
 * HEX code and a badge the smallest. Leaving any one column without a width instead hands it
 * the whole remainder, and the table then carries a single wide gap right beside that column,
 * wherever it happens to sit: before HEX when the Color column absorbs it, before the Actions
 * buttons when that column does.
 */
const COLUMN_WIDTH = {
  reorder: 'w-[7%]',
  number: 'w-[7%]',
  color: 'w-[24%]',
  hex: 'w-[10%]',
  usage: 'w-[16%]',
  status: 'w-[15%]',
  actions: 'w-[21%]',
} as const;

interface MetalColorsViewProps {
  colors: MetalColor[];
  loading: boolean;
  canManage?: boolean;
  canReorder?: boolean;
  canExport?: boolean;
  /** The Color the server just returned, whole: the table takes it as-is, with no re-read. */
  onSaved: (color: MetalColor) => void;
  /**
   * A field written on one Color only — the availability switch answers with the bare row, and
   * a Color's Usage is counted as the catalog is read rather than stored, so the row keeps the
   * figure it is already showing.
   */
  onPatched: (id: number, patch: Partial<MetalColor>) => void;
  onRemoved: (id: number) => void;
  onOrderSaved: (ids: number[]) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export function MetalColorsView({
  colors,
  loading,
  canManage = true,
  canReorder = false,
  canExport = true,
  onSaved,
  onPatched,
  onRemoved,
  onOrderSaved,
  onNotify,
}: MetalColorsViewProps) {
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [editingColor, setEditingColor] = useState<MetalColor | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [hexInput, setHexInput] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<MetalColor | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Locally reordered list (optimistic drag & drop, synced from server props)
  const {
    ordered: orderedColors,
    dragId,
    setDragId,
    overId,
    setOverId,
    handleDrop,
  } = useReorderableList(colors, '/api/colors/reorder', 'Color', canReorder, onOrderSaved, onNotify);

  const isModalOpen = addModalOpen || editingColor !== null;

  const openAddModal = () => {
    setEditingColor(null);
    setNameInput('');
    setHexInput('');
    setFormError(null);
    setAddModalOpen(true);
  };

  const openEditModal = (color: MetalColor) => {
    setAddModalOpen(false);
    setEditingColor(color);
    setNameInput(color.name);
    setHexInput(color.hex_code);
    setFormError(null);
  };

  const closeModal = () => {
    setAddModalOpen(false);
    setEditingColor(null);
    setFormError(null);
  };

  useEscapeToClose(isModalOpen, closeModal);

  const previewHex = normalizeHexPreview(hexInput);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const trimmedName = nameInput.trim();
    const validHex = normalizeHexPreview(hexInput);

    if (!trimmedName) {
      setFormError('Please enter a color name.');
      return;
    }
    if (!validHex) {
      setFormError('Please enter a valid 6-digit HEX code (e.g. #084091).');
      return;
    }

    setSaving(true);
    try {
      const endpoint = editingColor ? `/api/colors/${editingColor.id}` : '/api/colors';
      const method = editingColor ? 'PUT' : 'POST';
      const res = await apiFetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        // A Color is a name and a HEX code, nothing else: no price to send (ADR-0007).
        body: JSON.stringify({ name: trimmedName, hex_code: validHex }),
      });
      const data = (await res.json()) as MetalColor & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save color.');
      }
      // A Color is a name and a HEX code and nothing else (ADR-0007), so the row the server
      // sends back is the whole truth: it lands in the table without re-reading the list.
      onSaved(data);
      onNotify('success', editingColor ? 'Color updated.' : 'Color added.');
      closeModal();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save color.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleAvailability = async (color: MetalColor) => {
    try {
      const next = color.is_available === 1 ? false : true;
      const res = await apiFetch(`/api/colors/${color.id}/availability`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_available: next }),
      });
      if (!res.ok) {
        // A refusal carries a reason of its own, and nothing about the Color: read only that.
        const refusal = (await res.json()) as { error?: string };
        throw new Error(refusal.error || 'Failed to update availability.');
      }
      // Only the flag changed, so the row keeps the Usage count it is showing: a Color's
      // product_count is counted as the catalog is read, and this answer never carries it.
      onPatched(color.id, { is_available: next ? 1 : 0 });
      onNotify(
        'success',
        next ? `${color.name} is now ${colorStatusLabel(true)}.` : `${color.name} marked ${colorStatusLabel(false)}.`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Availability update failed.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await apiFetch(`/api/colors/${deleteTarget.id}`, { method: 'DELETE' });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to delete color.');
      onRemoved(deleteTarget.id);
      onNotify('success', `${deleteTarget.name} permanently deleted.`);
      setDeleteTarget(null);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setDeleting(false);
    }
  };

  const availableCount = colors.filter((c) => c.is_available === 1).length;

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="ui-card flex flex-wrap items-center justify-between gap-4 px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-500">
          <span className="font-semibold text-slate-800">{colors.length} total colors</span>
          <span className="text-slate-300" aria-hidden="true">·</span>
          <span>{availableCount} available for new quotes</span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {canExport && (
            <ExportPdfButton
              baseUrl="/api/colors/export"
              fallbackBaseName="adelco-colors"
              onError={(msg) => onNotify('error', msg)}
            />
          )}
          {canManage && (
            <button type="button" onClick={openAddModal} className="ui-btn-green">
              <Plus className="h-3.5 w-3.5" />
              Add Color
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="ui-card overflow-hidden">
        {loading ? (
          <TableSkeleton rows={4} rowHeightClass="h-11" cells={['h-4 w-8', 'h-6 w-10', 'h-4 w-48']} />
        ) : colors.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-400">
              <Plus className="h-5 w-5" />
            </div>
            <h3 className="text-sm font-semibold text-slate-900">No colors yet</h3>
            <p className="mt-1 max-w-sm text-xs text-slate-500">
              Add colors with a name and a HEX code to make them selectable on customer quotes.
            </p>
            {canManage && (
              <button type="button" onClick={openAddModal} className="ui-btn-primary mt-4">
                <Plus className="h-3.5 w-3.5" />
                Add First Color
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-max border-collapse text-left text-sm">
              <thead>
                <tr className="ui-table-head">
                  {canReorder && <th className={`${CELL_PAD} ${COLUMN_WIDTH.reorder}`} aria-label="Reorder" />}
                  <th className={`${CELL_PAD} ${COLUMN_WIDTH.number} text-left`}>#</th>
                  <th className={`${CELL_PAD} ${COLUMN_WIDTH.color} whitespace-nowrap text-left`}>Color</th>
                  <th className={`${CELL_PAD} ${COLUMN_WIDTH.hex} text-left`}>HEX</th>
                  <th className={`${CELL_PAD} ${COLUMN_WIDTH.usage} text-left`}>Usage</th>
                  <th className={`${CELL_PAD} ${COLUMN_WIDTH.status} text-left`}>Status</th>
                  {canManage && <th className={`${CELL_PAD} ${COLUMN_WIDTH.actions} text-right`}>Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {orderedColors.map((color, idx) => {
                  const unavailable = color.is_available === 0;
                  const isDragging = dragId === color.id;
                  const isDropTarget = overId === color.id && dragId !== null && dragId !== color.id;
                  return (
                    <tr
                      key={color.id}
                      draggable={canReorder}
                      onDragStart={() => canReorder && setDragId(color.id)}
                      onDragOver={(e) => {
                        if (!canReorder) return;
                        e.preventDefault();
                        setOverId(color.id);
                      }}
                      onDrop={(e) => {
                        if (!canReorder) return;
                        e.preventDefault();
                        handleDrop(color.id);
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
                        <td className={`${CELL_PAD} text-left`}>
                          <span
                            className="inline-flex cursor-grab text-slate-400 hover:text-slate-600 active:cursor-grabbing"
                            title="Drag to reorder"
                          >
                            <GripVertical className="h-4 w-4" />
                          </span>
                        </td>
                      )}
                      <td className={`${CELL_PAD} text-left font-mono text-xs tabular-nums text-slate-400`}>
                        {idx + 1}
                      </td>
                      <td className={`${CELL_PAD} whitespace-nowrap text-left`}>
                        <div className="flex items-center gap-3">
                          <div
                            className={`h-6 w-10 shrink-0 rounded-md border border-slate-200/90 shadow-2xs ${
                              unavailable ? 'opacity-50' : ''
                            }`}
                            style={{ backgroundColor: color.hex_code }}
                            title={color.hex_code}
                          />
                          <span
                            className={`font-medium ${
                              unavailable ? 'text-slate-400 line-through' : 'text-slate-900'
                            }`}
                          >
                            {color.name}
                          </span>
                        </div>
                      </td>
                      <td className={`${CELL_PAD} text-left font-mono text-xs tabular-nums text-slate-500`}>
                        {color.hex_code}
                      </td>
                      <td className={`${CELL_PAD} whitespace-nowrap text-left text-xs text-slate-500`}>
                        {colorUsageLabel(color.product_count)}
                      </td>
                      <td className={`${CELL_PAD} text-left`}>
                        {unavailable ? (
                          <span className="ui-badge-unavailable">
                            {colorStatusLabel(false)}
                          </span>
                        ) : (
                          <span className="ui-badge-available">{colorStatusLabel(true)}</span>
                        )}
                      </td>
                      {canManage && (
                        <td className={`${CELL_PAD} text-right`}>
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(color)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap transition-colors"
                            >
                              <Pencil className="h-3 w-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleAvailability(color)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap transition-colors"
                            >
                              {unavailable ? (
                                <>
                                  <CheckCircle2 className="h-3 w-3 text-[#2a6f3b]" />
                                  Enable
                                </>
                              ) : (
                                <>
                                  <Ban className="h-3 w-3 text-amber-600" />
                                  Disable
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(color)}
                              className="inline-flex cursor-pointer items-center rounded-lg border border-red-200/80 bg-white p-1.5 text-red-600 hover:bg-red-50 transition-colors"
                              title="Delete color"
                              aria-label={`Delete ${color.name}`}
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

      {/* Add / Edit Modal */}
      {isModalOpen && (
        <div
          className="ui-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="color-modal-title"
        >
          <div className="flex min-h-full items-center justify-center p-4">
            <div className="ui-modal-panel max-w-md">
              <div className="ui-modal-header">
                <h3 id="color-modal-title" className="text-base font-semibold text-slate-900">
                  {editingColor
                    ? `Edit Color #${orderedColors.findIndex((c) => c.id === editingColor.id) + 1}`
                    : 'Add Color'}
                </h3>
                <button type="button" onClick={closeModal} className="ui-icon-btn" aria-label="Close">
                  <X className="h-4 w-4" />
                </button>
              </div>

              <form onSubmit={handleSave} className="space-y-4 px-6 py-5">
                {formError && (
                  <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                    {formError}
                  </div>
                )}

                {/* Live Color Swatch Preview (starts neutral gray until valid HEX entered) */}
                <div className="flex items-center gap-4 rounded-xl border border-slate-200/80 bg-slate-50/80 p-3.5">
                  <div
                    className="h-12 w-16 shrink-0 rounded-lg border border-slate-300/80 shadow-2xs transition-colors"
                    style={{ backgroundColor: previewHex ?? '#D4D4D8' }}
                  />
                  <div className="min-w-0 text-xs">
                    <div className="font-semibold text-slate-800">
                      {previewHex ? `Preview: ${previewHex}` : 'Neutral Preview'}
                    </div>
                    <div className="mt-0.5 text-slate-500">
                      {previewHex
                        ? 'Swatch updated from HEX code.'
                        : 'Enter a 6-digit HEX code (e.g. #084091) to display the exact color.'}
                    </div>
                  </div>
                </div>

                <div>
                  <label className="ui-label" htmlFor="color-name">Color Name</label>
                  <input
                    id="color-name"
                    type="text"
                    maxLength={120}
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    placeholder="e.g. AdelCo Cobalt Blue"
                    className="ui-input"
                    required
                  />
                </div>

                <div>
                  <label className="ui-label" htmlFor="color-hex">HEX Code</label>
                  <div className="flex items-center gap-2">
                    <input
                      id="color-hex"
                      type="text"
                      value={hexInput}
                      onChange={(e) => setHexInput(e.target.value)}
                      placeholder="#084091"
                      maxLength={7}
                      className="ui-input font-mono uppercase"
                      required
                    />
                    <input
                      type="color"
                      value={previewHex ?? '#D4D4D8'}
                      onChange={(e) => setHexInput(e.target.value.toUpperCase())}
                      className="h-10 w-10 shrink-0 cursor-pointer rounded-lg border border-slate-300/90 bg-white p-0.5"
                      title="Pick color"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 pt-4">
                  <button
                    type="button"
                    onClick={closeModal}
                    disabled={saving}
                    className="ui-btn-secondary"
                  >
                    Cancel
                  </button>
                  <button type="submit" disabled={saving} className="ui-btn-primary">
                    {saving ? 'Saving...' : editingColor ? 'Save Changes' : 'Add Color'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={deleteTarget !== null}
        title="Delete Color?"
        message={`Are you sure you want to permanently delete "${deleteTarget?.name ?? ''}"? Past issued quotes will keep their saved snapshot copy, and any copied draft referencing this color will prompt you to pick a replacement.`}
        confirmLabel="Delete Permanently"
        tone="danger"
        busy={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
