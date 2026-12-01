import { FileText } from 'lucide-react';
import { downloadProtectedFile } from '../utils/api';

interface ExportPdfButtonProps {
  /** Base URL of the export endpoints, e.g. '/api/colors/export'. */
  baseUrl: string;
  /** Optional query string appended after the format segment, e.g. '?search=...'. */
  query?: string;
  /** Fallback filename when the server does not send Content-Disposition. */
  fallbackBaseName: string;
  onError: (message: string) => void;
}

/**
 * PDF export button — shared by the Colors, Products and Issued Quotes views
 * (identical markup in all three).
 */
export function ExportPdfButton({ baseUrl, query = '', fallbackBaseName, onError }: ExportPdfButtonProps) {
  return (
    <button
      type="button"
      onClick={() =>
        downloadProtectedFile(`${baseUrl}/pdf${query}`, `${fallbackBaseName}.pdf`).catch((err) =>
          onError(err instanceof Error ? err.message : 'Export failed.')
        )
      }
      className="ui-btn-secondary"
    >
      <FileText className="h-3.5 w-3.5 text-[#084091]" />
      Export PDF
    </button>
  );
}
