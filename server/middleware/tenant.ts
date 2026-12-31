import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { db } from '../db.ts';
import {
  computeGatewayHmac,
  decryptPlatformSecret,
  extractClientTelemetry,
  timingSafeSecretEquals,
  verifyJwt,
  verifyTurnstileToken,
} from '../security.ts';
import type { PlatformAccessMode, StaffClaims, StaffRole, UserClaims } from '../types.ts';

export interface PlatformRow {
  id: string;
  name: string;
  api_host: string;
  web_origins: string;
  currency_symbol: string;
  cpx_app_id: number | null;
  enabled_modules: string;
  access_mode: PlatformAccessMode;
  require_turnstile: number;
  rate_limit_rpm: number;
  allow_registration: number;
  allow_login: number;
  sessions_revoked_at: string | null;
  maintenance_enabled?: number;
  maintenance_message?: string | null;
  maintenance_grace_minutes?: number;
  maintenance_grace_ends_at?: string | null;
  maintenance_active_at?: string | null;
  maintenance_bypass_user_ids?: string;
  is_active: number;
}

export interface RequestWithContext extends Request {
  requestId?: string;
  rawBody?: string;
  scope?: 'core' | 'admin' | 'platform';
  platformId?: string;
  platform?: PlatformRow;
  platformKeyId?: string;
  userClaims?: UserClaims;
  staffClaims?: StaffClaims;
  externalKey?: {
    id: string;
    platformId: string;
    label: string;
    permissionScope: 'read_only' | 'read_write';
  };
}

export function sendOk(res: Response, req: RequestWithContext, data: unknown, status = 200) {
  return res.status(status).json({
    ok: true,
    data,
    meta: {
      platformId: req.platformId ?? null,
      scope: req.scope ?? 'core',
      requestId: req.requestId ?? crypto.randomUUID(),
      timestamp: new Date().toISOString(),
    },
  });
}

export function sendError(
  res: Response,
  req: RequestWithContext,
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>
) {
  return res.status(status).json({
    ok: false,
    error: {
      code,
      message,
      ...(details ? { details } : {}),
    },
    meta: {
      platformId: req.platformId ?? null,
      requestId: req.requestId ?? crypto.randomUUID(),
    },
  });
}

export async function attachRequestContext(req: RequestWithContext, res: Response, next: NextFunction) {
  req.requestId = `req_${crypto.randomUUID().slice(0, 12)}`;

  try {
    const rawHost = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(':')[0].toLowerCase();
    const platforms = (await db.prepare(`SELECT * FROM platforms WHERE is_active = 1`).all()) as unknown as PlatformRow[];

    // 1. Dedicated Admin API host (admin.api.<domain>)
    if (rawHost.startsWith('admin.api.')) {
      req.scope = 'admin';
      return next();
    }

    // 2. Exact registered platform host (e.g. ss.api.socialsurvey.co.uk) or <platform>.api.<domain>
    const matchedByHost = platforms.find((p) => p.api_host.toLowerCase() === rawHost);
    const hostPrefix = rawHost.includes('.api.') ? rawHost.split('.')[0] : '';
    const matchedByPrefix = hostPrefix ? platforms.find((p) => p.id === hostPrefix) : undefined;
    const hostPlatform = matchedByHost ?? matchedByPrefix;

    if (hostPlatform) {
      // Prevent admin/staff/system endpoints from being accessed on user platform subdomains
      if (req.path.startsWith('/v1/admin') || req.path.startsWith('/v1/staff') || req.path.startsWith('/v1/system')) {
        return sendError(res, req, 404, 'ADMIN_HOST_REQUIRED', 'System and admin endpoints cannot be accessed via platform hosts.');
      }
      req.scope = 'platform';
      req.platformId = hostPlatform.id;
      req.platform = hostPlatform;
      return next();
    }

    // 3. Unified API host / single-host preview/dev fallback (api.<domain> / localhost / *.run.app): route by path or X-Platform-Id
    if (req.path.startsWith('/v1/staff') || req.path.startsWith('/v1/admin')) {
      req.scope = 'admin';
      return next();
    }
    if (req.path === '/v1/health' || req.path.startsWith('/v1/system')) {
      req.scope = 'core';
      return next();
    }

    const headerPlatform = (req.headers['x-platform-id'] as string | undefined)?.trim().toLowerCase();
    const queryPlatform = typeof req.query.platform === 'string' ? req.query.platform.trim().toLowerCase() : undefined;
    const candidateId = headerPlatform || queryPlatform || 'ss';
    const matched = platforms.find((p) => p.id === candidateId);

    if (matched) {
      req.scope = 'platform';
      req.platformId = matched.id;
      req.platform = matched;
    } else {
      req.scope = 'core';
    }

    return next();
  } catch (err) {
    return next(err);
  }
}

