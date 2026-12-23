import {
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GripVertical,
  ImagePlus,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { isPreview, isQuotableProduct, productStatus, productStatusLabel } from '../../shared/preview.ts';
import { generalPriceAfterSizeRemoval, materialTypePriceCents } from '../../shared/size.ts';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { useReorderableList } from '../hooks/useReorderableList';
import { productColorsLabel } from '../../shared/productColor.ts';
import type { MetalColor, MetalProduct, SizeFormInput } from '../types';
import { apiFetch } from '../utils/api';
import { componentCountLabel, selectableComponents } from '../utils/components';
import {
  centsToDollarsInput,
  dollarsInputToCents,
  formatCAD,
  getImageUrl,
} from '../utils/format';
import { sizesColumnLines, sizeCountLabel } from '../../shared/sizeCounts.ts';
import { validateSize, type SizePayload } from '../../shared/sizeValidation.ts';
import {
  DEFAULT_LINE_UNIT,
  parseProductUnit,
  priceWording,
  priceWords,
  PRODUCT_UNIT_CHOICES,
  productUnit,
  type ProductUnit,
  unitCellLabel,
  unitChoiceLabel,
  unitChoiceValue,
} from '../../shared/unit.ts';
import { ConfirmModal } from './ConfirmModal';
import { ExportPdfButton } from './ExportPdfButton';
import { ProductThumbnail } from './ProductThumbnail';
import { TableSkeleton } from './TableSkeleton';

interface MetalProductsViewProps {
  products: MetalProduct[];
  /** The catalog's Colors, offered per Product in the editor and counted in the table. */
  colors: MetalColor[];
  loading: boolean;
  canManage?: boolean;
  canReorder?: boolean;
  canExport?: boolean;
  /** The Product the server just returned, whole: the table takes it as-is, with no re-read. */
  onSaved: (product: MetalProduct) => void;
  /** A field written on one Product only — the server answers an availability change with the
   * bare row, so the table keeps what it already knows about the Product's Sizes. */
  onPatched: (id: number, patch: Partial<MetalProduct>) => void;
  onRemoved: (id: number) => void;
  onOrderSaved: (ids: number[]) => void;
  /** Re-reads the catalog behind the table: no skeleton, nothing to wait for. */
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

// One editable Size row inside a Material Type in the Add/Edit Product modal.
interface SizeRowDraft extends SizeFormInput {
  key: string;
}

// One editable Material Type row. Its own price is only editable while it has no
// Sizes; with Sizes it mirrors the first one, so removing every Size stays usable.
interface MaterialRowDraft {
  key: string;
  name: string;
  price: string;
  sizes: SizeRowDraft[];
  expanded: boolean;
}

/** Says why a Preview cannot be quoted, for the Status cell's tooltip. */
const PREVIEW_STATUS_HINT = 'No material types yet - this product cannot be quoted';

function newSizeRow(pricePrefill = ''): SizeRowDraft {
  return {
    key: `size-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    price: pricePrefill,
    width: '',
    gauge: '',
    length: '',
  };
}

function newMaterialRow(pricePrefill = '', sizes: SizeRowDraft[] = []): MaterialRowDraft {
  return {
    key: `mat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: '',
    price: pricePrefill,
    sizes,
    expanded: true,
  };
}

function isBlankSizeRow(size: SizeRowDraft): boolean {
  return !size.price.trim() && !size.width.trim() && !size.gauge.trim() && !size.length.trim();
}

/** A row nothing has been typed into: saving with only such rows means no Material Types. */
function isEmptyMaterialRow(row: MaterialRowDraft): boolean {
  return !row.name.trim() && !row.price.trim() && row.sizes.every(isBlankSizeRow);
}

/**
 * ADR-0001 in the draft: while a Material Type has Sizes, its general Price field mirrors
 * the first Size's — via the one shared rule — so it doubles as the fallback Price for
 * when every Size is removed.
 */
function mirrorTypePrice(currentPrice: string, sizes: SizeRowDraft[]): string {
  const cents = materialTypePriceCents(
    sizes.map((s) => ({ price_per_lf_cents: dollarsInputToCents(s.price) })),
    dollarsInputToCents(currentPrice)
  );
  return cents === null ? currentPrice : centsToDollarsInput(cents);
}

/** Runs the one shared Size rule (shared/sizeValidation) so the editor refuses bad input
 * with the same wording as the server. */
function validateSizes(
  materialName: string,
  rows: SizeRowDraft[],
  unit: ProductUnit
): { ok: true; sizes: SizePayload[] } | { ok: false; error: string } {
  const sizes: SizePayload[] = [];
  const seenLabels = new Set<string>();
  for (const [index, row] of rows.entries()) {
    const result = validateSize({
      materialName,
      unit,
      sizeNumber: index + 1,
      priceCents: dollarsInputToCents(row.price),
      dimensions: { gauge: row.gauge, width_in: row.width, length_ft: row.length },
      seenLabels,
    });
    if (!result.ok) return result;
    sizes.push(result.size);
  }
  return { ok: true, sizes };
}

/** Sizes cell: one line per Material Type, e.g. "Aluminum · 5 sizes" / "Wood · No sizes". */
function SizesCell({ product }: { product: MetalProduct }) {
  // A tall Product would otherwise stretch the row, so the cell scrolls past a few lines.
  return (
    <span className="block max-h-24 space-y-0.5 overflow-y-auto">
      {sizesColumnLines(product.materials).map((line) => (
        <span key={line} className="block">
          {line}
        </span>
      ))}
    </span>
  );
}

export function MetalProductsView({
  products,
  colors,
  loading,
  canManage = true,
  canReorder = false,
  canExport = true,
  onSaved,
  onPatched,
  onRemoved,
  onOrderSaved,
  onRefresh,
  onNotify,
}: MetalProductsViewProps) {
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<MetalProduct | null>(null);
  const [nameInput, setNameInput] = useState('');
  // How the Product is sold, asked directly under its name (ADR-0011). A Product recorded
  // before it could say was sold by the foot, which is what the form opens on; the choice that
  // is no Unit at all is Fixed Price.
  const [unitInput, setUnitInput] = useState<ProductUnit>(DEFAULT_LINE_UNIT);
  const [materialRows, setMaterialRows] = useState<MaterialRowDraft[]>([]);
  // The two facts a Product's Components need: whether this one may be included elsewhere, and
  // which Products it includes. Both are saved whole, so removing one is a save like any other.
  const [isComponent, setIsComponent] = useState(false);
  const [componentIds, setComponentIds] = useState<number[]>([]);
  // The Colors this Product offers: either the whole catalog, or the ones ticked below.
  const [allColors, setAllColors] = useState(true);
  const [colorIds, setColorIds] = useState<number[]>([]);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [removeImage, setRemoveImage] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<MetalProduct | null>(null);
  const [deleting, setDeleting] = useState(false);

  // The Product whose flag-clear would withdraw it from other declarations, awaiting confirmation.
  const [flagClear, setFlagClear] = useState<MetalProduct | null>(null);

  // The Material Type whose removal would demote the Product, awaiting confirmation.
  const [materialRemoval, setMaterialRemoval] = useState<MaterialRowDraft | null>(null);

  // Locally reordered list (optimistic drag & drop, synced from server props)
  const {
    ordered: orderedProducts,
    dragId,
    setDragId,
    overId,
    setOverId,
    handleDrop,
  } = useReorderableList(products, '/api/products/reorder', 'Product', canReorder, onOrderSaved, onNotify);

  const isModalOpen = addModalOpen || editingProduct !== null;
  // What a Price is called for the Unit chosen: "Price per lf", or simply "Price" when the
  // Product is Fixed Price and its figure is charged once.
  const moneyWords = priceWords(unitInput);
  // What the field writes after a figure: the Unit it is per, or the word that says it is per
  // nothing at all — a flat amount with the suffix slot left empty would read as an oversight.
  const suffixText = unitInput === null ? moneyWords.label : moneyWords.suffix;
  const pricePadding = unitInput === null ? 'pr-12' : 'pr-8';

  // Nothing named: the save creates a Preview, which is an explicit action, never a silent save.
  const willSaveAsPreview = materialRows.every(isEmptyMaterialRow);

  // The Product as stored is quotable today, so removing its last Material Type demotes it.
  const savedHasMaterialTypes = Boolean(
    editingProduct &&
      (editingProduct.materials.length > 0 || (editingProduct.material_type ?? '').trim())
  );

  useEffect(() => {
    return () => {
      if (imagePreviewUrl && imagePreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(imagePreviewUrl);
      }
    };
  }, [imagePreviewUrl]);

  const openAddModal = () => {
    setEditingProduct(null);
    setNameInput('');
    setUnitInput(DEFAULT_LINE_UNIT);
    setMaterialRows([newMaterialRow()]);
    setIsComponent(false);
    setComponentIds([]);
    // A new Product starts offering every Color, as the catalog always did; narrowing it is
    // a choice the seller makes deliberately.
    setAllColors(true);
    setColorIds([]);
    setImageFile(null);
    setImagePreviewUrl(null);
    setRemoveImage(false);
    setFormError(null);
    setAddModalOpen(true);
  };

  const openEditModal = (product: MetalProduct) => {
    setAddModalOpen(false);
    setEditingProduct(product);
    setNameInput(product.name);
    setUnitInput(productUnit(product));
    const productPrice = centsToDollarsInput(product.price_per_lf_cents);
    const mats = product.materials ?? [];
    const rows: MaterialRowDraft[] =
      mats.length > 0
        ? mats.map((m) => ({
            key: `mat-${m.id}`,
            name: m.name,
            price: centsToDollarsInput(m.price_per_lf_cents),
            sizes: (m.sizes ?? []).map((s) => ({
              key: `size-${s.id}`,
              price: centsToDollarsInput(s.price_per_lf_cents),
              width: s.width_in != null ? String(s.width_in) : '',
              gauge: s.gauge ?? '',
              length: s.length_ft != null ? String(s.length_ft) : '',
            })),
            expanded: false,
          }))
        : (product.material_type ?? '')
            .split(',')
            .map((m) => m.trim())
            .filter(Boolean)
            .map((name, i) => ({
              key: `legacy-${i}`,
              name,
              price: productPrice,
              sizes: [],
              expanded: false,
            }));
    setMaterialRows(rows.length > 0 ? rows : [newMaterialRow()]);
    setIsComponent(product.is_component === 1);
    setComponentIds([...(product.component_ids ?? [])]);
    setAllColors(product.all_colors === 1);
    setColorIds([...(product.color_ids ?? [])]);
    setImageFile(null);
    setImagePreviewUrl(getImageUrl(product.image_path));
    setRemoveImage(false);
    setFormError(null);
  };

  const closeModal = () => {
    setAddModalOpen(false);
    setEditingProduct(null);
    setNameInput('');
    setUnitInput(DEFAULT_LINE_UNIT);
    setMaterialRows([]);
    setIsComponent(false);
    setComponentIds([]);
    setAllColors(true);
    setColorIds([]);
    setMaterialRemoval(null);
    setFlagClear(null);
    setImageFile(null);
    setImagePreviewUrl(null);
    setRemoveImage(false);
    setFormError(null);
  };

  useEscapeToClose(isModalOpen, closeModal);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    if (!file) return;
    if (imagePreviewUrl && imagePreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(imagePreviewUrl);
    }
    setImageFile(file);
    setRemoveImage(false);
    setImagePreviewUrl(URL.createObjectURL(file));
  };

  const updateMaterialRow = (key: string, patch: Partial<MaterialRowDraft>) => {
    setMaterialRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  const addMaterialRow = () => {
    setMaterialRows((prev) => [...prev, newMaterialRow()]);
  };

  const removeMaterialRow = (key: string) => {
    setMaterialRows((prev) => prev.filter((r) => r.key !== key));
  };

  // Removing the last Material Type demotes the Product to a Preview, so it is confirmed
  // rather than done silently (ADR-0001).
  const requestRemoveMaterialRow = (row: MaterialRowDraft) => {
    const namedNow = materialRows.filter((r) => r.name.trim()).length;
    const remainingNamed = materialRows.filter((r) => r.key !== row.key && r.name.trim()).length;
    if (savedHasMaterialTypes && namedNow > 0 && remainingNamed === 0) {
      setMaterialRemoval(row);
      return;
    }
    removeMaterialRow(row.key);
  };

  const confirmRemoveMaterialRow = () => {
    if (materialRemoval) removeMaterialRow(materialRemoval.key);
    setMaterialRemoval(null);
  };

  const toggleMaterialExpanded = (key: string) => {
    setMaterialRows((prev) =>
      prev.map((r) => (r.key === key ? { ...r, expanded: !r.expanded } : r))
    );
  };

  const addSizeRow = (materialKey: string) => {
    setMaterialRows((prev) =>
      prev.map((r) => {
        if (r.key !== materialKey) return r;
        // A new Size starts at the Type's price: the common case is a second length at the same rate.
        const nextSizes = [...r.sizes, newSizeRow(r.price)];
        return { ...r, expanded: true, sizes: nextSizes, price: mirrorTypePrice(r.price, nextSizes) };
      })
    );
  };

  const updateSizeRow = (materialKey: string, sizeKey: string, patch: Partial<SizeRowDraft>) => {
    setMaterialRows((prev) =>
      prev.map((r) => {
        if (r.key !== materialKey) return r;
        const nextSizes = r.sizes.map((s) => (s.key === sizeKey ? { ...s, ...patch } : s));
        return { ...r, sizes: nextSizes, price: mirrorTypePrice(r.price, nextSizes) };
      })
    );
  };

  const removeSizeRow = (materialKey: string, sizeKey: string) => {
    setMaterialRows((prev) =>
      prev.map((r) => {
        if (r.key !== materialKey) return r;
        const nextSizes = r.sizes.filter((s) => s.key !== sizeKey);
        // While Sizes remain the general Price follows the first one at render/save time;
        // removing the last Size — in any order — keeps the first Size's Price as the
        // fallback, so the Type stays sellable instead of needing a re-entry (story 10).
        const removed = r.sizes.find((s) => s.key === sizeKey);
        const price = removed ? generalPriceAfterSizeRemoval(r.sizes, removed, r.price) : r.price;
        return { ...r, sizes: nextSizes, price };
      })
    );
  };

  /** How many other Products declare this one — what deleting it or clearing its flag takes away. */
  const dependentCount = (productId: number): number =>
    products.filter((p) => (p.component_ids ?? []).includes(productId)).length;

  /** Says which Products stopped including one that was deleted or unflagged, in the plural it needs. */
  const notifyWithdrawn = (productName: string, withdrawn: number) => {
    if (withdrawn === 0) return;
    const many = withdrawn > 1;
    onNotify(
      'success',
      `${withdrawn} product${many ? 's' : ''} no longer ${many ? 'include' : 'includes'} ${productName} as a component.`
    );
  };


  /** The Components this save may add: flagged Products, minus itself and what it declares. */
  const componentChoices = selectableComponents(
    products,
    editingProduct?.id ?? null,
    componentIds
  );

  const componentName = (id: number): string =>
    products.find((p) => p.id === id)?.name ?? `Removed product #${id}`;

  const addComponent = (id: number) => {
    setComponentIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
  };

  const removeComponent = (id: number) => {
    setComponentIds((prev) => prev.filter((c) => c !== id));
  };

  // Clearing the flag withholds this Product from every declaration naming it, so the count is
  // said before it happens — the same warning deleting it carries (ADR-0005).
  const requestSetIsComponent = (next: boolean) => {
    if (!next && editingProduct && dependentCount(editingProduct.id) > 0) {
      setFlagClear(editingProduct);
      return;
    }
    setIsComponent(next);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const trimmedName = nameInput.trim();

    if (!trimmedName) {
      setFormError('Please enter a product name.');
      return;
    }

    // Validate material types: name required, sizes validated exactly as the server does,
    // and the general price required only while the type has no sizes (otherwise mirrored).
    const materialsPayload: Array<{
      name: string;
      price_per_lf_cents: number;
      sizes: SizePayload[];
    }> = [];
    const seenNames = new Set<string>();
    for (const row of materialRows) {
      // The same rule the Save button reads, so "Save as Preview" and the payload agree.
      if (isEmptyMaterialRow(row)) continue;

      const name = row.name.trim();
      const sizeRows = row.sizes.filter((s) => !isBlankSizeRow(s));
      if (!name) {
        setFormError('Every material type needs a name (or remove the empty row).');
        return;
      }
      if (seenNames.has(name.toLowerCase())) {
        setFormError(`Duplicate material type "${name}".`);
        return;
      }
      seenNames.add(name.toLowerCase());

      const sizesResult = validateSizes(name, sizeRows, unitInput);
      if (!sizesResult.ok) {
        setFormError(sizesResult.error);
        return;
      }
      const sizes = sizesResult.sizes;
      const priceCents = materialTypePriceCents(sizes, dollarsInputToCents(row.price));
      if (priceCents === null) {
        setFormError(
          `Material type "${name}" needs a valid non-negative ${priceWording(unitInput)}.`
        );
        return;
      }

      materialsPayload.push({ name, price_per_lf_cents: priceCents, sizes });
    }

    setSaving(true);
    try {
      const formData = new FormData();
      formData.append('name', trimmedName);
      // How the Product is sold travels with its name, whole on every save: a measure, or the
      // choice that names none, which the catalog records as Fixed Price.
      formData.append('unit', unitChoiceValue(unitInput));
      formData.append('materials', JSON.stringify(materialsPayload));
      // Both facts are sent whole on every save, so unchecking or removing one is recorded.
      formData.append('is_component', isComponent ? 'true' : 'false');
      formData.append('components', JSON.stringify(componentIds));
      // Both Color facts are sent whole on every save: the switch says whether the list is
      // read at all, and the list is what the Product offers while the switch is off.
      formData.append('all_colors', allColors ? 'true' : 'false');
      formData.append('colors', JSON.stringify(colorIds));
      // #5: the server only accepts a product with no material types when the Preview
      // choice is explicit (ADR-0002), so the Preview save sends the flag.
      if (willSaveAsPreview) {
        formData.append('saveAsPreview', 'true');
      }
      if (imageFile) {
        formData.append('image', imageFile);
      }
      if (removeImage) {
        formData.append('remove_image', 'true');
      }

      const endpoint = editingProduct ? `/api/products/${editingProduct.id}` : '/api/products';
      const method = editingProduct ? 'PUT' : 'POST';
      const res = await apiFetch(endpoint, { method, body: formData });
      const data = (await res.json()) as MetalProduct & {
        error?: string;
        removed_declarations?: number;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save product.');
      }

      // The saved Product comes back whole (Sizes, Components and all), so the row updates at
      // once and the modal closes on the reply. The list is then re-read behind the table,
      // because clearing the flag takes this Product out of the declarations naming it.
      onSaved(data);
      void onRefresh();
      onNotify(
        'success',
        willSaveAsPreview
          ? `${trimmedName} saved as a Preview - add a material type to make it quotable.`
          : editingProduct
            ? 'Product updated.'
            : 'Product added.'
      );
      // Clearing the flag withdrew this Product from the declarations naming it: say how many.
      notifyWithdrawn(trimmedName, Number(data.removed_declarations ?? 0));
      closeModal();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save product.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleAvailability = async (product: MetalProduct) => {
    try {
      const next = product.is_available === 1 ? false : true;
      const res = await apiFetch(`/api/products/${product.id}/availability`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_available: next }),
      });
      if (!res.ok) throw new Error('Failed to update availability.');
      // Only the flag changed, so the row keeps its Sizes and Components as drawn.
      onPatched(product.id, { is_available: next ? 1 : 0 });
      onNotify(
        'success',
        next ? `${product.name} is now Available.` : `${product.name} marked Unavailable.`
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Availability update failed.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await apiFetch(`/api/products/${deleteTarget.id}`, { method: 'DELETE' });
      const data = (await res.json()) as { error?: string; removed_declarations?: number };
      if (!res.ok) throw new Error(data.error || 'Failed to delete product.');
      // The row goes at once; the re-read then drops the declarations that named it.
      onRemoved(deleteTarget.id);
      void onRefresh();
      onNotify('success', `${deleteTarget.name} permanently deleted.`);
      notifyWithdrawn(deleteTarget.name, Number(data.removed_declarations ?? 0));
      setDeleteTarget(null);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      setDeleting(false);
    }
  };

  const previewCount = products.filter((p) => isPreview(p.materials)).length;
  // How many Products each confirmation takes a declaration out of, counted before it happens.
  const deleteDependents = deleteTarget ? dependentCount(deleteTarget.id) : 0;
  const flagClearDependents = flagClear ? dependentCount(flagClear.id) : 0;
  const availableCount = products.filter((p) =>
    isQuotableProduct(p.materials, p.is_available === 1)
  ).length;

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="ui-card flex flex-wrap items-center justify-between gap-4 px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-500">
          <span className="font-semibold text-slate-800">{products.length} total products</span>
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
              baseUrl="/api/products/export"
              fallbackBaseName="adelco-products"
              onError={(msg) => onNotify('error', msg)}
            />
          )}
          {canManage && (
            <button type="button" onClick={openAddModal} className="ui-btn-green">
              <Plus className="h-3.5 w-3.5" />
              Add Product
            </button>
          )}
        </div>
      </div>

      {/* Table (ID, Product, Unit, Sizes, Colors, Status, Actions — prices stay out of Sizes) */}
      <div className="ui-card overflow-hidden">
        {loading ? (
          <TableSkeleton rows={4} cells={['h-4 w-8', 'h-10 w-10', 'h-4 w-56']} />
        ) : products.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-400">
              <ImagePlus className="h-5 w-5" />
            </div>
            <h3 className="text-sm font-semibold text-slate-900">No products yet</h3>
            <p className="mt-1 max-w-sm text-xs text-slate-500">
              Add products or profiles with base prices per linear foot. Colors are selected later during quoting.
            </p>
            {canManage && (
              <button type="button" onClick={openAddModal} className="ui-btn-primary mt-4">
                <Plus className="h-3.5 w-3.5" />
                Add First Product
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
                  <th className="px-4 py-3 text-left">Product</th>
                  <th className="px-4 py-3 w-28 text-left">Unit</th>
                  <th className="px-4 py-3 w-56 text-left">Sizes</th>
                  <th className="px-4 py-3 w-32 text-left">Colors</th>
                  <th className="px-4 py-3 w-32 text-left">Status</th>
                  {canManage && <th className="px-4 py-3 w-52 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {orderedProducts.map((product, idx) => {
                  const unavailable = product.is_available === 0;
                  const status = productStatus(product.materials, product.is_available === 1);
                  // A Product declaring no Components says nothing about them: the badge is the
                  // count of what it includes, and nothing is not a count (see componentCountLabel).
                  const componentsLabel = componentCountLabel((product.component_ids ?? []).length);
                  // The Unit stands spelled out in full, as the Unit control offers it; the
                  // figures beside it still read in the symbol.
                  const unit = productUnit(product);
                  const isDragging = dragId === product.id;
                  const isDropTarget = overId === product.id && dragId !== null && dragId !== product.id;
                  return (
                    <tr
                      key={product.id}
                      draggable={canReorder}
                      onDragStart={() => canReorder && setDragId(product.id)}
                      onDragOver={(e) => {
                        if (!canReorder) return;
                        e.preventDefault();
                        setOverId(product.id);
                      }}
                      onDrop={(e) => {
                        if (!canReorder) return;
                        e.preventDefault();
                        handleDrop(product.id);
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
                            <ProductThumbnail imagePath={product.image_path} alt={product.name} />
                          </div>
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={`font-medium ${
                                unavailable ? 'text-slate-400 line-through' : 'text-slate-900'
                              }`}
                            >
                              {product.name}
                            </span>
                            {/* What it may be included in, then what it includes — beside the name
                                on the row's own line, so every cell sits on one baseline. */}
                            <span className="flex shrink-0 items-center gap-1.5">
                              {product.is_component === 1 && (
                                <span className="inline-flex items-center rounded-full border border-slate-300 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                                  Component
                                </span>
                              )}
                              {componentsLabel && (
                                <span className="inline-flex items-center rounded-full border border-[#084091]/15 bg-[#084091]/8 px-2 py-0.5 text-[10px] font-semibold text-[#084091]">
                                  {componentsLabel}
                                </span>
                              )}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td
                        className={`whitespace-nowrap px-4 py-3 text-left text-xs ${
                          unavailable ? 'text-slate-400' : 'text-slate-600'
                        }`}
                      >
                        {unitCellLabel(unit)}
                      </td>
                      <td
                        className={`px-4 py-3 text-left text-xs leading-relaxed ${
                          unavailable ? 'text-slate-400' : 'text-slate-600'
                        }`}
                      >
                        <SizesCell product={product} />
                      </td>
                      <td
                        className={`px-4 py-3 text-left text-xs ${
                          unavailable ? 'text-slate-400' : 'text-slate-600'
                        }`}
                      >
                        {productColorsLabel(product)}
                      </td>
                      <td className="px-4 py-3 text-left">
                        <span
                          className={
                            status === 'preview'
                              ? 'inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700'
                              : status === 'unavailable'
                                ? 'ui-badge-unavailable'
                                : 'ui-badge-available'
                          }
                          title={status === 'preview' ? PREVIEW_STATUS_HINT : undefined}
                        >
                          {productStatusLabel(status)}
                        </span>
                      </td>
                      {canManage && (
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(product)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap transition-colors"
                            >
                              <Pencil className="h-3 w-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleAvailability(product)}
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
                              onClick={() => setDeleteTarget(product)}
                              className="inline-flex cursor-pointer items-center rounded-lg border border-red-200/80 bg-white p-1.5 text-red-600 hover:bg-red-50 transition-colors"
                              title="Delete product"
                              aria-label={`Delete ${product.name}`}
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

      {/* Add / Edit Product Modal — centered, compact width, scrollable body */}
      {isModalOpen && (
        <div
          className="ui-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="product-modal-title"
        >
          <div className="flex min-h-full items-center justify-center p-4">
            <div className="ui-modal-panel flex max-h-[85vh] max-w-lg flex-col overflow-hidden">
              <div className="ui-modal-header shrink-0">
                <h3 id="product-modal-title" className="text-base font-semibold text-slate-900">
                  {editingProduct
                    ? `Edit Product #${orderedProducts.findIndex((p) => p.id === editingProduct.id) + 1}`
                    : 'Add Product'}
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
                        Saving without material types creates a Preview.
                      </span>{' '}
                      A Preview stays visibly incomplete and cannot be quoted until its first material
                      type is added.
                    </div>
                  )}

                  {/* ADR-0001: prices live on Material Types and Sizes, so this form asks for
                      none. The legacy product-level price stays in the schema, unwritten, so
                      nothing already recorded is lost. */}
                  <div>
                    <label className="ui-label" htmlFor="product-name">Product Name</label>
                    <input
                      id="product-name"
                      type="text"
                      maxLength={120}
                      value={nameInput}
                      onChange={(e) => setNameInput(e.target.value)}
                      placeholder='e.g. 29 Ga Ribbed Roof Panel (36" Coverage)'
                      className="ui-input"
                      required
                    />
                  </div>

                  {/* How the Product is sold: chosen once here, and every Line that quotes it
                      bills in it (ADR-0011). */}
                  <div>
                    <label className="ui-label" htmlFor="product-unit">
                      Unit
                    </label>
                    <select
                      id="product-unit"
                      value={unitChoiceValue(unitInput)}
                      onChange={(e) => {
                        const chosen = parseProductUnit(e.target.value);
                        if (chosen.ok) setUnitInput(chosen.unit);
                      }}
                      title="What this product is sold in"
                      className="ui-input"
                    >
                      {PRODUCT_UNIT_CHOICES.map((unit) => (
                        <option key={unitChoiceValue(unit)} value={unitChoiceValue(unit)}>
                          {unitChoiceLabel(unit)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <label className="block text-xs font-semibold text-slate-700">
                        Material Types <span className="font-normal text-slate-400">(optional)</span>
                      </label>
                      <button
                        type="button"
                        onClick={addMaterialRow}
                        className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[#084091] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#084091] hover:bg-[#084091] hover:text-white transition-colors"
                      >
                        <Plus className="h-3 w-3" />
                        Add material
                      </button>
                    </div>

                    <div className="space-y-2">
                      {materialRows.map((row, idx) => {
                        const hasSizes = row.sizes.length > 0;
                        // ADR-0001: with Sizes the general price mirrors the first Size's.
                        const mirrorCents = materialTypePriceCents(
                          row.sizes.map((s) => ({ price_per_lf_cents: dollarsInputToCents(s.price) })),
                          dollarsInputToCents(row.price)
                        );
                        return (
                          <div
                            key={row.key}
                            className="rounded-xl border border-slate-200/90 bg-slate-50/80 p-3"
                          >
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => toggleMaterialExpanded(row.key)}
                                aria-expanded={row.expanded}
                                title={row.expanded ? 'Hide sizes' : 'Show sizes'}
                                aria-label={`${row.expanded ? 'Hide' : 'Show'} sizes for material #${idx + 1}`}
                                className="shrink-0 rounded-lg p-1 text-slate-500 hover:bg-slate-200/70"
                              >
                                {row.expanded ? (
                                  <ChevronDown className="h-3.5 w-3.5" />
                                ) : (
                                  <ChevronRight className="h-3.5 w-3.5" />
                                )}
                              </button>
                              <input
                                type="text"
                                maxLength={100}
                                value={row.name}
                                onChange={(e) => updateMaterialRow(row.key, { name: e.target.value })}
                                placeholder={`Material #${idx + 1} - e.g. Aluminum`}
                                aria-label={`Material type name #${idx + 1}`}
                                className="min-w-0 flex-1 rounded-lg border border-slate-300/90 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 placeholder:font-normal placeholder:text-slate-400 focus:border-[#084091] focus:outline-none"
                              />
                              {hasSizes ? (
                                <span
                                  title="This price follows the first size"
                                  className="w-28 shrink-0 truncate rounded-lg border border-dashed border-slate-300 bg-white px-2 py-1.5 text-right font-mono text-xs tabular-nums text-slate-500"
                                >
                                  {mirrorCents === null ? '—' : formatCAD(mirrorCents)}
                                </span>
                              ) : (
                                <div className="relative w-32 shrink-0">
                                  <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 font-mono text-xs text-slate-400">
                                    $
                                  </span>
                                  <input
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    value={row.price}
                                    onChange={(e) => updateMaterialRow(row.key, { price: e.target.value })}
                                    placeholder="0.00"
                                    title={`${moneyWords.label} for this material`}
                                    aria-label={`${moneyWords.label} for material #${idx + 1}`}
                                    className={`w-full rounded-lg border border-slate-300/90 bg-white py-1.5 pl-5 ${pricePadding} text-right font-mono text-xs tabular-nums text-slate-900 placeholder:text-slate-400 focus:border-[#084091] focus:outline-none`}
                                  />
                                  {/* The Unit this Price is per, or the word that says it is per
                                      nothing, written where it is charged. */}
                                  <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 font-mono text-[10px] text-slate-400">
                                    {suffixText}
                                  </span>
                                </div>
                              )}
                              <button
                                type="button"
                                onClick={() => requestRemoveMaterialRow(row)}
                                className="shrink-0 rounded-lg p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                                title="Remove material type"
                                aria-label={`Remove material type #${idx + 1}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>

                            <div className="mt-2 flex items-center justify-between gap-2 pl-7">
                              <span className="text-[10px] text-slate-500">
                                {hasSizes
                                  ? `${sizeCountLabel(row.sizes.length)} · price follows the first size`
                                  : 'No sizes - quoted at the price above.'}
                              </span>
                              <button
                                type="button"
                                onClick={() => addSizeRow(row.key)}
                                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[#084091] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#084091] hover:bg-[#084091] hover:text-white transition-colors"
                              >
                                <Plus className="h-3 w-3" />
                                Add size
                              </button>
                            </div>

                            {row.expanded && hasSizes && (
                              <div className="mt-2 space-y-1.5 border-t border-slate-200/80 pt-2 pl-7">
                                {row.sizes.map((size, sizeIdx) => (
                                  <div key={size.key} className="flex items-center gap-1.5">
                                    <input
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      value={size.width}
                                      onChange={(e) =>
                                        updateSizeRow(row.key, size.key, { width: e.target.value })
                                      }
                                      placeholder='Width (in)'
                                      title="Width (in) - optional"
                                      aria-label={`Width (in) for size #${sizeIdx + 1} of material #${idx + 1}`}
                                      className="w-[82px] rounded-lg border border-slate-300/90 bg-white px-2 py-1 text-right font-mono text-xs tabular-nums text-slate-900 placeholder:text-slate-400 focus:border-[#084091] focus:outline-none"
                                    />
                                    <input
                                      type="text"
                                      maxLength={20}
                                      value={size.gauge}
                                      onChange={(e) =>
                                        updateSizeRow(row.key, size.key, { gauge: e.target.value })
                                      }
                                      placeholder="Gauge"
                                      title="Gauge - optional"
                                      aria-label={`Gauge for size #${sizeIdx + 1} of material #${idx + 1}`}
                                      className="w-[72px] rounded-lg border border-slate-300/90 bg-white px-2 py-1 text-center font-mono text-xs tabular-nums text-slate-900 placeholder:text-slate-400 focus:border-[#084091] focus:outline-none"
                                    />
                                    <input
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      value={size.length}
                                      onChange={(e) =>
                                        updateSizeRow(row.key, size.key, { length: e.target.value })
                                      }
                                      placeholder="Length (ft)"
                                      title="Length (ft) - optional"
                                      aria-label={`Length (ft) for size #${sizeIdx + 1} of material #${idx + 1}`}
                                      className="w-[82px] rounded-lg border border-slate-300/90 bg-white px-2 py-1 text-right font-mono text-xs tabular-nums text-slate-900 placeholder:text-slate-400 focus:border-[#084091] focus:outline-none"
                                    />
                                    <div className="relative w-[104px]">
                                      <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 font-mono text-xs text-slate-400">
                                        $
                                      </span>
                                      <input
                                        type="number"
                                        step="0.01"
                                        min="0"
                                        value={size.price}
                                        onChange={(e) =>
                                          updateSizeRow(row.key, size.key, { price: e.target.value })
                                        }
                                        placeholder="0.00"
                                        title={`${moneyWords.label} for this size`}
                                        aria-label={`${moneyWords.label} for size #${sizeIdx + 1} of material #${idx + 1}`}
                                        className={`w-full rounded-lg border border-slate-300/90 bg-white py-1 pl-5 ${pricePadding} text-right font-mono text-xs tabular-nums text-slate-900 placeholder:text-slate-400 focus:border-[#084091] focus:outline-none`}
                                      />
                                      {/* The Unit this Price is per, or the word that says it is
                                          per nothing, written where it is charged. */}
                                      <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 font-mono text-[10px] text-slate-400">
                                        {suffixText}
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => removeSizeRow(row.key, size.key)}
                                      className="shrink-0 rounded-lg p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                                      title="Remove size"
                                      aria-label={`Remove size #${sizeIdx + 1} of material #${idx + 1}`}
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {materialRows.length === 0 && (
                        <p className="rounded-xl border border-dashed border-slate-300/80 px-3 py-2.5 text-[11px] text-slate-500">
                          No material types - add one to make this product quotable.
                        </p>
                      )}
                    </div>
                    <p className="mt-1.5 text-[11px] text-slate-500">
                      Expand a material type to add its sizes - each size records gauge, width, length, and
                      its own price. A material type with no sizes quotes at its own price. Both appear as
                      choices in the Customer Quote.
                    </p>
                  </div>

                  {/* Colors: which of the catalog's Colors this Product offers. A Product may
                      offer none, a few, or all of them - the switch covers the last case, so a
                      Color added to the catalog later is offered with no re-save. */}
                  <div>
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                      <label className="block text-xs font-semibold text-slate-700">
                        Colors <span className="font-normal text-slate-400">(optional)</span>
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] font-semibold text-slate-700">
                        <input
                          type="checkbox"
                          checked={allColors}
                          onChange={(e) => setAllColors(e.target.checked)}
                          aria-label="This product offers all colors"
                          className="h-3.5 w-3.5 accent-[#084091]"
                        />
                        All colors
                      </label>
                    </div>

                    {allColors ? (
                      <p className="rounded-xl border border-dashed border-slate-300/80 px-3 py-2.5 text-[11px] text-slate-500">
                        This product offers every color in the catalog, including colors added later.
                      </p>
                    ) : (
                      <div className="max-h-56 space-y-1.5 overflow-y-auto">
                        {colors.map((color) => (
                          <label
                            key={color.id}
                            className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200/90 bg-white px-3 py-1.5 text-xs text-slate-800"
                          >
                            <input
                              type="checkbox"
                              checked={colorIds.includes(color.id)}
                              onChange={(e) =>
                                setColorIds((prev) =>
                                  e.target.checked
                                    ? [...prev, color.id]
                                    : prev.filter((id) => id !== color.id)
                                )
                              }
                              className="h-3.5 w-3.5 accent-[#084091]"
                            />
                            <span
                              className="inline-block h-3.5 w-5 shrink-0 rounded border border-slate-200"
                              style={{ backgroundColor: color.hex_code }}
                            />
                            <span className="min-w-0 flex-1 truncate">{color.name}</span>
                            {color.is_available !== 1 && (
                              <span className="shrink-0 text-[10px] font-semibold text-amber-700">
                                Unavailable
                              </span>
                            )}
                          </label>
                        ))}
                        {colors.length === 0 && (
                          <p className="rounded-xl border border-dashed border-slate-300/80 px-3 py-2.5 text-[11px] text-slate-500">
                            The catalog has no colors yet - add them in the Colors tab.
                          </p>
                        )}
                        {colors.length > 0 && colorIds.length === 0 && (
                          <p className="text-[11px] text-slate-500">
                            No colors ticked: this product offers none, and its quote lines carry no
                            color at all.
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Components: what this Product is made of, chosen from the Products other
                      Products may include. Same card idiom as Material Types above: a header with
                      the add control, one row per declared Component, then the empty placeholder. */}
                  <div>
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                      <label className="block text-xs font-semibold text-slate-700">
                        Components <span className="font-normal text-slate-400">(optional)</span>
                      </label>
                      <select
                        value=""
                        onChange={(e) => addComponent(Number(e.target.value))}
                        disabled={componentChoices.length === 0}
                        aria-label="Add a component"
                        className="ui-input-sm max-w-[15rem] shrink-0 text-xs"
                      >
                        <option value="" disabled>
                          {componentChoices.length === 0
                            ? 'No products marked as Components'
                            : '+ Add component…'}
                        </option>
                        {componentChoices.map((choice) => (
                          <option key={choice.id} value={choice.id}>
                            {choice.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-2">
                      {componentIds.map((id, idx) => (
                        <div
                          key={id}
                          className="flex items-center gap-2 rounded-xl border border-slate-200/90 bg-slate-50/80 px-3 py-2"
                        >
                          <span className="min-w-0 flex-1 truncate text-xs font-medium text-slate-900">
                            {componentName(id)}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeComponent(id)}
                            className="shrink-0 rounded-lg p-1 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            title="Remove component"
                            aria-label={`Remove component #${idx + 1}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                      {componentIds.length === 0 && (
                        <p className="rounded-xl border border-dashed border-slate-300/80 px-3 py-2.5 text-[11px] text-slate-500">
                          No components - add one to say what comes with this product.
                        </p>
                      )}
                    </div>

                    <label className="mt-2 flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-600">
                      <input
                        type="checkbox"
                        checked={isComponent}
                        onChange={(e) => requestSetIsComponent(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[#084091]"
                      />
                      This product is a Component - other products may include it.
                    </label>

                    {/* ADR-0006: nesting is legal but invisible downstream, so the editor says so
                        rather than letting the feature silently do nothing. */}
                    {isComponent && (
                      <p className="mt-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800">
                        This product is a Component itself, so any components it declares here never
                        reach a quote: a quote adds only the components a product declares for itself.
                      </p>
                    )}
                  </div>

                  <div>
                    {/* A heading over a group, not the name of one field: the file input is
                        named by the "Choose Image" label that wraps it. */}
                    <span className="ui-label">Product Thumbnail Image</span>
                    <div className="flex items-center gap-4 rounded-xl border border-slate-200/80 bg-slate-50/80 p-3.5">
                      {imagePreviewUrl && !removeImage ? (
                        <img
                          src={imagePreviewUrl}
                          alt="Product preview"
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
                            onChange={handleFileChange}
                            className="sr-only"
                          />
                        </label>
                        <p className="text-[11px] text-slate-500">
                          Automatically resized to a compact 128×128 thumbnail for tables & PDFs.
                        </p>
                        {imagePreviewUrl && !removeImage && (
                          <button
                            type="button"
                            onClick={() => {
                              setImageFile(null);
                              setImagePreviewUrl(null);
                              setRemoveImage(true);
                            }}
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
                  <button
                    type="button"
                    onClick={closeModal}
                    disabled={saving}
                    className="ui-btn-secondary"
                  >
                    Cancel
                  </button>
                  <button type="submit" disabled={saving} className="ui-btn-primary">
                    {saving
                      ? 'Saving...'
                      : willSaveAsPreview
                        ? 'Save as Preview'
                        : editingProduct
                          ? 'Save Changes'
                          : 'Add Product'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={materialRemoval !== null}
        title="Remove the last material type?"
        message={`${
          materialRemoval?.name.trim() ? `"${materialRemoval.name.trim()}"` : 'This material type'
        } is the last material type of "${editingProduct?.name ?? 'this product'}". Saving without it makes the product a Preview, and a Preview can no longer be quoted until a material type is added back.`}
        confirmLabel="Remove Material Type"
        tone="danger"
        onConfirm={confirmRemoveMaterialRow}
        onCancel={() => setMaterialRemoval(null)}
      />

      <ConfirmModal
        open={flagClear !== null}
        title="Stop being a Component?"
        message={`"${flagClear?.name ?? 'This product'}" is declared as a Component by ${flagClearDependents} other product${
          flagClearDependents === 1 ? '' : 's'
        }. Clearing the flag removes those declarations, so they stop including it. It stays a product you can quote on its own.`}
        confirmLabel="Clear Component Flag"
        tone="danger"
        onConfirm={() => {
          setIsComponent(false);
          setFlagClear(null);
        }}
        onCancel={() => setFlagClear(null)}
      />

      <ConfirmModal
        open={deleteTarget !== null}
        title="Delete Product?"
        message={`Are you sure you want to permanently delete "${
          deleteTarget?.name ?? ''
        }"? Past issued quotes keep their own saved copy of the name, price, and image.${
          deleteDependents > 0
            ? ` ${deleteDependents} other product${
                deleteDependents === 1 ? ' declares' : 's declare'
              } it as a Component, and those declarations are removed with it.`
            : ''
        }`}
        confirmLabel="Delete Permanently"
        tone="danger"
        busy={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
