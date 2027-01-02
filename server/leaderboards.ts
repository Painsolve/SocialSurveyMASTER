import crypto from 'node:crypto';
import { db, writeAuditLog } from './db.ts';
import { executeAtomicLedgerMutation } from './ledger.ts';
import { recordPlatformFinanceEvent } from './finance.ts';
import {
  computeCappedSocialBonusP,
  evaluateSocialRewardEligibility,
  getCurrentWindowBounds,
  getEffectiveSocialConfig,
  getNetCleanWindowMetrics,
  type NetCleanUserMetrics,
} from './socialGuardrails.ts';
import { emitActivityFeedEvent } from './activityFeed.ts';
import { grantDropChest } from './drops.ts';
import { syncUserBadges } from './publicProfiles.ts';
import type {
  LeaderboardEntryDto,
  LeaderboardPeriod,
  LeaderboardPodiumAwardDto,
  LeaderboardPrizeBracket,
  LeaderboardResponseDto,
  SettleableLeaderboardPeriod,
  SocialEconomyConfig,
} from './types.ts';

const VALID_PERIODS: LeaderboardPeriod[] = ['daily', 'weekly', 'monthly', 'all_time'];

export function parseLeaderboardPeriod(raw: unknown, fallback: LeaderboardPeriod): LeaderboardPeriod {
  if (typeof raw === 'string' && VALID_PERIODS.includes(raw as LeaderboardPeriod)) {
    return raw as LeaderboardPeriod;
  }
  return fallback;
}

export function findPrizeBracketForRank(
  prizes: LeaderboardPrizeBracket[],
  rank: number
): LeaderboardPrizeBracket | undefined {
  return prizes.find((b) => rank >= b.rankFrom && rank <= b.rankTo);
}

export function getPreviousWindowBounds(
  kind: SettleableLeaderboardPeriod,
  config: SocialEconomyConfig,
  now: Date = new Date()
) {
  const current = getCurrentWindowBounds(kind, config.cadences, now);
  const justBeforeCurrentStart = new Date(new Date(current.startIso).getTime() - 1000);
  return getCurrentWindowBounds(kind, config.cadences, justBeforeCurrentStart);
}

async function getAllTimeNetCleanMetrics(
  platformId: string,
  config: SocialEconomyConfig,
  userId?: string
): Promise<NetCleanUserMetrics[]> {
  return getNetCleanWindowMetrics({
    platformId,
    startIso: '1970-01-01T00:00:00.000Z',
    endIso: '2999-12-31T23:59:59.999Z',
    userId,
    configOverride: config,
  });
}

async function getEligibilityMap(
  platformId: string,
  userIds: string[],
  config: SocialEconomyConfig
): Promise<Map<string, { eligible: boolean; reasons: string[]; level: number; xp: number; balance: number; publicProfileEnabled: boolean }>> {
  const map = new Map<string, { eligible: boolean; reasons: string[]; level: number; xp: number; balance: number; publicProfileEnabled: boolean }>();
  if (userIds.length === 0) return map;

  const placeholders = userIds.map(() => '?').join(', ');
  const rows = (await db
    .prepare(`
      SELECT
        u.id AS user_id,
        u.status AS user_status,
        u.level,
        u.xp,
        u.balance,
        COALESCE(u.public_profile_enabled, 1) AS public_profile_enabled,
        COALESCE(r.risk_status, 'clear') AS risk_status,
        COALESCE(r.payout_hold, 0) AS payout_hold,
        COALESCE(fc.review_status, 'none') AS review_status
      FROM platform_users u
      LEFT JOIN user_risk_profiles r ON r.platform_id = u.platform_id AND r.user_id = u.id
      LEFT JOIN fraud_cases fc ON fc.platform_id = u.platform_id AND fc.user_id = u.id
      WHERE u.platform_id = ? AND u.id IN (${placeholders})
    `)
    .all(platformId, ...userIds)) as Array<{
    user_id: string;
    user_status: string;
    level: number;
    xp: number;
    balance: number;
    public_profile_enabled: number;
    risk_status: string;
    payout_hold: number;
    review_status: string;
  }>;

  const elig = config.eligibility;
  for (const row of rows) {
    const reasons: string[] = [];
    if (row.user_status !== 'active') reasons.push(`user_status_${row.user_status}`);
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
    map.set(row.user_id, {
      eligible: reasons.length === 0,
      reasons,
      level: Number(row.level ?? 1),
      xp: Number(row.xp ?? 0),
      balance: Number(row.balance ?? 0),
      publicProfileEnabled:
        row.user_status === 'active' &&
        Boolean(row.public_profile_enabled ?? 1) &&
        row.risk_status !== 'blocked' &&
        row.review_status !== 'confirmed_blocked',
    });
  }

  return map;
}

