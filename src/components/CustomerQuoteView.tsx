import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { DOWN_PAYMENT_PCTS, formatDownPaymentPct } from '../../shared/downPayment.ts';
import { lineTotalCents } from '../../shared/lineTotal.ts';
import { soleMaterialTypeName } from '../../shared/materialType.ts';
import {
  noAvailableColorsReason,
  offeredColors,
  offersNoAvailableColors,
  quotableColors,
} from '../../shared/productColor.ts';
import { isPreview, isQuotableProduct, productStatus, productStatusLabel, type ProductStatus } from '../../shared/preview.ts';
import {
  REPEATED_COMPONENT_REASON,
  componentRowReason,
  repeatedComponentRowIndex,
  withComponentMaterialType,
} from '../../shared/quoteComponents.ts';
import { DEFAULT_QUOTE_KIND, QUOTE_KIND_WORDS } from '../../shared/quoteKind.ts';
import {
  isQuotableService,
  servicePickerAmountLabel,
  servicePricePoint,
  servicePricePoints,
  serviceTypeLabel,
} from '../../shared/service.ts';
import {
  CREW_MARK,
  serviceLineCountKind,
  serviceLineTotalCents,
} from '../../shared/serviceLine.ts';
import {
  SENIOR_DISCOUNT_PCTS,
  formatSeniorDiscountPct,
  seniorDiscountLines,
} from '../../shared/seniorDiscount.ts';
import { formatSizeLabel, noSizeResolution, resolvePricePerLfCents } from '../../shared/size.ts';
import { footerQuantityLines } from '../../shared/quoteFooter.ts';
import {
  formatQuantityTotals,
  NO_QUANTITY,
  priceWords,
  productUnit,
  UNIT_WORDS,
} from '../../shared/unit.ts';
import type {
  IssuedQuoteDetail,
  MetalColor,
  MetalProduct,
  ProductMaterial,
  ProductMaterialSize,
  QuoteDraftComponent,
  QuoteDraftProductLine,
  QuoteDraftServiceLine,
  QuoteDraftState,
  QuoteKind,
  QuotePayload,
  QuotePayloadLine,
  Service,
} from '../types';
import { apiFetch } from '../utils/api';
import {
  componentNameLabel,
  inTotalPillLabel,
  quoteComponentsAddedLabel,
  quoteComponentsColumnState,
} from '../utils/components';
import { downloadBlobResponse, formatCAD, splitCAD } from '../utils/format';
import { pickerWidthFloors, productPickerLabel } from '../utils/quotePickerWidths';
import {
  SERVICE_TABLE_COLUMNS,
  serviceColumnShown,
} from '../utils/serviceTableColumns';
import { ProductThumbnail } from './ProductThumbnail';
import { QuoteComponentsModal } from './QuoteComponentsModal';

/**
 * The Material Type and Size a row's choices name — a Product's row or a Component's — or
 * nulls where the catalog no longer offers them. One walk, so both kinds of row read alike.
 */
