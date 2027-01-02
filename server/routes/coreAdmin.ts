import crypto from 'node:crypto';
import { Router } from 'express';
import { db, writeAuditLog } from '../db.ts';
import { getRuntimeEnvSummary, isMirrorExportAllowed } from '../env.ts';
import { exportTestMirrorSnapshot, getMirrorSyncStatus } from '../mirror.ts';
import {
  getAdminPlatformConfigSnapshot,
  getGlobalConfigs,
  getPlatformConfigs,
  normalizeSocialConfig,
  resolveConfigForUser,
} from '../configResolver.ts';
import { listLeaderboardSettlements, settleClosedLeaderboardWindow } from '../leaderboards.ts';
import { getEffectiveSocialConfig } from '../socialGuardrails.ts';
import { emitActivityFeedEvent } from '../activityFeed.ts';
import { getAdminDropAuditSnapshot, grantDropChest } from '../drops.ts';
import { adminResetGroupDropCycle, getAdminGroupDropsOverview } from '../groupDrops.ts';
import { settleFriendStreaksForWindow } from '../friendStreaks.ts';
import { settleFriendVaultsForWindow } from '../friendVaults.ts';
import {
  adminUpdateUserPublicProfile,
  createAdminBadgeDefinition,
  deleteAdminBadgeDefinition,
  getAdminUserPublicProfile,
  listAdminBadgeDefinitions,
  listAdminProfileReports,
  PublicProfileError,
  resolveAdminProfileReport,
  updateAdminBadgeDefinition,
} from '../publicProfiles.ts';
import {
  CommunitySurveyError,
  listAdminCommunitySurveys,
  moderateCommunitySurvey,
} from '../communitySurveys.ts';
import { executeAtomicLedgerMutation, processAutoGrantedLevelRewards } from '../ledger.ts';
import {
  adjustMasterTreasuryBalance,
  ALL_FINANCE_POOLS,
  ALLOWED_FILTER_ENTRY_TYPES,
  ALLOWED_OPS_CATEGORIES,
  deletePoolWarningThreshold,
  ensureDevTreasuryPrefill,
  ensurePlatformTreasury,
  FINANCE_POOL_LABELS,
  getPlatformFinanceSnapshot,
  isAllocatableFinancePool,
  isAnyFinancePool,
  recordPlatformFinanceEvent,
  recordThirdPartySettlement,
  transferFinancePool,
  updateTreasuryRates,
  updateTreasuryThresholds,
  upsertPoolWarningThreshold,
} from '../finance.ts';
import type { FinancePoolKey } from '../types.ts';
import {
  buildLevelThresholdTable,
  ensurePlatformLevelConfig,
  getPlatformLevelDefinitions,
  validateAndSavePlatformLevels,
} from '../levels.ts';
import { encryptPlatformSecret, hashPassword, signJwt, timingSafeSecretEquals, verifyPassword } from '../security.ts';
import { validateAndNormalizePerkInput } from '../perks.ts';
import {
  computePlatformMaintenanceState,
  parseBypassUserIds,
  shiftArenaDeadlinesAfterMaintenance,
} from '../maintenance.ts';
import {
  checkTextAgainstBlocklist,
  createBlockedWords,
  deleteBlockedWord,
  listBlockedWords,
  MODERATION_CATEGORIES,
  updateBlockedWord,
  type ModerationMatchMode,
  type ModerationWordCategory,
} from '../moderation.ts';
import { deleteAdminAlphaFeedback, listAdminAlphaFeedback } from '../alphaFeedback.ts';
import { parseDemographics, parseSurveyTargeting } from '../profiling.ts';
import { getGlobalAnalyticsSnapshot, getPlatformAnalyticsSnapshot } from '../analytics.ts';
import { applyStaffRiskAction, getUserRiskSummaryForAdmin, updateFraudPolicy } from '../fraud.ts';
import {
  applyBulkFraudAction,
  getFraudCaseDetail,
  getFraudOverview,
  type BulkFraudAction,
} from '../fraudInvestigations.ts';
import {
  createInternalSurvey,
  getAdminInternalSurveyById,
  getAdminInternalSurveyResponses,
  InternalSurveyError,
  listAdminInternalSurveys,
  seedSampleInternalSurveys,
  seedSampleOnboardingSurvey,
  updateInternalSurvey,
  validateAndNormalizeInternalSurveyInput,
} from '../internalSurveys.ts';
import {
  ArenaCoreError,
  cancelAndRefundArenaTournament,
  deleteArenaMode,
  deleteArenaTier,
  ensureArenaDefaults,
  getAdminArenaStudioSnapshot,
  publishArenaLegalDoc,
  reviewArenaReplay,
  saveArenaGovernance,
  setArenaGlobalKillSwitch,
  settleArenaTournamentCore,
  spawnArenaTournament,
  sweepExpiredArenaTournaments,
  updateArenaGame,
  upsertArenaMode,
  upsertArenaTier,
} from '../arena.ts';
import {
  getAdminThirdPartyOverview,
  listAdminPostbackEvents,
  updateThirdPartyConfig,
} from '../thirdParty.ts';
import {
  rateLimitByIp,
  requireStaffAuth,
  sendError,
  sendOk,
  type RequestWithContext,
} from '../middleware/tenant.ts';
import type { PlatformAccessMode, StaffRole, UserOverridesPayload } from '../types.ts';

export const coreAdminRouter = Router();

// Health check
coreAdminRouter.get('/v1/health', async (req: RequestWithContext, res, next) => {
  try {
    const row = (await db.prepare(`SELECT COUNT(*) AS c FROM platforms`).get()) as { c: number } | undefined;
    const platformCount = Number(row?.c ?? 0);
    return sendOk(res, req, {
      status: 'ok',
      db: 'connected',
      platformsRegistered: platformCount,
      uptimeSec: Math.round(process.uptime()),
    });
  } catch (err) {
    return next(err);
  }
});

// Runtime environment & Test-DB mirror status (Staff only)
coreAdminRouter.get('/v1/admin/system/env-status', requireStaffAuth(), (req: RequestWithContext, res) => {
  return sendOk(res, req, {
    ...getRuntimeEnvSummary(),
    mirrorStatus: getMirrorSyncStatus(),
  });
});

// Test-DB SQLite snapshot export for local development mirroring (fail-closed in live)
coreAdminRouter.get('/v1/system/mirror-export', async (req: RequestWithContext, res) => {
  if (!isMirrorExportAllowed()) {
    return sendError(
      res,
      req,
      403,
      'MIRROR_DISABLED_IN_LIVE',
      'Test DB mirror export is strictly disabled in live environments.'
    );
  }
  const configuredSecret = process.env.MIRROR_SYNC_SECRET?.trim() || '';
  if (configuredSecret.length < 16) {
    return sendError(
      res,
      req,
      503,
      'MIRROR_SECRET_NOT_CONFIGURED',
      'MIRROR_SYNC_SECRET is not configured on this instance.'
    );
  }
  const providedSecret = String(req.headers['x-mirror-secret'] ?? '').trim();
  if (!providedSecret || !timingSafeSecretEquals(providedSecret, configuredSecret)) {
    return sendError(res, req, 403, 'INVALID_MIRROR_SECRET', 'Invalid mirror sync secret.');
  }
  try {
    const snapshot = await exportTestMirrorSnapshot();
    return sendOk(res, req, snapshot);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to export mirror snapshot.';
    return sendError(res, req, 500, 'MIRROR_EXPORT_FAILED', message);
  }
});

// Scheduled Arena sweep hook for scale-to-zero hosting (e.g. Cloud Scheduler)
coreAdminRouter.post('/v1/system/arena-sweep', async (req: RequestWithContext, res) => {
  const configuredSecret = process.env.ARENA_SWEEP_SECRET?.trim() || '';
  if (configuredSecret.length < 16) {
    return sendError(
      res,
      req,
      503,
      'SWEEP_SECRET_NOT_CONFIGURED',
      'ARENA_SWEEP_SECRET is not configured on this instance.'
    );
  }
  const providedSecret = String(req.headers['x-sweep-secret'] ?? '').trim();
  if (!providedSecret || !timingSafeSecretEquals(providedSecret, configuredSecret)) {
    return sendError(res, req, 403, 'INVALID_SWEEP_SECRET', 'Invalid arena sweep secret.');
  }

  try {
    const requestedPlatformId =
      typeof req.body?.platformId === 'string' && req.body.platformId.trim() && req.body.platformId !== 'all'
        ? req.body.platformId.trim()
        : null;

    const platformRows = requestedPlatformId
      ? ((await db.prepare(`SELECT id FROM platforms WHERE id = ? AND is_active = 1`).all(requestedPlatformId)) as Array<{ id: string }>)
      : ((await db.prepare(`SELECT id FROM platforms WHERE is_active = 1`).all()) as Array<{ id: string }>);

    if (requestedPlatformId && platformRows.length === 0) {
      return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Active platform not found.');
    }

    const results = [];
    for (const p of platformRows) {
      results.push(await sweepExpiredArenaTournaments({ platformId: p.id, staffId: null, ignoreAutoDisabled: false }));
    }

    const totals = results.reduce(
      (acc, r) => ({
        platformsChecked: acc.platformsChecked + 1,
        checkedCount: acc.checkedCount + r.checkedCount,
        settledCount: acc.settledCount + r.settledCount,
        refundedCount: acc.refundedCount + r.refundedCount,
        cancelledEmptyCount: acc.cancelledEmptyCount + r.cancelledEmptyCount,
        heldCount: acc.heldCount + r.heldCount,
        errorCount: acc.errorCount + r.errorCount,
      }),
      {
        platformsChecked: 0,
        checkedCount: 0,
        settledCount: 0,
        refundedCount: 0,
        cancelledEmptyCount: 0,
        heldCount: 0,
        errorCount: 0,
      }
    );
    return sendOk(res, req, { totals, results });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to sweep expired arena tournaments.';
    return sendError(res, req, 500, 'ARENA_SWEEP_FAILED', message);
  }
});

// First-Run Admin Bootstrap Status & One-Time Claim Flow
coreAdminRouter.get('/v1/staff/bootstrap-status', async (req: RequestWithContext, res, next) => {
  try {
    const row = (await db.prepare(`SELECT COUNT(*) AS c FROM staff_users`).get()) as { c: number } | undefined;
    const count = Number(row?.c ?? 0);
    const envPasscodeConfigured = Boolean(process.env.ADMIN_BOOTSTRAP_PASSCODE?.trim());
    return sendOk(res, req, {
      needsBootstrap: count === 0,
      requiresPasscode: envPasscodeConfigured,
    });
  } catch (err) {
    return next(err);
  }
});

coreAdminRouter.post('/v1/staff/bootstrap', rateLimitByIp('staff_bootstrap', 5), async (req: RequestWithContext, res) => {
  try {
    const { email, password, displayName, bootstrapPasscode } = req.body ?? {};
    const countRow = (await db.prepare(`SELECT COUNT(*) AS c FROM staff_users`).get()) as { c: number } | undefined;
    const existingCount = Number(countRow?.c ?? 0);

    if (existingCount > 0) {
      return sendError(res, req, 409, 'ALREADY_BOOTSTRAPPED', 'An admin account already exists. Use staff login.');
    }

    const envPasscode = process.env.ADMIN_BOOTSTRAP_PASSCODE?.trim();
    if (envPasscode) {
      if (typeof bootstrapPasscode !== 'string' || !timingSafeSecretEquals(bootstrapPasscode, envPasscode)) {
        return sendError(res, req, 403, 'INVALID_BOOTSTRAP_PASSCODE', 'Bootstrap passcode does not match server configuration.');
      }
    }

    if (typeof email !== 'string' || !email.includes('@') || typeof password !== 'string' || password.length < 8) {
      return sendError(res, req, 400, 'INVALID_INPUT', 'Valid email and password (min 8 chars) are required.');
    }

    const normalizedEmail = email.trim().toLowerCase();
    const safeName = typeof displayName === 'string' && displayName.trim() ? displayName.trim() : 'Root Admin';
    const staffId = crypto.randomUUID();
    const now = new Date().toISOString();

    const txOutcome = await db.transaction(async () => {
      const doubleRow = (await db.prepare(`SELECT COUNT(*) AS c FROM staff_users`).get()) as { c: number } | undefined;
      if (Number(doubleRow?.c ?? 0) > 0) {
        return 'already_bootstrapped' as const;
      }

      await db.prepare(`
        INSERT INTO staff_users (id, email, password_hash, display_name, role, assigned_platforms, is_active, last_login_at, created_at)
        VALUES (?, ?, ?, ?, 'super_admin', '["*"]', 1, ?, ?)
      `).run(staffId, normalizedEmail, hashPassword(password), safeName, now, now);

      return 'created' as const;
    });

    if (txOutcome === 'already_bootstrapped') {
      return sendError(res, req, 409, 'ALREADY_BOOTSTRAPPED', 'Admin setup was already completed.');
    }

    await writeAuditLog({
      actorType: 'staff',
      actorId: staffId,
      action: 'staff.bootstrap',
      targetType: 'staff_user',
      targetId: staffId,
      diff: { email: normalizedEmail, role: 'super_admin' },
    });

    const accessToken = signJwt({
      sub: staffId,
      email: normalizedEmail,
      displayName: safeName,
      role: 'super_admin',
      assignedPlatforms: ['*'],
      type: 'staff',
    });

    return sendOk(
      res,
      req,
      {
        accessToken,
        staff: {
          id: staffId,
          email: normalizedEmail,
          displayName: safeName,
          role: 'super_admin',
          assignedPlatforms: ['*'],
        },
      },
      201
    );
  } catch {
    return sendError(res, req, 500, 'BOOTSTRAP_FAILED', 'Could not complete admin setup.');
  }
});

