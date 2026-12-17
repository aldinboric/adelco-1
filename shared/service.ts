// A Service is its own entity (ADR-0018): a name, a Service Type, one Unit, and a way of
// charging. Nothing here is a flag on a Product. What this module answers is what a Service's
// own kind leaves to be derived — the Status a row shows, and the words its rows and its panel
// print — the way shared/preview.ts answers them for a Product.

import { chargeScheduleLines, type ChargeInput } from './charge.ts';
import { formatCAD } from './format.ts';
import { productStatusLabel } from './preview.ts';
import { priceWords, UNIT_WORDS, type QuoteLineUnit, type ServiceUnit } from './unit.ts';

/** What a Service's amount already contains: the workers and the products, or a worker's time. */
export type ServiceType = 'inclusive' | 'labor';

/**
 * Where a Service stands: its completeness first, then its stock state. The same three words a
 * Product uses, read from the emptiness a Service can have.
 */
export type ServiceStatus = 'preview' | 'available' | 'unavailable';

/** Every Service Type, in the order the panel offers them. */
export const SERVICE_TYPES: readonly ServiceType[] = ['inclusive', 'labor'];

/**
 * The measures each Service Type may charge by (ADR-0019). The Type decides them, so the
 * seller never pairs the two by hand: an All-inclusive job is charged by what it measures, and
 * a Labor Service by the worker's time alone.
 */
export const SERVICE_TYPE_UNITS: Record<ServiceType, readonly ServiceUnit[]> = {
  inclusive: ['lf', 'sf', 'ea'],
  labor: ['wh'],
};

/** How a Service Type is named, on the card's Type column and in the panel's control. */
export function serviceTypeLabel(type: ServiceType): string {
  return type === 'labor' ? 'Labor' : 'All-inclusive';
}

/** The measures a Service of that Type is offered — and the only ones the server accepts. */
export function serviceUnitsForType(type: ServiceType): readonly ServiceUnit[] {
  return SERVICE_TYPE_UNITS[type];
}

/** The refusal for a Type the app does not hold, its two names left beside it. */
export const SERVICE_TYPE_REFUSAL = `The service type must be ${SERVICE_TYPES.map(serviceTypeLabel).join(
  ' or '
)}.`;

export function parseServiceType(
  raw: unknown
): { ok: true; type: ServiceType } | { ok: false; error: string } {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  const known = SERVICE_TYPES.find((type) => type === trimmed);
  return known ? { ok: true, type: known } : { ok: false, error: SERVICE_TYPE_REFUSAL };
}

/**
 * A list of measures read as a sentence reads it: `a, b or c`, and the one measure of a Type
 * that offers a single one said plainly.
 */
function eitherOf(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? '';
  return `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}`;
}

/**
 * The refusal for a measure the Type does not offer, its measures named from the vocabulary
 * above and written as the control writes them — so a measure cannot join a Type without the
 * sentence saying so.
 */
export function serviceUnitRefusal(type: ServiceType): string {
  const measures = eitherOf(serviceUnitsForType(type).map((unit) => UNIT_WORDS[unit].choice));
  const article = type === 'labor' ? 'a' : 'an';
  return `The service unit must be ${measures} for ${article} ${serviceTypeLabel(type)} service.`;
}

/**
 * The Unit a Service charges by. A measure the Type does not offer is refused rather than
 * corrected — a Labor Service silently recorded at square feet would price a job in a measure
 * nobody chose — and a measure left out is refused too, since no Service is Fixed Price
 * (ADR-0019) and none has a default to fall back on.
 */
export function parseServiceUnit(
  raw: unknown,
  type: ServiceType
): { ok: true; unit: ServiceUnit } | { ok: false; error: string } {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  const known = SERVICE_TYPE_UNITS[type].find((unit) => unit === trimmed);
  return known ? { ok: true, unit: known } : { ok: false, error: serviceUnitRefusal(type) };
}