function sortMetrics(
  items: Array<NetCleanUserMetrics & { xp: number }>,
): Array<NetCleanUserMetrics & { xp: number }> {
  return [...items].sort((a, b) => {
    if (b.netEarningsP !== a.netEarningsP) return b.netEarningsP - a.netEarningsP;
    if (b.netSurveysCompleted !== a.netSurveysCompleted) return b.netSurveysCompleted - a.netSurveysCompleted;
    if (b.xp !== a.xp) return b.xp - a.xp;
    return a.username.localeCompare(b.username);
  });
}

async function fetchLatestSettledWinners(
  platformId: string,
  period: SettleableLeaderboardPeriod
): Promise<LeaderboardPodiumAwardDto[]> {
  const latest = (await db
    .prepare(`
      SELECT id
      FROM leaderboard_window_settlements
      WHERE platform_id = ? AND period = ?
      ORDER BY window_end_iso DESC
      LIMIT 1
    `)
    .get(platformId, period)) as { id: string } | undefined;

  if (!latest) return [];

  const rows = (await db
    .prepare(`
      SELECT
        a.rank, a.user_id, a.username, a.net_earnings_p, a.net_surveys_completed,
        a.awarded_p, a.awarded_xp, a.drop_table_key, a.awarded_drop_count, a.badge_key, a.capped_reasons_json,
        a.window_start_iso, a.window_end_iso, a.settled_at,
        COALESCE(u.public_profile_enabled, 1) AS public_profile_enabled
      FROM leaderboard_podium_awards a
      LEFT JOIN platform_users u ON u.platform_id = a.platform_id AND u.id = a.user_id
      WHERE a.settlement_id = ?
      ORDER BY a.rank ASC
    `)
    .all(latest.id)) as Array<Record<string, unknown>>;

  return rows.map((r) => {
    let cappedReasons: string[] = [];
    try {
      cappedReasons = JSON.parse(String(r.capped_reasons_json ?? '[]'));
    } catch {
      cappedReasons = [];
    }
    return {
      rank: Number(r.rank ?? 0),
      userId: String(r.user_id),
      username: String(r.username),
      publicProfileEnabled: Boolean(r.public_profile_enabled ?? 1),
      netEarningsP: Number(r.net_earnings_p ?? 0),
      netSurveysCompleted: Number(r.net_surveys_completed ?? 0),
      awardedP: Number(r.awarded_p ?? 0),
      awardedXp: Number(r.awarded_xp ?? 0),
      dropTableKey: r.drop_table_key ? String(r.drop_table_key) : null,
      awardedDropCount: Number(r.awarded_drop_count ?? 0),
      badgeKey: r.badge_key ? String(r.badge_key) : null,
      cappedReasons: Array.isArray(cappedReasons) ? cappedReasons : [],
      windowStartIso: String(r.window_start_iso),
      windowEndIso: String(r.window_end_iso),
      settledAt: String(r.settled_at),
    };
  });
}

