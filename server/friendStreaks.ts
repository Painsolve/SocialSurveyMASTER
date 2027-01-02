import crypto from 'node:crypto';
import { db } from './db.ts';
import { emitActivityFeedEvent } from './activityFeed.ts';
import { recordPlatformFinanceEvent } from './finance.ts';
import { evaluateFriendPairClean, isReferralLinkedPair } from './friends.ts';
import { executeAtomicLedgerMutation } from './ledger.ts';
import { awardUserBadge } from './publicProfiles.ts';
import {
  computeCappedSocialBonusP,
  getCurrentWindowBounds,
  getEffectiveSocialConfig,
  getNetCleanWindowMetrics,
} from './socialGuardrails.ts';
import type { SocialEconomyConfig } from './types.ts';

function getPreviousFriendStreakWindow(config: SocialEconomyConfig, now: Date) {
  const current = getCurrentWindowBounds('friend_streak', config.cadences, now);
  const justBefore = new Date(new Date(current.startIso).getTime() - 1000);
  return getCurrentWindowBounds('friend_streak', config.cadences, justBefore);
}

function getMultiplierPctForWeek(config: SocialEconomyConfig, weekNum: number): number {
  const tiers = [...(config.friendStreaks.streakMultiplierTiers ?? [])].sort(
    (a, b) => a.minWeek - b.minWeek
  );
  let pct = 100;
  for (const tier of tiers) {
    if (weekNum >= tier.minWeek) pct = tier.bonusMultiplierPct;
  }
  return Math.max(100, pct);
}

export async function getPairWeeklyBonusUsedP(
  platformId: string,
  userLowId: string,
  userHighId: string,
  windowStartIso: string,
  windowEndIso: string
): Promise<number> {
  const streakRow = (await db
    .prepare(`
      SELECT COALESCE(SUM(awarded_low_p + awarded_high_p), 0) AS total
      FROM friend_streak_settlements
      WHERE platform_id = ?
        AND user_low_id = ? AND user_high_id = ?
        AND window_start_iso >= ? AND window_start_iso < ?
    `)
    .get(platformId, userLowId, userHighId, windowStartIso, windowEndIso)) as { total: number } | undefined;

  const vaultRow = (await db
    .prepare(`
      SELECT COALESCE(SUM(pa.awarded_p + pb.awarded_p), 0) AS total
      FROM friend_vault_member_payouts pa
      INNER JOIN friend_vault_member_payouts pb
        ON pb.settlement_id = pa.settlement_id AND pb.user_id = ?
      INNER JOIN friend_vault_settlements s
        ON s.id = pa.settlement_id
      WHERE pa.platform_id = ?
        AND pa.user_id = ?
        AND s.window_start_iso >= ? AND s.window_start_iso < ?
    `)
    .get(userHighId, platformId, userLowId, windowStartIso, windowEndIso)) as { total: number } | undefined;

  return Math.max(0, Number(streakRow?.total ?? 0)) + Math.max(0, Number(vaultRow?.total ?? 0));
}

export interface FriendStreakLiveDto {
  friendshipId: string;
  partnerUserId: string;
  partnerUsername: string;
  partnerPublicProfileEnabled: boolean;
  isReferralLinked: boolean;
  pairStreakWeeks: number;
  nextWeekNumber: number;
  mySurveys: number;
  partnerSurveys: number;
  targetSurveys: number;
  projectedBonusPerUserP: number;
  projectedBonusPerUserXp: number;
  pairWeeklyUsedP: number;
  pairWeeklyCapP: number;
  eligibilityStatus: 'eligible' | 'paused_eligibility' | 'inactive_progress' | 'requires_referral';
  statusLabel: string;
  windowStartIso: string;
  windowEndIso: string;
}

const lazyStreakAutoSettleLastAttempt = new Map<string, number>();

