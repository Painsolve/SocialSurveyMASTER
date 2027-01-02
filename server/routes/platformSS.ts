import crypto from 'node:crypto';
import { Router } from 'express';
import { db } from '../db.ts';
import { resolveConfigForUser } from '../configResolver.ts';
import { resolveProviderXpForUser } from '../thirdParty.ts';
import { executeAtomicLedgerMutation } from '../ledger.ts';
import { recordPlatformFinanceEvent } from '../finance.ts';
import { verifyCpxSignature } from '../security.ts';
import { evaluatePerkForUser, recordUserCheckin } from '../perks.ts';
import { checkReferralOverlap, recordSecurityEventAndEvaluateRisk } from '../fraud.ts';
import { getLeaderboardSnapshot } from '../leaderboards.ts';
import { checkAndEmitCleanSurveyMilestone } from '../activityFeed.ts';
import { enforceActiveMaintenance } from '../maintenance.ts';
import { checkTextAgainstBlocklist } from '../moderation.ts';
import { grantDropChest } from '../drops.ts';
import { recordGroupDropSurveyContribution, reverseGroupDropSurveyContribution } from '../groupDrops.ts';
import { syncUserBadges } from '../publicProfiles.ts';
import { clampReferralPctWithCeiling } from '../socialGuardrails.ts';
import {
  acceptFriendRequest,
  blockFriendOrUser,
  createOrRotateFriendInviteLink,
  declineFriendRequest,
  listFriendsForUser,
  previewFriendInviteLink,
  removeFriend,
  sendFriendRequest,
  SocialGraphError,
  unblockFriend,
} from '../friends.ts';
import { listFriendStreaksForUser } from '../friendStreaks.ts';
import {
  acceptVaultInvite,
  createFriendVault,
  getVaultSettlementHistory,
  inviteFriendToVault,
  leaveOrKickVaultMember,
  listFriendVaultsForUser,
} from '../friendVaults.ts';
import {
  getActiveNudgesForUser,
  setUserNudgePreference,
  setUserNudgeState,
} from '../nudges.ts';
import {
  rateLimitPlatform,
  requirePlatformClient,
  requirePlatformContext,
  requireUserAuth,
  sendError,
  sendOk,
  type RequestWithContext,
} from '../middleware/tenant.ts';

export const platformSSRouter = Router();

// Guard: only execute SocialSurveys routes when platformId === 'ss'
function requireSS(req: RequestWithContext, res: any, next: any) {
  if (req.platformId !== 'ss') {
    return sendError(res, req, 404, 'ROUTE_NOT_ENABLED', 'This endpoint is specific to SocialSurveys (ss).');
  }
  return next();
}

const platformRpmLimiter = rateLimitPlatform('platform_rpm');

function platformGateUnlessCallback(req: RequestWithContext, res: any, next: any) {
  if (!req.path.startsWith('/v1/') || req.path === '/v1/callbacks/cpx') {
    return next();
  }
  return requirePlatformClient(req, res, () =>
    platformRpmLimiter(req, res, () => enforceActiveMaintenance(req, res, next))
  );
}

platformSSRouter.use(platformGateUnlessCallback);

async function creditReferralIfApplicable(platformId: string, userId: string, earnedAmount: number, referenceId: string) {
  const user = (await db
    .prepare(`SELECT referred_by, level FROM platform_users WHERE platform_id = ? AND id = ?`)
    .get(platformId, userId)) as { referred_by: string | null; level: number } | undefined;

  if (!user?.referred_by || earnedAmount <= 0) return;

  // Suppress commission if referrer and referee share IP or device fingerprint
  const overlap = await checkReferralOverlap(platformId, userId, user.referred_by);
  if (overlap.hasOverlap) {
    return;
  }

  const referrerRow = (await db
    .prepare(`SELECT level FROM platform_users WHERE platform_id = ? AND id = ?`)
    .get(platformId, user.referred_by)) as { level: number } | undefined;

  const resolved = await resolveConfigForUser(platformId, user.referred_by, referrerRow?.level ?? 1);
  if (
    resolved.effective.social.friendStreaks.enabled &&
    resolved.effective.social.friendStreaks.replaceSignupBonus
  ) {
    return;
  }
  const effectiveReferralPct = clampReferralPctWithCeiling({
    basePct: resolved.effective.rates.referralPct,
    maxReferralBonusPct: resolved.effective.social.ceilings.maxReferralBonusPct,
  }).effectivePct;
  const bonus = Math.floor((earnedAmount * effectiveReferralPct) / 100);
  if (bonus <= 0) return;

  const refTx = await executeAtomicLedgerMutation({
    platformId,
    userId: user.referred_by,
    txType: 'referral_bonus',
    amount: bonus,
    referenceType: 'referral_commission',
    referenceId,
    idempotencyKey: `ref_${referenceId}`,
    metadata: { sourceUserId: userId, pct: effectiveReferralPct },
  });

  if (!refTx.duplicate && bonus > 0) {
    await recordPlatformFinanceEvent({
      platformId,
      entryType: 'referral_payout',
      category: 'referral',
      masterDeltaP: 0,
      userDeltaP: bonus,
      poolDeltas: { referrals: -bonus, users: bonus },
      userId: user.referred_by,
      referenceType: 'referral_commission',
      referenceId,
      note: `Referral commission (${effectiveReferralPct}% — Referrals -P${bonus} → Users +P${bonus})`,
      idempotencyKey: `fin_ref_${referenceId}`,
      metadata: { sourceUserId: userId, pct: effectiveReferralPct },
    });
  }
}

// Legacy Simulated Survey Feed & Completion (Disabled)
platformSSRouter.get('/v1/surveys', requirePlatformContext, requireSS, requireUserAuth, async (req: RequestWithContext, res) => {
  return sendOk(res, req, []);
});

platformSSRouter.post(
  '/v1/surveys/:surveyId/complete',
  requirePlatformContext,
  requireSS,
  requireUserAuth,
  async (req: RequestWithContext, res) => {
    return sendError(res, req, 410, 'SIMULATED_SURVEYS_DISABLED', 'Simulated survey completion is disabled.');
  }
);