export async function settleClosedLeaderboardWindow(params: {
  platformId: string;
  period: SettleableLeaderboardPeriod;
  windowStartIso?: string;
  windowEndIso?: string;
  triggeredBy?: string;
  now?: Date;
}): Promise<{
  alreadySettled: boolean;
  settlementId: string | null;
  windowStartIso: string;
  windowEndIso: string;
  winnersCount: number;
  totalAwardedP: number;
  totalAwardedXp: number;
  awards: LeaderboardPodiumAwardDto[];
}> {
  const { platformId, period } = params;
  const now = params.now ?? new Date();
  const config = await getEffectiveSocialConfig(platformId);
  const periodCfg = config.leaderboard.periods[period];

  const prevBounds = getPreviousWindowBounds(period, config, now);
  const windowStartIso = params.windowStartIso ?? prevBounds.startIso;
  const windowEndIso = params.windowEndIso ?? prevBounds.endIso;

  // Reject settling an open/future window unless closed
  if (new Date(windowEndIso).getTime() > now.getTime()) {
    throw new Error('WINDOW_NOT_CLOSED');
  }

  const existing = (await db
    .prepare(`
      SELECT id, winners_count, total_awarded_p, total_awarded_xp
      FROM leaderboard_window_settlements
      WHERE platform_id = ? AND period = ? AND window_start_iso = ?
      LIMIT 1
    `)
    .get(platformId, period, windowStartIso)) as
    | { id: string; winners_count: number; total_awarded_p: number; total_awarded_xp: number }
    | undefined;

  if (existing) {
    const existingAwards = (await db
      .prepare(`
        SELECT rank, user_id, username, net_earnings_p, net_surveys_completed,
               awarded_p, awarded_xp, drop_table_key, awarded_drop_count, badge_key, capped_reasons_json,
               window_start_iso, window_end_iso, settled_at
        FROM leaderboard_podium_awards
        WHERE settlement_id = ?
        ORDER BY rank ASC
      `)
      .all(existing.id)) as Array<Record<string, unknown>>;

    return {
      alreadySettled: true,
      settlementId: existing.id,
      windowStartIso,
      windowEndIso,
      winnersCount: Number(existing.winners_count ?? 0),
      totalAwardedP: Number(existing.total_awarded_p ?? 0),
      totalAwardedXp: Number(existing.total_awarded_xp ?? 0),
      awards: existingAwards.map((r) => ({
        rank: Number(r.rank ?? 0),
        userId: String(r.user_id),
        username: String(r.username),
        netEarningsP: Number(r.net_earnings_p ?? 0),
        netSurveysCompleted: Number(r.net_surveys_completed ?? 0),
        awardedP: Number(r.awarded_p ?? 0),
        awardedXp: Number(r.awarded_xp ?? 0),
        dropTableKey: r.drop_table_key ? String(r.drop_table_key) : null,
        awardedDropCount: Number(r.awarded_drop_count ?? 0),
        badgeKey: r.badge_key ? String(r.badge_key) : null,
        cappedReasons: (() => {
          try {
            return JSON.parse(String(r.capped_reasons_json ?? '[]'));
          } catch {
            return [];
          }
        })(),
        windowStartIso: String(r.window_start_iso),
        windowEndIso: String(r.window_end_iso),
        settledAt: String(r.settled_at),
      })),
    };
  }

  const settlementId = crypto.randomUUID();
  const settledAt = now.toISOString();
  const fundingPool = config.leaderboard.fundingPool;

  // Atomic idempotency claim so concurrent reads never double-settle
  const insertRes = await db
    .prepare(`
      INSERT INTO leaderboard_window_settlements (
        id, platform_id, period, window_start_iso, window_end_iso,
        funding_pool, winners_count, total_awarded_p, total_awarded_xp,
        status, triggered_by, settled_at
      )
      VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, 'settled', ?, ?)
      ON CONFLICT (platform_id, period, window_start_iso) DO NOTHING
    `)
    .run(
      settlementId,
      platformId,
      period,
      windowStartIso,
      windowEndIso,
      fundingPool,
      params.triggeredBy ?? 'auto',
      settledAt
    );

  if (insertRes.changes === 0) {
    return settleClosedLeaderboardWindow({ ...params, now });
  }

  const metrics = await getNetCleanWindowMetrics({
    platformId,
    startIso: windowStartIso,
    endIso: windowEndIso,
    configOverride: config,
  });

  const eligMap = await getEligibilityMap(
    platformId,
    metrics.map((m) => m.userId),
    config
  );

  // Exclude ineligible accounts (pending_review / blocked) so next eligible promotes;
  // also require minimum qualifying net surveys & net earnings per period.
  const qualified = sortMetrics(
    metrics
      .filter((m) => {
        const info = eligMap.get(m.userId);
        if (!info?.eligible) return false;
        if (!m.visibleOnPublicLeaderboard) return false;
        if (m.netSurveysCompleted < periodCfg.minNetSurveys) return false;
        if (m.netEarningsP < periodCfg.minNetEarningsP) return false;
        return m.netEarningsP > 0 || m.netSurveysCompleted > 0;
      })
      .map((m) => ({
        ...m,
        xp: eligMap.get(m.userId)?.xp ?? 0,
      }))
  );

  const awards: LeaderboardPodiumAwardDto[] = [];
  let totalAwardedP = 0;
  let totalAwardedXp = 0;

  if (periodCfg.enabled && periodCfg.prizes.length > 0) {
    for (let idx = 0; idx < qualified.length; idx++) {
      const rank = idx + 1;
      const bracket = findPrizeBracketForRank(periodCfg.prizes, rank);
      if (!bracket) continue;

      const candidate = qualified[idx];
      const requestedP = Math.max(0, Math.floor(bracket.prizeP));
      const awardedXp = Math.max(0, Math.floor(bracket.prizeXp));
      const dropCount = Math.max(0, Math.min(5, Math.floor(bracket.dropCount ?? 0)));
      const dropTableKey = dropCount > 0 ? bracket.dropTableKey || 'default' : null;

      let awardedP = 0;
      let cappedReasons: string[] = [];

      if (requestedP > 0) {
        const capCheck = await computeCappedSocialBonusP({
          platformId,
          userId: candidate.userId,
          requestedBonusP: requestedP,
          poolKey: fundingPool,
          configOverride: config,
          now,
        });
        awardedP = capCheck.allowedBonusP;
        cappedReasons = capCheck.cappedReasons;
      }

      if (awardedP > 0 || awardedXp > 0 || dropCount > 0 || bracket.badgeKey) {
        const idempKey = `lb_${platformId}_${period}_${windowStartIso}_r${rank}_${candidate.userId}`;
        if (awardedP > 0 || awardedXp > 0) {
          const tx = await executeAtomicLedgerMutation({
            platformId,
            userId: candidate.userId,
            txType: 'leaderboard_prize',
            amount: awardedP,
            xpDelta: awardedXp,
            referenceType: `leaderboard_${period}`,
            referenceId: settlementId,
            idempotencyKey: idempKey,
            metadata: {
              period,
              rank,
              windowStartIso,
              windowEndIso,
              requestedP,
              awardedP,
              awardedXp,
              badgeKey: bracket.badgeKey ?? null,
              cappedReasons,
            },
          });

          if (!tx.duplicate && awardedP > 0) {
            await recordPlatformFinanceEvent({
              platformId,
              entryType: 'leaderboard_prize_payout',
              category: 'perk',
              masterDeltaP: 0,
              userDeltaP: awardedP,
              poolDeltas: { [fundingPool]: -awardedP, users: awardedP },
              userId: candidate.userId,
              referenceType: `leaderboard_${period}`,
              referenceId: settlementId,
              note: `${period.toUpperCase()} leaderboard #${rank} prize (${fundingPool} -P${awardedP} → Users +P${awardedP})`,
              idempotencyKey: `fin_${idempKey}`,
              metadata: {
                period,
                rank,
                windowStartIso,
                windowEndIso,
                badgeKey: bracket.badgeKey ?? null,
                cappedReasons,
              },
            });
          }
        }

        let awardedDropCount = 0;
        if (dropCount > 0 && dropTableKey) {
          for (let c = 0; c < dropCount; c += 1) {
            const chestRes = await grantDropChest({
              platformId,
              userId: candidate.userId,
              sourceType: 'leaderboard_podium',
              sourceRefId: settlementId,
              tableKey: dropTableKey,
              idempotencyKey: `lb_drop_${platformId}_${period}_${windowStartIso}_r${rank}_${candidate.userId}_${c + 1}`,
              note: `${period.toUpperCase()} leaderboard #${rank} prize`,
              configOverride: config,
            });
            if (chestRes.granted && !chestRes.duplicate) {
              awardedDropCount += 1;
            }
          }
        }

        await db
          .prepare(`
            INSERT INTO leaderboard_podium_awards (
              id, settlement_id, platform_id, period, window_start_iso, window_end_iso,
              rank, user_id, username, net_earnings_p, net_surveys_completed,
              requested_p, awarded_p, awarded_xp, drop_table_key, awarded_drop_count, badge_key, capped_reasons_json, settled_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (platform_id, period, window_start_iso, user_id) DO NOTHING
          `)
          .run(
            crypto.randomUUID(),
            settlementId,
            platformId,
            period,
            windowStartIso,
            windowEndIso,
            rank,
            candidate.userId,
            candidate.username,
            candidate.netEarningsP,
            candidate.netSurveysCompleted,
            requestedP,
            awardedP,
            awardedXp,
            awardedDropCount > 0 ? dropTableKey : null,
            awardedDropCount,
            bracket.badgeKey ?? null,
            JSON.stringify(cappedReasons),
            settledAt
          );

        if (bracket.badgeKey) {
          const prettyTitle = bracket.badgeKey
            .replace(/[_-]+/g, ' ')
            .replace(/\b\w/g, (c) => c.toUpperCase());
          const badgeTier = rank === 1 ? (period === 'monthly' ? 'mythic' : period === 'weekly' ? 'gold' : 'bronze') : 'silver';
          await db
            .prepare(`
              INSERT INTO user_badges (
                id, platform_id, user_id, badge_key, tier, title, description, source_type, metadata_json, awarded_at, updated_at
              )
              VALUES (?, ?, ?, ?, ?, ?, ?, 'podium', ?, ?, ?)
              ON CONFLICT (platform_id, user_id, badge_key) DO NOTHING
            `)
            .run(
              crypto.randomUUID(),
              platformId,
              candidate.userId,
              bracket.badgeKey,
              badgeTier,
              prettyTitle,
              `Placed #${rank} on a ${period} net-clean leaderboard.`,
              JSON.stringify({ period, rank, windowStartIso }),
              settledAt,
              settledAt
            );
          await syncUserBadges(platformId, candidate.userId).catch(() => {});
        }

        if (rank <= 3) {
          await emitActivityFeedEvent({
            platformId,
            userId: candidate.userId,
            eventType: 'leaderboard_podium',
            amountP: awardedP,
            amountXp: awardedXp,
            metricValue: rank,
            label: `placed #${rank} on ${period} leaderboard`,
            metadata: {
              period,
              rank,
              badgeKey: bracket.badgeKey ?? null,
              awardedDropCount,
            },
            dedupeKey: `lb_podium_${platformId}_${period}_${windowStartIso}_${candidate.userId}`,
            configOverride: config,
            now,
          });
        }

        totalAwardedP += awardedP;
        totalAwardedXp += awardedXp;
        awards.push({
          rank,
          userId: candidate.userId,
          username: candidate.username,
          netEarningsP: candidate.netEarningsP,
          netSurveysCompleted: candidate.netSurveysCompleted,
          awardedP,
          awardedXp,
          dropTableKey: awardedDropCount > 0 ? dropTableKey : null,
          awardedDropCount,
          badgeKey: bracket.badgeKey ?? null,
          cappedReasons,
          windowStartIso,
          windowEndIso,
          settledAt,
        });
      }
    }
  }

  await db
    .prepare(`
      UPDATE leaderboard_window_settlements
      SET winners_count = ?, total_awarded_p = ?, total_awarded_xp = ?
      WHERE id = ?
    `)
    .run(awards.length, totalAwardedP, totalAwardedXp, settlementId);

  if (params.triggeredBy && params.triggeredBy !== 'auto') {
    await writeAuditLog({
      actorType: 'staff',
      actorId: params.triggeredBy,
      platformId,
      action: 'leaderboard.window.settle',
      targetType: 'leaderboard_window_settlements',
      targetId: settlementId,
      diff: { period, windowStartIso, windowEndIso, winnersCount: awards.length, totalAwardedP, totalAwardedXp },
    });
  }

  return {
    alreadySettled: false,
    settlementId,
    windowStartIso,
    windowEndIso,
    winnersCount: awards.length,
    totalAwardedP,
    totalAwardedXp,
    awards,
  };
}

