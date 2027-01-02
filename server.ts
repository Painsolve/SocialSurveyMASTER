import path from 'node:path';
import express from 'express';
import dotenv from 'dotenv';
import { db } from './server/db.ts';
import { getAppEnv, isLiveEnv } from './server/env.ts';
import { initializeStartupDatabaseState } from './server/mirror.ts';
import { startArenaAutoSweepWorker } from './server/arena.ts';
import { attachRequestContext, requireExternalApiKey, sendError, type RequestWithContext } from './server/middleware/tenant.ts';
import { assertProductionSecurityConfig } from './server/security.ts';
import { coreAdminRouter } from './server/routes/coreAdmin.ts';
import { platformCoreRouter } from './server/routes/platformCore.ts';
import { platformSSRouter } from './server/routes/platformSS.ts';
import { APP_VERSION } from './src/version.ts';

dotenv.config();

async function startServer() {
  assertProductionSecurityConfig();
  const app = express();
  const port = Number(process.env.PORT ?? 3000);

  const serveStatic = process.env.SERVE_STATIC?.trim().toLowerCase() !== 'false';

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (!isLiveEnv() || !serveStatic || req.path.startsWith('/v1')) {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    }
    return next();
  });

  app.get('/robots.txt', (_req, res) => {
    res.type('text/plain');
    if (!isLiveEnv() || !serveStatic) {
      return res.send('User-agent: *\nDisallow: /\n');
    }
    return res.send('User-agent: *\nAllow: /\nDisallow: /v1/\n');
  });
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    })
  );

  // Scoped CORS allowlist (never wildcard on authenticated routes)
  app.use(async (req, res, next) => {
    try {
      const origin = req.headers.origin;
      if (origin) {
        const normalizeOrigin = (value: string) => value.trim().replace(/\/+$/, '');
        const allowedOrigins = new Set<string>();
        const envOriginSources = [
          process.env.APP_URL,
          process.env.ADMIN_APP_URL,
          process.env.CORS_ALLOWED_ORIGINS,
        ];
        for (const source of envOriginSources) {
          if (!source) continue;
          for (const part of source.split(',')) {
            const clean = normalizeOrigin(part);
            if (clean) allowedOrigins.add(clean);
          }
        }

        const platformRows = (await db
          .prepare(`SELECT web_origins FROM platforms WHERE is_active = 1`)
          .all()) as Array<{ web_origins: string }>;
        for (const row of platformRows) {
          try {
            const list = JSON.parse(row.web_origins) as string[];
            list.forEach((o) => {
              const clean = typeof o === 'string' ? normalizeOrigin(o) : '';
              if (clean) allowedOrigins.add(clean);
            });
          } catch {
            // ignore invalid JSON
          }
        }

        const normalizedOrigin = normalizeOrigin(origin);
        const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(normalizedOrigin);
        const isRunApp = /^https:\/\/[a-z0-9-]+\.run\.app$/i.test(normalizedOrigin);
        const isPagesDev = /^https:\/\/[a-z0-9-]+\.pages\.dev$/i.test(normalizedOrigin);
        const isTestCustomDomain = /^https:\/\/(test|[a-z0-9-]+-test)\.socialsurvey\.co\.uk$/i.test(normalizedOrigin);
        const originPermitted = isLiveEnv()
          ? allowedOrigins.has(normalizedOrigin)
          : allowedOrigins.has(normalizedOrigin) || isLocal || isRunApp || isPagesDev || isTestCustomDomain;

        if (originPermitted) {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Vary', 'Origin');
          res.setHeader('Access-Control-Allow-Credentials', 'true');
          res.setHeader(
            'Access-Control-Allow-Headers',
            'Content-Type, Authorization, X-Platform-Id, X-Platform-Key-Id, X-Platform-Timestamp, X-Platform-Nonce, X-Platform-Signature, X-Device-Fingerprint, X-Timezone, X-Turnstile-Token, X-Api-Key'
          );
          res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
        }
      }

      if (req.method === 'OPTIONS') {
        return res.status(204).end();
      }
      return next();
    } catch (err) {
      return next(err);
    }
  });

  app.use(attachRequestContext);
  app.use(requireExternalApiKey);

  // Mount Core + Platform APIs
  app.use(coreAdminRouter);
  app.use(platformCoreRouter);
  app.use(platformSSRouter);

  // Unknown API route handler
  app.use('/v1', (req, res) => {
    return sendError(res, req as any, 404, 'ENDPOINT_NOT_FOUND', `No API route matches ${req.method} ${req.originalUrl}`);
  });

  // Ensure unexpected errors on /v1/* always return JSON instead of Express HTML
  app.use('/v1', (err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('Unhandled /v1 API error:', err);
    if (res.headersSent) return;
    return sendError(res, req as any, 500, 'INTERNAL_ERROR', 'An unexpected server error occurred.');
  });

  // Root path handler for API discovery, external clients (Pilot, bots), and health probes
  app.get('/', (req, res, next) => {
    const ctx = req as RequestWithContext;
    const isApiClient = Boolean(
      ctx.externalKey ||
      req.headers['x-api-key'] ||
      req.headers['x-platform-key-id'] ||
      String(req.headers.authorization ?? '').startsWith('Bearer ext_') ||
      req.headers.accept?.includes('application/json')
    );

    if (isApiClient || (!serveStatic && process.env.NODE_ENV === 'production')) {
      return res.json({
        ok: true,
        service: 'socialsurveys-core-api',
        env: getAppEnv(),
        platformId: ctx.platformId ?? 'ss',
        message: 'SocialSurveys API Gateway Active',
        scope: ctx.externalKey ? ctx.externalKey.permissionScope : 'public',
        version: APP_VERSION,
        endpoints: {
          health: '/v1/health',
          platformStatus: '/v1/platform/status',
          adminPlatforms: '/v1/admin/platforms',
          adminAnalytics: '/v1/admin/ss/analytics',
          adminUsers: '/v1/admin/ss/users',
          adminInternalSurveys: '/v1/admin/ss/internal-surveys',
        },
      });
    }
    return next();
  });

  if (!serveStatic) {
    app.get(['/manifest.json', '/sw.js'], (_req, res) => {
      return res.status(404).json({
        ok: false,
        error: {
          code: 'NOT_FOUND',
          message: 'API deployments are not installable web apps.',
        },
      });
    });
  }

  // Serve Vite dev middleware or built SPA in production (disable with SERVE_STATIC=false for API-only deployments)
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (serveStatic) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.json({ ok: true, service: 'core-api', env: getAppEnv() });
    });
  }

  await initializeStartupDatabaseState();
  startArenaAutoSweepWorker();

  // Periodic idempotent auto-settlement for Friend Streaks and Friend Vaults
  const runSocialAutoSettlement = async () => {
    try {
      const { db } = await import('./server/db.ts');
      const { getEffectiveSocialConfig } = await import('./server/socialGuardrails.ts');
      const { settleFriendStreaksForWindow } = await import('./server/friendStreaks.ts');
      const { settleFriendVaultsForWindow } = await import('./server/friendVaults.ts');
      const plats = (await db.prepare(`SELECT id FROM platforms WHERE is_active = 1`).all()) as Array<{ id: string }>;
      for (const p of plats) {
        const cfg = await getEffectiveSocialConfig(p.id);
        if (cfg.friendStreaks.enabled && cfg.friendStreaks.autoSettle) {
          await settleFriendStreaksForWindow({ platformId: p.id, settledBy: 'auto' });
        }
        if (cfg.friendVaults.enabled && cfg.friendVaults.autoSettle) {
          await settleFriendVaultsForWindow({ platformId: p.id, settledBy: 'auto' });
        }
      }
    } catch (err) {
      console.warn('[social-settlement] auto-settlement check failed:', err instanceof Error ? err.message : err);
    }
  };
  const startupSocialTimer = setTimeout(() => void runSocialAutoSettlement(), 5000);
  startupSocialTimer.unref?.();
  const socialTimer = setInterval(() => void runSocialAutoSettlement(), 15 * 60_000);
  socialTimer.unref?.();

  app.listen(port, '0.0.0.0', () => {
    console.log(`Core & Platform API server [APP_ENV=${getAppEnv()}] listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
