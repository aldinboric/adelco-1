// The control a row carries to say whether it counts toward the Grand Total (GLOSSARY: Include
// in Price). Both states are stated, so a row left out of the price never reads as one the
// seller forgot to fill in.
//
// It is one control in two places — a Component on a Product Line, and a Product beneath a
// Service — because they are one question, and the pill is what answers it on screen.

import { inTotalPillLabel } from '../utils/components';

/**
 * What a closed control says when the row it belongs to is out of the price: one sentence, said
 * by the pill here and by the checkbox the Components window draws, so the two never drift.
 */
export const COMPONENTS_LOCKED_OUT_OF_PRICE_TITLE =
  'The Product above is out of the price, so its parts are out of it too';

export interface IncludeInPricePillProps {
  /** Whether the row is charged on top of the amount above it. */
  inTotal: boolean;
  /** What the control is for, for a reader who cannot see the pill it belongs to. */
  ariaLabel?: string;
  /** Why the row stands where it does, on hover. */
  title?: string;
  /** False where the row is not sold and cannot be moved, so the control states the fact only. */
  disabled?: boolean;
  /**
   * True where the row stands inside one that is out of the price: nothing beneath a row nobody
   * is billed for may be charged, so the control closes and says why (GLOSSARY: Include in
   * Price). The caller reads that state from `serviceGoods` and hands the answer in; the pill
   * only states it.
   */
  locked?: boolean;
  onToggle: () => void;
}

/**
 * A pill that says whether a row is inside the price and toggles it. The figure beside it is
 * the row's own: grey where it is carried, green where it is charged.
 */
export function IncludeInPricePill({
  inTotal,
  ariaLabel,
  title = 'Whether this row is charged on top of the amount above it',
  disabled = false,
  locked = false,
  onToggle,
}: IncludeInPricePillProps) {
  return (
    <button
      type="button"
      disabled={disabled || locked}
      onClick={onToggle}
      aria-pressed={inTotal}
      {...(ariaLabel === undefined ? {} : { 'aria-label': ariaLabel })}
      title={locked ? COMPONENTS_LOCKED_OUT_OF_PRICE_TITLE : title}
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
        inTotal
          ? 'border-[#2a6f3b]/40 bg-[#edf6f0] text-[#2a6f3b]'
          : 'border-slate-300 bg-white text-slate-500 hover:border-slate-400'
      }`}
    >
      {inTotalPillLabel(inTotal)}
    </button>
  );
}
