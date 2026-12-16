// The Services catalog's own reading and writing, beside the router that serves it: a Service is
// its own entity, so nothing here is reached through the products router or the products table
// (ADR-0018). What this module holds is the one parse every door shares — so a refusal reads the
// same wherever it is asked — and the reads the card, the panel and the sheet all draw from.

import type Database from 'better-sqlite3';
import { parseChargeSchedule, type ChargeInput } from '../shared/charge.ts';
import {
  parseServiceType,
  parseServiceUnit,
  serviceTypeLabel,
  type ServiceType,
} from '../shared/service.ts';
import { UNIT_WORDS, type ServiceUnit } from '../shared/unit.ts';
import type { ServiceChargeRow, ServiceRow, ServiceWithCharges } from './db.ts';
import { parseCents } from './validation.ts';

/** Every Service, in the order the card draws them. */
export function getAllServices(db: Database.Database): ServiceRow[] {
  return db
    .prepare('SELECT * FROM services ORDER BY sort_order ASC, id ASC')
    .all() as ServiceRow[];
}

/** Every Service's Charges, grouped by Service and in schedule order. */
function getChargesByServiceId(db: Database.Database): Map<number, ServiceChargeRow[]> {
  const rows = db
    .prepare('SELECT * FROM service_charges ORDER BY service_id ASC, sort_order ASC, id ASC')
    .all() as ServiceChargeRow[];

  const byService = new Map<number, ServiceChargeRow[]>();
  for (const row of rows) {
    const charges = byService.get(row.service_id);
    if (charges) charges.push(row);
    else byService.set(row.service_id, [row]);
  }
  return byService;
}

/** Attach the Charges a row bills by, empty for a Service charged in Each and for a Preview. */
export function attachCharges<T extends { id: number }>(
  db: Database.Database,
  services: T[]
): Array<T & { charges: ServiceChargeRow[] }> {
  const byService = getChargesByServiceId(db);
  return services.map((service) => ({ ...service, charges: byService.get(service.id) ?? [] }));
}

/** One Service as the API answers with it: the stored row and its Charges. */
export function readService(db: Database.Database, id: number): ServiceWithCharges | undefined {
  const row = db.prepare('SELECT * FROM services WHERE id = ?').get(id) as ServiceRow | undefined;
  return row ? attachCharges(db, [row])[0] : undefined;
}

/**
 * Write the schedule a Service bills by, replacing whatever it held: a save states the whole of a
 * schedule, so an edit that drops a Charge drops it here rather than leaving a row behind. The
 * order the panel states is the order the ranges read in, and a Service turned into Each leaves
 * no Charge at all (ADR-0020).
 */
export function replaceServiceCharges(
  db: Database.Database,
  serviceId: number,
  charges: readonly ChargeInput[]
): void {
  db.prepare('DELETE FROM service_charges WHERE service_id = ?').run(serviceId);
  if (charges.length === 0) return;
  const insert = db.prepare(
    'INSERT INTO service_charges (service_id, ceiling_qty, price_cents, sort_order, created_at) VALUES (?, ?, ?, ?, ?)'
  );
  const now = new Date().toISOString();
  charges.forEach((charge, index) => {
    insert.run(serviceId, charge.ceiling_qty, charge.price_cents, index, now);
  });
}

/** What a save writes: the fields a Service always states, and the amount only Each may hold. */
export interface ServiceInput {
  name: string;
  type: ServiceType;
  unit: ServiceUnit;
  /** The one Price an Each Service charges by; null for a service charged by a measure. */
  priceCents: number | null;
  /** The Charge Schedule a measure-charged Service bills by, in the order it reads. */
  charges: ChargeInput[];
  /** Explicit Preview confirmation (`saveAsPreview`): required to save nothing to bill with. */
  saveAsPreview: boolean;
}

/**
 * The sentence a Price on a measure-charged Service is refused with. A service priced by the
 * foot, the square foot or the Worker-hour states its amounts as Charges, so an amount typed
 * where a Price would sit names the measure it cannot be per (ADR-0019, ADR-0020).
 */
