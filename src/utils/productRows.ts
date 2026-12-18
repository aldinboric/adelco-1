// What a quote's Product rows bill, worked out once for both tables that draw them: the
// Product Quote's own table, and the goods a Service Line carries. A row arrives at the table
// already priced and already told what is wrong with it, so the table states figures it was
// handed rather than ones it works out — which is what lets one table, and one window, draw
// either set of rows.
//
// Nothing here reads a draft or a kind: it takes the rows as the quote records them, and the
// catalog to read them against.

import { lineTotalCents } from '../../shared/lineTotal.ts';
import { noAvailableColorsReason, offeredColors, offersNoAvailableColors } from '../../shared/productColor.ts';
import { isPreview, productStatus } from '../../shared/preview.ts';
import {
  REPEATED_COMPONENT_REASON,
  componentRowReason,
  repeatedComponentRowIndex,
} from '../../shared/quoteComponents.ts';
import { resolvePricePerLfCents } from '../../shared/size.ts';
import { productUnit, UNIT_WORDS } from '../../shared/unit.ts';
import type {
  MetalColor,
  MetalProduct,
  ProductMaterial,
  ProductMaterialSize,
  QuoteDraftComponent,
  QuoteDraftProductLine,
} from '../types';
import { componentNameLabel } from './components';
import type { ComponentRowStatus, ProductLineComponentRow, ProductLineRow } from '../components/ProductLineTable';

/** The catalog a Product row is read against, each list read through its own offer (ADR-0009). */
export interface ProductRowCatalog {
  productById: ReadonlyMap<number, MetalProduct>;
  colorById: ReadonlyMap<number, MetalColor>;
  /** Every Color the catalog holds, withheld ones included: a row states what became of them. */
  colors: readonly MetalColor[];
  /** The Colors that may be sold right now, which are the only ones a picker offers. */
  availableColors: readonly MetalColor[];
}

/**
 * The Material Type and Size a row's choices name — a Product's row or a Component's — or
 * nulls where the catalog no longer offers them. One walk, so both kinds of row read alike.
 */
export function resolveChosenSize(
  product: MetalProduct | null,
  materialTypeName: string,
  sizeId: number | null
): { material: ProductMaterial | null; size: ProductMaterialSize | null; sizes: ProductMaterialSize[] } {
  const material = product?.materials.find((m) => m.name === materialTypeName.trim()) ?? null;
  const sizes = material?.sizes ?? [];
  const size = sizeId !== null ? sizes.find((s) => s.id === sizeId) ?? null : null;
  return { material, size, sizes };
}

/**
 * Where a Component row stands: gone from the catalog — or withheld, as a Copied Quote
 * recorded it — no longer declared by the Product carrying it, or its own Product's Status.
 * A declaration is read before the Product's own state, exactly as the Components window reads
 * it, so one row says the same thing in both places.
 */
export function componentRowStatus(
  product: MetalProduct | null,
  declaredByParent: boolean | null,
  recordedIssue: QuoteDraftComponent['productIssue'],
  colorsAllUnavailable: boolean
): ComponentRowStatus {
  if (product === null) return recordedIssue === 'unavailable' ? 'unavailable' : 'deleted';
  if (declaredByParent === false) return 'undeclared';
  const status = productStatus(product.materials, product.is_available === 1);
  if (status !== 'available') return status;
  // A part whose own Product offers Colors with none Available has nothing it could be sold in,
  // so the row says so before the issue endpoint does (ADR-0013). A Copied Quote records that
  // state as the flag it came back with, and it is read here rather than dropped.
  return colorsAllUnavailable || recordedIssue === 'no-colors' ? 'no-colors' : 'available';
}

/**
 * The rows a Product table draws: every Line the quote records, priced from the catalog as it
 * stands. A Service Line's goods are read through the same walk, so the merged rows beneath a
 * Service bill with the arithmetic a Product Quote bills with.
 */