export function requirePlatformContext(req: RequestWithContext, res: Response, next: NextFunction) {
  if (!req.platformId || !req.platform) {
    return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Unknown or inactive platform host.');
  }
  return next();
}

export async function requirePlatformClient(req: RequestWithContext, res: Response, next: NextFunction) {
  if (req.externalKey) {
    return next();
  }

  if (!req.platformId || !req.platform) {
    return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform context is required.');
  }

  try {
    const keyPrefix = String(req.headers['x-platform-key-id'] ?? '').trim();
    const tsHeader = String(req.headers['x-platform-timestamp'] ?? '').trim();
    const nonceHeader = String(req.headers['x-platform-nonce'] ?? '').trim();
    const sigHeader = String(req.headers['x-platform-signature'] ?? '').trim();

    const hasAnyGatewayHeader = Boolean(keyPrefix || tsHeader || nonceHeader || sigHeader);

    if (req.platform.access_mode === 'strict_gateway' && !hasAnyGatewayHeader) {
      return sendError(
        res,
        req,
        403,
        'PLATFORM_AUTH_REQUIRED',
        'Direct API calls are disabled for this platform. Requests must be signed by an authorized platform gateway.'
      );
    }

    if (hasAnyGatewayHeader) {
      if (!keyPrefix || !tsHeader || !nonceHeader || !sigHeader) {
        return sendError(
          res,
          req,
          403,
          'INVALID_PLATFORM_HEADERS',
          'Incomplete platform gateway signature headers.'
        );
      }

      const tsNum = Number(tsHeader);
      const nowSec = Math.floor(Date.now() / 1000);
      if (!Number.isFinite(tsNum) || Math.abs(nowSec - tsNum) > 30) {
        return sendError(
          res,
          req,
          403,
          'PLATFORM_SIGNATURE_EXPIRED',
          'Platform gateway timestamp is outside the 30-second window.'
        );
      }

      const keyRow = (await db
        .prepare(`
          SELECT id, secret_encrypted, status, expires_at
          FROM platform_api_keys
          WHERE platform_id = ? AND key_prefix = ?
        `)
        .get(req.platformId, keyPrefix)) as
        | { id: string; secret_encrypted: string; status: string; expires_at: string | null }
        | undefined;

      if (!keyRow || keyRow.status === 'revoked') {
        return sendError(res, req, 403, 'PLATFORM_KEY_INVALID', 'Platform API key is unknown or revoked.');
      }

      if (keyRow.expires_at && new Date(keyRow.expires_at).getTime() <= Date.now()) {
        return sendError(res, req, 403, 'PLATFORM_KEY_EXPIRED', 'Platform API key has expired.');
      }

      const secret = decryptPlatformSecret(keyRow.secret_encrypted);
      if (!secret) {
        return sendError(res, req, 500, 'PLATFORM_KEY_DECRYPT_ERROR', 'Platform credential verification error.');
      }

      const expectedSig = computeGatewayHmac({
        secret,
        method: req.method,
        pathWithQuery: req.originalUrl,
        timestamp: tsHeader,
        nonce: nonceHeader,
        rawBody: req.rawBody ?? '',
      });

      if (!timingSafeSecretEquals(sigHeader.toLowerCase(), expectedSig.toLowerCase())) {
        return sendError(res, req, 403, 'PLATFORM_SIGNATURE_INVALID', 'Invalid platform HMAC signature.');
      }

      // Replay protection check
      const nowIso = new Date().toISOString();
      await db.prepare(`DELETE FROM request_nonces WHERE expires_at <= ?`).run(nowIso);
      try {
        await db.prepare(`INSERT INTO request_nonces (key_id, nonce, expires_at) VALUES (?, ?, ?)`).run(
          keyRow.id,
          nonceHeader.slice(0, 128),
          new Date(Date.now() + 60_000).toISOString()
        );
      } catch {
        return sendError(res, req, 403, 'PLATFORM_NONCE_REPLAYED', 'Gateway request nonce has already been used.');
      }

      await db.prepare(`UPDATE platform_api_keys SET last_used_at = ? WHERE id = ?`).run(nowIso, keyRow.id);
      req.platformKeyId = keyRow.id;
    }

    return next();
  } catch (err) {
    return next(err);
  }
}