export function priceOnAMeasureRefusal(unit: ServiceUnit): string {
  return `A service charged by ${UNIT_WORDS[unit].choice.toLowerCase()} holds no price: its Charges state the amounts.`;
}

/**
 * The sentence a Charge on an Each service is refused with: its amount is the row's own figure,
 * and a range of work is never a count of work (ADR-0020).
 */
export const CHARGES_ON_EACH_REFUSAL =
  'An Each service holds no Charges: its amount is its one Price.';

/**
 * The sentence an empty schedule is refused with on a save that does not confirm a Preview: a
 * Service billed by a measure states what each range of work comes to, or says it is unfinished.
 */
function emptyScheduleRefusal(type: ServiceType, unit: ServiceUnit): string {
  return `A ${serviceTypeLabel(type)} service charged by ${UNIT_WORDS[
    unit
  ].choice.toLowerCase()} has no amount yet: its Charges state the amounts. Confirm saving as a Preview (saveAsPreview: true).`;
}

/**
 * A Service as the panel submits it, read once for every door. The order of the refusals is the
 * order of the fields: the name, then the Type that decides the measures, then the measure, then
 * the Charges that measure bills by, then the one Price Each bills by, and last — the one that
 * matters most — whether anything bills at all (ADR-0002's shape, applied to a Service's own
 * emptiness).
 */
export function parseServiceInput(
  body: unknown
): { ok: true; value: ServiceInput } | { ok: false; error: string } {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const name = typeof b.name === 'string' ? b.name.trim().slice(0, 120) : '';

  if (!name) return { ok: false, error: 'Service name is required.' };

  const parsedType = parseServiceType(b.type);
  if (!parsedType.ok) return parsedType;

  const parsedUnit = parseServiceUnit(b.unit, parsedType.type);
  if (!parsedUnit.ok) return parsedUnit;

  const type = parsedType.type;
  const unit = parsedUnit.unit;

  // The API shape for "save as Preview" (ADR-0002): the request carries saveAsPreview — `true`
  // in JSON, 'true' as a multipart form field.
  const saveAsPreview = b.saveAsPreview === true || b.saveAsPreview === 'true';

  const amountProvided =
    b.price_cents !== undefined && b.price_cents !== null && b.price_cents !== '';

  // The schedule is read before the amount is judged, so a Charge on an Each service is refused
  // for what it is rather than for what it cannot be paired with.
  const parsedCharges = parseChargeSchedule(b.charges);
  if (!parsedCharges.ok) return parsedCharges;
  const charges = parsedCharges.charges;

  if (unit !== 'ea') {
    // A service charged by a measure bills by its Charges, which are its own rows: no Price
    // stands beside a schedule (ADR-0020).
    if (amountProvided) return { ok: false, error: priceOnAMeasureRefusal(unit) };
    if (charges.length === 0 && !saveAsPreview) {
      // Nothing bills until a Charge is declared, and a half-priced Service is never
      // catalogued quietly: the confirmation is the one action this release offers.
      return { ok: false, error: emptyScheduleRefusal(type, unit) };
    }
    return { ok: true, value: { name, type, unit, priceCents: null, charges, saveAsPreview } };
  }

  // An Each service holds one Price and no Charges: the two shapes never meet in one Service.
  if (charges.length > 0) return { ok: false, error: CHARGES_ON_EACH_REFUSAL };

  const priceCents = amountProvided ? parseCents(b.price_cents) : null;
  if (amountProvided && priceCents === null) {
    return { ok: false, error: 'Price must be a non-negative amount, such as 60.00.' };
  }

  // #5's rule for a Service: an Each service with no Price is a Preview, and a Preview is an
  // explicit choice — a client that submits no amount must say so, or the save is refused.
  if (priceCents === null && !saveAsPreview) {
    return {
      ok: false,
      error: 'Add a price, or confirm saving as a Preview (saveAsPreview: true).',
    };
  }

  return { ok: true, value: { name, type, unit, priceCents, charges: [], saveAsPreview } };
}