export function computeProductRows<T extends QuoteDraftProductLine = QuoteDraftProductLine>(
  items: readonly T[],
  catalog: ProductRowCatalog
): Array<Omit<ProductLineRow, 'item'> & { item: T }> {
  const { productById, colorById, colors, availableColors } = catalog;
  return items.map((item) => {
    const product = item.product_id ? productById.get(item.product_id) ?? null : null;
    const color = item.color_id ? colorById.get(item.color_id) ?? null : null;

    const productMaterials = product?.materials ?? [];
    // The Size list is exactly the selected Material Type's saved Sizes; a Size deleted
    // from the catalog after selection is flagged, the way a deleted Color already is.
    const {
      material: selectedMaterial,
      size: selectedSize,
      sizes: materialSizes,
    } = resolveChosenSize(product, item.material_type, item.sizeResolution.size_id);
    // The one walk above answers the Material Type too, so the flag is asked of it rather than
    // of the name alone: a row is flagged when it names a Material Type its Product does not
    // offer — nothing chosen yet, or a name the catalog has since renamed under it (ADR-0003).
    // A Product that declares no Material Types has none to choose, so it is never flagged.
    const hasMaterialIssue = Boolean(
      product && productMaterials.length > 0 && selectedMaterial === null
    );
    const hasSizeIssue =
      Boolean(item.sizeResolution.sizeIssue) ||
      (item.sizeResolution.size_id !== null && selectedMaterial !== null && selectedSize === null);
    const sizeRequired = selectedMaterial !== null && materialSizes.length > 0;

    const productAvailable = Boolean(product && product.is_available === 1);
    const productIsPreview = Boolean(product && isPreview(productMaterials));
    const colorAvailable = Boolean(color && color.is_available === 1);

    // The Colors the row may choose from are the Product's own (ADR-0009): a Product offering
    // none asks for no Color, and one offering a few offers exactly those.
    const colorOptions = product ? offeredColors(product, availableColors) : [];
    const colorRequired = colorOptions.length > 0;
    const colorOffered = Boolean(
      color && product && colorOptions.some((option) => option.id === color.id)
    );

    // A Product that offers Colors but has none Available has nothing a Line could choose, so it
    // cannot be quoted at all — the row reports that as the Product's issue, not as a Color to go
    // and pick (ADR-0013).
    const colorsAllUnavailable = product ? offersNoAvailableColors(product, colors) : false;

    // A Preview has nothing to quote from, so it is never usable, however much stock it has.
    const productUsable = productAvailable && !productIsPreview && !colorsAllUnavailable;
    const hasProductIssue = Boolean(item.productIssue) || (item.product_id !== null && !productUsable);
    const hasColorIssue =
      Boolean(item.colorIssue) ||
      (colorRequired && item.color_id !== null && !(colorAvailable && colorOffered));

    // Base price comes from the shared resolver: selected Size, else Material Type,
    // else the legacy product price (products that carry no material types).
    const basePriceCents = resolvePricePerLfCents({
      size: selectedSize,
      materialType: selectedMaterial,
      product,
      materialTypes: productMaterials,
    });
    // The Product carries the money; a Color adds nothing to it (ADR-0007). A row whose
    // Product offers no Colors is priced as soon as its Material Type and Size are chosen.
    const colorSettled = colorRequired ? colorAvailable && colorOffered : true;
    const pricePerUnitCents =
      productUsable && colorSettled && basePriceCents !== null ? basePriceCents : null;

    // The quantity is read in the Product's Unit: footage in feet, a count in pieces. A Product
    // that declares no Unit is Fixed Price: its Line has no quantity at all (ADR-0011).
    const unit = productUnit(product);
    const parsedQuantity = Number(item.quantity_input);
    const quantity =
      unit === null
        ? null
        : Number.isFinite(parsedQuantity) && parsedQuantity > 0
          ? parsedQuantity
          : 0;

    // The Line's money comes from the shared module the server bills from: a quantity at its
    // Price, or the Price once when there is no quantity.
    const lineTotal = lineTotalCents({ quantity, pricePerUnitCents });

    // Each Component prices from its own Product's Material Type and Size, and is billed in
    // its own Unit; it counts toward the Grand Total only when it is Include in Price (GLOSSARY).
    const components: ProductLineComponentRow[] = (item.components ?? []).map((component) => {
      const componentProduct =
        component.product_id === null ? null : productById.get(component.product_id) ?? null;
      const componentColor = component.color_id ? colorById.get(component.color_id) ?? null : null;
      const componentMaterials = componentProduct?.materials ?? [];
      const {
        material: componentMaterial,
        size: componentSize,
        sizes: componentSizes,
      } = resolveChosenSize(componentProduct, component.material_type, component.size_id);
      const componentBasePriceCents = resolvePricePerLfCents({
        size: componentSize,
        materialType: componentMaterial,
        product: componentProduct,
        materialTypes: componentMaterials,
      });

      // A Component that would be Unavailable, a Preview, gone from the catalog or no longer
      // declared cannot be priced however its own choices are set, so its row says why and
      // stops offering edits that could not help.
      const declaredByParent =
        product === null || component.product_id === null
          ? null
          : product.component_ids.includes(component.product_id);
      const componentStatus = componentRowStatus(
        componentProduct,
        declaredByParent,
        component.productIssue,
        componentProduct ? offersNoAvailableColors(componentProduct, colors) : false
      );

      // The Colors a Component may choose from are its own Product's (ADR-0009), offered
      // exactly as the Product's own row offers them.
      const componentColorOptions = componentProduct
        ? offeredColors(componentProduct, availableColors)
        : [];
      const componentColorRequired = componentColorOptions.length > 0;
      const componentColorSettled = componentColorRequired
        ? Boolean(
            componentColor &&
              componentColor.is_available === 1 &&
              componentColorOptions.some((option) => option.id === componentColor.id)
          )
        : true;

      // A declared Component that has gone Unavailable, become a Preview, or lost the Size it
      // was sold with can no longer be priced; the quote says so rather than billing a guess.
      const componentPriceable =
        componentStatus === 'available' &&
        componentColorSettled &&
        componentBasePriceCents !== null &&
        (componentSizes.length === 0 || componentSize !== null);

      const componentUnit = productUnit(componentProduct);
      const parsedComponentQuantity = Number(component.quantity_input);
      const componentQuantity =
        componentUnit === null
          ? null
          : Number.isFinite(parsedComponentQuantity) && parsedComponentQuantity > 0
            ? parsedComponentQuantity
            : 0;
      const componentTotalCents = componentPriceable
        ? lineTotalCents({
            quantity: componentQuantity,
            pricePerUnitCents: componentBasePriceCents,
          })
        : 0;

      return {
        component,
        product: componentProduct,
        color: componentColor,
        material: componentMaterial,
        size: componentSize,
        status: componentStatus,
        colorOptions: componentColorOptions,
        colorRequired: componentColorRequired,
        unit: componentUnit,
        basePriceCents: componentBasePriceCents,
        quantity: componentQuantity,
        inTotal: component.in_total,
        priceable: componentPriceable,
        totalCents: componentTotalCents,
      };
    });
    const componentsTotalCents = components.reduce(
      (acc, c) => acc + (c.inTotal ? c.totalCents : 0),
      0
    );

    return {
      item,
      product,
      color,
      productMaterials,
      selectedMaterial,
      materialSizes,
      selectedSize,
      hasSizeIssue,
      sizeRequired,
      basePriceCents,
      hasMaterialIssue,
      productAvailable,
      productIsPreview,
      productUsable,
      colorsAllUnavailable,
      colorAvailable,
      colorOptions,
      colorRequired,
      hasProductIssue,
      hasColorIssue,
      unit,
      quantity,
      lineTotalCents: lineTotal,
      components,
      componentsTotalCents,
    };
  });
}

