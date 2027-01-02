import crypto from 'node:crypto';
import { Router, type NextFunction, type Response } from 'express';
import { db } from '../db.ts';
import { resolveConfigForUser } from '../configResolver.ts';
import { executeAtomicLedgerMutation } from '../ledger.ts';
import { recordPlatformFinanceEvent } from '../finance.ts';
import { getUserAnalyticsSnapshot } from '../analytics.ts';
import {
  buildMilestonePassForUser,
  computeLevelStateForXp,
  countClaimableLevelRewards,
  ensurePlatformLevelConfig,
  getPlatformLevelDefinitions,
  recordLevelRewardClaim,
  resolveRewardValue,
} from '../levels.ts';
import {
  extractClientTelemetry,
  hashPassword,
  maskDestination,
  sha256Hex,
  signJwt,
  verifyPassword,
} from '../security.ts';
import { recordUserCheckin } from '../perks.ts';
import {
  computeProfileCompleteness,
  defaultStructuredDemographics,
  parseDemographics,
  validateAndMergeDemographics,
} from '../profiling.ts';
import { checkReferralOverlap, recordSecurityEventAndEvaluateRisk } from '../fraud.ts';
import { getPublicActivityFeed } from '../activityFeed.ts';
import {
  activateBoostInventoryItem,
  DropError,
  getUserDropsSummary,
  grantDropChest,
  openDropGrant,
} from '../drops.ts';
import {
  checkInternalSurveyStep,
  getInternalSurveyDetailForUser,
  InternalSurveyError,
  listVisibleInternalSurveysForUser,
  submitInternalSurveyResponse,
} from '../internalSurveys.ts';
import {
  archiveOwnCommunitySurvey,
  CommunitySurveyError,
  createCommunitySurvey,
  flagCommunitySurvey,
  getCommunitySurveyDetail,
  listCommunitySurveysForUser,
  listMyHostedCommunitySurveys,
  submitCommunitySurvey,
} from '../communitySurveys.ts';
import {
  ArenaCoreError,
  checkpointArenaEntrySession,
  enterArenaTierOrOpenRoom,
  enterArenaTournamentCore,
  getTournamentLeaderboardWithMeta,
  getTournamentTermsForUser,
  getArenaHallOfFame,
  getUserArenaOverview,
  recordArenaLegalAcceptance,
  startArenaEntrySession,
  submitArenaEntrySession,
} from '../arena.ts';
import {
  rateLimitPlatform,
  requirePlatformClient,
  requirePlatformContext,
  requireTurnstileIfEnabled,
  requireUserAuth,
  sendError,
  sendOk,
  type RequestWithContext,
} from '../middleware/tenant.ts';
import {
  blockNewActionDuringMaintenance,
  buildMaintenanceDetails,
  computePlatformMaintenanceState,
  defaultMaintenanceMessage,
  enforceActiveMaintenance,
  extractOptionalUserId,
} from '../maintenance.ts';
import { checkTextAgainstBlocklist, validateUsernameFormat } from '../moderation.ts';
import {
  AlphaFeedbackError,
  getUserAlphaFeedbackStatus,
  submitAlphaFeedback,
} from '../alphaFeedback.ts';
import { getUserGroupDropsSummary } from '../groupDrops.ts';
import {
  createProfileReport,
  getPublicProfileByUsername,
  getUserBadgeCatalog,
  PublicProfileError,
  updateUserProfileSettings,
} from '../publicProfiles.ts';

export const platformCoreRouter = Router();

platformCoreRouter.use(
  '/v1',
  requirePlatformContext,
  requirePlatformClient,
  rateLimitPlatform('platform_rpm'),
  enforceActiveMaintenance
);

// Public platform status endpoint (works on Landing, Login modal, and logged-in shell)
platformCoreRouter.get('/v1/platform/status', async (req: RequestWithContext, res) => {
  const userId = extractOptionalUserId(req);
  const state = computePlatformMaintenanceState(req.platform, userId);
  return sendOk(res, req, {
    phase: state.phase,
    message: state.message,
    graceEndsAt: state.graceEndsAt,
    activeAt: state.activeAt,
    serverNow: state.serverNow,
    bypassed: state.bypassed,
  });
});

async function buildUserResponse(platformId: string, userRow: Record<string, unknown>, cpxAppId: number | null) {
  const userId = String(userRow.id);
  const level = Number(userRow.level ?? 1);
  const resolved = await resolveConfigForUser(platformId, userId, level);

  const referralStats = (await db
    .prepare(`SELECT COUNT(*) AS count FROM platform_users WHERE platform_id = ? AND referred_by = ?`)
    .get(platformId, userId)) as { count: number } | undefined;

  const commissionSum = (await db
    .prepare(`SELECT COALESCE(SUM(amount), 0) AS total FROM ledger_transactions WHERE platform_id = ? AND user_id = ? AND tx_type = 'referral_bonus'`)
    .get(platformId, userId)) as { total: number } | undefined;

  const demographics = parseDemographics(userRow.demographics);
  const profileCompletenessPct = Number(
    userRow.profile_completeness_pct ?? computeProfileCompleteness(demographics)
  );
  const xp = Number(userRow.xp ?? 0);
  const levelProgress = await computeLevelStateForXp(platformId, xp);
  const effectiveLevel = levelProgress.level;

  const platRow = (await db
    .prepare(`SELECT onboarding_enabled, onboarding_survey_id FROM platforms WHERE id = ?`)
    .get(platformId)) as { onboarding_enabled?: number; onboarding_survey_id?: string | null } | undefined;

  const onboardingSurveyRow =
    platRow?.onboarding_enabled && platRow?.onboarding_survey_id
      ? await db.prepare(`SELECT 1 FROM internal_surveys WHERE id = ? AND is_active = 1`).get(platRow.onboarding_survey_id)
      : undefined;
  const onboardingActive = Boolean(platRow?.onboarding_enabled && platRow?.onboarding_survey_id && onboardingSurveyRow);

  const onboardingCompleted = onboardingActive ? Boolean(userRow.onboarding_completed ?? 1) : true;
  const onboardingRequired = onboardingActive && !onboardingCompleted;
  const onboardingSurveyId = onboardingActive ? (platRow?.onboarding_survey_id ?? null) : null;
  const claimableLevelRewardsCount = onboardingRequired
    ? 0
    : await countClaimableLevelRewards(platformId, userId, effectiveLevel);

  const displaySettings = onboardingRequired
    ? {
        ...resolved.effective.displaySettings,
        'section.surveys': { type: 'display' as const },
        'section.arena': { type: 'hidden' as const },
        'section.social': { type: 'hidden' as const },
        'section.incentives': { type: 'hidden' as const },
        'section.account': { type: 'hidden' as const },
        'feature.chat': { type: 'hidden' as const },
        'feature.payouts': { type: 'hidden' as const },
        'feature.internal_surveys': { type: 'display' as const },
        'feature.3p_surveys': { type: 'hidden' as const },
        'feature.survey_boost': { type: 'hidden' as const },
      }
    : resolved.effective.displaySettings;

  return {
    id: userId,
    platformId,
    name: String(userRow.username),
    username: String(userRow.username),
    email: String(userRow.email),
    location: String(userRow.location ?? ''),
    balance: Number(userRow.balance),
    xp,
    level: effectiveLevel,
    levelProgress,
    claimableLevelRewardsCount,
    income: demographics.income || 'Prefer not to say',
    hobbies: demographics.hobbies,
    demographics,
    profileCompletenessPct,
    referralCode: String(userRow.referral_code),
    referrals: Number(referralStats?.count ?? 0),
    commissions: Number(commissionSum?.total ?? 0),
    displaySettings,
    boost: resolved.effective.boost,
    rates: resolved.effective.rates,
    cpxAppId,
    onboardingRequired,
    onboardingCompleted,
    onboardingSurveyId,
    activityFeedOptOut: Boolean(userRow.activity_feed_opt_out ?? 0),
    bio: userRow.bio ? String(userRow.bio) : null,
    publicProfileEnabled: Boolean(userRow.public_profile_enabled ?? 1),
    featuredBadgeKey: userRow.featured_badge_key ? String(userRow.featured_badge_key) : null,
  };
}

function requireRegistrationEnabled(req: RequestWithContext, res: Response, next: NextFunction) {
  if (req.platform && Number(req.platform.allow_registration ?? 1) === 0) {
    return sendError(
      res,
      req,
      403,
      'REGISTRATION_DISABLED',
      'New user registrations are currently closed on this platform.'
    );
  }
  return next();
}