export async function listFriendStreaksForUser(
  platformId: string,
  userId: string,
  now: Date = new Date()
): Promise<{ window: { startIso: string; endIso: string; timezone: string }; streaks: FriendStreakLiveDto[] }> {
  const config = await getEffectiveSocialConfig(platformId);
  const win = getCurrentWindowBounds('friend_streak', config.cadences, now);
  if (!config.friendStreaks.enabled) {
    return { window: { startIso: win.startIso, endIso: win.endIso, timezone: win.timezone }, streaks: [] };
  }

  if (config.friendStreaks.autoSettle) {
    const prevWin = getPreviousFriendStreakWindow(config, now);
    const throttleKey = `${platformId}:${prevWin.startIso}`;
    const lastAttempt = lazyStreakAutoSettleLastAttempt.get(throttleKey) ?? 0;
    if (now.getTime() - lastAttempt >= 60_000) {
      lazyStreakAutoSettleLastAttempt.set(throttleKey, now.getTime());
      try {
        await settleFriendStreaksForWindow({
          platformId,
          windowStartIso: prevWin.startIso,
          windowEndIso: prevWin.endIso,
          settledBy: 'auto',
          now,
        });
      } catch (err) {
        console.warn('[friend-streaks] lazy auto-settle failed:', err instanceof Error ? err.message : err);
      }
    }
  }

  const rows = (await db
    .prepare(`
      SELECT
        f.id, f.user_low_id, f.user_high_id, f.pair_streak_weeks,
        u.id AS partner_id, u.username AS partner_username,
        COALESCE(u.public_profile_enabled, 1) AS partner_pub,
        u.referred_by AS partner_ref, me.referred_by AS me_ref
      FROM friendships f
      INNER JOIN platform_users me ON me.platform_id = f.platform_id AND me.id = ?
      INNER JOIN platform_users u
        ON u.platform_id = f.platform_id
        AND u.id = CASE WHEN f.user_low_id = ? THEN f.user_high_id ELSE f.user_low_id END
      WHERE f.platform_id = ? AND f.status = 'accepted'
        AND (f.user_low_id = ? OR f.user_high_id = ?)
      ORDER BY f.pair_streak_weeks DESC, f.updated_at DESC
    `)
    .all(userId, userId, platformId, userId, userId)) as Array<{
    id: string;
    user_low_id: string;
    user_high_id: string;
    pair_streak_weeks: number;
    partner_id: string;
    partner_username: string;
    partner_pub: number;
    partner_ref: string | null;
    me_ref: string | null;
  }>;

  if (rows.length === 0) {
    return { window: { startIso: win.startIso, endIso: win.endIso, timezone: win.timezone }, streaks: [] };
  }

  const metrics = await getNetCleanWindowMetrics({
    platformId,
    startIso: win.startIso,
    endIso: win.endIso,
    configOverride: config,
  });
  const metricByUser = new Map<string, number>(
    metrics.map((m) => [m.userId, Math.max(0, m.netSurveysCompleted)])
  );

  const target = config.friendStreaks.minSurveysPerUserPerWeek;
  const streaks: FriendStreakLiveDto[] = [];

  for (const r of rows) {
    const isRef = r.partner_ref === userId || r.me_ref === r.partner_id;
    const mySurveys = metricByUser.get(userId) ?? 0;
    const partnerSurveys = metricByUser.get(r.partner_id) ?? 0;
    const nextWeek = Number(r.pair_streak_weeks ?? 0) + 1;
    const mult = getMultiplierPctForWeek(config, nextWeek);
    const projectedBonusPerUserP = Math.floor((config.friendStreaks.bonusPerUserP * mult) / 100);
    const pairWeeklyUsedP = await getPairWeeklyBonusUsedP(
      platformId,
      r.user_low_id,
      r.user_high_id,
      win.startIso,
      win.endIso
    );

    let eligibilityStatus: FriendStreakLiveDto['eligibilityStatus'] = 'inactive_progress';
    let statusLabel = 'Keep completing surveys together';

    if (config.friendStreaks.requireReferralLink && !isRef) {
      continue;
    }

    const check = await evaluateFriendPairClean(platformId, userId, r.partner_id, config);
    if (!check.clean) {
      // Generic member-safe copy — never expose fraud signals or matchedAccounts internals
      eligibilityStatus = 'paused_eligibility';
      statusLabel = 'Paused — eligibility check';
    } else if (mySurveys >= target && partnerSurveys >= target) {
      eligibilityStatus = 'eligible';
      statusLabel = 'Unlocked for payout';
    }

    streaks.push({
      friendshipId: r.id,
      partnerUserId: r.partner_id,
      partnerUsername: r.partner_username,
      partnerPublicProfileEnabled: Boolean(r.partner_pub),
      isReferralLinked: isRef,
      pairStreakWeeks: Number(r.pair_streak_weeks ?? 0),
      nextWeekNumber: nextWeek,
      mySurveys,
      partnerSurveys,
      targetSurveys: target,
      projectedBonusPerUserP,
      projectedBonusPerUserXp: config.friendStreaks.bonusPerUserXp,
      pairWeeklyUsedP,
      pairWeeklyCapP: config.ceilings.maxWeeklyPairBonusP,
      eligibilityStatus,
      statusLabel,
      windowStartIso: win.startIso,
      windowEndIso: win.endIso,
    });
  }

  return {
    window: { startIso: win.startIso, endIso: win.endIso, timezone: win.timezone },
    streaks,
  };
}