/**
 * Why a Component row keeps its Product out of the quote, in the refusal's words — the same
 * reasons the Components window gives, so a row reads the same wherever it is met. A Preview
 * outranks Unavailable, exactly as the Products tab reads it.
 */
const COMPONENT_STATUS_REFUSAL: Record<Exclude<ComponentRowStatus, 'available'>, string> = {
  deleted: 'is no longer in the catalog - remove it in Components.',
  undeclared:
    'is no longer declared by this Product - declare it again in Products, or remove it in Components.',
  preview:
    'is a Preview, with no Material Types to price it from - complete it in Products, or remove it in Components.',
  unavailable: 'is Unavailable - make it available again in Products, or remove it in Components.',
  'no-colors':
    'offers no available colors, so it cannot be quoted right now - make one of its Colors available again, or remove it in Components.',
};

/**
 * Why a Product row cannot be quoted as it stands, in the sentence the seller reads, or null
 * when nothing is missing. One walk answers it for a Product Quote's own rows and for the goods
 * beneath a Service, which obey every rule a product line obeys (ADR-0021) — what differs
 * between the two is only how the refusal names the row it is about.
 *
 * A quote that records no quantity and no note asks none of its rows either, so the quantity and
 * the repeat rule are read under that switch rather than against a figure nobody may state.
 */