// Perks / Incentives Feed (Live Per-User Evaluation)
platformSSRouter.get('/v1/perks', requirePlatformContext, requireSS, requireUserAuth, async (req: RequestWithContext, res, next) => {
  try {
    const platformId = req.platformId!;
    const userId = req.userClaims!.sub;

    await recordUserCheckin(platformId, userId);

    const user = (await db
      .prepare(`SELECT id, level, created_at FROM platform_users WHERE platform_id = ? AND id = ?`)
      .get(platformId, userId)) as { id: string; level: number; created_at: string } | undefined;

    if (!user) {
      return sendError(res, req, 404, 'USER_NOT_FOUND', 'User not found.');
    }

    const now = new Date().toISOString();
    const definitions = (await db
      .prepare(`
        SELECT p.*, up.claimed_at, up.progress AS user_progress
        FROM perk_definitions p
        LEFT JOIN user_perk_progress up
          ON up.platform_id = p.platform_id AND up.perk_id = p.id AND up.user_id = ?
        WHERE p.platform_id = ? AND p.is_active = 1
          AND up.claimed_at IS NULL
          AND (p.starts_at IS NULL OR p.starts_at <= ?)
          AND (p.expires_at IS NULL OR p.expires_at > ?)
        ORDER BY p.is_global_slot DESC, p.created_at ASC
      `)
      .all(userId, platformId, now, now)) as Array<Record<string, unknown>>;

    const evaluated = await Promise.all(definitions.map((p) => evaluatePerkForUser(platformId, user, p)));
    return sendOk(res, req, evaluated.filter((p) => p.meetsEligibility));
  } catch (err) {
    return next(err);
  }
});

// Claim Perk / Answer Daily Prompt (Server-side enforcement of eligibility & criteria)
platformSSRouter.post(
  '/v1/perks/:perkId/claim',
  requirePlatformContext,
  requireSS,
  requireUserAuth,
  rateLimitPlatform('perk_claim', 25),
  async (req: RequestWithContext, res, next) => {
    try {
      const platformId = req.platformId!;
      const userId = req.userClaims!.sub;
      const { perkId } = req.params;
      const { optionValue } = req.body ?? {};

      const user = (await db
        .prepare(`SELECT id, level, created_at FROM platform_users WHERE platform_id = ? AND id = ?`)
        .get(platformId, userId)) as { id: string; level: number; created_at: string } | undefined;

      if (!user) {
        return sendError(res, req, 404, 'USER_NOT_FOUND', 'User not found.');
      }

      const perk = (await db
        .prepare(`SELECT * FROM perk_definitions WHERE platform_id = ? AND id = ? AND is_active = 1`)
        .get(platformId, perkId)) as Record<string, unknown> | undefined;

      if (!perk) {
        return sendError(res, req, 404, 'PERK_NOT_FOUND', 'Perk not found or expired.');
      }

      if (perk.starts_at && new Date(String(perk.starts_at)).getTime() > Date.now()) {
        return sendError(res, req, 400, 'PERK_NOT_STARTED', 'This perk is not active yet.');
      }

      if (perk.expires_at && new Date(String(perk.expires_at)).getTime() <= Date.now()) {
        return sendError(res, req, 400, 'PERK_EXPIRED', 'This perk has expired.');
      }

      const existingClaim = (await db
        .prepare(`SELECT claimed_at FROM user_perk_progress WHERE platform_id = ? AND user_id = ? AND perk_id = ?`)
        .get(platformId, userId, perkId)) as { claimed_at: string | null } | undefined;

      if (existingClaim?.claimed_at) {
        return sendError(res, req, 409, 'ALREADY_CLAIMED', 'You have already claimed this perk.');
      }

      await recordUserCheckin(platformId, userId);
      const evaluation = await evaluatePerkForUser(platformId, user, perk);

      if (!evaluation.meetsEligibility) {
        return sendError(res, req, 403, 'ELIGIBILITY_NOT_MET', evaluation.lockReason || 'You do not meet the eligibility requirements.');
      }

      if (!evaluation.isClaimable) {
        return sendError(
          res,
          req,
          400,
          'CRITERIA_NOT_MET',
          evaluation.lockReason || 'Complete all requirements before claiming this perk.'
        );
      }

      if (perk.type === 'simple') {
        const options = JSON.parse(String(perk.options ?? '[]')) as Array<{ value: string }>;
        if (options.length > 0 && !options.some((o) => o.value === optionValue)) {
          return sendError(res, req, 400, 'INVALID_OPTION', 'Please select a valid option.');
        }
      }

      const reward = Number(perk.reward);
      const exp = Number(perk.exp);
      const now = new Date().toISOString();

      const tx = await executeAtomicLedgerMutation({
        platformId,
        userId,
        txType: 'perk_credit',
        amount: reward,
        xpDelta: exp,
        referenceType: 'perk',
        referenceId: perkId,
        idempotencyKey: `perk_${userId}_${perkId}`,
        metadata: { slug: perk.slug, optionValue: optionValue ?? null },
      });

      await db.prepare(`
        INSERT INTO user_perk_progress (platform_id, user_id, perk_id, progress, completed_at, claimed_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(platform_id, user_id, perk_id) DO UPDATE SET
          progress = excluded.progress,
          completed_at = excluded.completed_at,
          claimed_at = excluded.claimed_at
      `).run(
        platformId,
        userId,
        perkId,
        JSON.stringify({
          selectedOption: optionValue ?? null,
          criteriaSnapshot: evaluation.criteria ?? null,
          stampsSnapshot: evaluation.stamps ?? null,
        }),
        now,
        now
      );

      const dropCount = Math.max(0, Math.min(5, Math.floor(Number(perk.drop_count ?? 0) || 0)));
      const dropTableKey = dropCount > 0 ? (perk.drop_table_key ? String(perk.drop_table_key) : 'default') : null;
      const perkBadgeKey = perk.badge_key ? String(perk.badge_key).trim() : null;
      let grantedDropsCount = 0;
      let awardedBadgeKey: string | null = null;
      let awardedBadgeTitle: string | null = null;

      if (!tx.duplicate) {
        if (reward > 0) {
          await recordPlatformFinanceEvent({
            platformId,
            entryType: 'perk_payout',
            category: 'perk',
            masterDeltaP: 0,
            userDeltaP: reward,
            poolDeltas: { perks: -reward, users: reward },
            userId,
            referenceType: 'perk',
            referenceId: perkId,
            note: `Perk claimed: ${String(perk.title)} (Perks -P${reward} → Users +P${reward})`,
            idempotencyKey: `fin_perk_${userId}_${perkId}`,
            metadata: { slug: perk.slug, optionValue: optionValue ?? null },
          });
        }
        if (dropCount > 0 && dropTableKey) {
          for (let c = 0; c < dropCount; c += 1) {
            const chestRes = await grantDropChest({
              platformId,
              userId,
              sourceType: 'perk_claim',
              sourceRefId: perkId,
              tableKey: dropTableKey,
              idempotencyKey: `perk_drop_${platformId}_${userId}_${perkId}_${c + 1}`,
              note: `Perk reward: ${String(perk.title)}`,
            });
            if (chestRes.granted && !chestRes.duplicate) {
              grantedDropsCount += 1;
            }
          }
        }
        if (perkBadgeKey) {
          const { awardUserBadge } = await import('../publicProfiles.ts');
          const bRes = await awardUserBadge({
            platformId,
            userId,
            badgeKey: perkBadgeKey,
            sourceTypeFallback: 'perk',
            metadata: { perkId, slug: perk.slug },
          });
          if (bRes.awarded) {
            awardedBadgeKey = bRes.badgeKey;
            awardedBadgeTitle = bRes.title;
          }
        }
        await recordSecurityEventAndEvaluateRisk({
          req,
          platformId,
          userId,
          eventType: 'perk_claim',
          metadata: { perkId, slug: perk.slug, reward, grantedDropsCount, dropTableKey, awardedBadgeKey },
        });
      }

      return sendOk(res, req, {
        removedPerkId: perkId,
        creditedReward: tx.duplicate ? 0 : reward,
        creditedExp: tx.duplicate ? 0 : exp,
        grantedDropsCount,
        dropTableKey: grantedDropsCount > 0 ? dropTableKey : null,
        awardedBadgeKey,
        awardedBadgeTitle,
        balance: tx.balanceAfter,
        xp: tx.xpAfter,
        level: tx.levelAfter,
      });
    } catch (err) {
      return next(err);
    }
  }
);

