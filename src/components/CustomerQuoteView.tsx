import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Info,
  Package,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Wrench,
} from 'lucide-react';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { DOWN_PAYMENT_PCTS, formatDownPaymentPct } from '../../shared/downPayment.ts';
import { offeredColors, quotableColors } from '../../shared/productColor.ts';
import { isQuotableProduct } from '../../shared/preview.ts';
import { DEFAULT_QUOTE_KIND, QUOTE_KIND_WORDS } from '../../shared/quoteKind.ts';
import {
  isQuotableService,
  isServicePreview,
  servicePricePoint,
  servicePricePoints,
  serviceTypeLabel,
} from '../../shared/service.ts';
import {
  CREW_MARK,
  serviceLineCountKind,
  serviceLineTotalCents,
} from '../../shared/serviceLine.ts';
import { goodBilledCents, withIncludeInPrice } from '../../shared/serviceGoods.ts';
import {
  SENIOR_DISCOUNT_PCTS,
  formatSeniorDiscountPct,
  seniorDiscountLines,
} from '../../shared/seniorDiscount.ts';
import { noSizeResolution } from '../../shared/size.ts';
import { footerQuantityLines, type FooterQuoteRow } from '../../shared/quoteFooter.ts';
import {
  formatQuantityTotals,
  NO_QUANTITY,
  priceWords,
  UNIT_WORDS,
  type QuoteLineUnit,
} from '../../shared/unit.ts';
import type {
  IssuedQuoteDetail,
  MetalColor,
  MetalProduct,
  QuoteDraftComponent,
  QuoteDraftProductLine,
  QuoteDraftServiceGood,
  QuoteDraftServiceLine,
  QuoteDraftState,
  QuoteKind,
  QuotePayload,
  QuotePayloadLine,
  QuotePayloadServiceGood,
  Service,
} from '../types';
import { apiFetch, downloadProtectedFile } from '../utils/api';
import { componentCountLabel } from '../utils/components';
import { downloadBlobResponse, formatCAD, splitCAD } from '../utils/format';
import { computeProductRows, productRowRefusal, type ProductRowCatalog } from '../utils/productRows';
import { pickerWidthFloors, servicePickerLabel, servicePickerWidthFloors } from '../utils/quotePickerWidths';
import { SECOND_LINE } from '../utils/secondLine';
import {
  SERVICE_TABLE_COLUMNS,
  serviceColumnShown,
  serviceGoodsRowSpans,
} from '../utils/serviceTableColumns';
import { PickerWidthFloor, ProductLineTable } from './ProductLineTable';
import { ProductThumbnail } from './ProductThumbnail';
import { QuoteComponentsModal } from './QuoteComponentsModal';
import { ServiceGoodsModal } from './ServiceGoodsModal';
import { ServiceGoodsRows, type ServiceGoodRow } from './ServiceGoodsRows';

/** How a Service table column states its figures: left for words, right for money and counts. */
const COLUMN_ALIGN = { left: 'text-left', right: 'text-right', center: 'text-center' } as const;

/**
 * Whether the catalog sells this Service as it stands: in stock, and with something to bill with
 * — a Price in Each, or the Charges a measure-charged Service states (ADR-0018, ADR-0022).
 */
function quotableNow(service: Service): boolean {
  return isQuotableService(service, service.is_available === 1);
}

/**
 * A Service Line's Price per Unit using the document's amount (ADR-0028) — `($250.00/ea)`,
 * `($340.00/wh)` — stated beside the Service's name in this creation table where the Line's
 * count multiplies its amount. The document and issued window place it beneath the name. A
 * measure-charged Line bills its picked Charge whole, so it states none; the caller also
 * withholds the line on an Empty invoice.
 */
function servicePriceLineText(cents: number | null, unit: QuoteLineUnit): string | null {
  if (cents === null || serviceLineCountKind(unit) === 'none') return null;
  return `(${formatCAD(cents)}${priceWords(unit).suffix})`;
}

/** What the chosen table asks of the seller, repeated over its empty state. */
const PRODUCT_TABLE_INSTRUCTIONS =
  'The goods a customer buys. On each line: the product, its material type, size, color and quantity.';

/**
 * What the Service table asks, which is not what the Product table asks: a Service carries no
 * Material Type, Size or Color, and its amount is the catalog's, so there is no rate to type —
 * only the Charge range that prices the job, picked in the Quantity column, and the count its
 * measure asks for (ADR-0027).
 */
const SERVICE_TABLE_INSTRUCTIONS =
  'The work you do for them. On each line: the service, the charge range that prices it, and the count where its measure asks for one.';

/**
 * The one rule both choices sit under, read before the choice rather than after it: the kind is
 * taken once, and the other table is reached by clearing the draft (ADR-0021). This is guidance,
 * not an error, so it wears the screen's neutral colors rather than a warning's amber.
 */
const KIND_TAKEN_ONCE_NOTE =
  'One quote has one kind. To change it later, Go Back clears the current draft.';

/** One large, single-click choice on the screen that starts a Customer Quote. */
function KindChoice({
  label,
  description,
  details,
  icon,
  disabled,
  emptyHint,
  onChoose,
}: {
  label: string;
  description: string;
  details: string;
  icon: ReactNode;
  disabled: boolean;
  emptyHint: string;
  onChoose: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onChoose}
      disabled={disabled}
      aria-label={disabled ? `${label}. ${emptyHint}` : `${label}. Start quote`}
      className="group ui-choice-card"
    >
      <span
        aria-hidden="true"
        className="ui-icon-tile h-12 w-12"
      >
        {icon}
      </span>
      <span className="mt-5 block font-display text-xl font-bold tracking-tight text-slate-900">
        {label}
      </span>
      <span className="mt-2 block text-sm leading-6 text-slate-600">{description}</span>
      <span className="mt-4 block text-xs leading-5 text-slate-500">{details}</span>
      <span className="mt-auto block pt-6">
        {disabled ? (
          <span className="block rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs leading-5 text-slate-500">
            {emptyHint}
          </span>
        ) : (
          <span className="flex items-center justify-between border-t border-slate-100 pt-4 text-sm font-semibold text-[#084091]">
            Start quote
            <ArrowRight
              aria-hidden="true"
              className="h-4 w-4 transition-transform duration-200 group-hover:translate-x-1"
            />
          </span>
        )}
      </span>
    </button>
  );
}