/** The amount a Service holds, if it holds one: a Price, or the Charges that stand in for one. */
export interface ServiceAmounts {
  unit: ServiceUnit;
  /** The one Price an Each Service charges by; null when it has none, and never for a measure. */
  price_cents: number | null;
  /** The Charges a measure-charged Service bills by, in schedule order; none for Each. */
  charges: readonly ChargeInput[];
}

/** What a Service reads where it has nothing to bill with, on the card and on the sheet. */
export const SERVICE_NO_AMOUNT = 'No price yet';

/**
 * A Service is a Preview exactly while it has nothing to bill with — no Price in Each, no Charge
 * otherwise (ADR-0018). It is derived from the row and never stored, so saving a Price promotes
 * the Service and clearing it demotes it, with no separate step to keep in step. `$0.00` is an
 * amount like any other, so a service given away never reads as one that was never priced.
 */
export function isServicePreview(service: ServiceAmounts): boolean {
  return service.price_cents === null && service.charges.length === 0;
}

/**
 * Where a Service stands. Preview outranks Available and Unavailable: a Service with nothing to
 * bill with reads as a Preview even while it is withheld from sale.
 */
export function serviceStatus(service: ServiceAmounts, isAvailable: boolean): ServiceStatus {
  if (isServicePreview(service)) return 'preview';
  return isAvailable ? 'available' : 'unavailable';
}

/** The word the Services table's Status column shows — the one the Products table shows. */
export function serviceStatusLabel(status: ServiceStatus): string {
  return productStatusLabel(status);
}

/**
 * Whether a quote's Service table can price this Service: it is Available, and it charges in
 * Each by a Price of its own. A Service charged by a measure bills the Charge the seller picks
 * (ADR-0020), and the column that picks one is not built yet — so a row for one would have no
 * amount to state, and the table leaves it out rather than offering a Service it cannot price.
 */
export function isQuotableEachService(service: ServiceAmounts, isAvailable: boolean): boolean {
  return service.unit === 'ea' && service.price_cents !== null && serviceStatus(service, isAvailable) === 'available';
}

/**
 * Why a Service charged by a measure cannot be quoted yet, named so the seller knows which row
 * of a copied quote to fix. It states what the build does rather than saying no, as every
 * refusal about a kind of quote does.
 */
export function eachOnlyRefusal(name: string): string {
  return `Service "${name}" is charged by a measure, and this build quotes a Service charged in Each only.`;
}

/**
 * A Service's amount in words, one line per figure the card's Rates and the sheet print: the one
 * Price of an Each service (`$250.00/ea`), or one line per Charge read as the range it covers
 * (`1000 – 1500 sf · $280.00`). Where there is nothing to bill with it is the honest absence.
 * `$0.00/ea` is an amount like any other, so a service given away never reads as one that was
 * never priced.
 */
export function serviceAmountLines(service: ServiceAmounts): string[] {
  if (service.price_cents !== null) {
    return [`${formatCAD(service.price_cents)}/${UNIT_WORDS[service.unit].symbol}`];
  }
  return service.charges.length > 0
    ? chargeScheduleLines(service.charges, service.unit)
    : [SERVICE_NO_AMOUNT];
}

/** The same amount read as one sentence, where one line has to carry the whole of it. */
export function serviceAmountLabel(service: ServiceAmounts): string {
  return serviceAmountLines(service).join(' · ');
}

/** How a Service's one Price is labelled in the panel: the amount an Each Service charges by. */
export const SERVICE_PRICE_LABEL = 'Price';

/** What follows the amount in that field, so the figure says what it is per: `/ea`. */
export function servicePriceSuffix(unit: ServiceUnit): string {
  return `/${UNIT_WORDS[unit].symbol}`;
}

/**
 * A Service Line's Price as the screen and the document both write it: the amount the Line
 * bills per unit, followed by the measure its Service charges by — `$250.00/ea`. One reading,
 * so the figure the seller watched and the figure the customer reads are the same words. A
 * Service is never Fixed Price, so the measure is always there; a Line read from a record that
 * names none still prints its amount alone rather than trailing a slash.
 */
export function serviceLinePriceText(priceCents: number, unit: QuoteLineUnit): string {
  return `${formatCAD(priceCents)}${priceWords(unit).suffix}`;
}