// Tiered Live Leaderboard (Daily / Weekly / Monthly / All-Time net-clean scoring)
platformSSRouter.get('/v1/leaderboard', requirePlatformContext, requireSS, requireUserAuth, async (req: RequestWithContext, res, next) => {
  try {
    const platformId = req.platformId!;
    const currentUserId = req.userClaims!.sub;
    const userRow = (await db
      .prepare(`SELECT level FROM platform_users WHERE platform_id = ? AND id = ? LIMIT 1`)
      .get(platformId, currentUserId)) as { level?: number } | undefined;
    const resolved = await resolveConfigForUser(platformId, currentUserId, Number(userRow?.level ?? 1));
    const gate = resolved.effective.displaySettings['feature.leaderboard'];
    if (gate && (gate.type === 'hidden' || gate.type === 'disabled')) {
      return sendError(
        res,
        req,
        403,
        'FEATURE_DISABLED',
        gate.unlockRequirement || 'Leaderboard is currently unavailable for your account.'
      );
    }

    const period = typeof req.query.period === 'string' ? req.query.period : undefined;
    const snapshot = await getLeaderboardSnapshot({
      platformId,
      currentUserId,
      period,
    });
    return sendOk(res, req, snapshot);
  } catch (err) {
    return next(err);
  }
});

// Persistent Global Chat
platformSSRouter.get('/v1/chat', requirePlatformContext, requireSS, requireUserAuth, async (req: RequestWithContext, res, next) => {
  try {
    const rows = (await db
      .prepare(`
        SELECT
          c.id, c.user_id, c.sender_name, c.body, c.created_at,
          u.status AS user_status,
          COALESCE(u.public_profile_enabled, 1) AS public_profile_enabled,
          COALESCE(r.risk_status, 'clear') AS risk_status,
          COALESCE(fc.review_status, 'none') AS review_status
        FROM chat_messages c
        LEFT JOIN platform_users u ON u.id = c.user_id AND u.platform_id = c.platform_id
        LEFT JOIN user_risk_profiles r ON r.platform_id = c.platform_id AND r.user_id = c.user_id
        LEFT JOIN fraud_cases fc ON fc.platform_id = c.platform_id AND fc.user_id = c.user_id
        WHERE c.platform_id = ? AND c.room = 'global' AND c.is_deleted = 0
        ORDER BY c.created_at DESC LIMIT 50
      `)
      .all(req.platformId!)) as Array<{
      id: string;
      user_id: string | null;
      sender_name: string;
      body: string;
      created_at: string;
      user_status: string | null;
      public_profile_enabled: number;
      risk_status: string;
      review_status: string;
    }>;

    const ordered = rows.reverse().map((m) => ({
      id: m.id,
      user: m.sender_name,
      isSelf: m.user_id === req.userClaims!.sub,
      publicProfileEnabled:
        Boolean(m.user_id) &&
        m.user_status === 'active' &&
        Boolean(m.public_profile_enabled ?? 1) &&
        m.risk_status !== 'blocked' &&
        m.review_status !== 'confirmed_blocked',
      text: m.body,
      time: new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    }));

    return sendOk(res, req, ordered);
  } catch (err) {
    return next(err);
  }
});