// Staff Auth Login
coreAdminRouter.post('/v1/staff/auth/login', rateLimitByIp('staff_login', 15), async (req: RequestWithContext, res, next) => {
  try {
    const { email, password } = req.body ?? {};
    if (typeof email !== 'string' || typeof password !== 'string') {
      return sendError(res, req, 400, 'INVALID_INPUT', 'Email and password are required.');
    }

    const normalizedEmail = email.trim().toLowerCase();
    const staff = (await db
      .prepare(`SELECT * FROM staff_users WHERE email = ?`)
      .get(normalizedEmail)) as
      | {
          id: string;
          email: string;
          password_hash: string;
          display_name: string;
          role: StaffRole;
          assigned_platforms: string;
          is_active: number;
        }
      | undefined;

    if (!staff || staff.is_active !== 1 || !verifyPassword(password, staff.password_hash)) {
      return sendError(res, req, 401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    }

    const assignedPlatforms = JSON.parse(staff.assigned_platforms) as string[];
    await db.prepare(`UPDATE staff_users SET last_login_at = ? WHERE id = ?`).run(new Date().toISOString(), staff.id);

    const accessToken = signJwt({
      sub: staff.id,
      email: staff.email,
      displayName: staff.display_name,
      role: staff.role,
      assignedPlatforms,
      type: 'staff',
    });

    return sendOk(res, req, {
      accessToken,
      staff: {
        id: staff.id,
        email: staff.email,
        displayName: staff.display_name,
        role: staff.role,
        assignedPlatforms,
      },
    });
  } catch (err) {
    return next(err);
  }
});

coreAdminRouter.get('/v1/staff/me', requireStaffAuth(), async (req: RequestWithContext, res, next) => {
  try {
    if (req.externalKey && req.staffClaims) {
      return sendOk(res, req, {
        staff: {
          id: req.externalKey.id,
          email: req.staffClaims.email,
          displayName: req.staffClaims.displayName,
          role: req.staffClaims.role,
          assignedPlatforms: req.staffClaims.assignedPlatforms,
        },
        externalKey: req.externalKey,
      });
    }

    const claims = req.staffClaims!;
    const row = (await db
      .prepare(`SELECT id, email, display_name, role, assigned_platforms, is_active FROM staff_users WHERE id = ?`)
      .get(claims.sub)) as
      | {
          id: string;
          email: string;
          display_name: string;
          role: StaffRole;
          assigned_platforms: string;
          is_active: number;
        }
      | undefined;

    if (!row || row.is_active !== 1) {
      return sendError(res, req, 401, 'INVALID_STAFF_SESSION', 'Staff account is inactive or no longer exists.');
    }

    return sendOk(res, req, {
      staff: {
        id: row.id,
        email: row.email,
        displayName: row.display_name,
        role: row.role,
        assignedPlatforms: JSON.parse(row.assigned_platforms) as string[],
      },
    });
  } catch (err) {
    return next(err);
  }
});

// Staff Management (super_admin)
coreAdminRouter.get('/v1/admin/staff', requireStaffAuth(['super_admin']), async (req: RequestWithContext, res, next) => {
  try {
    const rows = (await db
      .prepare(`SELECT id, email, display_name, role, assigned_platforms, is_active, last_login_at, created_at FROM staff_users ORDER BY created_at DESC`)
      .all()) as Array<Record<string, unknown>>;
    return sendOk(
      res,
      req,
      rows.map((r) => ({
        ...r,
        assignedPlatforms: JSON.parse(String(r.assigned_platforms)),
        isActive: Boolean(r.is_active),
      }))
    );
  } catch (err) {
    return next(err);
  }
});

coreAdminRouter.post('/v1/admin/staff', requireStaffAuth(['super_admin']), async (req: RequestWithContext, res, next) => {
  try {
    const { email, password, displayName, role, assignedPlatforms } = req.body ?? {};
    const validRoles: StaffRole[] = ['super_admin', 'platform_admin', 'maintainer', 'support'];

    if (
      typeof email !== 'string' ||
      !email.includes('@') ||
      typeof password !== 'string' ||
      password.length < 8 ||
      !validRoles.includes(role)
    ) {
      return sendError(res, req, 400, 'INVALID_INPUT', 'Valid email, password (8+ chars), and staff role are required.');
    }

    const id = crypto.randomUUID();
    const normalizedEmail = email.trim().toLowerCase();
    const platforms = Array.isArray(assignedPlatforms) ? assignedPlatforms.map(String) : [];

    try {
      await db.prepare(`
        INSERT INTO staff_users (id, email, password_hash, display_name, role, assigned_platforms, is_active, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?)
      `).run(
        id,
        normalizedEmail,
        hashPassword(password),
        typeof displayName === 'string' && displayName.trim() ? displayName.trim() : normalizedEmail,
        role,
        JSON.stringify(platforms),
        new Date().toISOString()
      );
    } catch {
      return sendError(res, req, 409, 'EMAIL_EXISTS', 'A staff member with this email already exists.');
    }

    await writeAuditLog({
      actorType: 'staff',
      actorId: req.staffClaims!.sub,
      action: 'staff.create',
      targetType: 'staff_user',
      targetId: id,
      diff: { email: normalizedEmail, role, assignedPlatforms: platforms },
    });

    return sendOk(res, req, { id, email: normalizedEmail, role, assignedPlatforms: platforms }, 201);
  } catch (err) {
    return next(err);
  }
});

// Platforms Registry & Gateway Security
coreAdminRouter.get('/v1/admin/platforms', requireStaffAuth(), async (req: RequestWithContext, res, next) => {
  try {
    const rows = (await db
      .prepare(`
        SELECT p.*,
          (SELECT COUNT(*) FROM platform_api_keys k WHERE k.platform_id = p.id AND k.status IN ('active', 'rotating')) AS active_key_count
        FROM platforms p
        ORDER BY p.created_at ASC
      `)
      .all()) as Array<Record<string, unknown>>;
    const staff = req.staffClaims!;
    const filtered =
      staff.role === 'super_admin'
        ? rows
        : rows.filter((p) => staff.assignedPlatforms.includes(String(p.id)));

    return sendOk(
      res,
      req,
      filtered.map((p) => ({
        id: p.id,
        name: p.name,
        apiHost: p.api_host,
        webOrigins: JSON.parse(String(p.web_origins)),
        currencySymbol: p.currency_symbol,
        cpxAppId: p.cpx_app_id,
        enabledModules: JSON.parse(String(p.enabled_modules)),
        accessMode: String(p.access_mode ?? 'browser_origin_fallback') as PlatformAccessMode,
        requireTurnstile: Boolean(p.require_turnstile),
        rateLimitRpm: Number(p.rate_limit_rpm ?? 120),
        activeKeyCount: Number(p.active_key_count ?? 0),
        isActive: Boolean(p.is_active),
        allowRegistration:
          p.allow_registration === undefined || p.allow_registration === null
            ? true
            : Number(p.allow_registration) !== 0,
        allowLogin:
          p.allow_login === undefined || p.allow_login === null
            ? true
            : Number(p.allow_login) !== 0,
        sessionsRevokedAt: p.sessions_revoked_at ? String(p.sessions_revoked_at) : null,
        onboardingEnabled: Boolean(p.onboarding_enabled),
        onboardingSurveyId: p.onboarding_survey_id ? String(p.onboarding_survey_id) : null,
        onboardingFundingSource: String(p.onboarding_funding_source || 'perks_pool'),
        maintenancePhase: computePlatformMaintenanceState(p).phase,
        maintenanceEnabled: Number(p.maintenance_enabled ?? 0) !== 0,
        maintenanceMessage: p.maintenance_message ? String(p.maintenance_message) : null,
        maintenanceGraceMinutes: Number(p.maintenance_grace_minutes ?? 5),
        maintenanceGraceEndsAt: p.maintenance_grace_ends_at ? String(p.maintenance_grace_ends_at) : null,
        maintenanceActiveAt: p.maintenance_active_at ? String(p.maintenance_active_at) : null,
        createdAt: p.created_at,
      }))
    );
  } catch (err) {
    return next(err);
  }
});

coreAdminRouter.post('/v1/admin/platforms', requireStaffAuth(['super_admin']), async (req: RequestWithContext, res, next) => {
  try {
    const { id, name, apiHost, webOrigins, currencySymbol, cpxAppId, enabledModules } = req.body ?? {};
    if (typeof id !== 'string' || !/^[a-z0-9_-]{2,16}$/.test(id) || typeof name !== 'string' || typeof apiHost !== 'string') {
      return sendError(res, req, 400, 'INVALID_PLATFORM', 'Valid lowercase id (2-16 chars), name, and apiHost are required.');
    }

    const now = new Date().toISOString();
    try {
      await db.prepare(`
        INSERT INTO platforms (id, name, api_host, web_origins, currency_symbol, cpx_app_id, enabled_modules, is_active, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
      `).run(
        id,
        name.trim(),
        apiHost.trim().toLowerCase(),
        JSON.stringify(Array.isArray(webOrigins) ? webOrigins : []),
        typeof currencySymbol === 'string' ? currencySymbol : 'P',
        typeof cpxAppId === 'number' ? cpxAppId : null,
        JSON.stringify(Array.isArray(enabledModules) ? enabledModules : ['core_auth', 'ledger', 'payouts']),
        now
      );
    } catch {
      return sendError(res, req, 409, 'PLATFORM_EXISTS', 'Platform ID or API host already registered.');
    }

    await ensurePlatformLevelConfig(id);
    await ensurePlatformTreasury(id);
    await ensureDevTreasuryPrefill(id);
    await ensureArenaDefaults(id);

    await writeAuditLog({
      actorType: 'staff',
      actorId: req.staffClaims!.sub,
      platformId: id,
      action: 'platform.create',
      targetType: 'platform',
      targetId: id,
      diff: { name, apiHost },
    });

    return sendOk(res, req, { id, name, apiHost }, 201);
  } catch (err) {
    return next(err);
  }
});

coreAdminRouter.patch(
  '/v1/admin/platforms/:platformId/security',
  requireStaffAuth(['super_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const { accessMode, requireTurnstile, rateLimitRpm, allowRegistration, allowLogin } = req.body ?? {};

      const platform = (await db.prepare(`SELECT * FROM platforms WHERE id = ?`).get(platformId)) as Record<string, unknown> | undefined;
      if (!platform) {
        return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      }

      const nextAccessMode: PlatformAccessMode =
        accessMode === 'strict_gateway' || accessMode === 'browser_origin_fallback'
          ? accessMode
          : (String(platform.access_mode ?? 'browser_origin_fallback') as PlatformAccessMode);

      if (nextAccessMode === 'strict_gateway') {
        const activeKeysRow = (await db
          .prepare(`SELECT COUNT(*) AS count FROM platform_api_keys WHERE platform_id = ? AND status IN ('active', 'rotating')`)
          .get(platformId)) as { count: number } | undefined;
        const activeKeys = Number(activeKeysRow?.count ?? 0);
        if (activeKeys === 0) {
          return sendError(
            res,
            req,
            400,
            'ACTIVE_KEY_REQUIRED',
            'Create at least one active Platform API Key before enabling strict gateway enforcement.'
          );
        }
      }

      const nextTurnstile =
        requireTurnstile !== undefined ? (Boolean(requireTurnstile) ? 1 : 0) : Number(platform.require_turnstile ?? 0);

      const nextRpm =
        rateLimitRpm !== undefined
          ? Math.max(10, Math.min(5000, Math.trunc(Number(rateLimitRpm))))
          : Number(platform.rate_limit_rpm ?? 120);

      if (!Number.isFinite(nextRpm)) {
        return sendError(res, req, 400, 'INVALID_RATE_LIMIT', 'Rate limit must be between 10 and 5000 requests/min.');
      }

      if (allowRegistration !== undefined && typeof allowRegistration !== 'boolean') {
        return sendError(res, req, 400, 'INVALID_ACCESS_FLAG', 'allowRegistration must be a boolean.');
      }
      if (allowLogin !== undefined && typeof allowLogin !== 'boolean') {
        return sendError(res, req, 400, 'INVALID_ACCESS_FLAG', 'allowLogin must be a boolean.');
      }

      const nextAllowReg =
        allowRegistration !== undefined
          ? allowRegistration
            ? 1
            : 0
          : Number(platform.allow_registration ?? 1);
      const nextAllowLogin =
        allowLogin !== undefined
          ? allowLogin
            ? 1
            : 0
          : Number(platform.allow_login ?? 1);

      await db.prepare(`
        UPDATE platforms
        SET access_mode = ?, require_turnstile = ?, rate_limit_rpm = ?, allow_registration = ?, allow_login = ?
        WHERE id = ?
      `).run(nextAccessMode, nextTurnstile, nextRpm, nextAllowReg, nextAllowLogin, platformId);

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'platform.security.update',
        targetType: 'platform',
        targetId: platformId,
        diff: {
          accessMode: nextAccessMode,
          requireTurnstile: Boolean(nextTurnstile),
          rateLimitRpm: nextRpm,
          allowRegistration: Boolean(nextAllowReg),
          allowLogin: Boolean(nextAllowLogin),
        },
      });

      return sendOk(res, req, {
        platformId,
        accessMode: nextAccessMode,
        requireTurnstile: Boolean(nextTurnstile),
        rateLimitRpm: nextRpm,
        allowRegistration: Boolean(nextAllowReg),
        allowLogin: Boolean(nextAllowLogin),
      });
    } catch (err) {
      return next(err);
    }
  }
);

async function resolveBypassUsers(platformId: string, userIds: string[]) {
  if (userIds.length === 0) return [];
  const placeholders = userIds.map(() => '?').join(', ');
  const rows = (await db
    .prepare(
      `SELECT id, username, display_name, email
       FROM platform_users
       WHERE platform_id = ? AND id IN (${placeholders})`
    )
    .all(platformId, ...userIds)) as Array<{
    id: string;
    username: string;
    display_name: string;
    email: string;
  }>;
  return rows.map((r) => ({
    id: String(r.id),
    username: String(r.username),
    displayName: String(r.display_name || r.username),
    email: String(r.email),
  }));
}

coreAdminRouter.get(
  '/v1/admin/platforms/:platformId/maintenance',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const platform = (await db.prepare(`SELECT * FROM platforms WHERE id = ?`).get(platformId)) as
        | Record<string, unknown>
        | undefined;
      if (!platform) {
        return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      }
      const state = computePlatformMaintenanceState(platform);
      const bypassUsers = await resolveBypassUsers(platformId, state.bypassUserIds);
      return sendOk(res, req, {
        platformId,
        enabled: state.enabled,
        phase: state.phase,
        message: state.message,
        graceMinutes: state.graceMinutes,
        graceEndsAt: state.graceEndsAt,
        activeAt: state.activeAt,
        serverNow: state.serverNow,
        bypassUsers,
      });
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.patch(
  '/v1/admin/platforms/:platformId/maintenance',
  requireStaffAuth(['super_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const body = (req.body ?? {}) as {
        enabled?: boolean;
        activateNow?: boolean;
        graceMinutes?: number;
        message?: string | null;
        addBypassUserId?: string;
        removeBypassUserId?: string;
        bypassUserIds?: string[];
      };

      const platform = (await db.prepare(`SELECT * FROM platforms WHERE id = ?`).get(platformId)) as
        | Record<string, unknown>
        | undefined;
      if (!platform) {
        return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      }

      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const prevState = computePlatformMaintenanceState(platform, null, nowMs);

      let nextEnabled = prevState.enabled;
      let nextGraceMinutes = prevState.graceMinutes;
      let nextMessage = prevState.message;
      let nextGraceEndsAt = prevState.graceEndsAt;
      let nextActiveAt = prevState.activeAt;
      let nextBypassIds = [...prevState.bypassUserIds];

      if (body.graceMinutes !== undefined) {
        const parsed = Math.trunc(Number(body.graceMinutes));
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 60) {
          return sendError(res, req, 400, 'INVALID_GRACE_MINUTES', 'Grace period must be between 0 and 60 minutes.');
        }
        nextGraceMinutes = parsed;
      }

      if (body.message !== undefined) {
        if (body.message === null) {
          nextMessage = null;
        } else if (typeof body.message === 'string') {
          const trimmed = body.message.trim().slice(0, 500);
          nextMessage = trimmed || null;
        } else {
          return sendError(res, req, 400, 'INVALID_MESSAGE', 'Maintenance message must be a string or null.');
        }
      }

      if (Array.isArray(body.bypassUserIds)) {
        const cleanIds = Array.from(
          new Set(body.bypassUserIds.filter((v): v is string => typeof v === 'string' && v.trim().length > 0))
        );
        const resolved = await resolveBypassUsers(platformId, cleanIds);
        nextBypassIds = resolved.map((u) => u.id);
      }

      if (typeof body.addBypassUserId === 'string' && body.addBypassUserId.trim()) {
        const targetId = body.addBypassUserId.trim();
        const exists = (await db
          .prepare(`SELECT id FROM platform_users WHERE platform_id = ? AND id = ?`)
          .get(platformId, targetId)) as { id: string } | undefined;
        if (!exists) {
          return sendError(res, req, 404, 'USER_NOT_FOUND', 'User not found on this platform.');
        }
        if (!nextBypassIds.includes(exists.id)) {
          nextBypassIds.push(exists.id);
        }
      }

      if (typeof body.removeBypassUserId === 'string' && body.removeBypassUserId.trim()) {
        const targetId = body.removeBypassUserId.trim();
        nextBypassIds = nextBypassIds.filter((id) => id !== targetId);
      }

      let shiftedRoomsCount = 0;
      let downtimeSeconds = 0;

      if (body.activateNow === true) {
        nextEnabled = true;
        nextGraceEndsAt = nowIso;
        nextActiveAt = prevState.phase === 'active' && prevState.activeAt ? prevState.activeAt : nowIso;
      } else if (body.enabled === true && !prevState.enabled) {
        nextEnabled = true;
        const targetEndIso =
          nextGraceMinutes > 0 ? new Date(nowMs + nextGraceMinutes * 60_000).toISOString() : nowIso;
        nextGraceEndsAt = targetEndIso;
        nextActiveAt = targetEndIso;
      } else if (body.enabled === false && prevState.enabled) {
        nextEnabled = false;
        if (prevState.phase === 'active' && prevState.activeAt) {
          const shiftRes = await shiftArenaDeadlinesAfterMaintenance(platformId, prevState.activeAt, nowIso);
          shiftedRoomsCount = shiftRes.shiftedRoomsCount;
          downtimeSeconds = shiftRes.downtimeSeconds;
        }
        nextGraceEndsAt = null;
        nextActiveAt = null;
      }

      await db
        .prepare(
          `UPDATE platforms
           SET maintenance_enabled = ?,
               maintenance_message = ?,
               maintenance_grace_minutes = ?,
               maintenance_grace_ends_at = ?,
               maintenance_active_at = ?,
               maintenance_bypass_user_ids = ?
           WHERE id = ?`
        )
        .run(
          nextEnabled ? 1 : 0,
          nextMessage,
          nextGraceMinutes,
          nextGraceEndsAt,
          nextActiveAt,
          JSON.stringify(nextBypassIds),
          platformId
        );

      const updatedPlatform = (await db.prepare(`SELECT * FROM platforms WHERE id = ?`).get(platformId)) as Record<
        string,
        unknown
      >;
      const nextState = computePlatformMaintenanceState(updatedPlatform);
      const bypassUsers = await resolveBypassUsers(platformId, parseBypassUserIds(updatedPlatform.maintenance_bypass_user_ids));

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'platform.maintenance.update',
        targetType: 'platform',
        targetId: platformId,
        diff: {
          prevPhase: prevState.phase,
          nextPhase: nextState.phase,
          graceMinutes: nextState.graceMinutes,
          message: nextState.message,
          bypassCount: nextBypassIds.length,
          shiftedRoomsCount,
          downtimeSeconds,
        },
      });

      return sendOk(res, req, {
        platformId,
        enabled: nextState.enabled,
        phase: nextState.phase,
        message: nextState.message,
        graceMinutes: nextState.graceMinutes,
        graceEndsAt: nextState.graceEndsAt,
        activeAt: nextState.activeAt,
        serverNow: nextState.serverNow,
        bypassUsers,
        shiftedRoomsCount,
        downtimeSeconds,
      });
    } catch (err) {
      return next(err);
    }
  }
);

// ==================== Moderation: Blocked Words Filter ====================

