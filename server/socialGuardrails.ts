import { db } from './db.ts';
import { getAdminPlatformConfigSnapshot } from './configResolver.ts';
import type {
  FraudReviewStatus,
  RiskStatus,
  SocialCadenceConfig,
  SocialEconomyConfig,
  SocialPoolFloorsConfig,
} from './types.ts';

const POOL_COLUMN_MAP: Record<keyof SocialPoolFloorsConfig, string> = {
  perks: 'perks_pool_p',
  booster: 'booster_pool_p',
  referrals: 'referrals_pool_p',
  reserve: 'reserve_pool_p',
};

const SOCIAL_BONUS_TX_TYPES = [
  'social_bonus',
  'leaderboard_prize',
  'drop_reward',
  'friend_streak_bonus',
  'friend_vault_bonus',
  'group_drop_bonus',
] as const;

export interface ZonedDateParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
  second: number; // 0-59
  weekday: number; // 0=Sun .. 6=Sat
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function getZonedParts(date: Date, timeZone: string): ZonedDateParts {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hour12: false,
  });
  const parts = fmt.formatToParts(date);
  const byType = new Map(parts.map((p) => [p.type, p.value]));
  const rawHour = Number(byType.get('hour') ?? '0');
  return {
    year: Number(byType.get('year') ?? date.getUTCFullYear()),
    month: Number(byType.get('month') ?? date.getUTCMonth() + 1),
    day: Number(byType.get('day') ?? date.getUTCDate()),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: Number(byType.get('minute') ?? '0'),
    second: Number(byType.get('second') ?? '0'),
    weekday: WEEKDAY_MAP[byType.get('weekday') ?? ''] ?? date.getUTCDay(),
  };
}

/**
 * Converts a wall-clock local date/time in an IANA timezone to the exact UTC Date instant.
 * Iterates twice to handle DST transitions cleanly (e.g. Europe/London GMT <-> BST).
 */
export function zonedLocalToUtcDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string
): Date {
  const targetUtcMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let guessMs = targetUtcMs;
  for (let i = 0; i < 2; i++) {
    const parts = getZonedParts(new Date(guessMs), timeZone);
    const asUtcMs = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, 0, 0);
    const offsetMs = asUtcMs - guessMs;
    guessMs = targetUtcMs - offsetMs;
  }
  return new Date(guessMs);
}

function addLocalDays(year: number, month: number, day: number, deltaDays: number) {
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays, 12, 0, 0));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