function requireLoginEnabled(req: RequestWithContext, res: Response, next: NextFunction) {
  if (req.platform && Number(req.platform.allow_login ?? 1) === 0) {
    return sendError(
      res,
      req,
      403,
      'LOGIN_DISABLED',
      'User logins are temporarily paused on this platform.'
    );
  }
  return next();
}

// Tenant-isolated registration
platformCoreRouter.post(
  '/v1/auth/register',
  rateLimitPlatform('auth_register', 12),
  requireRegistrationEnabled,
  blockNewActionDuringMaintenance,
  requireTurnstileIfEnabled,
  async (req: RequestWithContext, res, next) => {
    try {
      const platformId = req.platformId!;
      const { email, password, username, referralCode, demographics: initialDemoInput } = req.body ?? {};

      if (
        typeof email !== 'string' ||
        !email.includes('@') ||
        typeof password !== 'string' ||
        password.length < 6
      ) {
        return sendError(
          res,
          req,
          400,
          'INVALID_INPUT',
          'Valid email and password (6+ chars) are required.'
        );
      }

      const usernameCheck = validateUsernameFormat(username);
      if ('code' in usernameCheck) {
        return sendError(res, req, 400, usernameCheck.code, usernameCheck.message);
      }

      const normalizedEmail = email.trim().toLowerCase();
      const cleanUsername = usernameCheck.username;
      const cleanDisplayName = cleanUsername;

      const moderationCheck = await checkTextAgainstBlocklist(cleanUsername);
      if (moderationCheck.blocked) {
        return sendError(
          res,
          req,
          400,
          'USERNAME_NOT_ALLOWED',
          'That username is not allowed. Please choose another.'
        );
      }

      const existingUsername = await db
        .prepare(`SELECT id FROM platform_users WHERE platform_id = ? AND LOWER(username) = LOWER(?)`)
        .get(platformId, cleanUsername);
      if (existingUsername) {
        return sendError(
          res,
          req,
          409,
          'ACCOUNT_EXISTS',
          'That username is already taken on this platform.'
        );
      }

      const telemetry = extractClientTelemetry(req);
      const baseDemo = defaultStructuredDemographics();
      if (telemetry.countryCode) {
        baseDemo.countryCode = telemetry.countryCode;
      }

      let finalDemo = baseDemo;
      if (initialDemoInput && typeof initialDemoInput === 'object') {
        const merged = validateAndMergeDemographics(baseDemo, initialDemoInput);
        if ('error' in merged) {
          return sendError(res, req, 400, merged.error.code, merged.error.message);
        }
        finalDemo = merged.data;
      }
      const completenessPct = computeProfileCompleteness(finalDemo);

      let referrerId: string | null = null;
      if (typeof referralCode === 'string' && referralCode.trim()) {
        const referrer = (await db
          .prepare(`SELECT id FROM platform_users WHERE platform_id = ? AND referral_code = ?`)
          .get(platformId, referralCode.trim().toUpperCase())) as { id: string } | undefined;
        if (referrer) {
          referrerId = referrer.id;
        }
      }

      const userId = crypto.randomUUID();
      const ownRefCode = `${cleanUsername.replace(/[^a-zA-Z0-9]/g, '').slice(0, 5).toUpperCase() || 'USR'}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const now = new Date().toISOString();

      const platOnboarding = (await db
        .prepare(`SELECT onboarding_enabled, onboarding_survey_id FROM platforms WHERE id = ?`)
        .get(platformId)) as { onboarding_enabled?: number; onboarding_survey_id?: string | null } | undefined;
      const onboardingSurveyActive =
        platOnboarding?.onboarding_enabled && platOnboarding?.onboarding_survey_id
          ? await db
              .prepare(`SELECT 1 FROM internal_surveys WHERE id = ? AND is_active = 1`)
              .get(platOnboarding.onboarding_survey_id)
          : undefined;
      const onboardingActive = Boolean(
        platOnboarding?.onboarding_enabled && platOnboarding?.onboarding_survey_id && onboardingSurveyActive
      );
      const initialOnboardingCompleted = onboardingActive ? 0 : 1;

      try {
        await db.prepare(`
          INSERT INTO platform_users (
            id, platform_id, email, username, password_hash, display_name,
            location, demographics, profile_completeness_pct, balance, xp, level,
            referral_code, referred_by, status, onboarding_completed, created_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 1, ?, ?, 'active', ?, ?)
        `).run(
          userId,
          platformId,
          normalizedEmail,
          cleanUsername,
          hashPassword(password),
          cleanDisplayName,
          finalDemo.countryCode || 'United Kingdom',
          JSON.stringify(finalDemo),
          completenessPct,
          ownRefCode,
          referrerId,
          initialOnboardingCompleted,
          now
        );
      } catch {
        return sendError(res, req, 409, 'ACCOUNT_EXISTS', 'An account with this email or username already exists on this platform.');
      }

      const refreshToken = crypto.randomBytes(32).toString('hex');
      const sessionId = crypto.randomUUID();
      const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 14).toISOString();
      await db.prepare(`
        INSERT INTO user_sessions (id, platform_id, user_id, refresh_token_hash, expires_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(sessionId, platformId, userId, sha256Hex(refreshToken), expiresAt, now);

      const secEval = await recordSecurityEventAndEvaluateRisk({
        req,
        platformId,
        userId,
        eventType: 'register',
        emailUsed: normalizedEmail,
        profileCountryCode: finalDemo.countryCode,
        metadata: { hasReferral: Boolean(referrerId) },
      });

      const referralOverlap = referrerId
        ? await checkReferralOverlap(platformId, userId, referrerId, secEval.telemetry)
        : null;

      const finalRiskStatus = referralOverlap?.refereeRiskStatus ?? secEval.riskProfile?.riskStatus;
      if (finalRiskStatus === 'blocked') {
        await db
          .prepare(`UPDATE user_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL`)
          .run(new Date().toISOString(), sessionId);
        return sendError(
          res,
          req,
          403,
          'ACCOUNT_RISK_BLOCKED',
          'Your account has been restricted for security review.'
        );
      }

      const accessToken = signJwt({ sub: userId, platformId, username: cleanUsername, type: 'user' });
      await recordUserCheckin(platformId, userId);

      const userRow = (await db
        .prepare(`SELECT * FROM platform_users WHERE id = ? AND platform_id = ?`)
        .get(userId, platformId)) as Record<string, unknown>;

      return sendOk(
        res,
        req,
        {
          accessToken,
          refreshToken,
          user: await buildUserResponse(platformId, userRow, req.platform?.cpx_app_id ?? null),
        },
        201
      );
    } catch (err) {
      return next(err);
    }
  }
);

// Tenant-isolated login
platformCoreRouter.post(
  '/v1/auth/login',
  rateLimitPlatform('auth_login', 25),
  requireLoginEnabled,
  requireTurnstileIfEnabled,
  async (req: RequestWithContext, res, next) => {
    try {
      const platformId = req.platformId!;
      const { email, password } = req.body ?? {};

      if (typeof email !== 'string' || typeof password !== 'string') {
        return sendError(res, req, 400, 'INVALID_INPUT', 'Email and password are required.');
      }

      const normalizedEmail = email.trim().toLowerCase();
      const userRow = (await db
        .prepare(`SELECT * FROM platform_users WHERE platform_id = ? AND email = ?`)
        .get(platformId, normalizedEmail)) as Record<string, unknown> | undefined;

      if (!userRow || !verifyPassword(password, String(userRow.password_hash))) {
        await recordSecurityEventAndEvaluateRisk({
          req,
          platformId,
          userId: userRow ? String(userRow.id) : null,
          eventType: 'login_failed',
          metadata: { email: normalizedEmail, accountInactive: userRow ? userRow.status !== 'active' : false },
        });
        return sendError(res, req, 401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
      }

      if (userRow.status !== 'active') {
        await recordSecurityEventAndEvaluateRisk({
          req,
          platformId,
          userId: String(userRow.id),
          eventType: 'login_failed',
          metadata: { email: normalizedEmail, accountInactive: true },
        });
        return sendError(res, req, 401, 'ACCOUNT_SUSPENDED', 'Account suspended.');
      }

      const userId = String(userRow.id);
      const existingRisk = (await db
        .prepare(`SELECT risk_status FROM user_risk_profiles WHERE platform_id = ? AND user_id = ?`)
        .get(platformId, userId)) as { risk_status: string } | undefined;

      if (existingRisk?.risk_status === 'blocked') {
        await recordSecurityEventAndEvaluateRisk({
          req,
          platformId,
          userId,
          eventType: 'login_failed',
          metadata: { email: normalizedEmail, riskBlocked: true },
        });
        return sendError(res, req, 401, 'ACCOUNT_RISK_BLOCKED', 'Account suspended.');
      }

      const maintState = computePlatformMaintenanceState(req.platform, userId);
      if (maintState.phase !== 'normal' && !maintState.bypassed) {
        return sendError(
          res,
          req,
          503,
          'PLATFORM_MAINTENANCE',
          maintState.message || defaultMaintenanceMessage(maintState.phase),
          buildMaintenanceDetails(maintState)
        );
      }

      const demo = parseDemographics(userRow.demographics);
      const secEval = await recordSecurityEventAndEvaluateRisk({
        req,
        platformId,
        userId,
        eventType: 'login_success',
        profileCountryCode: demo.countryCode,
      });

      if (secEval.riskProfile?.riskStatus === 'blocked') {
        return sendError(res, req, 401, 'ACCOUNT_RISK_BLOCKED', 'Account suspended.');
      }

      const refreshToken = crypto.randomBytes(32).toString('hex');
      const now = new Date().toISOString();
      const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 14).toISOString();

      await db.prepare(`
        INSERT INTO user_sessions (id, platform_id, user_id, refresh_token_hash, expires_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(crypto.randomUUID(), platformId, userId, sha256Hex(refreshToken), expiresAt, now);

      const accessToken = signJwt({
        sub: userId,
        platformId,
        username: String(userRow.username),
        type: 'user',
      });
      await recordUserCheckin(platformId, userId);

      return sendOk(res, req, {
        accessToken,
        refreshToken,
        user: await buildUserResponse(platformId, userRow, req.platform?.cpx_app_id ?? null),
      });
    } catch (err) {
      return next(err);
    }
  }
);

platformCoreRouter.post('/v1/auth/refresh', rateLimitPlatform('auth_refresh', 30), requireLoginEnabled, async (req: RequestWithContext, res, next) => {
  try {
    const platformId = req.platformId!;
    const { refreshToken } = req.body ?? {};
    if (typeof refreshToken !== 'string' || !refreshToken) {
      return sendError(res, req, 400, 'INVALID_INPUT', 'Refresh token is required.');
    }

    const session = (await db
      .prepare(`
        SELECT s.id, s.user_id, s.expires_at, s.revoked_at, u.username, u.status, r.risk_status
        FROM user_sessions s
        JOIN platform_users u ON u.id = s.user_id AND u.platform_id = s.platform_id
        LEFT JOIN user_risk_profiles r ON r.platform_id = u.platform_id AND r.user_id = u.id
        WHERE s.platform_id = ? AND s.refresh_token_hash = ?
      `)
      .get(platformId, sha256Hex(refreshToken))) as
      | {
          id: string;
          user_id: string;
          expires_at: string;
          revoked_at: string | null;
          username: string;
          status: string;
          risk_status: string | null;
        }
      | undefined;

    if (session && (session.status !== 'active' || session.risk_status === 'blocked')) {
      return sendError(res, req, 401, 'ACCOUNT_INACTIVE', 'Account is suspended or does not exist.');
    }

    if (!session || session.revoked_at || new Date(session.expires_at).getTime() <= Date.now()) {
      return sendError(res, req, 401, 'INVALID_REFRESH', 'Refresh token is invalid or expired.');
    }

    const nextRefresh = crypto.randomBytes(32).toString('hex');
    await db.prepare(`UPDATE user_sessions SET revoked_at = ? WHERE id = ?`).run(new Date().toISOString(), session.id);
    await db.prepare(`
      INSERT INTO user_sessions (id, platform_id, user_id, refresh_token_hash, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      crypto.randomUUID(),
      platformId,
      session.user_id,
      sha256Hex(nextRefresh),
      new Date(Date.now() + 1000 * 60 * 60 * 24 * 14).toISOString(),
      new Date().toISOString()
    );

    const accessToken = signJwt({
      sub: session.user_id,
      platformId,
      username: session.username,
      type: 'user',
    });

    return sendOk(res, req, { accessToken, refreshToken: nextRefresh });
  } catch (err) {
    return next(err);
  }
});

platformCoreRouter.post('/v1/auth/logout', requireUserAuth, async (req: RequestWithContext, res, next) => {
  try {
    const { refreshToken } = req.body ?? {};
    if (typeof refreshToken === 'string' && refreshToken) {
      await db.prepare(`UPDATE user_sessions SET revoked_at = ? WHERE platform_id = ? AND user_id = ? AND refresh_token_hash = ?`).run(
        new Date().toISOString(),
        req.platformId!,
        req.userClaims!.sub,
        sha256Hex(refreshToken)
      );
    }
    return sendOk(res, req, { loggedOut: true });
  } catch (err) {
    return next(err);
  }
});

// Profile & Resolved Config
platformCoreRouter.get('/v1/me', requireUserAuth, async (req: RequestWithContext, res, next) => {
  try {
    const platformId = req.platformId!;
    const userRow = (await db
      .prepare(`SELECT * FROM platform_users WHERE platform_id = ? AND id = ?`)
      .get(platformId, req.userClaims!.sub)) as Record<string, unknown> | undefined;

    if (!userRow) {
      return sendError(res, req, 404, 'USER_NOT_FOUND', 'User profile not found.');
    }

    await recordUserCheckin(platformId, req.userClaims!.sub);
    return sendOk(res, req, await buildUserResponse(platformId, userRow, req.platform?.cpx_app_id ?? null));
  } catch (err) {
    return next(err);
  }
});

platformCoreRouter.patch('/v1/me', requireUserAuth, rateLimitPlatform('profile_update', 30), async (req: RequestWithContext, res, next) => {
  try {
    const platformId = req.platformId!;
    const userId = req.userClaims!.sub;
    const { location, demographics, activityFeedOptOut } = req.body ?? {};

    const existing = (await db
      .prepare(`SELECT * FROM platform_users WHERE platform_id = ? AND id = ?`)
      .get(platformId, userId)) as Record<string, unknown> | undefined;

    if (!existing) {
      return sendError(res, req, 404, 'USER_NOT_FOUND', 'User not found.');
    }

    const hasOptOutUpdate = typeof activityFeedOptOut === 'boolean';
    const nextOptOut = hasOptOutUpdate ? (activityFeedOptOut ? 1 : 0) : Number(existing.activity_feed_opt_out ?? 0);
    const hasProfilePayload = typeof location === 'string' || (demographics !== undefined && demographics !== null);

    if (hasProfilePayload) {
      const merged = validateAndMergeDemographics(existing.demographics, demographics ?? {});
      if ('error' in merged) {
        return sendError(res, req, 400, merged.error.code, merged.error.message);
      }

      await db.prepare(`
        UPDATE platform_users
        SET location = ?, demographics = ?, profile_completeness_pct = ?, activity_feed_opt_out = ?
        WHERE platform_id = ? AND id = ?
      `).run(
        typeof location === 'string' ? location.trim() : String(existing.location ?? ''),
        JSON.stringify(merged.data),
        merged.completenessPct,
        nextOptOut,
        platformId,
        userId
      );

      await recordSecurityEventAndEvaluateRisk({
        req,
        platformId,
        userId,
        eventType: 'profile_update',
        profileCountryCode: merged.data.countryCode,
        metadata: { completenessPct: merged.completenessPct },
      });
    } else if (hasOptOutUpdate) {
      await db.prepare(`
        UPDATE platform_users
        SET activity_feed_opt_out = ?
        WHERE platform_id = ? AND id = ?
      `).run(nextOptOut, platformId, userId);
    }

    const updated = (await db
      .prepare(`SELECT * FROM platform_users WHERE platform_id = ? AND id = ?`)
      .get(platformId, userId)) as Record<string, unknown>;

    return sendOk(res, req, await buildUserResponse(platformId, updated, req.platform?.cpx_app_id ?? null));
  } catch (err) {
    return next(err);
  }
});

// Public / Live Wins Activity Feed (respects display gate, delay, eligibility, and opt-out)
platformCoreRouter.get('/v1/activity-feed', requireUserAuth, async (req: RequestWithContext, res, next) => {
  try {
    const platformId = req.platformId!;
    const userId = req.userClaims!.sub;
    const userRow = (await db
      .prepare(`SELECT level FROM platform_users WHERE platform_id = ? AND id = ?`)
      .get(platformId, userId)) as { level?: number } | undefined;

    const resolved = await resolveConfigForUser(platformId, userId, Number(userRow?.level ?? 1));
    const gate = resolved.effective.displaySettings['feature.activity_feed'];
    if (gate && (gate.type === 'hidden' || gate.type === 'disabled')) {
      return sendOk(res, req, {
        enabled: false,
        emptyStateMode: 'hide',
        handleDisplayMode: 'masked',
        delaySeconds: 0,
        maxItems: 0,
        items: [],
      });
    }

    const feed = await getPublicActivityFeed(platformId, userId);
    return sendOk(res, req, feed);
  } catch (err) {
    return next(err);
  }
});

// Ledger History
platformCoreRouter.get('/v1/ledger', requireUserAuth, async (req: RequestWithContext, res, next) => {
  try {
    const rows = (await db
      .prepare(`
        SELECT id, tx_type, amount, xp_delta, balance_after, reference_type, reference_id, metadata, created_at
        FROM ledger_transactions
        WHERE platform_id = ? AND user_id = ?
        ORDER BY created_at DESC LIMIT 50
      `)
      .all(req.platformId!, req.userClaims!.sub)) as Array<Record<string, unknown>>;

    return sendOk(
      res,
      req,
      rows.map((r) => {
        let metadata: Record<string, unknown> = {};
        try {
          metadata = JSON.parse(String(r.metadata ?? '{}')) as Record<string, unknown>;
        } catch {
          metadata = {};
        }
        return {
          id: String(r.id),
          tx_type: String(r.tx_type),
          amount: Number(r.amount ?? 0),
          xp_delta: Number(r.xp_delta ?? 0),
          balance_after: Number(r.balance_after ?? 0),
          reference_type: r.reference_type ? String(r.reference_type) : null,
          reference_id: r.reference_id ? String(r.reference_id) : null,
          metadata,
          created_at: String(r.created_at),
        };
      })
    );
  } catch (err) {
    return next(err);
  }
});

// Personal User Analytics
platformCoreRouter.get('/v1/analytics', requireUserAuth, async (req: RequestWithContext, res, next) => {
  try {
    const platformId = req.platformId!;
    const userId = req.userClaims!.sub;
    const rawRange = req.query.range ?? req.query.days ?? '30d';
    const snapshot = await getUserAnalyticsSnapshot(platformId, userId, rawRange);
    if (!snapshot) {
      return sendError(res, req, 404, 'USER_NOT_FOUND', 'User not found.');
    }
    return sendOk(res, req, snapshot);
  } catch (err) {
    return next(err);
  }
});

// Levels & Milestone Pass (Core Per-Platform Progression)
platformCoreRouter.get('/v1/levels', requireUserAuth, async (req: RequestWithContext, res, next) => {
  try {
    const platformId = req.platformId!;
    const userId = req.userClaims!.sub;

    const userRow = (await db
      .prepare(`SELECT id, xp, level FROM platform_users WHERE platform_id = ? AND id = ?`)
      .get(platformId, userId)) as { id: string; xp: number; level: number } | undefined;

    if (!userRow) {
      return sendError(res, req, 404, 'USER_NOT_FOUND', 'User not found.');
    }

    return sendOk(res, req, await buildMilestonePassForUser(platformId, userId, Number(userRow.xp ?? 0)));
  } catch (err) {
    return next(err);
  }
});

platformCoreRouter.post(
  '/v1/levels/:levelNumber/claim',
  requireUserAuth,
  rateLimitPlatform('level_claim', 20),
  async (req: RequestWithContext, res, next) => {
    try {
      const platformId = req.platformId!;
      const userId = req.userClaims!.sub;
      const targetLevel = Math.trunc(Number(req.params.levelNumber));
      const requestedRewardId =
        typeof req.body?.rewardId === 'string' && req.body.rewardId.trim() ? req.body.rewardId.trim() : null;

      if (!Number.isFinite(targetLevel) || targetLevel < 1) {
        return sendError(res, req, 400, 'INVALID_LEVEL', 'Level number must be a positive integer.');
      }

      const config = await ensurePlatformLevelConfig(platformId);
      if (!config.isEnabled) {
        return sendError(res, req, 403, 'LEVELS_DISABLED', 'Level progression is currently disabled on this platform.');
      }

      const userRow = (await db
        .prepare(`SELECT * FROM platform_users WHERE platform_id = ? AND id = ?`)
        .get(platformId, userId)) as Record<string, unknown> | undefined;

      if (!userRow) {
        return sendError(res, req, 404, 'USER_NOT_FOUND', 'User not found.');
      }

      const progress = await computeLevelStateForXp(platformId, Number(userRow.xp ?? 0), config);
      if (progress.level < targetLevel) {
        return sendError(
          res,
          req,
          403,
          'LEVEL_LOCKED',
          `Reach Level ${targetLevel} before claiming these Milestone Pass rewards.`
        );
      }

      const definitions = await getPlatformLevelDefinitions(platformId);
      const levelDef = definitions.find((d) => d.levelNumber === targetLevel);
      if (!levelDef) {
        return sendError(res, req, 404, 'LEVEL_NOT_FOUND', 'No Milestone Pass rewards configured for this level.');
      }

      const eligibleRewards = levelDef.rewards.filter(
        (r) => r.grantMode === 'manual_claim' && (!requestedRewardId || r.id === requestedRewardId)
      );

      if (eligibleRewards.length === 0) {
        return sendError(
          res,
          req,
          404,
          'NO_CLAIMABLE_REWARD',
          'No manual-claim reward found for this level.'
        );
      }

      let creditedReward = 0;
      let creditedExp = 0;
      const claimedRewards: Array<{ id: string; title: string; amount: number; exp: number }> = [];

      for (const rw of eligibleRewards) {
        const inserted = await recordLevelRewardClaim({
          platformId,
          userId,
          levelNumber: targetLevel,
          rewardId: rw.id,
          grantMode: 'manual_claim',
        });
        if (!inserted) continue;

        const resolvedVal = await resolveRewardValue(platformId, rw);
        if (rw.type === 'drop') {
          const chestCount = Math.max(1, Math.min(5, Math.floor(rw.amount || 1)));
          for (let c = 0; c < chestCount; c += 1) {
            await grantDropChest({
              platformId,
              userId,
              sourceType: 'level_reward',
              sourceRefId: `L${targetLevel}_${rw.id}`,
              tableKey: rw.dropTableKey || 'default',
              idempotencyKey: `lvl_drop_${platformId}_${userId}_L${targetLevel}_${rw.id}_${c + 1}`,
              note: `Level ${targetLevel} reward: ${resolvedVal.resolvedTitle}`,
            });
          }
          claimedRewards.push({
            id: rw.id,
            title: chestCount > 1 ? `${resolvedVal.resolvedTitle} (x${chestCount})` : resolvedVal.resolvedTitle,
            amount: 0,
            exp: 0,
          });
          continue;
        }
        if (rw.type === 'badge' && rw.badgeKey) {
          const { awardUserBadge } = await import('../publicProfiles.ts');
          const bRes = await awardUserBadge({
            platformId,
            userId,
            badgeKey: rw.badgeKey,
            sourceTypeFallback: 'level',
            metadata: { levelNumber: targetLevel, rewardId: rw.id },
          });
          claimedRewards.push({
            id: rw.id,
            title: bRes.title || resolvedVal.resolvedTitle,
            amount: 0,
            exp: 0,
          });
          continue;
        }
        if (resolvedVal.creditAmount > 0 || resolvedVal.creditXp > 0) {
          const lvlTx = await executeAtomicLedgerMutation({
            platformId,
            userId,
            txType: 'level_reward',
            amount: resolvedVal.creditAmount,
            xpDelta: resolvedVal.creditXp,
            referenceType: 'level_reward',
            referenceId: `L${targetLevel}_${rw.id}`,
            idempotencyKey: `lvl_reward_${userId}_L${targetLevel}_${rw.id}`,
            metadata: {
              level: targetLevel,
              rewardId: rw.id,
              title: resolvedVal.resolvedTitle,
              grantMode: 'manual_claim',
            },
          });
          if (!lvlTx.duplicate && resolvedVal.creditAmount > 0) {
            await recordPlatformFinanceEvent({
              platformId,
              entryType: 'level_reward_payout',
              category: 'level_reward',
              masterDeltaP: 0,
              userDeltaP: resolvedVal.creditAmount,
              poolDeltas: { perks: -resolvedVal.creditAmount, users: resolvedVal.creditAmount },
              userId,
              referenceType: 'level_reward',
              referenceId: `L${targetLevel}_${rw.id}`,
              note: `Manual milestone reward: Level ${targetLevel} (${resolvedVal.resolvedTitle}) — Perks -P${resolvedVal.creditAmount} → Users +P${resolvedVal.creditAmount}`,
              idempotencyKey: `fin_lvl_${userId}_L${targetLevel}_${rw.id}`,
              metadata: {
                level: targetLevel,
                rewardId: rw.id,
                title: resolvedVal.resolvedTitle,
                grantMode: 'manual_claim',
              },
            });
          }
        }
        creditedReward += resolvedVal.creditAmount;
        creditedExp += resolvedVal.creditXp;
        claimedRewards.push({
          id: rw.id,
          title: resolvedVal.resolvedTitle,
          amount: resolvedVal.creditAmount,
          exp: resolvedVal.creditXp,
        });
      }

      if (claimedRewards.length === 0) {
        return sendError(res, req, 409, 'ALREADY_CLAIMED', 'These level rewards have already been claimed.');
      }

      const updatedUserRow = (await db
        .prepare(`SELECT * FROM platform_users WHERE platform_id = ? AND id = ?`)
        .get(platformId, userId)) as Record<string, unknown>;

      const userResp = await buildUserResponse(platformId, updatedUserRow, req.platform?.cpx_app_id ?? null);
      const milestonePass = await buildMilestonePassForUser(platformId, userId, Number(updatedUserRow.xp ?? 0));

      return sendOk(res, req, {
        creditedReward,
        creditedExp,
        claimedRewards,
        balance: userResp.balance,
        xp: userResp.xp,
        level: userResp.level,
        user: userResp,
        milestonePass,
      });
    } catch (err) {
      return next(err);
    }
  }
);

// Mystery / Chance Reward Drops & User Inventory
async function assertDropsFeatureEnabled(platformId: string, userId: string): Promise<{ code: string; message: string } | null> {
  const userRow = (await db
    .prepare(`SELECT level FROM platform_users WHERE platform_id = ? AND id = ?`)
    .get(platformId, userId)) as { level?: number } | undefined;
  const resolved = await resolveConfigForUser(platformId, userId, Number(userRow?.level ?? 1));
  const gate = resolved.effective.displaySettings['feature.drops'];
  if (gate?.type === 'hidden' || gate?.type === 'disabled') {
    return {
      code: 'FEATURE_DISABLED',
      message: gate.unlockRequirement || 'Mystery Drops are currently unavailable for your account.',
    };
  }
  return null;
}

platformCoreRouter.get('/v1/drops', requireUserAuth, async (req: RequestWithContext, res, next) => {
  try {
    const platformId = req.platformId!;
    const userId = req.userClaims!.sub;
    const blocked = await assertDropsFeatureEnabled(platformId, userId);
    if (blocked) {
      return sendError(res, req, 403, blocked.code, blocked.message);
    }
    const summary = await getUserDropsSummary(platformId, userId);
    return sendOk(res, req, summary);
  } catch (err) {
    return next(err);
  }
});

platformCoreRouter.post(
  '/v1/drops/:grantId/open',
  requireUserAuth,
  rateLimitPlatform('drop_open', 20),
  async (req: RequestWithContext, res, next) => {
    try {
      const platformId = req.platformId!;
      const userId = req.userClaims!.sub;
      const blocked = await assertDropsFeatureEnabled(platformId, userId);
      if (blocked) {
        return sendError(res, req, 403, blocked.code, blocked.message);
      }
      const result = await openDropGrant({
        platformId,
        userId,
        grantId: req.params.grantId,
      });
      const updatedUserRow = (await db
        .prepare(`SELECT * FROM platform_users WHERE platform_id = ? AND id = ?`)
        .get(platformId, userId)) as Record<string, unknown> | undefined;
      const userResp = updatedUserRow
        ? await buildUserResponse(platformId, updatedUserRow, req.platform?.cpx_app_id ?? null)
        : null;
      const summary = await getUserDropsSummary(platformId, userId);
      return sendOk(res, req, { ...result, user: userResp, summary });
    } catch (err) {
      if (err instanceof DropError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return next(err);
    }
  }
);

platformCoreRouter.post(
  '/v1/drops/inventory/:itemId/activate-boost',
  requireUserAuth,
  rateLimitPlatform('drop_boost_activate', 15),
  async (req: RequestWithContext, res, next) => {
    try {
      const platformId = req.platformId!;
      const userId = req.userClaims!.sub;
      const blocked = await assertDropsFeatureEnabled(platformId, userId);
      if (blocked) {
        return sendError(res, req, 403, blocked.code, blocked.message);
      }
      const item = await activateBoostInventoryItem({
        platformId,
        userId,
        itemId: req.params.itemId,
      });
      const updatedUserRow = (await db
        .prepare(`SELECT * FROM platform_users WHERE platform_id = ? AND id = ?`)
        .get(platformId, userId)) as Record<string, unknown> | undefined;
      const userResp = updatedUserRow
        ? await buildUserResponse(platformId, updatedUserRow, req.platform?.cpx_app_id ?? null)
        : null;
      const summary = await getUserDropsSummary(platformId, userId);
      return sendOk(res, req, { item, user: userResp, summary });
    } catch (err) {
      if (err instanceof DropError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return next(err);
    }
  }
);

// Payouts (Shared Core Mechanics)
platformCoreRouter.get('/v1/payouts', requireUserAuth, async (req: RequestWithContext, res, next) => {
  try {
    const rows = await db
      .prepare(`
        SELECT id, method, destination_masked, amount, status, review_note, created_at, processed_at
        FROM payout_requests
        WHERE platform_id = ? AND user_id = ?
        ORDER BY created_at DESC LIMIT 30
      `)
      .all(req.platformId!, req.userClaims!.sub);

    return sendOk(res, req, rows);
  } catch (err) {
    return next(err);
  }
});

platformCoreRouter.post(
  '/v1/payouts',
  requireUserAuth,
  blockNewActionDuringMaintenance,
  rateLimitPlatform('payout_request', 10),
  requireTurnstileIfEnabled,
  async (req: RequestWithContext, res) => {
    const platformId = req.platformId!;
    const userId = req.userClaims!.sub;
    const { method, destination, amount } = req.body ?? {};

    if (!['paypal', 'bank', 'crypto'].includes(method) || typeof destination !== 'string' || destination.trim().length < 4) {
      return sendError(res, req, 400, 'INVALID_PAYOUT_INPUT', 'Valid payout method and destination are required.');
    }

    const parsedAmount = Math.trunc(Number(amount));
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      return sendError(res, req, 400, 'INVALID_AMOUNT', 'Withdrawal amount must be a positive integer.');
    }

    const user = (await db
      .prepare(`SELECT balance, level, demographics FROM platform_users WHERE platform_id = ? AND id = ?`)
      .get(platformId, userId)) as { balance: number; level: number; demographics: string } | undefined;

    if (!user) {
      return sendError(res, req, 404, 'USER_NOT_FOUND', 'User not found.');
    }

    const demo = parseDemographics(user.demographics);
    const secEval = await recordSecurityEventAndEvaluateRisk({
      req,
      platformId,
      userId,
      eventType: 'payout_request',
      profileCountryCode: demo.countryCode,
      metadata: { method, amount: parsedAmount },
    });

    if (secEval.riskProfile?.riskStatus === 'blocked') {
      return sendError(
        res,
        req,
        403,
        'PAYOUT_BLOCKED',
        'Withdrawals are currently restricted for this account pending compliance review.'
      );
    }

    const resolved = await resolveConfigForUser(platformId, userId, user.level);
    const payoutsGate = resolved.effective.displaySettings['feature.payouts'];
    if (payoutsGate?.type === 'hidden' || payoutsGate?.type === 'disabled') {
      return sendError(
        res,
        req,
        403,
        'PAYOUTS_UNAVAILABLE',
        payoutsGate.unlockRequirement || 'Withdrawals are currently unavailable for your account.'
      );
    }

    const minimum = resolved.effective.rates.payoutMinimums[method as 'paypal' | 'bank' | 'crypto'];

    if (parsedAmount < minimum) {
      return sendError(res, req, 400, 'BELOW_MINIMUM', `Minimum withdrawal for ${method} is P${minimum}.`, {
        minimum,
        requested: parsedAmount,
      });
    }

    if (Number(user.balance) < parsedAmount) {
      return sendError(res, req, 400, 'INSUFFICIENT_BALANCE', 'Available balance is insufficient for this withdrawal.', {
        available: Number(user.balance),
        requested: parsedAmount,
      });
    }

    const payoutId = crypto.randomUUID();
    const masked = maskDestination(method, destination);
    const now = new Date().toISOString();
    const holdNote = secEval.riskProfile?.payoutHold
      ? `Held for manual risk review (${secEval.riskProfile.flags.join(', ') || 'elevated risk'})`
      : '';

    let debitCommitted = false;
    try {
      const ledgerRes = await executeAtomicLedgerMutation({
        platformId,
        userId,
        txType: 'payout_hold',
        amount: -parsedAmount,
        referenceType: 'payout_request',
        referenceId: payoutId,
        idempotencyKey: `payout_${payoutId}`,
        metadata: { method, destinationMasked: masked, riskHold: Boolean(secEval.riskProfile?.payoutHold) },
      });
      debitCommitted = !ledgerRes.duplicate;

      try {
        await db.prepare(`
          INSERT INTO payout_requests (
            id, platform_id, user_id, method, destination_masked, destination_detail, amount, status, review_note, created_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
        `).run(payoutId, platformId, userId, method, masked, destination.trim(), parsedAmount, holdNote, now);
      } catch (insertErr) {
        if (debitCommitted) {
          await executeAtomicLedgerMutation({
            platformId,
            userId,
            txType: 'payout_refund',
            amount: parsedAmount,
            referenceType: 'payout_request',
            referenceId: payoutId,
            idempotencyKey: `payout_hold_rollback_${payoutId}`,
            metadata: { reason: 'payout_insert_failed', method },
          }).catch((rollbackErr) => {
            console.error('[payout] compensating refund failed:', rollbackErr);
          });
        }
        throw insertErr;
      }

      await recordPlatformFinanceEvent({
        platformId,
        entryType: 'payout_queued',
        category: 'payout',
        masterDeltaP: 0,
        userDeltaP: -parsedAmount,
        poolDeltas: { users: -parsedAmount, cashout: parsedAmount },
        userId,
        referenceType: 'payout_request',
        referenceId: payoutId,
        note: `Withdrawal queued (${method} ${masked}): Users -P${parsedAmount} → Cashout +P${parsedAmount}`,
        idempotencyKey: `fin_payout_q_${payoutId}`,
        metadata: { method, destinationMasked: masked, riskHold: Boolean(secEval.riskProfile?.payoutHold) },
      });

      return sendOk(
        res,
        req,
        {
          payout: {
            id: payoutId,
            method,
            destination_masked: masked,
            amount: parsedAmount,
            status: 'pending',
            review_note: holdNote,
            created_at: now,
          },
          balanceAfter: ledgerRes.balanceAfter,
        },
        201
      );
    } catch (err) {
      const code = err instanceof Error ? err.message : 'PAYOUT_FAILED';
      return sendError(res, req, 400, code, 'Could not submit withdrawal request.');
    }
  }
);

// Internal Survey Tools (Global, Platform, and User-targeted native surveys)
platformCoreRouter.get('/v1/internal-surveys', requireUserAuth, async (req: RequestWithContext, res, next) => {
  try {
    const platformId = req.platformId!;
    const userId = req.userClaims!.sub;

    const userRow = (await db
      .prepare(`SELECT level, onboarding_completed FROM platform_users WHERE platform_id = ? AND id = ?`)
      .get(platformId, userId)) as { level: number; onboarding_completed?: number } | undefined;
    const platRow = (await db
      .prepare(`SELECT onboarding_enabled, onboarding_survey_id FROM platforms WHERE id = ?`)
      .get(platformId)) as { onboarding_enabled?: number; onboarding_survey_id?: string | null } | undefined;
    const inOnboarding = Boolean(
      platRow?.onboarding_enabled &&
        platRow?.onboarding_survey_id &&
        (userRow?.onboarding_completed ?? 1) === 0
    );

    const resolved = await resolveConfigForUser(platformId, userId, userRow?.level ?? 1);
    if (!inOnboarding && resolved.effective.displaySettings['feature.internal_surveys']?.type === 'hidden') {
      return sendOk(res, req, []);
    }

    return sendOk(res, req, await listVisibleInternalSurveysForUser(platformId, userId));
  } catch (err) {
    return next(err);
  }
});

platformCoreRouter.get('/v1/internal-surveys/:surveyId', requireUserAuth, async (req: RequestWithContext, res, next) => {
  try {
    const platformId = req.platformId!;
    const userId = req.userClaims!.sub;
    const { surveyId } = req.params;

    const userRow = (await db
      .prepare(`SELECT level, onboarding_completed FROM platform_users WHERE platform_id = ? AND id = ?`)
      .get(platformId, userId)) as { level: number; onboarding_completed?: number } | undefined;
    const platRow = (await db
      .prepare(`SELECT onboarding_enabled, onboarding_survey_id FROM platforms WHERE id = ?`)
      .get(platformId)) as { onboarding_enabled?: number; onboarding_survey_id?: string | null } | undefined;
    const isOnboardingSurvey = Boolean(
      platRow?.onboarding_enabled &&
        platRow?.onboarding_survey_id === surveyId &&
        (userRow?.onboarding_completed ?? 1) === 0
    );

    const resolved = await resolveConfigForUser(platformId, userId, userRow?.level ?? 1);
    const gate = resolved.effective.displaySettings['feature.internal_surveys'];
    if (!isOnboardingSurvey && (gate?.type === 'hidden' || gate?.type === 'disabled')) {
      return sendError(
        res,
        req,
        422,
        'FEATURE_DISABLED',
        gate.unlockRequirement || 'Internal surveys are currently unavailable for your account.'
      );
    }

    try {
      const detail = await getInternalSurveyDetailForUser(platformId, userId, surveyId);
      return sendOk(res, req, detail);
    } catch (err) {
      if (err instanceof InternalSurveyError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return sendError(res, req, 500, 'INTERNAL_SURVEY_LOAD_FAILED', 'Unable to load internal survey.');
    }
  } catch (err) {
    return next(err);
  }
});

platformCoreRouter.post(
  '/v1/surveys/internal/:surveyId/check-step',
  requireUserAuth,
  rateLimitPlatform('internal_survey_step', 60),
  async (req: RequestWithContext, res) => {
    const platformId = req.platformId!;
    const userId = req.userClaims!.sub;
    const { surveyId } = req.params;
    const questionId = typeof req.body?.questionId === 'string' ? req.body.questionId.trim() : '';
    const answer = req.body?.answer;
    const answers = req.body?.answers;

    if (!questionId) {
      return sendError(res, req, 400, 'INVALID_QUESTION_ID', 'questionId is required.');
    }

    try {
      const result = await checkInternalSurveyStep({
        req,
        platformId,
        userId,
        surveyId,
        questionId,
        answer,
        answers: answers && typeof answers === 'object' && !Array.isArray(answers) ? answers : undefined,
      });
      return sendOk(res, req, result);
    } catch (err) {
      if (err instanceof InternalSurveyError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return sendError(res, req, 500, 'INTERNAL_SURVEY_STEP_FAILED', 'Unable to validate survey step.');
    }
  }
);

platformCoreRouter.post(
  '/v1/surveys/internal/:surveyId/submit',
  requireUserAuth,
  rateLimitPlatform('internal_survey_submit', 20),
  async (req: RequestWithContext, res) => {
    const platformId = req.platformId!;
    const userId = req.userClaims!.sub;
    const { surveyId } = req.params;
    const answers = req.body?.answers;

    if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
      return sendError(res, req, 400, 'INVALID_ANSWERS', 'Survey answers map is required.');
    }

    try {
      const result = await submitInternalSurveyResponse({
        req,
        platformId,
        userId,
        surveyId,
        answers: answers as Record<string, unknown>,
      });
      return sendOk(res, req, result);
    } catch (err) {
      if (err instanceof InternalSurveyError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return sendError(res, req, 500, 'INTERNAL_SURVEY_SUBMIT_FAILED', 'Unable to submit survey response.');
    }
  }
);

// Challenge Arena Core (Skill Competition Hub, Legal Consent, Significant Terms & Room Entry)
platformCoreRouter.get('/v1/arena/overview', requireUserAuth, async (req: RequestWithContext, res, next) => {
  try {
    const platformId = req.platformId!;
    const userId = req.userClaims!.sub;
    return sendOk(res, req, await getUserArenaOverview(platformId, userId));
  } catch (err) {
    return next(err);
  }
});

platformCoreRouter.get('/v1/arena/hall-of-fame', requireUserAuth, async (req: RequestWithContext, res, next) => {
  try {
    const platformId = req.platformId!;
    const userId = req.userClaims!.sub;
    return sendOk(res, req, await getArenaHallOfFame(platformId, userId));
  } catch (err) {
    return next(err);
  }
});

platformCoreRouter.post(
  '/v1/arena/legal-accept',
  requireUserAuth,
  rateLimitPlatform('arena_legal_accept', 20),
  async (req: RequestWithContext, res) => {
    const platformId = req.platformId!;
    const userId = req.userClaims!.sub;
    const docIds = Array.isArray(req.body?.docIds) ? req.body.docIds.map(String) : [];

    try {
      const result = await recordArenaLegalAcceptance({ req, platformId, userId, docIds });
      return sendOk(res, req, {
        ...result,
        overview: await getUserArenaOverview(platformId, userId),
      });
    } catch (err) {
      if (err instanceof ArenaCoreError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return sendError(res, req, 400, 'ARENA_LEGAL_ACCEPT_FAILED', 'Could not record legal document acceptance.');
    }
  }
);

platformCoreRouter.get(
  '/v1/arena/tournaments/:tournamentId/terms',
  requireUserAuth,
  async (req: RequestWithContext, res) => {
    const platformId = req.platformId!;
    const userId = req.userClaims!.sub;
    const { tournamentId } = req.params;

    try {
      return sendOk(res, req, await getTournamentTermsForUser({ platformId, tournamentId, userId }));
    } catch (err) {
      if (err instanceof ArenaCoreError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return sendError(res, req, 404, 'ARENA_TERMS_NOT_FOUND', 'Competition terms not found.');
    }
  }
);

platformCoreRouter.get(
  '/v1/arena/tiers/:tierId/terms',
  requireUserAuth,
  async (req: RequestWithContext, res) => {
    const platformId = req.platformId!;
    const userId = req.userClaims!.sub;
    const { tierId } = req.params;

    try {
      return sendOk(res, req, await getTournamentTermsForUser({ platformId, tierId, userId }));
    } catch (err) {
      if (err instanceof ArenaCoreError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return sendError(res, req, 404, 'ARENA_TERMS_NOT_FOUND', 'Competition tier terms not found.');
    }
  }
);

platformCoreRouter.post(
  '/v1/arena/tournaments/:tournamentId/enter',
  requireUserAuth,
  blockNewActionDuringMaintenance,
  rateLimitPlatform('arena_enter', 20),
  async (req: RequestWithContext, res) => {
    const platformId = req.platformId!;
    const userId = req.userClaims!.sub;
    const { tournamentId } = req.params;
    const { acceptedDocIds, idempotencyKey } = req.body ?? {};

    try {
      const result = await enterArenaTournamentCore({
        req,
        platformId,
        userId,
        tournamentId,
        acceptedDocIds: Array.isArray(acceptedDocIds) ? acceptedDocIds.map(String) : undefined,
        idempotencyKey: typeof idempotencyKey === 'string' ? idempotencyKey : undefined,
      });
      return sendOk(res, req, result, 201);
    } catch (err) {
      if (err instanceof ArenaCoreError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      const code = err instanceof Error ? err.message : 'ARENA_ENTRY_FAILED';
      return sendError(res, req, 400, code, 'Could not complete competition entry.');
    }
  }
);

platformCoreRouter.post(
  '/v1/arena/tiers/:tierId/enter',
  requireUserAuth,
  blockNewActionDuringMaintenance,
  rateLimitPlatform('arena_enter', 20),
  async (req: RequestWithContext, res) => {
    const platformId = req.platformId!;
    const userId = req.userClaims!.sub;
    const { tierId } = req.params;
    const { acceptedDocIds, idempotencyKey } = req.body ?? {};

    try {
      const result = await enterArenaTierOrOpenRoom({
        req,
        platformId,
        userId,
        tierId,
        acceptedDocIds: Array.isArray(acceptedDocIds) ? acceptedDocIds.map(String) : undefined,
        idempotencyKey: typeof idempotencyKey === 'string' ? idempotencyKey : undefined,
      });
      return sendOk(res, req, result, 201);
    } catch (err) {
      if (err instanceof ArenaCoreError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      const code = err instanceof Error ? err.message : 'ARENA_ENTRY_FAILED';
      return sendError(res, req, 400, code, 'Could not complete competition entry.');
    }
  }
);

platformCoreRouter.post(
  '/v1/arena/entries/:entryId/start',
  requireUserAuth,
  rateLimitPlatform('arena_session_start', 30),
  async (req: RequestWithContext, res) => {
    const platformId = req.platformId!;
    const userId = req.userClaims!.sub;
    const { entryId } = req.params;
    const clientEngineVersion =
      typeof req.body?.clientEngineVersion === 'string' ? req.body.clientEngineVersion : undefined;

    try {
      const session = await startArenaEntrySession({
        platformId,
        userId,
        entryId,
        clientEngineVersion,
      });
      return sendOk(res, req, session);
    } catch (err) {
      if (err instanceof ArenaCoreError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return sendError(res, req, 400, 'ARENA_SESSION_START_FAILED', 'Could not start competition session.');
    }
  }
);

platformCoreRouter.post(
  '/v1/arena/entries/:entryId/checkpoint',
  requireUserAuth,
  rateLimitPlatform('arena_session_checkpoint', 120),
  async (req: RequestWithContext, res) => {
    const platformId = req.platformId!;
    const userId = req.userClaims!.sub;
    const { entryId } = req.params;
    const moves = Array.isArray(req.body?.moves) ? req.body.moves : [];
    const clientEngineVersion =
      typeof req.body?.clientEngineVersion === 'string' ? req.body.clientEngineVersion : undefined;

    try {
      const result = await checkpointArenaEntrySession({
        platformId,
        userId,
        entryId,
        moves,
        clientEngineVersion,
      });
      return sendOk(res, req, result);
    } catch (err) {
      if (err instanceof ArenaCoreError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return sendError(res, req, 400, 'ARENA_CHECKPOINT_FAILED', 'Could not checkpoint competition session.');
    }
  }
);

platformCoreRouter.post(
  '/v1/arena/entries/:entryId/submit',
  requireUserAuth,
  rateLimitPlatform('arena_session_submit', 40),
  async (req: RequestWithContext, res) => {
    const platformId = req.platformId!;
    const userId = req.userClaims!.sub;
    const { entryId } = req.params;
    const moves = Array.isArray(req.body?.moves) ? req.body.moves : undefined;
    const clientReportedScore =
      typeof req.body?.clientReportedScore === 'number' ? req.body.clientReportedScore : undefined;
    const clientEngineVersion =
      typeof req.body?.clientEngineVersion === 'string' ? req.body.clientEngineVersion : undefined;
    const rawReason = String(req.body?.finishReason ?? 'completed');
    const finishReason =
      rawReason === 'leave_early' || rawReason === 'disconnect' || rawReason === 'timeout'
        ? rawReason
        : 'completed';

    try {
      const result = await submitArenaEntrySession({
        platformId,
        userId,
        entryId,
        moves,
        clientReportedScore,
        clientEngineVersion,
        finishReason,
      });
      return sendOk(res, req, result);
    } catch (err) {
      if (err instanceof ArenaCoreError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return sendError(res, req, 400, 'ARENA_SUBMIT_FAILED', 'Could not verify and submit competition run.');
    }
  }
);

platformCoreRouter.get(
  '/v1/arena/tournaments/:tournamentId/leaderboard',
  requireUserAuth,
  async (req: RequestWithContext, res) => {
    const platformId = req.platformId!;
    const userId = req.userClaims!.sub;
    const { tournamentId } = req.params;

    try {
      const { leaderboard, tournament } = await getTournamentLeaderboardWithMeta({
        platformId,
        tournamentId,
        currentUserId: userId,
      });
      return sendOk(res, req, { leaderboard, tournament });
    } catch (err) {
      if (err instanceof ArenaCoreError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return sendError(res, req, 404, 'LEADERBOARD_NOT_FOUND', 'Competition leaderboard not found.');
    }
  }
);

// Temporary Alpha Feedback (one-time per signed-in user)
platformCoreRouter.get('/v1/alpha-feedback', requireUserAuth, async (req: RequestWithContext, res, next) => {
  try {
    const status = await getUserAlphaFeedbackStatus(req.platformId!, req.userClaims!.sub);
    return sendOk(res, req, status);
  } catch (err) {
    return next(err);
  }
});

platformCoreRouter.post(
  '/v1/alpha-feedback',
  requireUserAuth,
  rateLimitPlatform('alpha_feedback_submit', 10),
  async (req: RequestWithContext, res, next) => {
    try {
      const answers =
        req.body?.answers && typeof req.body.answers === 'object' && !Array.isArray(req.body.answers)
          ? (req.body.answers as Record<string, unknown>)
          : {};
      const appVersion = typeof req.body?.appVersion === 'string' ? req.body.appVersion : '';
      const result = await submitAlphaFeedback({
        platformId: req.platformId!,
        userId: req.userClaims!.sub,
        answers,
        appVersion,
      });
      return sendOk(res, req, { submitted: true, ...result }, 201);
    } catch (err) {
      if (err instanceof AlphaFeedbackError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return next(err);
    }
  }
);

// Community Surveys (User-Created Internal Surveys)
platformCoreRouter.get(
  '/v1/community-surveys',
  requireUserAuth,
  async (req: RequestWithContext, res, next) => {
    try {
      const data = await listCommunitySurveysForUser(req.platformId!, req.userClaims!.sub);
      return sendOk(res, req, data);
    } catch (err) {
      if (err instanceof CommunitySurveyError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return next(err);
    }
  }
);

platformCoreRouter.get(
  '/v1/community-surveys/mine',
  requireUserAuth,
  async (req: RequestWithContext, res, next) => {
    try {
      const surveys = await listMyHostedCommunitySurveys(req.platformId!, req.userClaims!.sub);
      return sendOk(res, req, { surveys });
    } catch (err) {
      if (err instanceof CommunitySurveyError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return next(err);
    }
  }
);

platformCoreRouter.get(
  '/v1/community-surveys/:surveyId',
  requireUserAuth,
  async (req: RequestWithContext, res, next) => {
    try {
      const survey = await getCommunitySurveyDetail(req.platformId!, req.userClaims!.sub, req.params.surveyId);
      return sendOk(res, req, { survey });
    } catch (err) {
      if (err instanceof CommunitySurveyError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return next(err);
    }
  }
);

platformCoreRouter.post(
  '/v1/community-surveys',
  requireUserAuth,
  rateLimitPlatform('community_survey_create', 20),
  async (req: RequestWithContext, res, next) => {
    try {
      const result = await createCommunitySurvey({
        platformId: req.platformId!,
        userId: req.userClaims!.sub,
        title: req.body?.title,
        description: req.body?.description,
        isBoosted: req.body?.isBoosted,
        quota: req.body?.quota,
        questions: req.body?.questions,
      });
      const updatedUserRow = (await db
        .prepare(`SELECT * FROM platform_users WHERE id = ? AND platform_id = ?`)
        .get(req.userClaims!.sub, req.platformId!)) as Record<string, unknown> | undefined;
      const user = updatedUserRow ? await buildUserResponse(req.platformId!, updatedUserRow, req.platform?.cpx_app_id ?? null) : null;
      return sendOk(res, req, { ...result, user }, 201);
    } catch (err) {
      if (err instanceof CommunitySurveyError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return next(err);
    }
  }
);

platformCoreRouter.post(
  '/v1/community-surveys/:surveyId/submit',
  requireUserAuth,
  rateLimitPlatform('community_survey_submit', 30),
  async (req: RequestWithContext, res, next) => {
    try {
      const answers =
        req.body?.answers && typeof req.body.answers === 'object' && !Array.isArray(req.body.answers)
          ? (req.body.answers as Record<string, unknown>)
          : {};
      const result = await submitCommunitySurvey({
        platformId: req.platformId!,
        userId: req.userClaims!.sub,
        surveyId: req.params.surveyId,
        answers,
      });
      const updatedUserRow = (await db
        .prepare(`SELECT * FROM platform_users WHERE id = ? AND platform_id = ?`)
        .get(req.userClaims!.sub, req.platformId!)) as Record<string, unknown> | undefined;
      const user = updatedUserRow ? await buildUserResponse(req.platformId!, updatedUserRow, req.platform?.cpx_app_id ?? null) : null;
      return sendOk(res, req, { ...result, user });
    } catch (err) {
      if (err instanceof CommunitySurveyError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return next(err);
    }
  }
);

platformCoreRouter.post(
  '/v1/community-surveys/:surveyId/flag',
  requireUserAuth,
  rateLimitPlatform('community_survey_flag', 20),
  async (req: RequestWithContext, res, next) => {
    try {
      const result = await flagCommunitySurvey({
        platformId: req.platformId!,
        userId: req.userClaims!.sub,
        surveyId: req.params.surveyId,
        reason: req.body?.reason,
        details: req.body?.details,
      });
      return sendOk(res, req, result);
    } catch (err) {
      if (err instanceof CommunitySurveyError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return next(err);
    }
  }
);

platformCoreRouter.delete(
  '/v1/community-surveys/:surveyId',
  requireUserAuth,
  async (req: RequestWithContext, res, next) => {
    try {
      const result = await archiveOwnCommunitySurvey(req.platformId!, req.userClaims!.sub, req.params.surveyId);
      return sendOk(res, req, result);
    } catch (err) {
      if (err instanceof CommunitySurveyError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return next(err);
    }
  }
);

// Community Survey Goals (Group Drops)
platformCoreRouter.get(
  '/v1/group-drops',
  requireUserAuth,
  async (req: RequestWithContext, res, next) => {
    try {
      const userRow = (await db
        .prepare(`SELECT level FROM platform_users WHERE platform_id = ? AND id = ? LIMIT 1`)
        .get(req.platformId!, req.userClaims!.sub)) as { level?: number } | undefined;
      const resolved = await resolveConfigForUser(req.platformId!, req.userClaims!.sub, Number(userRow?.level ?? 1));
      const gate = resolved.effective.displaySettings['feature.group_drops'];
      if (gate && gate.type !== 'display') {
        return sendError(
          res,
          req,
          403,
          'FEATURE_DISABLED',
          gate.unlockRequirement || 'Group Drops are currently disabled.'
        );
      }
      const summary = await getUserGroupDropsSummary(req.platformId!, req.userClaims!.sub);
      return sendOk(res, req, summary);
    } catch (err) {
      return next(err);
    }
  }
);

// Public Profiles & Core Badges
platformCoreRouter.get(
  '/v1/profiles/:username',
  requireUserAuth,
  rateLimitPlatform('public_profile_view', 60),
  async (req: RequestWithContext, res, next) => {
    try {
      const profile = await getPublicProfileByUsername(
        req.platformId!,
        req.params.username,
        req.userClaims!.sub
      );
      if (!profile) {
        return sendError(
          res,
          req,
          404,
          'PROFILE_NOT_FOUND',
          "We couldn't find a public profile for that username — it may be set to private or unavailable."
        );
      }
      return sendOk(res, req, { profile });
    } catch (err) {
      if (err instanceof PublicProfileError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return next(err);
    }
  }
);

platformCoreRouter.post(
  '/v1/profiles/:username/report',
  requireUserAuth,
  rateLimitPlatform('public_profile_report', 10),
  async (req: RequestWithContext, res, next) => {
    try {
      const result = await createProfileReport({
        platformId: req.platformId!,
        targetUsername: req.params.username,
        reporterUserId: req.userClaims!.sub,
        reason: req.body?.reason,
        details: req.body?.details,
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

platformCoreRouter.get(
  '/v1/me/badges',
  requireUserAuth,
  async (req: RequestWithContext, res, next) => {
    try {
      const data = await getUserBadgeCatalog(req.platformId!, req.userClaims!.sub);
      return sendOk(res, req, data);
    } catch (err) {
      if (err instanceof PublicProfileError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return next(err);
    }
  }
);

platformCoreRouter.patch(
  '/v1/me/profile-settings',
  requireUserAuth,
  rateLimitPlatform('profile_settings_update', 20),
  async (req: RequestWithContext, res, next) => {
    try {
      const settings = await updateUserProfileSettings(req.platformId!, req.userClaims!.sub, {
        publicProfileEnabled: req.body?.publicProfileEnabled,
        bio: req.body?.bio,
        featuredBadgeKey: req.body?.featuredBadgeKey,
      });
      const updatedUserRow = (await db
        .prepare(`SELECT * FROM platform_users WHERE id = ? AND platform_id = ?`)
        .get(req.userClaims!.sub, req.platformId!)) as Record<string, unknown> | undefined;
      const user = updatedUserRow
        ? await buildUserResponse(req.platformId!, updatedUserRow, req.platform?.cpx_app_id ?? null)
        : null;
      return sendOk(res, req, { ...settings, user });
    } catch (err) {
      if (err instanceof PublicProfileError) {
        return sendError(res, req, err.status, err.code, err.message);
      }
      return next(err);
    }
  }
);
