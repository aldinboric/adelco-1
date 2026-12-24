import { AlertTriangle, X } from 'lucide-react';
import { useEscapeToClose } from '../hooks/useEscapeToClose';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'danger',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  useEscapeToClose(open, onCancel);

  if (!open) return null;

  return (
    <div
      className="ui-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
    >
      <div className="ui-modal-center">
        <div className="ui-modal-panel max-w-md">
          <div className="ui-modal-header">
            <div className="flex items-center gap-2.5">
              <div
                aria-hidden="true"
                className={`ui-icon-tile h-9 w-9 ${
                  tone === 'danger' ? 'border-red-200 bg-red-50 text-red-600' : ''
                }`}
              >
                <AlertTriangle className="h-4 w-4" />
              </div>
              <h3 id="confirm-modal-title" className="ui-modal-title">
                {title}
              </h3>
            </div>
            <button
              type="button"
              onClick={onCancel}
              disabled={busy}
              className="ui-icon-btn"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="px-6 py-4 text-sm leading-relaxed text-slate-600">{message}</div>
          <div className="ui-modal-footer">
            <button
              type="button"
              onClick={onCancel}
              disabled={busy}
              className="ui-btn-secondary"
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              onClick={onConfirm}
              disabled={busy}
              className={tone === 'danger' ? 'ui-btn-danger' : 'ui-btn-primary'}
            >
              {busy ? 'Processing...' : confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