function addLocalMonths(year: number, month: number, day: number, deltaMonths: number) {
  const d = new Date(Date.UTC(year, month - 1 + deltaMonths, day, 12, 0, 0));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

export interface TimeWindowBounds {
  kind: 'daily' | 'weekly' | 'monthly' | 'friend_streak' | 'friend_vault';
  timezone: string;
  startIso: string;
  endIso: string;
  nextResetIso: string;
}

export function getCurrentWindowBounds(
  kind: 'daily' | 'weekly' | 'monthly' | 'friend_streak' | 'friend_vault',
  cadences: SocialCadenceConfig,
  now: Date = new Date()
): TimeWindowBounds {
  const tz = cadences.timezone || 'Europe/London';
  const local = getZonedParts(now, tz);
  const nowMs = now.getTime();

  if (kind === 'daily') {
    let startDate = zonedLocalToUtcDate(
      local.year,
      local.month,
      local.day,
      cadences.dailyResetHour,
      cadences.dailyResetMinute,
      tz
    );
    let endLocal = addLocalDays(local.year, local.month, local.day, 1);
    if (nowMs < startDate.getTime()) {
      const prevLocal = addLocalDays(local.year, local.month, local.day, -1);
      startDate = zonedLocalToUtcDate(
        prevLocal.year,
        prevLocal.month,
        prevLocal.day,
        cadences.dailyResetHour,
        cadences.dailyResetMinute,
        tz
      );
      endLocal = { year: local.year, month: local.month, day: local.day };
    }
    const endDate = zonedLocalToUtcDate(
      endLocal.year,
      endLocal.month,
      endLocal.day,
      cadences.dailyResetHour,
      cadences.dailyResetMinute,
      tz
    );
    return {
      kind,
      timezone: tz,
      startIso: startDate.toISOString(),
      endIso: endDate.toISOString(),
      nextResetIso: endDate.toISOString(),
    };
  }

  if (kind === 'monthly') {
    const resetDay = Math.max(1, Math.min(28, cadences.monthlyResetDayOfMonth));
    let startDate = zonedLocalToUtcDate(
      local.year,
      local.month,
      resetDay,
      cadences.monthlyResetHour,
      cadences.monthlyResetMinute,
      tz
    );
    let endLocal = addLocalMonths(local.year, local.month, resetDay, 1);
    if (nowMs < startDate.getTime()) {
      const prevLocal = addLocalMonths(local.year, local.month, resetDay, -1);
      startDate = zonedLocalToUtcDate(
        prevLocal.year,
        prevLocal.month,
        prevLocal.day,
        cadences.monthlyResetHour,
        cadences.monthlyResetMinute,
        tz
      );
      endLocal = { year: local.year, month: local.month, day: resetDay };
    }
    const endDate = zonedLocalToUtcDate(
      endLocal.year,
      endLocal.month,
      endLocal.day,
      cadences.monthlyResetHour,
      cadences.monthlyResetMinute,
      tz
    );
    return {
      kind,
      timezone: tz,
      startIso: startDate.toISOString(),
      endIso: endDate.toISOString(),
      nextResetIso: endDate.toISOString(),
    };
  }

  // Weekly / Friend Streak / Friend Vault — all configurable day-of-week + hour + minute
  const resetDow =
    kind === 'friend_streak'
      ? cadences.friendStreakSettlementDayOfWeek
      : kind === 'friend_vault'
        ? cadences.friendVaultSettlementDayOfWeek
        : cadences.weeklyResetDayOfWeek;
  const resetHour =
    kind === 'friend_streak'
      ? cadences.friendStreakSettlementHour
      : kind === 'friend_vault'
        ? cadences.friendVaultSettlementHour
        : cadences.weeklyResetHour;
  const resetMin =
    kind === 'friend_streak'
      ? cadences.friendStreakSettlementMinute
      : kind === 'friend_vault'
        ? cadences.friendVaultSettlementMinute
        : cadences.weeklyResetMinute;

  let daysSince = (local.weekday - resetDow + 7) % 7;
  let startLocal = addLocalDays(local.year, local.month, local.day, -daysSince);
  let startDate = zonedLocalToUtcDate(startLocal.year, startLocal.month, startLocal.day, resetHour, resetMin, tz);
  if (nowMs < startDate.getTime()) {
    startLocal = addLocalDays(startLocal.year, startLocal.month, startLocal.day, -7);
    startDate = zonedLocalToUtcDate(startLocal.year, startLocal.month, startLocal.day, resetHour, resetMin, tz);
  }
  const endLocal = addLocalDays(startLocal.year, startLocal.month, startLocal.day, 7);
  const endDate = zonedLocalToUtcDate(endLocal.year, endLocal.month, endLocal.day, resetHour, resetMin, tz);

  return {
    kind,
    timezone: tz,
    startIso: startDate.toISOString(),
    endIso: endDate.toISOString(),
    nextResetIso: endDate.toISOString(),
  };
}

export async function getEffectiveSocialConfig(platformId: string): Promise<SocialEconomyConfig> {
  const snapshot = await getAdminPlatformConfigSnapshot(platformId);
  return snapshot.effectivePlatform.social;
}

export interface SocialRewardEligibilityResult {
  eligible: boolean;
  reasons: string[];
  userStatus: string;
  riskStatus: RiskStatus;
  reviewStatus: FraudReviewStatus;
  payoutHold: boolean;
}

export async function evaluateSocialRewardEligibility(
  platformId: string,
  userId: string,
  configOverride?: SocialEconomyConfig
): Promise<SocialRewardEligibilityResult> {
  const config = configOverride ?? (await getEffectiveSocialConfig(platformId));
  const row = (await db
    .prepare(`
      SELECT
        u.status AS user_status,
        COALESCE(r.risk_status, 'clear') AS risk_status,
        COALESCE(r.payout_hold, 0) AS payout_hold,
        COALESCE(fc.review_status, 'none') AS review_status
      FROM platform_users u
      LEFT JOIN user_risk_profiles r ON r.platform_id = u.platform_id AND r.user_id = u.id
      LEFT JOIN fraud_cases fc ON fc.platform_id = u.platform_id AND fc.user_id = u.id
      WHERE u.platform_id = ? AND u.id = ?
      LIMIT 1
    `)
    .get(platformId, userId)) as
    | {
        user_status: string;
        risk_status: RiskStatus;
        payout_hold: number;
        review_status: FraudReviewStatus;
      }
    | undefined;

  if (!row) {
    return {
      eligible: false,
      reasons: ['user_not_found'],
      userStatus: 'missing',
      riskStatus: 'clear',
      reviewStatus: 'none',
      payoutHold: false,
    };
  }

  const reasons: string[] = [];
  const elig = config.eligibility;

  if (row.user_status !== 'active') {
    reasons.push(`user_status_${row.user_status}`);
  }
  if (elig.disqualifyBlocked && (row.risk_status === 'blocked' || row.review_status === 'confirmed_blocked')) {
    reasons.push('risk_blocked');
  }
  if (elig.disqualifyPendingReview && row.review_status === 'pending_review') {
    reasons.push('pending_review');
  }
  if (elig.disqualifyWatchlist && row.risk_status === 'watchlist') {
    reasons.push('risk_watchlist');
  }
  if (elig.disqualifyApprovedHold && (row.review_status === 'approved_hold' || Boolean(row.payout_hold))) {
    reasons.push('approved_hold');
  }

  return {
    eligible: reasons.length === 0,
    reasons,
    userStatus: row.user_status,
    riskStatus: row.risk_status,
    reviewStatus: row.review_status,
    payoutHold: Boolean(row.payout_hold),
  };
}

export function computeAdditiveBoostWithCeiling(params: {
  basePct: number;
  extraPcts: number[];
  maxTotalBoostPct: number;
}): {
  rawTotalPct: number;
  effectivePct: number;
  clampedByPct: number;
  wasClamped: boolean;
} {
  const safeBase = Math.max(0, Number.isFinite(params.basePct) ? params.basePct : 0);
  const safeExtras = params.extraPcts.reduce(
    (sum, v) => sum + Math.max(0, Number.isFinite(v) ? v : 0),
    0
  );
  const rawTotalPct = safeBase + safeExtras;
  const maxPct = Math.max(0, Number.isFinite(params.maxTotalBoostPct) ? params.maxTotalBoostPct : 0);
  const effectivePct = Math.min(rawTotalPct, maxPct);
  return {
    rawTotalPct,
    effectivePct,
    clampedByPct: Math.max(0, rawTotalPct - effectivePct),
    wasClamped: rawTotalPct > maxPct,
  };
}

export function clampReferralPctWithCeiling(params: {
  basePct: number;
  bonusPcts?: number[];
  maxReferralBonusPct: number;
}): {
  rawPct: number;
  effectivePct: number;
  wasClamped: boolean;
} {
  const extras = (params.bonusPcts ?? []).reduce(
    (sum, v) => sum + Math.max(0, Number.isFinite(v) ? v : 0),
    0
  );
  const rawPct = Math.max(0, Number.isFinite(params.basePct) ? params.basePct : 0) + extras;
  const maxPct = Math.max(0, Math.min(100, Number.isFinite(params.maxReferralBonusPct) ? params.maxReferralBonusPct : 100));
  const effectivePct = Math.min(rawPct, maxPct);
  return {
    rawPct,
    effectivePct,
    wasClamped: rawPct > maxPct,
  };
}

export async function computeCappedSocialBonusP(params: {
  platformId: string;
  userId: string;
  requestedBonusP: number;
  poolKey?: keyof SocialPoolFloorsConfig;
  pairWeeklyUsedP?: number;
  configOverride?: SocialEconomyConfig;
  now?: Date;
}): Promise<{
  allowedBonusP: number;
  requestedBonusP: number;
  cappedReasons: string[];
  dailyUsedP: number;
  weeklyUsedP: number;
  poolAvailableAboveFloorP: number | null;
}> {
  const requested = Math.max(0, Math.floor(params.requestedBonusP));
  const config = params.configOverride ?? (await getEffectiveSocialConfig(params.platformId));
  const now = params.now ?? new Date();
  const dailyWindow = getCurrentWindowBounds('daily', config.cadences, now);
  const weeklyWindow = getCurrentWindowBounds('weekly', config.cadences, now);

  const placeholders = SOCIAL_BONUS_TX_TYPES.map(() => '?').join(', ');
  const dailyRow = (await db
    .prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total
      FROM ledger_transactions
      WHERE platform_id = ? AND user_id = ? AND tx_type IN (${placeholders})
        AND amount > 0 AND created_at >= ? AND created_at < ?
    `)
    .get(params.platformId, params.userId, ...SOCIAL_BONUS_TX_TYPES, dailyWindow.startIso, dailyWindow.endIso)) as
    | { total: number }
    | undefined;

  const weeklyRow = (await db
    .prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total
      FROM ledger_transactions
      WHERE platform_id = ? AND user_id = ? AND tx_type IN (${placeholders})
        AND amount > 0 AND created_at >= ? AND created_at < ?
    `)
    .get(params.platformId, params.userId, ...SOCIAL_BONUS_TX_TYPES, weeklyWindow.startIso, weeklyWindow.endIso)) as
    | { total: number }
    | undefined;

  const dailyUsedP = Math.max(0, Number(dailyRow?.total ?? 0));
  const weeklyUsedP = Math.max(0, Number(weeklyRow?.total ?? 0));

  let allowed = requested;
  const cappedReasons: string[] = [];

  const dailyRemaining = Math.max(0, config.ceilings.maxDailyUserSocialBonusP - dailyUsedP);
  if (allowed > dailyRemaining) {
    allowed = dailyRemaining;
    cappedReasons.push('user_daily_cap');
  }

  const weeklyRemaining = Math.max(0, config.ceilings.maxWeeklyUserSocialBonusP - weeklyUsedP);
  if (allowed > weeklyRemaining) {
    allowed = weeklyRemaining;
    cappedReasons.push('user_weekly_cap');
  }

  if (typeof params.pairWeeklyUsedP === 'number') {
    const pairRemaining = Math.max(0, config.ceilings.maxWeeklyPairBonusP - Math.max(0, params.pairWeeklyUsedP));
    if (allowed > pairRemaining) {
      allowed = pairRemaining;
      cappedReasons.push('pair_weekly_cap');
    }
  }

  let poolAvailableAboveFloorP: number | null = null;
  if (params.poolKey) {
    const col = POOL_COLUMN_MAP[params.poolKey];
    const treasury = (await db
      .prepare(`SELECT ${col} AS pool_p FROM platform_treasury WHERE platform_id = ? LIMIT 1`)
      .get(params.platformId)) as { pool_p: number } | undefined;
    const balance = Number(treasury?.pool_p ?? 0);
    const floor = config.ceilings.minPoolFloorsP[params.poolKey];
    poolAvailableAboveFloorP = Math.max(0, balance - floor);
    if (allowed > poolAvailableAboveFloorP) {
      allowed = poolAvailableAboveFloorP;
      cappedReasons.push(`pool_floor_${params.poolKey}`);
    }
  }

  return {
    allowedBonusP: allowed,
    requestedBonusP: requested,
    cappedReasons,
    dailyUsedP,
    weeklyUsedP,
    poolAvailableAboveFloorP,
  };
}