// Sliding-window in-memory rate limiter keyed by platformId + IP hash + bucket
const rateLimitStore = new Map<string, number[]>();

function checkSlidingWindowLimit(key: string, limit: number): boolean {
  const now = Date.now();
  const cutoff = now - 60_000;

  const existing = rateLimitStore.get(key) ?? [];
  const recent = existing.filter((ts) => ts > cutoff);

  if (recent.length >= limit) {
    return false;
  }

  recent.push(now);
  rateLimitStore.set(key, recent);

  if (rateLimitStore.size > 5000) {
    for (const [k, list] of rateLimitStore.entries()) {
      if (list.every((ts) => ts <= cutoff)) {
        rateLimitStore.delete(k);
      }
    }
  }

  return true;
}

export function rateLimitByIp(bucket: string, maxRequestsPerMinute: number) {
  return (req: RequestWithContext, res: Response, next: NextFunction) => {
    const telemetry = extractClientTelemetry(req);
    const limit = Math.max(1, Math.trunc(maxRequestsPerMinute));
    const key = `global:${bucket}:${telemetry.ipHash || 'anon'}`;

    if (!checkSlidingWindowLimit(key, limit)) {
      return sendError(
        res,
        req,
        429,
        'RATE_LIMITED',
        'Too many requests. Please wait a moment before trying again.',
        { retryAfterSeconds: 60 }
      );
    }

    return next();
  };
}

export function rateLimitPlatform(bucket: string, maxRequestsPerMinute?: number) {
  return (req: RequestWithContext, res: Response, next: NextFunction) => {
    const telemetry = extractClientTelemetry(req);
    const platformRpm = Math.max(10, Number(req.platform?.rate_limit_rpm ?? 120));
    const limit =
      maxRequestsPerMinute !== undefined
        ? Math.max(1, Math.min(maxRequestsPerMinute, platformRpm))
        : platformRpm;
    const key = `${req.platformId ?? 'core'}:${bucket}:${telemetry.ipHash || 'anon'}`;

    if (!checkSlidingWindowLimit(key, limit)) {
      return sendError(
        res,
        req,
        429,
        'RATE_LIMITED',
        'Too many requests. Please wait a moment before trying again.',
        { retryAfterSeconds: 60 }
      );
    }

    return next();
  };
}

export async function requireTurnstileIfEnabled(req: RequestWithContext, res: Response, next: NextFunction) {
  if (!req.platform || req.platform.require_turnstile !== 1) {
    return next();
  }

  const bodyObj = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const token =
    (typeof req.headers['x-turnstile-token'] === 'string' ? req.headers['x-turnstile-token'] : undefined) ??
    (typeof bodyObj.turnstileToken === 'string' ? bodyObj.turnstileToken : undefined);
  const telemetry = extractClientTelemetry(req);
  const check = await verifyTurnstileToken(token, telemetry.ipAddress);

  if (!check.ok) {
    return sendError(res, req, 403, 'TURNSTILE_FAILED', check.reason || 'Human verification failed.');
  }
  return next();
}

