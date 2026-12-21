// What each of the quote table's pickers asks its column for. A picker's column is never
// narrower than the longest choice the picker can show, and both the choice and the width are
// read from these same labels, so the column and the text inside it cannot drift apart.

import { servicePickerAmountLabel, servicePricePoints } from '../../shared/service.ts';
import { formatSizeLabel } from '../../shared/size.ts';
import { priceWords, productUnit } from '../../shared/unit.ts';
import type { MetalColor, MetalProduct, Service } from '../types';
import { formatCAD } from './format';

/**
 * A Product's line in its picker: its name, then what it can be priced from — how many Material
 * Types it offers, and the cheapest of them, read in the Unit the Product sells in (ADR-0011).
 * A Preview never reaches a picker, so every Product read here carries at least one Material
 * Type.
 */
export function productPickerLabel(product: MetalProduct): string {
  const materials = product.materials;
  const { suffix } = priceWords(productUnit(product));
  // A Fixed Price Product has no measure, so its figure says so: a bare amount there would read
  // as a rate whose Unit had been left off.
  const price = `from ${formatCAD(
    Math.min(...materials.map((material) => material.price_per_lf_cents))
  )}${suffix || ' fixed'}`;
  return `${product.name} (${materials.length} material${materials.length === 1 ? '' : 's'} · ${price})`;
}

/**
 * A Service's line in its picker: its name, then what it bills from — the one Price an Each
 * Service charges, or the least a measure-charged one asks (ADR-0020). Read here rather than in
 * the card, so the picker and the width its column is held to state the same words.
 */
export function servicePickerLabel(service: Service): string {
  return `${service.name} (${servicePickerAmountLabel(service)})`;
}

/** The longest choice each of the table's four pickers can show, column by column. */
export interface PickerWidthFloors {
  product: string;
  materialType: string;
  size: string;
  color: string;
}

/** The longest of these labels — what a picker's column has to fit. */
function longestLabel(labels: readonly string[]): string {
  return labels.reduce((longest, label) => (label.length > longest.length ? label : longest), '');
}

/**
 * What each of the four pickers asks its column for, read from the Products that can be picked
 * and the Colors they are offered rather than from the rows' current choices: a column keeps one
 * width while the quote is edited, instead of resizing with every choice.
 */
export function pickerWidthFloors(
  products: readonly MetalProduct[],
  colors: readonly MetalColor[]
): PickerWidthFloors {
  return {
    product: longestLabel(products.map(productPickerLabel)),
    materialType: longestLabel(
      products.flatMap((product) => product.materials.map((material) => material.name))
    ),
    size: longestLabel(
      products.flatMap((product) =>
        product.materials.flatMap((material) =>
          material.sizes.map((size) => formatSizeLabel(size) ?? `#${size.id}`)
        )
      )
    ),
    color: longestLabel(colors.map((color) => color.name)),
  };
}

/** The longest choice each of the Service table's two pickers can show, column by column. */
export interface ServicePickerWidthFloors {
  service: string;
  quantity: string;
}

/**
 * What the Service table's two pickers ask their columns for, read from the Services that can be
 * picked rather than from the rows' current choices: a column keeps one width while the quote is
 * edited, instead of resizing with every choice — the same rule the Product table's pickers live
 * by. The Charge picker lives in the Quantity column and states the range alone, with no amount
 * beside it (ADR-0027), so that column is held to the longest range any Service offers.
 */
export function servicePickerWidthFloors(
  services: readonly Service[]
): ServicePickerWidthFloors {
  return {
    service: longestLabel(services.map(servicePickerLabel)),
    quantity: longestLabel(
      services.flatMap((service) =>
        servicePricePoints(service).map((point) => point.rangeLabel ?? '')
      )
    ),
  };
}