platformSSRouter.post('/v1/chat', requirePlatformContext, requireSS, requireUserAuth, rateLimitPlatform('chat_send', 20), async (req: RequestWithContext, res, next) => {
  try {
    const userRow = (await db
      .prepare(`SELECT level FROM platform_users WHERE platform_id = ? AND id = ?`)
      .get(req.platformId!, req.userClaims!.sub)) as { level: number } | undefined;
    const resolved = await resolveConfigForUser(req.platformId!, req.userClaims!.sub, userRow?.level ?? 1);
    const chatFeature = resolved.effective.displaySettings['feature.chat'];
    if (chatFeature && chatFeature.type !== 'display') {
      return sendError(
        res,
        req,
        403,
        'FEATURE_DISABLED',
        chatFeature.unlockRequirement || 'Chat is currently disabled.'
      );
    }

    const { body } = req.body ?? {};
    if (typeof body !== 'string' || body.trim().length === 0 || body.trim().length > 280) {
      return sendError(res, req, 400, 'INVALID_MESSAGE', 'Message must be between 1 and 280 characters.');
    }

    const modCheck = await checkTextAgainstBlocklist(body.trim());
    if (modCheck.blocked) {
      return sendError(
        res,
        req,
        400,
        'MESSAGE_BLOCKED',
        'Your message contains restricted wording. Please edit it and try again.'
      );
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const senderName = req.userClaims!.username;

    await db.prepare(`
      INSERT INTO chat_messages (id, platform_id, room, user_id, sender_name, body, is_deleted, created_at)
      VALUES (?, ?, 'global', ?, ?, ?, 0, ?)
    `).run(id, req.platformId!, req.userClaims!.sub, senderName, body.trim(), now);

    return sendOk(
      res,
      req,
      {
        id,
        user: senderName,
        isSelf: true,
        text: body.trim(),
        time: new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
      201
    );
  } catch (err) {
    return next(err);
  }
});

function parseOptionalNonNegNumber(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return n;
}

function resolveCpxSplit(
  query: Record<string, unknown>,
  baseUserP: number
): {
  platformShareP: number;
  grossReceivedP: number;
  splitSource:
    | 'callback_platform_param'
    | 'callback_gross_param'
    | 'amount_usd_rate'
    | 'default_equal_split';
  amountUsd: number | null;
  usdRateApplied: number | null;
} {
  const rawPlatformShare = parseOptionalNonNegNumber(
    query.platform_amount ?? query.amount_platform ?? query.commission_local ?? query.platform_share
  );
  const rawGross = parseOptionalNonNegNumber(
    query.gross_amount ?? query.amount_gross ?? query.total_amount
  );
  const amountUsd = parseOptionalNonNegNumber(query.amount_usd ?? query.payout_usd);
  const configuredRate = parseOptionalNonNegNumber(process.env.CPX_USD_TO_LOCAL_RATE);
  const validRate = configuredRate !== null && configuredRate > 0 ? configuredRate : null;

  if (rawPlatformShare !== null) {
    const platformShareP = Math.round(rawPlatformShare);
    return {
      platformShareP,
      grossReceivedP: baseUserP + platformShareP,
      splitSource: 'callback_platform_param',
      amountUsd,
      usdRateApplied: null,
    };
  }

  if (rawGross !== null && Math.round(rawGross) >= baseUserP) {
    const grossReceivedP = Math.round(rawGross);
    return {
      platformShareP: Math.max(0, grossReceivedP - baseUserP),
      grossReceivedP,
      splitSource: 'callback_gross_param',
      amountUsd,
      usdRateApplied: null,
    };
  }

  if (amountUsd !== null && validRate !== null) {
    const grossReceivedP = Math.max(baseUserP, Math.round(amountUsd * validRate));
    return {
      platformShareP: Math.max(0, grossReceivedP - baseUserP),
      grossReceivedP,
      splitSource: 'amount_usd_rate',
      amountUsd,
      usdRateApplied: validRate,
    };
  }

  return {
    platformShareP: baseUserP,
    grossReceivedP: baseUserP * 2,
    splitSource: 'default_equal_split',
    amountUsd,
    usdRateApplied: null,
  };
}

// Direct CPX Research Server-to-Server Postback
// Supports completions (status=1), screenouts (type/event/status=screenout, status=3, is_screenout=1),
// and chargeback reversals (status=2) linked to the original trans_id.
platformSSRouter.get('/v1/callbacks/cpx', requirePlatformContext, requireSS, async (req: RequestWithContext, res) => {
  try {
    const platformId = req.platformId!;
    const transId = String(req.query.trans_id ?? '').trim();
    const userId = String(req.query.user_id ?? '').trim();
    const status = String(req.query.status ?? '').trim().toLowerCase();
    const eventType = String(req.query.type ?? req.query.event ?? '').trim().toLowerCase();
    const isScreenoutFlag = String(req.query.is_screenout ?? '').trim().toLowerCase();
    const hash = String(req.query.hash ?? req.query.secure_hash ?? '').trim();

    if (!transId || !hash || transId.length > 128 || hash.length > 128 || userId.length > 128) {
      return res.status(400).send('0');
    }

    const isScreenout =
      eventType === 'screenout' ||
      status === 'screenout' ||
      status === '3' ||
      isScreenoutFlag === '1' ||
      isScreenoutFlag === 'true';
    const isReversal = !isScreenout && status === '2';
    const isCompletion = !isScreenout && status === '1';

    const eventTag = isScreenout ? 'screenout' : isReversal ? 'reversal' : 'completion';
    const dedupTxId = isCompletion ? transId : `${transId}:${eventTag}`;
    const now = new Date().toISOString();

    // Verify signature before deduplication so forged requests can never block a legitimate postback
    const sigValid = verifyCpxSignature(transId, hash);
    if (!sigValid) {
      await db.prepare(`
        INSERT INTO postback_events (id, platform_id, provider, external_tx_id, user_id, raw_query, signature_valid, processing_status, created_at)
        VALUES (?, ?, 'cpx', ?, ?, ?, 0, 'rejected_signature', ?)
      `).run(
        crypto.randomUUID(),
        platformId,
        `${dedupTxId}:rejected:${crypto.randomUUID().slice(0, 8)}`,
        null,
        JSON.stringify(req.query),
        now
      );
      return res.status(403).send('0');
    }

    // Idempotency check scoped by event type so reversals/screenouts can share trans_id with completions
    const existing = await db
      .prepare(`SELECT id FROM postback_events WHERE platform_id = ? AND provider = 'cpx' AND external_tx_id = ?`)
      .get(platformId, dedupTxId);

    if (existing) {
      return res.status(200).send('1');
    }

    const rawAmountLocal = parseOptionalNonNegNumber(req.query.amount_local);
    const amountLocal = rawAmountLocal !== null ? Math.round(rawAmountLocal) : 0;

    // --- Branch 1: Chargeback / Reversal (status=2) ---
    if (isReversal) {
      const origTx = (await db
        .prepare(
          `SELECT id, user_id, amount, xp_delta, metadata
           FROM ledger_transactions
           WHERE platform_id = ? AND idempotency_key = ?`
        )
        .get(platformId, `cpx_${transId}`)) as
        | { id: string; user_id: string; amount: number; xp_delta: number; metadata: string }
        | undefined;

      if (!origTx || origTx.amount <= 0) {
        await db.prepare(`
          INSERT INTO postback_events (id, platform_id, provider, external_tx_id, user_id, raw_query, signature_valid, processing_status, created_at)
          VALUES (?, ?, 'cpx', ?, ?, ?, 1, 'reversal_no_original', ?)
        `).run(crypto.randomUUID(), platformId, dedupTxId, origTx?.user_id ?? (userId || null), JSON.stringify(req.query), now);
        return res.status(200).send('1');
      }

      let origMeta: Record<string, unknown> = {};
      try {
        origMeta = JSON.parse(origTx.metadata || '{}') as Record<string, unknown>;
      } catch {
        origMeta = {};
      }

      const origBaseAmount = Math.max(0, Math.round(Number(origMeta.baseAmount ?? origTx.amount)));
      const origBoostBonusP = Math.max(0, Number(origTx.amount) - origBaseAmount);
      const origPlatformShareP = Math.max(0, Math.round(Number(origMeta.platformShareP ?? origBaseAmount)));

      // Derive target user strictly from the original completion ledger entry
      const targetUser = (await db
        .prepare(`SELECT id, balance FROM platform_users WHERE platform_id = ? AND id = ?`)
        .get(platformId, origTx.user_id)) as { id: string; balance: number } | undefined;

      const currentBalance = Math.max(0, Number(targetUser?.balance ?? 0));
      const recoveredUserP = Math.min(currentBalance, Number(origTx.amount));
      const shortfallP = Math.max(0, Number(origTx.amount) - recoveredUserP);
      const xpReversal = Number(origTx.xp_delta) > 0 ? -Number(origTx.xp_delta) : 0;

      if (targetUser && (recoveredUserP > 0 || xpReversal !== 0)) {
        await executeAtomicLedgerMutation({
          platformId,
          userId: targetUser.id,
          txType: 'survey_reversal',
          amount: -recoveredUserP,
          xpDelta: xpReversal,
          referenceType: 'cpx_reversal',
          referenceId: transId,
          idempotencyKey: `cpx_rev_${transId}`,
          metadata: {
            originalTxId: origTx.id,
            originalCreditedP: origTx.amount,
            recoveredUserP,
            shortfallP,
            originalPlatformShareP: origPlatformShareP,
          },
          skipLevelAutoGrant: true,
        });
      }

      // Keep double-entry pools balanced even when user already spent/withdrew part of the balance
      const poolDeltas: Record<string, number> = {};
      if (recoveredUserP > 0) poolDeltas.users = -recoveredUserP;
      if (shortfallP > 0) poolDeltas.reserve = -shortfallP;
      if (origBaseAmount > 0) poolDeltas.third_party = origBaseAmount;
      if (origBoostBonusP > 0) poolDeltas.booster = origBoostBonusP;

      await recordPlatformFinanceEvent({
        platformId,
        entryType: 'third_party_reversal',
        category: 'cpx_survey',
        masterDeltaP: 0,
        userDeltaP: -recoveredUserP,
        platformEarnedP: -origPlatformShareP,
        poolDeltas,
        userId: origTx.user_id,
        referenceType: 'cpx_reversal',
        referenceId: transId,
        note:
          shortfallP > 0
            ? `CPX Reversal ${transId} (partial recovery: Users -P${recoveredUserP}, Reserve absorbed -P${shortfallP}, 3P +P${origBaseAmount})`
            : `CPX Reversal ${transId} (Users -P${recoveredUserP}, 3P +P${origBaseAmount}${origBoostBonusP > 0 ? `, Booster +P${origBoostBonusP}` : ''})`,
        idempotencyKey: `fin_cpx_rev_${transId}`,
        metadata: {
          originalTxId: origTx.id,
          originalCreditedP: origTx.amount,
          recoveredUserP,
          shortfallP,
          originalBaseAmountP: origBaseAmount,
          originalBoostBonusP: origBoostBonusP,
          reversedPlatformShareP: origPlatformShareP,
        },
      });

      const procStatus = shortfallP > 0 ? 'reversed_partial' : 'reversed';
      await db.prepare(`
        INSERT INTO postback_events (id, platform_id, provider, external_tx_id, user_id, raw_query, signature_valid, processing_status, created_at)
        VALUES (?, ?, 'cpx', ?, ?, ?, 1, ?, ?)
      `).run(crypto.randomUUID(), platformId, dedupTxId, origTx.user_id, JSON.stringify(req.query), procStatus, now);

      try {
        await reverseGroupDropSurveyContribution(platformId, 'cpx', transId);
      } catch (err) {
        console.warn('[groupDrops] cpx reversal hook error:', err instanceof Error ? err.message : err);
      }
      try {
        await syncUserBadges(platformId, origTx.user_id);
      } catch (err) {
        console.warn('[publicProfiles] cpx reversal badge sync error:', err instanceof Error ? err.message : err);
      }

      return res.status(200).send('1');
    }

    // --- Branch 2: Screenout (type/event/status=screenout, status=3, is_screenout=1) ---
    if (isScreenout) {
      const user = userId
        ? ((await db
            .prepare(`SELECT id, level FROM platform_users WHERE platform_id = ? AND id = ?`)
            .get(platformId, userId)) as { id: string; level: number } | undefined)
        : undefined;

      const split = resolveCpxSplit(req.query as Record<string, unknown>, amountLocal);

      // Subcase 2A: User receives screenout credit (+ optional platform share)
      if (user && amountLocal > 0) {
        const resolved = await resolveConfigForUser(platformId, user.id, user.level);
        const boosted = Math.round(amountLocal * (1 + resolved.effective.boost.pct / 100));
        const boostBonusP = Math.max(0, boosted - amountLocal);
        const screenoutXp = (await resolveProviderXpForUser(platformId, 'cpx')).screenoutXp;

        const soTx = await executeAtomicLedgerMutation({
          platformId,
          userId: user.id,
          txType: 'survey_credit',
          amount: boosted,
          xpDelta: screenoutXp,
          referenceType: 'cpx_screenout',
          referenceId: transId,
          idempotencyKey: `cpx_so_${transId}`,
          metadata: {
            baseAmount: amountLocal,
            boostPct: resolved.effective.boost.pct,
            platformShareP: split.platformShareP,
            grossReceivedP: split.grossReceivedP,
            splitSource: split.splitSource,
            amountUsd: split.amountUsd,
            usdRateApplied: split.usdRateApplied,
          },
        });

        if (!soTx.duplicate) {
          const poolDeltas: Record<string, number> = { users: boosted };
          if (amountLocal > 0) poolDeltas.third_party = -amountLocal;
          if (boostBonusP > 0) poolDeltas.booster = -boostBonusP;

          await recordPlatformFinanceEvent({
            platformId,
            entryType: 'third_party_screenout',
            category: 'cpx_survey',
            masterDeltaP: 0,
            userDeltaP: boosted,
            platformEarnedP: split.platformShareP,
            poolDeltas,
            userId: user.id,
            referenceType: 'cpx_screenout',
            referenceId: transId,
            note:
              boostBonusP > 0
                ? `CPX Screen-Out ${transId} (3P -P${amountLocal}, Booster -P${boostBonusP} → Users +P${boosted}; Receivable +P${split.grossReceivedP})`
                : `CPX Screen-Out ${transId} (3P -P${amountLocal} → Users +P${boosted}; Receivable +P${split.grossReceivedP})`,
            idempotencyKey: `fin_cpx_so_${transId}`,
            metadata: {
              baseUserAmountP: amountLocal,
              boostBonusP,
              userCreditedP: boosted,
              boostPct: resolved.effective.boost.pct,
              platformShareP: split.platformShareP,
              grossReceivedP: split.grossReceivedP,
              splitSource: split.splitSource,
              amountUsd: split.amountUsd,
              usdRateApplied: split.usdRateApplied,
            },
          });
        }

        await creditReferralIfApplicable(platformId, user.id, boosted, `cpx_so_${transId}`);

        await db.prepare(`
          INSERT INTO postback_events (id, platform_id, provider, external_tx_id, user_id, raw_query, signature_valid, processing_status, created_at)
          VALUES (?, ?, 'cpx', ?, ?, ?, 1, 'screenout_credited', ?)
        `).run(crypto.randomUUID(), platformId, dedupTxId, user.id, JSON.stringify(req.query), now);

        return res.status(200).send('1');
      }

      // Subcase 2B: Platform-only screenout revenue (configured in CPX to go to platform)
      if (split.platformShareP > 0) {
        await recordPlatformFinanceEvent({
          platformId,
          entryType: 'third_party_screenout',
          category: 'cpx_survey',
          masterDeltaP: 0,
          userDeltaP: 0,
          platformEarnedP: split.platformShareP,
          poolDeltas: {},
          userId: user?.id ?? null,
          referenceType: 'cpx_screenout',
          referenceId: transId,
          note: `CPX Screen-Out ${transId} (Platform receivable +P${split.platformShareP}; user share P0)`,
          idempotencyKey: `fin_cpx_so_${transId}`,
          metadata: {
            baseUserAmountP: 0,
            userCreditedP: 0,
            platformShareP: split.platformShareP,
            grossReceivedP: split.grossReceivedP,
            splitSource: split.splitSource,
            amountUsd: split.amountUsd,
            usdRateApplied: split.usdRateApplied,
          },
        });

        await db.prepare(`
          INSERT INTO postback_events (id, platform_id, provider, external_tx_id, user_id, raw_query, signature_valid, processing_status, created_at)
          VALUES (?, ?, 'cpx', ?, ?, ?, 1, 'screenout_platform_credited', ?)
        `).run(crypto.randomUUID(), platformId, dedupTxId, user?.id ?? null, JSON.stringify(req.query), now);

        return res.status(200).send('1');
      }

      // Subcase 2C: Zero-value screenout notification (logged for analytics only)
      await db.prepare(`
        INSERT INTO postback_events (id, platform_id, provider, external_tx_id, user_id, raw_query, signature_valid, processing_status, created_at)
        VALUES (?, ?, 'cpx', ?, ?, ?, 1, 'screenout_logged', ?)
      `).run(crypto.randomUUID(), platformId, dedupTxId, user?.id ?? null, JSON.stringify(req.query), now);

      return res.status(200).send('1');
    }

    // --- Branch 3: Completion (status=1) ---
    const user = userId
      ? ((await db
          .prepare(`SELECT id, level FROM platform_users WHERE platform_id = ? AND id = ?`)
          .get(platformId, userId)) as { id: string; level: number } | undefined)
      : undefined;

    if (!user || !isCompletion || amountLocal <= 0) {
      await db.prepare(`
        INSERT INTO postback_events (id, platform_id, provider, external_tx_id, user_id, raw_query, signature_valid, processing_status, created_at)
        VALUES (?, ?, 'cpx', ?, ?, ?, 1, 'ignored_status', ?)
      `).run(crypto.randomUUID(), platformId, `${transId}:${status || 'unknown'}`, user?.id ?? null, JSON.stringify(req.query), now);
      return res.status(200).send('1');
    }

    const resolved = await resolveConfigForUser(platformId, user.id, user.level);
    const boosted = Math.round(amountLocal * (1 + resolved.effective.boost.pct / 100));
    const split = resolveCpxSplit(req.query as Record<string, unknown>, amountLocal);
    const successXp = (await resolveProviderXpForUser(platformId, 'cpx')).successXp;

    const cpxTx = await executeAtomicLedgerMutation({
      platformId,
      userId: user.id,
      txType: 'survey_credit',
      amount: boosted,
      xpDelta: successXp,
      referenceType: 'cpx_postback',
      referenceId: transId,
      idempotencyKey: `cpx_${transId}`,
      metadata: {
        baseAmount: amountLocal,
        boostPct: resolved.effective.boost.pct,
        platformShareP: split.platformShareP,
        grossReceivedP: split.grossReceivedP,
        splitSource: split.splitSource,
        amountUsd: split.amountUsd,
        usdRateApplied: split.usdRateApplied,
      },
    });

    if (!cpxTx.duplicate) {
      const baseUserP = Math.max(0, Math.round(amountLocal));
      const boostBonusP = Math.max(0, boosted - baseUserP);
      const poolDeltas: Record<string, number> = { users: boosted };
      if (baseUserP > 0) poolDeltas.third_party = -baseUserP;
      if (boostBonusP > 0) poolDeltas.booster = -boostBonusP;

      await recordPlatformFinanceEvent({
        platformId,
        entryType: 'third_party_revenue',
        category: 'cpx_survey',
        masterDeltaP: 0,
        userDeltaP: boosted,
        platformEarnedP: split.platformShareP,
        poolDeltas,
        userId: user.id,
        referenceType: 'cpx_postback',
        referenceId: transId,
        note:
          boostBonusP > 0
            ? `CPX ${transId} (3P -P${baseUserP}, Booster -P${boostBonusP} → Users +P${boosted}; Receivable +P${split.grossReceivedP})`
            : `CPX ${transId} (3P -P${baseUserP} → Users +P${boosted}; Receivable +P${split.grossReceivedP})`,
        idempotencyKey: `fin_cpx_${transId}`,
        metadata: {
          baseUserAmountP: baseUserP,
          boostBonusP,
          userCreditedP: boosted,
          boostPct: resolved.effective.boost.pct,
          platformShareP: split.platformShareP,
          grossReceivedP: split.grossReceivedP,
          splitSource: split.splitSource,
          amountUsd: split.amountUsd,
          usdRateApplied: split.usdRateApplied,
        },
      });
      await checkAndEmitCleanSurveyMilestone({
        platformId,
        userId: user.id,
        source: 'cpx_postback',
      });
      try {
        await recordGroupDropSurveyContribution({
          platformId,
          userId: user.id,
          sourceType: 'cpx',
          sourceRefId: transId,
          outcome: 'completed',
          isCommunity: false,
        });
      } catch (err) {
        console.warn('[groupDrops] cpx completion hook error:', err instanceof Error ? err.message : err);
      }
      try {
        await syncUserBadges(platformId, user.id);
      } catch (err) {
        console.warn('[publicProfiles] cpx completion badge sync error:', err instanceof Error ? err.message : err);
      }
    }

    await creditReferralIfApplicable(platformId, user.id, boosted, `cpx_${transId}`);

    await db.prepare(`
      INSERT INTO postback_events (id, platform_id, provider, external_tx_id, user_id, raw_query, signature_valid, processing_status, created_at)
      VALUES (?, ?, 'cpx', ?, ?, ?, 1, 'credited', ?)
    `).run(crypto.randomUUID(), platformId, dedupTxId, user.id, JSON.stringify(req.query), now);

    return res.status(200).send('1');
  } catch (err) {
    console.error('CPX callback processing error:', err);
    return res.status(500).send('0');
  }
});

// ============================================================
// Friends Graph, Two-Way Referral Streaks, Friend Vaults, and In-App Nudges
// ============================================================

async function assertFeatureDisplayAllowed(
  platformId: string,
  userId: string,
  featureKey: string,
  featureName: string
) {
  const user = (await db
    .prepare(`SELECT level FROM platform_users WHERE platform_id = ? AND id = ? LIMIT 1`)
    .get(platformId, userId)) as { level: number } | undefined;
  const resolved = await resolveConfigForUser(platformId, userId, user?.level ?? 1);
  const gate = resolved.effective.displaySettings[featureKey];
  if (gate && gate.type !== 'display') {
    throw new SocialGraphError(
      403,
      'FEATURE_DISABLED',
      gate.unlockRequirement || `${featureName} is currently unavailable.`
    );
  }
}

platformSSRouter.get(
  '/v1/friends',
  requireUserAuth,
  rateLimitPlatform('friends_list', 60),
  async (req: RequestWithContext, res, next) => {
    try {
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friends', 'Friends');
      const data = await listFriendsForUser(req.platformId!, req.userClaims!.sub);
      return sendOk(res, req, data);
    } catch (err) {
      if (err instanceof SocialGraphError) return sendError(res, req, err.status, err.code, err.message);
      return next(err);
    }
  }
);

platformSSRouter.get(
  '/v1/friends/invite/:code',
  requireUserAuth,
  rateLimitPlatform('friends_invite_preview', 30),
  async (req: RequestWithContext, res, next) => {
    try {
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friends', 'Friends');
      const preview = await previewFriendInviteLink(req.platformId!, req.params.code);
      return sendOk(res, req, { invite: preview });
    } catch (err) {
      if (err instanceof SocialGraphError) return sendError(res, req, err.status, err.code, err.message);
      return next(err);
    }
  }
);

platformSSRouter.post(
  '/v1/friends/invite-link',
  requireUserAuth,
  rateLimitPlatform('friends_invite_create', 15),
  async (req: RequestWithContext, res, next) => {
    try {
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friends', 'Friends');
      const invite = await createOrRotateFriendInviteLink(req.platformId!, req.userClaims!.sub);
      return sendOk(res, req, { invite });
    } catch (err) {
      if (err instanceof SocialGraphError) return sendError(res, req, err.status, err.code, err.message);
      return next(err);
    }
  }
);

platformSSRouter.post(
  '/v1/friends/request',
  requireUserAuth,
  rateLimitPlatform('friends_request', 20),
  async (req: RequestWithContext, res, next) => {
    try {
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friends', 'Friends');
      const result = await sendFriendRequest({
        platformId: req.platformId!,
        requesterId: req.userClaims!.sub,
        username: typeof req.body?.username === 'string' ? req.body.username : undefined,
        inviteCode: typeof req.body?.inviteCode === 'string' ? req.body.inviteCode : undefined,
      });
      return sendOk(res, req, result);
    } catch (err) {
      if (err instanceof SocialGraphError) return sendError(res, req, err.status, err.code, err.message);
      return next(err);
    }
  }
);

platformSSRouter.post(
  '/v1/friends/:id/accept',
  requireUserAuth,
  rateLimitPlatform('friends_action', 30),
  async (req: RequestWithContext, res, next) => {
    try {
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friends', 'Friends');
      await acceptFriendRequest(req.platformId!, req.userClaims!.sub, req.params.id);
      return sendOk(res, req, { accepted: true });
    } catch (err) {
      if (err instanceof SocialGraphError) return sendError(res, req, err.status, err.code, err.message);
      return next(err);
    }
  }
);

platformSSRouter.post(
  '/v1/friends/:id/decline',
  requireUserAuth,
  rateLimitPlatform('friends_action', 30),
  async (req: RequestWithContext, res, next) => {
    try {
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friends', 'Friends');
      await declineFriendRequest(req.platformId!, req.userClaims!.sub, req.params.id);
      return sendOk(res, req, { declined: true });
    } catch (err) {
      if (err instanceof SocialGraphError) return sendError(res, req, err.status, err.code, err.message);
      return next(err);
    }
  }
);

platformSSRouter.delete(
  '/v1/friends/:id',
  requireUserAuth,
  rateLimitPlatform('friends_action', 30),
  async (req: RequestWithContext, res, next) => {
    try {
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friends', 'Friends');
      await removeFriend(req.platformId!, req.userClaims!.sub, req.params.id);
      return sendOk(res, req, { removed: true });
    } catch (err) {
      if (err instanceof SocialGraphError) return sendError(res, req, err.status, err.code, err.message);
      return next(err);
    }
  }
);

platformSSRouter.post(
  '/v1/friends/:id/block',
  requireUserAuth,
  rateLimitPlatform('friends_action', 30),
  async (req: RequestWithContext, res, next) => {
    try {
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friends', 'Friends');
      await blockFriendOrUser(req.platformId!, req.userClaims!.sub, { friendshipId: req.params.id });
      return sendOk(res, req, { blocked: true });
    } catch (err) {
      if (err instanceof SocialGraphError) return sendError(res, req, err.status, err.code, err.message);
      return next(err);
    }
  }
);

platformSSRouter.delete(
  '/v1/friends/:id/block',
  requireUserAuth,
  rateLimitPlatform('friends_action', 30),
  async (req: RequestWithContext, res, next) => {
    try {
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friends', 'Friends');
      await unblockFriend(req.platformId!, req.userClaims!.sub, req.params.id);
      return sendOk(res, req, { unblocked: true });
    } catch (err) {
      if (err instanceof SocialGraphError) return sendError(res, req, err.status, err.code, err.message);
      return next(err);
    }
  }
);

platformSSRouter.get(
  '/v1/friends/streaks',
  requireUserAuth,
  rateLimitPlatform('friends_streaks', 60),
  async (req: RequestWithContext, res, next) => {
    try {
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friends', 'Friends');
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friend_streaks', 'Friend Streaks');
      const data = await listFriendStreaksForUser(req.platformId!, req.userClaims!.sub);
      return sendOk(res, req, data);
    } catch (err) {
      if (err instanceof SocialGraphError) return sendError(res, req, err.status, err.code, err.message);
      return next(err);
    }
  }
);

platformSSRouter.get(
  '/v1/friend-vaults',
  requireUserAuth,
  rateLimitPlatform('vaults_list', 60),
  async (req: RequestWithContext, res, next) => {
    try {
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friends', 'Friends');
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friend_vaults', 'Friend Vaults');
      const data = await listFriendVaultsForUser(req.platformId!, req.userClaims!.sub);
      return sendOk(res, req, data);
    } catch (err) {
      if (err instanceof SocialGraphError) return sendError(res, req, err.status, err.code, err.message);
      return next(err);
    }
  }
);

platformSSRouter.post(
  '/v1/friend-vaults',
  requireUserAuth,
  rateLimitPlatform('vaults_create', 15),
  async (req: RequestWithContext, res, next) => {
    try {
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friends', 'Friends');
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friend_vaults', 'Friend Vaults');
      const result = await createFriendVault(
        req.platformId!,
        req.userClaims!.sub,
        typeof req.body?.name === 'string' ? req.body.name : ''
      );
      return sendOk(res, req, result);
    } catch (err) {
      if (err instanceof SocialGraphError) return sendError(res, req, err.status, err.code, err.message);
      return next(err);
    }
  }
);

platformSSRouter.post(
  '/v1/friend-vaults/:id/invite',
  requireUserAuth,
  rateLimitPlatform('vaults_action', 30),
  async (req: RequestWithContext, res, next) => {
    try {
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friends', 'Friends');
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friend_vaults', 'Friend Vaults');
      const friendUserId = typeof req.body?.friendUserId === 'string' ? req.body.friendUserId.trim() : '';
      if (!friendUserId) return sendError(res, req, 400, 'MISSING_FRIEND', 'friendUserId is required.');
      await inviteFriendToVault(req.platformId!, req.userClaims!.sub, req.params.id, friendUserId);
      return sendOk(res, req, { invited: true });
    } catch (err) {
      if (err instanceof SocialGraphError) return sendError(res, req, err.status, err.code, err.message);
      return next(err);
    }
  }
);

platformSSRouter.post(
  '/v1/friend-vaults/:id/accept',
  requireUserAuth,
  rateLimitPlatform('vaults_action', 30),
  async (req: RequestWithContext, res, next) => {
    try {
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friends', 'Friends');
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friend_vaults', 'Friend Vaults');
      await acceptVaultInvite(req.platformId!, req.userClaims!.sub, req.params.id);
      return sendOk(res, req, { joined: true });
    } catch (err) {
      if (err instanceof SocialGraphError) return sendError(res, req, err.status, err.code, err.message);
      return next(err);
    }
  }
);

platformSSRouter.post(
  '/v1/friend-vaults/:id/leave',
  requireUserAuth,
  rateLimitPlatform('vaults_action', 30),
  async (req: RequestWithContext, res, next) => {
    try {
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friends', 'Friends');
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friend_vaults', 'Friend Vaults');
      await leaveOrKickVaultMember(req.platformId!, req.userClaims!.sub, req.params.id, req.userClaims!.sub);
      return sendOk(res, req, { left: true });
    } catch (err) {
      if (err instanceof SocialGraphError) return sendError(res, req, err.status, err.code, err.message);
      return next(err);
    }
  }
);

platformSSRouter.delete(
  '/v1/friend-vaults/:id/members/:userId',
  requireUserAuth,
  rateLimitPlatform('vaults_action', 30),
  async (req: RequestWithContext, res, next) => {
    try {
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friends', 'Friends');
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friend_vaults', 'Friend Vaults');
      await leaveOrKickVaultMember(req.platformId!, req.userClaims!.sub, req.params.id, req.params.userId);
      return sendOk(res, req, { removed: true });
    } catch (err) {
      if (err instanceof SocialGraphError) return sendError(res, req, err.status, err.code, err.message);
      return next(err);
    }
  }
);

platformSSRouter.get(
  '/v1/friend-vaults/:id/history',
  requireUserAuth,
  rateLimitPlatform('vaults_history', 30),
  async (req: RequestWithContext, res, next) => {
    try {
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friends', 'Friends');
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.friend_vaults', 'Friend Vaults');
      const history = await getVaultSettlementHistory(req.platformId!, req.params.id, req.userClaims!.sub);
      return sendOk(res, req, { history });
    } catch (err) {
      if (err instanceof SocialGraphError) return sendError(res, req, err.status, err.code, err.message);
      return next(err);
    }
  }
);

platformSSRouter.get(
  '/v1/nudges',
  requireUserAuth,
  rateLimitPlatform('nudges_list', 60),
  async (req: RequestWithContext, res, next) => {
    try {
      const user = (await db
        .prepare(`SELECT level FROM platform_users WHERE platform_id = ? AND id = ? LIMIT 1`)
        .get(req.platformId!, req.userClaims!.sub)) as { level: number } | undefined;
      const resolved = await resolveConfigForUser(req.platformId!, req.userClaims!.sub, user?.level ?? 1);
      const nudgeGate = resolved.effective.displaySettings['feature.nudges'];
      const friendsGate = resolved.effective.displaySettings['feature.friends'];
      if ((nudgeGate && nudgeGate.type !== 'display') || (friendsGate && friendsGate.type !== 'display')) {
        return sendOk(res, req, {
          enabled: false,
          nudgesEnabled: false,
          snoozeHoursDefault: 24,
          nudges: [],
        });
      }
      const data = await getActiveNudgesForUser(req.platformId!, req.userClaims!.sub);
      return sendOk(res, req, data);
    } catch (err) {
      return next(err);
    }
  }
);

platformSSRouter.post(
  '/v1/nudges/state',
  requireUserAuth,
  rateLimitPlatform('nudges_action', 30),
  async (req: RequestWithContext, res, next) => {
    try {
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.nudges', 'Reminders');
      const nudgeKey = typeof req.body?.nudgeKey === 'string' ? req.body.nudgeKey.trim() : '';
      const windowStartIso = typeof req.body?.windowStartIso === 'string' ? req.body.windowStartIso.trim() : '';
      const action = req.body?.action === 'snooze' ? 'snooze' : 'dismiss';
      if (!nudgeKey || !windowStartIso) {
        return sendError(res, req, 400, 'INVALID_NUDGE', 'nudgeKey and windowStartIso are required.');
      }
      await setUserNudgeState({
        platformId: req.platformId!,
        userId: req.userClaims!.sub,
        nudgeKey,
        windowStartIso,
        action,
        snoozeHours: typeof req.body?.snoozeHours === 'number' ? req.body.snoozeHours : undefined,
      });
      return sendOk(res, req, { updated: true });
    } catch (err) {
      if (err instanceof SocialGraphError) return sendError(res, req, err.status, err.code, err.message);
      return next(err);
    }
  }
);

platformSSRouter.patch(
  '/v1/nudges/preferences',
  requireUserAuth,
  rateLimitPlatform('nudges_action', 30),
  async (req: RequestWithContext, res, next) => {
    try {
      await assertFeatureDisplayAllowed(req.platformId!, req.userClaims!.sub, 'feature.nudges', 'Reminders');
      const enabled = req.body?.nudgesEnabled !== false;
      const pref = await setUserNudgePreference(req.platformId!, req.userClaims!.sub, enabled);
      return sendOk(res, req, pref);
    } catch (err) {
      if (err instanceof SocialGraphError) return sendError(res, req, err.status, err.code, err.message);
      return next(err);
    }
  }
);