coreAdminRouter.get(
  '/v1/admin/moderation/blocked-words',
  requireStaffAuth(),
  async (req: RequestWithContext, res, next) => {
    try {
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const category = typeof req.query.category === 'string' ? req.query.category : undefined;
      const words = await listBlockedWords({ search, category });
      return sendOk(res, req, { words, categories: MODERATION_CATEGORIES });
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/moderation/blocked-words',
  requireStaffAuth(['super_admin']),
  async (req: RequestWithContext, res, next) => {
    try {
      const body = (req.body ?? {}) as {
        term?: string;
        terms?: string[];
        category?: ModerationWordCategory;
        matchMode?: ModerationMatchMode;
      };
      const rawList = Array.isArray(body.terms)
        ? body.terms
        : typeof body.term === 'string'
          ? body.term.split(/[\n,]+/)
          : [];
      const cleaned = rawList.map((v) => String(v ?? '').trim()).filter((v) => v.length >= 2);
      if (cleaned.length === 0) {
        return sendError(res, req, 400, 'INVALID_INPUT', 'Provide at least one term (2+ characters).');
      }
      if (cleaned.length > 200) {
        return sendError(res, req, 400, 'TOO_MANY_TERMS', 'Add up to 200 terms at a time.');
      }

      const result = await createBlockedWords({
        terms: cleaned,
        category: body.category,
        matchMode: body.matchMode,
        createdBy: req.staffClaims!.sub,
      });

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId: null,
        action: 'moderation.blocked_words.add',
        targetType: 'moderation',
        targetId: 'blocked_words',
        diff: {
          addedCount: result.added.length,
          skippedDuplicates: result.skippedDuplicates.length,
          category: body.category ?? 'custom',
          matchMode: body.matchMode ?? 'contains',
          sample: result.added.slice(0, 10).map((w) => w.term),
        },
      });

      return sendOk(res, req, result, 201);
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.patch(
  '/v1/admin/moderation/blocked-words/:id',
  requireStaffAuth(['super_admin']),
  async (req: RequestWithContext, res, next) => {
    try {
      const { id } = req.params;
      const body = (req.body ?? {}) as {
        term?: string;
        category?: ModerationWordCategory;
        matchMode?: ModerationMatchMode;
        isActive?: boolean;
      };
      const updated = await updateBlockedWord(id, body);
      if (!updated) {
        return sendError(res, req, 404, 'WORD_NOT_FOUND', 'Blocked term not found.');
      }

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId: null,
        action: 'moderation.blocked_words.update',
        targetType: 'moderation_word',
        targetId: id,
        diff: {
          term: updated.term,
          category: updated.category,
          matchMode: updated.matchMode,
          isActive: updated.isActive,
        },
      });

      return sendOk(res, req, updated);
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.delete(
  '/v1/admin/moderation/blocked-words/:id',
  requireStaffAuth(['super_admin']),
  async (req: RequestWithContext, res, next) => {
    try {
      const { id } = req.params;
      const deleted = await deleteBlockedWord(id);
      if (!deleted) {
        return sendError(res, req, 404, 'WORD_NOT_FOUND', 'Blocked term not found.');
      }

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId: null,
        action: 'moderation.blocked_words.delete',
        targetType: 'moderation_word',
        targetId: id,
      });

      return sendOk(res, req, { deleted: true, id });
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/moderation/test-text',
  requireStaffAuth(),
  async (req: RequestWithContext, res, next) => {
    try {
      const text = typeof req.body?.text === 'string' ? req.body.text : '';
      const result = await checkTextAgainstBlocklist(text);
      return sendOk(res, req, result);
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/platforms/:platformId/revoke-sessions',
  requireStaffAuth(['super_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const now = new Date().toISOString();
      const platform = (await db.prepare(`SELECT id, name FROM platforms WHERE id = ?`).get(platformId)) as
        | { id: string; name: string }
        | undefined;
      if (!platform) {
        return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      }

      let revokedSessionCount = 0;
      await db.transaction(async () => {
        await db.prepare(`UPDATE platforms SET sessions_revoked_at = ? WHERE id = ?`).run(now, platformId);
        const result = await db
          .prepare(`UPDATE user_sessions SET revoked_at = ? WHERE platform_id = ? AND revoked_at IS NULL`)
          .run(now, platformId);
        revokedSessionCount = Number(result.changes ?? 0);
      });

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'platform.sessions.killswitch',
        targetType: 'platform',
        targetId: platformId,
        diff: { revokedAt: now, revokedSessionCount },
      });

      return sendOk(res, req, {
        platformId,
        sessionsRevokedAt: now,
        revokedSessionCount,
        message: 'All active user sessions for this platform have been terminated.',
      });
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.get(
  '/v1/admin/platforms/:platformId/api-keys',
  requireStaffAuth(['super_admin', 'platform_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const rows = (await db
        .prepare(`
          SELECT id, platform_id, key_prefix, label, status, last_used_at, expires_at, created_by, created_at
          FROM platform_api_keys
          WHERE platform_id = ?
          ORDER BY created_at DESC
        `)
        .all(platformId)) as Array<Record<string, unknown>>;

      return sendOk(
        res,
        req,
        rows.map((r) => ({
          id: String(r.id),
          platformId: String(r.platform_id),
          keyPrefix: String(r.key_prefix),
          label: String(r.label),
          status: String(r.status),
          lastUsedAt: r.last_used_at ? String(r.last_used_at) : null,
          expiresAt: r.expires_at ? String(r.expires_at) : null,
          createdAt: String(r.created_at),
        }))
      );
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/platforms/:platformId/api-keys',
  requireStaffAuth(['super_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const { label, rotateKeyId, expiresInDays } = req.body ?? {};

      const platform = await db.prepare(`SELECT id FROM platforms WHERE id = ?`).get(platformId);
      if (!platform) {
        return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      }

      const cleanLabel = typeof label === 'string' && label.trim() ? label.trim().slice(0, 64) : `${platformId.toUpperCase()} Edge Gateway`;
      const keyId = crypto.randomUUID();
      const keyPrefix = `pk_${platformId}_${crypto.randomBytes(4).toString('hex')}`;
      const plaintextSecret = `sk_${platformId}_${crypto.randomBytes(24).toString('hex')}`;
      const secretEncrypted = encryptPlatformSecret(plaintextSecret);
      const now = new Date().toISOString();

      const expiresAt =
        typeof expiresInDays === 'number' && expiresInDays > 0
          ? new Date(Date.now() + expiresInDays * 86400 * 1000).toISOString()
          : null;

      await db.prepare(`
        INSERT INTO platform_api_keys (
          id, platform_id, key_prefix, secret_encrypted, label, status, expires_at, created_by, created_at
        )
        VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)
      `).run(keyId, platformId, keyPrefix, secretEncrypted, cleanLabel, expiresAt, req.staffClaims!.sub, now);

      if (typeof rotateKeyId === 'string' && rotateKeyId.trim()) {
        const rotationGraceExpiry = new Date(Date.now() + 7 * 86400 * 1000).toISOString();
        await db.prepare(`
          UPDATE platform_api_keys
          SET status = 'rotating', expires_at = COALESCE(expires_at, ?)
          WHERE platform_id = ? AND id = ? AND status = 'active'
        `).run(rotationGraceExpiry, platformId, rotateKeyId.trim());
      }

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'platform.api_key.create',
        targetType: 'platform_api_key',
        targetId: keyId,
        diff: { keyPrefix, label: cleanLabel, rotatedFrom: rotateKeyId ?? null },
      });

      return sendOk(
        res,
        req,
        {
          id: keyId,
          platformId,
          keyPrefix,
          secret: plaintextSecret, // Returned strictly once on creation
          label: cleanLabel,
          status: 'active',
          expiresAt,
          createdAt: now,
        },
        201
      );
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.delete(
  '/v1/admin/platforms/:platformId/api-keys/:keyId',
  requireStaffAuth(['super_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId, keyId } = req.params;
      const keyRow = (await db
        .prepare(`SELECT id, key_prefix, status FROM platform_api_keys WHERE platform_id = ? AND id = ?`)
        .get(platformId, keyId)) as { id: string; key_prefix: string; status: string } | undefined;

      if (!keyRow) {
        return sendError(res, req, 404, 'KEY_NOT_FOUND', 'Platform API key not found.');
      }

      await db.prepare(`UPDATE platform_api_keys SET status = 'revoked' WHERE platform_id = ? AND id = ?`).run(platformId, keyId);

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'platform.api_key.revoke',
        targetType: 'platform_api_key',
        targetId: keyId,
        diff: { keyPrefix: keyRow.key_prefix },
      });

      return sendOk(res, req, { id: keyId, revoked: true });
    } catch (err) {
      return next(err);
    }
  }
);

// External Integration API Keys (Pilot, Discord Bots, etc.)
coreAdminRouter.get(
  '/v1/admin/platforms/:platformId/external-keys',
  requireStaffAuth(['super_admin', 'platform_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const rows = (await db
        .prepare(`
          SELECT id, platform_id, key_prefix, label, permission_scope, status, last_used_at, expires_at, created_by, created_at
          FROM platform_external_keys
          WHERE platform_id = ?
          ORDER BY created_at DESC
        `)
        .all(platformId)) as Array<Record<string, unknown>>;

      return sendOk(
        res,
        req,
        rows.map((r) => ({
          id: String(r.id),
          platformId: String(r.platform_id),
          keyPrefix: String(r.key_prefix),
          label: String(r.label),
          permissionScope: String(r.permission_scope),
          status: String(r.status),
          lastUsedAt: r.last_used_at ? String(r.last_used_at) : null,
          expiresAt: r.expires_at ? String(r.expires_at) : null,
          createdAt: String(r.created_at),
        }))
      );
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/platforms/:platformId/external-keys',
  requireStaffAuth(['super_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const { label, permissionScope, expiresInDays } = req.body ?? {};

      const platform = await db.prepare(`SELECT id FROM platforms WHERE id = ?`).get(platformId);
      if (!platform) {
        return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      }

      const cleanLabel = typeof label === 'string' && label.trim() ? label.trim().slice(0, 64) : `${platformId.toUpperCase()} External Integration`;
      const scope = permissionScope === 'read_write' ? 'read_write' : 'read_only';
      const keyId = crypto.randomUUID();
      const prefixHex = crypto.randomBytes(6).toString('hex');
      const keyPrefix = `ext_${platformId}_${prefixHex}`;
      const plaintextSecret = `${keyPrefix}_${crypto.randomBytes(24).toString('hex')}`;
      const secretEncrypted = encryptPlatformSecret(plaintextSecret);
      const now = new Date().toISOString();

      const expiresAt =
        typeof expiresInDays === 'number' && expiresInDays > 0
          ? new Date(Date.now() + expiresInDays * 86400 * 1000).toISOString()
          : null;

      await db.prepare(`
        INSERT INTO platform_external_keys (
          id, platform_id, key_prefix, secret_encrypted, label, permission_scope, status, expires_at, created_by, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
      `).run(keyId, platformId, keyPrefix, secretEncrypted, cleanLabel, scope, expiresAt, req.staffClaims!.sub, now);

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'platform.external_key.create',
        targetType: 'platform_external_key',
        targetId: keyId,
        diff: { keyPrefix, label: cleanLabel, permissionScope: scope },
      });

      return sendOk(
        res,
        req,
        {
          id: keyId,
          platformId,
          keyPrefix,
          secret: plaintextSecret, // Returned strictly once on creation
          label: cleanLabel,
          permissionScope: scope,
          status: 'active',
          expiresAt,
          createdAt: now,
        },
        201
      );
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.delete(
  '/v1/admin/platforms/:platformId/external-keys/:keyId',
  requireStaffAuth(['super_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId, keyId } = req.params;
      const keyRow = (await db
        .prepare(`SELECT id, key_prefix, status FROM platform_external_keys WHERE platform_id = ? AND id = ?`)
        .get(platformId, keyId)) as { id: string; key_prefix: string; status: string } | undefined;

      if (!keyRow) {
        return sendError(res, req, 404, 'KEY_NOT_FOUND', 'External API key not found.');
      }

      await db.prepare(`UPDATE platform_external_keys SET status = 'revoked' WHERE platform_id = ? AND id = ?`).run(platformId, keyId);

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'platform.external_key.revoke',
        targetType: 'platform_external_key',
        targetId: keyId,
        diff: { keyPrefix: keyRow.key_prefix },
      });

      return sendOk(res, req, { id: keyId, revoked: true });
    } catch (err) {
      return next(err);
    }
  }
);

// Global Configs
coreAdminRouter.get('/v1/admin/configs/global', requireStaffAuth(), async (req: RequestWithContext, res, next) => {
  try {
    return sendOk(res, req, await getGlobalConfigs());
  } catch (err) {
    return next(err);
  }
});

coreAdminRouter.put('/v1/admin/configs/global', requireStaffAuth(['super_admin']), async (req: RequestWithContext, res, next) => {
  try {
    const { features, rates, social } = req.body ?? {};
    const now = new Date().toISOString();

    if (features && typeof features === 'object') {
      await db.prepare(`
        INSERT INTO global_configs (key, value, updated_by, updated_at)
        VALUES ('features', ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
      `).run(JSON.stringify(features), req.staffClaims!.sub, now);
    }

    if (rates && typeof rates === 'object') {
      await db.prepare(`
        INSERT INTO global_configs (key, value, updated_by, updated_at)
        VALUES ('rates', ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
      `).run(JSON.stringify(rates), req.staffClaims!.sub, now);
    }

    if (social && typeof social === 'object') {
      const normalizedSocial = normalizeSocialConfig(social);
      await db.prepare(`
        INSERT INTO global_configs (key, value, updated_by, updated_at)
        VALUES ('social', ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
      `).run(JSON.stringify(normalizedSocial), req.staffClaims!.sub, now);
    }

    await writeAuditLog({
      actorType: 'staff',
      actorId: req.staffClaims!.sub,
      action: 'config.global.update',
      targetType: 'global_configs',
      targetId: 'global',
      diff: { featuresUpdated: Boolean(features), ratesUpdated: Boolean(rates), socialUpdated: Boolean(social) },
    });

    return sendOk(res, req, await getGlobalConfigs());
  } catch (err) {
    return next(err);
  }
});

// Platform Configs (Sparse overrides over Global Defaults)
coreAdminRouter.get(
  '/v1/admin/configs/:platformId',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      return sendOk(res, req, await getAdminPlatformConfigSnapshot(platformId));
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.put(
  '/v1/admin/configs/:platformId',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const { features, rates, social } = req.body ?? {};
      const now = new Date().toISOString();
      const current = await getPlatformConfigs(platformId);

      if (features && typeof features === 'object') {
        const nextFeatures = { ...current.features };
        for (const [k, v] of Object.entries(features)) {
          if (v === null) {
            delete nextFeatures[k];
          } else {
            nextFeatures[k] = v as any;
          }
        }

        if (Object.keys(nextFeatures).length === 0) {
          await db.prepare(`DELETE FROM platform_configs WHERE platform_id = ? AND key = 'features'`).run(platformId);
        } else {
          await db.prepare(`
            INSERT INTO platform_configs (platform_id, key, value, updated_by, updated_at)
            VALUES (?, 'features', ?, ?, ?)
            ON CONFLICT(platform_id, key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
          `).run(platformId, JSON.stringify(nextFeatures), req.staffClaims!.sub, now);
        }
      }

      if (rates && typeof rates === 'object') {
        const nextRates = { ...current.rates };
        for (const [k, v] of Object.entries(rates)) {
          if (v === null) {
            delete (nextRates as Record<string, unknown>)[k];
          } else {
            (nextRates as Record<string, unknown>)[k] = v;
          }
        }

        if (Object.keys(nextRates).length === 0) {
          await db.prepare(`DELETE FROM platform_configs WHERE platform_id = ? AND key = 'rates'`).run(platformId);
        } else {
          await db.prepare(`
            INSERT INTO platform_configs (platform_id, key, value, updated_by, updated_at)
            VALUES (?, 'rates', ?, ?, ?)
            ON CONFLICT(platform_id, key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
          `).run(platformId, JSON.stringify(nextRates), req.staffClaims!.sub, now);
        }
      }

      if (social && typeof social === 'object') {
        const globalCfg = await getGlobalConfigs();
        const nextSocial: Record<string, unknown> = { ...current.social };
        for (const [k, v] of Object.entries(social)) {
          if (v === null) {
            delete nextSocial[k];
          } else if (v && typeof v === 'object') {
            nextSocial[k] = v;
          }
        }

        if (Object.keys(nextSocial).length === 0) {
          await db.prepare(`DELETE FROM platform_configs WHERE platform_id = ? AND key = 'social'`).run(platformId);
        } else {
          const normalizedFull = normalizeSocialConfig(nextSocial as any, globalCfg.social);
          const sanitizedSparse: Record<string, unknown> = {};
          for (const sectionKey of Object.keys(nextSocial) as Array<keyof typeof normalizedFull>) {
            if (sectionKey in normalizedFull) {
              sanitizedSparse[sectionKey] = normalizedFull[sectionKey];
            }
          }
          await db.prepare(`
            INSERT INTO platform_configs (platform_id, key, value, updated_by, updated_at)
            VALUES (?, 'social', ?, ?, ?)
            ON CONFLICT(platform_id, key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at
          `).run(platformId, JSON.stringify(sanitizedSparse), req.staffClaims!.sub, now);
        }
      }

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'config.platform.update',
        targetType: 'platform_configs',
        targetId: platformId,
        diff: { featuresUpdated: Boolean(features), ratesUpdated: Boolean(rates), socialUpdated: Boolean(social) },
      });

      return sendOk(res, req, await getAdminPlatformConfigSnapshot(platformId));
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.delete(
  '/v1/admin/configs/:platformId/:key',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId, key } = req.params;
      const current = await getPlatformConfigs(platformId);
      const now = new Date().toISOString();

      if (key === '*') {
        await db.prepare(`DELETE FROM platform_configs WHERE platform_id = ?`).run(platformId);
      } else if (key.startsWith('features.')) {
        const featureKey = key.slice('features.'.length);
        const nextFeatures = { ...current.features };
        delete nextFeatures[featureKey];
        if (Object.keys(nextFeatures).length === 0) {
          await db.prepare(`DELETE FROM platform_configs WHERE platform_id = ? AND key = 'features'`).run(platformId);
        } else {
          await db.prepare(`UPDATE platform_configs SET value = ?, updated_by = ?, updated_at = ? WHERE platform_id = ? AND key = 'features'`).run(
            JSON.stringify(nextFeatures),
            req.staffClaims!.sub,
            now,
            platformId
          );
        }
      } else if (key.startsWith('rates.')) {
        const rateKey = key.slice('rates.'.length);
        const nextRates = { ...current.rates } as Record<string, unknown>;
        delete nextRates[rateKey];
        if (Object.keys(nextRates).length === 0) {
          await db.prepare(`DELETE FROM platform_configs WHERE platform_id = ? AND key = 'rates'`).run(platformId);
        } else {
          await db.prepare(`UPDATE platform_configs SET value = ?, updated_by = ?, updated_at = ? WHERE platform_id = ? AND key = 'rates'`).run(
            JSON.stringify(nextRates),
            req.staffClaims!.sub,
            now,
            platformId
          );
        }
      } else if (key === 'social') {
        await db.prepare(`DELETE FROM platform_configs WHERE platform_id = ? AND key = 'social'`).run(platformId);
      } else if (key.startsWith('social.')) {
        const socialKey = key.slice('social.'.length);
        const nextSocial = { ...current.social } as Record<string, unknown>;
        delete nextSocial[socialKey];
        if (Object.keys(nextSocial).length === 0) {
          await db.prepare(`DELETE FROM platform_configs WHERE platform_id = ? AND key = 'social'`).run(platformId);
        } else {
          await db.prepare(`UPDATE platform_configs SET value = ?, updated_by = ?, updated_at = ? WHERE platform_id = ? AND key = 'social'`).run(
            JSON.stringify(nextSocial),
            req.staffClaims!.sub,
            now,
            platformId
          );
        }
      }

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'config.platform.reset_to_global',
        targetType: 'platform_configs',
        targetId: platformId,
        diff: { resetKey: key },
      });

      return sendOk(res, req, await getAdminPlatformConfigSnapshot(platformId));
    } catch (err) {
      return next(err);
    }
  }
);

// Users Inspector, Risk & Per-User Overrides
coreAdminRouter.get(
  '/v1/admin/:platformId/users',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const q = typeof req.query.q === 'string' ? `%${req.query.q.trim()}%` : '%';

      const users = (await db
        .prepare(`
          SELECT u.id, u.email, u.username, u.display_name, u.balance, u.xp, u.level, u.status,
                 u.profile_completeness_pct, u.created_at,
                 o.overrides AS raw_overrides,
                 r.risk_score, r.risk_status, r.payout_hold
          FROM platform_users u
          LEFT JOIN user_overrides o ON o.platform_id = u.platform_id AND o.user_id = u.id
          LEFT JOIN user_risk_profiles r ON r.platform_id = u.platform_id AND r.user_id = u.id
          WHERE u.platform_id = ?
            AND (LOWER(u.email) LIKE LOWER(?) OR LOWER(u.username) LIKE LOWER(?) OR LOWER(u.display_name) LIKE LOWER(?))
          ORDER BY u.created_at DESC
          LIMIT 100
        `)
        .all(platformId, q, q, q)) as Array<Record<string, unknown>>;

      return sendOk(
        res,
        req,
        users.map((u) => {
          const overrides = u.raw_overrides ? (JSON.parse(String(u.raw_overrides)) as UserOverridesPayload) : {};
          return {
            id: u.id,
            email: u.email,
            username: u.username,
            displayName: u.display_name,
            balance: u.balance,
            xp: u.xp,
            level: u.level,
            status: u.status,
            profileCompletenessPct: Number(u.profile_completeness_pct ?? 0),
            riskScore: Number(u.risk_score ?? 0),
            riskStatus: String(u.risk_status ?? 'clear'),
            payoutHold: Boolean(u.payout_hold),
            hasOverrides: Object.keys(overrides).length > 0,
            overrides,
            createdAt: u.created_at,
          };
        })
      );
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.get(
  '/v1/admin/:platformId/users/:userId',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId, userId } = req.params;
      const user = (await db
        .prepare(`
          SELECT id, platform_id, email, username, display_name, location, demographics, profile_completeness_pct,
                 balance, xp, level, referral_code, status, created_at
          FROM platform_users
          WHERE platform_id = ? AND id = ?
        `)
        .get(platformId, userId)) as Record<string, unknown> | undefined;

      if (!user) {
        return sendError(res, req, 404, 'USER_NOT_FOUND', 'User not found on this platform.');
      }

      const resolved = await resolveConfigForUser(platformId, userId, Number(user.level ?? 1));
      const ledger = await db
        .prepare(`SELECT id, tx_type, amount, xp_delta, balance_after, reference_type, reference_id, metadata, created_at FROM ledger_transactions WHERE platform_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 30`)
        .all(platformId, userId);

      const riskSummary = await getUserRiskSummaryForAdmin(platformId, userId);
      const publicProfile = await getAdminUserPublicProfile(platformId, userId);

      return sendOk(res, req, {
        user: {
          ...user,
          demographics: parseDemographics(user.demographics),
          profileCompletenessPct: Number(user.profile_completeness_pct ?? 0),
        },
        config: resolved,
        ledger,
        riskSummary,
        publicProfile,
      });
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.patch(
  '/v1/admin/:platformId/users/:userId/public-profile',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId, userId } = req.params;
      const publicProfile = await adminUpdateUserPublicProfile({
        platformId,
        userId,
        staffId: req.staffClaims!.sub,
        publicProfileEnabled: req.body?.publicProfileEnabled,
        bio: req.body?.bio,
        featuredBadgeKey: req.body?.featuredBadgeKey,
        revokeBadgeKeys: req.body?.revokeBadgeKeys,
        suppressBadgeKeys: req.body?.suppressBadgeKeys,
        unsuppressBadgeKeys: req.body?.unsuppressBadgeKeys,
        grantBadgeKeys: req.body?.grantBadgeKeys,
        reason: req.body?.reason,
      });
      return sendOk(res, req, { publicProfile });
    } catch (err) {
      if (err instanceof PublicProfileError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return next(err);
    }
  }
);

coreAdminRouter.get(
  '/v1/admin/:platformId/profile-reports',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const reports = await listAdminProfileReports(req.params.platformId, status);
      return sendOk(res, req, { reports });
    } catch (err) {
      if (err instanceof PublicProfileError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return next(err);
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/profile-reports/:reportId/resolve',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const result = await resolveAdminProfileReport({
        platformId: req.params.platformId,
        reportId: req.params.reportId,
        staffId: req.staffClaims!.sub,
        action: req.body?.action,
        note: req.body?.note,
      });
      return sendOk(res, req, result);
    } catch (err) {
      if (err instanceof PublicProfileError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return next(err);
    }
  }
);

