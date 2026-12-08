import { Download, Save, Upload, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useEscapeToClose } from '../hooks/useEscapeToClose';
import { apiFetch, downloadProtectedFile } from '../utils/api';
import { ConfirmModal } from './ConfirmModal';

interface SettingsBackupModalProps {
  open: boolean;
  /** The archive and the restore carry the users table, so they stay with the administrator. */
  canManageBackups: boolean;
  onClose: () => void;
  onRestored: () => Promise<void>;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

/** Nesting ships on, so only an explicit `false` from the server closes the toggle. */
function nestingAllowedFrom(payload: { component_nesting_allowed?: unknown } | null): boolean {
  return payload?.component_nesting_allowed !== false;
}

export function SettingsBackupModal({
  open,
  canManageBackups,
  onClose,
  onRestored,
  onNotify,
}: SettingsBackupModalProps) {
  const [quotePrefix, setQuotePrefix] = useState('');
  const [savingPrefix, setSavingPrefix] = useState(false);
  const [nestingAllowed, setNestingAllowed] = useState(true);
  const [savingNesting, setSavingNesting] = useState(false);

  const [pendingZipFile, setPendingZipFile] = useState<File | null>(null);
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    if (!open) return;
    apiFetch('/api/settings')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        setQuotePrefix(d.quote_prefix ?? '');
        setNestingAllowed(nestingAllowedFrom(d));
      })
      .catch(() => undefined);
  }, [open]);

  useEscapeToClose(open, onClose);

  if (!open) return null;

  const handleSavePrefix = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPrefix(true);
    try {
      const res = await apiFetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ quote_prefix: quotePrefix }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save settings.');
      setQuotePrefix(data.quote_prefix);
      onNotify('success', 'Workstation settings saved.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSavingPrefix(false);
    }
  };

  // The toggle is written on the spot, and the state only moves when the server accepts it: a
  // refused close leaves the switch where it was, with the refusal naming the Products in the way.
  const handleToggleNesting = async (next: boolean) => {
    setSavingNesting(true);
    try {
      const res = await apiFetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ component_nesting_allowed: next }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save settings.');
      setNestingAllowed(nestingAllowedFrom(data));
      onNotify('success', next ? 'Component nesting allowed.' : 'Component nesting closed.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSavingNesting(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingZipFile) return;
    setRestoring(true);
    try {
      const formData = new FormData();
      formData.append('backup', pendingZipFile);
      const res = await apiFetch('/api/backup/restore', { method: 'POST', body: formData });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Restore failed.');
      setPendingZipFile(null);
      await onRestored();
      onNotify('success', 'Backup restored successfully.');
      onClose();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Restore failed.');
      setPendingZipFile(null);
    } finally {
      setRestoring(false);
    }
  };

  const sampleNumber = quotePrefix.trim()
    ? `${new Date().getFullYear()}-${quotePrefix.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '')}-0001`
    : `${new Date().getFullYear()}-0001`;

  return (
    <>
      <div
        className="ui-modal-backdrop"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
      >
        <div className="flex min-h-full items-center justify-center p-4">
          <div className="ui-modal-panel max-w-lg">
            <div className="ui-modal-header">
              <h3 id="settings-modal-title" className="text-base font-semibold text-slate-900">
                {canManageBackups ? 'Backup, Restore & Settings' : 'Workstation Settings'}
              </h3>
              <button type="button" onClick={onClose} className="ui-icon-btn" aria-label="Close">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="divide-y divide-slate-100 px-6 py-2">
              {/* Backup Section — the archive and the restore carry every account, so the
                  administrator alone is offered them. */}
              {canManageBackups && (
                <div className="py-4">
                  <h4 className="text-sm font-semibold text-slate-900">
                    Save & Transfer Data Backup
                  </h4>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500">
                    Packages your entire SQLite database (colors, products, issued quotes) and all product & quote images into a single <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px]">.zip</code> file. Use this to back up your computer or copy catalogs to another workstation.
                  </p>

                  <div className="mt-3.5 flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() =>
                        downloadProtectedFile('/api/backup/download', 'adelco-backup.zip').catch((err) =>
                          onNotify('error', err instanceof Error ? err.message : 'Backup download failed.')
                        )
                      }
                      className="ui-btn-primary"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Save Backup (.zip)
                    </button>

                    <label className="ui-btn-secondary">
                      <Upload className="h-3.5 w-3.5 text-[#2a6f3b]" />
                      Restore Backup (.zip)
                      <input
                        type="file"
                        accept=".zip,application/zip"
                        onChange={(e) => {
                          const f = e.target.files?.[0] ?? null;
                          e.target.value = '';
                          if (f) setPendingZipFile(f);
                        }}
                        className="sr-only"
                      />
                    </label>
                  </div>
                </div>
              )}

              {/* Workstation Prefix Section */}
              <form onSubmit={handleSavePrefix} className="py-4">
                <h4 className="text-sm font-semibold text-slate-900">
                  Optional Workstation Prefix
                </h4>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  Leave blank for standard numbering (<span className="font-mono">2026-0001</span>), or set a short workstation letter (e.g. <span className="font-mono">A</span> or <span className="font-mono">B</span>) if multiple local computers issue quotes independently without collision.
                </p>

                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <input
                    type="text"
                    maxLength={8}
                    value={quotePrefix}
                    onChange={(e) => setQuotePrefix(e.target.value.toUpperCase())}
                    placeholder="Optional (e.g. A)"
                    className="ui-input-sm w-36 font-mono uppercase"
                  />
                  <span className="text-xs text-slate-500">
                    Preview: <strong className="font-mono text-slate-800">{sampleNumber}</strong>
                  </span>
                  <button
                    type="submit"
                    disabled={savingPrefix}
                    className="ui-btn-green ml-auto"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {savingPrefix ? 'Saving...' : 'Save'}
                  </button>
                </div>
              </form>

              {/* Component nesting is a catalog rule rather than a workstation one: it decides
                  whether a Product may be a container and a Component at once (ADR-0006). */}
              <div className="py-4">
                <h4 className="text-sm font-semibold text-slate-900">Component Nesting</h4>
                <p className="mt-1 text-xs leading-relaxed text-slate-500">
                  While allowed, a Product marked as a Component may declare Components of its own.
                  Closing it keeps the catalog two levels deep, where a Product is either a
                  container or a Component. Closing is refused while any Product is both, and
                  nothing is deleted either way.
                </p>

                <label className="mt-3 flex cursor-pointer items-start gap-2 rounded-xl border border-slate-200/80 bg-slate-50/80 px-3 py-2.5">
                  <input
                    type="checkbox"
                    checked={nestingAllowed}
                    disabled={savingNesting}
                    onChange={(e) => void handleToggleNesting(e.target.checked)}
                    className="mt-0.5 h-3.5 w-3.5 accent-[#084091]"
                  />
                  <span className="text-xs font-medium text-slate-700">
                    Allow a Product marked as a Component to declare Components of its own
                  </span>
                </label>
              </div>
            </div>
          </div>
        </div>
      </div>

      <ConfirmModal
        open={pendingZipFile !== null}
        title="Restore From Backup?"
        message={`Restoring "${pendingZipFile?.name ?? ''}" will replace all current Colors, Products, images, and Issued Quotes on this workstation. Make sure you have saved a backup first if needed.`}
        confirmLabel="Restore Backup"
        tone="danger"
        busy={restoring}
        onConfirm={handleConfirmRestore}
        onCancel={() => setPendingZipFile(null)}
      />
    </>
  );
}