export async function requireUserAuth(req: RequestWithContext, res: Response, next: NextFunction) {
  if (!req.platformId) {
    return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform context is required.');
  }

  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return sendError(res, req, 401, 'UNAUTHORIZED', 'Missing Bearer access token.');
    }

    const token = authHeader.slice('Bearer '.length).trim();
    const claims = verifyJwt<UserClaims>(token);
    if (!claims || claims.type !== 'user') {
      return sendError(res, req, 401, 'INVALID_TOKEN', 'Invalid or expired user token.');
    }

    // Strict tenant isolation: token issued on `ss` cannot authenticate on `pp`
    if (claims.platformId !== req.platformId) {
      return sendError(res, req, 403, 'PLATFORM_MISMATCH', 'Token does not belong to this platform.');
    }

    if (req.platform?.sessions_revoked_at) {
      const revokedMs = Date.parse(req.platform.sessions_revoked_at);
      const tokenIssuedMs =
        typeof claims.iatMs === 'number'
          ? claims.iatMs
          : typeof claims.iat === 'number'
            ? claims.iat * 1000
            : 0;
      if (Number.isFinite(revokedMs) && tokenIssuedMs <= revokedMs) {
        return sendError(
          res,
          req,
          401,
          'SESSION_REVOKED',
          'All sessions for this platform were terminated by an administrator. Please sign in again.'
        );
      }
    }

    const user = (await db
      .prepare(`
        SELECT u.status, r.risk_status
        FROM platform_users u
        LEFT JOIN user_risk_profiles r ON r.platform_id = u.platform_id AND r.user_id = u.id
        WHERE u.id = ? AND u.platform_id = ?
      `)
      .get(claims.sub, req.platformId)) as { status: string; risk_status: string | null } | undefined;

    if (!user || user.status !== 'active' || user.risk_status === 'blocked') {
      return sendError(res, req, 401, 'ACCOUNT_INACTIVE', 'Account is suspended or does not exist.');
    }

    req.userClaims = claims;
    return next();
  } catch (err) {
    return next(err);
  }
}

export function requireStaffAuth(allowedRoles?: StaffRole[], platformParamName?: string) {
  return async (req: RequestWithContext, res: Response, next: NextFunction) => {
    try {
      if (req.externalKey && req.staffClaims) {
        if (req.externalKey.permissionScope === 'read_only' && !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase())) {
          return sendError(res, req, 403, 'READ_ONLY_API_KEY', 'This external API key has read-only permission.');
        }

        if (allowedRoles && !allowedRoles.includes(req.staffClaims.role)) {
          return sendError(res, req, 403, 'FORBIDDEN_ROLE', 'External API key has insufficient permissions for this operation.');
        }

        if (platformParamName) {
          const targetPlatformId = req.params[platformParamName];
          if (targetPlatformId && targetPlatformId !== req.externalKey.platformId) {
            return sendError(res, req, 403, 'FORBIDDEN_PLATFORM', 'This external API key cannot access other platform tenants.');
          }
        }

        return next();
      }

      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return sendError(res, req, 401, 'UNAUTHORIZED', 'Missing staff Bearer token.');
      }

      const token = authHeader.slice('Bearer '.length).trim();
      const claims = verifyJwt<StaffClaims>(token);
      if (!claims || claims.type !== 'staff') {
        return sendError(res, req, 401, 'INVALID_STAFF_TOKEN', 'Invalid or expired staff token.');
      }

      const staff = (await db
        .prepare(`SELECT role, assigned_platforms, is_active FROM staff_users WHERE id = ?`)
        .get(claims.sub)) as { role: StaffRole; assigned_platforms: string; is_active: number } | undefined;

      if (!staff || staff.is_active !== 1) {
        return sendError(res, req, 403, 'STAFF_INACTIVE', 'Staff account is inactive.');
      }

      if (allowedRoles && !allowedRoles.includes(staff.role)) {
        return sendError(res, req, 403, 'FORBIDDEN_ROLE', 'Insufficient role permissions for this action.');
      }

      let assignedPlatforms: string[] = [];
      try {
        assignedPlatforms = JSON.parse(staff.assigned_platforms) as string[];
      } catch {
        assignedPlatforms = [];
      }

      if (platformParamName && staff.role !== 'super_admin') {
        const targetPlatformId = req.params[platformParamName];
        if (targetPlatformId && !assignedPlatforms.includes(targetPlatformId)) {
          return sendError(res, req, 403, 'FORBIDDEN_PLATFORM', 'You are not assigned to manage this platform.');
        }
      }

      req.staffClaims = {
        ...claims,
        role: staff.role,
        assignedPlatforms,
      };

      return next();
    } catch (err) {
      return next(err);
    }
  };
}

