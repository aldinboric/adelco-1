import {
  ArrowUpDown,
  Check,
  ChevronDown,
  Copy,
  Eye,
  FileText,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  QUOTE_STATUSES,
  quoteStatusLabel,
  type QuoteStatus,
} from '../../shared/quoteStatus.ts';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import type { IssuedQuote, IssuedQuoteDetail } from '../types';
import { apiFetch, downloadProtectedFile } from '../utils/api';
import { formatCAD } from '../utils/format';
import { ConfirmModal } from './ConfirmModal';
import { TableSkeleton } from './TableSkeleton';

/** The badge each outcome wears, in the shades the catalog's own badges use. */
const STATUS_BADGE_CLASS: Record<QuoteStatus, string> = {
  accepted: 'ui-badge-accepted',
  pending: 'ui-badge-pending',
  declined: 'ui-badge-declined',
  finished: 'ui-badge-finished',
};

/** The height the Status picker is measured by when it decides which way to open. */
const STATUS_MENU_HEIGHT = 170;

/**
 * The Status picker's open state: the quote it belongs to and where its button sits in the
 * viewport, so the panel is drawn at the button rather than inside the table — a panel inside
 * the scrolling table would be clipped by the card around it.
 */
interface StatusMenuState {
  quoteId: number;
  left: number;
  top: number;
  /** True when the panel opens upward, there being no room below the button. */
  openUp: boolean;
}

interface IssuedQuotesViewProps {
  onOpenQuoteDetail: (detail: IssuedQuoteDetail) => void;
  onCopyToNewQuote: (quoteId: number) => void;
  onStartNewQuote: () => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
  refreshSignal: number;
  canManage?: boolean;
  canExport?: boolean;
  canCreateQuote?: boolean;
}

type SortKey = 'quote_number' | 'quote_date' | 'finished_date' | 'customer_name' | 'total_cents';