export function productRowRefusal(
  row: ProductLineRow,
  options: { withoutQuantityAndNotes: boolean }
): string | null {
  const { withoutQuantityAndNotes } = options;
  // A Product with offered Colors and none Available has one reason and one sentence, the
  // server's own, rather than asking for a product the seller already chose (ADR-0013).
  if (row.colorsAllUnavailable || row.item.productIssue === 'no-colors') {
    const named = row.product?.name ?? row.item.fallbackProductName ?? '';
    return noAvailableColorsReason(named);
  }
  if (row.hasProductIssue || !row.productAvailable || !row.item.product_id) {
    return 'Please select an available product.';
  }
  if (row.hasMaterialIssue) {
    // A row that names no Material Type asks for one. One that names a Material Type its
    // Product no longer offers — the catalog renamed it after the quote was issued — is told
    // back by the name it was sold under, the way a lost Size is, so the seller knows what
    // changed instead of hunting an option that is gone (ADR-0003).
    const chosenMaterialType = row.item.material_type.trim();
    return chosenMaterialType
      ? `Material Type "${chosenMaterialType}" is no longer offered - please select a replacement.`
      : 'Please select a Material Type.';
  }
  if (row.hasSizeIssue) {
    return `Size "${row.item.sizeResolution.fallbackSizeLabel ?? `#${row.item.sizeResolution.size_id}`}" is no longer available - please select a replacement.`;
  }
  if (row.sizeRequired && row.item.sizeResolution.size_id === null) {
    return `Please select a Size - material type "${row.item.material_type.trim()}" has sizes.`;
  }
  // A Color is required only where the Product offers one (ADR-0009).
  if (row.colorRequired && (row.hasColorIssue || !row.colorAvailable || !row.item.color_id)) {
    return 'Please select an available color.';
  }
  // A Fixed Price Line has no quantity to ask for, so nothing is demanded of it (ADR-0011).
  if (!withoutQuantityAndNotes && row.unit !== null && (row.quantity ?? 0) <= 0) {
    return `Please enter ${UNIT_WORDS[row.unit].quantityLabel} greater than 0.`;
  }
  if (
    !withoutQuantityAndNotes &&
    row.unit !== null &&
    UNIT_WORDS[row.unit].whole &&
    !Number.isInteger(row.quantity)
  ) {
    return 'Please enter a whole number of pieces.';
  }

  // Every Component is checked the way the window checks one before closing, because its row is
  // editable on the quote itself: a Component of a Product that cannot be sold, one left
  // half-chosen, and one that now matches another row would each bill wrong money or vanish
  // silently. Each refusal names the Component, never a row number the table does not show.
  for (const componentRow of row.components) {
    const { component: chosen, product: componentProduct, material, color } = componentRow;
    const componentName = componentNameLabel(
      componentProduct,
      chosen.fallbackProductName,
      chosen.product_id
    );

    if (componentRow.status !== 'available') {
      return `Component "${componentName}" ${COMPONENT_STATUS_REFUSAL[componentRow.status]}`;
    }
    if (!componentRow.priceable) {
      return `Component "${componentName}" cannot be priced from its Material Type, Size and Color - correct its row, or remove it in Components.`;
    }
    const reason = componentRowReason({
      // A Material Type the catalog no longer offers reads as unchosen, so the row asks for it
      // rather than pretending the old one still prices it.
      materialType: material ? chosen.material_type : '',
      sizeCount: material?.sizes.length ?? 0,
      sizeId: chosen.size_id,
      colorId: color && color.is_available === 1 ? chosen.color_id : null,
      // A part whose own Product offers no Colors needs none (ADR-0009).
      colorRequired: componentRow.colorRequired,
      // A quote that records no quantity asks none of its parts either; the Unit is left out so
      // the row is read as one that has no quantity to be missing (ADR-0011).
      quantity: withoutQuantityAndNotes ? null : componentRow.quantity,
      unit: withoutQuantityAndNotes ? null : componentRow.unit,
    });
    if (reason !== null) {
      return `Component "${componentName}": ${reason}`;
    }
  }

  // The same Component may appear twice only as another variant; with the rows editable, two of
  // them can now be made identical without the window ever seeing it. A part offering no Color
  // is complete without one, so its absent Color neither excuses the repeat nor hides it
  // (ADR-0009).
  const repeated = repeatedComponentRowIndex(
    row.components.map((componentRow) => ({
      productId: componentRow.component.product_id,
      materialType: componentRow.component.material_type,
      sizeId: componentRow.component.size_id,
      colorId: componentRow.component.color_id,
      colorRequired: componentRow.colorRequired,
    }))
  );
  if (repeated !== null) {
    const repeatedRow = row.components[repeated];
    const repeatedName = componentNameLabel(
      repeatedRow.product,
      repeatedRow.component.fallbackProductName,
      repeatedRow.component.product_id
    );
    return `Component "${repeatedName}" repeats an earlier row - ${REPEATED_COMPONENT_REASON}`;
  }

  return null;
}