export async function settleFriendStreaksForWindow(params: {
  platformId: string;
  windowStartIso?: string;
  windowEndIso?: string;
  settledBy?: 'auto' | 'admin';
  dryRun?: boolean;
  now?: Date;
}): Promise<{
  windowStartIso: string;
  windowEndIso: string;
  pairsChecked: number;
  pairsPaid: number;
  totalAwardedP: number;
  results: Array<{
    friendshipId: string;
    status: string;
    awardedLowP: number;
    awardedHighP: number;
    skipReason: string | null;
  }>;
}> {
  const config = await getEffectiveSocialConfig(params.platformId);
  const now = params.now ?? new Date();
  const prevWin = getPreviousFriendStreakWindow(config, now);
  const windowStartIso = params.windowStartIso ?? prevWin.startIso;
  const windowEndIso = params.windowEndIso ?? prevWin.endIso;
  const settledBy = params.settledBy ?? 'auto';

  if (!config.friendStreaks.enabled) {
    return {
      windowStartIso,
      windowEndIso,
      pairsChecked: 0,
      pairsPaid: 0,
      totalAwardedP: 0,
      results: [],
    };
  }

  const friendships = (await db
    .prepare(`
      SELECT id, user_low_id, user_high_id, status, pair_streak_weeks
      FROM friendships
      WHERE platform_id = ? AND status = 'accepted'
    `)
    .all(params.platformId)) as Array<{
    id: string;
    user_low_id: string;
    user_high_id: string;
    status: string;
    pair_streak_weeks: number;
  }>;

  const metrics = await getNetCleanWindowMetrics({
    platformId: params.platformId,
    startIso: windowStartIso,
    endIso: windowEndIso,
    configOverride: config,
  });
  const metricByUser = new Map<string, number>(
    metrics.map((m) => [m.userId, Math.max(0, m.netSurveysCompleted)])
  );
  const target = config.friendStreaks.minSurveysPerUserPerWeek;
  const nowIso = now.toISOString();
  const results: Array<{
    friendshipId: string;
    status: string;
    awardedLowP: number;
    awardedHighP: number;
    skipReason: string | null;
  }> = [];
  let pairsPaid = 0;
  let totalAwardedP = 0;

  for (const fr of friendships) {
    // Idempotency check: never settle the same pair/window twice
    const existing = (await db
      .prepare(`
        SELECT status, awarded_low_p, awarded_high_p, skip_reason
        FROM friend_streak_settlements
        WHERE platform_id = ? AND friendship_id = ? AND window_start_iso = ?
        LIMIT 1
      `)
      .get(params.platformId, fr.id, windowStartIso)) as
      | { status: string; awarded_low_p: number; awarded_high_p: number; skip_reason: string | null }
      | undefined;

    if (existing) {
      results.push({
        friendshipId: fr.id,
        status: existing.status,
        awardedLowP: Number(existing.awarded_low_p ?? 0),
        awardedHighP: Number(existing.awarded_high_p ?? 0),
        skipReason: existing.skip_reason ?? 'already_settled',
      });
      continue;
    }

    const lowSurveys = metricByUser.get(fr.user_low_id) ?? 0;
    const highSurveys = metricByUser.get(fr.user_high_id) ?? 0;
    const nextWeek = Number(fr.pair_streak_weeks ?? 0) + 1;
    const mult = getMultiplierPctForWeek(config, nextWeek);
    const requestedPerUserP = Math.floor((config.friendStreaks.bonusPerUserP * mult) / 100);
    const requestedXp = config.friendStreaks.bonusPerUserXp;

    let status:
      | 'paid'
      | 'skipped_inactive'
      | 'skipped_fraud'
      | 'skipped_cap'
      | 'skipped_pool_floor'
      | 'skipped_unlinked' = 'paid';
    let skipReason: string | null = null;
    let awardedLowP = 0;
    let awardedHighP = 0;
    const cappedReasons = new Set<string>();

    if (config.friendStreaks.requireReferralLink) {
      const linked = await isReferralLinkedPair(params.platformId, fr.user_low_id, fr.user_high_id);
      if (!linked) {
        status = 'skipped_unlinked';
        skipReason = 'not_referral_linked';
      }
    }

    if (status === 'paid') {
      const check = await evaluateFriendPairClean(params.platformId, fr.user_low_id, fr.user_high_id, config);
      if (!check.clean) {
        status = 'skipped_fraud';
        skipReason = check.reasons.join(',');
      }
    }

    if (status === 'paid' && (lowSurveys < target || highSurveys < target)) {
      status = 'skipped_inactive';
      skipReason = `low=${lowSurveys},high=${highSurveys},target=${target}`;
    }

    if (status === 'paid' && requestedPerUserP > 0) {
      const pairUsedP = await getPairWeeklyBonusUsedP(
        params.platformId,
        fr.user_low_id,
        fr.user_high_id,
        windowStartIso,
        windowEndIso
      );

      const capLow = await computeCappedSocialBonusP({
        platformId: params.platformId,
        userId: fr.user_low_id,
        requestedBonusP: requestedPerUserP,
        poolKey: config.friendStreaks.fundingPool,
        pairWeeklyUsedP: pairUsedP,
        configOverride: config,
        now,
      });
      for (const r of capLow.cappedReasons) cappedReasons.add(r);
      awardedLowP = capLow.allowedBonusP;

      const capHigh = await computeCappedSocialBonusP({
        platformId: params.platformId,
        userId: fr.user_high_id,
        requestedBonusP: requestedPerUserP,
        poolKey: config.friendStreaks.fundingPool,
        pairWeeklyUsedP: pairUsedP + awardedLowP,
        configOverride: config,
        now,
      });
      for (const r of capHigh.cappedReasons) cappedReasons.add(r);
      awardedHighP = capHigh.allowedBonusP;

      if (awardedLowP === 0 && awardedHighP === 0 && requestedXp <= 0) {
        const hitFloor = Array.from(cappedReasons).some((c) => c.startsWith('pool_floor_'));
        status = hitFloor ? 'skipped_pool_floor' : 'skipped_cap';
        skipReason = Array.from(cappedReasons).join(',');
      }
    }

    const awardedXp = status === 'paid' ? requestedXp : 0;

    if (!params.dryRun) {
      const settlementId = `fss_${crypto.randomBytes(8).toString('hex')}`;
      const inserted = await db
        .prepare(`
          INSERT INTO friend_streak_settlements (
            id, platform_id, friendship_id, user_low_id, user_high_id,
            window_start_iso, window_end_iso, status, low_surveys, high_surveys,
            streak_week_num, requested_per_user_p, awarded_low_p, awarded_high_p,
            awarded_xp, skip_reason, capped_reasons_json, settled_by, settled_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (platform_id, friendship_id, window_start_iso) DO NOTHING
        `)
        .run(
          settlementId,
          params.platformId,
          fr.id,
          fr.user_low_id,
          fr.user_high_id,
          windowStartIso,
          windowEndIso,
          status,
          lowSurveys,
          highSurveys,
          status === 'paid' ? nextWeek : Number(fr.pair_streak_weeks ?? 0),
          requestedPerUserP,
          awardedLowP,
          awardedHighP,
          awardedXp,
          skipReason,
          JSON.stringify(Array.from(cappedReasons)),
          settledBy,
          nowIso
        );

      if (Number(inserted.changes ?? 0) === 0) {
        continue; // Concurrent run already settled this pair/window
      }

      if (status === 'paid') {
        const payouts: Array<[string, number]> = [
          [fr.user_low_id, awardedLowP],
          [fr.user_high_id, awardedHighP],
        ];
        for (const [uid, amt] of payouts) {
          if (amt <= 0 && awardedXp <= 0) continue;
          const idempKey = `friend_streak:${fr.id}:${windowStartIso}:${uid}`;
          const tx = await executeAtomicLedgerMutation({
            platformId: params.platformId,
            userId: uid,
            txType: 'friend_streak_bonus',
            amount: amt,
            xpDelta: awardedXp,
            referenceType: 'friend_streak',
            referenceId: settlementId,
            idempotencyKey: idempKey,
            metadata: {
              friendshipId: fr.id,
              streakWeekNum: nextWeek,
              windowStartIso,
              windowEndIso,
            },
          });
          if (!tx.duplicate && amt > 0) {
            await recordPlatformFinanceEvent({
              platformId: params.platformId,
              entryType: 'friend_streak_payout',
              category: 'referral',
              masterDeltaP: 0,
              userDeltaP: amt,
              poolDeltas: { [config.friendStreaks.fundingPool]: -amt, users: amt },
              userId: uid,
              referenceType: 'friend_streak',
              referenceId: settlementId,
              note: `Two-Way Friend Streak week ${nextWeek} (${config.friendStreaks.fundingPool} -P${amt} → Users +P${amt})`,
              idempotencyKey: `fin_${idempKey}`,
              metadata: { friendshipId: fr.id, streakWeekNum: nextWeek },
            });
          }
          if (config.friendStreaks.badgeKey) {
            await awardUserBadge({
              platformId: params.platformId,
              userId: uid,
              badgeKey: config.friendStreaks.badgeKey,
              sourceTypeFallback: 'custom',
              metadata: { friendshipId: fr.id, settlementId, streakWeekNum: nextWeek },
            });
          }
        }

        await db
          .prepare(`
            UPDATE friendships
            SET pair_streak_weeks = ?, last_settled_window_start = ?, updated_at = ?
            WHERE id = ?
          `)
          .run(nextWeek, windowStartIso, nowIso, fr.id);

        const userRow = (await db
          .prepare(`SELECT username FROM platform_users WHERE platform_id = ? AND id = ? LIMIT 1`)
          .get(params.platformId, fr.user_low_id)) as { username: string } | undefined;
        await emitActivityFeedEvent({
          platformId: params.platformId,
          userId: fr.user_low_id,
          eventType: 'friend_streak',
          actorHandleFallback: userRow?.username ?? 'member',
          amountP: awardedLowP,
          amountXp: awardedXp,
          metricValue: nextWeek,
          label: `Hit a ${nextWeek}-week Friend Streak`,
          dedupeKey: `friend_streak:${fr.id}:${windowStartIso}`,
          configOverride: config,
        });
      } else if (config.friendStreaks.resetStreakOnSkip && status !== 'skipped_unlinked') {
        await db
          .prepare(`UPDATE friendships SET pair_streak_weeks = 0, last_settled_window_start = ?, updated_at = ? WHERE id = ?`)
          .run(windowStartIso, nowIso, fr.id);
      }
    }

    if (status === 'paid') {
      pairsPaid += 1;
      totalAwardedP += awardedLowP + awardedHighP;
    }
    results.push({
      friendshipId: fr.id,
      status,
      awardedLowP,
      awardedHighP,
      skipReason,
    });
  }

  return {
    windowStartIso,
    windowEndIso,
    pairsChecked: friendships.length,
    pairsPaid,
    totalAwardedP,
    results,
  };
}