// Admin Badge Catalog Management (create, edit, enable/disable, delete custom badges)
coreAdminRouter.get(
  '/v1/admin/:platformId/badges',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const badges = await listAdminBadgeDefinitions(req.params.platformId);
      return sendOk(res, req, { badges });
    } catch (err) {
      if (err instanceof PublicProfileError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return next(err);
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/badges',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const badge = await createAdminBadgeDefinition({
        platformId: req.params.platformId,
        staffId: req.staffClaims!.sub,
        badgeKey: req.body?.badgeKey,
        title: req.body?.title,
        description: req.body?.description,
        tier: req.body?.tier,
        sourceType: req.body?.sourceType,
        target: req.body?.target,
        rules: req.body?.rules,
        isActive: req.body?.isActive,
        sortOrder: req.body?.sortOrder,
      });
      return sendOk(res, req, { badge }, 201);
    } catch (err) {
      if (err instanceof PublicProfileError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return next(err);
    }
  }
);

coreAdminRouter.patch(
  '/v1/admin/:platformId/badges/:badgeKey',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const badge = await updateAdminBadgeDefinition({
        platformId: req.params.platformId,
        staffId: req.staffClaims!.sub,
        badgeKey: req.params.badgeKey,
        title: req.body?.title,
        description: req.body?.description,
        tier: req.body?.tier,
        sourceType: req.body?.sourceType,
        target: req.body?.target,
        rules: req.body?.rules,
        isActive: req.body?.isActive,
        sortOrder: req.body?.sortOrder,
      });
      return sendOk(res, req, { badge });
    } catch (err) {
      if (err instanceof PublicProfileError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return next(err);
    }
  }
);

coreAdminRouter.delete(
  '/v1/admin/:platformId/badges/:badgeKey',
  requireStaffAuth(['super_admin', 'platform_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const result = await deleteAdminBadgeDefinition({
        platformId: req.params.platformId,
        staffId: req.staffClaims!.sub,
        badgeKey: req.params.badgeKey,
      });
      return sendOk(res, req, result);
    } catch (err) {
      if (err instanceof PublicProfileError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return next(err);
    }
  }
);

coreAdminRouter.patch(
  '/v1/admin/:platformId/users/:userId/risk',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId, userId } = req.params;
      const { action, reason } = req.body ?? {};
      const validActions = ['clear', 'watchlist', 'hold_payouts', 'release_payouts', 'block', 'unblock'];

      if (!validActions.includes(action)) {
        return sendError(res, req, 400, 'INVALID_RISK_ACTION', 'Invalid risk enforcement action.');
      }

      const user = await db
        .prepare(`SELECT id FROM platform_users WHERE platform_id = ? AND id = ?`)
        .get(platformId, userId);
      if (!user) {
        return sendError(res, req, 404, 'USER_NOT_FOUND', 'User not found on this platform.');
      }

      const updatedSummary = await applyStaffRiskAction({
        platformId,
        userId,
        action,
        staffId: req.staffClaims!.sub,
        reason: typeof reason === 'string' ? reason : undefined,
      });

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: `user.risk.${action}`,
        targetType: 'platform_user',
        targetId: userId,
        diff: { action, reason: reason ?? '' },
      });

      return sendOk(res, req, updatedSummary);
    } catch (err) {
      return next(err);
    }
  }
);

// Fraud & Investigations Console
coreAdminRouter.get(
  '/v1/admin/:platformId/fraud/overview',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const overview = await getFraudOverview(platformId);
      return sendOk(res, req, overview);
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.get(
  '/v1/admin/:platformId/fraud/cases/:userId',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId, userId } = req.params;
      const detail = await getFraudCaseDetail(platformId, userId);
      if (!detail) {
        return sendError(res, req, 404, 'USER_NOT_FOUND', 'User not found on this platform.');
      }
      return sendOk(res, req, detail);
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.put(
  '/v1/admin/:platformId/fraud/policy',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const policy = await updateFraudPolicy(platformId, req.body ?? {}, req.staffClaims!.sub);
      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'fraud.policy.update',
        targetType: 'platform_config',
        targetId: `${platformId}:fraud_policy`,
        diff: { ...policy },
      });
      return sendOk(res, req, policy);
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/fraud/bulk-action',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const { userIds, action, reason } = req.body ?? {};
      const validActions: BulkFraudAction[] = [
        'approve_restore',
        'approve_hold',
        'confirm_block',
        'clear_signals',
        'whitelist',
        'remove_whitelist',
      ];
      if (!validActions.includes(action)) {
        return sendError(res, req, 400, 'INVALID_FRAUD_ACTION', 'Invalid fraud investigation action.');
      }
      if (!Array.isArray(userIds) || userIds.length === 0 || userIds.some((u) => typeof u !== 'string' || !u)) {
        return sendError(res, req, 400, 'INVALID_USERS', 'Provide at least one valid user ID.');
      }

      const result = await applyBulkFraudAction({
        platformId,
        userIds,
        action,
        staffId: req.staffClaims!.sub,
        reason: typeof reason === 'string' ? reason.trim() : '',
      });

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: `fraud.case.${action}`,
        targetType: 'fraud_cluster',
        targetId: userIds.slice(0, 4).join(','),
        diff: { userIds, action, reason: typeof reason === 'string' ? reason.trim() : '' },
      });

      return sendOk(res, req, result);
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.put(
  '/v1/admin/:platformId/users/:userId/overrides',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId, userId } = req.params;
      const body = (req.body ?? {}) as UserOverridesPayload;

      const user = (await db
        .prepare(`SELECT id, level FROM platform_users WHERE platform_id = ? AND id = ?`)
        .get(platformId, userId)) as { id: string; level: number } | undefined;

      if (!user) {
        return sendError(res, req, 404, 'USER_NOT_FOUND', 'User not found on this platform.');
      }

      const existing = (await resolveConfigForUser(platformId, userId, user.level)).rawOverrides;
      const merged: UserOverridesPayload = {
        ...existing,
        ...(body.boostPct !== undefined ? { boostPct: body.boostPct } : {}),
        ...(body.displaySettings ? { displaySettings: { ...(existing.displaySettings ?? {}), ...body.displaySettings } } : {}),
        ...(body.payoutMinOverride ? { payoutMinOverride: { ...(existing.payoutMinOverride ?? {}), ...body.payoutMinOverride } } : {}),
      };

      if (merged.boostPct === null) delete merged.boostPct;

      const now = new Date().toISOString();
      await db.prepare(`
        INSERT INTO user_overrides (platform_id, user_id, overrides, reason, expires_at, updated_by, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(platform_id, user_id) DO UPDATE SET
          overrides = excluded.overrides,
          reason = excluded.reason,
          expires_at = excluded.expires_at,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at
      `).run(
        platformId,
        userId,
        JSON.stringify(merged),
        typeof body.reason === 'string' ? body.reason.trim() : '',
        body.expiresAt ?? null,
        req.staffClaims!.sub,
        now
      );

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'user.override.update',
        targetType: 'platform_user',
        targetId: userId,
        diff: { overrides: merged, reason: body.reason ?? '' },
      });

      return sendOk(res, req, await resolveConfigForUser(platformId, userId, user.level));
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.delete(
  '/v1/admin/:platformId/users/:userId/overrides/:key',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId, userId, key } = req.params;
      const user = (await db
        .prepare(`SELECT id, level FROM platform_users WHERE platform_id = ? AND id = ?`)
        .get(platformId, userId)) as { id: string; level: number } | undefined;

      if (!user) {
        return sendError(res, req, 404, 'USER_NOT_FOUND', 'User not found on this platform.');
      }

      const current = { ...(await resolveConfigForUser(platformId, userId, user.level)).rawOverrides };
      if (key === 'boostPct') {
        delete current.boostPct;
      } else if (key.startsWith('displaySettings.') && current.displaySettings) {
        const featureKey = key.slice('displaySettings.'.length);
        delete current.displaySettings[featureKey];
        if (Object.keys(current.displaySettings).length === 0) delete current.displaySettings;
      } else if (key === 'payoutMinOverride') {
        delete current.payoutMinOverride;
      } else if (key === '*') {
        await db.prepare(`DELETE FROM user_overrides WHERE platform_id = ? AND user_id = ?`).run(platformId, userId);
        await writeAuditLog({
          actorType: 'staff',
          actorId: req.staffClaims!.sub,
          platformId,
          action: 'user.override.clear_all',
          targetType: 'platform_user',
          targetId: userId,
        });
        return sendOk(res, req, await resolveConfigForUser(platformId, userId, user.level));
      }

      await db.prepare(`UPDATE user_overrides SET overrides = ?, updated_by = ?, updated_at = ? WHERE platform_id = ? AND user_id = ?`).run(
        JSON.stringify(current),
        req.staffClaims!.sub,
        new Date().toISOString(),
        platformId,
        userId
      );

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'user.override.reset_key',
        targetType: 'platform_user',
        targetId: userId,
        diff: { resetKey: key },
      });

      return sendOk(res, req, await resolveConfigForUser(platformId, userId, user.level));
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/users/:userId/ledger-adjust',
  requireStaffAuth(['super_admin', 'platform_admin'], 'platformId'),
  async (req: RequestWithContext, res) => {
    const { platformId, userId } = req.params;
    const { amount, xpDelta, reason, pool, idempotencyKey } = req.body ?? {};

    if (typeof amount !== 'number' || Number.isNaN(amount) || typeof reason !== 'string' || !reason.trim()) {
      return sendError(res, req, 400, 'INVALID_ADJUSTMENT', 'Numeric amount and reason are required.');
    }

    const targetPool: FinancePoolKey = pool === undefined || pool === null || pool === '' ? 'reserve' : pool;
    if (!isAllocatableFinancePool(targetPool)) {
      return sendError(
        res,
        req,
        400,
        'INVALID_POOL',
        'Select a valid platform pool (Reserve, Surveys, Booster, Perks, Arena, Referrals, or 3P).'
      );
    }

    const deltaP = Math.trunc(amount);

    try {
      const result = await executeAtomicLedgerMutation({
        platformId,
        userId,
        txType: 'admin_adjust',
        amount,
        xpDelta: typeof xpDelta === 'number' ? xpDelta : 0,
        referenceType: 'staff',
        referenceId: req.staffClaims!.sub,
        idempotencyKey: typeof idempotencyKey === 'string' && idempotencyKey ? idempotencyKey : `adm_${crypto.randomUUID()}`,
        metadata: { reason: reason.trim(), pool: targetPool },
      });

      if (!result.duplicate && deltaP !== 0) {
        const poolLabel = FINANCE_POOL_LABELS[targetPool];
        const directionNote =
          deltaP > 0
            ? `${poolLabel} -P${deltaP} → Users +P${deltaP}`
            : `Users -P${Math.abs(deltaP)} → ${poolLabel} +P${Math.abs(deltaP)}`;

        await recordPlatformFinanceEvent({
          platformId,
          entryType: 'user_liability_adjust',
          category: 'reconciliation',
          masterDeltaP: 0,
          userDeltaP: deltaP,
          poolDeltas: {
            [targetPool]: -deltaP,
            users: deltaP,
          },
          userId,
          referenceType: 'staff_ledger_adjust',
          referenceId: result.id,
          note: `${reason.trim()} (${directionNote})`,
          staffId: req.staffClaims!.sub,
          idempotencyKey: `fin_uadj_${result.id}`,
          metadata: { xpDelta: xpDelta ?? 0, pool: targetPool },
        });
      }

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'user.ledger.adjust',
        targetType: 'platform_user',
        targetId: userId,
        diff: { amount, xpDelta: xpDelta ?? 0, pool: targetPool, reason: reason.trim(), balanceAfter: result.balanceAfter },
      });

      return sendOk(res, req, result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'LEDGER_ERROR';
      return sendError(res, req, 400, msg, 'Could not apply ledger adjustment.');
    }
  }
);

function generateTemporaryPassword(length = 14): string {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%&*';
  const all = upper + lower + digits + symbols;

  const chars = [
    upper[crypto.randomInt(0, upper.length)],
    lower[crypto.randomInt(0, lower.length)],
    digits[crypto.randomInt(0, digits.length)],
    symbols[crypto.randomInt(0, symbols.length)],
  ];
  while (chars.length < length) {
    chars.push(all[crypto.randomInt(0, all.length)]);
  }
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

coreAdminRouter.post(
  '/v1/admin/:platformId/users/:userId/reset-password',
  requireStaffAuth(['super_admin'], 'platformId'),
  async (req: RequestWithContext, res) => {
    try {
      const { platformId, userId } = req.params;
      const user = (await db
        .prepare(`SELECT id, username FROM platform_users WHERE platform_id = ? AND id = ?`)
        .get(platformId, userId)) as { id: string; username: string } | undefined;

      if (!user) {
        return sendError(res, req, 404, 'USER_NOT_FOUND', 'User not found on this platform.');
      }

      const temporaryPassword = generateTemporaryPassword(14);
      const passwordHash = hashPassword(temporaryPassword);
      const now = new Date().toISOString();

      await db.transaction(async () => {
        await db.prepare(`UPDATE platform_users SET password_hash = ? WHERE platform_id = ? AND id = ?`).run(
          passwordHash,
          platformId,
          userId
        );
        await db.prepare(
          `UPDATE user_sessions SET revoked_at = ? WHERE platform_id = ? AND user_id = ? AND revoked_at IS NULL`
        ).run(now, platformId, userId);
      });

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'user.password.reset',
        targetType: 'platform_user',
        targetId: userId,
        diff: { sessionsRevoked: true },
      });

      return sendOk(res, req, {
        userId: user.id,
        username: user.username,
        temporaryPassword,
      });
    } catch {
      return sendError(res, req, 500, 'PASSWORD_RESET_FAILED', 'Could not reset user password.');
    }
  }
);