/** The whole screen before a kind exists: one decision, with no quote form or table behind it. */
function QuoteKindSelector({
  productsAvailable,
  servicesAvailable,
  onChooseProduct,
  onChooseService,
}: {
  productsAvailable: boolean;
  servicesAvailable: boolean;
  onChooseProduct: () => void;
  onChooseService: () => void;
}) {
  return (
    <section
      aria-labelledby="quote-kind-title"
      className="ui-card relative mx-auto max-w-5xl overflow-hidden"
    >
      <div className="relative px-5 py-9 sm:px-8 sm:py-12 lg:px-12">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#084091]">
            Start a Customer Quote
          </p>
          <h2
            id="quote-kind-title"
            className="mt-2 text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl"
          >
            What are you quoting?
          </h2>
          <p className="mt-2 text-sm leading-6 text-slate-500">
            Choose a kind to add the first line.
          </p>
        </div>

        <div className="mx-auto mt-8 grid max-w-4xl gap-5 md:grid-cols-2">
          <KindChoice
            label={QUOTE_KIND_WORDS.product}
            description="The goods a customer buys."
            details="Each line: product, material type, size, color and quantity."
            icon={<Package className="h-6 w-6" />}
            disabled={!productsAvailable}
            emptyHint="No available products found. Enable or add products in Products first."
            onChoose={onChooseProduct}
          />
          <KindChoice
            label={QUOTE_KIND_WORDS.service}
            description="The work you do, with any products used beneath each service."
            details="Each line: service, charge range, and the count its measure asks for."
            icon={<Wrench className="h-6 w-6" />}
            disabled={!servicesAvailable}
            emptyHint="No service charged in Each is available. Add one in Services first."
            onChoose={onChooseService}
          />
        </div>

        <div className="mx-auto mt-7 flex max-w-2xl items-start justify-center gap-2 text-slate-500">
          <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
          <p className="text-center text-xs leading-5">{KIND_TAKEN_ONCE_NOTE}</p>
        </div>
      </div>
    </section>
  );
}

/**
 * What one good beneath a Service adds to the Grand Total, read through the shared rule: its own
 * amount when it is Include in Price, and each of its parts' own amounts beside it — a part
 * counting only inside a good that does.
 */
