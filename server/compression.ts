import compression from 'compression';
import type { RequestHandler } from 'express';

/**
 * A body smaller than this is not worth a gzip frame: the frame's header and the reader's
 * work cost about what the handful of bytes saves. It is also the size below which nobody
 * sees the difference on a local network.
 */
const THRESHOLD_BYTES = 1024;

/**
 * The one place the app decides how a response travels over the wire.
 *
 * The app serves itself: there is no CDN or reverse proxy in front of it, so nothing else
 * would compress the 263 KB entry script, the 56 KB stylesheet or the 50 KB catalog read.
 * Doing it in process means every deployment gets it without a second thing to configure.
 *
 * What is left alone is deliberate. The default filter reads the response's type, so PNG and
 * JPEG product thumbnails, PDF documents, the backup ZIP, and WOFF2 fonts pass through
 * untouched: they are already stored compressed, and re-encoding them spends CPU to make the
 * bytes grow. The threshold keeps one-line JSON answers from gaining a frame they do not
 * need — and, because a compressed response loses its `Content-Length`, it keeps the small
 * ones measurable.
 *
 * Compression is CPU work on the same thread the PDF renderers draw on (see ADR-0014), which
 * is why nothing here compresses ahead of time: the shared `Vary: Accept-Encoding` and the
 * app's own `Cache-Control` rules let a browser keep the compressed copy it was given.
 */
export function compressResponses(): RequestHandler {
  return compression({ threshold: THRESHOLD_BYTES });
}