export interface NetCleanUserMetrics {
  userId: string;
  username: string;
  grossEarningsP: number;
  reversalsTotalP: number;
  netEarningsP: number;
  grossSurveysCompleted: number;
  reversalsCount: number;
  netSurveysCompleted: number;
  negativeScoreExplanation: string | null;
  visibleOnPublicLeaderboard: boolean;
}

export async function getNetCleanWindowMetrics(params: {
  platformId: string;
  startIso: string;
  endIso: string;
  userId?: string;
  configOverride?: SocialEconomyConfig;
}): Promise<NetCleanUserMetrics[]> {
  const config = params.configOverride ?? (await getEffectiveSocialConfig(params.platformId));
  const clean = config.cleanSurveys;

  const allowedTxTypes = ['survey_credit'];
  if (!clean.excludeAdminAdjust) allowedTxTypes.push('admin_adjust');
  if (clean.includeReferralBonusInLeaderboard) allowedTxTypes.push('referral_bonus');
  if (clean.includeLevelRewardsInLeaderboard) allowedTxTypes.push('level_reward');
  if (clean.includePerkCreditsInLeaderboard) allowedTxTypes.push('perk_credit');

  const txPlaceholders = allowedTxTypes.map(() => '?').join(', ');
  const userFilter = params.userId ? 'AND u.id = ?' : '';
  const sqlArgs: unknown[] = [
    ...allowedTxTypes,
    params.platformId,
    params.startIso,
    params.endIso,
    params.platformId,
  ];
  if (params.userId) sqlArgs.push(params.userId);

  const excludeScreenoutSql = clean.excludeScreenouts
    ? `AND COALESCE(reference_type, '') NOT LIKE '%screenout%'`
    : '';
  const excludeCommunitySql =
    clean.excludeCommunitySurveys || config.communitySurveys.excludeFromLeaderboards
      ? `AND COALESCE(reference_type, '') != 'community_survey'`
      : '';
  const reversalSql =
    clean.subtractReversals && clean.deductReversalsInCurrentWindow
      ? `COALESCE(SUM(CASE WHEN tx_type = 'survey_reversal' THEN ABS(amount) ELSE 0 END), 0)`
      : `0`;
  const reversalCountSql =
    clean.subtractReversals && clean.deductReversalsInCurrentWindow
      ? `COALESCE(SUM(CASE WHEN tx_type = 'survey_reversal' THEN 1 ELSE 0 END), 0)`
      : `0`;

  const rows = (await db
    .prepare(`
      WITH window_ledger AS (
        SELECT
          user_id,
          COALESCE(SUM(
            CASE
              WHEN tx_type IN (${txPlaceholders}) AND amount > 0
                ${excludeScreenoutSql}
                ${excludeCommunitySql}
              THEN amount
              ELSE 0
            END
          ), 0) AS gross_earnings_p,
          ${reversalSql} AS reversals_total_p,
          COALESCE(SUM(
            CASE
              WHEN tx_type = 'survey_credit'
                AND amount > 0
                AND reference_type IN ('internal_survey', 'internal_survey_tool', 'cpx_postback')
              THEN 1
              ELSE 0
            END
          ), 0) AS gross_surveys_completed,
          ${reversalCountSql} AS reversals_count
        FROM ledger_transactions
        WHERE platform_id = ?
          AND created_at >= ?
          AND created_at < ?
        GROUP BY user_id
      )
      SELECT
        u.id AS user_id,
        u.username,
        COALESCE(wl.gross_earnings_p, 0) AS gross_earnings_p,
        COALESCE(wl.reversals_total_p, 0) AS reversals_total_p,
        COALESCE(wl.gross_surveys_completed, 0) AS gross_surveys_completed,
        COALESCE(wl.reversals_count, 0) AS reversals_count
      FROM platform_users u
      LEFT JOIN window_ledger wl ON wl.user_id = u.id
      WHERE u.platform_id = ?
        ${userFilter}
    `)
    .all(...sqlArgs)) as Array<{
    user_id: string;
    username: string;
    gross_earnings_p: number;
    reversals_total_p: number;
    gross_surveys_completed: number;
    reversals_count: number;
  }>;

  return rows.map((r) => {
    const grossEarningsP = Number(r.gross_earnings_p ?? 0);
    const reversalsTotalP = Number(r.reversals_total_p ?? 0);
    const grossSurveysCompleted = Number(r.gross_surveys_completed ?? 0);
    const reversalsCount = Number(r.reversals_count ?? 0);

    const rawNetEarnings = grossEarningsP - reversalsTotalP;
    const rawNetSurveys = grossSurveysCompleted - reversalsCount;
    const netEarningsP = clean.allowNegativeWindowScore ? rawNetEarnings : Math.max(0, rawNetEarnings);
    const netSurveysCompleted = clean.allowNegativeWindowScore ? rawNetSurveys : Math.max(0, rawNetSurveys);

    let negativeScoreExplanation: string | null = null;
    if (reversalsCount > 0 && (netEarningsP < 0 || netSurveysCompleted < 0)) {
      negativeScoreExplanation = `Adjusted by ${reversalsCount} survey reversal${reversalsCount === 1 ? '' : 's'} (-P${reversalsTotalP}) applied in the current period.`;
    }

    const isNegative = netEarningsP < 0 || netSurveysCompleted < 0;
    const visibleOnPublicLeaderboard = isNegative
      ? !clean.hideNegativeFromPublicLeaderboard
      : netEarningsP > 0 || netSurveysCompleted > 0;

    return {
      userId: r.user_id,
      username: r.username,
      grossEarningsP,
      reversalsTotalP,
      netEarningsP,
      grossSurveysCompleted,
      reversalsCount,
      netSurveysCompleted,
      negativeScoreExplanation,
      visibleOnPublicLeaderboard,
    };
  });
}