// Perks Studio
coreAdminRouter.get(
  '/v1/admin/:platformId/perks',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const rows = (await db
        .prepare(`
          SELECT p.*,
            (SELECT COUNT(*) FROM user_perk_progress up WHERE up.platform_id = p.platform_id AND up.perk_id = p.id AND up.claimed_at IS NOT NULL) AS claimed_count
          FROM perk_definitions p
          WHERE p.platform_id = ?
          ORDER BY p.created_at DESC
        `)
        .all(platformId)) as Array<Record<string, unknown>>;

      return sendOk(
        res,
        req,
        rows.map((r) => {
          const parsedCriteria = JSON.parse(String(r.criteria ?? '[]'));
          const isLoyalty = r.type === 'loyalty';
          return {
            id: String(r.id),
            slug: String(r.slug),
            type: String(r.type),
            title: String(r.title),
            description: String(r.description),
            iconKey: String(r.icon_key),
            reward: Number(r.reward),
            exp: Number(r.exp),
            dropTableKey: r.drop_table_key ? String(r.drop_table_key) : null,
            dropCount: Number(r.drop_count ?? 0),
            badgeKey: r.badge_key ? String(r.badge_key) : null,
            isGlobalSlot: Boolean(r.is_global_slot),
            criteria: Array.isArray(parsedCriteria) ? parsedCriteria : [],
            loyaltyConfig: isLoyalty && !Array.isArray(parsedCriteria) ? parsedCriteria : undefined,
            options: JSON.parse(String(r.options ?? '[]')),
            eligibilityRules: JSON.parse(String(r.eligibility_rules ?? '{}')),
            startsAt: r.starts_at,
            expiresAt: r.expires_at,
            isActive: Boolean(r.is_active),
            claimedCount: Number(r.claimed_count ?? 0),
            createdAt: r.created_at,
          };
        })
      );
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/perks',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const body = (req.body ?? {}) as Record<string, unknown>;
      const validation = validateAndNormalizePerkInput(body);

      if ('error' in validation) {
        return sendError(res, req, 400, validation.error.code, validation.error.message);
      }

      const d = validation.data;
      const id = crypto.randomUUID();
      const rawSlug = typeof body.slug === 'string' ? body.slug.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_') : '';
      const safeSlug = rawSlug || `perk_${id.slice(0, 8)}`;
      const now = new Date().toISOString();

      try {
        await db.prepare(`
          INSERT INTO perk_definitions (
            id, platform_id, slug, type, title, description, icon_key, reward, exp,
            drop_table_key, drop_count, badge_key, is_global_slot, criteria, options, eligibility_rules,
            starts_at, expires_at, is_active, created_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          id,
          platformId,
          safeSlug,
          d.type,
          d.title,
          d.description,
          d.iconKey,
          d.reward,
          d.exp,
          d.dropTableKey,
          d.dropCount,
          d.badgeKey,
          d.isGlobalSlot ? 1 : 0,
          JSON.stringify(d.criteria),
          JSON.stringify(d.options),
          JSON.stringify(d.eligibilityRules),
          d.startsAt ?? now,
          d.expiresAt,
          d.isActive ? 1 : 0,
          now
        );
      } catch {
        return sendError(res, req, 409, 'SLUG_EXISTS', 'A perk with this slug already exists on this platform.');
      }

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'perk.create',
        targetType: 'perk_definition',
        targetId: id,
        diff: {
          slug: safeSlug,
          type: d.type,
          title: d.title,
          reward: d.reward,
          exp: d.exp,
          dropTableKey: d.dropTableKey,
          dropCount: d.dropCount,
          badgeKey: d.badgeKey,
        },
      });

      return sendOk(res, req, { id, slug: safeSlug }, 201);
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.patch(
  '/v1/admin/:platformId/perks/:perkId',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId, perkId } = req.params;
      const existing = (await db
        .prepare(`SELECT * FROM perk_definitions WHERE platform_id = ? AND id = ?`)
        .get(platformId, perkId)) as Record<string, unknown> | undefined;

      if (!existing) {
        return sendError(res, req, 404, 'PERK_NOT_FOUND', 'Perk not found.');
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const validation = validateAndNormalizePerkInput(body, existing);
      if ('error' in validation) {
        return sendError(res, req, 400, validation.error.code, validation.error.message);
      }

      const d = validation.data;
      await db.prepare(`
        UPDATE perk_definitions
        SET type = ?, title = ?, description = ?, icon_key = ?, reward = ?, exp = ?,
            drop_table_key = ?, drop_count = ?, badge_key = ?, is_global_slot = ?,
            criteria = ?, options = ?, eligibility_rules = ?, starts_at = ?, expires_at = ?, is_active = ?
        WHERE platform_id = ? AND id = ?
      `).run(
        d.type,
        d.title,
        d.description,
        d.iconKey,
        d.reward,
        d.exp,
        d.dropTableKey,
        d.dropCount,
        d.badgeKey,
        d.isGlobalSlot ? 1 : 0,
        JSON.stringify(d.criteria),
        JSON.stringify(d.options),
        JSON.stringify(d.eligibilityRules),
        d.startsAt,
        d.expiresAt,
        d.isActive ? 1 : 0,
        platformId,
        perkId
      );

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'perk.update',
        targetType: 'perk_definition',
        targetId: perkId,
        diff: body,
      });

      return sendOk(res, req, { id: perkId, updated: true });
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.delete(
  '/v1/admin/:platformId/perks/:perkId',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId, perkId } = req.params;
      const existing = (await db
        .prepare(`SELECT id, slug, title, type FROM perk_definitions WHERE platform_id = ? AND id = ?`)
        .get(platformId, perkId)) as { id: string; slug: string; title: string; type: string } | undefined;

      if (!existing) {
        return sendError(res, req, 404, 'PERK_NOT_FOUND', 'Perk not found.');
      }

      await db.prepare(`DELETE FROM perk_definitions WHERE platform_id = ? AND id = ?`).run(platformId, perkId);

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'perk.delete',
        targetType: 'perk_definition',
        targetId: perkId,
        diff: { slug: existing.slug, title: existing.title, type: existing.type },
      });

      return sendOk(res, req, { id: perkId, deleted: true });
    } catch (err) {
      return next(err);
    }
  }
);

// Level Studio (Per-Platform XP Curve, Milestone Pass Unlocks, Rewards & Bonuses)
async function buildAdminLevelsResponse(platformId: string) {
  const config = await ensurePlatformLevelConfig(platformId);
  const defs = await getPlatformLevelDefinitions(platformId);
  const thresholds = buildLevelThresholdTable(config, defs, 102);
  const configSnapshot = await getAdminPlatformConfigSnapshot(platformId);
  const availableFeatures = Object.keys(configSnapshot.effectivePlatform.features).sort();
  const availablePerks = (await db
    .prepare(`SELECT id, slug, title, type, reward, exp, is_active FROM perk_definitions WHERE platform_id = ? ORDER BY created_at DESC`)
    .all(platformId)) as Array<Record<string, unknown>>;

  const dropCfg = configSnapshot.effectivePlatform.social?.drops;
  const availableDropTables =
    dropCfg?.tables && dropCfg.tables.length > 0
      ? dropCfg.tables.map((t) => ({ key: t.key, label: t.label, enabled: Boolean(t.enabled) }))
      : [{ key: 'default', label: 'Mystery Chest', enabled: Boolean(dropCfg?.enabled ?? true) }];

  return {
    config,
    levels: defs.map((d) => ({
      ...d,
      xpRequired: thresholds.get(d.levelNumber) ?? 0,
    })),
    availableFeatures,
    availablePerks: availablePerks.map((p) => ({
      id: String(p.id),
      slug: String(p.slug),
      title: String(p.title),
      type: String(p.type),
      reward: Number(p.reward ?? 0),
      exp: Number(p.exp ?? 0),
      isActive: Boolean(p.is_active),
    })),
    availableDropTables,
  };
}

coreAdminRouter.get(
  '/v1/admin/:platformId/levels',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const platform = await db.prepare(`SELECT id FROM platforms WHERE id = ?`).get(platformId);
      if (!platform) {
        return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      }
      return sendOk(res, req, await buildAdminLevelsResponse(platformId));
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.put(
  '/v1/admin/:platformId/levels',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const platform = await db.prepare(`SELECT id FROM platforms WHERE id = ?`).get(platformId);
      if (!platform) {
        return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      }

      const { config, levels } = (req.body ?? {}) as { config?: Record<string, unknown>; levels?: unknown[] };
      const saved = await validateAndSavePlatformLevels({
        platformId,
        staffId: req.staffClaims!.sub,
        config: config ?? {},
        levels: Array.isArray(levels) ? levels : [],
      });

      if ('error' in saved) {
        return sendError(res, req, 400, saved.error.code, saved.error.message);
      }

      // Grant any pending auto_grant level rewards to users who already meet updated level thresholds
      const eligibleUsers = (await db
        .prepare(`SELECT id FROM platform_users WHERE platform_id = ? AND status = 'active' AND level >= 2`)
        .all(platformId)) as Array<{ id: string }>;

      let autoGrantedUsers = 0;
      for (const u of eligibleUsers) {
        const grantRes = await processAutoGrantedLevelRewards(platformId, u.id);
        if (grantRes.grantedCount > 0) autoGrantedUsers += 1;
      }

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'level_studio.update',
        targetType: 'platform_level_configs',
        targetId: platformId,
        diff: {
          isEnabled: saved.config.isEnabled,
          curveBaseXp: saved.config.curveBaseXp,
          curveGrowthFactor: saved.config.curveGrowthFactor,
          levelCount: saved.levels.length,
          usersRecomputed: saved.usersRecomputed,
          autoGrantedUsers,
        },
      });

      return sendOk(res, req, {
        ...(await buildAdminLevelsResponse(platformId)),
        usersRecomputed: saved.usersRecomputed,
      });
    } catch (err) {
      return next(err);
    }
  }
);

// Payout Review Queue (enriched with risk telemetry)
coreAdminRouter.get(
  '/v1/admin/:platformId/payouts',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;

      const rows = status
        ? await db
            .prepare(`
              SELECT p.*, u.username, u.email,
                     COALESCE(r.risk_score, 0) AS risk_score,
                     COALESCE(r.risk_status, 'clear') AS risk_status,
                     COALESCE(r.payout_hold, 0) AS payout_hold,
                     COALESCE(r.flags, '[]') AS risk_flags
              FROM payout_requests p
              JOIN platform_users u ON u.id = p.user_id AND u.platform_id = p.platform_id
              LEFT JOIN user_risk_profiles r ON r.platform_id = p.platform_id AND r.user_id = p.user_id
              WHERE p.platform_id = ? AND p.status = ?
              ORDER BY p.created_at DESC LIMIT 100
            `)
            .all(platformId, status)
        : await db
            .prepare(`
              SELECT p.*, u.username, u.email,
                     COALESCE(r.risk_score, 0) AS risk_score,
                     COALESCE(r.risk_status, 'clear') AS risk_status,
                     COALESCE(r.payout_hold, 0) AS payout_hold,
                     COALESCE(r.flags, '[]') AS risk_flags
              FROM payout_requests p
              JOIN platform_users u ON u.id = p.user_id AND u.platform_id = p.platform_id
              LEFT JOIN user_risk_profiles r ON r.platform_id = p.platform_id AND r.user_id = p.user_id
              WHERE p.platform_id = ?
              ORDER BY p.created_at DESC LIMIT 100
            `)
            .all(platformId);

      return sendOk(
        res,
        req,
        (rows as Array<Record<string, unknown>>).map((row) => ({
          ...row,
          risk_score: Number(row.risk_score ?? 0),
          risk_status: String(row.risk_status ?? 'clear'),
          payout_hold: Boolean(row.payout_hold),
          risk_flags: JSON.parse(String(row.risk_flags ?? '[]')),
        }))
      );
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.patch(
  '/v1/admin/:platformId/payouts/:payoutId',
  requireStaffAuth(['super_admin', 'platform_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId, payoutId } = req.params;
      const { status, note, providerTxId } = req.body ?? {};
      if (!['approved', 'paid', 'rejected'].includes(status)) {
        return sendError(res, req, 400, 'INVALID_STATUS', 'Status must be approved, paid, or rejected.');
      }

      const payout = (await db
        .prepare(`SELECT * FROM payout_requests WHERE platform_id = ? AND id = ?`)
        .get(platformId, payoutId)) as
        | { id: string; user_id: string; amount: number; status: string; method?: string | null }
        | undefined;

      if (!payout) {
        return sendError(res, req, 404, 'PAYOUT_NOT_FOUND', 'Payout request not found.');
      }

      if (payout.status === 'rejected' || payout.status === 'paid') {
        return sendError(res, req, 409, 'PAYOUT_FINALIZED', `Payout is already ${payout.status}.`);
      }

      if (status === 'rejected') {
        const refundTx = await executeAtomicLedgerMutation({
          platformId,
          userId: payout.user_id,
          txType: 'payout_refund',
          amount: payout.amount,
          referenceType: 'payout_request',
          referenceId: payout.id,
          idempotencyKey: `payout_refund_${payout.id}`,
          metadata: { note: typeof note === 'string' ? note : '' },
        });

        if (!refundTx.duplicate && payout.amount > 0) {
          await recordPlatformFinanceEvent({
            platformId,
            entryType: 'payout_refunded',
            category: 'payout',
            masterDeltaP: 0,
            userDeltaP: payout.amount,
            poolDeltas: { cashout: -payout.amount, users: payout.amount },
            userId: payout.user_id,
            referenceType: 'payout_request',
            referenceId: payout.id,
            note:
              typeof note === 'string' && note.trim()
                ? `${note.trim()} (Cashout -P${payout.amount} → Users +P${payout.amount})`
                : `Rejected payout refunded (${payout.id.slice(0, 8)}): Cashout -P${payout.amount} → Users +P${payout.amount}`,
            staffId: req.staffClaims!.sub,
            idempotencyKey: `fin_payout_refund_${payout.id}`,
          });
        }
      }

      await db.prepare(`
        UPDATE payout_requests
        SET status = ?, reviewed_by = ?, review_note = ?, provider_tx_id = ?, processed_at = ?
        WHERE platform_id = ? AND id = ?
      `).run(
        status,
        req.staffClaims!.sub,
        typeof note === 'string' ? note : '',
        typeof providerTxId === 'string' ? providerTxId : null,
        new Date().toISOString(),
        platformId,
        payoutId
      );

      if (status === 'paid') {
        await recordPlatformFinanceEvent({
          platformId,
          entryType: 'cashout_settled',
          category: 'payout',
          masterDeltaP: -payout.amount,
          userDeltaP: -payout.amount,
          poolDeltas: { cashout: -payout.amount },
          userId: payout.user_id,
          referenceType: 'payout_request',
          referenceId: payout.id,
          note:
            typeof note === 'string' && note.trim()
              ? note.trim()
              : `Settled payout request (${payout.id.slice(0, 8)} — Cashout -P${payout.amount})`,
          staffId: req.staffClaims!.sub,
          idempotencyKey: `fin_payout_paid_${payout.id}`,
          metadata: {
            providerTxId: typeof providerTxId === 'string' && providerTxId.trim() ? providerTxId.trim() : null,
          },
        });

        const socialConfig = await getEffectiveSocialConfig(platformId);
        if (payout.amount >= socialConfig.activityFeed.minPayoutEventP) {
          await emitActivityFeedEvent({
            platformId,
            userId: payout.user_id,
            eventType: 'payout_paid',
            amountP: payout.amount,
            label: `cashed out P${payout.amount}`,
            metadata: {
              methodCategory: payout.method ? String(payout.method).slice(0, 40) : 'payout',
            },
            dedupeKey: `payout_paid_${payout.id}`,
            configOverride: socialConfig,
          });
        }
      }

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: `payout.${status}`,
        targetType: 'payout_request',
        targetId: payoutId,
        diff: { status, amount: payout.amount, note: note ?? '' },
      });

      return sendOk(res, req, { id: payoutId, status });
    } catch (err) {
      return next(err);
    }
  }
);

// Legacy Simulated Survey Catalog (Disabled)
coreAdminRouter.get(
  '/v1/admin/:platformId/surveys',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res) => {
    return sendOk(res, req, []);
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/surveys',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res) => {
    return sendError(res, req, 410, 'SIMULATED_SURVEYS_DISABLED', 'Simulated catalog surveys are disabled.');
  }
);

coreAdminRouter.patch(
  '/v1/admin/:platformId/surveys/:surveyId',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res) => {
    return sendError(res, req, 410, 'SIMULATED_SURVEYS_DISABLED', 'Simulated catalog surveys are disabled.');
  }
);

coreAdminRouter.delete(
  '/v1/admin/:platformId/surveys/:surveyId',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res) => {
    return sendError(res, req, 410, 'SIMULATED_SURVEYS_DISABLED', 'Simulated catalog surveys are disabled.');
  }
);

// Internal Survey Tools (Global, Platform, and User-targeted interactive surveys)
coreAdminRouter.get(
  '/v1/admin/:platformId/internal-surveys',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      return sendOk(res, req, await listAdminInternalSurveys(platformId));
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.get(
  '/v1/admin/:platformId/internal-surveys/:surveyId/responses',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res) => {
    const { platformId, surveyId } = req.params;
    try {
      const data = await getAdminInternalSurveyResponses(platformId, surveyId);
      return sendOk(res, req, data);
    } catch (err) {
      if (err instanceof InternalSurveyError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return sendError(res, req, 500, 'INTERNAL_SURVEY_RESPONSES_FAILED', 'Could not load survey responses.');
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/internal-surveys',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res) => {
    const { platformId } = req.params;
    const body = (req.body ?? {}) as Record<string, unknown>;

    if (body.scope === 'global' && req.staffClaims!.role !== 'super_admin') {
      return sendError(res, req, 422, 'INSUFFICIENT_ROLE', 'Only super admins can publish global internal surveys.');
    }

    try {
      const normalized = await validateAndNormalizeInternalSurveyInput(body, platformId);
      const created = await createInternalSurvey(normalized, req.staffClaims!.sub);

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId: normalized.platformId,
        action: 'internal_survey.create',
        targetType: 'internal_survey',
        targetId: created.id,
        diff: {
          scope: created.scope,
          title: created.title,
          rewardP: created.rewardP,
          rewardXp: created.rewardXp,
          quota: created.quota,
          questionCount: created.questions.length,
          targetUserId: created.targetUserId,
        },
      });

      return sendOk(res, req, created, 201);
    } catch (err) {
      if (err instanceof InternalSurveyError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return sendError(res, req, 500, 'INTERNAL_SURVEY_CREATE_FAILED', 'Could not create internal survey.');
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/internal-surveys/seed-samples',
  requireStaffAuth(['super_admin'], 'platformId'),
  async (req: RequestWithContext, res) => {
    const { platformId } = req.params;
    try {
      const platform = await db.prepare(`SELECT id FROM platforms WHERE id = ?`).get(platformId);
      if (!platform) {
        return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      }

      const result = await seedSampleInternalSurveys(platformId, req.staffClaims!.sub);
      if (result.createdCount > 0) {
        await writeAuditLog({
          actorType: 'staff',
          actorId: req.staffClaims!.sub,
          platformId,
          action: 'internal_survey.seed_samples',
          targetType: 'internal_survey',
          targetId: platformId,
          diff: {
            createdCount: result.createdCount,
            skippedCount: result.skippedCount,
            titles: result.surveys.map((s) => s.title),
          },
        });
      }
      return sendOk(res, req, result, result.createdCount > 0 ? 201 : 200);
    } catch (err) {
      if (err instanceof InternalSurveyError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return sendError(res, req, 500, 'INTERNAL_SURVEY_SEED_FAILED', 'Could not generate sample surveys.');
    }
  }
);

coreAdminRouter.patch(
  '/v1/admin/:platformId/internal-surveys/:surveyId',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res) => {
    const { platformId, surveyId } = req.params;
    try {
      const existing = await getAdminInternalSurveyById(surveyId);

      if (!existing || (existing.scope !== 'global' && existing.platformId !== platformId)) {
        return sendError(res, req, 404, 'INTERNAL_SURVEY_NOT_FOUND', 'Internal survey not found.');
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const nextScope = typeof body.scope === 'string' ? body.scope : existing.scope;
      if ((existing.scope === 'global' || nextScope === 'global') && req.staffClaims!.role !== 'super_admin') {
        return sendError(res, req, 422, 'INSUFFICIENT_ROLE', 'Only super admins can modify global internal surveys.');
      }

      const mergedBody: Record<string, unknown> = {
        scope: nextScope,
        targetUserId: body.targetUserId !== undefined ? body.targetUserId : existing.targetUserId,
        targetUserIdentifier: body.targetUserIdentifier,
        title: body.title !== undefined ? body.title : existing.title,
        description: body.description !== undefined ? body.description : existing.description,
        rewardP: body.rewardP !== undefined ? body.rewardP : existing.rewardP,
        rewardXp: body.rewardXp !== undefined ? body.rewardXp : existing.rewardXp,
        screenoutRewardP: body.screenoutRewardP !== undefined ? body.screenoutRewardP : existing.screenoutRewardP,
        screenoutRewardXp: body.screenoutRewardXp !== undefined ? body.screenoutRewardXp : existing.screenoutRewardXp,
        screenoutMinPct: body.screenoutMinPct !== undefined ? body.screenoutMinPct : existing.screenoutMinPct,
        estimatedMinutes: body.estimatedMinutes !== undefined ? body.estimatedMinutes : existing.estimatedMinutes,
        quota: body.quota !== undefined ? body.quota : existing.quota,
        qualityThreshold: body.qualityThreshold !== undefined ? body.qualityThreshold : existing.qualityThreshold,
        expiresAt: body.expiresAt !== undefined ? body.expiresAt : existing.expiresAt,
        isActive: body.isActive !== undefined ? body.isActive : existing.isActive,
        isOnboarding: body.isOnboarding !== undefined ? body.isOnboarding : existing.isOnboarding,
        onboardingProfileMapping:
          body.onboardingProfileMapping !== undefined
            ? body.onboardingProfileMapping
            : existing.onboardingProfileMapping,
        questions: body.questions !== undefined ? body.questions : existing.questions,
      };

      const normalized = await validateAndNormalizeInternalSurveyInput(mergedBody, platformId);
      const updated = await updateInternalSurvey(surveyId, normalized);

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId: updated.platformId,
        action: 'internal_survey.update',
        targetType: 'internal_survey',
        targetId: surveyId,
        diff: {
          scope: updated.scope,
          title: updated.title,
          isActive: updated.isActive,
          isOnboarding: updated.isOnboarding,
          quota: updated.quota,
          questionCount: updated.questions.length,
        },
      });

      return sendOk(res, req, updated);
    } catch (err) {
      if (err instanceof InternalSurveyError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return sendError(res, req, 500, 'INTERNAL_SURVEY_UPDATE_FAILED', 'Could not update internal survey.');
    }
  }
);

coreAdminRouter.delete(
  '/v1/admin/:platformId/internal-surveys/:surveyId',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId, surveyId } = req.params;
      const existing = await getAdminInternalSurveyById(surveyId);

      if (!existing || (existing.scope !== 'global' && existing.platformId !== platformId)) {
        return sendError(res, req, 404, 'INTERNAL_SURVEY_NOT_FOUND', 'Internal survey not found.');
      }

      if (existing.scope === 'global' && req.staffClaims!.role !== 'super_admin') {
        return sendError(res, req, 422, 'INSUFFICIENT_ROLE', 'Only super admins can delete global internal surveys.');
      }

      await db.prepare(`DELETE FROM internal_surveys WHERE id = ?`).run(surveyId);

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId: existing.platformId,
        action: 'internal_survey.delete',
        targetType: 'internal_survey',
        targetId: surveyId,
        diff: { scope: existing.scope, title: existing.title },
      });

      return sendOk(res, req, { id: surveyId, deleted: true });
    } catch (err) {
      return next(err);
    }
  }
);

// Platform Onboarding Survey Configuration
coreAdminRouter.get(
  '/v1/admin/:platformId/onboarding',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const plat = (await db
        .prepare(`SELECT id, onboarding_enabled, onboarding_survey_id, onboarding_funding_source FROM platforms WHERE id = ?`)
        .get(platformId)) as
        | { id: string; onboarding_enabled?: number; onboarding_survey_id?: string | null; onboarding_funding_source?: string }
        | undefined;

      if (!plat) {
        return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      }

      const onboardingSurvey = plat.onboarding_survey_id
        ? await getAdminInternalSurveyById(String(plat.onboarding_survey_id))
        : null;

      return sendOk(res, req, {
        onboardingEnabled: Boolean(plat.onboarding_enabled),
        onboardingSurveyId: plat.onboarding_survey_id ? String(plat.onboarding_survey_id) : null,
        onboardingFundingSource: String(plat.onboarding_funding_source || 'perks_pool'),
        onboardingSurvey,
      });
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.patch(
  '/v1/admin/:platformId/onboarding',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const plat = (await db
        .prepare(`SELECT id, onboarding_enabled, onboarding_survey_id, onboarding_funding_source FROM platforms WHERE id = ?`)
        .get(platformId)) as
        | { id: string; onboarding_enabled?: number; onboarding_survey_id?: string | null; onboarding_funding_source?: string }
        | undefined;

      if (!plat) {
        return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const nextEnabled =
        body.onboardingEnabled !== undefined ? Boolean(body.onboardingEnabled) : Boolean(plat.onboarding_enabled);
      const nextSurveyId =
        body.onboardingSurveyId !== undefined
          ? typeof body.onboardingSurveyId === 'string' && body.onboardingSurveyId.trim()
            ? body.onboardingSurveyId.trim()
            : null
          : plat.onboarding_survey_id ?? null;

      const ALLOWED_FUNDING_SOURCES = new Set(['perks_pool', 'surveys_pool', 'reserve_pool', 'master_balance']);
      const nextFundingSource =
        typeof body.onboardingFundingSource === 'string' && ALLOWED_FUNDING_SOURCES.has(body.onboardingFundingSource)
          ? body.onboardingFundingSource
          : String(plat.onboarding_funding_source || 'perks_pool');

      if (nextSurveyId) {
        const targetSurvey = await getAdminInternalSurveyById(nextSurveyId);
        if (!targetSurvey || (targetSurvey.scope !== 'global' && targetSurvey.platformId !== platformId)) {
          return sendError(res, req, 404, 'INTERNAL_SURVEY_NOT_FOUND', 'Selected onboarding survey not found on this platform.');
        }
        if (!targetSurvey.isOnboarding) {
          await db.prepare(`UPDATE internal_surveys SET is_onboarding = 1 WHERE id = ?`).run(nextSurveyId);
        }
      }

      if (nextEnabled && !nextSurveyId) {
        return sendError(
          res,
          req,
          400,
          'ONBOARDING_SURVEY_REQUIRED',
          'Select or create an onboarding survey before enabling mandatory onboarding.'
        );
      }

      await db.prepare(
        `UPDATE platforms
         SET onboarding_enabled = ?,
             onboarding_survey_id = ?,
             onboarding_funding_source = ?
         WHERE id = ?`
      ).run(nextEnabled ? 1 : 0, nextSurveyId, nextFundingSource, platformId);

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'platform.onboarding_update',
        targetType: 'platform',
        targetId: platformId,
        diff: {
          onboardingEnabled: nextEnabled,
          onboardingSurveyId: nextSurveyId,
          onboardingFundingSource: nextFundingSource,
        },
      });

      const onboardingSurvey = nextSurveyId ? await getAdminInternalSurveyById(nextSurveyId) : null;
      return sendOk(res, req, {
        onboardingEnabled: nextEnabled,
        onboardingSurveyId: nextSurveyId,
        onboardingFundingSource: nextFundingSource,
        onboardingSurvey,
      });
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/onboarding/seed-default',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res) => {
    const { platformId } = req.params;
    try {
      const plat = (await db.prepare(`SELECT id, onboarding_funding_source FROM platforms WHERE id = ?`).get(platformId)) as
        | { id: string; onboarding_funding_source?: string }
        | undefined;
      if (!plat) {
        return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      }

      const survey = await seedSampleOnboardingSurvey(platformId, req.staffClaims!.sub);
      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'platform.onboarding_seed_default',
        targetType: 'internal_survey',
        targetId: survey.id,
        diff: { title: survey.title, rewardP: survey.rewardP, rewardXp: survey.rewardXp },
      });

      return sendOk(
        res,
        req,
        {
          onboardingEnabled: true,
          onboardingSurveyId: survey.id,
          onboardingFundingSource: String(plat.onboarding_funding_source || 'perks_pool'),
          onboardingSurvey: survey,
        },
        201
      );
    } catch (err) {
      if (err instanceof InternalSurveyError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return sendError(res, req, 500, 'ONBOARDING_SEED_FAILED', 'Could not create default onboarding survey.');
    }
  }
);

// Platform Finance & Treasury Studio
coreAdminRouter.get(
  '/v1/admin/:platformId/finance',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const platform = await db.prepare(`SELECT id FROM platforms WHERE id = ?`).get(platformId);
      if (!platform) {
        return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      }

      const entryType =
        typeof req.query.entryType === 'string' &&
        (req.query.entryType === 'all' || (ALLOWED_FILTER_ENTRY_TYPES as string[]).includes(req.query.entryType))
          ? req.query.entryType
          : 'all';
      const category = typeof req.query.category === 'string' ? req.query.category.trim() : 'all';
      const pool =
        typeof req.query.pool === 'string' &&
        (req.query.pool === 'all' || (ALL_FINANCE_POOLS as string[]).includes(req.query.pool))
          ? req.query.pool
          : 'all';
      const rawLimit = Number(req.query.limit ?? 80);
      const limit = Number.isFinite(rawLimit) ? Math.max(10, Math.min(250, Math.trunc(rawLimit))) : 80;

      return sendOk(res, req, await getPlatformFinanceSnapshot(platformId, { entryType, category, pool, limit }));
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/finance/adjust',
  requireStaffAuth(['super_admin', 'platform_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const platform = await db.prepare(`SELECT id FROM platforms WHERE id = ?`).get(platformId);
      if (!platform) {
        return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      }

      const { mode, amountP, pool, category, reason, idempotencyKey } = req.body ?? {};
      if (mode !== 'delta' && mode !== 'set_master') {
        return sendError(res, req, 400, 'INVALID_MODE', 'Mode must be delta or set_master.');
      }

      const parsedAmount = Math.trunc(Number(amountP));
      if (!Number.isFinite(parsedAmount) || Math.abs(parsedAmount) > 100_000_000) {
        return sendError(res, req, 400, 'INVALID_AMOUNT', 'Amount must be a valid integer within bounds.');
      }
      if (mode === 'delta' && parsedAmount === 0) {
        return sendError(res, req, 400, 'ZERO_DELTA', 'Adjustment amount cannot be zero.');
      }
      if (mode === 'set_master' && parsedAmount < 0) {
        return sendError(res, req, 400, 'NEGATIVE_MASTER', 'Master bank balance cannot be set below 0.');
      }

      const targetPool: FinancePoolKey = pool === undefined || pool === null || pool === '' ? 'reserve' : pool;
      if (mode === 'delta' && !isAllocatableFinancePool(targetPool)) {
        return sendError(res, req, 400, 'INVALID_POOL', 'Invalid target pool.');
      }

      const normalizedCategory = typeof category === 'string' ? category.trim() : '';
      if (!(ALLOWED_OPS_CATEGORIES as string[]).includes(normalizedCategory)) {
        return sendError(res, req, 400, 'INVALID_CATEGORY', 'Valid operational category is required.');
      }

      if (typeof reason !== 'string' || reason.trim().length < 3) {
        return sendError(res, req, 400, 'REASON_REQUIRED', 'Provide an audit reason (at least 3 characters).');
      }

      const result = await adjustMasterTreasuryBalance({
        platformId,
        mode,
        amountP: parsedAmount,
        pool: targetPool,
        category: normalizedCategory as (typeof ALLOWED_OPS_CATEGORIES)[number],
        reason: reason.trim(),
        staffId: req.staffClaims!.sub,
        idempotencyKey: typeof idempotencyKey === 'string' ? idempotencyKey : undefined,
      });

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'finance.master_adjust',
        targetType: 'platform_treasury',
        targetId: platformId,
        diff: {
          mode,
          pool: result.pool,
          amountP: parsedAmount,
          masterDeltaP: result.masterDeltaP,
          masterBalanceAfterP: result.masterBalanceAfterP,
          category: normalizedCategory,
          reason: reason.trim(),
        },
      });

      return sendOk(res, req, await getPlatformFinanceSnapshot(platformId));
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/finance/transfer',
  requireStaffAuth(['super_admin', 'platform_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const platform = await db.prepare(`SELECT id FROM platforms WHERE id = ?`).get(platformId);
      if (!platform) {
        return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      }

      const { fromPool, toPool, amountP, reason, idempotencyKey } = req.body ?? {};
      if (!isAllocatableFinancePool(fromPool) || !isAllocatableFinancePool(toPool)) {
        return sendError(res, req, 400, 'INVALID_POOL', 'Choose valid source and destination pools.');
      }
      if (fromPool === toPool) {
        return sendError(res, req, 400, 'SAME_POOL', 'Source and destination pools must be different.');
      }
      const parsedAmount = Math.trunc(Number(amountP));
      if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount > 100_000_000) {
        return sendError(res, req, 400, 'INVALID_AMOUNT', 'Transfer amount must be a positive integer.');
      }
      if (typeof reason !== 'string' || reason.trim().length < 3) {
        return sendError(res, req, 400, 'REASON_REQUIRED', 'Provide an audit reason (at least 3 characters).');
      }

      const result = await transferFinancePool({
        platformId,
        fromPool,
        toPool,
        amountP: parsedAmount,
        reason: reason.trim(),
        staffId: req.staffClaims!.sub,
        idempotencyKey: typeof idempotencyKey === 'string' ? idempotencyKey : undefined,
      });

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'finance.pool_transfer',
        targetType: 'platform_treasury',
        targetId: platformId,
        diff: {
          fromPool: result.fromPool,
          toPool: result.toPool,
          amountP: result.amountP,
          reason: reason.trim(),
        },
      });

      return sendOk(res, req, await getPlatformFinanceSnapshot(platformId));
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/finance/settle-3p',
  requireStaffAuth(['super_admin', 'platform_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const platform = await db.prepare(`SELECT id FROM platforms WHERE id = ?`).get(platformId);
      if (!platform) {
        return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      }

      const { amountP, overflowPool, reason, idempotencyKey } = req.body ?? {};
      const parsedAmount = Math.trunc(Number(amountP));
      if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount > 100_000_000) {
        return sendError(res, req, 400, 'INVALID_AMOUNT', 'Settlement amount must be a positive integer.');
      }

      const targetOverflow: FinancePoolKey =
        overflowPool === undefined || overflowPool === null || overflowPool === '' ? 'reserve' : overflowPool;
      if (!isAllocatableFinancePool(targetOverflow)) {
        return sendError(res, req, 400, 'INVALID_POOL', 'Invalid overflow destination pool.');
      }

      if (typeof reason !== 'string' || reason.trim().length < 3) {
        return sendError(res, req, 400, 'REASON_REQUIRED', 'Provide an audit reason (at least 3 characters).');
      }

      const result = await recordThirdPartySettlement({
        platformId,
        amountP: parsedAmount,
        overflowPool: targetOverflow,
        reason: reason.trim(),
        staffId: req.staffClaims!.sub,
        idempotencyKey: typeof idempotencyKey === 'string' ? idempotencyKey : undefined,
      });

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'finance.third_party_settlement',
        targetType: 'platform_treasury',
        targetId: platformId,
        diff: {
          amountP: parsedAmount,
          repaid3pP: result.repaid3pP,
          remainderP: result.remainderP,
          overflowPool: result.overflowPool,
          reason: reason.trim(),
        },
      });

      return sendOk(res, req, await getPlatformFinanceSnapshot(platformId));
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.put(
  '/v1/admin/:platformId/finance/thresholds',
  requireStaffAuth(['super_admin', 'platform_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const platform = await db.prepare(`SELECT id FROM platforms WHERE id = ?`).get(platformId);
      if (!platform) {
        return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      }

      const { gettingLowThresholdP, lowThresholdP, warningBasis, poolThresholds } = req.body ?? {};
      const gettingLow = Math.trunc(Number(gettingLowThresholdP));
      const low = Math.trunc(Number(lowThresholdP));

      if (!Number.isFinite(gettingLow) || !Number.isFinite(low) || low < 0 || gettingLow < low || gettingLow > 100_000_000) {
        return sendError(
          res,
          req,
          400,
          'INVALID_THRESHOLDS',
          'Getting Low threshold must be greater than or equal to Low threshold (>= 0).'
        );
      }

      let validatedPoolThresholds:
        | Partial<Record<FinancePoolKey, { enabled: boolean; gettingLowThresholdP: number; lowThresholdP: number } | null>>
        | undefined;

      if (poolThresholds !== undefined && poolThresholds !== null) {
        if (typeof poolThresholds !== 'object' || Array.isArray(poolThresholds)) {
          return sendError(res, req, 400, 'INVALID_THRESHOLDS', 'poolThresholds must be an object keyed by pool.');
        }
        validatedPoolThresholds = {};
        for (const [k, rawRule] of Object.entries(poolThresholds)) {
          if (!isAnyFinancePool(k)) {
            return sendError(res, req, 400, 'INVALID_POOL', `Unknown finance pool "${k}".`);
          }
          if (rawRule === null) {
            validatedPoolThresholds[k] = null;
            continue;
          }
          if (typeof rawRule !== 'object') {
            return sendError(res, req, 400, 'INVALID_THRESHOLDS', `Invalid threshold rule for pool "${k}".`);
          }
          const r = rawRule as Record<string, unknown>;
          const pGettingLow = Math.trunc(Number(r.gettingLowThresholdP ?? 0));
          const pLow = Math.trunc(Number(r.lowThresholdP ?? 0));
          const minAllowed = k === 'third_party' ? -100_000_000 : 0;
          if (
            !Number.isFinite(pGettingLow) ||
            !Number.isFinite(pLow) ||
            pLow < minAllowed ||
            pGettingLow < pLow ||
            pGettingLow > 100_000_000
          ) {
            return sendError(
              res,
              req,
              400,
              'INVALID_THRESHOLDS',
              `Invalid thresholds for ${FINANCE_POOL_LABELS[k]}: Getting Low must be >= Low.`
            );
          }
          validatedPoolThresholds[k] = {
            enabled: Boolean(r.enabled ?? true),
            gettingLowThresholdP: pGettingLow,
            lowThresholdP: pLow,
          };
        }
      }

      const basis = warningBasis === 'master_balance' ? 'master_balance' : 'available_balance';

      await updateTreasuryThresholds({
        platformId,
        gettingLowThresholdP: gettingLow,
        lowThresholdP: low,
        warningBasis: basis,
        ...(validatedPoolThresholds ? { poolThresholds: validatedPoolThresholds } : {}),
        staffId: req.staffClaims!.sub,
      });

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'finance.thresholds.update',
        targetType: 'platform_treasury',
        targetId: platformId,
        diff: {
          gettingLowThresholdP: gettingLow,
          lowThresholdP: low,
          warningBasis: basis,
          ...(validatedPoolThresholds ? { poolThresholdsUpdated: Object.keys(validatedPoolThresholds) } : {}),
        },
      });

      return sendOk(res, req, await getPlatformFinanceSnapshot(platformId));
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.put(
  '/v1/admin/:platformId/finance/thresholds/pools/:pool',
  requireStaffAuth(['super_admin', 'platform_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId, pool } = req.params;
      const platform = await db.prepare(`SELECT id FROM platforms WHERE id = ?`).get(platformId);
      if (!platform) {
        return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      }
      if (!isAnyFinancePool(pool)) {
        return sendError(res, req, 400, 'INVALID_POOL', 'Unknown finance pool.');
      }

      const { enabled = true, gettingLowThresholdP = 0, lowThresholdP = 0 } = req.body ?? {};
      const gettingLow = Math.trunc(Number(gettingLowThresholdP));
      const low = Math.trunc(Number(lowThresholdP));
      const minAllowed = pool === 'third_party' ? -100_000_000 : 0;

      if (
        !Number.isFinite(gettingLow) ||
        !Number.isFinite(low) ||
        low < minAllowed ||
        gettingLow < low ||
        gettingLow > 100_000_000
      ) {
        return sendError(
          res,
          req,
          400,
          'INVALID_THRESHOLDS',
          `Getting Low must be >= Low (${pool === 'third_party' ? 'negative floor allowed for 3P' : 'both >= 0'}).`
        );
      }

      await upsertPoolWarningThreshold({
        platformId,
        pool,
        enabled: Boolean(enabled),
        gettingLowThresholdP: gettingLow,
        lowThresholdP: low,
        staffId: req.staffClaims!.sub,
      });

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'finance.pool_threshold.upsert',
        targetType: 'platform_treasury',
        targetId: `${platformId}:${pool}`,
        diff: { pool, enabled: Boolean(enabled), gettingLowThresholdP: gettingLow, lowThresholdP: low },
      });

      return sendOk(res, req, await getPlatformFinanceSnapshot(platformId));
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.delete(
  '/v1/admin/:platformId/finance/thresholds/pools/:pool',
  requireStaffAuth(['super_admin', 'platform_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId, pool } = req.params;
      const platform = await db.prepare(`SELECT id FROM platforms WHERE id = ?`).get(platformId);
      if (!platform) {
        return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      }
      if (!isAnyFinancePool(pool)) {
        return sendError(res, req, 400, 'INVALID_POOL', 'Unknown finance pool.');
      }

      await deletePoolWarningThreshold({
        platformId,
        pool,
        staffId: req.staffClaims!.sub,
      });

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'finance.pool_threshold.delete',
        targetType: 'platform_treasury',
        targetId: `${platformId}:${pool}`,
        diff: { pool, deleted: true },
      });

      return sendOk(res, req, await getPlatformFinanceSnapshot(platformId));
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.put(
  '/v1/admin/:platformId/finance/rates',
  requireStaffAuth(['super_admin', 'platform_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const platform = await db.prepare(`SELECT id FROM platforms WHERE id = ?`).get(platformId);
      if (!platform) {
        return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      }

      const { pPerGbp, pPerEur, pPerUsd } = req.body ?? {};
      const gbp = Number(pPerGbp);
      const eur = Number(pPerEur);
      const usd = Number(pPerUsd);

      const validRate = (v: number) => Number.isFinite(v) && v >= 0.01 && v <= 1_000_000;
      if (!validRate(gbp) || !validRate(eur) || !validRate(usd)) {
        return sendError(
          res,
          req,
          400,
          'INVALID_RATES',
          'Each currency valuation (P per £, €, $) must be a number between 0.01 and 1,000,000.'
        );
      }

      await updateTreasuryRates({
        platformId,
        pPerGbp: gbp,
        pPerEur: eur,
        pPerUsd: usd,
        staffId: req.staffClaims!.sub,
      });

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'finance.rates.update',
        targetType: 'platform_treasury',
        targetId: platformId,
        diff: {
          pPerGbp: Math.round(gbp * 10000) / 10000,
          pPerEur: Math.round(eur * 10000) / 10000,
          pPerUsd: Math.round(usd * 10000) / 10000,
        },
      });

      return sendOk(res, req, await getPlatformFinanceSnapshot(platformId));
    } catch (err) {
      return next(err);
    }
  }
);

// Analytics & Telemetry (Global super_admin + Per-Platform)
coreAdminRouter.get(
  '/v1/admin/analytics/global',
  requireStaffAuth(['super_admin']),
  async (req: RequestWithContext, res, next) => {
    try {
      const rawRange = req.query.range ?? req.query.days ?? '30d';
      return sendOk(res, req, await getGlobalAnalyticsSnapshot(rawRange));
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.get(
  '/v1/admin/:platformId/analytics',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const rawRange = req.query.range ?? req.query.days ?? '30d';
      const snapshot = await getPlatformAnalyticsSnapshot(platformId, rawRange);
      if (!snapshot) {
        return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      }
      return sendOk(res, req, snapshot);
    } catch (err) {
      return next(err);
    }
  }
);

// Audit Logs
coreAdminRouter.get(
  '/v1/admin/audit-logs',
  requireStaffAuth(['super_admin', 'platform_admin']),
  async (req: RequestWithContext, res, next) => {
    try {
      const platformFilter = typeof req.query.platformId === 'string' ? req.query.platformId : null;
      const rows = platformFilter
        ? await db.prepare(`SELECT * FROM audit_logs WHERE platform_id = ? ORDER BY created_at DESC LIMIT 100`).all(platformFilter)
        : await db.prepare(`SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 100`).all();
      return sendOk(res, req, rows);
    } catch (err) {
      return next(err);
    }
  }
);

// Challenge Arena Core Studio (Admin Configurator, Legal CMS, Live Rooms & Replay Queue)
function handleArenaError(res: any, req: RequestWithContext, err: unknown, fallbackCode: string, fallbackMsg: string) {
  if (err instanceof ArenaCoreError) {
    return sendError(res, req, err.status, err.code, err.message);
  }
  const msg = err instanceof Error ? err.message : fallbackMsg;
  return sendError(res, req, 400, fallbackCode, msg);
}

coreAdminRouter.get(
  '/v1/admin/:platformId/arena',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const platform = await db.prepare(`SELECT id FROM platforms WHERE id = ?`).get(platformId);
      if (!platform) return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      return sendOk(res, req, await getAdminArenaStudioSnapshot(platformId));
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.patch(
  '/v1/admin/:platformId/arena/governance',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res) => {
    const { platformId } = req.params;
    try {
      const platform = await db.prepare(`SELECT id FROM platforms WHERE id = ?`).get(platformId);
      if (!platform) return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');

      const {
        globalKillSwitchPaused,
        refundUnstartedLobbies,
        minInputIntervalMs,
        autoHoldAnomalies,
        autoSettleExpiredRooms,
        sweepIntervalSec,
        extraGraceBufferSec,
        expiredPlayingEntryPolicy,
        autoSettleAfterReplayReview,
      } = req.body ?? {};
      const staffId = req.staffClaims!.sub;

      let killResult = { cancelledRoomsCount: 0, refundedTotalP: 0 };
      if (globalKillSwitchPaused !== undefined) {
        const resKill = await setArenaGlobalKillSwitch({
          platformId,
          paused: Boolean(globalKillSwitchPaused),
          refundUnstartedLobbies: Boolean(refundUnstartedLobbies),
          staffId,
        });
        killResult = {
          cancelledRoomsCount: resKill.cancelledRoomsCount,
          refundedTotalP: resKill.refundedTotalP,
        };
      }

      if (
        minInputIntervalMs !== undefined ||
        autoHoldAnomalies !== undefined ||
        autoSettleExpiredRooms !== undefined ||
        sweepIntervalSec !== undefined ||
        extraGraceBufferSec !== undefined ||
        expiredPlayingEntryPolicy !== undefined ||
        autoSettleAfterReplayReview !== undefined
      ) {
        await saveArenaGovernance(
          platformId,
          {
            ...(minInputIntervalMs !== undefined ? { minInputIntervalMs: Number(minInputIntervalMs) } : {}),
            ...(autoHoldAnomalies !== undefined ? { autoHoldAnomalies: Boolean(autoHoldAnomalies) } : {}),
            ...(autoSettleExpiredRooms !== undefined ? { autoSettleExpiredRooms: Boolean(autoSettleExpiredRooms) } : {}),
            ...(sweepIntervalSec !== undefined ? { sweepIntervalSec: Number(sweepIntervalSec) } : {}),
            ...(extraGraceBufferSec !== undefined ? { extraGraceBufferSec: Number(extraGraceBufferSec) } : {}),
            ...(expiredPlayingEntryPolicy === 'forfeit' || expiredPlayingEntryPolicy === 'auto_submit_checkpoint'
              ? { expiredPlayingEntryPolicy }
              : {}),
            ...(autoSettleAfterReplayReview !== undefined
              ? { autoSettleAfterReplayReview: Boolean(autoSettleAfterReplayReview) }
              : {}),
          },
          staffId
        );
      }

      await writeAuditLog({
        actorType: 'staff',
        actorId: staffId,
        platformId,
        action: 'arena.governance.update',
        targetType: 'platform_configs',
        targetId: `${platformId}:arena_governance`,
        diff: {
          globalKillSwitchPaused,
          refundUnstartedLobbies: Boolean(refundUnstartedLobbies),
          minInputIntervalMs,
          autoHoldAnomalies,
          autoSettleExpiredRooms,
          sweepIntervalSec,
          extraGraceBufferSec,
          expiredPlayingEntryPolicy,
          autoSettleAfterReplayReview,
          ...killResult,
        },
      });

      return sendOk(res, req, {
        ...killResult,
        snapshot: await getAdminArenaStudioSnapshot(platformId),
      });
    } catch (err) {
      return handleArenaError(res, req, err, 'ARENA_GOVERNANCE_FAILED', 'Could not update Arena governance settings.');
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/arena/sweep-expired',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res) => {
    const { platformId } = req.params;
    try {
      const platform = await db.prepare(`SELECT id FROM platforms WHERE id = ?`).get(platformId);
      if (!platform) return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');

      const summary = await sweepExpiredArenaTournaments({
        platformId,
        staffId: req.staffClaims!.sub,
        ignoreAutoDisabled: true,
      });

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'arena.tournaments.sweep_expired',
        targetType: 'arena_tournament',
        targetId: platformId,
        diff: {
          checkedCount: summary.checkedCount,
          settledCount: summary.settledCount,
          refundedCount: summary.refundedCount,
          cancelledEmptyCount: summary.cancelledEmptyCount,
          heldCount: summary.heldCount,
          errorCount: summary.errorCount,
        },
      });

      return sendOk(res, req, {
        ...summary,
        snapshot: await getAdminArenaStudioSnapshot(platformId),
      });
    } catch (err) {
      return handleArenaError(res, req, err, 'ARENA_SWEEP_FAILED', 'Could not run Arena deadline sweep.');
    }
  }
);

coreAdminRouter.patch(
  '/v1/admin/:platformId/arena/games/:gameId',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res) => {
    const { platformId, gameId } = req.params;
    try {
      const updated = await updateArenaGame(platformId, gameId, req.body ?? {}, req.staffClaims!.sub);
      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'arena.game.update',
        targetType: 'arena_game',
        targetId: gameId,
        diff: req.body ?? {},
      });
      return sendOk(res, req, { game: updated, snapshot: await getAdminArenaStudioSnapshot(platformId) });
    } catch (err) {
      return handleArenaError(res, req, err, 'ARENA_GAME_UPDATE_FAILED', 'Could not update arena game.');
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/arena/modes',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res) => {
    const { platformId } = req.params;
    try {
      const mode = await upsertArenaMode(platformId, req.body ?? {}, req.staffClaims!.sub);
      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: req.body?.id ? 'arena.mode.update' : 'arena.mode.create',
        targetType: 'arena_mode',
        targetId: mode.id,
        diff: { title: mode.title, format: mode.format, minEntrants: mode.minEntrants, maxEntrants: mode.maxEntrants },
      });
      return sendOk(res, req, { mode, snapshot: await getAdminArenaStudioSnapshot(platformId) }, req.body?.id ? 200 : 201);
    } catch (err) {
      return handleArenaError(res, req, err, 'ARENA_MODE_SAVE_FAILED', 'Could not save competition mode.');
    }
  }
);

coreAdminRouter.delete(
  '/v1/admin/:platformId/arena/modes/:modeId',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res) => {
    const { platformId, modeId } = req.params;
    try {
      const result = await deleteArenaMode(platformId, modeId);
      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: result.archived ? 'arena.mode.archive' : 'arena.mode.delete',
        targetType: 'arena_mode',
        targetId: modeId,
        diff: { archived: result.archived },
      });
      return sendOk(res, req, { deleted: !result.archived, archived: result.archived, snapshot: await getAdminArenaStudioSnapshot(platformId) });
    } catch (err) {
      return handleArenaError(res, req, err, 'ARENA_MODE_DELETE_FAILED', 'Could not delete competition mode.');
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/arena/tiers',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res) => {
    const { platformId } = req.params;
    try {
      const tier = await upsertArenaTier(platformId, req.body ?? {}, req.staffClaims!.sub);
      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: req.body?.id ? 'arena.tier.update' : 'arena.tier.create',
        targetType: 'arena_entry_tier',
        targetId: tier.id,
        diff: {
          tierLabel: tier.tierLabel,
          entryFeeP: tier.entryFeeP,
          platformFeeBps: tier.platformFeeBps,
          allowArenaSubsidy: tier.allowArenaSubsidy,
          maxGuaranteedLiabilityP: tier.maxGuaranteedLiabilityP,
        },
      });
      return sendOk(res, req, { tier, snapshot: await getAdminArenaStudioSnapshot(platformId) }, req.body?.id ? 200 : 201);
    } catch (err) {
      return handleArenaError(res, req, err, 'ARENA_TIER_SAVE_FAILED', 'Could not save entry tier.');
    }
  }
);

coreAdminRouter.delete(
  '/v1/admin/:platformId/arena/tiers/:tierId',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res) => {
    const { platformId, tierId } = req.params;
    try {
      const result = await deleteArenaTier(platformId, tierId);
      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: result.archived ? 'arena.tier.archive' : 'arena.tier.delete',
        targetType: 'arena_entry_tier',
        targetId: tierId,
        diff: { archived: result.archived },
      });
      return sendOk(res, req, { deleted: !result.archived, archived: result.archived, snapshot: await getAdminArenaStudioSnapshot(platformId) });
    } catch (err) {
      return handleArenaError(res, req, err, 'ARENA_TIER_DELETE_FAILED', 'Could not delete entry tier.');
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/arena/tournaments',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res) => {
    const { platformId } = req.params;
    const { tierId, title } = req.body ?? {};
    if (typeof tierId !== 'string' || !tierId.trim()) {
      return sendError(res, req, 400, 'TIER_ID_REQUIRED', 'tierId is required to open a competition room.');
    }
    try {
      const tournament = await spawnArenaTournament({ platformId, tierId: tierId.trim(), title });
      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'arena.tournament.spawn',
        targetType: 'arena_tournament',
        targetId: tournament.id,
        diff: { title: tournament.title, tierId, maxEntrants: tournament.maxEntrants },
      });
      return sendOk(res, req, { tournament, snapshot: await getAdminArenaStudioSnapshot(platformId) }, 201);
    } catch (err) {
      return handleArenaError(res, req, err, 'ARENA_SPAWN_FAILED', 'Could not open competition room.');
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/arena/tournaments/:tournamentId/cancel-refund',
  requireStaffAuth(['super_admin', 'platform_admin'], 'platformId'),
  async (req: RequestWithContext, res) => {
    const { platformId, tournamentId } = req.params;
    const reason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim()
        : 'Staff Cancelled & 100% Refunded';
    try {
      const result = await cancelAndRefundArenaTournament({
        platformId,
        tournamentId,
        reason,
        staffId: req.staffClaims!.sub,
      });
      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'arena.tournament.cancel_refund',
        targetType: 'arena_tournament',
        targetId: tournamentId,
        diff: { reason, refundedCount: result.refundedCount, refundedTotalP: result.refundedTotalP },
      });
      return sendOk(res, req, { ...result, snapshot: await getAdminArenaStudioSnapshot(platformId) });
    } catch (err) {
      return handleArenaError(res, req, err, 'ARENA_CANCEL_FAILED', 'Could not cancel and refund room.');
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/arena/tournaments/:tournamentId/force-settle',
  requireStaffAuth(['super_admin', 'platform_admin'], 'platformId'),
  async (req: RequestWithContext, res) => {
    const { platformId, tournamentId } = req.params;
    const { payoutsOverride, note } = req.body ?? {};
    try {
      const result = await settleArenaTournamentCore({
        platformId,
        tournamentId,
        payoutsOverride: Array.isArray(payoutsOverride) ? payoutsOverride : undefined,
        staffId: req.staffClaims!.sub,
        note: typeof note === 'string' ? note.trim() : 'Staff Force Settlement',
      });
      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'arena.tournament.force_settle',
        targetType: 'arena_tournament',
        targetId: tournamentId,
        diff: { paidP: result.paidP, releasedP: result.releasedP, rakeP: result.rakeP, subsidyUsedP: result.subsidyUsedP },
      });
      return sendOk(res, req, { ...result, snapshot: await getAdminArenaStudioSnapshot(platformId) });
    } catch (err) {
      return handleArenaError(res, req, err, 'ARENA_SETTLE_FAILED', 'Could not settle competition room.');
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/arena/replays/:replayId/review',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer'], 'platformId'),
  async (req: RequestWithContext, res) => {
    const { platformId, replayId } = req.params;
    const { decision, note } = req.body ?? {};
    if (decision !== 'approve' && decision !== 'void') {
      return sendError(res, req, 400, 'INVALID_DECISION', 'Decision must be "approve" or "void".');
    }
    try {
      const replay = await reviewArenaReplay({
        platformId,
        replayId,
        decision,
        note: typeof note === 'string' ? note : '',
        staffId: req.staffClaims!.sub,
      });
      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: `arena.replay.${decision}`,
        targetType: 'arena_replay',
        targetId: replayId,
        diff: { entryId: replay.entryId, decision, note: note ?? '' },
      });
      return sendOk(res, req, { replay, snapshot: await getAdminArenaStudioSnapshot(platformId) });
    } catch (err) {
      return handleArenaError(res, req, err, 'ARENA_REPLAY_REVIEW_FAILED', 'Could not review replay.');
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/arena/legal-docs',
  requireStaffAuth(['super_admin', 'platform_admin'], 'platformId'),
  async (req: RequestWithContext, res) => {
    const { platformId } = req.params;
    try {
      const doc = await publishArenaLegalDoc(platformId, req.body ?? {}, req.staffClaims!.sub);
      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'arena.legal_doc.publish',
        targetType: 'arena_legal_doc',
        targetId: doc.id,
        diff: { docType: doc.docType, gameId: doc.gameId, version: doc.version, title: doc.title },
      });
      return sendOk(res, req, { doc, snapshot: await getAdminArenaStudioSnapshot(platformId) }, 201);
    } catch (err) {
      return handleArenaError(res, req, err, 'ARENA_LEGAL_PUBLISH_FAILED', 'Could not publish legal document.');
    }
  }
);

// 3P Surveys Studio (Global Defaults + Platform Overrides + Redacted Postback Event Log)
coreAdminRouter.get(
  '/v1/admin/3p-surveys/overview',
  requireStaffAuth(),
  async (req: RequestWithContext, res) => {
    const rawScope = typeof req.query.scope === 'string' && req.query.scope.trim() ? req.query.scope.trim() : 'global';
    const claims = req.staffClaims!;
    if (rawScope !== 'global' && claims.role !== 'super_admin' && !claims.assignedPlatforms.includes(rawScope)) {
      return sendError(res, req, 403, 'PLATFORM_ACCESS_DENIED', 'You do not have access to this platform.');
    }
    try {
      return sendOk(res, req, await getAdminThirdPartyOverview(rawScope));
    } catch (err) {
      if (err instanceof Error && err.message === 'PLATFORM_NOT_FOUND') {
        return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      }
      return sendError(res, req, 500, 'THIRD_PARTY_OVERVIEW_FAILED', 'Failed to load 3P Surveys overview.');
    }
  }
);

coreAdminRouter.put(
  '/v1/admin/3p-surveys/config',
  requireStaffAuth(['super_admin', 'platform_admin', 'maintainer']),
  async (req: RequestWithContext, res) => {
    const body = req.body ?? {};
    const scope = typeof body.scope === 'string' && body.scope.trim() ? body.scope.trim() : 'global';
    const claims = req.staffClaims!;

    if (scope === 'global' && claims.role !== 'super_admin') {
      return sendError(res, req, 403, 'SUPER_ADMIN_REQUIRED', 'Only super_admin can edit global 3P defaults.');
    }
    if (scope !== 'global' && claims.role !== 'super_admin' && !claims.assignedPlatforms.includes(scope)) {
      return sendError(res, req, 403, 'PLATFORM_ACCESS_DENIED', 'You do not have access to this platform.');
    }

    try {
      const updated = await updateThirdPartyConfig(
        {
          scope,
          masterGate: body.masterGate,
          masterXp: body.masterXp,
          providers: body.providers,
        },
        claims.sub
      );
      return sendOk(res, req, updated);
    } catch (err) {
      if (err instanceof Error && err.message === 'PLATFORM_NOT_FOUND') {
        return sendError(res, req, 404, 'PLATFORM_NOT_FOUND', 'Platform not found.');
      }
      return sendError(res, req, 500, 'THIRD_PARTY_SAVE_FAILED', 'Failed to save 3P Surveys configuration.');
    }
  }
);

coreAdminRouter.get(
  '/v1/admin/3p-surveys/postbacks',
  requireStaffAuth(),
  async (req: RequestWithContext, res, next) => {
    try {
      const claims = req.staffClaims!;
      const allowedPlatformIds = claims.role === 'super_admin' ? null : claims.assignedPlatforms;
      const platformId = typeof req.query.platformId === 'string' ? req.query.platformId.trim() : undefined;
      const provider = typeof req.query.provider === 'string' ? req.query.provider.trim() : undefined;
      const status = typeof req.query.status === 'string' ? req.query.status.trim() : undefined;
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : undefined;
      const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined;

      return sendOk(
        res,
        req,
        await listAdminPostbackEvents({
          allowedPlatformIds,
          platformId,
          provider,
          status,
          search,
          limit,
        })
      );
    } catch (err) {
      return next(err);
    }
  }
);

// Temporary Alpha Feedback Viewer & Export
coreAdminRouter.get(
  '/v1/admin/:platformId/alpha-feedback',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const data = await listAdminAlphaFeedback(platformId);
      return sendOk(res, req, data);
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.delete(
  '/v1/admin/:platformId/alpha-feedback/:submissionId',
  requireStaffAuth(['super_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId, submissionId } = req.params;
      const deleted = await deleteAdminAlphaFeedback(platformId, submissionId);
      if (!deleted) {
        return sendError(res, req, 404, 'SUBMISSION_NOT_FOUND', 'Alpha feedback submission not found.');
      }

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'alpha_feedback.delete',
        targetType: 'alpha_feedback_submission',
        targetId: submissionId,
      });

      return sendOk(res, req, { deleted: true, id: submissionId });
    } catch (err) {
      return next(err);
    }
  }
);

// Tiered Leaderboard Settlements (Admin Inspection & Manual Settle)
coreAdminRouter.get(
  '/v1/admin/:platformId/leaderboards/settlements',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const limit = Number(req.query.limit ?? 25);
      return sendOk(res, req, await listLeaderboardSettlements(platformId, limit));
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/leaderboards/settle',
  requireStaffAuth(['super_admin', 'platform_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const { period, windowStartIso, windowEndIso } = (req.body ?? {}) as {
        period?: 'daily' | 'weekly' | 'monthly';
        windowStartIso?: string;
        windowEndIso?: string;
      };
      if (period !== 'daily' && period !== 'weekly' && period !== 'monthly') {
        return sendError(res, req, 400, 'INVALID_PERIOD', 'Period must be daily, weekly, or monthly.');
      }
      const result = await settleClosedLeaderboardWindow({
        platformId,
        period,
        windowStartIso,
        windowEndIso,
        triggeredBy: req.staffClaims!.sub,
      });
      return sendOk(res, req, result);
    } catch (err) {
      if (err instanceof Error && err.message === 'WINDOW_NOT_CLOSED') {
        return sendError(res, req, 400, 'WINDOW_NOT_CLOSED', 'Cannot settle a leaderboard window before it closes.');
      }
      return next(err);
    }
  }
);

// Mystery / Chance Reward Drops (Admin Audit & Manual Grant)
coreAdminRouter.get(
  '/v1/admin/:platformId/drops/audit',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const limit = Number(req.query.limit ?? 50);
      return sendOk(res, req, await getAdminDropAuditSnapshot(platformId, limit));
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/drops/grant',
  requireStaffAuth(['super_admin', 'platform_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const { userIdentifier, quantity, note, tableKey } = (req.body ?? {}) as {
        userIdentifier?: string;
        quantity?: number;
        note?: string;
        tableKey?: string;
      };
      const rawTarget = typeof userIdentifier === 'string' ? userIdentifier.trim() : '';
      if (!rawTarget) {
        return sendError(res, req, 400, 'USER_REQUIRED', 'Enter a username, email, or user ID.');
      }

      const targetUser = (await db
        .prepare(`
          SELECT id, username FROM platform_users
          WHERE platform_id = ? AND (id = ? OR LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?))
          LIMIT 1
        `)
        .get(platformId, rawTarget, rawTarget, rawTarget)) as { id: string; username: string } | undefined;

      if (!targetUser) {
        return sendError(res, req, 404, 'USER_NOT_FOUND', `No user matched "${rawTarget}" on this platform.`);
      }

      const safeQty = Math.max(1, Math.min(10, Math.floor(Number(quantity ?? 1) || 1)));
      const batchId = crypto.randomUUID().slice(0, 8);
      const grantedIds: string[] = [];
      let blockedReason: string | null = null;

      for (let i = 0; i < safeQty; i += 1) {
        const result = await grantDropChest({
          platformId,
          userId: targetUser.id,
          sourceType: 'admin_grant',
          sourceRefId: `staff_${req.staffClaims!.sub}_${batchId}`,
          tableKey: typeof tableKey === 'string' && tableKey.trim() ? tableKey.trim().slice(0, 48) : 'default',
          idempotencyKey: `admin_drop_${batchId}_${targetUser.id}_${i + 1}`,
          grantedBy: req.staffClaims!.sub,
          note: typeof note === 'string' && note.trim() ? note.trim().slice(0, 200) : 'Staff Mystery Chest grant',
        });
        if (!result.granted) {
          blockedReason = result.reason ?? 'not_granted';
          break;
        }
        if (result.grantId) grantedIds.push(result.grantId);
      }

      if (grantedIds.length === 0) {
        return sendError(
          res,
          req,
          403,
          'DROP_GRANT_BLOCKED',
          blockedReason === 'drops_disabled'
            ? 'Mystery Drops are currently disabled in Social & Guardrails.'
            : 'This account is currently ineligible to receive Mystery Drops.'
        );
      }

      await writeAuditLog({
        actorType: 'staff',
        actorId: req.staffClaims!.sub,
        platformId,
        action: 'drops.manual_grant',
        targetType: 'platform_user',
        targetId: targetUser.id,
        diff: { username: targetUser.username, quantity: grantedIds.length, note: note ?? '' },
      });

      return sendOk(res, req, {
        userId: targetUser.id,
        username: targetUser.username,
        grantedCount: grantedIds.length,
        grantIds: grantedIds,
      });
    } catch (err) {
      return next(err);
    }
  }
);

// Community Surveys (Admin Moderation Queue)
coreAdminRouter.get(
  '/v1/admin/:platformId/community-surveys',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId } = req.params;
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const surveys = await listAdminCommunitySurveys(platformId, status);
      return sendOk(res, req, { surveys });
    } catch (err) {
      if (err instanceof CommunitySurveyError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return next(err);
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/community-surveys/:surveyId/moderate',
  requireStaffAuth(['super_admin', 'platform_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const { platformId, surveyId } = req.params;
      const survey = await moderateCommunitySurvey({
        platformId,
        staffId: req.staffClaims!.sub,
        surveyId,
        action: req.body?.action,
        note: req.body?.note,
      });
      return sendOk(res, req, { survey });
    } catch (err) {
      if (err instanceof CommunitySurveyError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return next(err);
    }
  }
);

// Community Survey Goals (Group Drops Admin Overview & Reset)
coreAdminRouter.get(
  '/v1/admin/:platformId/group-drops',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const overview = await getAdminGroupDropsOverview(req.params.platformId);
      return sendOk(res, req, overview);
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/group-drops/reset',
  requireStaffAuth(['super_admin', 'platform_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const result = await adminResetGroupDropCycle(req.params.platformId, req.staffClaims!.sub);
      const overview = await getAdminGroupDropsOverview(req.params.platformId);
      return sendOk(res, req, { ...result, overview });
    } catch (err) {
      return next(err);
    }
  }
);

// Friends Graph, Two-Way Referral Streaks, and Friend Vaults Admin Routes
coreAdminRouter.get(
  '/v1/admin/:platformId/friends/overview',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const pid = req.params.platformId;
      const [acceptedRow, pendingRow, blockedRow, vaultsRow, inviteRow, streakPaidRow, vaultPaidRow] = await Promise.all([
        db.prepare(`SELECT COUNT(*) AS cnt FROM friendships WHERE platform_id = ? AND status = 'accepted'`).get(pid),
        db.prepare(`SELECT COUNT(*) AS cnt FROM friendships WHERE platform_id = ? AND status = 'pending'`).get(pid),
        db.prepare(`SELECT COUNT(*) AS cnt FROM friendships WHERE platform_id = ? AND status = 'blocked'`).get(pid),
        db.prepare(`SELECT COUNT(*) AS cnt FROM friend_vaults WHERE platform_id = ? AND status = 'active'`).get(pid),
        db.prepare(`SELECT COUNT(*) AS cnt FROM friend_invite_codes WHERE platform_id = ? AND is_active = 1`).get(pid),
        db.prepare(`SELECT COUNT(*) AS cnt, COALESCE(SUM(awarded_low_p + awarded_high_p), 0) AS total_p FROM friend_streak_settlements WHERE platform_id = ? AND status = 'paid'`).get(pid),
        db.prepare(`SELECT COUNT(*) AS cnt, COALESCE(SUM(total_awarded_p), 0) AS total_p FROM friend_vault_settlements WHERE platform_id = ? AND status IN ('paid', 'partial_paid')`).get(pid),
      ]) as Array<any>;

      return sendOk(res, req, {
        acceptedFriendships: Number(acceptedRow?.cnt ?? 0),
        pendingRequests: Number(pendingRow?.cnt ?? 0),
        blockedPairs: Number(blockedRow?.cnt ?? 0),
        activeVaults: Number(vaultsRow?.cnt ?? 0),
        activeInviteLinks: Number(inviteRow?.cnt ?? 0),
        streakPayoutsCount: Number(streakPaidRow?.cnt ?? 0),
        streakTotalAwardedP: Number(streakPaidRow?.total_p ?? 0),
        vaultPayoutsCount: Number(vaultPaidRow?.cnt ?? 0),
        vaultTotalAwardedP: Number(vaultPaidRow?.total_p ?? 0),
      });
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.get(
  '/v1/admin/:platformId/friends/settlements',
  requireStaffAuth(undefined, 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const pid = req.params.platformId;
      const limit = Math.min(100, Math.max(10, Number(req.query.limit ?? 30) || 30));
      const [streaks, vaults] = await Promise.all([
        db.prepare(`
          SELECT s.*, ul.username AS low_username, uh.username AS high_username
          FROM friend_streak_settlements s
          LEFT JOIN platform_users ul ON ul.id = s.user_low_id
          LEFT JOIN platform_users uh ON uh.id = s.user_high_id
          WHERE s.platform_id = ?
          ORDER BY s.settled_at DESC
          LIMIT ?
        `).all(pid, limit),
        db.prepare(`
          SELECT s.*, v.name AS vault_name
          FROM friend_vault_settlements s
          LEFT JOIN friend_vaults v ON v.id = s.vault_id
          WHERE s.platform_id = ?
          ORDER BY s.settled_at DESC
          LIMIT ?
        `).all(pid, limit),
      ]) as [Array<any>, Array<any>];

      return sendOk(res, req, {
        streaks: streaks.map((s) => ({
          id: s.id,
          friendshipId: s.friendship_id,
          lowUsername: s.low_username ?? s.user_low_id,
          highUsername: s.high_username ?? s.user_high_id,
          windowStartIso: s.window_start_iso,
          windowEndIso: s.window_end_iso,
          status: s.status,
          lowSurveys: Number(s.low_surveys ?? 0),
          highSurveys: Number(s.high_surveys ?? 0),
          streakWeekNum: Number(s.streak_week_num ?? 0),
          awardedLowP: Number(s.awarded_low_p ?? 0),
          awardedHighP: Number(s.awarded_high_p ?? 0),
          awardedXp: Number(s.awarded_xp ?? 0),
          skipReason: s.skip_reason ?? null,
          settledBy: s.settled_by,
          settledAt: s.settled_at,
        })),
        vaults: vaults.map((v) => ({
          id: v.id,
          vaultId: v.vault_id,
          vaultName: v.vault_name ?? v.vault_id,
          windowStartIso: v.window_start_iso,
          windowEndIso: v.window_end_iso,
          status: v.status,
          targetSurveysPerMember: Number(v.target_surveys_per_member ?? 0),
          eligibleMembersCount: Number(v.eligible_members_count ?? 0),
          activeMembersCount: Number(v.active_members_count ?? 0),
          streakWeekNum: Number(v.streak_week_num ?? 0),
          totalAwardedP: Number(v.total_awarded_p ?? 0),
          totalAwardedXp: Number(v.total_awarded_xp ?? 0),
          skipReason: v.skip_reason ?? null,
          settledBy: v.settled_by,
          settledAt: v.settled_at,
        })),
      });
    } catch (err) {
      return next(err);
    }
  }
);

coreAdminRouter.post(
  '/v1/admin/:platformId/friends/settle',
  requireStaffAuth(['super_admin', 'platform_admin'], 'platformId'),
  async (req: RequestWithContext, res, next) => {
    try {
      const pid = req.params.platformId;
      const scope = req.body?.scope === 'streaks' || req.body?.scope === 'vaults' ? req.body.scope : 'both';
      const dryRun = Boolean(req.body?.dryRun);
      const streakResult =
        scope === 'streaks' || scope === 'both'
          ? await settleFriendStreaksForWindow({ platformId: pid, settledBy: 'admin', dryRun })
          : null;
      const vaultResult =
        scope === 'vaults' || scope === 'both'
          ? await settleFriendVaultsForWindow({ platformId: pid, settledBy: 'admin', dryRun })
          : null;
      return sendOk(res, req, { dryRun, scope, streaks: streakResult, vaults: vaultResult });
    } catch (err) {
      return next(err);
    }
  }
);