export function IssuedQuotesView({
  onOpenQuoteDetail,
  onCopyToNewQuote,
  onStartNewQuote,
  onNotify,
  refreshSignal,
  canManage = true,
  canExport = true,
  canCreateQuote = true,
}: IssuedQuotesViewProps) {
  const [quotes, setQuotes] = useState<IssuedQuote[]>([]);
  const [loading, setLoading] = useState(true);
  // Which read is newest. Every answer compares against it before writing anything.
  const readRef = useRef(0);

  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('quote_number');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('DESC');

  // Debounce the search box so we don't fire a request on every keystroke
  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  const [deleteTarget, setDeleteTarget] = useState<IssuedQuote | null>(null);
  const [deleting, setDeleting] = useState(false);

  // The Status picker: which quote's is open and where, and which quote a save is in flight for.
  const [statusMenu, setStatusMenu] = useState<StatusMenuState | null>(null);
  const [statusSaving, setStatusSaving] = useState<number | null>(null);

  // The Completed Date editor: which quote's date cell is open as an input, and which quote a
  // date save is in flight for.
  const [finishedDateEditing, setFinishedDateEditing] = useState<number | null>(null);
  const [finishedDateSaving, setFinishedDateSaving] = useState<number | null>(null);

  useEscapeToClose(statusMenu !== null, () => setStatusMenu(null));

  // A picker drawn at viewport coordinates stays at its button only until the page moves, so
  // any scroll or resize closes it rather than leaving it floating over another row.
  useEffect(() => {
    if (statusMenu === null) return;
    const close = () => setStatusMenu(null);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [statusMenu]);

  const buildQueryString = () => {
    const params = new URLSearchParams();
    if (search.trim()) params.set('search', search.trim());
    if (dateFrom) params.set('dateFrom', dateFrom);
    if (dateTo) params.set('dateTo', dateTo);
    params.set('sortBy', sortBy);
    params.set('sortDir', sortDir);
    return params.toString();
  };

  const fetchQuotes = async () => {
    // Only the newest read may write state, so a slow answer cannot land on top of a newer one.
    const read = ++readRef.current;
    setLoading(true);
    try {
      const qs = buildQueryString();
      const res = await apiFetch(`/api/quotes?${qs}`);
      if (!res.ok) throw new Error('Failed to load issued quotes.');
      const data = (await res.json()) as IssuedQuote[];
      // Checked after the body too: a read can be outrun between its response and its rows.
      if (read !== readRef.current) return;
      setQuotes(data);
    } catch (err) {
      if (read !== readRef.current) return;
      onNotify('error', err instanceof Error ? err.message : 'Failed to load issued quotes.');
    } finally {
      // The spinner belongs to the newest read; a stale one must not clear it from under it.
      if (read === readRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    fetchQuotes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, dateFrom, dateTo, sortBy, sortDir, refreshSignal]);

  const toggleSort = (col: SortKey) => {
    if (sortBy === col) {
      setSortDir((prev) => (prev === 'ASC' ? 'DESC' : 'ASC'));
    } else {
      setSortBy(col);
      setSortDir(col === 'customer_name' ? 'ASC' : 'DESC');
    }
  };

  const handleViewQuote = async (quoteId: number) => {
    try {
      const res = await apiFetch(`/api/quotes/${quoteId}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load quote.');
      onOpenQuoteDetail(data as IssuedQuoteDetail);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to open quote.');
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await apiFetch(`/api/quotes/${deleteTarget.id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete quote.');
      onNotify('success', `Issued quote ${deleteTarget.quote_number} deleted.`);
      setDeleteTarget(null);
      await fetchQuotes();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to delete quote.');
    } finally {
      setDeleting(false);
    }
  };

  /** Opens the Status picker at its button, or closes it when it is already open. */
  const toggleStatusMenu = (quote: IssuedQuote, anchor: HTMLElement) => {
    if (statusMenu?.quoteId === quote.id) {
      setStatusMenu(null);
      return;
    }
    const rect = anchor.getBoundingClientRect();
    // The panel opens upward when the button sits too low on the screen to fit it below.
    const openUp = rect.bottom + STATUS_MENU_HEIGHT > window.innerHeight;
    setStatusMenu({
      quoteId: quote.id,
      left: rect.left,
      top: openUp ? rect.top - 4 : rect.bottom + 4,
      openUp,
    });
  };

  /** Records the outcome the customer gave, and the row shows it as soon as the server answers. */
  const handleSetStatus = async (quote: IssuedQuote, status: QuoteStatus) => {
    setStatusSaving(quote.id);
    try {
      const res = await apiFetch(`/api/quotes/${quote.id}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const data = (await res.json()) as IssuedQuote & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to update status.');
      // Only the Status and the Completed Date it carries changed, so the row keeps everything
      // else it already shows: marking Finished writes today's date, any other Status clears it.
      setQuotes((prev) =>
        prev.map((row) =>
          row.id === quote.id
            ? { ...row, status: data.status, finished_date: data.finished_date }
            : row
        )
      );
      setStatusMenu(null);
      onNotify('success', `Quote ${quote.quote_number} marked ${quoteStatusLabel(data.status)}.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to update status.');
    } finally {
      setStatusSaving(null);
    }
  };

  /**
   * Writes the day the work was done, corrected by hand from the Completed Date cell. The cell
   * closes either way: the row takes the date the server answers with, and a refused write
   * leaves the stored date standing under the message that says so.
   */
  const handleSaveFinishedDate = async (quote: IssuedQuote, finishedDate: string) => {
    setFinishedDateEditing(null);
    if (finishedDate === quote.finished_date) return;
    setFinishedDateSaving(quote.id);
    try {
      const res = await apiFetch(`/api/quotes/${quote.id}/finished-date`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ finished_date: finishedDate }),
      });
      const data = (await res.json()) as IssuedQuote & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to update completed date.');
      setQuotes((prev) =>
        prev.map((row) => (row.id === quote.id ? { ...row, finished_date: data.finished_date } : row))
      );
      onNotify('success', `Quote ${quote.quote_number} completed date set to ${data.finished_date}.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to update completed date.');
    } finally {
      setFinishedDateSaving(null);
    }
  };

  const hasFilters = Boolean(search.trim() || dateFrom || dateTo);
  const registerTotalCents = quotes.reduce((acc, q) => acc + q.total_cents, 0);
  // The quote the open picker belongs to, while the table still holds it.
  const statusMenuQuote = statusMenu
    ? (quotes.find((q) => q.id === statusMenu.quoteId) ?? null)
    : null;

  return (
    <div className="space-y-4">
      {/* Search & Filter Toolbar */}
      <div className="ui-card ui-toolbar p-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-wrap items-end gap-3 flex-1 min-w-[280px]">
            <div className="w-full sm:w-64">
              <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                Search Quote # or Customer
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="e.g. 2026-0001 or John..."
                  className="ui-input-sm pl-8"
                />
              </div>
            </div>

            {/* The date inputs take a fixed width, never w-auto: under the global appearance:none
            rule in index.css an empty date input's intrinsic content width collapses on
            mobile WebKit, so a w-auto field shrinks to its padding — a cramped empty
            sliver with no dd. mm. gggg hint. w-40 reads whole on desktop and mobile. */}
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                Date From
              </label>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="ui-input-sm w-40 font-mono"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                Date To
              </label>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="ui-input-sm w-40 font-mono"
              />
            </div>

            {hasFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setSearch('');
                  setDateFrom('');
                  setDateTo('');
                }}
                className="ui-btn-secondary h-9 px-3"
              >
                <X className="h-3 w-3" />
                Reset
              </button>
            )}
          </div>
        </div>

        <div className="mt-3.5 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3 text-xs text-slate-500">
          <span className="font-semibold text-slate-800">{quotes.length} issued quote(s)</span>
          <span className="text-slate-300" aria-hidden="true">·</span>
          <span>
            Register Total:{' '}
            <span className="font-mono tabular-nums text-[#2a6f3b]">
              {formatCAD(registerTotalCents)}
            </span>
          </span>
          <span className="text-slate-300" aria-hidden="true">·</span>
          <span>Issued quote lines are read-only snapshots</span>
        </div>
      </div>

      {/* Issued Quotes Table */}
      <div className="ui-card overflow-hidden">
        {loading ? (
          <TableSkeleton rows={3} rowHeightClass="h-11" cells={['h-4 w-24', 'h-4 w-24', 'h-4 w-44']} />
        ) : quotes.length === 0 ? (
          <div className="ui-empty-state">
            <div aria-hidden="true" className="ui-icon-tile mb-4 h-12 w-12">
              {hasFilters ? <Search className="h-6 w-6" /> : <FileText className="h-6 w-6" />}
            </div>
            <h3 className="ui-empty-title">
              {hasFilters ? 'No matching issued quotes' : 'No issued quotes yet'}
            </h3>
            <p className="ui-empty-description">
              {hasFilters
                ? 'Try clearing or adjusting your search term and date range.'
                : 'Build a quote in Customer Quote and click Issue Quote to store an immutable record here.'}
            </p>
            {!hasFilters && canCreateQuote && (
              <button type="button" onClick={onStartNewQuote} className="ui-btn-primary mt-5">
                <Plus className="h-3.5 w-3.5" />
                Create Customer Quote
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-max border-collapse text-left text-sm">
              <thead>
                {/* Every column name keeps the case it is written in. The sortable names sit
                    inside buttons, and browsers disagree on whether a button inherits
                    text-transform — so the row opts out of the shared head's uppercasing
                    rather than spelling one row's names two ways depending on which cell
                    happens to hold a button. */}
                <tr className="ui-table-head normal-case">
                  <th className="px-4 py-3 w-36 text-left">
                    <button
                      type="button"
                      onClick={() => toggleSort('quote_number')}
                      className="inline-flex cursor-pointer items-center gap-1 hover:text-slate-800"
                    >
                      Quote Number
                      <ArrowUpDown className="h-3 w-3 opacity-70" />
                    </button>
                  </th>
                  <th className="px-4 py-3 w-32 text-left">
                    <button
                      type="button"
                      onClick={() => toggleSort('quote_date')}
                      className="inline-flex cursor-pointer items-center gap-1 hover:text-slate-800"
                    >
                      Issue Date
                      <ArrowUpDown className="h-3 w-3 opacity-70" />
                    </button>
                  </th>
                  <th className="px-4 py-3 w-36 text-left">
                    <button
                      type="button"
                      onClick={() => toggleSort('finished_date')}
                      className="inline-flex cursor-pointer items-center gap-1 hover:text-slate-800"
                    >
                      Completed Date
                      <ArrowUpDown className="h-3 w-3 opacity-70" />
                    </button>
                  </th>
                  <th className="px-4 py-3 w-40 text-left">
                    <button
                      type="button"
                      onClick={() => toggleSort('customer_name')}
                      className="inline-flex cursor-pointer items-center gap-1 hover:text-slate-800"
                    >
                      Customer
                      <ArrowUpDown className="h-3 w-3 opacity-70" />
                    </button>
                  </th>
                  <th className="px-4 py-3 w-32 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('total_cents')}
                      className="inline-flex cursor-pointer items-center justify-end gap-1 hover:text-slate-800"
                    >
                      Total
                      <ArrowUpDown className="h-3 w-3 opacity-70" />
                    </button>
                  </th>
                  <th className="px-4 py-3 w-32 text-right">Status</th>
                  <th className="px-4 py-3 w-72 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {quotes.map((q) => (
                  <tr key={q.id} className="bg-white transition-colors hover:bg-slate-50/70">
                    <td className="px-4 py-3 text-left font-mono text-xs text-[#084091]">
                      {q.quote_number}
                    </td>
                    <td className="px-4 py-3 text-left font-mono text-xs tabular-nums text-slate-500">
                      {q.quote_date}
                    </td>
                    {/* The day the work was done, beside the day the quote was issued. A date
                        exists only while the quote carries Finished, and the seller corrects it
                        in place: a click turns the date into a picker, and a whole day chosen
                        writes straight through. While no date is set the column keeps only its
                        placeholder dash, so every row of the grid reads whole. */}
                    <td className="px-4 py-3 text-left font-mono text-xs tabular-nums text-slate-500">
                      {q.status === 'finished' ? (
                        finishedDateEditing === q.id && canManage ? (
                          <input
                            type="date"
                            autoFocus
                            defaultValue={q.finished_date ?? ''}
                            disabled={finishedDateSaving === q.id}
                            onChange={(e) => {
                              const value = e.target.value;
                              // A half-typed date reads as an empty value: only a whole day
                              // chosen is written, and an unchanged one is not written at all.
                              if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
                                void handleSaveFinishedDate(q, value);
                              }
                            }}
                            onBlur={() => setFinishedDateEditing(null)}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') setFinishedDateEditing(null);
                            }}
                            className="ui-input-sm w-40 font-mono"
                            aria-label={`Completed date of quote ${q.quote_number}`}
                          />
                        ) : canManage ? (
                          <button
                            type="button"
                            onClick={() => setFinishedDateEditing(q.id)}
                            className="cursor-pointer rounded hover:text-slate-800"
                            title="Change completed date"
                            aria-label={`Completed date of quote ${q.quote_number}: ${q.finished_date ?? 'none'}. Change completed date`}
                          >
                            {q.finished_date ?? '—'}
                          </button>
                        ) : (
                          <span>{q.finished_date ?? '—'}</span>
                        )
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-4 py-3 text-left text-sm font-medium text-slate-900">
                      <span className="block max-w-32 truncate">
                        {q.customer_name || <span className="text-slate-400">Walk-in / General</span>}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-[#2a6f3b]">
                      {formatCAD(q.total_cents)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {canManage ? (
                        // The badge is the picker's button, so its affordance must be visible
                        // without relying on a pointer cursor or a hover-only tooltip.
                        <button
                          type="button"
                          onClick={(e) => toggleStatusMenu(q, e.currentTarget)}
                          className={`${STATUS_BADGE_CLASS[q.status]} cursor-pointer transition-shadow hover:ring-2 hover:ring-[#084091]/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#084091]/30 focus-visible:ring-offset-1`}
                          aria-haspopup="listbox"
                          aria-expanded={statusMenu?.quoteId === q.id}
                          aria-label={`Status of quote ${q.quote_number}: ${quoteStatusLabel(q.status)}. Change status`}
                          title="Click to change status"
                        >
                          {quoteStatusLabel(q.status)}
                          <ChevronDown
                            className={`h-3 w-3 shrink-0 transition-transform duration-200 ${
                              statusMenu?.quoteId === q.id ? 'rotate-180' : ''
                            }`}
                            aria-hidden="true"
                          />
                        </button>
                      ) : (
                        <span className={STATUS_BADGE_CLASS[q.status]}>
                          {quoteStatusLabel(q.status)}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleViewQuote(q.id)}
                          className="ui-btn-small"
                        >
                          <Eye className="h-3 w-3 text-[#084091]" />
                          View
                        </button>
                        {canExport && (
                          <button
                            type="button"
                            onClick={() =>
                              downloadProtectedFile(
                                `/api/quotes/${q.id}/export/pdf`,
                                `${q.quote_number}.pdf`
                              ).catch((err) =>
                                onNotify('error', err instanceof Error ? err.message : 'Export failed.')
                              )
                            }
                            className="ui-btn-small"
                            title="Export PDF"
                          >
                            <FileText className="h-3 w-3 text-[#084091]" />
                            PDF
                          </button>
                        )}
                        {canManage && canCreateQuote && (
                          <button
                            type="button"
                            onClick={() => onCopyToNewQuote(q.id)}
                            className="ui-btn-small ui-btn-small-green"
                            title="Copy to new quote using current prices"
                          >
                            <Copy className="h-3 w-3" />
                            Copy
                          </button>
                        )}
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(q)}
                            className="ui-btn-icon-danger"
                            title="Delete issued quote"
                            aria-label={`Delete quote ${q.quote_number}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* The Status picker, drawn at its button in viewport coordinates so the scrolling
          table cannot clip it. All four outcomes are listed, the current one marked. */}
      {statusMenu && statusMenuQuote && (
        <>
          <div
            className="fixed inset-0 z-40 cursor-default"
            onClick={() => setStatusMenu(null)}
            aria-hidden="true"
          />
          <div
            role="listbox"
            aria-label={`Status of quote ${statusMenuQuote.quote_number}`}
            className="fixed z-50 w-44 rounded-xl border border-slate-200 bg-white p-1 shadow-lg"
            style={{
              left: statusMenu.left,
              top: statusMenu.top,
              transform: statusMenu.openUp ? 'translateY(-100%)' : undefined,
            }}
          >
            {QUOTE_STATUSES.map((status) => {
              const current = statusMenuQuote.status === status;
              return (
                <button
                  key={status}
                  type="button"
                  role="option"
                  aria-selected={current}
                  disabled={statusSaving === statusMenuQuote.id}
                  onClick={() =>
                    current
                      ? setStatusMenu(null)
                      : void handleSetStatus(statusMenuQuote, status)
                  }
                  className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-slate-50 disabled:cursor-wait disabled:opacity-50"
                >
                  <span className={STATUS_BADGE_CLASS[status]}>{quoteStatusLabel(status)}</span>
                  {current && <Check className="h-3.5 w-3.5 text-slate-500" aria-label="Current status" />}
                </button>
              );
            })}
          </div>
        </>
      )}

      <ConfirmModal
        open={deleteTarget !== null}
        title="Delete Issued Quote?"
        message={`Are you sure you want to permanently delete issued quote ${deleteTarget?.quote_number ?? ''}? This cannot be undone, and future quote numbers will continue incrementing without reusing this number.`}
        confirmLabel="Delete Quote"
        tone="danger"
        busy={deleting}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