export function isCleanSurveyCompletion(params: {
  outcome: string;
  scope?: string | null;
  isCommunity?: boolean;
  isReversed?: boolean;
  durationSeconds?: number | null;
  config: SocialEconomyConfig;
}): boolean {
  const clean = params.config.cleanSurveys;
  if (params.isReversed) return false;
  if (clean.excludeCommunitySurveys && params.isCommunity === true) return false;
  if (clean.excludeScreenouts && params.outcome === 'screened_out') return false;
  if (clean.excludeFailedQuality && params.outcome === 'failed_quality') return false;
  if (params.outcome !== 'completed' && clean.excludeScreenouts && clean.excludeFailedQuality) return false;
  if (
    clean.minCleanSurveySeconds > 0 &&
    typeof params.durationSeconds === 'number' &&
    params.durationSeconds < clean.minCleanSurveySeconds
  ) {
    return false;
  }
  return true;
}

export interface CommunitySurveyXpEvaluation {
  baseXp: number;
  awardXp: number;
  capped: boolean;
  silent: boolean;
  allowSubmit: boolean;
  reasonCodes: string[];
  stats: {
    dailyXpUsed: number;
    weeklyXpUsed: number;
    dailyRewardedCount: number;
    hostDailyRewardedCount: number;
    hostTotalRewardedCount: number;
  };
}