function goodCents(row: ServiceGoodRow): number {
  return goodBilledCents({
    in_total: row.item.in_total,
    cents: row.lineTotalCents,
    components: row.components.map((component) => ({
      in_total: component.inTotal,
      cents: component.totalCents,
    })),
  });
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
  /**
   * Whether the seller may read the Issued Quotes archive. The issued quote's own PDF is
   * served by an endpoint that requires it, so a Save that issues downloads that PDF only
   * when this holds — otherwise no PDF is downloaded rather than a draft-stamped one.
   */
  canViewIssued?: boolean;
  onQuoteIssued: (detail: IssuedQuoteDetail) => void;
  onClearDraftConfirmed: () => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export function CustomerQuoteView({
  draft,
  onChangeDraft,
  products,
  colors,
  services = [],
  canExport = true,
  canViewIssued = false,
  onQuoteIssued,
  onClearDraftConfirmed,
  onNotify,
}: CustomerQuoteViewProps) {
  const [saving, setSaving] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  // The Product Line whose Components window is open, by rowKey; null while it is closed.
  const [componentsRowKey, setComponentsRowKey] = useState<string | null>(null);
  // The Service Line whose goods window is open, by rowKey; null while it is closed. A Service
  // Line's goods are added in a window of their own rather than on its row, because the row has
  // no column for a Product's Material Type, Size or Color (ADR-0021).
  const [goodsRowKey, setGoodsRowKey] = useState<string | null>(null);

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

  // The footer's Empty invoice switch: its Lines record neither quantity nor note, so the
  // columns that would hold them — and the Total Price they feed — are not shown at all, nothing is
  // billed, and the draft export prints those columns empty. On the Service table the Quantity
  // column stands (ADR-0027): it holds the Charge picker a measure-charged Line is priced
  // from, which the server asks for whether or not the quote records a quantity, so the switch
  // leaves the column and the row draws only its picker in it. Every other column is filled by
  // the same rules as always, and the quote cannot be issued while the switch is on: an issued
  // Line is one that bills.
  const emptyInvoice = draft.empty_invoice === true;

  // The kind this draft is: the one it records, or the product kind — the table a draft holding
  // none starts — so neither the draft nor a payload travels without one (ADR-0021).
  const quoteKind: QuoteKind = draft.kind ?? DEFAULT_QUOTE_KIND;
  const isServiceQuote = quoteKind === 'service';

  // The Services the Service table can price: in stock, and with something to bill with — a
  // Price in Each, or the Charges a measure-charged Service states (ADR-0018, ADR-0022).
  const availableServices = useMemo(() => services.filter(quotableNow), [services]);
  // What the Service table's two pickers can put in their columns, longest first: the floor each
  // column is held to, read from the catalog rather than from the rows' current choices.
  const serviceWidthFloors = servicePickerWidthFloors(availableServices);
  // Every Service the catalog holds, whatever state it is in: a row a copy handed back has to
  // name the work the customer bought — and state what is wrong with it — rather than reading as
  // a Service that never existed. Whether a row may be quoted is asked of the row itself.
  const serviceById = useMemo(
    () => new Map(services.map((service) => [service.id, service])),
    [services]
  );

  // What issuing and exporting both send: the kind, the header as the card holds it, and the
  // Lines the table priced. Only the draft export records the switch, so only it passes one.
  const quotePayload = (
    items: QuotePayloadLine[],
    emptyInvoiceOnPayload = false
  ): QuotePayload => ({
    kind: quoteKind,
    quote_date: draft.quote_date,
    customer_name: draft.customer_name.trim() || null,
    customer_address: draft.customer_address.trim() || null,
    seller_name: draft.seller_name.trim() || null,
    down_payment_pct: draft.down_payment_pct,
    senior_discount_pct: draft.senior_discount_pct,
    ...(emptyInvoiceOnPayload ? { empty_invoice: true } : {}),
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
      // The goods a job uses join the Line through the `Products & Components` window, one
      // chosen Product at a time (ADR-0021).
      products: [],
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

  /**
   * What a row stops saying once the seller has answered what a copy raised: re-picking the
   * Service, or the Charge that prices it, settles the row on today's catalog.
   */
  const answeredCopyIssues: Partial<QuoteDraftServiceLine> = {
    serviceIssue: null,
    chargeIssue: null,
    carriedAmountCents: null,
    carriedRange: null,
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

  // A Service Line's goods are chosen in a window and written back as one list: the goods the
  // window confirmed are the goods the Line carries, so a Product removed there is removed here.
  const setServiceGoods = (rowKey: string, products: QuoteDraftServiceGood[]) => {
    setValidationError(null);
    updateServiceRow(rowKey, { products });
  };

  // Moving a good into or out of the price takes its parts with it: nothing inside a row that is
  // out of the price may be in it (GLOSSARY: Include in Price).
  const toggleGoodInTotal = (serviceRowKey: string, goodRowKey: string) => {
    setValidationError(null);
    const line = serviceLines.find((candidate) => candidate.rowKey === serviceRowKey);
    if (!line) return;
    updateServiceRow(serviceRowKey, {
      products: line.products.map((good) =>
        good.rowKey === goodRowKey ? withIncludeInPrice(good, !good.in_total) : good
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

  // The catalog a Product row is read against: every row is priced from it, so a row whose
  // picker changes answers for the Product just chosen.
  const rowCatalog = useMemo<ProductRowCatalog>(
    () => ({ productById, colorById, colors, availableColors }),
    [productById, colorById, colors, availableColors]
  );

  // The Product table's rows, priced as the seller types — the same walk that prices the goods
  // a Service Line carries, so a good bills with the arithmetic a product quote bills with.
  const computedRows = useMemo(
    () => computeProductRows(productLines, rowCatalog),
    [productLines, rowCatalog]
  );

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
        // A Charge the catalog has dropped cannot be picked from a picker that no longer offers
        // it, so the row states the amount the quote carries instead — the one figure a copy
        // takes from the archive (ADR-0022), kept until the seller re-picks.
        const carriedAmountCents = item.carriedAmountCents ?? null;
        const carried =
          item.chargeIssue === 'dropped' && carriedAmountCents !== null && item.ceiling_qty !== null
            ? {
                ceilingQty: item.ceiling_qty,
                priceCents: carriedAmountCents,
                rangeLabel: item.carriedRange ?? null,
              }
            : null;
        // The point that prices the row: the one the seller picked, or the only one on offer — a
        // Service holding a single Charge has nothing to choose between. A row whose Charge the
        // catalog has dropped prices from the amount it carries and from nothing else: settling
        // it on the one Charge that survives would bill a price nobody chose.
        const pickedPoint =
          carried !== null
            ? null
            : ((service ? servicePricePoint(service, item.ceiling_qty) : null) ??
              (pricePoints.length === 1 ? pricePoints[0] : null));
        const pickedCeiling = pickedPoint?.ceilingQty ?? null;
        const lineTotal =
          service && (pickedPoint !== null || carried !== null)
            ? serviceLineTotalCents({
                unit: service.unit,
                pricePerUnitCents: carried === null ? service.price_cents : null,
                // The Charge the catalog holds, or the one the quote carries standing in for it:
                // both are read by the one expression the server stores.
                charges:
                  carried === null
                    ? service.charges
                    : [{ ceiling_qty: carried.ceilingQty, price_cents: carried.priceCents }],
                ceilingQty: carried === null ? pickedCeiling : carried.ceilingQty,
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
          carried,
          // Whether the catalog sells this Service as it stands: a copy may name one that is
          // withdrawn, or emptied of every amount until it is a Preview (ADR-0018).
          serviceUnquotable: service !== null && !quotableNow(service),
          // A row with a schedule to choose from bills nothing until the seller picks the Charge
          // that prices this job. A single Charge, or Each's one Price, is already the pick. The
          // table marks none of this: an unpicked Charge is not a mistake, so it is the button
          // that asks for one, in the sentence the server refuses the Line with.
          missingCharge:
            service !== null && countKind !== 'count' && pickedPoint === null && carried === null,
          lineTotalCents: lineTotal ?? 0,
          // The range the picked Charge covers, as the catalog writes it: what the Quantity
          // column's picker states, and what an issued quote keeps and prints (ADR-0022,
          // ADR-0027). No amount stands beside it — the amount answers to Total Price alone.
          rangeLabel: carried === null ? pickedPoint?.rangeLabel ?? null : carried.rangeLabel,
          // The amount the Line bills per unit, printed beside the Service's name in this table where the
          // count multiplies it (ADR-0028): an Each Service's own Price, or the picked
          // Charge's amount — the carried one while a dropped Charge stands in for it. A Line
          // by the foot or the square foot bills its Charge whole, with no count to multiply,
          // so it states none; and a row with no Charge picked yet states none either.
          pricePerUnitCents:
            service === null || countKind === 'none'
              ? null
              : countKind === 'count'
                ? service.price_cents
                : (carried?.priceCents ?? pickedPoint?.priceCents ?? null),
        };
      }),
    [serviceLines, serviceById]
  );

  // The goods each Service Line carries, priced by the same walk: a Product beneath a Service
  // bills as a Product Line bills, in its own Unit, and its Components bill beneath it.
  const serviceGoodsRows = useMemo(
    () =>
      new Map<string, ServiceGoodRow[]>(
        serviceLines.map((line) => [line.rowKey, computeProductRows(line.products ?? [], rowCatalog)])
      ),
    [serviceLines, rowCatalog]
  );

  const grandTotalCents = isServiceQuote
    ? serviceComputedRows.reduce(
        (acc, row) =>
          acc +
          row.lineTotalCents +
          // A good counts toward the Grand Total only when it is Include in Price, and a part of
          // it only inside a good that is (GLOSSARY).
          (serviceGoodsRows.get(row.item.rowKey) ?? []).reduce((sum, good) => sum + goodCents(good), 0),
        0
      )
    : computedRows.reduce((acc, r) => acc + r.lineTotalCents + r.componentsTotalCents, 0);
  // The green block's lines, from the module the PDF and the print sheet also read: the
  // Grand Total alone, or followed by the Senior Discount percentage and the reduced amount.
  const grandTotalLines = seniorDiscountLines(grandTotalCents, draft.senior_discount_pct ?? null);
  // The rows the bar reads, handed to the one rule the screen and the page share
  // (shared/quoteFooter): every Line and the Components supplied with it, each in its own Unit,
  // since 12 lf + 3 pieces is not 15 of anything. A Fixed Price Line has no measure, so it is
  // left out of the figures while still counting as an item, and a quote that records no
  // quantity bills in none. A Service Quote counts the Each its Charge bills and the goods the
  // Line carries; a crew counts none, being a composition of the work rather than an amount of
  // it, and a job priced whole has no count at all (ADR-0021, ADR-0022). A good counts whether or
  // not its cost sits inside the Service's amount: the bar adds measures, not money, exactly as
  // the page's bar does.
  const footerRows: readonly FooterQuoteRow[] = isServiceQuote
    ? serviceComputedRows.flatMap((row) => [
        ...(row.countKind === 'count' ? [{ quantity: row.quantity, unit: 'ea' as const }] : []),
        ...(serviceGoodsRows.get(row.item.rowKey) ?? []),
      ])
    : computedRows;
  const quantityTotals = emptyInvoice
    ? ''
    : formatQuantityTotals(footerQuantityLines(footerRows));
  // The bar's count, for a Service Quote: the Services themselves, and the goods beneath them —
  // every Product a Line carries plus the Components supplied under each, matching the page's
  // count of the rows standing below the first level. A Product Quote keeps its own count of
  // Lines, Components not among them.
  const serviceCount = isServiceQuote ? serviceLines.length : 0;
  const goodsCount = isServiceQuote
    ? serviceLines.reduce(
        (sum, line) =>
          sum +
          (line.products ?? []).length +
          (line.products ?? []).reduce((s, good) => s + (good.components ?? []).length, 0),
        0
      )
    : 0;
  // A row whose Service is gone closes the door it would send a broken Line through. A row that
  // has simply not picked the Charge that prices it is left to the sentence the button gives: a
  // Charge nobody has chosen yet is not marked in red, exactly as a Size nobody has chosen yet is
  // not marked on a Product's row.
  const hasAnySelectionError = isServiceQuote
    ? serviceComputedRows.some((row) => {
        // A Service a copy could not re-link is not one the server can price.
        if (row.item.serviceIssue) return true;
        // Nor is one the catalog no longer sells as it stands: withdrawn, or emptied of every
        // amount until it is a Preview (ADR-0018).
        if (row.item.service_id !== null && (row.service === null || row.serviceUnquotable)) {
          return true;
        }
        // A Charge the catalog has dropped is not one the server can price either: the row keeps
        // the amount the quote carries until the seller picks a Charge the catalog does hold.
        if (row.carried !== null) return true;
        // A good the catalog cannot sell closes the door the same way a Product's own row does.
        return (serviceGoodsRows.get(row.item.rowKey) ?? []).some(
          (good) => good.hasProductIssue || good.hasSizeIssue || good.hasColorIssue
        );
      })
    : computedRows.some((r) => r.hasProductIssue || r.hasSizeIssue || r.hasColorIssue);

  // The Quantity and Total Price columns belong to rows that have reached pricing — which a
  // row whose Product offers no Colors reaches without choosing one. A quote that records no
  // quantity shows neither, and its Notes column goes with them: the three are the columns the
  // switch in the footer turns off, so the table never offers a box nothing will be read from.
  const anyRowReachedPricing = computedRows.some(
    (r) => (r.productUsable && (!r.colorRequired || r.colorAvailable)) || r.hasColorIssue
  );
  const showsMoneyColumns = anyRowReachedPricing && !emptyInvoice;
  const showsNotesColumn = !emptyInvoice;

  // The footer's spans always add up to the header's column count. The controls hold # through
  // Notes in every state the switch leaves standing — eight columns while the money columns are
  // shown, seven while only the note column is — and what the switch itself leaves: # through
  // Components, or # through Color with the Grand Total in the Components column once the rows
  // have reached pricing. The Grand Total takes the one figure column beside them — Total
  // Price, or the one the switch leaves it — so the block ends on the right edge the figures
  // end on and no column stands empty between it and the item count, the way the Service
  // table's footer reads; the remove column stays last.
  const controlsSpan = emptyInvoice
    ? anyRowReachedPricing
      ? 5
      : 6
    : showsMoneyColumns
      ? 8
      : 7;
  const totalsSpan = 1;

  // The Service table's own arithmetic: the columns the footer's switch leaves, and the columns
  // its controls have to hold so the spans still add up to the header's count.
  const serviceShownColumns = SERVICE_TABLE_COLUMNS.filter((column) =>
    serviceColumnShown(column.key, emptyInvoice)
  );
  const serviceControlsSpan = serviceShownColumns.length - 2;
  // The goods beneath a Service carry a cell under each column their figures answer to: the
  // columns before the Service column stand empty, and the name block spans the Service and
  // Type columns, up to the first column that holds one of the good's own cells — its quantity
  // under Quantity, or its control under Products & Components — counted from the columns the
  // table actually drew, since the switch leaves some of them out.
  const serviceGoodsSpans = serviceGoodsRowSpans(serviceShownColumns);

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
      // A row a copy kept an amount for is priced by a Charge the catalog no longer states: the
      // figure is the quote's, and the server will not store it, so the row is answered first.
      if (row.carried !== null) {
        setValidationError(
          `Line #${i + 1}: The catalog no longer holds this charge - please pick another.`
        );
        return null;
      }
      // A measure-charged row is priced by the Charge the seller picks, so a row that picked none
      // has nothing to bill with. The server refuses one too, in the same words the row uses.
      if (row.missingCharge) {
        setValidationError(`Line #${i + 1}: Please pick the charge that prices this job.`);
        return null;
      }
      // An Empty invoice asks for no count, and bills nothing.
      if (!emptyInvoice && row.countKind !== 'none') {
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
      // The goods the work uses obey every rule a Product Line obeys, so they are read by the
      // same walk and refused by name, under the Service that carries them (ADR-0021).
      const goods = serviceGoodsRows.get(row.item.rowKey) ?? [];
      const goodPayloads: QuotePayloadServiceGood[] = [];
      for (const good of goods) {
        const goodName =
          good.product?.name ?? good.item.fallbackProductName ?? `Product #${good.item.product_id}`;
        const refusal = productRowRefusal(good, { emptyInvoice });
        if (refusal !== null) {
          setValidationError(`Line #${i + 1}: Product "${goodName}": ${refusal}`);
          return null;
        }
        // The row is complete, so the Product it names is known: the guard is what the type
        // system needs, and the refusal above is what the seller reads.
        const goodProductId = good.item.product_id;
        if (goodProductId === null) {
          setValidationError(`Line #${i + 1}: Product "${goodName}": Please select an available product.`);
          return null;
        }
        goodPayloads.push({
          kind: 'product',
          product_id: goodProductId,
          material_type: good.item.material_type.trim() || null,
          size_id: good.item.sizeResolution.size_id,
          color_id: good.colorRequired ? good.item.color_id : null,
          quantity: emptyInvoice ? null : good.quantity,
          note: null,
          // A part stays listed whichever side of the price its good sits on — the document
          // prints it either way — but it counts only inside a good that counts (GLOSSARY).
          components: good.components.flatMap((c) =>
            c.component.product_id === null || (c.colorRequired && c.component.color_id === null)
              ? []
              : [
                  {
                    product_id: c.component.product_id,
                    material_type: c.component.material_type.trim(),
                    size_id: c.component.size_id,
                    color_id: c.colorRequired ? c.component.color_id : null,
                    quantity: emptyInvoice ? null : c.quantity,
                    in_total: good.item.in_total && c.inTotal,
                  },
                ]
          ),
          in_total: good.item.in_total,
        });
      }

      payloadItems.push({
        kind: 'service',
        service_id: row.item.service_id,
        // Each's one Price names no ceiling: it is an amount per unit, not a range of work.
        ceiling_qty: row.countKind === 'count' ? null : row.pickedCeiling,
        // A job priced whole states no count, whatever the row still holds from before.
        quantity:
          emptyInvoice || row.countKind === 'none' ? null : row.quantity,
        note:
          emptyInvoice || !row.item.note_input.trim()
            ? null
            : row.item.note_input.trim().slice(0, 500),
        products: goodPayloads,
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
      // One walk answers why a Product row cannot be quoted — for the rows of this table and for
      // the goods beneath a Service alike, since the two obey the same rules (ADR-0021).
      const refusal = productRowRefusal(r, { emptyInvoice });
      if (refusal !== null) {
        setValidationError(`Line #${i + 1}: ${refusal}`);
        return null;
      }
      // The row is complete, so the Product it names is known: the guard is what the type system
      // needs, and the refusal above is what the seller reads.
      const productId = r.item.product_id;
      if (productId === null) {
        setValidationError(`Line #${i + 1}: Please select an available product.`);
        return null;
      }
      payloadItems.push({
        kind: r.item.kind,
        product_id: productId,
        material_type: r.item.material_type.trim() || null,
        size_id: r.item.sizeResolution.size_id,
        color_id: r.colorRequired ? r.item.color_id : null,
        // An Empty invoice sends neither, whatever the row still
        // holds from before the switch was turned on.
        quantity: emptyInvoice ? null : r.quantity,
        note:
          emptyInvoice || !r.item.note_input.trim()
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
                  quantity: emptyInvoice ? null : c.quantity,
                  in_total: c.inTotal,
                },
              ]
        ),
      });
    }
    return payloadItems;
  };

  /**
   * The draft PDF, downloaded only while the quote remains a draft: the switch-on Save that
   * exports without issuing. The document prints DRAFT where an issued quote prints its
   * number, which is honest here and would be wrong after an issue — that half of a Save
   * downloads the issued quote's own PDF from the archive instead.
   */
  const exportDraftPdf = async (items: QuotePayloadLine[]): Promise<void> => {
    const res = await apiFetch('/api/quotes/draft/export/pdf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // The draft export prints the columns the switch turns off empty — Notes and Total Price,
      // and Quantity on a Product Quote, where a Service Quote keeps in its Quantity column the
      // range it was quoted for — so the switch travels with the payload.
      body: JSON.stringify(quotePayload(items, emptyInvoice)),
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData.error || 'Export failed.');
    }
    const blob = await res.blob();
    downloadBlobResponse(blob, `AdelCo-Draft-Quote-${draft.quote_date}.pdf`);
  };

  /**
   * One click does what the Issue Quote and Export PDF buttons did separately. With the switch
   * off, Save issues the quote and then downloads the issued quote's own PDF — the document
   * that carries the number it was issued under, read from the archive before the issued quote
   * replaces the draft on screen; a seller without the Issued Quotes permission cannot read
   * that endpoint, so no PDF is downloaded for them rather than a draft-stamped one. With the
   * switch on, an issued Line would bill, so Save only exports the draft PDF and the quote
   * stays a draft. The export is skipped for a seller without the exports permission, exactly
   * as its button was hidden from them.
   */
  const handleSave = async () => {
    setValidationError(null);
    const items = validateBeforeSubmit();
    if (!items) return;

    setSaving(true);
    try {
      if (emptyInvoice) {
        if (canExport) {
          await exportDraftPdf(items);
          onNotify('success', 'PDF exported. The quote remains a draft - it was not issued.');
        }
        return;
      }

      // Issue first: a failed issue abandons the save before anything is downloaded.
      const res = await apiFetch('/api/quotes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(quotePayload(items)),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to issue quote.');
      }

      // Then the issued quote's own PDF, downloaded from the archive before the issued quote
      // replaces the draft on screen. The quote is issued either way, so a failed export is
      // reported without undoing the issue.
      if (canExport && canViewIssued) {
        try {
          await downloadProtectedFile(
            `/api/quotes/${data.quote.id}/export/pdf`,
            `AdelCo-Quote-${data.quote.quote_number}.pdf`
          );
          onNotify('success', `Quote ${data.quote.quote_number} issued and saved, PDF exported.`);
        } catch (exportErr) {
          const msg = exportErr instanceof Error ? exportErr.message : 'Export failed.';
          onNotify('error', msg);
        }
      } else {
        onNotify('success', `Quote ${data.quote.quote_number} issued and saved.`);
      }
      onQuoteIssued(data as IssuedQuoteDetail);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to issue quote.';
      setValidationError(msg);
      onNotify('error', msg);
    } finally {
      setSaving(false);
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

  // The goods window, resolved from the Service Line it was opened on: the Service's name and
  // Type — which decides what a good's Include in Price starts as — and what the Line carries.
  const goodsTarget = useMemo(() => {
    if (goodsRowKey === null) return null;
    const row = serviceComputedRows.find((candidate) => candidate.item.rowKey === goodsRowKey);
    if (!row) return null;
    return {
      rowKey: goodsRowKey,
      serviceName: row.service?.name ?? 'this Service',
      serviceType: row.service?.type ?? null,
      existing: row.item.products ?? [],
    };
  }, [goodsRowKey, serviceComputedRows]);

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
            {/* The controls hold the table's opening columns: # through Notes while the
                money columns are shown and while only the note column is, and, when the
                switch leaves the table seven wide, # through Components — or # through
                Color, with the Grand Total in the Components column, once the rows have
                reached pricing. The totals take the one figure column beside them — Total
                Price, or the one the switch leaves — so the Grand Total ends on the right
                edge the figures end on, with no empty column widening the gap to the count
                beside it, and the remove column stays last. The spans always add up to the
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
                    title={
                      isServiceQuote
                        ? 'Hide Notes and Total Price on this quote; the Quantity column keeps its charge picker. Save then only exports its PDF without them and leaves the quote unissued - an issued Line is one that bills.'
                        : 'Hide Quantity, Notes and Total Price on this quote. Save then only exports its PDF without them and leaves the quote unissued - an issued Line is one that bills.'
                    }
                  >
                    <input
                      type="checkbox"
                      checked={emptyInvoice}
                      onChange={(e) => {
                        setValidationError(null);
                        onChangeDraft({
                          ...draft,
                          empty_invoice: e.target.checked,
                        });
                      }}
                      className="h-3.5 w-3.5 accent-[#084091]"
                    />
                    <span className="font-semibold">Empty invoice</span>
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
                    {isServiceQuote ? (
                      <>
                        <span>{serviceCount} service(s)</span>
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span>{goodsCount} item(s)</span>
                      </>
                    ) : (
                      <span>{draft.items.length} item(s)</span>
                    )}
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
                    emptyInvoice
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
                        {!emptyInvoice && (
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

  // Until the first Line chooses a kind, the choice is the whole screen. The metadata form and
  // the kind's table appear only after that click, which still records the kind and first Line
  // together exactly as ADR-0021 requires.
  if (draft.kind === null && draft.items.length === 0) {
    return (
      <QuoteKindSelector
        productsAvailable={availableProducts.length > 0}
        servicesAvailable={availableServices.length > 0}
        onChooseProduct={addProductRow}
        onChooseService={addServiceRow}
      />
    );
  }

  return (
    <div className="space-y-4">
      {/* Quote Header Metadata Bar, shown once the kind has been chosen */}
      <div className="ui-card ui-toolbar p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          {/* The fields claim the full row below xl so the buttons wrap beneath them: a
              flex-1 grid has a zero flex-basis, which never forces a wrap, so without the
              floor the buttons beside it squeezed the fields to ~30px on a phone (and to
              ~100px on a 1024px laptop, where the sidebar narrows the card). From xl up
              there is room for both on one row, as before. */}
          <div className="grid min-w-full flex-1 grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 xl:min-w-0">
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

          {/* ml-auto keeps the buttons on the right edge when they wrap onto their own row
              below the fields; on the one row from xl up the flex-1 grid already fills the
              space, so the auto margin changes nothing there. */}
          <div className="ml-auto flex flex-wrap items-center gap-2.5">
            {/* The kind is taken once, in the empty state below, and is not changed from here:
                Go Back is the one way back to that empty state, so the button stands whenever
                the draft holds anything to clear — its rows, or the kind alone (ADR-0021). */}
            {(draft.items.length > 0 || draft.kind !== null) && (
              <button
                type="button"
                onClick={onClearDraftConfirmed}
                className="ui-btn-secondary"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Go Back
              </button>
            )}
            {draft.items.length > 0 && (
              <button
                type="button"
                // With the switch off, Save issues and so closes on a broken copied row, as the
                // Issue Quote button did; with it on, Save only exports, as the Export PDF
                // button did, and needs the exports permission that button was shown for.
                disabled={
                  saving || (emptyInvoice ? !canExport : hasAnySelectionError)
                }
                onClick={handleSave}
                className="ui-btn-green border border-[#21572e] shadow-2xs disabled:border-slate-300"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {saving ? 'Saving...' : 'Save'}
              </button>
            )}
          </div>
        </div>

        {draft.copiedFromQuoteNumber && (
          <div className="mt-3.5 flex items-center gap-2 border-t border-slate-100 pt-3 text-xs text-slate-600">
            <span className="rounded-full bg-[#eef4fc] px-2.5 py-0.5 font-semibold text-[#084091]">
              Copied from Quote {draft.copiedFromQuoteNumber}
            </span>
            <span>Prices refreshed from the catalog as it stands today.</span>
          </div>
        )}
      </div>

      {/* Warnings / Errors */}
      {hasAnySelectionError && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <div>
            <span className="font-semibold">Action required before saving:</span> One or more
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
          <div className="ui-empty-state">
            <div aria-hidden="true" className="ui-icon-tile mb-4 h-12 w-12">
              {isServiceQuote ? <Wrench className="h-6 w-6" /> : <Package className="h-6 w-6" />}
            </div>
            <h3 className="ui-empty-title text-xl">
              {QUOTE_KIND_WORDS[quoteKind]}
            </h3>
            <p className="ui-empty-description mt-1.5 max-w-lg text-xs leading-relaxed">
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
          </div>
        ) : isServiceQuote ? (
          <div className="overflow-x-auto">
            <table className="ui-table-grid w-full min-w-max border-collapse text-left text-sm">
              {/* No width is declared on the columns: the table sizes them from their content, as
                  the Product table does, and holds only its two pickers to the floor read from
                  the catalog — so a row beneath a Service stands each figure in the column whose
                  header it answers to. */}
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
                      {/* The two pickers hold their columns to the longest choice the catalog
                          offers, the way the Product table's pickers do. */}
                      {column.key === 'service' && (
                        <PickerWidthFloor label={serviceWidthFloors.service} />
                      )}
                      {column.key === 'quantity' && (
                        <PickerWidthFloor label={serviceWidthFloors.quantity} />
                      )}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {serviceComputedRows.map((row, idx) => {
                  const { item, service } = row;
                  // A Service the row can no longer name: one a copy was sold from that the
                  // catalog has since lost, or one withheld, or one left with nothing to bill
                  // with — each says which in the cell, so the seller knows what to replace.
                  const missingService =
                    service === null && (item.service_id !== null || item.serviceIssue === 'deleted');
                  const unquotableService = service !== null && row.serviceUnquotable;
                  const serviceName =
                    service?.name ?? item.fallbackServiceName ?? `#${item.service_id}`;
                  const serviceProducts = item.products ?? [];
                  const serviceProductCount = serviceProducts.length;
                  const serviceComponentCount = serviceProducts.reduce(
                    (sum, product) => sum + (product.components ?? []).length,
                    0
                  );
                  const serviceGoodsSummary = `${serviceProductCount} ${
                    serviceProductCount === 1 ? 'product' : 'products'
                  } · ${componentCountLabel(serviceComponentCount) ?? '0 components'}`;
                  return (
                    <Fragment key={item.rowKey}>
                    <tr
                      className="bg-white transition-colors hover:bg-slate-50/60"
                    >
                      <td className="px-4 py-3 text-center align-middle font-mono text-xs text-slate-500">
                        {idx + 1}
                      </td>

                      {/* The Service this Line quotes: a native picker over the Services that
                          are sold and complete, whether they charge in Each or by a measure. */}
                      <td
                        className={`px-4 py-3 align-top text-left ${
                          missingService || unquotableService ? 'bg-red-50' : ''
                        }`}
                      >
                        <div className="space-y-2">
                          <select
                            value={item.service_id ?? ''}
                            onChange={(e) =>
                              updateServiceRow(item.rowKey, {
                                service_id: e.target.value ? Number(e.target.value) : null,
                                // Another Service states another schedule, so the Charge the row
                                // picked is let go rather than carried onto a price it never held
                                // — and so is anything a copy said about the Service it replaced.
                                ceiling_qty: null,
                                ...answeredCopyIssues,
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
                              Service &ldquo;{serviceName}&rdquo; is no longer available - please
                              select a replacement.
                            </div>
                          )}

                          {unquotableService && (
                            <div className="text-[11px] font-semibold text-red-700">
                              {isServicePreview(service) ? (
                                <>
                                  Service &ldquo;{serviceName}&rdquo; has no price yet - a Preview
                                  cannot be quoted. Please select a replacement.
                                </>
                              ) : (
                                <>
                                  Service &ldquo;{serviceName}&rdquo; is no longer available - please
                                  select a replacement.
                                </>
                              )}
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
                              {/* The Price per Unit beside the Service's name, where the Line's
                                  count multiplies its amount — placed as the Products table
                                  places a Product's price beside its name, in the same muted
                                  mono (ADR-0028). A measure-charged Line bills whole and states
                                  none, and an Empty invoice prints none either. */}
                              {!emptyInvoice && row.pricePerUnitCents !== null && (
                                <span className="font-mono text-[11px] text-slate-500">
                                  {servicePriceLineText(row.pricePerUnitCents, service.unit)}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      </td>

                      {/* The Type is read, never offered: a Service holds exactly one. */}
                      <td className="px-4 py-3 align-top text-left text-xs font-medium text-slate-700">
                        {service ? serviceTypeLabel(service.type) : '—'}
                      </td>

                      {serviceColumnShown('quantity', emptyInvoice) && (
                        <td
                          className={`px-4 py-3 align-top text-right ${
                            row.carried !== null ? 'bg-red-50' : ''
                          }`}
                        >
                          {/* The Charge that prices this job is picked here, in the Quantity
                              column, as the range it covers — `Up to 1500 sf` — with no amount
                              standing beside it: the amount answers to Total Price alone
                              (ADR-0027). One Price in Each names no range, so an Each row offers
                              no picker, and a row by the foot or the square foot asks for no
                              count at all — the picked Charge is the whole of what it bills
                              (ADR-0022). A row nothing has been picked on yet is left plain:
                              nothing is wrong with a Charge that has not been chosen, and the
                              seller is told which Line waits when he issues the quote. */}
                          <div className="flex flex-col gap-1.5">
                            {service !== null && row.countKind !== 'count' && (
                              <>
                                {row.pricePoints.length > 1 ||
                                (row.carried !== null && row.pricePoints.length > 0) ? (
                                  <select
                                    value={item.ceiling_qty ?? ''}
                                    onChange={(e) =>
                                      updateServiceRow(item.rowKey, {
                                        ceiling_qty: e.target.value
                                          ? Number(e.target.value)
                                          : null,
                                        // Picking a Charge the catalog holds is what answers a
                                        // copy's kept amount: from here the row bills today's
                                        // schedule.
                                        ...answeredCopyIssues,
                                      })
                                    }
                                    aria-label="Charge range"
                                    className="w-full rounded-lg border border-slate-300/90 bg-white px-2.5 py-2 text-right text-xs font-medium text-slate-900 transition-colors focus:border-[#084091] focus:outline-none focus:ring-3 focus:ring-[#084091]/12"
                                  >
                                    <option value="">-- Select charge --</option>
                                    {row.pricePoints.map((point) => (
                                      <option
                                        key={point.ceilingQty ?? 'each'}
                                        value={point.ceilingQty ?? ''}
                                      >
                                        {point.rangeLabel ?? ''}
                                      </option>
                                    ))}
                                    {/* The Charge the catalog has dropped is offered where it
                                        was, marked as the one the catalog no longer holds, so
                                        the row states the range the quote carries and picking
                                        another one is what answers it (ADR-0022). */}
                                    {row.carried !== null && (
                                      <option value={row.carried.ceilingQty}>
                                        {row.carried.rangeLabel ?? ''} (no longer held)
                                      </option>
                                    )}
                                  </select>
                                ) : (
                                  <span className="block text-xs text-slate-700">
                                    {row.rangeLabel ?? ''}
                                  </span>
                                )}
                              </>
                            )}
                            {row.carried !== null && (
                              <div className="text-[11px] font-semibold text-red-700">
                                {row.pricePoints.length > 0
                                  ? 'The catalog no longer holds this charge - please pick another.'
                                  : 'The catalog no longer holds this charge, and this service states none to pick.'}
                              </div>
                            )}
                            {item.chargeIssue === 'unit-changed' &&
                              row.carried === null &&
                              service && (
                                // A notice rather than a refusal: the row bills in the measure
                                // the catalog states today, and a measure-charged row states in
                                // its picker which Charge it still needs (ADR-0022).
                                <div className="text-[11px] font-semibold text-amber-700">
                                  This service bills by {UNIT_WORDS[service.unit].choice} now, so
                                  the range it was sold at was dropped.
                                </div>
                              )}
                            {/* A Service's count follows its measure (ADR-0022): a whole number
                                of times the work is done in Each, and — beneath the range
                                picker — the crew that takes the job in the Worker-hour. An Empty
                                invoice asks for no count, so the switch leaves the inputs out and
                                the column shows the picker alone. */}
                            {!emptyInvoice && row.countKind === 'count' && (
                              <div className="flex w-fit items-center justify-end gap-1.5 self-end">
                                <span
                                  className="text-xs font-medium text-slate-600"
                                  title="The count of times the work is done"
                                >
                                  {UNIT_WORDS.ea.quantityEntryLabel}
                                </span>
                                <input
                                  type="number"
                                  step="1"
                                  min="1"
                                  value={item.quantity_input}
                                  onChange={(e) =>
                                    updateServiceRow(item.rowKey, {
                                      quantity_input: e.target.value,
                                    })
                                  }
                                  placeholder="0"
                                  aria-label="Quantity (ea)"
                                  className="block w-24 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-right font-mono text-xs tabular-nums text-slate-900 focus:border-[#084091] focus:outline-none"
                                />
                              </div>
                            )}
                            {!emptyInvoice && row.countKind === 'crew' && (
                              <div className="flex w-fit items-center justify-end gap-1.5 self-end">
                                <span
                                  className="text-xs font-medium text-slate-600"
                                  title="The number of workers who take the job"
                                >
                                  Workers {CREW_MARK}
                                </span>
                                <input
                                  type="number"
                                  step="1"
                                  min="1"
                                  value={item.quantity_input}
                                  onChange={(e) =>
                                    updateServiceRow(item.rowKey, {
                                      quantity_input: e.target.value,
                                    })
                                  }
                                  placeholder="0"
                                  aria-label="Workers"
                                  className="block w-24 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-right font-mono text-xs tabular-nums text-slate-900 focus:border-[#084091] focus:outline-none"
                                />
                              </div>
                            )}
                          </div>
                          {/* No Service picked yet: there is no Charge to pick and no count to
                              state, so the cell keeps the dash it always showed. */}
                          {service === null && (
                            <span className="text-slate-300">{NO_QUANTITY}</span>
                          )}
                        </td>
                      )}

                      {/* The goods the work uses: one button, which adds them while the Line
                          carries none and edits them once it does (ADR-0021). Once goods are
                          present, a smaller product-and-component count sits below the button.
                          The column stands between the Quantity and the Notes, and its header
                          and content align right with the figures around it. */}
                      <td className="px-4 py-3 align-top text-right">
                        <div className="flex flex-col items-end gap-1">
                          <button
                            type="button"
                            onClick={() => setGoodsRowKey(item.rowKey)}
                            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors ${
                              serviceProductCount > 0
                                ? 'border-yellow-300 bg-yellow-50 text-yellow-800 hover:border-yellow-500'
                                : 'border-[#084091] bg-white text-[#084091] hover:bg-[#084091] hover:text-white'
                            }`}
                            title="Add or adjust the goods this job uses"
                          >
                            {serviceProductCount > 0 ? (
                              <>
                                <Pencil className="h-3 w-3" aria-hidden="true" />
                                Edit products & components
                              </>
                            ) : (
                              <>
                                <Plus className="h-3 w-3" />
                                Add products
                              </>
                            )}
                          </button>
                          {serviceProductCount > 0 && (
                            <span className="text-[10px] font-medium text-slate-500">
                              {`(${serviceGoodsSummary})`}
                            </span>
                          )}
                        </div>
                      </td>

                      {serviceColumnShown('notes', emptyInvoice) && (
                        <td className="px-4 py-3 align-top text-left">
                          <textarea
                            rows={2}
                            maxLength={500}
                            value={item.note_input}
                            onChange={(e) =>
                              updateServiceRow(item.rowKey, { note_input: e.target.value })
                            }
                            placeholder="Optional"
                            aria-label="Service note"
                            className="block w-full resize-y rounded-md border border-slate-300 bg-white px-2 py-1.5 text-left text-xs leading-snug text-slate-800 placeholder:text-slate-400 focus:border-[#084091] focus:outline-none"
                          />
                        </td>
                      )}

                      {serviceColumnShown('total', emptyInvoice) && (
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
                          className="ui-btn-icon-danger"
                          title="Remove line item"
                          aria-label="Remove line item"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>

                    {/* The goods this Service carries, printed beneath it: one row per Product,
                        its Components a level smaller again (ADR-0021), each figure standing in
                        the column whose header it answers to. */}
                    <ServiceGoodsRows
                      rows={serviceGoodsRows.get(item.rowKey) ?? []}
                      leadingColumns={serviceGoodsSpans.leading}
                      nameColSpan={serviceGoodsSpans.nameSpan}
                      showsFigures={!emptyInvoice}
                      onToggleInTotal={(goodRowKey) => toggleGoodInTotal(item.rowKey, goodRowKey)}
                    />
                    </Fragment>
                  );
                })}
              </tbody>

              {renderQuoteFooter(
                { controls: serviceControlsSpan, totals: 1 },
                <button
                  type="button"
                  onClick={addServiceRow}
                  className="ui-btn-outline-blue"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add service
                </button>,
                true
              )}
            </table>
          </div>
        ) : (
            <ProductLineTable
              rows={computedRows}
              productById={productById}
              quotableProducts={availableProducts}
              widthFloors={widthFloors}
              showsMoneyColumns={showsMoneyColumns}
              showsNotesColumn={showsNotesColumn}
              onUpdateRow={updateRow}
              onUpdateComponent={updateComponent}
              onRemoveRow={removeRow}
              onOpenComponents={setComponentsRowKey}
              footer={renderQuoteFooter(
                { controls: controlsSpan, totals: totalsSpan },
                <button
                  type="button"
                  onClick={addProductRow}
                  className="ui-btn-outline-blue"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add product
                </button>,
                anyRowReachedPricing
              )}
            />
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

      {/* A Service Line's goods are picked in the Product table, in a window of their own. */}
      {goodsTarget && (
        <ServiceGoodsModal
          serviceName={goodsTarget.serviceName}
          serviceType={goodsTarget.serviceType}
          existing={goodsTarget.existing}
          productById={productById}
          quotableProducts={availableProducts}
          colors={colors}
          widthFloors={widthFloors}
          // The window prices as the seller picks, so the money columns stand from the first
          // row; a good carries no note, since no Notes column stands beneath a Service.
          showsMoneyColumns={!emptyInvoice}
          showsNotesColumn={false}
          onConfirm={(products) => {
            setServiceGoods(goodsTarget.rowKey, products);
            setGoodsRowKey(null);
          }}
          onCancel={() => setGoodsRowKey(null)}
        />
      )}
    </div>
  );
}