export async function requireExternalApiKey(req: RequestWithContext, res: Response, next: NextFunction) {
  try {
    const authHeader = String(req.headers.authorization ?? '').trim();
    const apiKeyHeader = String(req.headers['x-api-key'] ?? req.headers['x-platform-api-key'] ?? '').trim();

    let rawToken = '';
    if (authHeader.startsWith('Bearer ext_')) {
      rawToken = authHeader.slice('Bearer '.length).trim();
    } else if (authHeader.startsWith('ext_')) {
      rawToken = authHeader;
    } else if (apiKeyHeader.startsWith('ext_')) {
      rawToken = apiKeyHeader;
    }

    if (!rawToken) {
      return next();
    }

    rawToken = rawToken.replace(/^["']|["']$/g, '').trim();

    const lastUnderscore = rawToken.lastIndexOf('_');
    const candidatePrefix1 = lastUnderscore > 4 ? rawToken.slice(0, lastUnderscore) : '';
    const candidatePrefix2 = rawToken.slice(0, 16);
    const candidatePrefix3 = rawToken.slice(0, 20);

    const keyRow = (await db
      .prepare(`
        SELECT id, platform_id, key_prefix, secret_encrypted, label, permission_scope, status, expires_at
        FROM platform_external_keys
        WHERE (key_prefix = ? OR key_prefix = ? OR key_prefix = ?) AND status = 'active'
      `)
      .get(candidatePrefix1 || rawToken, candidatePrefix2, candidatePrefix3)) as
      | { id: string; platform_id: string; key_prefix: string; secret_encrypted: string; label: string; permission_scope: string; status: string; expires_at: string | null }
      | undefined;

    if (!keyRow) {
      return sendError(res, req, 403, 'EXTERNAL_KEY_INVALID', 'External API key is unknown or revoked.');
    }

    if (keyRow.expires_at && new Date(keyRow.expires_at).getTime() <= Date.now()) {
      return sendError(res, req, 403, 'EXTERNAL_KEY_EXPIRED', 'External API key has expired.');
    }

    const secret = decryptPlatformSecret(keyRow.secret_encrypted);
    if (!secret || !timingSafeSecretEquals(rawToken, secret)) {
      return sendError(res, req, 403, 'EXTERNAL_KEY_INVALID', 'Invalid external API key signature.');
    }

    const method = req.method.toUpperCase();
    if (keyRow.permission_scope === 'read_only' && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      return sendError(res, req, 403, 'READ_ONLY_API_KEY', 'This external API key has read-only permission.');
    }

    const nowIso = new Date().toISOString();
    await db.prepare(`UPDATE platform_external_keys SET last_used_at = ? WHERE id = ?`).run(nowIso, keyRow.id);

    req.scope = 'platform';
    req.platformId = keyRow.platform_id;
    const platform = (await db.prepare(`SELECT * FROM platforms WHERE id = ?`).get(keyRow.platform_id)) as PlatformRow | undefined;
    if (platform) {
      req.platform = platform;
    }

    req.externalKey = {
      id: keyRow.id,
      platformId: keyRow.platform_id,
      label: keyRow.label,
      permissionScope: keyRow.permission_scope as 'read_only' | 'read_write',
    };

    req.staffClaims = {
      sub: `ext_key_${keyRow.id}`,
      email: `${keyRow.label.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase()}@external.api`,
      displayName: keyRow.label,
      role: keyRow.permission_scope === 'read_write' ? 'platform_admin' : 'support',
      assignedPlatforms: [keyRow.platform_id],
      type: 'staff',
      exp: Math.floor(Date.now() / 1000) + 86400,
    };

    return next();
  } catch (err) {
    return next(err);
  }
}