function resolveChosenSize(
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
 * Where a Component row stands: its Product's Status, an offer it can be sold in nothing from,
 * or why it cannot be used at all.
 */
type ComponentRowStatus = ProductStatus | 'deleted' | 'undeclared' | 'no-colors';

/**
 * Why a Component's own Product keeps it out of the quote, in the refusal's words — the same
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
 * Where a Component row stands: gone from the catalog — or withheld, as a Copied Quote
 * recorded it — no longer declared by the Product carrying it, or its own Product's Status.
 * A declaration is read before the Product's own state, exactly as the Components window reads
 * it, so one row says the same thing in both places.
 */
function componentRowStatus(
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

/** How a Service table column states its figures: left for words, right for money and counts. */
const COLUMN_ALIGN = { left: 'text-left', right: 'text-right', center: 'text-center' } as const;

/**
 * A Service's line in its picker: its name and the amount the catalog holds for it, so a seller
 * picks the work by what it costs rather than by its name alone. An Each Service states its one
 * Price, and a measure-charged one the least its Charges ask.
 */
function servicePickerLabel(service: Service): string {
  return `${service.name} (${servicePickerAmountLabel(service)})`;
}

/**
 * Where a row's second line begins: the line is as tall as the Product's 36px thumbnail, so
 * every chosen value on the row shares one line. The Product and Color cells lead with a
 * thumbnail or a swatch and keep the one gap to the name beside it (`gap-2.5`, the same in both);
 * the Size cell leads with nothing, so its value starts under its picker's own text.
 */
const SECOND_LINE = 'flex min-h-9 items-center pt-0.5';

/**
 * A picker's column is never narrower than the longest choice that picker offers. The floor is
 * reserved by laying that choice out here, invisibly and with no height, in the picker's own
 * font and horizontal padding — plus the room its arrow takes on the right — so a chosen value
 * sits inside its box rather than under the arrow. A table cell's width follows this text, which
 * is the one thing a `<select>` cannot be trusted to contribute while it is `w-full`.
 *
 * This is a floor, not a cap: a row whose thumbnail, price or warning needs more room widens its
 * column, as it always could.
 */
function PickerWidthFloor({ label }: { label: string }) {
  if (label === '') return null;
  return (
    <span
      aria-hidden="true"
      className="invisible block h-0 overflow-hidden whitespace-nowrap pl-2.5 pr-7 text-xs font-medium normal-case tracking-normal"
    >
      {label}
    </span>
  );
}

/**
 * What the Product table asks of the seller, said once: the empty state offers it beside
 * `Quote products`, and again over the table once the kind is chosen.
 */
const PRODUCT_TABLE_INSTRUCTIONS =
  "Add one or more products from your catalog. For each line, choose the product, material type, size, components, and color, then enter the quantity in the product's own unit - linear feet, square feet, pieces, or pounds - to calculate the total price. Fixed-price products have no quantity.";

/**
 * What the Service table asks, which is not what the Product table asks: a Service carries no
 * Material Type, Size or Color, and its amount is the catalog's, so there is no rate to type.
 */
const SERVICE_TABLE_INSTRUCTIONS =
  'Add one or more services from your catalog. For each line, choose the service and enter how many times the work is done - a wall washed twice is 2 ea - and the row bills the price the catalog states for it in Each, that many times. A note tells the customer what the work is.';

/**
 * One of the two tables the empty state offers: the button that starts it, and the instructions
 * the seller reads before choosing, so the rules arrive with the choice rather than after it.
 */
function KindChoice({
  label,
  instructions,
  disabled,
  emptyHint,
  onChoose,
}: {
  label: string;
  instructions: string;
  disabled: boolean;
  emptyHint: string;
  onChoose: () => void;
}) {
  return (
    <div className="flex flex-col rounded-xl border border-slate-200 bg-white p-4">
      <button
        type="button"
        onClick={onChoose}
        disabled={disabled}
        className="ui-btn-primary w-fit px-4 py-2 text-sm"
      >
        <Plus className="h-4 w-4" />
        {label}
      </button>
      <p className="mt-3 text-xs leading-relaxed text-slate-500">{instructions}</p>
      {disabled && <p className="mt-2 text-xs font-medium text-red-600">{emptyHint}</p>}
    </div>
  );
}

interface CustomerQuoteViewProps {
  draft: QuoteDraftState;
  onChangeDraft: (next: QuoteDraftState) => void;
  products: MetalProduct[];
  colors: MetalColor[];
  /**
   * The Services the card quotes from. A screen mounted without them — a product-only harness,
   * or a reader who cannot see the Services catalog — offers no Service to pick, which is the
   * one thing the switch below is for.
   */
  services?: Service[];
  canExport?: boolean;
  onQuoteIssued: (detail: IssuedQuoteDetail) => void;
  onClearDraftConfirmed: () => void;
  /** Asks for another kind of quote, which clears the rows behind a confirmation. */
  onRequestKindChange?: (kind: QuoteKind) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export function CustomerQuoteView({
  draft,
  onChangeDraft,
  products,
  colors,
  services = [],
  canExport = true,
  onQuoteIssued,
  onClearDraftConfirmed,
  onRequestKindChange,
  onNotify,
}: CustomerQuoteViewProps) {
  const [issuing, setIssuing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  // The Product Line whose Components window is open, by rowKey; null while it is closed.
  const [componentsRowKey, setComponentsRowKey] = useState<string | null>(null);

  // A Product that cannot be quoted — a Preview, or one withheld from sale — never reaches the
  // picker; it becomes selectable the moment the catalog makes it available again. A Product
  // that offers Colors and has none Available is left out the same way: there is no Color a Line
  // could choose (ADR-0013).
  const availableProducts = products.filter(
    (p) =>
      isQuotableProduct(p.materials, p.is_available === 1) &&
      (offeredColors(p, colors).length === 0 || quotableColors(p, colors).length > 0)
  );
  // A Color is offered by the Product that sells it, so the catalog list is read through each
  // Product's own offer rather than handed to every row whole (ADR-0009).
  const availableColors = useMemo(() => colors.filter((c) => c.is_available === 1), [colors]);

  // What each picker can put in its column, longest first: the floor its column is held to, so
  // no dropdown is narrower than the choice it shows.
  const widthFloors = pickerWidthFloors(availableProducts, availableColors);

  // The footer's switch: the quote records no quantity and no note on any Line, so the columns
  // that would hold them — and the Total Price they feed — are not shown at all, nothing is
  // billed, and the draft export prints those three columns empty. Every other column is filled
  // by the same rules as always, and the quote cannot be issued while the switch is on: an
  // issued Line is one that bills.
  const withoutQuantityAndNotes = draft.without_quantity_and_notes === true;

  // The kind this draft is: the one it records, or the product kind — the table a draft holding
  // none starts — so neither the draft nor a payload travels without one (ADR-0021).
  const quoteKind: QuoteKind = draft.kind ?? DEFAULT_QUOTE_KIND;
  const isServiceQuote = quoteKind === 'service';

  // The Services the Service table can price: in stock, and with something to bill with — a
  // Price in Each, or the Charges a measure-charged Service states (ADR-0018, ADR-0022).
  const availableServices = useMemo(
    () => services.filter((service) => isQuotableService(service, service.is_available === 1)),
    [services]
  );
  const serviceById = useMemo(
    () => new Map(availableServices.map((service) => [service.id, service])),
    [availableServices]
  );

  // What issuing and exporting both send: the kind, the header as the card holds it, and the
  // Lines the table priced. Only the draft export records the switch, so only it passes one.
  const quotePayload = (
    items: QuotePayloadLine[],
    withoutQuantityAndNotesOnPayload = false
  ): QuotePayload => ({
    kind: quoteKind,
    quote_date: draft.quote_date,
    customer_name: draft.customer_name.trim() || null,
    customer_address: draft.customer_address.trim() || null,
    seller_name: draft.seller_name.trim() || null,
    down_payment_pct: draft.down_payment_pct,
    senior_discount_pct: draft.senior_discount_pct,
    ...(withoutQuantityAndNotesOnPayload ? { without_quantity_and_notes: true } : {}),
    items,
  });

  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const colorById = useMemo(() => new Map(colors.map((c) => [c.id, c])), [colors]);

  const addProductRow = () => {
    setValidationError(null);
    const nextItem: QuoteDraftProductLine = {
      kind: 'product',
      rowKey: `row-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      product_id: null,
      material_type: '',
      sizeResolution: noSizeResolution(),
      color_id: null,
      quantity_input: '',
      note_input: '',
      components: [],
    };
    onChangeDraft({
      ...draft,
      // A draft holding no kind records the one its first Line belongs to: the seller is
      // building a Product Quote, and the kind travels from here (ADR-0021).
      kind: draft.kind ?? nextItem.kind,
      items: [...draft.items, nextItem],
    });
  };

  /** The first Line of the kind the seller chose, on the table the empty state starts. */
  const addServiceRow = () => {
    setValidationError(null);
    const nextItem: QuoteDraftServiceLine = {
      kind: 'service',
      rowKey: `row-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      service_id: null,
      ceiling_qty: null,
      quantity_input: '',
      note_input: '',
    };
    onChangeDraft({
      ...draft,
      kind: draft.kind ?? nextItem.kind,
      items: [...draft.items, nextItem],
    });
  };

  const updateRow = (rowKey: string, patch: Partial<QuoteDraftProductLine>) => {
    setValidationError(null);
    onChangeDraft({
      ...draft,
      items: draft.items.map((item) =>
        item.rowKey === rowKey && item.kind === 'product' ? { ...item, ...patch } : item
      ),
    });
  };

  /** One Service row's own columns: the Service it names, its count of work and its note. */
  const updateServiceRow = (rowKey: string, patch: Partial<QuoteDraftServiceLine>) => {
    setValidationError(null);
    onChangeDraft({
      ...draft,
      items: draft.items.map((item) =>
        item.rowKey === rowKey && item.kind === 'service' ? { ...item, ...patch } : item
      ),
    });
  };

  // A Component is adjusted on the row it sits on — Material Type, Size, Color, quantity,
  // Unit and Include in Price — so the Product Line carrying it is the thing patched. Adding and
  // removing Components stays in the window (ADR-0005).
  const updateComponent = (
    rowKey: string,
    index: number,
    patch: Partial<QuoteDraftComponent>
  ) => {
    setValidationError(null);
    onChangeDraft({
      ...draft,
      items: draft.items.map((item) =>
        item.rowKey === rowKey && item.kind === 'product'
          ? {
              ...item,
              components: item.components.map((component, position) =>
                position === index ? { ...component, ...patch } : component
              ),
            }
          : item
      ),
    });
  };

  const removeRow = (rowKey: string) => {
    setValidationError(null);
    onChangeDraft({
      ...draft,
      items: draft.items.filter((item) => item.rowKey !== rowKey),
    });
  };

  // The rows this card's two tables draw: a draft holds one kind of Line, but a draft whose kind
  // was just changed holds none of the other, so each table reads its own arm alone.
  const productLines = useMemo(
    () => draft.items.filter((item): item is QuoteDraftProductLine => item.kind === 'product'),
    [draft.items]
  );
  const serviceLines = useMemo(
    () => draft.items.filter((item): item is QuoteDraftServiceLine => item.kind === 'service'),
    [draft.items]
  );

  // Compute live line metrics (memoized — only recompute when draft or catalogs change)
  const computedRows = useMemo(() => productLines.map((item) => {
    const product = item.product_id ? productById.get(item.product_id) ?? null : null;
    const color = item.color_id ? colorById.get(item.color_id) ?? null : null;

    const productMaterials = product?.materials ?? [];
    const hasMaterialIssue = Boolean(
      product && productMaterials.length > 0 && !item.material_type.trim()
    );
    // The Size list is exactly the selected Material Type's saved Sizes; a Size deleted
    // from the catalog after selection is flagged, the way a deleted Color already is.
    const {
      material: selectedMaterial,
      size: selectedSize,
      sizes: materialSizes,
    } = resolveChosenSize(product, item.material_type, item.sizeResolution.size_id);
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
    const components = (item.components ?? []).map((component) => {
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

      // A Component would be Unavailable, a Preview, gone from the catalog or no longer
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
  }), [productLines, productById, colorById, colors, availableColors]);

  // A Service row priced from the catalog as it stands: the Service it names, the price point the
  // seller picked, the count the row states, and what it bills. The arithmetic is the shared
  // module's, so the figure watched and the figure issued agree.
  const serviceComputedRows = useMemo(
    () =>
      serviceLines.map((item) => {
        const service = item.service_id === null ? null : serviceById.get(item.service_id) ?? null;
        const typed = Number(item.quantity_input);
        const quantity =
          item.quantity_input.trim() === '' || !Number.isFinite(typed) || typed <= 0 ? 0 : typed;
        // A count of work is a whole one: half a wash is a figure typed into the wrong column, and
        // the row says so before the server does.
        const wholeNumber = Number.isInteger(quantity);
        // What the row asks for its measure: a count of work, a crew, or nothing at all by the
        // foot or the square foot, where the picked Charge is the whole of what it bills.
        const countKind = service ? serviceLineCountKind(service.unit) : 'none';
        const pricePoints = service ? servicePricePoints(service) : [];
        // The point that prices the row: the one the seller picked, or the only one on offer —
        // a Service holding a single Charge has nothing to choose between.
        const pickedPoint =
          (service ? servicePricePoint(service, item.ceiling_qty) : null) ??
          (pricePoints.length === 1 ? pricePoints[0] : null);
        const pickedCeiling = pickedPoint?.ceilingQty ?? null;
        const lineTotal =
          service && pickedPoint
            ? serviceLineTotalCents({
                unit: service.unit,
                pricePerUnitCents: service.price_cents,
                charges: service.charges,
                ceilingQty: pickedCeiling,
                quantity: countKind === 'none' ? null : quantity > 0 ? quantity : null,
              })
            : null;
        return {
          item,
          service,
          quantity,
          countKind,
          wholeNumber,
          pricePoints,
          pickedCeiling,
          // A row with a schedule to choose from bills nothing until the seller picks the Charge
          // that prices this job. A single Charge, or Each's one Price, is already the pick.
          missingCharge: service !== null && countKind !== 'count' && pickedPoint === null,
          lineTotalCents: lineTotal ?? 0,
          // What the Price column states: the point the seller picked, `$250.00/ea` or
          // `3 – 4 wh · $340.00`, and the range alone where the quote records no figure.
          priceLabel: pickedPoint?.label ?? '',
          // The range that Charge covers, as the catalog writes it: what an issued quote keeps
          // and what this column states where the quote records no figure.
          rangeLabel: pickedPoint?.rangeLabel ?? null,
        };
      }),
    [serviceLines, serviceById]
  );

  const grandTotalCents = isServiceQuote
    ? serviceComputedRows.reduce((acc, row) => acc + row.lineTotalCents, 0)
    : computedRows.reduce((acc, r) => acc + r.lineTotalCents + r.componentsTotalCents, 0);
  // The green block's lines, from the module the PDF and the print sheet also read: the
  // Grand Total alone, or followed by the Senior Discount percentage and the reduced amount.
  const grandTotalLines = seniorDiscountLines(grandTotalCents, draft.senior_discount_pct ?? null);
  // Linear feet, square feet and pieces are totalled side by side, over every Product Line and
  // the Components supplied with it: 12 lf + 3 pieces is not 15 of anything, and a part's pieces
  // count beside the feet that carry them (shared/quoteFooter). A Fixed Price Line has no
  // measure, so it is left out of the figures while still counting as an item.
  // The measures the quote's Lines add up to. A quote that records no quantity bills in none,
  // so the bar states its item count alone; a Service Quote counts Each alone, since a crew is a
  // composition of the work rather than an amount of it, and a job priced whole has no count at
  // all (ADR-0021, ADR-0022).
  const footerRows = isServiceQuote
    ? serviceComputedRows.flatMap((row) =>
        row.countKind === 'count' ? [{ quantity: row.quantity, unit: 'ea' as const }] : []
      )
    : computedRows;
  const quantityTotals = withoutQuantityAndNotes
    ? ''
    : formatQuantityTotals(footerQuantityLines(footerRows));
  // A row whose Service is gone closes the door it would send a broken Line through. A row that
  // has simply not picked the Charge that prices it is left to the sentence the button gives,
  // since the row already states, in red, which cell is waiting.
  const hasAnySelectionError = isServiceQuote
    ? serviceComputedRows.some((row) => row.item.service_id !== null && row.service === null)
    : computedRows.some((r) => r.hasProductIssue || r.hasSizeIssue || r.hasColorIssue);

  // The Quantity and Total Price columns belong to rows that have reached pricing — which a
  // row whose Product offers no Colors reaches without choosing one. A quote that records no
  // quantity shows neither, and its Notes column goes with them: the three are the columns the
  // switch in the footer turns off, so the table never offers a box nothing will be read from.
  const anyRowReachedPricing = computedRows.some(
    (r) => (r.productUsable && (!r.colorRequired || r.colorAvailable)) || r.hasColorIssue
  );
  const showsMoneyColumns = anyRowReachedPricing && !withoutQuantityAndNotes;
  const showsNotesColumn = !withoutQuantityAndNotes;

  // The footer's spans always add up to the header's column count. The controls hold # through
  // Quantity while the money columns are shown, and # through Color when the switch leaves the
  // table seven columns wide. The Grand Total takes the figures' own columns beside them — Notes
  // and Total Price — or the one column the switch leaves it, and the remove column stays last.
  const controlsSpan = withoutQuantityAndNotes ? (anyRowReachedPricing ? 5 : 6) : 7;
  const totalsSpan = withoutQuantityAndNotes ? 1 : 2;

  // The Service table's own arithmetic: the columns the footer's switch leaves, and the columns
  // its controls have to hold so the spans still add up to the header's count.
  const serviceShownColumns = SERVICE_TABLE_COLUMNS.filter((column) =>
    serviceColumnShown(column.key, withoutQuantityAndNotes)
  );
  const serviceControlsSpan = serviceShownColumns.length - 2;

  /**
   * The Service rows, read the way the server reads them: each names a Service the catalog still
   * sells, picks the Charge that prices it where its measure asks for one, and states a whole
   * count — asked for only in Each and the Worker-hour, and only while the quote records one.
   */
  const validateServiceRows = (): QuotePayloadLine[] | null => {
    if (serviceComputedRows.length === 0) {
      setValidationError('Add at least one service before issuing.');
      return null;
    }

    const payloadItems: QuotePayloadLine[] = [];
    for (let i = 0; i < serviceComputedRows.length; i++) {
      const row = serviceComputedRows[i];
      if (row.item.service_id === null || row.service === null) {
        setValidationError(`Line #${i + 1}: Please select an available service.`);
        return null;
      }
      // A measure-charged row is priced by the Charge the seller picks, so a row that picked none
      // has nothing to bill with. The server refuses one too, in the same words the row uses.
      if (row.missingCharge) {
        setValidationError(`Line #${i + 1}: Please pick the charge that prices this job.`);
        return null;
      }
      // A quote that records no quantity asks for no count, and bills nothing.
      if (!withoutQuantityAndNotes && row.countKind !== 'none') {
        if (row.quantity <= 0) {
          setValidationError(
            row.countKind === 'crew'
              ? `Line #${i + 1}: Please enter how many workers take the job.`
              : `Line #${i + 1}: Please enter a count of work greater than 0.`
          );
          return null;
        }
        // The server refuses half a job too; asking here saves the round trip.
        if (!row.wholeNumber) {
          setValidationError(
            row.countKind === 'crew'
              ? `Line #${i + 1}: Please enter a whole number of workers.`
              : `Line #${i + 1}: Please enter a whole count of work.`
          );
          return null;
        }
      }
      payloadItems.push({
        kind: 'service',
        service_id: row.item.service_id,
        // Each's one Price names no ceiling: it is an amount per unit, not a range of work.
        ceiling_qty: row.countKind === 'count' ? null : row.pickedCeiling,
        // A job priced whole states no count, whatever the row still holds from before.
        quantity:
          withoutQuantityAndNotes || row.countKind === 'none' ? null : row.quantity,
        note:
          withoutQuantityAndNotes || !row.item.note_input.trim()
            ? null
            : row.item.note_input.trim().slice(0, 500),
      });
    }
    return payloadItems;
  };

  const validateBeforeSubmit = (): QuotePayloadLine[] | null =>
    isServiceQuote ? validateServiceRows() : validateProductRows();

  const validateProductRows = (): QuotePayloadLine[] | null => {
    if (productLines.length === 0) {
      setValidationError('Add at least one product before issuing or exporting.');
      return null;
    }

    const payloadItems: QuotePayloadLine[] = [];
    for (let i = 0; i < computedRows.length; i++) {
      const r = computedRows[i];
      // A Product with offered Colors and none Available has one reason and one sentence, the
      // server's own, rather than asking for a product the seller already chose (ADR-0013).
      if (r.colorsAllUnavailable || r.item.productIssue === 'no-colors') {
        const named = r.product?.name ?? r.item.fallbackProductName ?? '';
        setValidationError(`Line #${i + 1}: ${noAvailableColorsReason(named)}`);
        return null;
      }
      if (r.hasProductIssue || !r.productAvailable || !r.item.product_id) {
        setValidationError(`Line #${i + 1}: Please select an available product.`);
        return null;
      }
      if (r.hasMaterialIssue) {
        setValidationError(`Line #${i + 1}: Please select a Material Type.`);
        return null;
      }
      if (r.hasSizeIssue) {
        setValidationError(
          `Line #${i + 1}: Size "${r.item.sizeResolution.fallbackSizeLabel ?? `#${r.item.sizeResolution.size_id}`}}" is no longer available - please select a replacement.`
        );
        return null;
      }
      if (r.sizeRequired && r.item.sizeResolution.size_id === null) {
        setValidationError(
          `Line #${i + 1}: Please select a Size - material type "${r.item.material_type.trim()}" has sizes.`
        );
        return null;
      }
      // A Color is required only where the Product offers one (ADR-0009).
      if (r.colorRequired && (r.hasColorIssue || !r.colorAvailable || !r.item.color_id)) {
        setValidationError(`Line #${i + 1}: Please select an available color.`);
        return null;
      }
      // A Fixed Price Line has no quantity to ask for, so nothing is demanded of it (ADR-0011);
      // a quote that records no quantity demands none of any Line.
      if (!withoutQuantityAndNotes && r.unit !== null && (r.quantity ?? 0) <= 0) {
        setValidationError(
          `Line #${i + 1}: Please enter ${UNIT_WORDS[r.unit].quantityLabel} greater than 0.`
        );
        return null;
      }
      // The server refuses half a piece too; asking here saves the round trip.
      if (
        !withoutQuantityAndNotes &&
        r.unit !== null &&
        UNIT_WORDS[r.unit].whole &&
        !Number.isInteger(r.quantity)
      ) {
        setValidationError(`Line #${i + 1}: Please enter a whole number of pieces.`);
        return null;
      }
      // Every Component is checked the way the window checks one before closing, because its
      // row is editable on the quote itself: a Component of a Product that cannot be sold, one
      // left half-chosen, and one that now matches another row would each bill wrong money or
      // vanish silently. Each refusal names the Line and the Component, never a row number the
      // table does not show.
      for (const componentRow of r.components) {
        const { component: chosen, product: componentProduct, material, color } = componentRow;
        const componentName = componentNameLabel(
          componentProduct,
          chosen.fallbackProductName,
          chosen.product_id
        );

        if (componentRow.status !== 'available') {
          setValidationError(
            `Line #${i + 1}: Component "${componentName}" ${COMPONENT_STATUS_REFUSAL[componentRow.status]}`
          );
          return null;
        }
        if (!componentRow.priceable) {
          setValidationError(
            `Line #${i + 1}: Component "${componentName}" cannot be priced from its Material Type, Size and Color - correct its row, or remove it in Components.`
          );
          return null;
        }
        const reason = componentRowReason({
          // A Material Type the catalog no longer offers reads as unchosen, so the row asks
          // for it rather than pretending the old one still prices it.
          materialType: material ? chosen.material_type : '',
          sizeCount: material?.sizes.length ?? 0,
          sizeId: chosen.size_id,
          colorId: color && color.is_available === 1 ? chosen.color_id : null,
          // A part whose own Product offers no Colors needs none (ADR-0009).
          colorRequired: componentRow.colorRequired,
          // A quote that records no quantity asks none of its parts either; the Unit is left out
          // so the row is read as one that has no quantity to be missing (ADR-0011).
          quantity: withoutQuantityAndNotes ? null : componentRow.quantity,
          unit: withoutQuantityAndNotes ? null : componentRow.unit,
        });
        if (reason !== null) {
          setValidationError(`Line #${i + 1}: Component "${componentName}": ${reason}`);
          return null;
        }
      }
      // The same Component may appear twice only as another variant; with the rows editable,
      // two of them can now be made identical without the window ever seeing it.
      const repeated = repeatedComponentRowIndex(
        r.components.map((componentRow) => ({
          productId: componentRow.component.product_id,
          materialType: componentRow.component.material_type,
          sizeId: componentRow.component.size_id,
          colorId: componentRow.component.color_id,
        }))
      );
      if (repeated !== null) {
        const repeatedRow = r.components[repeated];
        const repeatedName = componentNameLabel(
          repeatedRow.product,
          repeatedRow.component.fallbackProductName,
          repeatedRow.component.product_id
        );
        setValidationError(
          `Line #${i + 1}: Component "${repeatedName}" repeats an earlier row - ${REPEATED_COMPONENT_REASON}`
        );
        return null;
      }

      payloadItems.push({
        kind: r.item.kind,
        product_id: r.item.product_id,
        material_type: r.item.material_type.trim() || null,
        size_id: r.item.sizeResolution.size_id,
        color_id: r.colorRequired ? r.item.color_id : null,
        // A quote that records no quantity and no note sends neither, whatever the row still
        // holds from before the switch was turned on.
        quantity: withoutQuantityAndNotes ? null : r.quantity,
        note:
          withoutQuantityAndNotes || !r.item.note_input.trim()
            ? null
            : r.item.note_input.trim().slice(0, 500),
        // A row without a Product is refused above, and so is one missing the Color its own
        // Product offers; a Component whose Product offers none keeps no Color.
        components: r.components.flatMap((c) =>
          c.component.product_id === null || (c.colorRequired && c.component.color_id === null)
            ? []
            : [
                {
                  product_id: c.component.product_id,
                  material_type: c.component.material_type.trim(),
                  size_id: c.component.size_id,
                  color_id: c.colorRequired ? c.component.color_id : null,
                  quantity: withoutQuantityAndNotes ? null : c.quantity,
                  in_total: c.inTotal,
                },
              ]
        ),
      });
    }
    return payloadItems;
  };

  const handleIssueQuote = async () => {
    setValidationError(null);
    // An issued Line is one that bills, and a Line with no quantity bills nothing: the switch
    // has its own export, and the button that issues is closed while it is on.
    if (withoutQuantityAndNotes) {
      setValidationError('Turn "Without quantity and notes" off to issue this quote.');
      return;
    }
    const items = validateBeforeSubmit();
    if (!items) return;

    setIssuing(true);
    try {
      const res = await apiFetch('/api/quotes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(quotePayload(items)),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to issue quote.');
      }
      onNotify('success', `Quote ${data.quote.quote_number} issued and saved.`);
      onQuoteIssued(data as IssuedQuoteDetail);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to issue quote.';
      setValidationError(msg);
      onNotify('error', msg);
    } finally {
      setIssuing(false);
    }
  };

  const handleExportDraft = async () => {
    setValidationError(null);
    const items = validateBeforeSubmit();
    if (!items) return;

    setExporting(true);
    try {
      const res = await apiFetch('/api/quotes/draft/export/pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // The draft export prints its Quantity, Notes and Total Price columns empty when the
        // quote records neither, so the switch travels with the payload.
        body: JSON.stringify(quotePayload(items, withoutQuantityAndNotes)),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'Export failed.');
      }
      const blob = await res.blob();
      downloadBlobResponse(blob, `AdelCo-Draft-Quote-${draft.quote_date}.pdf`);
      onNotify('success', 'Draft quote exported to PDF.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Export failed.';
      setValidationError(msg);
      onNotify('error', msg);
    } finally {
      setExporting(false);
    }
  };

  // The Components window, resolved from the Line it was opened on: the Product's declared
  // parts and whatever the Line already carries.
  const componentsTarget = useMemo(() => {
    if (componentsRowKey === null) return null;
    const row = computedRows.find((candidate) => candidate.item.rowKey === componentsRowKey);
    if (!row || !row.product) return null;
    const declared = (row.product.component_ids ?? [])
      .map((id) => productById.get(id))
      .filter((product): product is MetalProduct => Boolean(product));
    return {
      rowKey: componentsRowKey,
      product: row.product,
      declared,
      existing: row.item.components,
    };
  }, [componentsRowKey, computedRows, productById]);

  /**
   * The footer both tables close with: the control that adds a Line, the switch that turns the
   * quantity and notes off, the two shares of the Grand Total, the measures the rows add up to,
   * and the green block itself. Only three things change with the kind of table above it — how
   * many columns it spans, the button that adds a Line, and whether a figure is drawn — and
   * everything else is the quote's own, which is why it is written once (ADR-0015).
   */
  const renderQuoteFooter = (
    spans: { controls: number; totals: number },
    addLine: ReactNode,
    showsTotals: boolean
  ) => (
                <tfoot>
          <tr className="border-t border-slate-200 bg-slate-50/90">
            {/* The controls hold the table's opening columns: # through Quantity while
                the money columns are shown, # through Notes while they are not, and #
                through Color when the switch leaves the table seven wide. The totals take
                the figures' own columns beside them — Notes and Total Price, or the one
                the switch leaves — so the Grand Total ends on the right edge the figures
                end on, and the remove column stays last. The spans always add up to the
                header's column count. */}
            <td colSpan={spans.controls} className="px-4 py-3.5 text-left">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-3">
                      {addLine}
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  {/* The switch that turns the quote's quantity and notes off: leftmost of
                      the footer's controls, ahead of the two shares of a Grand Total. */}
                  <label
                    className="flex shrink-0 cursor-pointer items-center gap-2 text-xs text-slate-600"
                    title="Hide Quantity, Notes and Total Price on this quote, and export its PDF without them. An issued quote always bills, so this switch closes the Issue Quote button."
                  >
                    <input
                      type="checkbox"
                      checked={withoutQuantityAndNotes}
                      onChange={(e) => {
                        setValidationError(null);
                        onChangeDraft({
                          ...draft,
                          without_quantity_and_notes: e.target.checked,
                        });
                      }}
                      className="h-3.5 w-3.5 accent-[#084091]"
                    />
                    <span className="font-semibold">Without quantity and notes</span>
                  </label>

                  {/* A short rule parts the switch that hides two of the table's
                      columns from the two shares of a Grand Total after it. */}
                  <span
                    className="hidden h-6 w-px shrink-0 bg-slate-200 sm:block"
                    aria-hidden="true"
                  />

                  <label className="flex shrink-0 items-center gap-2 text-xs text-slate-600">
                    <span className="font-semibold">Down Payment</span>
                    <select
                      value={draft.down_payment_pct ?? ''}
                      onChange={(e) =>
                        onChangeDraft({
                          ...draft,
                          down_payment_pct: e.target.value === '' ? null : Number(e.target.value),
                        })
                      }
                      className="h-9 rounded-lg border border-slate-300/90 bg-white px-2 text-xs font-medium text-slate-900 transition-colors focus:border-[#084091] focus:outline-none focus:ring-3 focus:ring-[#084091]/12"
                    >
                      <option value="">None</option>
                      {DOWN_PAYMENT_PCTS.map((pct) => (
                        <option key={pct} value={pct}>
                          {formatDownPaymentPct(pct)}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex shrink-0 items-center gap-2 text-xs text-slate-600">
                    <span className="font-semibold">Senior Discount</span>
                    <select
                      value={draft.senior_discount_pct ?? ''}
                      onChange={(e) =>
                        onChangeDraft({
                          ...draft,
                          senior_discount_pct: e.target.value === '' ? null : Number(e.target.value),
                        })
                      }
                      className="h-9 rounded-lg border border-slate-300/90 bg-white px-2 text-xs font-medium text-slate-900 transition-colors focus:border-[#084091] focus:outline-none focus:ring-3 focus:ring-[#084091]/12"
                    >
                      <option value="">None</option>
                      {SENIOR_DISCOUNT_PCTS.map((pct) => (
                        <option key={pct} value={pct}>
                          {formatSeniorDiscountPct(pct)}
                        </option>
                      ))}
                    </select>
                  </label>

                  {/* The same short rule closes the shares off from the count: the
                      line and its two gaps hold the 25px the margin alone kept. */}
                  <span
                    className="hidden h-6 w-px shrink-0 bg-slate-200 sm:block"
                    aria-hidden="true"
                  />

                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span>{draft.items.length} item(s)</span>
                    {quantityTotals && (
                      <>
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{quantityTotals}</span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </td>

            {showsTotals && (
              <td colSpan={spans.totals} className="px-4 py-3.5 text-right">
                {/* One row per printed line, four columns shared by both rows — the
                    labels right-aligned, the colon, the currency symbol and the digits —
                    so the two colons and the two amounts line up, as they do in the PDF.
                    Both lines print at the same size, so the discount reads as part of
                    the total rather than as a footnote under it. A quote that records no
                    quantity bills nothing, so the labels stand and the amounts are left
                    empty, in the table as on the page. */}
                <div
                  className={`inline-grid items-baseline gap-x-1.5 gap-y-1 ${
                    withoutQuantityAndNotes
                      ? 'grid-cols-[auto_auto]'
                      : 'grid-cols-[auto_auto_auto_auto]'
                  }`}
                >
                  {grandTotalLines.map((line) => {
                    const { symbol, digits } = splitCAD(formatCAD(line.amountCents));
                    return (
                      <Fragment key={line.label}>
                        <span className="text-right text-xs font-bold uppercase tracking-wide text-slate-600">
                          {line.label}
                        </span>
                        <span className="text-xs text-slate-600">:</span>
                        {!withoutQuantityAndNotes && (
                          <>
                            <span className="font-mono text-base font-bold tabular-nums text-[#2a6f3b]">
                              {symbol}
                            </span>
                            <span className="font-mono text-base font-bold tabular-nums text-[#2a6f3b]">
                              {digits}
                            </span>
                          </>
                        )}
                      </Fragment>
                    );
                  })}
                </div>
              </td>
            )}
            <td />
          </tr>
        </tfoot>
  );

  return (
    <div className="space-y-4">
      {/* Quote Header Metadata Bar */}
      <div className="ui-card p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="grid flex-1 grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="ui-label" htmlFor="quote-customer-name">
                Customer Name
              </label>
              <input
                id="quote-customer-name"
                type="text"
                maxLength={120}
                value={draft.customer_name}
                onChange={(e) => onChangeDraft({ ...draft, customer_name: e.target.value })}
                placeholder="First & Last Name"
                className="ui-input"
              />
            </div>

            <div>
              <label className="ui-label" htmlFor="quote-customer-address">
                Customer Address
              </label>
              <input
                id="quote-customer-address"
                type="text"
                maxLength={200}
                value={draft.customer_address}
                onChange={(e) => onChangeDraft({ ...draft, customer_address: e.target.value })}
                placeholder="Street, City, Postal Code"
                className="ui-input"
              />
            </div>

            <div>
              <label className="ui-label" htmlFor="quote-seller-name">
                Seller Name
              </label>
              <input
                id="quote-seller-name"
                type="text"
                maxLength={120}
                value={draft.seller_name}
                onChange={(e) => onChangeDraft({ ...draft, seller_name: e.target.value })}
                placeholder="First & Last Name"
                className="ui-input"
              />
            </div>

            <div>
              <label className="ui-label" htmlFor="quote-date">Quote Date</label>
              <input
                id="quote-date"
                type="date"
                value={draft.quote_date}
                onChange={(e) => onChangeDraft({ ...draft, quote_date: e.target.value })}
                className="ui-input font-mono"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* The kind this quote is, named on the card. Changing it is the act Clear Draft
                performs, so it clears the rows behind a confirmation (ADR-0021). */}
            {draft.kind !== null && (
              <button
                type="button"
                onClick={() => onRequestKindChange?.(isServiceQuote ? 'product' : 'service')}
                title={`This is a ${QUOTE_KIND_WORDS[quoteKind]}. Change it to a ${QUOTE_KIND_WORDS[isServiceQuote ? 'product' : 'service']} - the rows are cleared behind a confirmation.`}
                aria-label={`Change the kind of quote: ${QUOTE_KIND_WORDS[quoteKind]}`}
                className="inline-flex items-center gap-2 rounded-full border border-[#084091]/25 bg-[#eef4fc] px-3 py-1 text-[11px] font-semibold text-[#084091] transition-colors hover:border-[#084091]"
              >
                {QUOTE_KIND_WORDS[quoteKind]}
                <span className="font-normal text-[#084091]/70 underline">Change</span>
              </button>
            )}
            {draft.items.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={onClearDraftConfirmed}
                  className="ui-btn-secondary"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Clear Draft
                </button>
                {canExport && (
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={handleExportDraft}
                    className="ui-btn-secondary"
                  >
                    <FileText className="h-3.5 w-3.5 text-[#084091]" />
                    {exporting ? 'Exporting...' : 'Export PDF'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={issuing || hasAnySelectionError || withoutQuantityAndNotes}
                  onClick={handleIssueQuote}
                  title={
                    withoutQuantityAndNotes
                      ? 'Turn "Without quantity and notes" off to issue this quote: an issued Line is one that bills.'
                      : undefined
                  }
                  className="ui-btn-green border border-[#21572e] shadow-2xs disabled:border-slate-300"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {issuing ? 'Issuing Quote...' : 'Issue Quote'}
                </button>
              </>
            )}
          </div>
        </div>

        {draft.copiedFromQuoteNumber && (
          <div className="mt-3.5 flex items-center gap-2 border-t border-slate-100 pt-3 text-xs text-slate-600">
            <span className="rounded-full bg-[#eef4fc] px-2.5 py-0.5 font-semibold text-[#084091]">
              Copied from Quote {draft.copiedFromQuoteNumber}
            </span>
            <span>Prices refreshed from current Products and Colors tables.</span>
          </div>
        )}
      </div>

      {/* Warnings / Errors */}
      {hasAnySelectionError && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <div>
            <span className="font-semibold">Action required before issuing:</span> One or more
            items from the copied quote are no longer available or were deleted. Please select a
            replacement in the highlighted red cells below.
          </div>
        </div>
      )}

      {validationError && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>{validationError}</span>
        </div>
      )}

      {/* Working Quote Table */}
      <div className="ui-card overflow-hidden">
        {draft.items.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            {draft.kind === null ? (
              <>
                <h3 className="text-xl font-semibold text-slate-900">Start a Customer Quote</h3>
                <p className="mt-1.5 max-w-lg text-xs leading-relaxed text-slate-500">
                  A quote is one kind: the goods a customer buys, or the work you do for them.
                  Choose the table you are about to fill, and the instructions beside it are the
                  rules of that table. Changing the kind later clears the rows behind a
                  confirmation.
                </p>
                <div className="mt-6 grid w-full max-w-3xl gap-4 text-left sm:grid-cols-2">
                  <KindChoice
                    label="Quote products"
                    instructions={PRODUCT_TABLE_INSTRUCTIONS}
                    disabled={availableProducts.length === 0}
                    emptyHint="No available products found. Enable or add products in Products first."
                    onChoose={addProductRow}
                  />
                  <KindChoice
                    label="Quote services"
                    instructions={SERVICE_TABLE_INSTRUCTIONS}
                    disabled={availableServices.length === 0}
                    emptyHint="No service charged in Each is available. Add one in Services first."
                    onChoose={addServiceRow}
                  />
                </div>
              </>
            ) : (
              <>
                <h3 className="text-xl font-semibold text-slate-900">
                  {QUOTE_KIND_WORDS[quoteKind]}
                </h3>
                <p className="mt-1.5 max-w-lg text-xs leading-relaxed text-slate-500">
                  {isServiceQuote ? SERVICE_TABLE_INSTRUCTIONS : PRODUCT_TABLE_INSTRUCTIONS}
                </p>
                <button
                  type="button"
                  onClick={isServiceQuote ? addServiceRow : addProductRow}
                  disabled={isServiceQuote ? availableServices.length === 0 : availableProducts.length === 0}
                  className="ui-btn-primary mt-5 px-5 py-2.5 text-sm"
                >
                  <Plus className="h-4 w-4" />
                  {isServiceQuote ? 'Add service' : 'Add product'}
                </button>
                {isServiceQuote && availableServices.length === 0 && (
                  <p className="mt-3 text-xs font-medium text-red-600">
                    No service charged in Each is available. Add one in Services first.
                  </p>
                )}
                {!isServiceQuote && availableProducts.length === 0 && (
                  <p className="mt-3 text-xs font-medium text-red-600">
                    No available products found. Enable or add products in Products first.
                  </p>
                )}
              </>
            )}
          </div>
        ) : isServiceQuote ? (
          <div className="overflow-x-auto">
            <table className="ui-table-grid w-full min-w-max border-collapse text-left text-sm">
              {/* Each width is declared in `serviceTableColumns` and stated here on the column
                  itself, so the header and every cell beneath it take one width — and a row
                  merged across the columns has an edge to align its figures to. */}
              <colgroup>
                {serviceShownColumns.map((column) => (
                  <col key={column.key} className={column.width} />
                ))}
              </colgroup>
              <thead>
                <tr className="ui-table-head">
                  {serviceShownColumns.map((column) => (
                    <th
                      key={column.key}
                      className={`px-4 py-3 ${COLUMN_ALIGN[column.align]}`}
                      // A header states its own name; the one with no figure over it is the
                      // remove control, which says what it is for a reader who cannot see it.
                      {...(column.label === null ? { 'aria-label': 'Remove row' } : {})}
                    >
                      {column.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {serviceComputedRows.map((row, idx) => {
                  const { item, service } = row;
                  const missingService = item.service_id !== null && service === null;
                  return (
                    <tr
                      key={item.rowKey}
                      className="bg-white transition-colors hover:bg-slate-50/60"
                    >
                      <td className="px-4 py-3 text-center align-middle font-mono text-xs text-slate-500">
                        {idx + 1}
                      </td>

                      {/* The Service this Line quotes: a native picker over the Services that
                          are sold and complete, whether they charge in Each or by a measure. */}
                      <td className={`px-4 py-3 align-top text-left ${missingService ? 'bg-red-50' : ''}`}>
                        <div className="space-y-2">
                          <select
                            value={item.service_id ?? ''}
                            onChange={(e) =>
                              updateServiceRow(item.rowKey, {
                                service_id: e.target.value ? Number(e.target.value) : null,
                                // Another Service states another schedule, so the Charge the row
                                // picked is let go rather than carried onto a price it never held.
                                ceiling_qty: null,
                              })
                            }
                            aria-label="Service"
                            className={`w-full rounded-lg border px-2.5 py-2 text-left text-xs font-medium transition-colors focus:outline-none ${
                              missingService
                                ? 'border-red-500 bg-white text-red-800'
                                : 'border-slate-300/90 bg-white text-slate-900 focus:border-[#084091] focus:ring-3 focus:ring-[#084091]/12'
                            }`}
                          >
                            <option value="">-- Select service --</option>
                            {availableServices.map((option) => (
                              <option key={option.id} value={option.id}>
                                {servicePickerLabel(option)}
                              </option>
                            ))}
                          </select>

                          {missingService && (
                            <div className="text-[11px] font-semibold text-red-700">
                              Service &ldquo;#{item.service_id}&rdquo; is no longer available -
                              please select a replacement.
                            </div>
                          )}

                          {service && (
                            <div className={`${SECOND_LINE} gap-2.5`}>
                              <ProductThumbnail
                                imagePath={service.image_path}
                                alt={service.name}
                                sizeClass="h-9 w-9"
                              />
                              <span className="text-xs font-medium text-slate-800">
                                {service.name}
                              </span>
                            </div>
                          )}
                        </div>
                      </td>

                      {/* The Type is read, never offered: a Service holds exactly one. */}
                      <td className="px-4 py-3 align-top text-left text-xs font-medium text-slate-700">
                        {service ? serviceTypeLabel(service.type) : '—'}
                      </td>

                      {/* The price point that prices this job: one Price in Each, one Charge per
                          range otherwise, each identified by the ceiling that names it. A quote
                          that records no figure keeps the range and states no amount, in this
                          column as on the page. */}
                      <td
                        className={`px-4 py-3 align-top text-right font-mono text-xs text-slate-700 ${
                          row.missingCharge ? 'bg-red-50' : ''
                        }`}
                      >
                        {row.pricePoints.length > 1 ? (
                          <select
                            value={item.ceiling_qty ?? ''}
                            onChange={(e) =>
                              updateServiceRow(item.rowKey, {
                                ceiling_qty: e.target.value ? Number(e.target.value) : null,
                              })
                            }
                            aria-label="Price"
                            className={`w-full rounded-lg border px-2.5 py-2 text-right text-xs font-medium transition-colors focus:outline-none ${
                              row.missingCharge
                                ? 'border-red-500 bg-white text-red-800'
                                : 'border-slate-300/90 bg-white text-slate-900 focus:border-[#084091] focus:ring-3 focus:ring-[#084091]/12'
                            }`}
                          >
                            <option value="">-- Select charge --</option>
                            {row.pricePoints.map((point) => (
                              <option key={point.ceilingQty ?? 'each'} value={point.ceilingQty ?? ''}>
                                {withoutQuantityAndNotes
                                  ? point.rangeLabel ?? ''
                                  : point.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span>
                            {withoutQuantityAndNotes ? row.rangeLabel ?? '' : row.priceLabel}
                          </span>
                        )}
                        {row.missingCharge && (
                          <div className="mt-1 text-[11px] font-semibold text-red-700">
                            Pick the charge that prices this job.
                          </div>
                        )}
                      </td>

                      {serviceColumnShown('quantity', withoutQuantityAndNotes) && (
                        <td className="px-4 py-3 align-top text-right">
                          {/* A Service's count follows its measure (ADR-0022): a whole number of
                              times the work is done in Each, the crew that takes it in the
                              Worker-hour, and nothing at all by the foot or the square foot,
                              where the picked Charge is the whole of what the row bills. */}
                          {row.countKind === 'none' ? (
                            <span className="text-slate-300">{NO_QUANTITY}</span>
                          ) : (
                            <div className="ml-auto flex w-fit items-center justify-end gap-1.5">
                              <span
                                className="text-xs font-medium text-slate-600"
                                title={
                                  row.countKind === 'crew'
                                    ? 'The number of workers who take the job'
                                    : 'The count of times the work is done'
                                }
                              >
                                {row.countKind === 'crew'
                                  ? CREW_MARK
                                  : UNIT_WORDS.ea.quantityEntryLabel}
                              </span>
                              <input
                                type="number"
                                step="1"
                                min="1"
                                value={item.quantity_input}
                                onChange={(e) =>
                                  updateServiceRow(item.rowKey, { quantity_input: e.target.value })
                                }
                                placeholder="0"
                                aria-label={
                                  row.countKind === 'crew' ? 'Crew (workers)' : 'Quantity (ea)'
                                }
                                className="block w-24 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-right font-mono text-xs tabular-nums text-slate-900 focus:border-[#084091] focus:outline-none"
                              />
                            </div>
                          )}
                        </td>
                      )}

                      {serviceColumnShown('notes', withoutQuantityAndNotes) && (
                        <td className="px-4 py-3 align-top text-right">
                          <textarea
                            rows={2}
                            maxLength={500}
                            value={item.note_input}
                            onChange={(e) =>
                              updateServiceRow(item.rowKey, { note_input: e.target.value })
                            }
                            placeholder="What the work is (optional)"
                            aria-label="Service note"
                            className="ml-auto block w-[90%] resize-y rounded-md border border-slate-300 bg-white px-2 py-1.5 text-right text-xs leading-snug text-slate-800 placeholder:text-slate-400 focus:border-[#084091] focus:outline-none"
                          />
                        </td>
                      )}

                      {serviceColumnShown('total', withoutQuantityAndNotes) && (
                        <td className="px-4 py-3 align-top text-right font-mono text-sm font-semibold tabular-nums text-[#2a6f3b]">
                          {row.lineTotalCents > 0 ? (
                            <div>{formatCAD(row.lineTotalCents)}</div>
                          ) : (
                            <span className="block text-xs font-normal text-slate-300">$0.00</span>
                          )}
                        </td>
                      )}

                      <td className="px-4 py-3 align-top text-right">
                        <button
                          type="button"
                          onClick={() => removeRow(item.rowKey)}
                          className="inline-flex cursor-pointer items-center rounded-lg border border-red-200/80 bg-white p-1.5 text-red-600 hover:bg-red-50 transition-colors"
                          title="Remove line item"
                          aria-label="Remove line item"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>

              {renderQuoteFooter(
                { controls: serviceControlsSpan, totals: 1 },
                <button
                  type="button"
                  onClick={addServiceRow}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#084091] bg-white px-3.5 py-2 text-xs font-semibold text-[#084091] hover:bg-[#084091] hover:text-white transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add service
                </button>,
                true
              )}
            </table>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="ui-table-grid w-full min-w-max border-collapse text-left text-sm">
                <thead>
                  <tr className="ui-table-head">
                    <th className="px-4 py-3 text-left">#</th>
                    <th className="px-4 py-3 text-left">
                      Product
                      <PickerWidthFloor label={widthFloors.product} />
                    </th>
                    <th className="px-4 py-3 text-left">
                      Material Type
                      <PickerWidthFloor label={widthFloors.materialType} />
                    </th>
                    <th className="px-4 py-3 text-left">
                      Size
                      <PickerWidthFloor label={widthFloors.size} />
                    </th>
                    <th className="px-4 py-3 text-left">Components</th>
                    <th className="px-4 py-3 text-left">
                      Color
                      <PickerWidthFloor label={widthFloors.color} />
                    </th>
                    {showsMoneyColumns && (
                      <th className="px-4 py-3 text-right">Quantity</th>
                    )}
                    {showsNotesColumn && (
                      <th className="px-4 py-3 text-right">Notes</th>
                    )}
                    {showsMoneyColumns && (
                      <th className="px-4 py-3 text-right">Total Price</th>
                    )}
                    <th className="px-4 py-3 text-right" aria-label="Remove row" />
                  </tr>
                </thead>
                <tbody>
                  {computedRows.map((row, idx) => {
                    const { item, product, color, productMaterials, colorAvailable } = row;
                    const showProductDetails = Boolean(product && row.productUsable);
                    const showColorStage = showProductDetails || row.hasProductIssue;
                    // A Line reaches its quantity once nothing is left to choose: its Product
                    // offers no Colors, or the one it offers has been chosen and is sold. A
                    // Color issue still shows the column, so the row can say what to replace.
                    const showPricingAndLfStage =
                      (showProductDetails && (!row.colorRequired || colorAvailable)) ||
                      row.hasColorIssue;
                    // The Unit the Product sells in, as it is written on this row — or nothing at
                    // all, because the Product is Fixed Price and its Line has no quantity.
                    const unitWords = row.unit === null ? null : UNIT_WORDS[row.unit];
                    const rowPrice = priceWords(row.unit);
                    // What the catalog declares for this Product, and what the Line carries.
                    const declaredIds = product?.component_ids ?? [];
                    const componentsColumn = quoteComponentsColumnState(
                      declaredIds.length,
                      row.components.length
                    );

                    return (
                      <Fragment key={item.rowKey}>
                      <tr
                        className="bg-white transition-colors hover:bg-slate-50/60"
                      >
                        <td className="px-4 py-3 text-center align-middle font-mono text-xs text-slate-500">
                          {idx + 1}
                        </td>

                        {/* Step 1: Product selection & info */}
                        <td
                          className={`px-4 py-3 align-top text-left ${
                            row.hasProductIssue ? 'bg-red-50' : ''
                          }`}
                        >
                          <div className="space-y-2">
                            <select
                              value={item.product_id ?? ''}
                              onChange={(e) => {
                                const val = e.target.value ? Number(e.target.value) : null;
                                const next = val === null ? null : productById.get(val) ?? null;
                                updateRow(item.rowKey, {
                                  product_id: val,
                                  productIssue: null,
                                  // A Product with one Material Type answers that question itself.
                                  material_type: next ? soleMaterialTypeName(next.materials) : '',
                                  sizeResolution: noSizeResolution(),
                                  // Colors belong to the Product that was chosen, so the old
                                  // one does not travel to another Product's offer (ADR-0009).
                                  color_id: null,
                                  // Components are the old Product's; another one declares its own.
                                  components: [],
                                });
                              }}
                              className={`w-full rounded-lg border px-2.5 py-2 text-left text-xs font-medium transition-colors focus:outline-none ${
                                row.hasProductIssue
                                  ? 'border-red-500 bg-white text-red-800'
                                  : 'border-slate-300/90 bg-white text-slate-900 focus:border-[#084091] focus:ring-3 focus:ring-[#084091]/12'
                              }`}
                            >
                              <option value="">-- Select product --</option>
                              {availableProducts.map((p) => (
                                // Every product here has Material Types: a Preview is never offered.
                                <option key={p.id} value={p.id}>
                                  {productPickerLabel(p)}
                                </option>
                              ))}
                            </select>

                            {row.hasProductIssue && (
                              <div className="text-[11px] font-semibold text-red-700">
                                {row.productIsPreview ? (
                                  <>
                                    Product &ldquo;{product?.name ?? item.fallbackProductName}&rdquo; has
                                    no material types - a Preview cannot be quoted. Please select a
                                    replacement.
                                  </>
                                ) : row.colorsAllUnavailable || item.productIssue === 'no-colors' ? (
                                  // The server's own sentence, so the row says before the attempt
                                  // what issuing the Line would say after it (ADR-0013).
                                  <>{noAvailableColorsReason(product?.name ?? item.fallbackProductName ?? '')}</>
                                ) : (
                                  <>
                                    Product &ldquo;{item.fallbackProductName}&rdquo; is no longer
                                    available - please select a replacement.
                                  </>
                                )}
                              </div>
                            )}

                            {showProductDetails && product && (
                              <div className={`${SECOND_LINE} gap-2.5`}>
                                <ProductThumbnail
                                  imagePath={product.image_path}
                                  alt={product.name}
                                  sizeClass="h-9 w-9"
                                />
                                <span className="text-xs font-medium text-slate-800">
                                  {product.name}
                                </span>
                                {row.basePriceCents !== null && (
                                  <span className="font-mono text-[11px] text-slate-500">
                                    ({formatCAD(row.basePriceCents)}
                                    {rowPrice.suffix})
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </td>

                        {/* Step 1b: Material Type selection (options come from the selected product) */}
                        <td className="px-4 py-3 align-top text-left">
                          {showProductDetails && product ? (
                            productMaterials.length > 0 ? (
                              <select
                                value={item.material_type}
                                onChange={(e) => {
                                  updateRow(item.rowKey, {
                                    material_type: e.target.value,
                                    sizeResolution: noSizeResolution(),
                                  });
                                }}
                                className={`w-full rounded-lg border px-2.5 py-2 text-left text-xs font-medium transition-colors focus:outline-none ${
                                  row.hasMaterialIssue
                                    ? 'border-red-500 bg-white text-red-800'
                                    : 'border-slate-300/90 bg-white text-slate-900 focus:border-[#084091] focus:ring-3 focus:ring-[#084091]/12'
                                }`}
                              >
                                <option value="">-- Select material type --</option>
                                {productMaterials.map((m) => (
                                  <option key={m.id} value={m.name}>
                                    {m.name}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span className="block text-xs text-slate-400">
                                No materials defined for this product
                              </span>
                            )
                          ) : (
                            <span className="block text-xs text-slate-400">Select product first</span>
                          )}
                        </td>

                        {/* Step 1c: Size selection — exactly the sizes saved for the selected
                            material type. Required when the type has sizes; a type without
                            sizes says "No sizes defined" and quotes at its general price.
                            Sizes are added in the catalog, never from the quote. */}
                        <td
                          className={`px-4 py-3 align-top text-left ${
                            row.hasSizeIssue ? 'bg-red-50' : ''
                          }`}
                        >
                          {showColorStage ? (
                            row.selectedMaterial ? (
                              <div className="space-y-2">
                                {row.materialSizes.length > 0 ? (
                                  <>
                                    <select
                                      value={item.sizeResolution.size_id ?? ''}
                                      onChange={(e) => {
                                        const val = e.target.value ? Number(e.target.value) : null;
                                        const size =
                                          val !== null
                                            ? row.materialSizes.find((s) => s.id === val) ?? null
                                            : null;
                                        updateRow(item.rowKey, {
                                          sizeResolution: {
                                            size_id: val,
                                            sizeIssue: null,
                                            fallbackSizeLabel: size ? formatSizeLabel(size) : null,
                                          },
                                        });
                                      }}
                                      className={`w-full rounded-lg border px-2.5 py-2 text-left text-xs font-medium transition-colors focus:outline-none ${
                                        row.hasSizeIssue
                                          ? 'border-red-500 bg-white text-red-800'
                                          : 'border-slate-300/90 bg-white text-slate-900 focus:border-[#084091] focus:ring-3 focus:ring-[#084091]/12'
                                      }`}
                                    >
                                      <option value="">-- Select size --</option>
                                      {row.materialSizes.map((s) => (
                                        <option key={s.id} value={s.id}>
                                          {formatSizeLabel(s) ?? `#${s.id}`}
                                        </option>
                                      ))}
                                    </select>

                                    {row.hasSizeIssue && (
                                      <div className="text-[11px] font-semibold text-red-700">
                                        Size &ldquo;
                                        {item.sizeResolution.fallbackSizeLabel ?? `#${item.sizeResolution.size_id}`}
                                        &rdquo; no longer available, please select a new one.
                                      </div>
                                    )}

                                    {row.selectedSize && !row.hasSizeIssue && (
                                      <div className={`${SECOND_LINE} gap-2 pl-2.5`}>
                                        <span className="text-xs font-medium text-slate-800">
                                          {formatSizeLabel(row.selectedSize)}
                                        </span>
                                        <span className="font-mono text-[11px] text-slate-500">
                                          ({formatCAD(row.selectedSize.price_per_lf_cents)}
                                          {rowPrice.suffix})
                                        </span>
                                      </div>
                                    )}
                                  </>
                                ) : (
                                  <span className="block text-xs text-slate-400">
                                    No sizes defined
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span className="block text-xs text-slate-400">
                                Select material type first
                              </span>
                            )
                          ) : (
                            <span className="block text-xs text-slate-400">Select product first</span>
                          )}
                        </td>

                        {/* Step 1d: the Components this Product declares. A Product whose
                            catalog declaration is empty says so and offers no window, so
                            nothing opens onto nothing (ADR-0005). */}
                        <td className="px-4 py-3 align-top text-left">
                          {showProductDetails && product ? (
                            componentsColumn === 'none-declared' ? (
                              <span className="block text-xs text-slate-400">
                                No components defined
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setComponentsRowKey(item.rowKey)}
                                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors ${
                                  componentsColumn === 'added'
                                    ? 'border-[#2a6f3b]/40 bg-[#edf6f0] text-[#2a6f3b] hover:border-[#2a6f3b]'
                                    : 'border-[#084091] bg-white text-[#084091] hover:bg-[#084091] hover:text-white'
                                }`}
                                title="Add or adjust the components supplied with this product"
                              >
                                {componentsColumn === 'added' ? (
                                  quoteComponentsAddedLabel(row.components.length)
                                ) : (
                                  <>
                                    <Plus className="h-3 w-3" />
                                    Add components
                                  </>
                                )}
                              </button>
                            )
                          ) : (
                            <span className="block text-xs text-slate-400">Select product first</span>
                          )}
                        </td>

                        {/* Step 2: Color selection (hidden until product selected) */}
                        <td
                          className={`px-4 py-3 align-top text-left ${
                            row.hasColorIssue ? 'bg-red-50' : ''
                          }`}
                        >
                          {showColorStage ? (
                            !row.colorRequired && !row.hasColorIssue ? (
                              <span className="block text-xs text-slate-400">
                                {row.colorsAllUnavailable ? 'No available colors' : 'No colors defined'}
                              </span>
                            ) : (
                            <div className="space-y-2">
                              <select
                                value={item.color_id ?? ''}
                                onChange={(e) => {
                                  const val = e.target.value ? Number(e.target.value) : null;
                                  updateRow(item.rowKey, {
                                    color_id: val,
                                    colorIssue: null,
                                  });
                                }}
                                className={`w-full rounded-lg border px-2.5 py-2 text-left text-xs font-medium transition-colors focus:outline-none ${
                                  row.hasColorIssue
                                    ? 'border-red-500 bg-white text-red-800'
                                    : 'border-slate-300/90 bg-white text-slate-900 focus:border-[#084091] focus:ring-3 focus:ring-[#084091]/12'
                                }`}
                              >
                                <option value="">-- Select color --</option>
                                {row.colorOptions.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name}
                                  </option>
                                ))}
                              </select>

                              {row.hasColorIssue && (
                                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-red-700">
                                  {item.fallbackColorHex && (
                                    <span
                                      className="inline-block h-3 w-4 shrink-0 rounded border border-red-300"
                                      style={{ backgroundColor: item.fallbackColorHex }}
                                    />
                                  )}
                                  <span>
                                    Color &ldquo;{item.fallbackColorName}&rdquo; no longer available, please select a new one.
                                  </span>
                                </div>
                              )}

                              {colorAvailable && color && !row.hasColorIssue && (
                                <div className={`${SECOND_LINE} gap-2.5`}>
                                  <span
                                    className="inline-block h-4 w-6 shrink-0 rounded border border-slate-200"
                                    style={{ backgroundColor: color.hex_code }}
                                  />
                                  <span className="text-xs font-medium text-slate-800">
                                    {color.name}
                                  </span>
                                </div>
                              )}
                            </div>
                            )
                          ) : (
                            <span className="block text-xs text-slate-400">
                              Select product first
                            </span>
                          )}
                        </td>

                        {/* Step 3: Unit + quantity input — or neither, for a Fixed Price Line */}
                        {showsMoneyColumns && (
                          <td className="px-4 py-3 align-top text-right">
                            {showPricingAndLfStage && unitWords ? (
                              <div className="ml-auto flex w-fit items-center justify-end gap-1.5">
                                {/* What the Product is sold in, said rather than offered:
                                    a Line may not bill in a measure its Product does not. */}
                                <span
                                  className="text-xs font-medium text-slate-600"
                                  title={`This product is sold in ${unitWords.choice}`}
                                >
                                  {unitWords.quantityEntryLabel}
                                </span>
                                <input
                                  type="number"
                                  step={unitWords.whole ? '1' : '0.01'}
                                  min={unitWords.whole ? '1' : '0.01'}
                                  value={item.quantity_input}
                                  onChange={(e) =>
                                    updateRow(item.rowKey, { quantity_input: e.target.value })
                                  }
                                  placeholder={unitWords.whole ? '0' : '0.00'}
                                  aria-label={`Quantity (${unitWords.symbol})`}
                                  className="block w-24 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-right font-mono text-xs tabular-nums text-slate-900 focus:border-[#084091] focus:outline-none"
                                />
                              </div>
                            ) : (
                              // Nothing multiplies a Fixed Price Line, so it shows no quantity
                              // and invites none to be typed (ADR-0011).
                              <span
                                className="block text-xs text-slate-300"
                                title={
                                  showPricingAndLfStage
                                    ? 'This product is sold at a fixed price'
                                    : undefined
                                }
                              >
                                {NO_QUANTITY}
                              </span>
                            )}
                          </td>
                        )}

                        {/* Step 3b: Notes — per-line note, printed as-is (empty stays empty) */}
                        {showsNotesColumn && (
                          <td className="px-4 py-3 align-top text-left">
                            <textarea
                              rows={2}
                              maxLength={500}
                              value={item.note_input}
                              onChange={(e) =>
                                updateRow(item.rowKey, { note_input: e.target.value })
                              }
                              placeholder="Note (optional)"
                              aria-label="Additional note"
                              className="ml-auto block w-[90%] resize-y rounded-md border border-slate-300 bg-white px-2 py-1.5 text-right text-xs leading-snug text-slate-800 placeholder:text-slate-400 focus:border-[#084091] focus:outline-none"
                            />
                          </td>
                        )}

                        {/* Step 3c: Line Total */}
                        {showsMoneyColumns && (
                          <td className="px-4 py-3 align-top text-right font-mono text-sm font-semibold tabular-nums text-[#2a6f3b]">
                            {showPricingAndLfStage && row.lineTotalCents > 0 ? (
                              <div>{formatCAD(row.lineTotalCents)}</div>
                            ) : (
                              <span className="block text-xs font-normal text-slate-300">
                                $0.00
                              </span>
                            )}
                          </td>
                        )}

                        <td className="px-4 py-3 align-top text-right">
                          <button
                            type="button"
                            onClick={() => removeRow(item.rowKey)}
                            className="inline-flex cursor-pointer items-center rounded-lg border border-red-200/80 bg-white p-1.5 text-red-600 hover:bg-red-50 transition-colors"
                            title="Remove line item"
                            aria-label="Remove line item"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>

                      {/* The Components this Product carries, one row each beneath it. A
                          Component reads as part of the Product above it: indented, tinted,
                          and marked with a left accent. It is adjusted on its own row — the
                          window is how Components are added and removed, not the only way to
                          change one — and it carries no note (GLOSSARY), so that cell shows a
                          muted dash and takes no typing. No cell here wraps a note, so every
                          column is centred on the row's own height: the word that says why a
                          part cannot be sold, set under the Color, deepens the row for the
                          name, the pickers and the amount alike. */}
                      {row.components.map((component, index) => {
                        const componentProduct = component.product;
                        const componentMaterials = componentProduct?.materials ?? [];
                        const componentMaterial = component.material;
                        const componentSizes = componentMaterial?.sizes ?? [];
                        const componentUnitWords =
                          component.unit === null ? null : UNIT_WORDS[component.unit];
                        const componentName = componentNameLabel(
                          componentProduct,
                          component.component.fallbackProductName,
                          component.component.product_id
                        );
                        const canChooseMaterial =
                          componentProduct !== null && componentMaterials.length > 0;
                        // A Component whose own Product cannot be sold — Unavailable, a Preview
                        // or gone — offers no edit that could make it priceable, so its row
                        // says why and closes, exactly as the window does with such a row.
                        const editable = component.status === 'available';

                        return (
                          <tr
                            key={`${item.rowKey}-component-${index}`}
                            className="ui-table-subrow bg-slate-50/80 text-slate-600"
                          >
                            {/* Unnumbered: the first column counts Products, as the footer does. */}
                            <td className="border-l-[3px] border-l-[#084091]/35 px-4 py-2 align-middle text-left" />

                            <td className="px-4 py-2 pl-8 align-middle text-left">
                              <div className="space-y-1">
                                {/* The price state reads beside the name, so a Component keeps to
                                    one line and leaves a reason, when it has one, beneath. */}
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-medium text-slate-800">
                                    {componentName}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={!editable}
                                    onClick={() =>
                                      updateComponent(item.rowKey, index, {
                                        in_total: !component.inTotal,
                                      })
                                    }
                                    aria-pressed={component.inTotal}
                                    title="Whether this Component is charged on top of its Product"
                                    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                                      component.inTotal
                                        ? 'border-[#2a6f3b]/40 bg-[#edf6f0] text-[#2a6f3b]'
                                        : 'border-slate-300 bg-white text-slate-500 hover:border-slate-400'
                                    }`}
                                  >
                                    {inTotalPillLabel(component.inTotal)}
                                  </button>
                                </div>
                                {component.status !== 'available' && (
                                  <span className="block text-[10px] font-semibold text-red-700">
                                    {component.status === 'deleted'
                                      ? 'No longer in the catalog'
                                      : component.status === 'undeclared'
                                        ? 'No longer declared for this Product'
                                        : component.status === 'no-colors'
                                          ? 'No available colors - every Color it offers is withheld'
                                          : productStatusLabel(component.status)}
                                  </span>
                                )}
                              </div>
                            </td>

                            <td className="px-4 py-2 align-middle text-left">
                              {canChooseMaterial ? (
                                <select
                                  value={componentMaterial ? component.component.material_type : ''}
                                  disabled={!editable}
                                  onChange={(e) =>
                                    updateComponent(
                                      item.rowKey,
                                      index,
                                      withComponentMaterialType(component.component, e.target.value)
                                    )
                                  }
                                  aria-label={`Material Type for ${componentName}`}
                                  className="w-full rounded-md border border-slate-300/90 bg-white px-2 py-1 text-left text-xs font-medium text-slate-900 focus:border-[#084091] focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                                >
                                  <option value="">-- Select material type --</option>
                                  {componentMaterials.map((material) => (
                                    <option key={material.id} value={material.name}>
                                      {material.name}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span className="block text-xs text-slate-400">—</span>
                              )}
                            </td>

                            <td className="px-4 py-2 align-middle text-left">
                              {componentMaterial && componentSizes.length > 0 ? (
                                <select
                                  value={component.component.size_id ?? ''}
                                  disabled={!editable}
                                  onChange={(e) =>
                                    updateComponent(item.rowKey, index, {
                                      size_id: e.target.value ? Number(e.target.value) : null,
                                    })
                                  }
                                  aria-label={`Size for ${componentName}`}
                                  className="w-full rounded-md border border-slate-300/90 bg-white px-2 py-1 text-left text-xs font-medium text-slate-900 focus:border-[#084091] focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                                >
                                  <option value="">-- Select size --</option>
                                  {componentSizes.map((size) => (
                                    <option key={size.id} value={size.id}>
                                      {formatSizeLabel(size) ?? `#${size.id}`}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span className="block text-xs text-slate-400">
                                  {componentMaterial ? 'No sizes' : '—'}
                                </span>
                              )}
                            </td>

                            <td
                              className="px-4 py-2 align-middle text-left text-xs text-slate-400"
                              title="A quote is one level deep: a Component's own Components stay out of it"
                            >
                              —
                            </td>

                            <td className="px-4 py-2 align-middle text-left">
                              {componentProduct ? (
                                component.colorOptions.length === 0 ? (
                                  // The part's own offer is empty: every Color it offers is
                                  // withheld, which is not the same as offering none (ADR-0013).
                                  <span className="block text-xs text-slate-400">
                                    {component.status === 'no-colors'
                                      ? 'No available colors'
                                      : 'No colors defined'}
                                  </span>
                                ) : (
                                  <select
                                    value={component.component.color_id ?? ''}
                                    disabled={!editable}
                                    onChange={(e) =>
                                      updateComponent(item.rowKey, index, {
                                        color_id: e.target.value ? Number(e.target.value) : null,
                                      })
                                    }
                                    aria-label={`Color for ${componentName}`}
                                    className="w-full rounded-md border border-slate-300/90 bg-white px-2 py-1 text-left text-xs font-medium text-slate-900 focus:border-[#084091] focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                                  >
                                    <option value="">-- Select color --</option>
                                    {component.colorOptions.map((color) => (
                                      <option key={color.id} value={color.id}>
                                        {color.name}
                                      </option>
                                    ))}
                                  </select>
                                )
                              ) : (
                                <span className="block text-xs text-slate-400">—</span>
                              )}
                              {component.color && component.color.is_available !== 1 && (
                                <span className="mt-1 block text-[10px] font-semibold text-red-700">
                                  {component.color.name} no longer available
                                </span>
                              )}
                              {/* A Color the catalog has lost: the copy kept the name it was
                                  sold under, so the row says what to replace. */}
                              {!component.color && component.component.fallbackColorName && (
                                <span className="mt-1 block text-[10px] font-semibold text-red-700">
                                  {component.component.fallbackColorName} no longer available
                                </span>
                              )}
                            </td>

                            {showsMoneyColumns && (
                              <td className="px-4 py-2 align-middle text-right">
                                {componentUnitWords === null ? (
                                  // A Fixed Price part has no quantity to type, and shows none.
                                  <span
                                    className="block text-xs text-slate-300"
                                    title="This component is sold at a fixed price"
                                  >
                                    {NO_QUANTITY}
                                  </span>
                                ) : (
                                  <div className="ml-auto flex w-fit items-center justify-end gap-1.5">
                                    {/* A Component is a Product: its own Unit, said the same way. */}
                                    <span
                                      className="text-[11px] font-medium text-slate-600"
                                      title={`This component is sold in ${componentUnitWords.choice}`}
                                    >
                                      {componentUnitWords.quantityEntryLabel}
                                    </span>
                                    <input
                                      type="number"
                                      step={componentUnitWords.whole ? '1' : '0.01'}
                                      min={componentUnitWords.whole ? '1' : '0.01'}
                                      value={component.component.quantity_input}
                                      disabled={!editable}
                                      onChange={(e) =>
                                        updateComponent(item.rowKey, index, {
                                          quantity_input: e.target.value,
                                        })
                                      }
                                      placeholder={componentUnitWords.whole ? '0' : '0.00'}
                                      aria-label={`Quantity for ${componentName}`}
                                      className="block w-20 rounded-md border border-slate-300 bg-white px-2 py-1 text-right font-mono text-xs tabular-nums text-slate-900 focus:border-[#084091] focus:outline-none disabled:bg-slate-100 disabled:text-slate-400"
                                    />
                                  </div>
                                )}
                              </td>
                            )}

                            {/* The Notes column reads to the right edge, so a Component's dash
                                sits where its Product's note above it ends. */}
                            {showsNotesColumn && (
                              <td
                                className="px-4 py-2 align-middle text-right text-xs text-slate-400"
                                title="A Component carries no note"
                              >
                                —
                              </td>
                            )}

                            {showsMoneyColumns && (
                              <td className="px-4 py-2 align-middle text-right">
                                <span
                                  className={`font-mono text-xs tabular-nums ${
                                    component.inTotal ? 'text-[#2a6f3b]' : 'text-slate-400'
                                  }`}
                                >
                                  {formatCAD(component.totalCents)}
                                </span>
                              </td>
                            )}

                            <td className="px-4 py-2 align-middle text-right" />
                          </tr>
                        );
                      })}
                      </Fragment>
                    );
                  })}
                </tbody>

                {renderQuoteFooter(
                  { controls: controlsSpan, totals: totalsSpan },
                  <button
                    type="button"
                    onClick={addProductRow}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#084091] bg-white px-3.5 py-2 text-xs font-semibold text-[#084091] hover:bg-[#084091] hover:text-white transition-colors"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add product
                  </button>,
                  anyRowReachedPricing
                )}
              </table>
            </div>
          </>
        )}
      </div>

      {/* Components are added and removed in this window, one Product Line at a time. */}
      {componentsTarget && (
        <QuoteComponentsModal
          productName={componentsTarget.product.name}
          declared={componentsTarget.declared}
          existing={componentsTarget.existing}
          colors={colors}
          onConfirm={(components) => {
            updateRow(componentsTarget.rowKey, { components });
            setComponentsRowKey(null);
          }}
          onCancel={() => setComponentsRowKey(null)}
        />
      )}
    </div>
  );
}