export async function getLeaderboardSnapshot(params: {
  platformId: string;
  currentUserId: string;
  period?: unknown;
  now?: Date;
}): Promise<LeaderboardResponseDto> {
  const { platformId, currentUserId } = params;
  const now = params.now ?? new Date();
  const config = await getEffectiveSocialConfig(platformId);
  const lbCfg = config.leaderboard;

  const enabledPeriods: LeaderboardPeriod[] = [];
  if (lbCfg.periods.daily.enabled) enabledPeriods.push('daily');
  if (lbCfg.periods.weekly.enabled) enabledPeriods.push('weekly');
  if (lbCfg.periods.monthly.enabled) enabledPeriods.push('monthly');
  if (lbCfg.allTimeEnabled) enabledPeriods.push('all_time');
  if (enabledPeriods.length === 0) enabledPeriods.push('weekly');

  const requestedPeriod = parseLeaderboardPeriod(params.period, lbCfg.defaultPeriod);
  const period: LeaderboardPeriod = enabledPeriods.includes(requestedPeriod)
    ? requestedPeriod
    : enabledPeriods.includes(lbCfg.defaultPeriod)
      ? lbCfg.defaultPeriod
      : enabledPeriods[0];

  // Auto-settle the just-closed window lazily & safely for settleable periods
  let previousWinners: LeaderboardPodiumAwardDto[] = [];
  if (period !== 'all_time') {
    if (lbCfg.autoSettlePodiumPrizes) {
      try {
        await settleClosedLeaderboardWindow({ platformId, period, triggeredBy: 'auto', now });
      } catch (err) {
        console.warn('[leaderboard] Auto-settle skipped:', err instanceof Error ? err.message : err);
      }
    }
    previousWinners = await fetchLatestSettledWinners(platformId, period);
  }

  const windowBounds =
    period === 'all_time' ? null : getCurrentWindowBounds(period, config.cadences, now);
  const metrics =
    period === 'all_time'
      ? await getAllTimeNetCleanMetrics(platformId, config)
      : await getNetCleanWindowMetrics({
          platformId,
          startIso: windowBounds!.startIso,
          endIso: windowBounds!.endIso,
          configOverride: config,
        });

  const eligMap = await getEligibilityMap(
    platformId,
    metrics.map((m) => m.userId),
    config
  );

  // Exclude pending_review / blocked accounts so next eligible promotes; hide negative public rows
  const publicRanked = sortMetrics(
    metrics
      .filter((m) => {
        const info = eligMap.get(m.userId);
        return Boolean(info?.eligible) && m.visibleOnPublicLeaderboard;
      })
      .map((m) => ({
        ...m,
        xp: eligMap.get(m.userId)?.xp ?? 0,
      }))
  );

  const prizeBrackets = period === 'all_time' ? [] : lbCfg.periods[period].prizes;
  const minQualifiers =
    period === 'all_time'
      ? { minNetSurveys: 0, minNetEarningsP: 0 }
      : {
          minNetSurveys: lbCfg.periods[period].minNetSurveys,
          minNetEarningsP: lbCfg.periods[period].minNetEarningsP,
        };

  const entries: LeaderboardEntryDto[] = publicRanked.slice(0, lbCfg.maxEntries).map((m, idx) => {
    const rank = idx + 1;
    const info = eligMap.get(m.userId);
    const bracket = prizeBrackets.length > 0 ? findPrizeBracketForRank(prizeBrackets, rank) : undefined;
    return {
      rank,
      username: m.username,
      earnings: `P${m.netEarningsP.toLocaleString()}`,
      lifetimeEarnings: m.netEarningsP,
      netEarningsP: m.netEarningsP,
      ...(m.userId === currentUserId ? { currentBalance: info?.balance ?? 0 } : {}),
      surveysCompleted: m.netSurveysCompleted,
      level: info?.level ?? 1,
      xp: info?.xp ?? 0,
      isUser: m.userId === currentUserId,
      publicProfileEnabled: info?.publicProfileEnabled ?? true,
      ...(bracket
        ? {
            prizePreview: {
              prizeP: bracket.prizeP,
              prizeXp: bracket.prizeXp,
              ...(bracket.dropCount && bracket.dropCount > 0
                ? { dropCount: bracket.dropCount, dropTableKey: bracket.dropTableKey || 'default' }
                : {}),
              ...(bracket.badgeKey ? { badgeKey: bracket.badgeKey } : {}),
            },
          }
        : {}),
    };
  });

  const currentMetric = metrics.find((m) => m.userId === currentUserId);
  const currentElig = await evaluateSocialRewardEligibility(platformId, currentUserId, config);
  const currentPublicIdx = publicRanked.findIndex((m) => m.userId === currentUserId);
  const netEarningsP = currentMetric?.netEarningsP ?? 0;
  const netSurveysCompleted = currentMetric?.netSurveysCompleted ?? 0;
  const formattedNet = `${netEarningsP < 0 ? '-P' : 'P'}${Math.abs(netEarningsP).toLocaleString()}`;

  return {
    period,
    defaultPeriod: lbCfg.defaultPeriod,
    enabledPeriods,
    window: {
      startIso: windowBounds?.startIso ?? null,
      endIso: windowBounds?.endIso ?? null,
      nextResetIso: windowBounds?.nextResetIso ?? null,
      timezone: config.cadences.timezone,
    },
    minQualifiers,
    prizeBrackets,
    fundingPool: lbCfg.fundingPool,
    userRank: {
      global: currentPublicIdx >= 0 ? `#${currentPublicIdx + 1}` : 'Unranked',
      weekly: formattedNet,
      lifetimeEarnings: formattedNet,
      surveysCompleted: netSurveysCompleted,
      ratio: netSurveysCompleted > 0 && netEarningsP > 0 ? (netEarningsP / netSurveysCompleted).toFixed(0) : '—',
      netEarningsP,
      netSurveysCompleted,
      reversalsCount: currentMetric?.reversalsCount ?? 0,
      reversalsTotalP: currentMetric?.reversalsTotalP ?? 0,
      eligible: currentElig.eligible,
      ineligibilityReasons: currentElig.eligible ? [] : ['account_ineligible'],
      negativeScoreExplanation: currentMetric?.negativeScoreExplanation ?? null,
    },
    entries,
    previousWinners,
  };
}

export async function listLeaderboardSettlements(platformId: string, limit = 25) {
  const safeLimit = Math.max(1, Math.min(100, Math.round(limit)));
  const rows = (await db
    .prepare(`
      SELECT id, period, window_start_iso, window_end_iso, funding_pool,
             winners_count, total_awarded_p, total_awarded_xp, status,
             triggered_by, settled_at
      FROM leaderboard_window_settlements
      WHERE platform_id = ?
      ORDER BY settled_at DESC
      LIMIT ?
    `)
    .all(platformId, safeLimit)) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    id: String(r.id),
    period: String(r.period),
    windowStartIso: String(r.window_start_iso),
    windowEndIso: String(r.window_end_iso),
    fundingPool: String(r.funding_pool),
    winnersCount: Number(r.winners_count ?? 0),
    totalAwardedP: Number(r.total_awarded_p ?? 0),
    totalAwardedXp: Number(r.total_awarded_xp ?? 0),
    status: String(r.status),
    triggeredBy: String(r.triggered_by),
    settledAt: String(r.settled_at),
  }));
}