export async function evaluateCommunitySurveyXpCap(params: {
  platformId: string;
  userId: string;
  hostUserId?: string | null;
  isPaidOrBoosted: boolean;
  configOverride?: SocialEconomyConfig;
  now?: Date;
}): Promise<CommunitySurveyXpEvaluation> {
  const config = params.configOverride ?? (await getEffectiveSocialConfig(params.platformId));
  const comm = config.communitySurveys;
  const baseXp = params.isPaidOrBoosted ? comm.paidBoostedXp : comm.freeXp;
  const now = params.now ?? new Date();
  const dailyWindow = getCurrentWindowBounds('daily', config.cadences, now);
  const weeklyWindow = getCurrentWindowBounds('weekly', config.cadences, now);

  if (params.hostUserId && params.hostUserId === params.userId) {
    return {
      baseXp,
      awardXp: 0,
      capped: true,
      silent: false,
      allowSubmit: false,
      reasonCodes: ['self_survey_blocked'],
      stats: {
        dailyXpUsed: 0,
        weeklyXpUsed: 0,
        dailyRewardedCount: 0,
        hostDailyRewardedCount: 0,
        hostTotalRewardedCount: 0,
      },
    };
  }

  const dailyRow = (await db
    .prepare(`
      SELECT
        COALESCE(SUM(c.xp_credited), 0) AS xp_sum,
        COALESCE(SUM(CASE WHEN c.xp_credited > 0 THEN 1 ELSE 0 END), 0) AS rewarded_count,
        MAX(c.created_at) AS last_at
      FROM internal_survey_completions c
      INNER JOIN internal_surveys s ON s.id = c.survey_id
      WHERE c.platform_id = ?
        AND c.user_id = ?
        AND COALESCE(s.is_community, 0) = 1
        AND c.created_at >= ?
        AND c.created_at < ?
    `)
    .get(params.platformId, params.userId, dailyWindow.startIso, dailyWindow.endIso)) as
    | { xp_sum: number; rewarded_count: number; last_at: string | null }
    | undefined;

  const weeklyRow = (await db
    .prepare(`
      SELECT COALESCE(SUM(c.xp_credited), 0) AS xp_sum
      FROM internal_survey_completions c
      INNER JOIN internal_surveys s ON s.id = c.survey_id
      WHERE c.platform_id = ?
        AND c.user_id = ?
        AND COALESCE(s.is_community, 0) = 1
        AND c.created_at >= ?
        AND c.created_at < ?
    `)
    .get(params.platformId, params.userId, weeklyWindow.startIso, weeklyWindow.endIso)) as
    | { xp_sum: number }
    | undefined;

  let hostDailyRewardedCount = 0;
  let hostTotalRewardedCount = 0;
  if (params.hostUserId) {
    const hostDaily = (await db
      .prepare(`
        SELECT COALESCE(COUNT(*), 0) AS cnt
        FROM internal_survey_completions c
        INNER JOIN internal_surveys s ON s.id = c.survey_id
        WHERE c.platform_id = ?
          AND c.user_id = ?
          AND COALESCE(s.is_community, 0) = 1
          AND s.created_by = ?
          AND c.xp_credited > 0
          AND c.created_at >= ?
          AND c.created_at < ?
      `)
      .get(params.platformId, params.userId, params.hostUserId, dailyWindow.startIso, dailyWindow.endIso)) as
      | { cnt: number }
      | undefined;

    const hostTotal = (await db
      .prepare(`
        SELECT COALESCE(COUNT(*), 0) AS cnt
        FROM internal_survey_completions c
        INNER JOIN internal_surveys s ON s.id = c.survey_id
        WHERE c.platform_id = ?
          AND c.user_id = ?
          AND COALESCE(s.is_community, 0) = 1
          AND s.created_by = ?
          AND c.xp_credited > 0
      `)
      .get(params.platformId, params.userId, params.hostUserId)) as { cnt: number } | undefined;

    hostDailyRewardedCount = Number(hostDaily?.cnt ?? 0);
    hostTotalRewardedCount = Number(hostTotal?.cnt ?? 0);
  }

  const dailyXpUsed = Number(dailyRow?.xp_sum ?? 0);
  const weeklyXpUsed = Number(weeklyRow?.xp_sum ?? 0);
  const dailyRewardedCount = Number(dailyRow?.rewarded_count ?? 0);
  const lastAtMs = dailyRow?.last_at ? new Date(dailyRow.last_at).getTime() : null;

  const reasonCodes: string[] = [];

  if (comm.cooldownMinutes > 0 && lastAtMs && now.getTime() - lastAtMs < comm.cooldownMinutes * 60_000) {
    reasonCodes.push('cooldown_active');
  }
  if (dailyRewardedCount >= comm.dailyCompletionXpCap) {
    reasonCodes.push('daily_completion_cap');
  }
  if (dailyXpUsed >= comm.dailyXpCap) {
    reasonCodes.push('daily_xp_cap');
  }
  if (weeklyXpUsed >= comm.weeklyXpCap) {
    reasonCodes.push('weekly_xp_cap');
  }
  if (params.hostUserId && hostDailyRewardedCount >= comm.maxRewardedPerHostPerDay) {
    reasonCodes.push('host_daily_cap');
  }
  if (params.hostUserId && hostTotalRewardedCount >= comm.maxRewardedPerHostTotal) {
    reasonCodes.push('host_total_cap');
  }

  const stats = {
    dailyXpUsed,
    weeklyXpUsed,
    dailyRewardedCount,
    hostDailyRewardedCount,
    hostTotalRewardedCount,
  };

  if (reasonCodes.length > 0) {
    return {
      baseXp,
      awardXp: 0,
      capped: true,
      silent: comm.silentCapEnforcement,
      allowSubmit: comm.allowSubmitWhenCapped,
      reasonCodes,
      stats,
    };
  }

  // Clamp partial final award so daily/weekly XP caps are never overshot
  const remainingDaily = Math.max(0, comm.dailyXpCap - dailyXpUsed);
  const remainingWeekly = Math.max(0, comm.weeklyXpCap - weeklyXpUsed);
  const awardXp = Math.max(0, Math.min(baseXp, remainingDaily, remainingWeekly));
  const partialCap = awardXp < baseXp;
  if (partialCap) {
    reasonCodes.push(remainingDaily <= remainingWeekly ? 'daily_xp_cap_clamped' : 'weekly_xp_cap_clamped');
  }

  return {
    baseXp,
    awardXp,
    capped: partialCap,
    silent: comm.silentCapEnforcement,
    allowSubmit: true,
    reasonCodes,
    stats,
  };
}

const URL_REGEX = /(?:https?:\/\/|www\.)\S+|\b[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:com|co\.uk|uk|org|net|io|gg|app|me|xyz|info|biz|ly|to|link|click|shop|site)\b(?:\/\S*)?/i;

export function containsExternalUrl(text: string): boolean {
  if (!text) return false;
  return URL_REGEX.test(text);
}
