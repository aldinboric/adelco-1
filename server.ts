import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import multer from 'multer';
import path from 'path';
import {
  ensureInitialAdminUser,
  isHttpsRequest,
  rateLimitApiMutations,
  verifySameOriginForMutations,
} from './server/auth.ts';
import { IMAGE_TYPE_REFUSAL } from './server/catalogImage.ts';
import { compressResponses } from './server/compression.ts';
import { ensureDataDirs, getDb, seedInitialDataIfEmpty } from './server/db.ts';
import { settleInterruptedRestore } from './server/restoreSettle.ts';
import { resolveRunMode } from './server/runMode.ts';
import { createAuthRouter } from './server/routes/authRoutes.ts';
import { createBackupRouter } from './server/routes/backupRoutes.ts';
import { createCatalogRouter } from './server/routes/catalogRoutes.ts';
import { createQuoteRouter } from './server/routes/quoteRoutes.ts';
import { createServicesRouter } from './server/routes/servicesRoutes.ts';

const PORT = Number.parseInt(process.env.PORT ?? '3000', 10) || 3000;

async function startServer() {
  // Which way this process runs is settled before it touches the catalog, so a start that cannot
  // serve a build says so and exits instead of quietly opening the development server over the
  // project directory. `server/runMode.ts` holds the rule and `runMode.test.ts` its cases.
  const distDir = path.resolve(process.cwd(), 'dist');
  const runMode = resolveRunMode({
    nodeEnv: process.env.NODE_ENV,
    devFlag: process.env.ADELCO_DEV,
    // The page production answers with, not the folder: a build that failed after making `dist/`
    // would otherwise open a port that errors on every request.
    hasBuild: fs.existsSync(path.join(distDir, 'index.html')),
  });
  if (!runMode.ok) {
    console.error(runMode.error);
    process.exit(1);
  }
  const isProduction = runMode.mode === 'production';

  // Before anything reads the catalog: a process that died in the middle of a restore left half of
  // the archive beside half of the seller's own, and a catalog of neither is what the app must
  // never answer from (`server/restoreSettle.ts` states the rule it is put back by).
  settleInterruptedRestore();
  ensureDataDirs();
  getDb();
  await seedInitialDataIfEmpty();
  const seededAdmin = ensureInitialAdminUser();
  if (seededAdmin.created) {
    if (seededAdmin.initialPassword) {
      console.log(
        'Initial administrator "admin" created with this one-time password: ' +
          seededAdmin.initialPassword +
          '\nSign in and set your own password now. This password is not shown again.'
      );
    } else {
      console.log(
        'Initial administrator "admin" created with the password from ADELCO_INITIAL_ADMIN_PASSWORD.'
      );
    }
  }

  const app = express();
  // Only trust X-Forwarded-* headers when the app actually runs behind a reverse
  // proxy (set TRUST_PROXY=1). When exposed directly, a client could spoof
  // X-Forwarded-For and rotate IPs to bypass the rate limiters (req.ip would be
  // attacker-controlled). trust proxy = false keeps req.ip = the real socket peer.
  const trustProxy = process.env.TRUST_PROXY === '1' ? 1 : false;
  app.set('trust proxy', trustProxy);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));
  // Before every route and before the static/SPA handler: what leaves the process is what
  // gets compressed, whichever door it left by.
  app.use(compressResponses());

  // Security headers
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');

    if (isProduction) {
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      if (isHttpsRequest(req)) {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
      }
      res.setHeader(
        'Content-Security-Policy',
        [
          "default-src 'self'",
          "script-src 'self'",
          "style-src 'self' 'unsafe-inline'",
          "font-src 'self'",
          "img-src 'self' data: blob:",
          "connect-src 'self'",
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self'",
          "frame-ancestors 'self'",
        ].join('; ')
      );
    }

    next();
  });

  // Global rate limit on API mutations + strict no-store caching + Same-Origin CSRF
  // validation on all /api/* routes
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    rateLimitApiMutations(req, res, next);
  });
  app.use('/api', verifySameOriginForMutations);

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.use('/api', createAuthRouter());
  app.use('/api', createCatalogRouter());
  app.use('/api', createQuoteRouter());
  app.use('/api', createServicesRouter());
  app.use('/api', createBackupRouter());

  // Catch-all 404 JSON for unknown /api routes
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // ============================================================================
  // VITE / STATIC SERVING
  // ============================================================================
  const httpServer = http.createServer(app);

  if (isProduction) {
    // Hashed /assets/* files are immutable; index.html must always be revalidated.
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders(res, filePath) {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: disableHmr
        ? { middlewareMode: true, hmr: false, ws: false }
        : { middlewareMode: true, hmr: { server: httpServer } },
      appType: 'spa',
    });

    if (disableHmr) {
      app.get('/@vite/client', async (_req: Request, res: Response, next: NextFunction) => {
        try {
          const result = await vite.transformRequest('/@vite/client');
          if (!result) {
            next();
            return;
          }
          const patched = result.code
            .replace('await wsTransport.connect(handlers);', 'return;')
            .replace('wsTransport.send(data);', 'return;');
          res.setHeader('Content-Type', 'application/javascript');
          res.send(patched);
        } catch {
          next();
        }
      });
    }

    app.use(vite.middlewares);
  }

  // Global error handler (multer upload limits, invalid JSON, unhandled errors)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;

    if (err instanceof multer.MulterError) {
      const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
      res.status(status).json({
        error:
          err.code === 'LIMIT_FILE_SIZE'
            ? 'Uploaded file exceeds the maximum allowed size.'
            : err.message,
      });
      return;
    }

    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }

    // The net under the photo field: a route that states this sentence without `photoField`
    // ahead of it is answered by the same words, compared by name so it cannot drift from the
    // one `catalogImage.ts` writes.
    if (err instanceof Error && err.message === IMAGE_TYPE_REFUSAL) {
      res.status(400).json({ error: err.message });
      return;
    }

    console.error('Unhandled server error:', err);
    res.status(500).json({ error: 'An unexpected internal error occurred.' });
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`AdelCo Inc. app listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
